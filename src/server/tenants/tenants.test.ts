import crypto from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSession } from '~/server/auth/session'
import { resetConfigCache } from '~/server/config'
import { getDb } from '~/server/db'
import { organizations, tenantAccess } from '~/server/db/schema'
import { closeTestDb, initDbForTesting } from '~/server/db/test-d1'
import { GraphTokenProvider } from '~/server/graph/auth'
import { clearAllTenantGraphClients } from '~/server/graph/client'
import { isEncryptedValue } from '~/server/security/crypto'
import {
  canAccessTenant,
  createAdminConsentRequestUrl,
  createManagedTenantRecord,
  ensurePrimaryTenantSeeded,
  listAccessibleTenants,
  resolveActiveTenantForSession,
  resolveTenantGraphCredentials,
  setSessionActiveTenant,
} from './registry'
import { handleTenantAdminConsentCallback } from './consent-handler'

const PRIMARY_TENANT = '11111111-1111-1111-1111-111111111111'
const CUSTOMER_TENANT_A = '22222222-2222-2222-2222-222222222222'
const CUSTOMER_TENANT_B = '33333333-3333-3333-3333-333333333333'

describe('Phase 4 Multi-Tenant Isolation, Encryption & Access Scoping', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      ENTRA_TENANT_ID: PRIMARY_TENANT,
      GRAPH_CLIENT_ID: 'primary-graph-client',
      GRAPH_CLIENT_SECRET: 'primary-graph-secret',
      SESSION_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef',
    }
    resetConfigCache()
    clearAllTenantGraphClients()
    initDbForTesting()
  })

  afterEach(() => {
    clearAllTenantGraphClients()
    closeTestDb()
    process.env = { ...originalEnv }
    resetConfigCache()
  })

  it('auto-seeds primary tenant from ENTRA_TENANT_ID and encrypts customer secrets', async () => {
    const primary = await ensurePrimaryTenantSeeded()
    expect(primary?.entraTenantId).toBe(PRIMARY_TENANT)
    expect(primary?.isPrimary).toBe(1)

    const custA = await createManagedTenantRecord({
      entraTenantId: CUSTOMER_TENANT_A,
      displayName: 'Acme Corp',
      primaryDomain: 'acme.com',
      connectionMode: 'app_credentials',
      clientId: 'acme-client-id',
      clientSecret: 'acme-super-secret',
      createdBy: 'owner@msp.com',
    })

    expect(custA.clientSecretEnc).toBeTruthy()
    expect(isEncryptedValue(custA.clientSecretEnc!)).toBe(true)
    expect(custA.clientSecretEnc).not.toContain('acme-super-secret')

    const credsA = resolveTenantGraphCredentials(custA)
    expect(credsA.entraTenantId).toBe(CUSTOMER_TENANT_A)
    expect(credsA.clientId).toBe('acme-client-id')
    expect(credsA.clientSecret).toBe('acme-super-secret')
  })

  it('isolates Graph OAuth tokens strictly per tenant', async () => {
    const custA = await createManagedTenantRecord({
      entraTenantId: CUSTOMER_TENANT_A,
      displayName: 'Tenant A',
      connectionMode: 'app_credentials',
      clientId: 'client-a',
      clientSecret: 'secret-a',
      createdBy: 'owner@msp.com',
    })
    const custB = await createManagedTenantRecord({
      entraTenantId: CUSTOMER_TENANT_B,
      displayName: 'Tenant B',
      connectionMode: 'app_credentials',
      clientId: 'client-b',
      clientSecret: 'secret-b',
      createdBy: 'owner@msp.com',
    })

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      const u = String(url)
      if (u.includes(CUSTOMER_TENANT_A)) {
        return new Response(
          JSON.stringify({ access_token: 'token-for-tenant-A', expires_in: 3600 }),
          { status: 200 },
        )
      }
      if (u.includes(CUSTOMER_TENANT_B)) {
        return new Response(
          JSON.stringify({ access_token: 'token-for-tenant-B', expires_in: 3600 }),
          { status: 200 },
        )
      }
      return new Response('unexpected', { status: 400 })
    })

    const providerA = new GraphTokenProvider(
      fetchMock,
      resolveTenantGraphCredentials(custA),
    )
    const providerB = new GraphTokenProvider(
      fetchMock,
      resolveTenantGraphCredentials(custB),
    )

    expect(await providerA.getAccessToken()).toBe('token-for-tenant-A')
    expect(await providerB.getAccessToken()).toBe('token-for-tenant-B')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('enforces per-tenant technician access scoping and active tenant switching', async () => {
    await ensurePrimaryTenantSeeded()
    const custA = await createManagedTenantRecord({
      entraTenantId: CUSTOMER_TENANT_A,
      displayName: 'Tenant A',
      connectionMode: 'admin_consent',
      createdBy: 'owner@msp.com',
    })
    const custB = await createManagedTenantRecord({
      entraTenantId: CUSTOMER_TENANT_B,
      displayName: 'Tenant B',
      connectionMode: 'admin_consent',
      createdBy: 'owner@msp.com',
    })

    const { session: techSession } = await createSession({
      userOid: 'tech-oid-1',
      userUpn: 'tech@msp.com',
      displayName: 'Tech One',
      role: 'helpdesk',
      groups: [],
    })

    await getDb()
      .insert(tenantAccess)
      .values({
        id: crypto.randomUUID(),
        principal: 'tech@msp.com',
        managedTenantId: custA.id,
        createdBy: 'owner@msp.com',
        createdAt: Date.now(),
      })
      .run()

    const visible = await listAccessibleTenants(techSession)
    expect(visible.map((t) => t.id)).toEqual([custA.id])
    expect(await canAccessTenant(techSession, custA.id)).toBe(true)
    expect(await canAccessTenant(techSession, custB.id)).toBe(false)

    expect((await setSessionActiveTenant(techSession, custA.id)).id).toBe(custA.id)
    await expect(setSessionActiveTenant(techSession, custB.id)).rejects.toThrow(
      /Forbidden/i,
    )

    const active = await resolveActiveTenantForSession({
      ...techSession,
      activeTenantId: custA.id,
    })
    expect(active?.id).toBe(custA.id)
  })

  it('adopts a legacy default-org tenant row when provisioning a SaaS organization', async () => {
    const legacy = await ensurePrimaryTenantSeeded()
    expect(legacy?.organizationId).toBe('default')
    expect(legacy?.entraTenantId).toBe(PRIMARY_TENANT)
    expect(legacy?.connectionMode).toBe('env_primary')

    const orgId = 'org_legacy_adopt'
    const now = Date.now()
    await getDb()
      .insert(organizations)
      .values({
        id: orgId,
        name: 'builtnetworks.com Organization',
        slug: 'builtnetworks-com',
        homeEntraTenantId: PRIMARY_TENANT,
        ownerUpn: 'curtis@builtnetworks.com',
        createdAt: now,
        updatedAt: now,
      })
      .run()

    const adopted = await ensurePrimaryTenantSeeded(orgId)
    expect(adopted).not.toBeNull()
    expect(adopted?.id).toBe(legacy?.id)
    expect(adopted?.organizationId).toBe(orgId)
    expect(adopted?.connectionMode).toBe('admin_consent')
    expect(adopted?.displayName).toBe('builtnetworks.com Organization')
    expect(adopted?.primaryDomain).toBe('builtnetworks.com')
  })

  it('allows the same entra_tenant_id across distinct organizations', async () => {
    const now = Date.now()
    const db = getDb()
    await db
      .insert(organizations)
      .values([
        {
          id: 'org_a',
          name: 'Org A',
          slug: 'org-a',
          homeEntraTenantId: CUSTOMER_TENANT_A,
          ownerUpn: 'admin@orga.com',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'org_b',
          name: 'Org B',
          slug: 'org-b',
          homeEntraTenantId: CUSTOMER_TENANT_B,
          ownerUpn: 'admin@orgb.com',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run()

    const recA = await createManagedTenantRecord({
      organizationId: 'org_a',
      entraTenantId: CUSTOMER_TENANT_A,
      displayName: 'Shared Tenant In A',
      connectionMode: 'admin_consent',
      createdBy: 'admin@orga.com',
    })
    const recB = await createManagedTenantRecord({
      organizationId: 'org_b',
      entraTenantId: CUSTOMER_TENANT_A,
      displayName: 'Shared Tenant In B',
      connectionMode: 'admin_consent',
      createdBy: 'admin@orgb.com',
    })

    expect(recA.organizationId).toBe('org_a')
    expect(recB.organizationId).toBe('org_b')
    expect(recA.entraTenantId).toBe(CUSTOMER_TENANT_A)
    expect(recB.entraTenantId).toBe(CUSTOMER_TENANT_A)
  })

  it('uses /api/auth/callback for admin consent and onboards external customer admins without a session', async () => {
    const now = Date.now()
    const orgId = 'org_msp_consent'
    await getDb()
      .insert(organizations)
      .values({
        id: orgId,
        name: 'MSP Org',
        slug: 'msp-org',
        homeEntraTenantId: PRIMARY_TENANT,
        ownerUpn: 'owner@msp.com',
        createdAt: now,
        updatedAt: now,
      })
      .run()

    const { consentUrl, state } = await createAdminConsentRequestUrl(
      'owner@msp.com',
      undefined,
      orgId,
    )
    expect(state.startsWith('consent_')).toBe(true)

    const parsed = new URL(consentUrl)
    expect(parsed.searchParams.get('redirect_uri')).toMatch(
      /\/api\/auth\/callback$/,
    )

    // Simulate external customer Global Admin clicking the emailed link (no session cookie)
    const callbackUrl = `https://pocket365.builtbyvets.app/api/auth/callback?admin_consent=True&tenant=${CUSTOMER_TENANT_A}&state=${encodeURIComponent(state)}`
    const res = await handleTenantAdminConsentCallback(new Request(callbackUrl))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')

    const body = await res.text()
    expect(body).toContain('Microsoft 365 Tenant Connected')

    // Replaying the consumed single-use state fails
    const replay = await handleTenantAdminConsentCallback(
      new Request(callbackUrl),
    )
    expect(replay.status).toBe(400)
  })
})
