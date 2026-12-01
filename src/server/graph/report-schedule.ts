import { eq, like } from 'drizzle-orm'
import { deliverAlertToWebhooks } from '~/server/alerts/webhooks'
import { isFeatureEntitled } from '~/server/billing/entitlements'
import { putExportObject } from '~/server/cf/r2'
import { getDb } from '~/server/db'
import { alertWebhooks, appSettings } from '~/server/db/schema'
import { collectCisScan } from '~/server/graph/cis-scanner'
import { getGraphClient } from '~/server/graph/client'
import { buildExecutiveReport } from '~/server/graph/executive-report'
import {
  DEFAULT_REPORT_SCHEDULE,
  isReportScheduleDue,
  type ReportScheduleConfig,
} from '~/server/graph/report-schedule-types'
import { buildOrgExportKey, DEFAULT_ORG_ID } from '~/server/orgs/service'

export {
  DEFAULT_REPORT_SCHEDULE,
  isReportScheduleDue,
  type ReportScheduleConfig,
} from '~/server/graph/report-schedule-types'

const KEY_PREFIX = 'report_schedule:'

export function reportScheduleSettingKey(organizationId: string): string {
  const org = organizationId.trim() || DEFAULT_ORG_ID
  return `${KEY_PREFIX}${org}`
}

export async function getOrgReportSchedule(
  organizationId: string,
): Promise<ReportScheduleConfig> {
  const db = getDb()
  const row = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.key, reportScheduleSettingKey(organizationId)))
    .get()

  if (!row) {
    return { ...DEFAULT_REPORT_SCHEDULE }
  }

  try {
    const parsed = JSON.parse(row.valueJson) as Partial<ReportScheduleConfig>
    return {
      ...DEFAULT_REPORT_SCHEDULE,
      ...parsed,
    }
  } catch {
    return { ...DEFAULT_REPORT_SCHEDULE }
  }
}

export async function saveOrgReportSchedule(
  organizationId: string,
  input: Partial<
    Pick<
      ReportScheduleConfig,
      | 'enabled'
      | 'frequency'
      | 'dayOfWeek'
      | 'dayOfMonth'
      | 'hourUtc'
      | 'frameworkFocus'
      | 'includeTechnicalAppendix'
      | 'includePassedControls'
      | 'preparedFor'
      | 'archiveToR2'
    >
  >,
  actorUpn: string,
): Promise<ReportScheduleConfig> {
  const existing = await getOrgReportSchedule(organizationId)
  const merged: ReportScheduleConfig = {
    ...existing,
    ...input,
    dayOfWeek:
      typeof input.dayOfWeek === 'number'
        ? Math.min(Math.max(Math.trunc(input.dayOfWeek), 0), 6)
        : existing.dayOfWeek,
    dayOfMonth:
      typeof input.dayOfMonth === 'number'
        ? Math.min(Math.max(Math.trunc(input.dayOfMonth), 1), 28)
        : existing.dayOfMonth,
    hourUtc:
      typeof input.hourUtc === 'number'
        ? Math.min(Math.max(Math.trunc(input.hourUtc), 0), 23)
        : existing.hourUtc,
  }

  const db = getDb()
  const key = reportScheduleSettingKey(organizationId)
  const now = Date.now()
  await db
    .insert(appSettings)
    .values({
      key,
      valueJson: JSON.stringify(merged),
      updatedBy: actorUpn,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson: JSON.stringify(merged),
        updatedBy: actorUpn,
        updatedAt: now,
      },
    })
    .run()

  return merged
}

async function persistScheduleRunMetadata(
  organizationId: string,
  current: ReportScheduleConfig,
  patch: Pick<
    ReportScheduleConfig,
    'lastRunAt' | 'lastRunStatus' | 'lastRunSummary' | 'lastR2Key'
  >,
  actorUpn: string,
): Promise<ReportScheduleConfig> {
  const updated: ReportScheduleConfig = {
    ...current,
    ...patch,
  }
  const db = getDb()
  const key = reportScheduleSettingKey(organizationId)
  const now = Date.now()
  await db
    .insert(appSettings)
    .values({
      key,
      valueJson: JSON.stringify(updated),
      updatedBy: actorUpn,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        valueJson: JSON.stringify(updated),
        updatedBy: actorUpn,
        updatedAt: now,
      },
    })
    .run()
  return updated
}

