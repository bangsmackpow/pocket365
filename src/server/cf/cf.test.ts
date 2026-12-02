import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getRawD1 } from '~/server/db'
import { closeTestDb, initDbForTesting } from '~/server/db/test-d1'
import { checkDatabaseHealth } from '~/server/db'
import type { ManagedTenantRow } from '~/server/db/schema'
import {
  createManagedTenantRecord,
  evictTenantRegistryCache,
  getManagedTenantById,
  listAllManagedTenants,
  pickActiveTenant,
} from '~/server/tenants/registry'
import {
  buildGraphCacheKey,
  cachedGraphRead,
  clearGraphReadCache,
  invalidateGraphCache,
} from './cache'
import { setTestCloudflareEnv } from './env'
import { kvDelete, kvGetJson, kvPutJson } from './kv'
import { getExportObject, listExportObjects, putExportObject } from './r2'
import { handleCloudflareScheduled } from './handlers'

function createMockKvNamespace(): {
  kv: KVNamespace
  store: Map<string, string>
} {
  const store = new Map<string, string>()
  const kv = {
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
  return { kv, store }
}

describe('Cloudflare Full-Stack Runtime (D1, KV, R2, Cron)', () => {
  beforeEach(() => {
    initDbForTesting()
  })

  afterEach(() => {
    closeTestDb()
  })

  it('verifies D1 health check, KV JSON storage, and R2 report archiving', async () => {
    const health = await checkDatabaseHealth()
    expect(health.ok).toBe(true)

    await kvPutJson('test:key', { ok: true, count: 3 }, 120)
    expect(await kvGetJson<{ ok: boolean; count: number }>('test:key')).toEqual({
      ok: true,
      count: 3,
    })
    await kvDelete('test:key')
    expect(await kvGetJson('test:key')).toBeNull()

    await putExportObject({
      key: 'exports/cis/report-1.json',
      body: JSON.stringify({ scorePct: 92 }),
      contentType: 'application/json',
      customMetadata: { actorUpn: 'admin@contoso.com' },
    })
    const fetched = await getExportObject('exports/cis/report-1.json')
    expect(fetched?.contentType).toBe('application/json')
    expect(JSON.parse(fetched!.body)).toEqual({ scorePct: 92 })

    const listed = await listExportObjects('exports/cis/')
    expect(listed.some((o) => o.key === 'exports/cis/report-1.json')).toBe(true)
  })

  it('runs Cloudflare Cron scheduled sweep safely without throwing', async () => {
    const result = await handleCloudflareScheduled({})
    expect(result.jobsProcessed).toBe(0)
    expect(result.alertsTriggered).toBe(0)
  })

  it('caches Graph reads across L1 + L2 KV with single-flight deduplication and strict tenant isolation', async () => {
    const { kv, store } = createMockKvNamespace()
    setTestCloudflareEnv({ DB: getRawD1(), POCKET365_KV: kv })

    const scopeOrgA = { organizationId: 'org-a', tenantKey: 'tenant-1' }
    const scopeOrgB = { organizationId: 'org-b', tenantKey: 'tenant-1' }
    const scopeOrgATenant2 = { organizationId: 'org-a', tenantKey: 'tenant-2' }

    let callsA = 0
    const concurrent = await Promise.all([
      cachedGraphRead({
        scope: scopeOrgA,
        namespace: 'subscribed_skus',
        ttlSeconds: 300,
        fetcher: async () => {
          callsA += 1
          await new Promise((r) => setTimeout(r, 10))
          return { org: 'a', count: callsA }
        },
      }),
      cachedGraphRead({
        scope: scopeOrgA,
        namespace: 'subscribed_skus',
        ttlSeconds: 300,
        fetcher: async () => {
          callsA += 1
          return { org: 'a', count: callsA }
        },
      }),
    ])

    expect(callsA).toBe(1)
    expect(concurrent).toEqual([
      { org: 'a', count: 1 },
      { org: 'a', count: 1 },
    ])

    // Verify L2 KV envelope was written under org+tenant scoped key
    const kvKeyA = buildGraphCacheKey(scopeOrgA, 'subscribed_skus')
    expect(store.has(kvKeyA)).toBe(true)

    // Clear isolate L1 only: subsequent read should hit L2 KV without calling fetcher
    clearGraphReadCache()
    const fromL2 = await cachedGraphRead({
      scope: scopeOrgA,
      namespace: 'subscribed_skus',
      ttlSeconds: 300,
      fetcher: async () => {
        callsA += 1
        return { org: 'a', count: 99 }
      },
    })
    expect(callsA).toBe(1)
    expect(fromL2).toEqual({ org: 'a', count: 1 })

    // Different org or different tenant never collide with scopeOrgA
    let callsB = 0
    const resB = await cachedGraphRead({
      scope: scopeOrgB,
      namespace: 'subscribed_skus',
      ttlSeconds: 300,
      fetcher: async () => {
        callsB += 1
        return { org: 'b', count: callsB }
      },
    })
    expect(resB).toEqual({ org: 'b', count: 1 })

    let callsA2 = 0
    const resA2 = await cachedGraphRead({
      scope: scopeOrgATenant2,
      namespace: 'subscribed_skus',
      ttlSeconds: 300,
      fetcher: async () => {
        callsA2 += 1
        return { org: 'a2', count: callsA2 }
      },
    })
    expect(resA2).toEqual({ org: 'a2', count: 1 })

    // forceRefresh bypasses L1 + L2 and updates both tiers
    const refreshed = await cachedGraphRead({
      scope: scopeOrgA,
      namespace: 'subscribed_skus',
      ttlSeconds: 300,
      forceRefresh: true,
      fetcher: async () => {
        callsA += 1
        return { org: 'a', count: callsA }
      },
    })
    expect(callsA).toBe(2)
    expect(refreshed).toEqual({ org: 'a', count: 2 })

    clearGraphReadCache()
    const afterRefreshFromL2 = await cachedGraphRead({
      scope: scopeOrgA,
      namespace: 'subscribed_skus',
      ttlSeconds: 300,
      fetcher: async () => {
        callsA += 1
        return { org: 'a', count: 999 }
      },
    })
    expect(callsA).toBe(2)
    expect(afterRefreshFromL2).toEqual({ org: 'a', count: 2 })

    // invalidateGraphCache evicts both L1 and L2 for that tenant only
    await invalidateGraphCache(scopeOrgA, ['subscribed_skus'])
    expect(store.has(kvKeyA)).toBe(false)
    expect(store.has(buildGraphCacheKey(scopeOrgB, 'subscribed_skus'))).toBe(
      true,
    )

    const refetchedAfterInvalidate = await cachedGraphRead({
      scope: scopeOrgA,
      namespace: 'subscribed_skus',
      ttlSeconds: 300,
      fetcher: async () => {
        callsA += 1
        return { org: 'a', count: callsA }
      },
    })
    expect(callsA).toBe(3)
    expect(refetchedAfterInvalidate).toEqual({ org: 'a', count: 3 })
  })

  it('picks active tenant deterministically and refreshes registry cache on eviction', async () => {
    const t1 = await createManagedTenantRecord({
      organizationId: 'default',
      entraTenantId: '11111111-1111-1111-1111-111111111111',
      displayName: 'Alpha Tenant',
      connectionMode: 'admin_consent',
      isPrimary: false,
      createdBy: 'admin@contoso.com',
    })
    const t2 = await createManagedTenantRecord({
      organizationId: 'default',
      entraTenantId: '22222222-2222-2222-2222-222222222222',
      displayName: 'Primary Tenant',
      connectionMode: 'admin_consent',
      isPrimary: true,
      createdBy: 'admin@contoso.com',
    })

    const all = await listAllManagedTenants('default')
    expect(all.length).toBe(2)
    expect((await getManagedTenantById(t1.id, 'default'))?.displayName).toBe(
      'Alpha Tenant',
    )

    expect(pickActiveTenant(all, t1.id)?.id).toBe(t1.id)
    expect(pickActiveTenant(all, 'non-existent')?.id).toBe(t2.id)
    expect(pickActiveTenant(all, null)?.id).toBe(t2.id)
    expect(pickActiveTenant([] as ManagedTenantRow[], null)).toBeNull()

    evictTenantRegistryCache('default')
    const afterEvict = await listAllManagedTenants('default')
    expect(afterEvict.map((t) => t.id)).toEqual(all.map((t) => t.id))
  })
})
