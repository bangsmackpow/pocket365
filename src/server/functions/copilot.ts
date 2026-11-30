import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { requireRole, requireSession } from '~/server/auth/guards'
import { recordAuditLog } from '~/server/db/audit'
import { collectCisScan } from '~/server/graph/cis-scanner'
import { getGraphClient } from '~/server/graph/client'
import {
  buildCopilotUserEnablementGuide,
  evaluateCopilotReadiness,
  type CopilotReadinessReport,
} from '~/server/graph/copilot-readiness'
import { getClientIp } from '~/server/http/proxy'

export interface CopilotOnboardingState {
  report: CopilotReadinessReport
  enablementGuideMarkdown: string
}

export const getCopilotOnboardingStateFn = createServerFn({
  method: 'GET',
}).handler(async (): Promise<CopilotOnboardingState> => {
  await requireSession()
  const graph = await getGraphClient()

  const [organization, skus, usersRes, mfaRes, groupsRes, cisScan] =
    await Promise.all([
      graph.getOrganization().catch(() => null),
      graph.listSubscribedSkus(),
      graph.listUsers({ top: 500 }),
      graph.listUserRegistrationDetails({ top: 500 }).catch(() => ({ items: [] })),
      graph.listGroups({ top: 100 }).catch(() => ({ items: [] })),
      collectCisScan().catch(() => null),
    ])

  const report = evaluateCopilotReadiness({
    organization,
    skus,
    users: usersRes.items,
    mfaRegistrations: mfaRes.items,
    cisChecks: cisScan?.checks ?? [],
    groups: groupsRes.items,
  })

  const enablementGuideMarkdown = buildCopilotUserEnablementGuide({
    orgName: report.organizationName,
    primaryDomain: report.primaryDomain,
    hasPaidCopilot: report.totalPaidCopilotSeats > 0,
    waveName: 'Wave 1: Pilot & Security Champions',
  })

  return { report, enablementGuideMarkdown }
})

const assignCopilotSchema = z.object({
  userIds: z.array(z.string().min(1)).min(1).max(25),
  skuId: z.string().uuid(),
  waveName: z.string().min(1).max(80),
})

export const assignCopilotLicenseFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => assignCopilotSchema.parse(input))
  .handler(async ({ data }) => {
    const session = await requireRole(
      'admin',
      undefined,
      'copilot.assign_license',
    )
    const graph = await getGraphClient()

    const results: Array<{ userId: string; ok: boolean; error?: string }> = []
    for (const userId of data.userIds) {
      try {
        await graph.assignUserLicenses(userId, [data.skuId], [])
        results.push({ userId, ok: true })
      } catch (err) {
        results.push({
          userId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    const succeededCount = results.filter((r) => r.ok).length

    await recordAuditLog({
      organizationId: session.organizationId,
      actorOid: session.oid,
      actorUpn: session.upn,
      actorRole: session.role,
      action: 'copilot.assign_license',
      target: `${data.waveName} (${succeededCount}/${data.userIds.length})`,
      status: succeededCount > 0 ? 'success' : 'failure',
      details: {
        skuId: data.skuId,
        waveName: data.waveName,
        requestedCount: data.userIds.length,
        succeededCount,
      },
      ipAddress: getClientIp(getRequest()),
    })

    return { ok: succeededCount > 0, succeededCount, results }
  })

const addToGroupSchema = z.object({
  userIds: z.array(z.string().min(1)).min(1).max(25),
  groupId: z.string().min(1),
  waveName: z.string().min(1).max(80),
})

export const addUsersToCopilotGroupFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => addToGroupSchema.parse(input))
  .handler(async ({ data }) => {
    const session = await requireRole(
      'admin',
      undefined,
      'copilot.add_to_pilot_group',
    )
    const graph = await getGraphClient()

    const results: Array<{ userId: string; ok: boolean; error?: string }> = []
    for (const userId of data.userIds) {
      try {
        await graph.addGroupMember(data.groupId, userId)
        results.push({ userId, ok: true })
      } catch (err) {
        results.push({
          userId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    const succeededCount = results.filter((r) => r.ok).length

    await recordAuditLog({
      organizationId: session.organizationId,
      actorOid: session.oid,
      actorUpn: session.upn,
      actorRole: session.role,
      action: 'copilot.add_to_pilot_group',
      target: `${data.waveName} -> ${data.groupId}`,
      status: succeededCount > 0 ? 'success' : 'failure',
      details: {
        groupId: data.groupId,
        waveName: data.waveName,
        requestedCount: data.userIds.length,
        succeededCount,
      },
      ipAddress: getClientIp(getRequest()),
    })

    return { ok: succeededCount > 0, succeededCount, results }
  })
