import crypto from 'node:crypto'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { isAdminRole } from '~/server/auth/roles'
import { evictSessionCache, type SessionUser } from '~/server/auth/session'
import { getConfig } from '~/server/config'
import { getDb } from '~/server/db'
import {
  managedTenants,
  oidcStates,
  organizations,
  sessions,
  tenantAccess,
  type ManagedTenantRow,
  type TenantConnectionMode,
} from '~/server/db/schema'
import type { TenantGraphCredentials } from '~/server/graph/auth'
import { buildCanonicalUrl } from '~/server/http/proxy'
import { DEFAULT_ORG_ID } from '~/server/orgs/service'
import { decryptSecret, encryptSecret } from '~/server/security/crypto'
import {
  getEffectiveEntraConfig,
  type EffectiveEntraConfig,
} from '~/server/setup/service'

const TENANT_CACHE_TTL_MS = 30_000
const seededOrgIds = new Set<string>()
const tenantListCache = new Map<
  string,
  { rows: ManagedTenantRow[]; cachedAt: number }
>()

export function evictTenantRegistryCache(organizationId?: string): void {
  if (organizationId) {
    tenantListCache.delete(organizationId)
    seededOrgIds.delete(organizationId)
  } else {
    tenantListCache.clear()
    seededOrgIds.clear()
  }
}

export function pickActiveTenant(
  accessible: ManagedTenantRow[],
  activeTenantId: string | null,
): ManagedTenantRow | null {
  if (activeTenantId) {
    const match = accessible.find((t) => t.id === activeTenantId)
    if (match) return match
  }
  return accessible.find((t) => t.isPrimary === 1) ?? accessible[0] ?? null
}

/**
 * In `self_hosted` mode, ensures the primary tenant configured via ENTRA_TENANT_ID
 * or the `/setup` wizard is seeded into `managed_tenants` under the default organization.
 * In `saas` mode, organizations connect their own M365 tenants via Admin Consent.
 */
