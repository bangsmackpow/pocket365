import crypto from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { isFeatureEntitled } from '~/server/billing/entitlements'
import { getDb } from '~/server/db'
import {
  managedTenants,
  tenantPostureSnapshots,
  type TenantPostureSnapshotRow,
} from '~/server/db/schema'
import { DEFAULT_ORG_ID } from '~/server/orgs/service'
import {
  evictTenantRegistryCache,
  getManagedTenantById,
} from '~/server/tenants/registry'
import type { CisCheckResult, summarizeCisChecks } from './cis-benchmarks'

type CisSummary = ReturnType<typeof summarizeCisChecks>
import { collectCisScan } from './cis-scanner'
import {
  getGraphClient,
  type GraphOrganization,
  type GraphSubscribedSku,
} from './client'

export interface StoredCisScanPayload {
  scannedAt: string
  checks: CisCheckResult[]
  summary: CisSummary
}

export interface StoredMfaSummary {
  adminMfaPct: number
  allUsersMfaPct: number
  weakMfaCount: number
}

export interface ParsedTenantPostureSnapshot {
  row: TenantPostureSnapshotRow
  organization: GraphOrganization | null
  subscribedSkus: GraphSubscribedSku[]
  cisScan: StoredCisScanPayload | null
  mfaSummary: StoredMfaSummary | null
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export async function getLatestTenantPostureSnapshot(
  organizationId: string,
  managedTenantId: string,
): Promise<ParsedTenantPostureSnapshot | null> {
  const orgId = organizationId.trim() || DEFAULT_ORG_ID
  const db = getDb()
  const row = await db
    .select()
    .from(tenantPostureSnapshots)
    .where(
      and(
        eq(tenantPostureSnapshots.organizationId, orgId),
        eq(tenantPostureSnapshots.managedTenantId, managedTenantId),
      ),
    )
    .get()

  if (!row) return null

  return {
    row,
    organization: safeJsonParse<GraphOrganization | null>(
      row.organizationJson,
      null,
    ),
    subscribedSkus: safeJsonParse<GraphSubscribedSku[]>(row.skusJson, []),
    cisScan: safeJsonParse<StoredCisScanPayload | null>(row.cisScanJson, null),
    mfaSummary: safeJsonParse<StoredMfaSummary | null>(
      row.mfaSummaryJson,
      null,
    ),
  }
}

export async function upsertTenantPostureSnapshot(params: {
  organizationId: string
  managedTenantId: string
  entraTenantId: string
  organization: GraphOrganization | null
  subscribedSkus: GraphSubscribedSku[]
  cisScan: StoredCisScanPayload | null
  mfaSummary: StoredMfaSummary | null
  refreshedAt?: number
}): Promise<TenantPostureSnapshotRow> {
  const db = getDb()
  const orgId = params.organizationId.trim() || DEFAULT_ORG_ID
  const now = params.refreshedAt ?? Date.now()
  const cisScorePct = params.cisScan ? params.cisScan.summary.scorePct : null
  const mfaCoveragePct = params.mfaSummary
    ? params.mfaSummary.allUsersMfaPct
    : null

  const row: TenantPostureSnapshotRow = {
    id: crypto.randomUUID(),
    organizationId: orgId,
    managedTenantId: params.managedTenantId,
    entraTenantId: params.entraTenantId,
    organizationJson: params.organization
      ? JSON.stringify(params.organization)
      : null,
    skusJson: JSON.stringify(params.subscribedSkus ?? []),
    cisScanJson: params.cisScan ? JSON.stringify(params.cisScan) : null,
    mfaSummaryJson: params.mfaSummary
      ? JSON.stringify(params.mfaSummary)
      : null,
    cisScorePct,
    mfaCoveragePct,
    refreshedAt: now,
    updatedAt: now,
  }

  await db
    .insert(tenantPostureSnapshots)
    .values(row)
    .onConflictDoUpdate({
      target: [
        tenantPostureSnapshots.organizationId,
        tenantPostureSnapshots.managedTenantId,
      ],
      set: {
        entraTenantId: row.entraTenantId,
        organizationJson: row.organizationJson,
        skusJson: row.skusJson,
        cisScanJson: row.cisScanJson,
        mfaSummaryJson: row.mfaSummaryJson,
        cisScorePct: row.cisScorePct,
        mfaCoveragePct: row.mfaCoveragePct,
        refreshedAt: row.refreshedAt,
        updatedAt: row.updatedAt,
      },
    })
    .run()

  await db
    .update(managedTenants)
    .set({
      ...(cisScorePct !== null ? { lastCisScorePct: cisScorePct } : {}),
      ...(mfaCoveragePct !== null
        ? { lastMfaCoveragePct: mfaCoveragePct }
        : {}),
      updatedAt: now,
    })
    .where(
      and(
        eq(managedTenants.id, params.managedTenantId),
        eq(managedTenants.organizationId, orgId),
      ),
    )
    .run()
    .catch(() => {})

  evictTenantRegistryCache(orgId)
  return row
}

export async function refreshTenantPostureSnapshot(
  organizationId: string,
  managedTenantId: string,
  opts?: { cisBenchmarksEnabled?: boolean; forceRefresh?: boolean },
): Promise<ParsedTenantPostureSnapshot | null> {
  const orgId = organizationId.trim() || DEFAULT_ORG_ID
  const tenant = await getManagedTenantById(managedTenantId, orgId)
  if (!tenant) return null

  const cisBenchmarksEnabled =
    opts?.cisBenchmarksEnabled ??
    (await isFeatureEntitled('cis.benchmarks', orgId))
  const forceRefresh = Boolean(opts?.forceRefresh)
  const graph = await getGraphClient(managedTenantId, orgId)

  const [organization, subscribedSkus, fullCisScan, rawMfaRegs] =
    await Promise.all([
      graph.getOrganization({ forceRefresh }).catch(() => null),
      graph.listSubscribedSkus({ forceRefresh }).catch(() => []),
      cisBenchmarksEnabled
        ? collectCisScan(managedTenantId, orgId, { forceRefresh }).catch(
            () => null,
          )
        : Promise.resolve(null),
      !cisBenchmarksEnabled
        ? graph
            .listUserRegistrationDetails({ top: 500 })
            .then((r) => r.items)
            .catch(() => null)
        : Promise.resolve(null),
    ])

  let mfaSummary: StoredMfaSummary | null = null
  if (fullCisScan?.snapshot?.mfaRegistrations) {
    const regs = fullCisScan.snapshot.mfaRegistrations
    const mfaCapable = regs.filter((u: { isMfaCapable?: boolean }) =>
      Boolean(u.isMfaCapable),
    ).length
    mfaSummary = {
      allUsersMfaPct:
        regs.length > 0 ? Math.round((mfaCapable / regs.length) * 100) : 0,
      adminMfaPct:
        fullCisScan.checks.find((c) => c.id === 'admin_mfa')?.status === 'pass'
          ? 100
          : 0,
      weakMfaCount: 0,
    }
  } else if (rawMfaRegs) {
    const mfaCapable = rawMfaRegs.filter((u) => Boolean(u.isMfaCapable)).length
    const admins = rawMfaRegs.filter((u) => Boolean(u.isAdmin))
    const adminMfa = admins.filter((u) => Boolean(u.isMfaCapable)).length
    mfaSummary = {
      allUsersMfaPct:
        rawMfaRegs.length > 0
          ? Math.round((mfaCapable / rawMfaRegs.length) * 100)
          : 0,
      adminMfaPct:
        admins.length > 0 ? Math.round((adminMfa / admins.length) * 100) : 100,
      weakMfaCount: 0,
    }
  }

  const cisScan: StoredCisScanPayload | null = fullCisScan
    ? {
        scannedAt: fullCisScan.scannedAt,
        checks: fullCisScan.checks,
        summary: fullCisScan.summary,
      }
    : null

  const row = await upsertTenantPostureSnapshot({
    organizationId: orgId,
    managedTenantId: tenant.id,
    entraTenantId: tenant.entraTenantId,
    organization,
    subscribedSkus,
    cisScan,
    mfaSummary,
  })

  return {
    row,
    organization,
    subscribedSkus,
    cisScan,
    mfaSummary,
  }
}