export async function executeScheduledReportForOrg(
  organizationId: string,
  options: { actorUpn?: string; fetchImpl?: typeof fetch } = {},
): Promise<{
  ok: boolean
  schedule: ReportScheduleConfig
  summary: string
  r2Key: string | null
  deliveredWebhooks: number
  failedWebhooks: number
}> {
  const schedule = await getOrgReportSchedule(organizationId)
  const actorUpn = options.actorUpn || 'system:cron-reports'

  try {
    const cisBenchmarksEnabled = await isFeatureEntitled(
      'cis.benchmarks',
      organizationId,
    )
    const graph = await getGraphClient(undefined, organizationId)

    const [
      organization,
      subscribedSkus,
      cisScan,
      rawMfa,
      secureScore,
      riskyUsers,
      securityAlerts,
    ] = await Promise.all([
      graph.getOrganization().catch(() => null),
      graph.listSubscribedSkus().catch(() => []),
      cisBenchmarksEnabled
        ? collectCisScan(undefined, organizationId).catch(() => null)
        : Promise.resolve(null),
      !cisBenchmarksEnabled
        ? graph
            .listUserRegistrationDetails({ top: 500 })
            .then((r) => r.items)
            .catch(() => null)
        : Promise.resolve(null),
      graph.getLatestSecureScore().catch(() => null),
      graph.listRiskyUsers(50).catch(() => []),
      graph.listSecurityAlerts(50).catch(() => []),
    ])

    const report = buildExecutiveReport(
      {
        organization,
        checks: cisScan?.checks ?? [],
        cisBenchmarksEnabled,
        mfaRegistrations: cisScan?.snapshot?.mfaRegistrations ?? rawMfa,
        subscribedSkus,
        secureScore,
        riskyUsers,
        securityAlerts,
      },
      {
        includeTechnicalAppendix: schedule.includeTechnicalAppendix,
        includePassedControls: schedule.includePassedControls,
        frameworkFocus: schedule.frameworkFocus,
        preparedFor: schedule.preparedFor || undefined,
        preparedBy: 'Pocket365 Scheduled Executive Reporting',
      },
    )

    let r2Key: string | null = null
    if (schedule.archiveToR2) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const key = buildOrgExportKey(
        organizationId,
        'reports',
        `scheduled-executive-report-${stamp}.html`,
      )
      const archived = await putExportObject({
        key,
        body: report.htmlDocument,
        contentType: 'text/html; charset=utf-8',
        customMetadata: {
          organizationId,
          actorUpn,
          scheduledFrequency: schedule.frequency,
        },
      })
      r2Key = archived.key ?? null
    }

    const db = getDb()
    const hooks = await db
      .select()
      .from(alertWebhooks)
      .where(eq(alertWebhooks.organizationId, organizationId))
      .all()

    const periodLabel =
      schedule.frequency === 'monthly' ? 'Monthly' : 'Weekly'
    const summaryText = `${periodLabel} Executive Report (${report.organizationName}): Grade ${report.overallGrade} (${report.overallScorePct}%), MFA ${report.kpis.allUsersMfaPct}% (Admins ${report.kpis.adminMfaPct}%), ${report.kpis.failedChecks} failed check(s), ${report.kpis.riskyUsersCount} risky user(s).`

    const delivery = await deliverAlertToWebhooks(
      {
        ruleKey: 'scheduled_executive_report',
        dedupeKey: `exec_report:${organizationId}:${new Date().toISOString().slice(0, 10)}`,
        severity: 'info',
        title: `${periodLabel} Executive Security Report — ${report.organizationName}`,
        message: r2Key
          ? `${summaryText} Archived to R2 (${r2Key}).`
          : summaryText,
        details: {
          overallGrade: report.overallGrade,
          overallScorePct: `${report.overallScorePct}%`,
          allUsersMfaPct: `${report.kpis.allUsersMfaPct}%`,
          adminMfaPct: `${report.kpis.adminMfaPct}%`,
          failedChecks: report.kpis.failedChecks,
          unassignedSeats: report.kpis.unassignedSeats,
          r2ArchiveKey: r2Key ?? 'not archived',
        },
      },
      hooks,
      options.fetchImpl ?? fetch,
    )

    const updated = await persistScheduleRunMetadata(
      organizationId,
      schedule,
      {
        lastRunAt: Date.now(),
        lastRunStatus: 'success',
        lastRunSummary: `${summaryText} Webhooks delivered: ${delivery.delivered}.`,
        lastR2Key: r2Key,
      },
      actorUpn,
    )

    return {
      ok: true,
      schedule: updated,
      summary: summaryText,
      r2Key,
      deliveredWebhooks: delivery.delivered,
      failedWebhooks: delivery.failed,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const updated = await persistScheduleRunMetadata(
      organizationId,
      schedule,
      {
        lastRunAt: Date.now(),
        lastRunStatus: 'error',
        lastRunSummary: msg,
        lastR2Key: schedule.lastR2Key,
      },
      actorUpn,
    )
    return {
      ok: false,
      schedule: updated,
      summary: msg,
      r2Key: null,
      deliveredWebhooks: 0,
      failedWebhooks: 0,
    }
  }
}

export async function runDueScheduledReports(
  nowMs: number = Date.now(),
): Promise<number> {
  const db = getDb()
  const rows = await db
    .select()
    .from(appSettings)
    .where(like(appSettings.key, `${KEY_PREFIX}%`))
    .all()

  let executed = 0
  for (const row of rows) {
    const orgId = row.key.slice(KEY_PREFIX.length).trim()
    if (!orgId) continue
    let parsed: ReportScheduleConfig
    try {
      parsed = {
        ...DEFAULT_REPORT_SCHEDULE,
        ...(JSON.parse(row.valueJson) as Partial<ReportScheduleConfig>),
      }
    } catch {
      continue
    }
    if (!isReportScheduleDue(parsed, nowMs)) continue
    await executeScheduledReportForOrg(orgId).catch((err) => {
      console.error(
        `[pocket365] Scheduled executive report failed for ${orgId}:`,
        err,
      )
    })
    executed++
  }

  return executed
}
