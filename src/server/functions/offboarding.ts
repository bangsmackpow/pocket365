import crypto from 'node:crypto'
import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { z } from 'zod'
import { requireRole, requireSession } from '~/server/auth/guards'
import { recordAuditLog } from '~/server/db/audit'
import {
  getGraphClient,
  GraphApiError,
  type GraphUser,
} from '~/server/graph/client'
import {
  buildOffboardingCertificateHtml,
  type OffboardingStepOutcome,
} from '~/server/graph/offboarding'
import { getClientIp } from '~/server/http/proxy'

function generateRandomizedPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const lower = 'abcdefghijkmnopqrstuvwxyz'
  const digits = '23456789'
  const symbols = '!@#$%^&*_-+='
  const all = upper + lower + digits + symbols
  const pick = (pool: string) => pool[crypto.randomInt(pool.length)]!

  const chars = [
    pick(upper),
    pick(upper),
    pick(lower),
    pick(lower),
    pick(digits),
    pick(digits),
    pick(symbols),
    pick(symbols),
  ]
  for (let i = chars.length; i < 24; i++) {
    chars.push(pick(all))
  }
  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1)
    ;[chars[i], chars[j]] = [chars[j]!, chars[i]!]
  }
  return chars.join('')
}

export interface OffboardingUserPreview {
  user: {
    id: string
    displayName: string
    userPrincipalName: string
    mail: string | null
    accountEnabled: boolean | null
    jobTitle: string | null
    department: string | null
  }
  licenses: Array<{ skuId: string; skuPartNumber: string }>
  groups: Array<{ id: string; displayName: string; kind: string }>
  directoryRoles: Array<{ id: string; displayName: string }>
}

const searchUsersSchema = z.object({
  search: z.string().max(120).optional(),
})

export const searchOffboardingUsersFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => searchUsersSchema.parse(input ?? {}))
  .handler(
    async ({
      data,
    }): Promise<{
      users: Array<{
        id: string
        displayName: string
        userPrincipalName: string
        accountEnabled: boolean | null
        jobTitle: string | null
        department: string | null
        licenseCount: number
      }>
    }> => {
      await requireSession()
      const graph = await getGraphClient()
      const page = await graph.listUsers({
        search: data.search?.trim() || undefined,
        top: 25,
      })
      return {
        users: page.items.map((u: GraphUser) => ({
          id: u.id,
          displayName: u.displayName,
          userPrincipalName: u.userPrincipalName,
          accountEnabled: u.accountEnabled,
          jobTitle: u.jobTitle,
          department: u.department,
          licenseCount: u.assignedLicenses?.length ?? 0,
        })),
      }
    },
  )

const previewSchema = z.object({
  userId: z.string().min(1).max(128),
})

export const previewUserOffboardingFn = createServerFn({ method: 'GET' })
  .validator((input: unknown) => previewSchema.parse(input))
  .handler(async ({ data }): Promise<OffboardingUserPreview> => {
    await requireRole('admin', undefined, 'user.offboard_preview')
    const graph = await getGraphClient()

    const [user, memberships, roles, skus] = await Promise.all([
      graph.getUser(data.userId),
      graph.listUserDirectMemberships(data.userId).catch(() => []),
      graph.listDirectoryRolesWithMembers().catch(() => []),
      graph.listSubscribedSkus().catch(() => []),
    ])

    const skuNameById = new Map(skus.map((s) => [s.skuId, s.skuPartNumber]))
    const licenses = (user.assignedLicenses ?? []).map((l) => ({
      skuId: l.skuId,
      skuPartNumber: skuNameById.get(l.skuId) ?? l.skuId,
    }))

    const groups = memberships
      .filter((m) => m['@odata.type'] === '#microsoft.graph.group')
      .map((m) => ({
        id: m.id,
        displayName: m.displayName || m.id,
        kind: m.groupTypes?.includes('Unified')
          ? 'Microsoft 365'
          : m.securityEnabled
            ? 'Security'
            : 'Distribution',
      }))

    const directoryRoles = roles
      .filter((r) => (r.members ?? []).some((m) => m.id === user.id))
      .map((r) => ({ id: r.id, displayName: r.displayName }))

    return {
      user: {
        id: user.id,
        displayName: user.displayName,
        userPrincipalName: user.userPrincipalName,
        mail: user.mail,
        accountEnabled: user.accountEnabled,
        jobTitle: user.jobTitle,
        department: user.department,
      },
      licenses,
      groups,
      directoryRoles,
    }
  })

