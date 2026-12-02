import { lt } from 'drizzle-orm'
import { getDb } from './index'
import { alertEvents, auditLogs, oidcStates, sessions } from './schema'
import { getRuntimeSettings } from './settings'

const ALERT_EVENTS_RETENTION_MS = 90 * 24 * 60 * 60 * 1000
const DEFAULT_AUDIT_MAX_RETENTION_DAYS = 365

export interface PruneSummary {
  expiredSessions: number
  expiredOidcStates: number
  prunedAlertEvents: number
  prunedAuditLogs: number
}

/**
 * Deletes expired sessions, expired OIDC state nonces, and aged operational logs
 * so D1 tables and indexes stay compact at scale.
 */
export async function pruneExpiredDatabaseRecords(
  nowMs = Date.now(),
): Promise<PruneSummary> {
  const db = getDb()
  const settings = await getRuntimeSettings().catch(() => null)
  const retentionDays = Math.max(
    settings?.auditRetentionDays ?? DEFAULT_AUDIT_MAX_RETENTION_DAYS,
    30,
  )

  const alertCutoff = nowMs - ALERT_EVENTS_RETENTION_MS
  const auditCutoff = nowMs - retentionDays * 24 * 60 * 60 * 1000

  const [sessRes, oidcRes, alertRes, auditRes] = await Promise.all([
    db.delete(sessions).where(lt(sessions.expiresAt, nowMs)).run(),
    db.delete(oidcStates).where(lt(oidcStates.expiresAt, nowMs)).run(),
    db.delete(alertEvents).where(lt(alertEvents.createdAt, alertCutoff)).run(),
    db.delete(auditLogs).where(lt(auditLogs.createdAt, auditCutoff)).run(),
  ])

  return {
    expiredSessions: sessRes.meta?.changes ?? 0,
    expiredOidcStates: oidcRes.meta?.changes ?? 0,
    prunedAlertEvents: alertRes.meta?.changes ?? 0,
    prunedAuditLogs: auditRes.meta?.changes ?? 0,
  }
}