export async function ensurePrimaryTenantSeeded(
  organizationId = DEFAULT_ORG_ID,
): Promise<ManagedTenantRow | null> {
  const cfg = getConfig()
  const db = getDb()
  const effective = await getEffectiveEntraConfig()
  const defaultClientId =
    cfg.graphClientId ||
    effective.graphClientId ||
    cfg.oidcClientId ||
    effective.oidcClientId ||
    ''

  if (organizationId !== DEFAULT_ORG_ID) {
    const org = await db
      .select()
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .get()
    if (!org || !org.homeEntraTenantId) return null

    const anyExisting = await db
      .select()
      .from(managedTenants)
      .where(eq(managedTenants.organizationId, organizationId))
      .all()

    if (anyExisting.length > 0) {
      let healed = false
      for (const t of anyExisting) {
        if (!t.clientId && defaultClientId) {
          await db
            .update(managedTenants)
            .set({ clientId: defaultClientId, updatedAt: Date.now() })
            .where(eq(managedTenants.id, t.id))
            .run()
          t.clientId = defaultClientId
          healed = true
        }
      }
      if (healed) {
        tenantListCache.delete(organizationId)
      }
      const picked =
        anyExisting.find((t) => t.isPrimary === 1) ||
        anyExisting.find((t) => t.entraTenantId === org.homeEntraTenantId) ||
        anyExisting[0] ||
        null
      if (picked) {
        seededOrgIds.add(organizationId)
      }
      return picked
    }

    const domainPart = org.ownerUpn.includes('@')
      ? org.ownerUpn.split('@')[1]
      : ''
    const now = Date.now()

    // Adopt any legacy row created under DEFAULT_ORG_ID (e.g. before SaaS org provisioning)
    // so an existing entra_tenant_id row is re-homed instead of colliding on UNIQUE constraints.
    const legacyDefault = await db
      .select()
      .from(managedTenants)
      .where(
        and(
          eq(managedTenants.organizationId, DEFAULT_ORG_ID),
          eq(managedTenants.entraTenantId, org.homeEntraTenantId),
        ),
      )
      .get()

    if (legacyDefault) {
      const nextDisplayName =
        legacyDefault.displayName && legacyDefault.displayName !== 'Primary Tenant'
          ? legacyDefault.displayName
          : org.name || (domainPart ? domainPart : `Tenant ${org.homeEntraTenantId.slice(0, 8)}`)
      const nextPrimaryDomain = legacyDefault.primaryDomain || domainPart || ''
      const nextConnectionMode: TenantConnectionMode =
        legacyDefault.connectionMode === 'env_primary'
          ? 'admin_consent'
          : legacyDefault.connectionMode
      const nextClientId = legacyDefault.clientId || defaultClientId

      await db
        .update(managedTenants)
        .set({
          organizationId,
          displayName: nextDisplayName,
          primaryDomain: nextPrimaryDomain,
          connectionMode: nextConnectionMode,
          clientId: nextClientId,
          isPrimary: 1,
          updatedAt: now,
        })
        .where(eq(managedTenants.id, legacyDefault.id))
        .run()

      await db
        .update(tenantAccess)
        .set({ organizationId })
        .where(
          and(
            eq(tenantAccess.managedTenantId, legacyDefault.id),
            eq(tenantAccess.organizationId, DEFAULT_ORG_ID),
          ),
        )
        .run()

      console.info(
        `[Pocket365 Tenants] Adopted legacy default-org tenant row ${legacyDefault.id} (entraTenantId=${org.homeEntraTenantId}) into organization ${organizationId}`,
      )

      seededOrgIds.add(organizationId)
      tenantListCache.delete(organizationId)
      tenantListCache.delete(DEFAULT_ORG_ID)
      seededOrgIds.delete(DEFAULT_ORG_ID)

      return {
        ...legacyDefault,
        organizationId,
        displayName: nextDisplayName,
        primaryDomain: nextPrimaryDomain,
        connectionMode: nextConnectionMode,
        clientId: nextClientId,
        isPrimary: 1,
        updatedAt: now,
      }
    }

    const row: ManagedTenantRow = {
      id: crypto.randomUUID(),
      organizationId,
      entraTenantId: org.homeEntraTenantId,
      displayName: org.name || (domainPart ? domainPart : `Tenant ${org.homeEntraTenantId.slice(0, 8)}`),
      primaryDomain: domainPart || '',
      connectionMode: 'admin_consent',
      clientId: defaultClientId,
      clientSecretEnc: null,
      certThumbprint: null,
      certPrivateKeyEnc: null,
      isPrimary: 1,
      status: 'active',
      lastHealthCheckAt: null,
      lastHealthError: null,
      lastCisScorePct: null,
      lastMfaCoveragePct: null,
      createdBy: org.ownerUpn || 'system:auto_org',
      createdAt: now,
      updatedAt: now,
    }
    try {
      await db.insert(managedTenants).values(row).run()
      seededOrgIds.add(organizationId)
      tenantListCache.delete(organizationId)
      return row
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/UNIQUE/i.test(msg)) {
        const raced = await db
          .select()
          .from(managedTenants)
          .where(
            and(
              eq(managedTenants.organizationId, organizationId),
              eq(managedTenants.entraTenantId, org.homeEntraTenantId),
            ),
          )
          .get()
        if (raced) {
          seededOrgIds.add(organizationId)
          tenantListCache.delete(organizationId)
          return raced
        }
      }
      throw err
    }
  }

  const primaryTenantId = cfg.entraTenantId || effective.entraTenantId
  if (!primaryTenantId) return null

  const existing = await db
    .select()
    .from(managedTenants)
    .where(
      and(
        eq(managedTenants.organizationId, DEFAULT_ORG_ID),
        eq(managedTenants.entraTenantId, primaryTenantId),
      ),
    )
    .get()

  if (existing) {
    if (!existing.clientId && defaultClientId) {
      await db
        .update(managedTenants)
        .set({ clientId: defaultClientId, updatedAt: Date.now() })
        .where(eq(managedTenants.id, existing.id))
        .run()
      existing.clientId = defaultClientId
      tenantListCache.delete(DEFAULT_ORG_ID)
    }
    seededOrgIds.add(DEFAULT_ORG_ID)
    return existing
  }

  const now = Date.now()
  const row: ManagedTenantRow = {
    id: crypto.randomUUID(),
    organizationId: DEFAULT_ORG_ID,
    entraTenantId: primaryTenantId,
    displayName: 'Primary Tenant',
    primaryDomain: '',
    connectionMode: 'env_primary',
    clientId: defaultClientId,
    clientSecretEnc: null,
    certThumbprint: null,
    certPrivateKeyEnc: null,
    isPrimary: 1,
    status: 'active',
    lastHealthCheckAt: null,
    lastHealthError: null,
    lastCisScorePct: null,
    lastMfaCoveragePct: null,
    createdBy: effective.source === 'd1_setup' ? 'system:setup' : 'system:env',
    createdAt: now,
    updatedAt: now,
  }

  await db.insert(managedTenants).values(row).run()
  seededOrgIds.add(DEFAULT_ORG_ID)
  tenantListCache.delete(DEFAULT_ORG_ID)
  return row
}

