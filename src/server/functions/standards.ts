import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { requireRole, requireSession } from '~/server/auth/guards'
import { requireEntitlement } from '~/server/billing/entitlements'
import { invalidateGraphCache } from '~/server/cf/cache'
import { recordAuditLog } from '~/server/db/audit'
import type { CisRemediationId } from '~/server/graph/cis-benchmarks'
import { executeCisRemediation } from '~/server/graph/cis-remediation'
import { collectCisScan } from '~/server/graph/cis-scanner'
import { getGraphClient } from '~/server/graph/client'
import {
  evaluateStandardAgainstChecks,
  SECURITY_STANDARD_PROFILES,
  STANDARD_CONTROLS,
  type SecurityStandardProfile,
  type StandardControlDefinition,
  type StandardEvaluationSummary,
} from '~/server/graph/standards'
import { getClientIp } from '~/server/http/proxy'
import { listAccessibleTenants } from '~/server/tenants/registry'

const VALID_REMEDIATION_IDS = new Set<string>(
  STANDARD_CONTROLS.map((c) => c.remediationId),
)

export interface StandardTenantOption {
  id: string
  entraTenantId: string
  displayName: string
  primaryDomain: string
  isPrimary: boolean
  status: string
}

export interface TenantDriftEvaluation {
  tenantId: string
  displayName: string
  primaryDomain: string
  ok: boolean
  error: string | null
  evaluation: StandardEvaluationSummary | null
}

export interface AppliedControlOutcome {
  remediationId: CisRemediationId
  cisRef: string
  title: string
  status: 'applied' | 'skipped' | 'failed'
  message: string
}

export interface TenantApplyResult {
  tenantId: string
  displayName: string
  primaryDomain: string
  ok: boolean
  error: string | null
  appliedCount: number
  skippedCount: number
  failedCount: number
  outcomes: AppliedControlOutcome[]
}

export const getStandardsWorkspaceFn = createServerFn({ method: 'GET' }).handler(
  async (): Promise<{
    tenants: StandardTenantOption[]
    profiles: SecurityStandardProfile[]
    controls: StandardControlDefinition[]
  }> => {
    const session = await requireSession()
    const accessible = await listAccessibleTenants(session)
    return {
      tenants: accessible.map((t) => ({
        id: t.id,
        entraTenantId: t.entraTenantId,
        displayName: t.displayName,
        primaryDomain: t.primaryDomain,
        isPrimary: t.isPrimary === 1,
        status: t.status,
      })),
      profiles: SECURITY_STANDARD_PROFILES,
      controls: STANDARD_CONTROLS,
    }
  },
)

const evaluateStandardSchema = z.object({
  tenantIds: z.array(z.string().min(1)).min(1).max(25),
  remediationIds: z.array(z.string().min(1)).min(1).max(25),
})

export const evaluateSecurityStandardFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => evaluateStandardSchema.parse(input))
  .handler(async ({ data }): Promise<{ results: TenantDriftEvaluation[] }> => {
    const session = await requireSession()
    await requireEntitlement('cis.benchmarks', session)

    const validIds = data.remediationIds.filter((id) =>
      VALID_REMEDIATION_IDS.has(id),
    ) as CisRemediationId[]
    if (validIds.length === 0) {
      throw new Error('Select at least one valid standard control.')
    }

    const accessible = await listAccessibleTenants(session)
    const accessibleById = new Map(accessible.map((t) => [t.id, t]))
    const selectedTenants = data.tenantIds
      .map((id) => accessibleById.get(id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t))

    if (selectedTenants.length === 0) {
      throw new Error('No accessible tenants selected.')
    }

    const results: TenantDriftEvaluation[] = []
    for (let i = 0; i < selectedTenants.length; i += 3) {
      const batch = selectedTenants.slice(i, i + 3)
      const batchResults = await Promise.all(
        batch.map(async (tenant): Promise<TenantDriftEvaluation> => {
          try {
            const scan = await collectCisScan(tenant.id, session.organizationId)
            const evaluation = evaluateStandardAgainstChecks(
              scan.checks,
              validIds,
            )
            return {
              tenantId: tenant.id,
              displayName: tenant.displayName,
              primaryDomain: tenant.primaryDomain,
              ok: true,
              error: null,
              evaluation,
            }
          } catch (err) {
            return {
              tenantId: tenant.id,
              displayName: tenant.displayName,
              primaryDomain: tenant.primaryDomain,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
              evaluation: null,
            }
          }
        }),
      )
      results.push(...batchResults)
    }

    return { results }
  })

