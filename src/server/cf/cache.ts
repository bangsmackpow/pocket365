import { getCloudflareEnv } from './env'
import { kvDelete, kvGetJson, kvPutJson } from './kv'

export interface GraphCacheScope {
  organizationId: string
  tenantKey: string
}

interface L1CacheEntry {
  value: unknown
  expiresAt: number
}

interface KvCacheEnvelope<T> {
  data: T
  cachedAt: number
}

const MAX_L1_ENTRIES = 250
const MAX_L1_TTL_SECONDS = 60

const l1Cache = new Map<string, L1CacheEntry>()
const inFlight = new Map<string, Promise<unknown>>()

export function buildGraphCacheKey(
  scope: GraphCacheScope,
  namespace: string,
  subkey = 'default',
): string {
  return `gcache:v1:${scope.organizationId}:${scope.tenantKey}:${namespace}:${subkey}`
}

function setL1Entry(key: string, value: unknown, ttlSeconds: number): void {
  const l1TtlMs = Math.max(1, Math.min(ttlSeconds, MAX_L1_TTL_SECONDS)) * 1000
  if (l1Cache.has(key)) {
    l1Cache.delete(key)
  } else if (l1Cache.size >= MAX_L1_ENTRIES) {
    const oldestKey = l1Cache.keys().next().value
    if (oldestKey !== undefined) {
      l1Cache.delete(oldestKey)
    }
  }
  l1Cache.set(key, {
    value,
    expiresAt: Date.now() + l1TtlMs,
  })
}

/**
 * Two-tier tenant-isolated read cache (L1 isolate memory + L2 Cloudflare KV)
 * with single-flight deduplication for non-sensitive Microsoft Graph reads.
 */
export async function cachedGraphRead<T>(opts: {
  scope?: GraphCacheScope | null
  namespace: string
  subkey?: string
  ttlSeconds: number
  forceRefresh?: boolean
  fetcher: () => Promise<T>
}): Promise<T> {
  if (!opts.scope || !opts.scope.organizationId || !opts.scope.tenantKey) {
    return opts.fetcher()
  }

  const scope = opts.scope
  const key = buildGraphCacheKey(scope, opts.namespace, opts.subkey)
  const kvBound = Boolean(getCloudflareEnv().POCKET365_KV)

  if (!opts.forceRefresh) {
    const l1Hit = l1Cache.get(key)
    if (l1Hit) {
      if (l1Hit.expiresAt > Date.now()) {
        return l1Hit.value as T
      }
      l1Cache.delete(key)
    }

    if (kvBound) {
      try {
        const kvHit = await kvGetJson<KvCacheEnvelope<T>>(key)
        if (kvHit && kvHit.data !== undefined) {
          setL1Entry(key, kvHit.data, opts.ttlSeconds)
          return kvHit.data
        }
      } catch {
        // Fall through to live fetch on KV read error
      }
    }

    const pending = inFlight.get(key)
    if (pending) {
      return pending as Promise<T>
    }
  }

  const runFetch = async (): Promise<T> => {
    const result = await opts.fetcher()
    if (result !== undefined) {
      setL1Entry(key, result, opts.ttlSeconds)
      if (kvBound) {
        try {
          const envelope: KvCacheEnvelope<T> = {
            data: result,
            cachedAt: Date.now(),
          }
          await kvPutJson(key, envelope, Math.max(60, opts.ttlSeconds))
        } catch {
          // Never fail a live Graph read if KV write fails
        }
      }
    }
    return result
  }

  if (opts.forceRefresh) {
    return runFetch()
  }

  const promise = runFetch().finally(() => {
    inFlight.delete(key)
  })
  inFlight.set(key, promise)
  return promise
}

/**
 * Evicts cached Graph entries for a tenant across L1 isolate memory and L2 KV.
 */
export async function invalidateGraphCache(
  scope: GraphCacheScope | null | undefined,
  namespaces: string[],
  subkeys: string[] = ['default'],
): Promise<void> {
  if (!scope || !scope.organizationId || !scope.tenantKey || namespaces.length === 0) {
    return
  }

  for (const ns of namespaces) {
    const prefix = `gcache:v1:${scope.organizationId}:${scope.tenantKey}:${ns}:`
    for (const key of l1Cache.keys()) {
      if (key.startsWith(prefix)) {
        l1Cache.delete(key)
      }
    }
  }

  if (getCloudflareEnv().POCKET365_KV) {
    const deletions: Promise<void>[] = []
    for (const ns of namespaces) {
      for (const subkey of subkeys) {
        deletions.push(kvDelete(buildGraphCacheKey(scope, ns, subkey)))
      }
    }
    await Promise.allSettled(deletions)
  }
}

export function clearGraphReadCache(): void {
  l1Cache.clear()
  inFlight.clear()
}