export async function listAllManagedTenants(
  organizationId = DEFAULT_ORG_ID,
): Promise<ManagedTenantRow[]> {
  const cached = tenantListCache.get(organizationId)
  if (cached && Date.now() - cached.cachedAt < TENANT_CACHE_TTL_MS) {
    return [...cached.rows]
  }

  if (!seededOrgIds.has(organizationId)) {
    await ensurePrimaryTenantSeeded(organizationId)
  }

  const db = getDb()
  const rows = await db
    .select()
    .from(managedTenants)
    .where(eq(managedTenants.organizationId, organizationId))
    .orderBy(asc(managedTenants.createdAt))
    .all()

  tenantListCache.set(organizationId, { rows, cachedAt: Date.now() })
  return [...rows]
}

export async function getManagedTenantById(
  id: string,
  organizationId?: string,
): Promise<ManagedTenantRow | null> {
  if (organizationId) {
    const cached = tenantListCache.get(organizationId)
    if (cached && Date.now() - cached.cachedAt < TENANT_CACHE_TTL_MS) {
      return cached.rows.find((r) => r.id === id) ?? null
    }
  }

  const targetOrg = organizationId ?? DEFAULT_ORG_ID
  if (!seededOrgIds.has(targetOrg)) {
    await ensurePrimaryTenantSeeded(targetOrg)
  }
  const db = getDb()
  const whereClause = organizationId
    ? and(
        eq(managedTenants.id, id),
        eq(managedTenants.organizationId, organizationId),
      )
    : eq(managedTenants.id, id)

  return (
    (await db.select().from(managedTenants).where(whereClause).get()) ?? null
  )
}

/**
 * Returns managed tenants accessible to the signed-in user strictly within
 * their own `organizationId`.
 */
export async function listAccessibleTenants(
  session: SessionUser,
): Promise<ManagedTenantRow[]> {
  const orgId = session.organizationId || DEFAULT_ORG_ID
  const all = await listAllManagedTenants(orgId)
  if (isAdminRole(session.role)) {
    return all
  }

  const db = getDb()
  const principals = [session.upn.toLowerCase(), session.oid.toLowerCase()]
  const grants = await db
    .select()
    .from(tenantAccess)
    .where(
      and(
        eq(tenantAccess.organizationId, orgId),
        inArray(tenantAccess.principal, principals),
      ),
    )
    .all()

  if (grants.length === 0) {
    return all.filter((t) => t.isPrimary === 1)
  }

  const allowedIds = new Set(grants.map((g) => g.managedTenantId))
  return all.filter((t) => allowedIds.has(t.id))
}

export async function canAccessTenant(
  session: SessionUser,
  managedTenantId: string,
): Promise<boolean> {
  const accessible = await listAccessibleTenants(session)
  return accessible.some((t) => t.id === managedTenantId)
}

export async function resolveActiveTenantForSession(
  session: SessionUser | null,
): Promise<ManagedTenantRow | null> {
  if (!session) {
    const all = await listAllManagedTenants(DEFAULT_ORG_ID)
    return pickActiveTenant(all, null)
  }

  const accessible = await listAccessibleTenants(session)
  return pickActiveTenant(accessible, session.activeTenantId)
}

export async function setSessionActiveTenant(
  session: SessionUser,
  managedTenantId: string,
): Promise<ManagedTenantRow> {
  const orgId = session.organizationId || DEFAULT_ORG_ID
  const target = await getManagedTenantById(managedTenantId, orgId)
  if (!target) {
    throw new Error('Managed tenant not found.')
  }
  if (!(await canAccessTenant(session, target.id))) {
    throw new Error('Forbidden: you do not have access to this managed tenant.')
  }

  const db = getDb()
  await db
    .update(sessions)
    .set({ activeTenantId: target.id })
    .where(
      and(
        eq(sessions.id, session.sessionId),
        eq(sessions.organizationId, orgId),
      ),
    )
    .run()

  evictSessionCache(session.sessionId)

  return target
}

/**
 * Resolves isolated Microsoft Graph app-only credentials for a specific managed tenant.
 * Never leaks secrets across tenant or organization boundaries.
 */
