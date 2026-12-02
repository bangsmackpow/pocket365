import crypto from 'node:crypto'
import { and, desc, eq, lt, ne } from 'drizzle-orm'
import { getCloudflareEnv } from '~/server/cf/env'
import { kvGet, kvPut } from '~/server/cf/kv'
import { getConfig } from '~/server/config'
import { getDb } from '~/server/db'
import { sessions, type UserRole } from '~/server/db/schema'
import {
  isSecureRequest,
  parseCookies,
  serializeCookie,
} from '~/server/http/proxy'
import { DEFAULT_ORG_ID } from '~/server/orgs/service'

export const SESSION_COOKIE_NAME = 'pocket365_session'
export const OIDC_COOKIE_NAME = 'pocket365_oidc'
const LAST_SEEN_UPDATE_INTERVAL_MS = 5 * 60 * 1000

interface CachedSessionEntry {
  session: SessionUser
  cachedAt: number
  lastSeenAt: number
}

// In-memory session cache (60s TTL) to eliminate repetitive D1 queries
const sessionMemoryCache = new Map<string, CachedSessionEntry>()
const SESSION_CACHE_TTL_MS = 60 * 1000

export function evictSessionCache(sessionId?: string): void {
  if (sessionId) {
    sessionMemoryCache.delete(sessionId)
  } else {
    sessionMemoryCache.clear()
  }
}

function sessionRevokedKvKey(sessionId: string): string {
  return `revoked:sess:${sessionId}`
}

async function markSessionRevokedInKv(sessionId: string): Promise<void> {
  if (!getCloudflareEnv().POCKET365_KV) return
  try {
    await kvPut(sessionRevokedKvKey(sessionId), '1', 60)
  } catch {
    // Non-fatal: D1 row is already deleted
  }
}

export interface SessionUser {
  sessionId: string
  organizationId: string
  oid: string
  upn: string
  displayName: string
  role: UserRole
  groups: string[]
  expiresAt: number
  activeTenantId: string | null
}

export function hashSessionToken(rawToken: string): string {
  const cfg = getConfig()
  if (cfg.sessionSecret) {
    return crypto
      .createHmac('sha256', cfg.sessionSecret)
      .update(rawToken, 'utf8')
      .digest('hex')
  }
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex')
}

export async function createSession(params: {
  organizationId?: string
  userOid: string
  userUpn: string
  displayName: string
  role: UserRole
  groups: string[]
  ipAddress?: string | null
  userAgent?: string | null
}): Promise<{ rawToken: string; session: SessionUser }> {
  const cfg = getConfig()
  const db = getDb()
  const now = Date.now()
  const expiresAt = now + cfg.sessionTtlHours * 60 * 60 * 1000
  const organizationId = params.organizationId?.trim() || DEFAULT_ORG_ID

  // Opportunistic cleanup of expired sessions
  await db.delete(sessions).where(lt(sessions.expiresAt, now)).run()

  const rawToken = crypto.randomBytes(32).toString('base64url')
  const id = hashSessionToken(rawToken)

  await db
    .insert(sessions)
    .values({
      id,
      organizationId,
      userOid: params.userOid,
      userUpn: params.userUpn,
      displayName: params.displayName,
      role: params.role,
      groupsJson: JSON.stringify(params.groups),
      expiresAt,
      createdAt: now,
      lastSeenAt: now,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
    })
    .run()

  const sessionUser: SessionUser = {
    sessionId: id,
    organizationId,
    oid: params.userOid,
    upn: params.userUpn,
    displayName: params.displayName,
    role: params.role,
    groups: params.groups,
    expiresAt,
    activeTenantId: null,
  }

  sessionMemoryCache.set(id, {
    session: sessionUser,
    cachedAt: now,
    lastSeenAt: now,
  })

  return {
    rawToken,
    session: sessionUser,
  }
}

export async function getSessionByRawToken(
  rawToken: string | undefined,
): Promise<SessionUser | null> {
  if (!rawToken) return null
  const id = hashSessionToken(rawToken)
  const now = Date.now()

  // 1. Check in-memory session cache (eliminates repetitive D1 queries)
  const cached = sessionMemoryCache.get(id)
  if (cached && now - cached.cachedAt < SESSION_CACHE_TTL_MS) {
    if (getCloudflareEnv().POCKET365_KV) {
      try {
        const revoked = await kvGet(sessionRevokedKvKey(id))
        if (revoked) {
          sessionMemoryCache.delete(id)
          return null
        }
      } catch {
        // Proceed with cached session if KV is temporarily unavailable
      }
    }
    if (cached.session.expiresAt > now) {
      return cached.session
    }
    sessionMemoryCache.delete(id)
  }

  // 2. Query D1 database
  const db = getDb()
  const row = await db.select().from(sessions).where(eq(sessions.id, id)).get()
  if (!row) {
    sessionMemoryCache.delete(id)
    return null
  }

  const cfg = getConfig()
  const idleLimitMs = cfg.sessionIdleTimeoutMinutes * 60 * 1000
  if (row.expiresAt <= now || now - row.lastSeenAt > idleLimitMs) {
    sessionMemoryCache.delete(id)
    await db.delete(sessions).where(eq(sessions.id, id)).run()
    return null
  }

  if (now - row.lastSeenAt > LAST_SEEN_UPDATE_INTERVAL_MS) {
    await db
      .update(sessions)
      .set({ lastSeenAt: now })
      .where(eq(sessions.id, id))
      .run()
  }

  let groups: string[] = []
  try {
    const parsed = JSON.parse(row.groupsJson)
    if (Array.isArray(parsed)) {
      groups = parsed.filter((g): g is string => typeof g === 'string')
    }
  } catch {
    groups = []
  }

  const session: SessionUser = {
    sessionId: row.id,
    organizationId: row.organizationId || DEFAULT_ORG_ID,
    oid: row.userOid,
    upn: row.userUpn,
    displayName: row.displayName,
    role: row.role,
    groups,
    expiresAt: row.expiresAt,
    activeTenantId: row.activeTenantId ?? null,
  }

  sessionMemoryCache.set(id, {
    session,
    cachedAt: now,
    lastSeenAt: row.lastSeenAt,
  })

  return session
}

