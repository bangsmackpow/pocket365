-- Phase 9: Add managed_tenant_id scoping to jobs & snapshots, plus snapshot-first tenant posture store
ALTER TABLE jobs ADD COLUMN managed_tenant_id TEXT;
CREATE INDEX IF NOT EXISTS idx_jobs_org_tenant ON jobs (organization_id, managed_tenant_id, created_at);

ALTER TABLE cis_snapshots ADD COLUMN managed_tenant_id TEXT;
CREATE INDEX IF NOT EXISTS idx_cis_snapshots_org_tenant ON cis_snapshots (organization_id, managed_tenant_id, created_at);

ALTER TABLE policy_snapshots ADD COLUMN managed_tenant_id TEXT;
CREATE INDEX IF NOT EXISTS idx_policy_snapshots_org_tenant ON policy_snapshots (organization_id, managed_tenant_id, snapshot_type, created_at);

CREATE TABLE IF NOT EXISTS tenant_posture_snapshots (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL DEFAULT 'default',
  managed_tenant_id TEXT NOT NULL,
  entra_tenant_id TEXT NOT NULL,
  organization_json TEXT,
  skus_json TEXT NOT NULL DEFAULT '[]',
  cis_scan_json TEXT,
  mfa_summary_json TEXT,
  cis_score_pct INTEGER,
  mfa_coverage_pct INTEGER,
  refreshed_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (organization_id, managed_tenant_id)
);
CREATE INDEX IF NOT EXISTS idx_tenant_posture_org_refreshed
  ON tenant_posture_snapshots (organization_id, refreshed_at);
