import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { requireRole, requireSession } from '~/server/auth/guards'
import { isAdminRole } from '~/server/auth/roles'
import { isFeatureEntitled } from '~/server/billing/entitlements'
import { putExportObject } from '~/server/cf/r2'
import { recordAuditLog } from '~/server/db/audit'
import { collectCisScan } from '~/server/graph/cis-scanner'
import { getGraphClient } from '~/server/graph/client'
import {
  buildExecutiveReport,
  type ExecutiveReportResult,
} from '~/server/graph/executive-report'
import {
  executeScheduledReportForOrg,
  getOrgReportSchedule,
  saveOrgReportSchedule,
  type ReportScheduleConfig,
} from '~/server/graph/report-schedule'
import { getClientIp } from '~/server/http/proxy'
import { buildOrgExportKey } from '~/server/orgs/service'

export type { ReportScheduleConfig }

const generateReportSchema = z.object({
  includeTechnicalAppendix: z.boolean().default(true),
  includePassedControls: z.boolean().default(false),
  frameworkFocus: z.enum(['unified', 'cis', 'nist']).default('unified'),
  preparedFor: z.string().max(120).optional(),
  archiveToR2: z.boolean().default(false),
})

export interface GeneratedReportResponse {
  report: ExecutiveReportResult
  r2Key: string | null
  downloadUrl: string | null
}

export const generateExecutiveReportFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => generateReportSchema.parse(input))
  .handler(async ({ data }): Promise<GeneratedReportResponse> => {
    const session = await requireSession()
    const cisBenchmarksEnabled = await isFeatureEntitled(
      'cis.benchmarks',
      session.organizationId,
    )
    const graph = await getGraphClient()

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
      cisBenchmarksEnabled ? collectCisScan().catch(() => null) : Promise.resolve(null),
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
        includeTechnicalAppendix: data.includeTechnicalAppendix,
        includePassedControls: data.includePassedControls,
        frameworkFocus: data.frameworkFocus,
        preparedFor: data.preparedFor,
        preparedBy: session.displayName || session.upn,
      },
    )

    let r2Key: string | null = null
    let downloadUrl: string | null = null

    if (data.archiveToR2 && isAdminRole(session.role)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const key = buildOrgExportKey(
        session.organizationId,
        'reports',
        `executive-report-${stamp}.html`,
      )
      const archived = await putExportObject({
        key,
        body: report.htmlDocument,
        contentType: 'text/html; charset=utf-8',
        customMetadata: {
          organizationId: session.organizationId,
          actorUpn: session.upn,
          includeTechnicalAppendix: String(data.includeTechnicalAppendix),
        },
      })
      if (archived.key) {
        r2Key = archived.key
        downloadUrl = `/api/exports/download?key=${encodeURIComponent(archived.key)}`
      }
    }

    await recordAuditLog({
      organizationId: session.organizationId,
      actorOid: session.oid,
      actorUpn: session.upn,
      actorRole: session.role,
      action: 'report.executive_generate',
      target: report.primaryDomain,
      status: 'success',
      details: {
        includeTechnicalAppendix: data.includeTechnicalAppendix,
        includePassedControls: data.includePassedControls,
        frameworkFocus: data.frameworkFocus,
        archivedToR2: Boolean(r2Key),
      },
      ipAddress: getClientIp(getRequest()),
    })

    return { report, r2Key, downloadUrl }
  })

export const getReportScheduleFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<ReportScheduleConfig> => {
    const session = await requireSession()
    return getOrgReportSchedule(session.organizationId)
  },
)

const saveScheduleSchema = z.object({
  enabled: z.boolean(),
  frequency: z.enum(['weekly', 'monthly']),
  dayOfWeek: z.number().int().min(0).max(6),
  dayOfMonth: z.number().int().min(1).max(28),
  hourUtc: z.number().int().min(0).max(23),
  frameworkFocus: z.enum(['unified', 'cis', 'nist']),
  includeTechnicalAppendix: z.boolean(),
  includePassedControls: z.boolean(),
  preparedFor: z.string().max(120),
  archiveToR2: z.boolean(),
})

export const saveReportScheduleFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => saveScheduleSchema.parse(input))
  .handler(async ({ data }): Promise<ReportScheduleConfig> => {
    const session = await requireRole('admin', undefined, 'report.schedule_update')
    const saved = await saveOrgReportSchedule(
      session.organizationId,
      data,
      session.upn,
    )
    await recordAuditLog({
      organizationId: session.organizationId,
      actorOid: session.oid,
      actorUpn: session.upn,
      actorRole: session.role,
      action: 'report.schedule_update',
      target: session.organizationId,
      status: 'success',
      details: {
        enabled: saved.enabled,
        frequency: saved.frequency,
        dayOfWeek: saved.dayOfWeek,
        dayOfMonth: saved.dayOfMonth,
        hourUtc: saved.hourUtc,
        archiveToR2: saved.archiveToR2,
      },
      ipAddress: getClientIp(getRequest()),
    })
    return saved
  })

export const runScheduledReportNowFn = createServerFn({ method: 'POST' }).handler(
  async () => {
    const session = await requireRole('admin', undefined, 'report.schedule_run')
    const result = await executeScheduledReportForOrg(session.organizationId, {
      actorUpn: session.upn,
    })
    await recordAuditLog({
      organizationId: session.organizationId,
      actorOid: session.oid,
      actorUpn: session.upn,
      actorRole: session.role,
      action: 'report.schedule_run',
      target: session.organizationId,
      status: result.ok ? 'success' : 'failure',
      details: {
        r2Key: result.r2Key,
        deliveredWebhooks: result.deliveredWebhooks,
        failedWebhooks: result.failedWebhooks,
        summary: result.summary,
      },
      ipAddress: getClientIp(getRequest()),
    })
    return result
  },
)