export async function getSessionFromRequest(
  request?: Request,
): Promise<SessionUser | null> {
  if (!request) return null
  const cookies = parseCookies(request.headers.get('cookie'))
  return getSessionByRawToken(cookies[SESSION_COOKIE_NAME])
}

export async function destroySessionFromRequest(
  request?: Request,
): Promise<SessionUser | null> {
  if (!request) return null
  const cookies = parseCookies(request.headers.get('cookie'))
  const rawToken = cookies[SESSION_COOKIE_NAME]
  if (!rawToken) return null

  const id = hashSessionToken(rawToken)
  const session = await getSessionByRawToken(rawToken)
  sessionMemoryCache.delete(id)
  const db = getDb()
  await db.delete(sessions).where(eq(sessions.id, id)).run()
  await markSessionRevokedInKv(id)
  return session
}

export async function listActiveSessions(
  organizationId = DEFAULT_ORG_ID,
  onlyUserOid?: string,
) {
  const db = getDb()
  const now = Date.now()
  await db.delete(sessions).where(lt(sessions.expiresAt, now)).run()

  const conditions = [eq(sessions.organizationId, organizationId)]
  if (onlyUserOid) {
    conditions.push(eq(sessions.userOid, onlyUserOid))
  }

  return db
    .select({
      id: sessions.id,
      userOid: sessions.userOid,
      userUpn: sessions.userUpn,
      displayName: sessions.displayName,
      role: sessions.role,
      ipAddress: sessions.ipAddress,
      userAgent: sessions.userAgent,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .where(and(...conditions))
    .orderBy(desc(sessions.lastSeenAt))
    .limit(100)
    .all()
}

export async function revokeSessionById(
  sessionId: string,
  organizationId = DEFAULT_ORG_ID,
): Promise<void> {
  sessionMemoryCache.delete(sessionId)
  const db = getDb()
  await db
    .delete(sessions)
    .where(
      and(
        eq(sessions.id, sessionId),
        eq(sessions.organizationId, organizationId),
      ),
    )
    .run()
  await markSessionRevokedInKv(sessionId)
}

export async function revokeOtherUserSessions(
  userOid: string,
  keepSessionId: string,
  organizationId = DEFAULT_ORG_ID,
): Promise<number> {
  const db = getDb()
  const kvBound = Boolean(getCloudflareEnv().POCKET365_KV)
  const targetRows = kvBound
    ? await db
        .select({ id: sessions.id })
        .from(sessions)
        .where(
          and(
            eq(sessions.organizationId, organizationId),
            eq(sessions.userOid, userOid),
            ne(sessions.id, keepSessionId),
          ),
        )
        .all()
    : []

  const res = await db
    .delete(sessions)
    .where(
      and(
        eq(sessions.organizationId, organizationId),
        eq(sessions.userOid, userOid),
        ne(sessions.id, keepSessionId),
      ),
    )
    .run()

  for (const row of targetRows) {
    sessionMemoryCache.delete(row.id)
    await markSessionRevokedInKv(row.id)
  }
  return res.meta?.changes ?? 0
}

export function buildSessionCookieHeader(
  rawToken: string,
  request?: Request,
): string {
  const cfg = getConfig()
  return serializeCookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: isSecureRequest(request),
    sameSite: 'Lax',
    path: '/',
    maxAge: cfg.sessionTtlHours * 60 * 60,
  })
}

export function buildClearSessionCookieHeader(request?: Request): string {
  return serializeCookie(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    secure: isSecureRequest(request),
    sameSite: 'Lax',
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  })
}

export function buildOidcCookieHeader(
  bindingToken: string,
  request?: Request,
): string {
  return serializeCookie(OIDC_COOKIE_NAME, bindingToken, {
    httpOnly: true,
    secure: isSecureRequest(request),
    sameSite: 'Lax',
    path: '/api/auth/callback',
    maxAge: 600,
  })
}

export function buildClearOidcCookieHeader(request?: Request): string {
  return serializeCookie(OIDC_COOKIE_NAME, '', {
    httpOnly: true,
    secure: isSecureRequest(request),
    sameSite: 'Lax',
    path: '/api/auth/callback',
    maxAge: 0,
    expires: new Date(0),
  })
}