const executeOffboardingSchema = z.object({
  userId: z.string().min(1).max(128),
  ticketRef: z.string().max(80).optional(),
  autoReplyMessage: z.string().max(2000).optional(),
  steps: z.object({
    blockSignIn: z.boolean(),
    revokeSessions: z.boolean(),
    scramblePassword: z.boolean(),
    removeDirectoryRoles: z.boolean(),
    removeGroups: z.boolean(),
    clearManager: z.boolean(),
    setAutoReply: z.boolean(),
    removeLicenses: z.boolean(),
  }),
})

export interface OffboardingRunResult {
  certificateId: string
  executedAt: string
  targetUser: {
    id: string
    displayName: string
    userPrincipalName: string
  }
  outcomes: OffboardingStepOutcome[]
  htmlCertificate: string
}

export const executeOffboardingRunbookFn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => executeOffboardingSchema.parse(input))
  .handler(async ({ data }): Promise<OffboardingRunResult> => {
    const session = await requireRole('admin', undefined, 'user.offboard_runbook')
    const graph = await getGraphClient()
    const ipAddress = getClientIp(getRequest())

    const [user, org] = await Promise.all([
      graph.getUser(data.userId),
      graph.getOrganization().catch(() => null),
    ])

    if (
      user.id === session.oid ||
      user.userPrincipalName.toLowerCase() === session.upn.toLowerCase()
    ) {
      throw new Error(
        'Refusing to offboard the currently signed-in administrator account.',
      )
    }

    const certificateId = `OFF-${crypto.randomUUID().slice(0, 8).toUpperCase()}`
    const outcomes: OffboardingStepOutcome[] = []
    const nowIso = () => new Date().toISOString()

    // 1. Block sign-in
    if (data.steps.blockSignIn) {
      try {
        await graph.setUserAccountEnabled(user.id, false)
        outcomes.push({
          step: 'block_signin',
          label: 'Block Account Sign-In',
          status: 'success',
          detail: 'Disabled accountEnabled flag in Entra ID.',
          executedAt: nowIso(),
        })
      } catch (err) {
        outcomes.push({
          step: 'block_signin',
          label: 'Block Account Sign-In',
          status: 'failed',
          detail: err instanceof Error ? err.message : String(err),
          executedAt: nowIso(),
        })
      }
    }

    // 2. Revoke sessions & refresh tokens
    if (data.steps.revokeSessions) {
      try {
        await graph.revokeUserSignInSessions(user.id)
        outcomes.push({
          step: 'revoke_sessions',
          label: 'Revoke Active Sessions & Refresh Tokens',
          status: 'success',
          detail: 'Invalidated all refresh tokens and active Microsoft 365 sessions.',
          executedAt: nowIso(),
        })
      } catch (err) {
        outcomes.push({
          step: 'revoke_sessions',
          label: 'Revoke Active Sessions & Refresh Tokens',
          status: 'failed',
          detail: err instanceof Error ? err.message : String(err),
          executedAt: nowIso(),
        })
      }
    }

    // 3. Scramble password (never logged or returned)
    if (data.steps.scramblePassword) {
      try {
        const randomized = generateRandomizedPassword()
        await graph.resetUserPassword(user.id, randomized, true)
        outcomes.push({
          step: 'scramble_password',
          label: 'Scramble Password',
          status: 'success',
          detail:
            'Rotated password to a non-retained 24-character cryptographic secret.',
          executedAt: nowIso(),
        })
      } catch (err) {
        outcomes.push({
          step: 'scramble_password',
          label: 'Scramble Password',
          status: 'failed',
          detail: err instanceof Error ? err.message : String(err),
          executedAt: nowIso(),
        })
      }
    }

    // 4. Remove privileged directory roles
    if (data.steps.removeDirectoryRoles) {
      try {
        const roles = await graph.listDirectoryRolesWithMembers()
        const assigned = roles.filter((r) =>
          (r.members ?? []).some((m) => m.id === user.id),
        )
        if (assigned.length === 0) {
          outcomes.push({
            step: 'remove_directory_roles',
            label: 'Remove Directory Admin Roles',
            status: 'skipped',
            detail: 'User held no privileged directory roles.',
            executedAt: nowIso(),
          })
        } else {
          let removed = 0
          const errs: string[] = []
          for (const role of assigned) {
            try {
              await graph.removeDirectoryRoleMember(role.id, user.id)
              removed++
            } catch (e) {
              errs.push(
                `${role.displayName}: ${e instanceof Error ? e.message : String(e)}`,
              )
            }
          }
          outcomes.push({
            step: 'remove_directory_roles',
            label: 'Remove Directory Admin Roles',
            status: errs.length === 0 ? 'success' : 'failed',
            detail:
              errs.length === 0
                ? `Removed from ${removed} directory role(s): ${assigned.map((r) => r.displayName).join(', ')}`
                : `Removed ${removed}/${assigned.length}. Errors: ${errs.join('; ')}`,
            executedAt: nowIso(),
          })
        }
      } catch (err) {
        outcomes.push({
          step: 'remove_directory_roles',
          label: 'Remove Directory Admin Roles',
          status: 'failed',
          detail: err instanceof Error ? err.message : String(err),
          executedAt: nowIso(),
        })
      }
    }

    // 5. Remove direct group memberships
    if (data.steps.removeGroups) {
      try {
        const memberships = await graph.listUserDirectMemberships(user.id)
        const groups = memberships.filter(
          (m) => m['@odata.type'] === '#microsoft.graph.group',
        )
        if (groups.length === 0) {
          outcomes.push({
            step: 'remove_groups',
            label: 'Remove Group Memberships',
            status: 'skipped',
            detail: 'User had no direct group memberships.',
            executedAt: nowIso(),
          })
        } else {
          let removed = 0
          const failedNames: string[] = []
          for (const g of groups) {
            try {
              await graph.removeGroupMember(g.id, user.id)
              removed++
            } catch {
              failedNames.push(g.displayName || g.id)
            }
          }
          outcomes.push({
            step: 'remove_groups',
            label: 'Remove Group Memberships',
            status:
              failedNames.length === 0
                ? 'success'
                : removed > 0
                  ? 'success'
                  : 'failed',
            detail:
              failedNames.length === 0
                ? `Removed from ${removed} direct group(s).`
                : `Removed from ${removed} group(s); ${failedNames.length} dynamic/synced group(s) could not be modified (${failedNames.slice(0, 3).join(', ')}).`,
            executedAt: nowIso(),
          })
        }
      } catch (err) {
        outcomes.push({
          step: 'remove_groups',
          label: 'Remove Group Memberships',
          status: 'failed',
          detail: err instanceof Error ? err.message : String(err),
          executedAt: nowIso(),
        })
      }
    }

    // 6. Clear manager relationship
    if (data.steps.clearManager) {
      try {
        await graph.clearUserManager(user.id)
        outcomes.push({
          step: 'clear_manager',
          label: 'Clear Reporting Manager',
          status: 'success',
          detail: 'Removed organizational manager reference.',
          executedAt: nowIso(),
        })
      } catch (err) {
        if (err instanceof GraphApiError && err.status === 404) {
          outcomes.push({
            step: 'clear_manager',
            label: 'Clear Reporting Manager',
            status: 'skipped',
            detail: 'No manager was assigned to this account.',
            executedAt: nowIso(),
          })
        } else {
          outcomes.push({
            step: 'clear_manager',
            label: 'Clear Reporting Manager',
            status: 'failed',
            detail: err instanceof Error ? err.message : String(err),
            executedAt: nowIso(),
          })
        }
      }
    }

    // 7. Set Out-of-Office Auto-Reply
    if (data.steps.setAutoReply) {
      try {
        const replyText =
          data.autoReplyMessage?.trim() ||
          `${user.displayName} is no longer with the organization. Please contact our main office or your account representative for assistance.`
        await graph.updateUserAutoReplies(user.id, {
          status: 'alwaysEnabled',
          externalAudience: 'all',
          internalReplyMessage: replyText,
          externalReplyMessage: replyText,
        })
        outcomes.push({
          step: 'set_auto_reply',
          label: 'Enable Out-of-Office Auto-Reply',
          status: 'success',
          detail: 'Configured internal and external automatic replies on mailbox.',
          executedAt: nowIso(),
        })
      } catch (err) {
        outcomes.push({
          step: 'set_auto_reply',
          label: 'Enable Out-of-Office Auto-Reply',
          status: 'failed',
          detail: err instanceof Error ? err.message : String(err),
          executedAt: nowIso(),
        })
      }
    }

    // 8. Reclaim / remove paid licenses
    if (data.steps.removeLicenses) {
      try {
        const skuIds = (user.assignedLicenses ?? []).map((l) => l.skuId)
        if (skuIds.length === 0) {
          outcomes.push({
            step: 'remove_licenses',
            label: 'Reclaim Assigned Licenses',
            status: 'skipped',
            detail: 'No directly assigned licenses found on account.',
            executedAt: nowIso(),
          })
        } else {
          await graph.assignUserLicenses(user.id, [], skuIds)
          outcomes.push({
            step: 'remove_licenses',
            label: 'Reclaim Assigned Licenses',
            status: 'success',
            detail: `Removed ${skuIds.length} assigned license SKU(s) back to tenant pool.`,
            executedAt: nowIso(),
          })
        }
      } catch (err) {
        outcomes.push({
          step: 'remove_licenses',
          label: 'Reclaim Assigned Licenses',
          status: 'failed',
          detail: err instanceof Error ? err.message : String(err),
          executedAt: nowIso(),
        })
      }
    }

    const executedAt = nowIso()
    const failedCount = outcomes.filter((o) => o.status === 'failed').length
    const succeededCount = outcomes.filter((o) => o.status === 'success').length

    const primaryDomain =
      org?.verifiedDomains?.find((d) => d.isDefault)?.name ??
      org?.verifiedDomains?.[0]?.name ??
      ''

    const htmlCertificate = buildOffboardingCertificateHtml({
      certificateId,
      executedAt,
      tenantName: org?.displayName ?? 'Microsoft 365 Tenant',
      primaryDomain,
      operatorUpn: session.upn,
      operatorName: session.displayName,
      ticketRef: data.ticketRef?.trim() || null,
      targetUser: {
        id: user.id,
        displayName: user.displayName,
        userPrincipalName: user.userPrincipalName,
        jobTitle: user.jobTitle,
        department: user.department,
      },
      outcomes,
    })

    await recordAuditLog({
      organizationId: session.organizationId,
      actorOid: session.oid,
      actorUpn: session.upn,
      actorRole: session.role,
      action: 'user.offboard_runbook',
      target: user.userPrincipalName,
      status: failedCount === 0 ? 'success' : 'failure',
      details: {
        certificateId,
        ticketRef: data.ticketRef?.trim() || null,
        stepsRequested: outcomes.length,
        succeededCount,
        failedCount,
        steps: outcomes.map((o) => ({ step: o.step, status: o.status })),
      },
      ipAddress,
    })

    return {
      certificateId,
      executedAt,
      targetUser: {
        id: user.id,
        displayName: user.displayName,
        userPrincipalName: user.userPrincipalName,
      },
      outcomes,
      htmlCertificate,
    }
  })
