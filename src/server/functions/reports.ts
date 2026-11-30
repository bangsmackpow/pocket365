import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { requireSession } from '~/server/auth/guards'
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
import { getClientIp } from '~/server/http/proxy'
import { buildOrgExportKey } from '~/server/orgs/service'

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
