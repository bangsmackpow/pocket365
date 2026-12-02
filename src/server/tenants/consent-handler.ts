import { eq } from 'drizzle-orm'
import { isAdminRole } from '~/server/auth/roles'
import { getSessionFromRequest, type SessionUser } from '~/server/auth/session'
import { getActivePlan } from '~/server/billing/entitlements'
import { getDb } from '~/server/db'
import { recordAuditLog } from '~/server/db/audit'
import { managedTenants, oidcStates } from '~/server/db/schema'
import {
  getGraphClient,
  invalidateTenantGraphTokenCache,
} from '~/server/graph/client'
import { buildCanonicalUrl, getClientIp } from '~/server/http/proxy'
import { DEFAULT_ORG_ID } from '~/server/orgs/service'
import {
  createManagedTenantRecord,
  evictTenantRegistryCache,
  listAllManagedTenants,
} from '~/server/tenants/registry'

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function renderStatusHtml(params: {
  status: number
  title: string
  heading: string
  message: string
  detail?: string
  ok: boolean
}): Response {
  const accent = params.ok ? '#059669' : '#dc2626'
  const badgeBg = params.ok ? '#ecfdf5' : '#fef2f2'
  const badgeText = params.ok ? '#065f46' : '#991b1b'
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #0f172a; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
    .card { max-width: 480px; width: 100%; background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 32px; box-shadow: 0 10px 25px rgba(15, 23, 42, 0.06); }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; background: ${badgeBg}; color: ${badgeText}; border: 1px solid ${accent}33; }
    h1 { margin: 16px 0 8px; font-size: 22px; line-height: 1.25; }
    p { margin: 0; font-size: 14px; line-height: 1.6; color: #475569; }
    .detail { margin-top: 14px; padding: 12px; border-radius: 10px; background: #f1f5f9; font-size: 13px; color: #1e293b; word-break: break-word; }
    .foot { margin-top: 20px; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${params.ok ? 'Connected' : 'Connection Error'}</span>
    <h1>${escapeHtml(params.heading)}</h1>
    <p>${escapeHtml(params.message)}</p>
    ${params.detail ? `<div class="detail">${escapeHtml(params.detail)}</div>` : ''}
    <div class="foot">Pocket365 • Built by Vets</div>
  </div>
</body>
</html>`

  return new Response(html, {
    status: params.status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

/**
 * Shared handler for Microsoft Entra ID tenant Admin Consent callbacks.
 * Supports both MSP admins signed into Pocket365 (redirects to `/tenants`) and
 * external customer Global Admins clicking an emailed link (renders an HTML status page)
 * by validating the single-use `consent_*` state token bound to the target organization.
 */
export async function handleTenantAdminConsentCallback(
  request: Request,
): Promise<Response> {
  const url = new URL(request.url)
  const errorParam = url.searchParams.get('error')
  const errorDesc = url.searchParams.get('error_description')
  const state = url.searchParams.get('state') || ''
  const entraTenantId = url.searchParams.get('tenant') || ''
  const adminConsent = url.searchParams.get('admin_consent') === 'True'

  let session: SessionUser | null = null
  try {
    session = await getSessionFromRequest(request)
  } catch {
    session = null
  }

  const respondError = (message: string, status = 400): Response => {
    if (session) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: buildCanonicalUrl(
            `/tenants?error=${encodeURIComponent(message)}`,
            request,
          ),
          'Cache-Control': 'no-store',
        },
      })
    }
    return renderStatusHtml({
      status,
      title: 'Connection Failed — Pocket365',
      heading: 'Unable to Complete Microsoft 365 Connection',
      message,
      ok: false,
    })
  }

  const respondSuccess = (displayName: string): Response => {
    if (session) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: buildCanonicalUrl('/tenants?onboarded=1', request),
          'Cache-Control': 'no-store',
        },
      })
    }
    return renderStatusHtml({
      status: 200,
      title: 'Microsoft 365 Connected — Pocket365',
      heading: 'Microsoft 365 Tenant Connected',
      message:
        'Your tenant has been connected to Pocket365. You may safely close this window.',
      detail: displayName,
      ok: true,
    })
  }

  if (!state) {
    return respondError(errorDesc || errorParam || 'Missing admin consent state.')
  }

  const db = getDb()
  const tx = await db
    .select()
    .from(oidcStates)
    .where(eq(oidcStates.state, state))
    .get()

  // Enforce single-use regardless of whether consent succeeds or fails
  if (tx) {
    await db.delete(oidcStates).where(eq(oidcStates.state, state)).run()
  }

  if (
    !tx ||
    tx.codeVerifier !== 'admin_consent' ||
    tx.expiresAt < Date.now()
  ) {
    return respondError(
      'Invalid or expired admin consent link. Please request a fresh onboarding link.',
    )
  }

  if (errorParam || !adminConsent || !entraTenantId) {
    return respondError(
      errorDesc || errorParam || 'Admin consent was not granted.',
    )
  }

  try {
    const [nonceOrgId, nonceActorUpn] = (tx.nonce || '').split('|')
    const orgId = tx.cookieBindingHash || nonceOrgId || DEFAULT_ORG_ID
    const initiatorUpn = nonceActorUpn || 'admin_consent'

    if (session) {
      if (!isAdminRole(session.role)) {
        return respondError('Admin role required to complete tenant onboarding.', 403)
      }
      if (session.organizationId !== orgId) {
        return respondError(
          'Admin consent state does not match your active organization.',
          403,
        )
      }
    }

    const plan = await getActivePlan(orgId)
    if (
      plan.enforcement === 'strict' &&
      !plan.features.includes('tenants.multi_tenant')
    ) {
      throw new Error(
        `Feature "tenants.multi_tenant" requires a higher Pocket365 plan (current tier: ${plan.tier}).`,
      )
    }

    const existingList = await listAllManagedTenants(orgId)
    const already = existingList.find(
      (t) => t.entraTenantId.toLowerCase() === entraTenantId.toLowerCase(),
    )

    let record = already
    if (!record) {
      if (
        plan.enforcement === 'strict' &&
        existingList.length >= plan.maxTenants
      ) {
        throw new Error(
          `Tenant quota reached (${plan.maxTenants} max on ${plan.tier} plan).`,
        )
      }
      record = await createManagedTenantRecord({
        organizationId: orgId,
        entraTenantId,
        displayName: `Tenant ${entraTenantId.slice(0, 8)}`,
        connectionMode: 'admin_consent',
        createdBy: session?.upn || initiatorUpn,
      })
    }

    let resolvedDisplayName = record.displayName
    // Flush any cached KV token so newly consented roles take effect immediately, then probe /organization
    try {
      await invalidateTenantGraphTokenCache(record.id, orgId)
      const client = await getGraphClient(record.id, orgId)
      const org = await client.getOrganization({ forceRefresh: true })
      if (org) {
        const primaryDomain =
          org.verifiedDomains.find((d) => d.isDefault)?.name ||
          org.verifiedDomains[0]?.name ||
          ''
        resolvedDisplayName = org.displayName || record.displayName
        await db
          .update(managedTenants)
          .set({
            displayName: resolvedDisplayName,
            primaryDomain,
            status: 'active',
            lastHealthCheckAt: Date.now(),
            lastHealthError: null,
            updatedAt: Date.now(),
          })
          .where(eq(managedTenants.id, record.id))
          .run()
      }
    } catch (probeErr) {
      await db
        .update(managedTenants)
        .set({
          lastHealthCheckAt: Date.now(),
          lastHealthError:
            probeErr instanceof Error ? probeErr.message : String(probeErr),
          updatedAt: Date.now(),
        })
        .where(eq(managedTenants.id, record.id))
        .run()
    }
    evictTenantRegistryCache(orgId)

    await recordAuditLog({
      organizationId: orgId,
      actorOid: session?.oid || 'external_admin_consent',
      actorUpn: session?.upn || initiatorUpn,
      actorRole: session?.role || 'admin',
      action: 'tenant.onboard_consent',
      target: entraTenantId,
      status: 'success',
      details: {
        managedTenantId: record.id,
        externalAdmin: !session,
      },
      ipAddress: getClientIp(request),
    })

    return respondSuccess(resolvedDisplayName)
  } catch (err) {
    return respondError(err instanceof Error ? err.message : String(err), 400)
  }
}
