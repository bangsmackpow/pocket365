import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { recordAndDispatchAlert } from '~/server/alerts/engine'
import {
  createSession,
  getSessionByRawToken,
  revokeSessionById,
} from '~/server/auth/session'
import { setTestCloudflareEnv } from '~/server/cf/env'
import { kvPut } from '~/server/cf/kv'
import { resetConfigCache } from '~/server/config'
import { getDb, getRawD1 } from '~/server/db'
import { listAuditLogs, recordAuditLog } from '~/server/db/audit'
import { pruneExpiredDatabaseRecords } from '~/server/db/maintenance'
import {
  alertEvents,
  alertWebhooks,
  auditLogs,
  jobs,
  oidcStates,
  sessions,
} from '~/server/db/schema'
import {
  getRuntimeSettings,
  updateRuntimeSettings,
} from '~/server/db/settings'
import { closeTestDb, initDbForTesting } from '~/server/db/test-d1'
import { enqueueJob, listJobs, retryFailedJob } from '~/server/graph/jobs'
import {
  getLatestTenantPostureSnapshot,
  upsertTenantPostureSnapshot,
} from '~/server/graph/posture-snapshots'
import { encryptSecret } from './crypto'

function createMockKv(): KVNamespace {
  const store = new Map<string, string>()
  return {
    async get(key: string) {
      return store.get(key) ?? null
    },
    async put(key: string, value: string) {
      store.set(key, value)
    },
    async delete(key: string) {
      store.delete(key)
    },
  } as unknown as KVNamespace
}