const applyStandardSchema = z.object({
  tenantIds: z.array(z.string().min(1)).min(1).max(25),
  remediationIds: z.array(z.string().min(1)).min(1).max(25),
  profileId: z.string().max(64).optional(),
})

export const applySecurityStandardFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => applyStandardSchema.parse(input))
  .handler(async ({ data }): Promise<{ results: TenantApplyResult[] }> => {
    const session = await requireRole('admin', undefined, 'standards.apply')
    await requireEntitlement('cis.autofix', session)

    const validIds = data.remediationIds.filter((id) =>
      VALID_REMEDIATION_IDS.has(id),
    ) as CisRemediationId[]
    if (validIds.length === 0) {
      throw new Error('Select at least one valid standard control.')
    }

    const accessible = await listAccessibleTenants(session)
    const accessibleById = new Map(accessible.map((t) => [t.id, t]))
    const selectedTenants = data.tenantIds
      .map((id) => accessibleById.get(id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t))

    if (selectedTenants.length === 0) {
      throw new Error('No accessible tenants selected.')
    }

    const controlsById = new Map(
      STANDARD_CONTROLS.map((c) => [c.remediationId, c]),
    )
    const ipAddress = getClientIp(getRequest())
    const results: TenantApplyResult[] = []

    for (const tenant of selectedTenants) {
      try {
        const graph = await getGraphClient(tenant.id, session.organizationId)
        const scan = await collectCisScan(tenant.id, session.organizationId)
        const baseline = evaluateStandardAgainstChecks(scan.checks, validIds)
        const statusByRemId = new Map(
          baseline.controls.map((c) => [c.remediationId, c.status]),
        )

        const outcomes: AppliedControlOutcome[] = []
        let appliedCount = 0
        let skippedCount = 0
        let failedCount = 0

        for (const remId of validIds) {
          const def = controlsById.get(remId)!
          const currentStatus = statusByRemId.get(remId)
          if (currentStatus === 'pass') {
            skippedCount++
            outcomes.push({
              remediationId: remId,
              cisRef: def.cisRef,
              title: def.title,
              status: 'skipped',
              message: 'Already compliant (skipped)',
            })
            continue
          }

          try {
            const res = await executeCisRemediation(graph, remId)
            appliedCount++
            outcomes.push({
              remediationId: remId,
              cisRef: def.cisRef,
              title: def.title,
              status: 'applied',
              message: res.summary,
            })
          } catch (err) {
            failedCount++
            outcomes.push({
              remediationId: remId,
              cisRef: def.cisRef,
              title: def.title,
              status: 'failed',
              message: err instanceof Error ? err.message : String(err),
            })
          }
        }

        if (appliedCount > 0) {
          await invalidateGraphCache(graph.cacheScope, ['cis_scan'])
        }

        await recordAuditLog({
          organizationId: session.organizationId,
          actorOid: session.oid,
          actorUpn: session.upn,
          actorRole: session.role,
          action: 'standards.apply_baseline',
          target: `${tenant.displayName} (${tenant.entraTenantId})`,
          status: failedCount === 0 ? 'success' : 'failure',
          details: {
            managedTenantId: tenant.id,
            profileId: data.profileId ?? 'custom',
            requestedControls: validIds.length,
            appliedCount,
            skippedCount,
            failedCount,
          },
          ipAddress,
        })

        results.push({
          tenantId: tenant.id,
          displayName: tenant.displayName,
          primaryDomain: tenant.primaryDomain,
          ok: true,
          error: null,
          appliedCount,
          skippedCount,
          failedCount,
          outcomes,
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        await recordAuditLog({
          organizationId: session.organizationId,
          actorOid: session.oid,
          actorUpn: session.upn,
          actorRole: session.role,
          action: 'standards.apply_baseline',
          target: `${tenant.displayName} (${tenant.entraTenantId})`,
          status: 'failure',
          details: {
            managedTenantId: tenant.id,
            profileId: data.profileId ?? 'custom',
            error: message,
          },
          ipAddress,
        })
        results.push({
          tenantId: tenant.id,
          displayName: tenant.displayName,
          primaryDomain: tenant.primaryDomain,
          ok: false,
          error: message,
          appliedCount: 0,
          skippedCount: 0,
          failedCount: validIds.length,
          outcomes: [],
        })
      }
    }

    return { results }
  })