export function resolveTenantGraphCredentials(
  tenant: ManagedTenantRow,
  effective?: Partial<EffectiveEntraConfig>,
): TenantGraphCredentials {
  const cfg = getConfig()
  const organizationId = tenant.organizationId || DEFAULT_ORG_ID
  const fallbackClientId =
    tenant.clientId ||
    cfg.graphClientId ||
    effective?.graphClientId ||
    cfg.oidcClientId ||
    effective?.oidcClientId ||
    ''
  const fallbackClientSecret =
    cfg.graphClientSecret ||
    effective?.graphClientSecret ||
    cfg.oidcClientSecret ||
    effective?.oidcClientSecret ||
    undefined
  const fallbackCertThumbprint =
    cfg.graphCertThumbprint || effective?.graphCertThumbprint || undefined
  const fallbackCertPrivateKey =
    cfg.graphCertPrivateKey || effective?.graphCertPrivateKey || undefined

  if (tenant.connectionMode === 'env_primary') {
    return {
      organizationId,
      entraTenantId: tenant.entraTenantId,
      clientId: fallbackClientId,
      clientSecret: fallbackClientSecret,
      certThumbprint: fallbackCertThumbprint,
      certPrivateKey: fallbackCertPrivateKey,
    }
  }

  if (tenant.connectionMode === 'admin_consent') {
    // Zero per-customer secrets: uses Pocket365's multi-tenant Graph app cert/secret
    return {
      organizationId,
      entraTenantId: tenant.entraTenantId,
      clientId: fallbackClientId,
      clientSecret: fallbackClientSecret,
      certThumbprint: fallbackCertThumbprint,
      certPrivateKey: fallbackCertPrivateKey,
    }
  }

  // Dedicated per-tenant app credentials encrypted at rest in D1
  return {
    organizationId,
    entraTenantId: tenant.entraTenantId,
    clientId: fallbackClientId,
    clientSecret: tenant.clientSecretEnc
      ? decryptSecret(tenant.clientSecretEnc)
      : fallbackClientSecret,
    certThumbprint: tenant.certThumbprint || fallbackCertThumbprint,
    certPrivateKey: tenant.certPrivateKeyEnc
      ? decryptSecret(tenant.certPrivateKeyEnc)
      : fallbackCertPrivateKey,
  }
}

export async function createManagedTenantRecord(params: {
  organizationId?: string
  entraTenantId: string
  displayName: string
  primaryDomain?: string
  connectionMode: Exclude<TenantConnectionMode, 'env_primary'>
  clientId?: string
  clientSecret?: string
  certThumbprint?: string
  certPrivateKey?: string
  isPrimary?: boolean
  createdBy: string
}): Promise<ManagedTenantRow> {
  const cfg = getConfig()
  const effective = await getEffectiveEntraConfig()
  const defaultClientId =
    cfg.graphClientId ||
    effective.graphClientId ||
    cfg.oidcClientId ||
    effective.oidcClientId ||
    ''
  const db = getDb()
  const now = Date.now()
  const id = crypto.randomUUID()
  const row: ManagedTenantRow = {
    id,
    organizationId: params.organizationId?.trim() || DEFAULT_ORG_ID,
    entraTenantId: params.entraTenantId.trim(),
    displayName: params.displayName.trim(),
    primaryDomain: (params.primaryDomain || '').trim(),
    connectionMode: params.connectionMode,
    clientId: (params.clientId || defaultClientId).trim(),
    clientSecretEnc: params.clientSecret
      ? encryptSecret(params.clientSecret.trim())
      : null,
    certThumbprint: params.certThumbprint?.trim() || null,
    certPrivateKeyEnc: params.certPrivateKey
      ? encryptSecret(params.certPrivateKey.trim())
      : null,
    isPrimary: params.isPrimary ? 1 : 0,
    status: 'active',
    lastHealthCheckAt: null,
    lastHealthError: null,
    lastCisScorePct: null,
    lastMfaCoveragePct: null,
    createdBy: params.createdBy,
    createdAt: now,
    updatedAt: now,
  }

  await db.insert(managedTenants).values(row).run()
  evictTenantRegistryCache(row.organizationId)
  return row
}

export async function createAdminConsentRequestUrl(
  actorUpn: string,
  request?: Request,
  organizationId = DEFAULT_ORG_ID,
): Promise<{ consentUrl: string; state: string }> {
  const cfg = getConfig()
  const effective = await getEffectiveEntraConfig()
  const clientId =
    cfg.graphClientId ||
    effective.graphClientId ||
    cfg.oidcClientId ||
    effective.oidcClientId ||
    ''
  if (!clientId) {
    throw new Error(
      'GRAPH_CLIENT_ID or OIDC_CLIENT_ID must be configured for Admin Consent onboarding.',
    )
  }

  const db = getDb()
  const state = `consent_${crypto.randomBytes(24).toString('base64url')}`
  const now = Date.now()
  await db
    .insert(oidcStates)
    .values({
      state,
      nonce: `${organizationId}|${actorUpn}`,
      codeVerifier: 'admin_consent',
      cookieBindingHash: organizationId,
      returnTo: '/tenants',
      expiresAt: now + 60 * 60 * 1000, // 1 hour for customer admin to click link
      createdAt: now,
    })
    .run()

  const redirectUri = buildCanonicalUrl('/api/auth/callback', request)
  const params = new URLSearchParams({
    client_id: clientId,
    state,
    redirect_uri: redirectUri,
  })

  return {
    consentUrl: `https://login.microsoftonline.com/organizations/adminconsent?${params.toString()}`,
    state,
  }
}