describe('Phase 9 Pre-Prod Security, Isolation & Concurrency Controls', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      APP_BASE_URL: 'https://pocket365.example.com',
      SESSION_SECRET: 'super-secret-session-key-at-least-32-characters-long',
      DATA_ENCRYPTION_KEY:
        '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    }
    resetConfigCache()
    initDbForTesting()
  })

  afterEach(() => {
    closeTestDb()
    process.env = { ...originalEnv }
    resetConfigCache()
  })

  it('isolates runtime settings, audit logs, and async jobs strictly per organization', async () => {
    await updateRuntimeSettings(
      { defaultPageSize: 50, organizationBanner: 'Org A Banner' },
      'admin@orga.com',
      'org-a',
    )
    await updateRuntimeSettings(
      { defaultPageSize: 15, organizationBanner: 'Org B Banner' },
      'admin@orgb.com',
      'org-b',
    )

    const defaultSettings = await getRuntimeSettings()
    const orgASettings = await getRuntimeSettings('org-a')
    const orgBSettings = await getRuntimeSettings('org-b')

    expect(defaultSettings.defaultPageSize).toBe(25)
    expect(defaultSettings.organizationBanner).toBe('')
    expect(orgASettings.defaultPageSize).toBe(50)
    expect(orgASettings.organizationBanner).toBe('Org A Banner')
    expect(orgBSettings.defaultPageSize).toBe(15)
    expect(orgBSettings.organizationBanner).toBe('Org B Banner')

    await recordAuditLog({
      organizationId: 'org-a',
      actorOid: 'u-a',
      actorUpn: 'admin@orga.com',
      actorRole: 'admin',
      action: 'user.toggle_enabled',
      target: 'alice@orga.com',
      status: 'success',
    })
    await recordAuditLog({
      organizationId: 'org-b',
      actorOid: 'u-b',
      actorUpn: 'admin@orgb.com',
      actorRole: 'admin',
      action: 'user.toggle_enabled',
      target: 'bob@orgb.com',
      status: 'success',
    })

    const logsA = await listAuditLogs({ organizationId: 'org-a' })
    const logsB = await listAuditLogs({ organizationId: 'org-b' })
    expect(logsA.map((l) => l.target)).toEqual(['alice@orga.com'])
    expect(logsB.map((l) => l.target)).toEqual(['bob@orgb.com'])

    const jobA = await enqueueJob({
      organizationId: 'org-a',
      managedTenantId: 'tenant-a1',
      type: 'user.bulk_toggle_enabled',
      payload: { userIds: ['u1'], accountEnabled: false },
      actor: {
        oid: 'u-a',
        upn: 'admin@orga.com',
        role: 'admin',
        organizationId: 'org-a',
      },
      autoStartWorker: false,
    })

    expect(jobA.organizationId).toBe('org-a')
    expect(jobA.managedTenantId).toBe('tenant-a1')

    expect((await listJobs({ organizationId: 'org-a' })).length).toBe(1)
    expect((await listJobs({ organizationId: 'org-b' })).length).toBe(0)

    await getDb()
      .update(jobs)
      .set({ status: 'failed', error: 'simulated error' })
      .where(eq(jobs.id, jobA.id))
      .run()

    await expect(
      retryFailedJob(
        jobA.id,
        {
          oid: 'u-b',
          upn: 'admin@orgb.com',
          role: 'admin',
          organizationId: 'org-b',
        },
        null,
        'org-b',
      ),
    ).rejects.toThrow(/another organization/i)
  })

  it('isolates alert webhook dispatches and tenant posture snapshots per organization', async () => {
    const db = getDb()
    const now = Date.now()
    const deliveredTo: string[] = []

    await db
      .insert(alertWebhooks)
      .values([
        {
          id: 'wh-a',
          organizationId: 'org-a',
          name: 'Org A Hook',
          provider: 'generic',
          url: encryptSecret('https://93.184.216.34/webhook-a'),
          enabled: 1,
          createdBy: 'admin@orga.com',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'wh-b',
          organizationId: 'org-b',
          name: 'Org B Hook',
          provider: 'generic',
          url: encryptSecret('https://93.184.216.35/webhook-b'),
          enabled: 1,
          createdBy: 'admin@orgb.com',
          createdAt: now,
          updatedAt: now,
        },
      ])
      .run()

    const mockFetch: typeof fetch = async (input) => {
      deliveredTo.push(String(input))
      return new Response('ok', { status: 200 })
    }

    await recordAndDispatchAlert(
      {
        ruleKey: 'manual_test',
        dedupeKey: 'test:org-a',
        severity: 'info',
        title: 'Org A Alert',
        message: 'Scoped strictly to Org A',
      },
      { organizationId: 'org-a', fetchImpl: mockFetch },
    )

    expect(deliveredTo).toEqual(['https://93.184.216.34/webhook-a'])

    const eventsA = await db
      .select()
      .from(alertEvents)
      .where(eq(alertEvents.organizationId, 'org-a'))
      .all()
    const eventsB = await db
      .select()
      .from(alertEvents)
      .where(eq(alertEvents.organizationId, 'org-b'))
      .all()
    expect(eventsA.length).toBe(1)
    expect(eventsB.length).toBe(0)

    await upsertTenantPostureSnapshot({
      organizationId: 'org-a',
      managedTenantId: 'mt-1',
      entraTenantId: '11111111-1111-1111-1111-111111111111',
      organization: {
        id: '11111111-1111-1111-1111-111111111111',
        displayName: 'Org A Tenant',
        verifiedDomains: [],
      },
      subscribedSkus: [],
      cisScan: null,
      mfaSummary: { adminMfaPct: 100, allUsersMfaPct: 92, weakMfaCount: 0 },
    })

    const snapA = await getLatestTenantPostureSnapshot('org-a', 'mt-1')
    const snapB = await getLatestTenantPostureSnapshot('org-b', 'mt-1')
    expect(snapA?.organization?.displayName).toBe('Org A Tenant')
    expect(snapA?.mfaSummary?.allUsersMfaPct).toBe(92)
    expect(snapB).toBeNull()
  })

  it('evicts in-memory cached sessions across isolates via KV revocation tombstones', async () => {
    const kv = createMockKv()
    setTestCloudflareEnv({ DB: getRawD1(), POCKET365_KV: kv })

    const { rawToken, session } = await createSession({
      organizationId: 'org-a',
      userOid: 'oid-1',
      userUpn: 'tech@orga.com',
      displayName: 'Tech User',
      role: 'admin',
      groups: [],
    })

    expect((await getSessionByRawToken(rawToken))?.upn).toBe('tech@orga.com')

    // 1. Local revoke evicts immediately
    await revokeSessionById(session.sessionId, 'org-a')
    expect(await getSessionByRawToken(rawToken)).toBeNull()

    // 2. Simulate another PoP writing a KV revocation tombstone while this isolate's
    // sessionMemoryCache still holds the active session entry
    const { rawToken: remoteToken, session: remoteSession } =
      await createSession({
        organizationId: 'org-a',
        userOid: 'oid-2',
        userUpn: 'remote@orga.com',
        displayName: 'Remote User',
        role: 'viewer',
        groups: [],
      })

    expect((await getSessionByRawToken(remoteToken))?.upn).toBe(
      'remote@orga.com',
    )
    await kvPut(`revoked:sess:${remoteSession.sessionId}`, '1', 60)
    expect(await getSessionByRawToken(remoteToken)).toBeNull()
  })

  it('prunes expired sessions, OIDC states, and aged operational records while keeping active rows', async () => {
    const db = getDb()
    const now = Date.now()
    const oldMs = now - 400 * 24 * 60 * 60 * 1000

    await db
      .insert(sessions)
      .values([
        {
          id: 'sess-expired',
          organizationId: 'org-a',
          userOid: 'u1',
          userUpn: 'u1@orga.com',
          displayName: 'U1',
          role: 'viewer',
          groupsJson: '[]',
          expiresAt: now - 1000,
          createdAt: now - 5000,
          lastSeenAt: now - 5000,
        },
        {
          id: 'sess-active',
          organizationId: 'org-a',
          userOid: 'u2',
          userUpn: 'u2@orga.com',
          displayName: 'U2',
          role: 'viewer',
          groupsJson: '[]',
          expiresAt: now + 60_000,
          createdAt: now,
          lastSeenAt: now,
        },
      ])
      .run()

    await db
      .insert(oidcStates)
      .values([
        {
          state: 'st-expired',
          nonce: 'n1',
          codeVerifier: 'v1',
          cookieBindingHash: 'h1',
          returnTo: '/',
          expiresAt: now - 1000,
          createdAt: now - 5000,
        },
        {
          state: 'st-active',
          nonce: 'n2',
          codeVerifier: 'v2',
          cookieBindingHash: 'h2',
          returnTo: '/',
          expiresAt: now + 60_000,
          createdAt: now,
        },
      ])
      .run()

    await db
      .insert(alertEvents)
      .values([
        {
          id: 'ae-old',
          organizationId: 'org-a',
          ruleKey: 'k',
          dedupeKey: 'd1',
          severity: 'info',
          title: 'Old',
          message: 'Old',
          detailsJson: '{}',
          deliveryStatus: 'recorded_only',
          createdAt: oldMs,
        },
        {
          id: 'ae-new',
          organizationId: 'org-a',
          ruleKey: 'k',
          dedupeKey: 'd2',
          severity: 'info',
          title: 'New',
          message: 'New',
          detailsJson: '{}',
          deliveryStatus: 'recorded_only',
          createdAt: now,
        },
      ])
      .run()

    await db
      .insert(auditLogs)
      .values([
        {
          id: 'al-old',
          organizationId: 'org-a',
          actorOid: 'u1',
          actorUpn: 'u1@orga.com',
          actorRole: 'admin',
          action: 'test',
          target: 't',
          status: 'success',
          detailsJson: '{}',
          createdAt: oldMs,
        },
        {
          id: 'al-new',
          organizationId: 'org-a',
          actorOid: 'u1',
          actorUpn: 'u1@orga.com',
          actorRole: 'admin',
          action: 'test',
          target: 't',
          status: 'success',
          detailsJson: '{}',
          createdAt: now,
        },
      ])
      .run()

    const summary = await pruneExpiredDatabaseRecords(now)
    expect(summary.expiredSessions).toBe(1)
    expect(summary.expiredOidcStates).toBe(1)
    expect(summary.prunedAlertEvents).toBe(1)
    expect(summary.prunedAuditLogs).toBe(1)

    expect((await db.select().from(sessions).all()).map((r) => r.id)).toEqual([
      'sess-active',
    ])
    expect(
      (await db.select().from(oidcStates).all()).map((r) => r.state),
    ).toEqual(['st-active'])
    expect(
      (await db.select().from(alertEvents).all()).map((r) => r.id),
    ).toEqual(['ae-new'])
    expect((await db.select().from(auditLogs).all()).map((r) => r.id)).toEqual([
      'al-new',
    ])
  })
})
