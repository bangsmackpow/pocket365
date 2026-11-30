-- Replace global UNIQUE(entra_tenant_id) with per-organization UNIQUE(organization_id, entra_tenant_id)
CREATE TABLE managed_tenants_new (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL DEFAULT 'default',
  entra_tenant_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  primary_domain TEXT NOT NULL DEFAULT '',
  connection_mode TEXT NOT NULL,
  client_id TEXT NOT NULL DEFAULT '',
  client_secret_enc TEXT,
  cert_thumbprint TEXT,
  cert_private_key_enc TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  last_health_check_at INTEGER,
  last_health_error TEXT,
  last_cis_score_pct INTEGER,
  last_mfa_coverage_pct INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (organization_id, entra_tenant_id)
);

INSERT INTO managed_tenants_new (
  id, organization_id, entra_tenant_id, display_name, primary_domain,
  connection_mode, client_id, client_secret_enc, cert_thumbprint,
  cert_private_key_enc, is_primary, status, last_health_check_at,
  last_health_error, last_cis_score_pct, last_mfa_coverage_pct,
  created_by, created_at, updated_at
)
SELECT
  id, organization_id, entra_tenant_id, display_name, primary_domain,
  connection_mode, client_id, client_secret_enc, cert_thumbprint,
  cert_private_key_enc, is_primary, status, last_health_check_at,
  last_health_error, last_cis_score_pct, last_mfa_coverage_pct,
  created_by, created_at, updated_at
FROM managed_tenants;

DROP TABLE managed_tenants;
ALTER TABLE managed_tenants_new RENAME TO managed_tenants;

CREATE INDEX IF NOT EXISTS idx_managed_tenants_entra_id
  ON managed_tenants (entra_tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_managed_tenants_org_entra_unique
  ON managed_tenants (organization_id, entra_tenant_id);
