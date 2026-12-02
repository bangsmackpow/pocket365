import { createServerFn } from '@tanstack/react-start'
import { getCurrentSession } from '~/server/auth/guards'
import { getActivePlan } from '~/server/billing/entitlements'
import { getConfig } from '~/server/config'
import {
  getEffectiveConfigReadiness,
  getEffectiveEntraConfig,
} from '~/server/setup/service'
import {
  listAccessibleTenants,
  pickActiveTenant,
} from '~/server/tenants/registry'

export const getSessionFn = createServerFn({ method: 'GET' }).handler(async () => {
  const session = await getCurrentSession()
  const cfg = getConfig()
  const [effective, plan, accessibleRows] = await Promise.all([
    getEffectiveEntraConfig(),
    getActivePlan(session?.organizationId),
    session ? listAccessibleTenants(session) : Promise.resolve([]),
  ])

  const readiness = await getEffectiveConfigReadiness(effective)

  const accessibleTenants = accessibleRows.map((t) => ({
    id: t.id,
    displayName: t.displayName,
    primaryDomain: t.primaryDomain,
    isPrimary: t.isPrimary === 1,
  }))

  const activeTenant = session
    ? pickActiveTenant(accessibleRows, session.activeTenantId)
    : null

  const needsSetup =
    cfg.deploymentMode === 'self_hosted' && !readiness.oidcConfigured

  const canManageTenants = plan.features.includes('tenants.multi_tenant')

  return {
    deploymentMode: cfg.deploymentMode,
    needsSetup,
    canManageTenants,
    user: session
      ? {
          oid: session.oid,
          upn: session.upn,
          displayName: session.displayName,
          role: session.role,
          expiresAt: session.expiresAt,
          organizationId: session.organizationId,
        }
      : null,
    activeTenantId: activeTenant?.id ?? null,
    accessibleTenants: cfg.deploymentMode === 'saas' ? accessibleTenants : [],
    tenantIdHint: activeTenant
      ? `${activeTenant.entraTenantId.slice(0, 8)}...`
      : effective.entraTenantId
        ? `${effective.entraTenantId.slice(0, 8)}...`
        : null,
    readiness,
  }
})
