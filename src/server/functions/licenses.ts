import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { requireRole, requireSession } from '~/server/auth/guards'
import { recordAuditLog } from '~/server/db/audit'
import { getGraphClient } from '~/server/graph/client'
import {
  analyzeFreeLicenseOpportunities,
  type FreeLicenseAnalysisResult,
} from '~/server/graph/free-licenses'
import { getClientIp } from '~/server/http/proxy'

export interface FreeLicensesPageData {
  analysis: FreeLicenseAnalysisResult
  activeUsers: Array<{
    id: string
    displayName: string
    userPrincipalName: string
  }>
}

export const getFreeLicenseOpportunitiesFn = createServerFn({
  method: 'GET',
}).handler(async (): Promise<FreeLicensesPageData> => {
  await requireSession()
  const graph = await getGraphClient()

  const [skus, usersRes] = await Promise.all([
    graph.listSubscribedSkus(),
    graph.listUsers({ top: 500 }),
  ])

  const analysis = analyzeFreeLicenseOpportunities({
    skus,
    users: usersRes.items,
  })

  const activeUsers = usersRes.items
    .filter((u) => u.accountEnabled !== false)
    .map((u) => ({
      id: u.id,
      displayName: u.displayName,
      userPrincipalName: u.userPrincipalName,
    }))
    .slice(0, 250)

  return { analysis, activeUsers }
})

const assignFreeSchema = z.object({
  userId: z.string().min(1),
  skuId: z.string().uuid(),
})

export const assignFreeLicenseToUserFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => assignFreeSchema.parse(input))
  .handler(async ({ data }) => {
    const session = await requireRole('admin', undefined, 'license.assign_free')
    const graph = await getGraphClient()

    const skus = await graph.listSubscribedSkus()
    const targetSku = skus.find((s) => s.skuId === data.skuId)
    if (!targetSku) {
      throw new Error('Selected SKU was not found in this tenant.')
    }
    const available =
      (targetSku.prepaidUnits?.enabled ?? 0) - (targetSku.consumedUnits ?? 0)
    if (available <= 0) {
      throw new Error(
        `No available seats remaining for ${targetSku.skuPartNumber}.`,
      )
    }

    await graph.assignUserLicenses(data.userId, [data.skuId], [])

    await recordAuditLog({
      organizationId: session.organizationId,
      actorOid: session.oid,
      actorUpn: session.upn,
      actorRole: session.role,
      action: 'license.assign_free',
      target: `${targetSku.skuPartNumber} -> ${data.userId}`,
      status: 'success',
      details: { skuId: data.skuId, skuPartNumber: targetSku.skuPartNumber },
      ipAddress: getClientIp(getRequest()),
    })

    return {
      ok: true,
      skuPartNumber: targetSku.skuPartNumber,
    }
  })
