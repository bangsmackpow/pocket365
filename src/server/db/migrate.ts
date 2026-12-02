export interface SqlMigration {
  id: string
  sql: string
}

/**
 * Canonical SQLite / Cloudflare D1 migration definitions.
 * Kept in sync with `drizzle/*.sql` for `wrangler d1 migrations apply` and
 * in-memory Vitest D1 test initialization.
 */
export const MIGRATIONS: SqlMigration[] = [
  {
    id: '0000_initial',
    sql: `
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY NOT NULL,
        user_oid TEXT NOT NULL,
        user_upn TEXT NOT NULL,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL,
        groups_json TEXT NOT NULL DEFAULT '[]',
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        ip_address TEXT,
        user_agent TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);
      CREATE INDEX IF NOT EXISTS idx_sessions_user_oid ON sessions (user_oid);

      CREATE TABLE IF NOT EXISTS oidc_states (
        state TEXT PRIMARY KEY NOT NULL,
        nonce TEXT NOT NULL,
        code_verifier TEXT NOT NULL,
        cookie_binding_hash TEXT NOT NULL,
        return_to TEXT NOT NULL DEFAULT '/',
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_oidc_states_expires_at ON oidc_states (expires_at);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY NOT NULL,
        actor_oid TEXT NOT NULL,
        actor_upn TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        status TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        ip_address TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs (action);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_oid ON audit_logs (actor_oid);

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY NOT NULL,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        result_json TEXT,
        error TEXT,
        actor_oid TEXT NOT NULL,
        actor_upn TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        created_at INTEGER NOT NULL,
        started_at INTEGER,
        completed_at INTEGER,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_status_created_at ON jobs (status, created_at);
      CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs (created_at);

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY NOT NULL,
        value_json TEXT NOT NULL,
        updated_by TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `,
  },
  {
    id: '0001_policy_snapshots',
    sql: `
      CREATE TABLE IF NOT EXISTS policy_snapshots (
        id TEXT PRIMARY KEY NOT NULL,
        snapshot_type TEXT NOT NULL,
        label TEXT NOT NULL,
        actor_upn TEXT NOT NULL,
        policy_count INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_policy_snapshots_type_created
        ON policy_snapshots (snapshot_type, created_at);
    `,
  },
  {
    id: '0002_cis_alerts_onboarding',
    sql: `
      CREATE TABLE IF NOT EXISTS cis_snapshots (
        id TEXT PRIMARY KEY NOT NULL,
        actor_upn TEXT NOT NULL,
        score_pct INTEGER NOT NULL,
        passed INTEGER NOT NULL,
        failed INTEGER NOT NULL,
        warned INTEGER NOT NULL,
        unavailable INTEGER NOT NULL,
        checks_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_cis_snapshots_created
        ON cis_snapshots (created_at);

      CREATE TABLE IF NOT EXISTS alert_webhooks (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        provider TEXT NOT NULL,
        url TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS alert_events (
        id TEXT PRIMARY KEY NOT NULL,
        rule_key TEXT NOT NULL,
        dedupe_key TEXT NOT NULL,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        delivery_status TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_alert_events_created
        ON alert_events (created_at);
      CREATE INDEX IF NOT EXISTS idx_alert_events_dedupe
        ON alert_events (dedupe_key, created_at);

      CREATE TABLE IF NOT EXISTS onboarding_templates (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        department TEXT NOT NULL DEFAULT '',
        job_title TEXT NOT NULL DEFAULT '',
        office_location TEXT NOT NULL DEFAULT '',
        usage_location TEXT NOT NULL DEFAULT 'US',
        sku_ids_json TEXT NOT NULL DEFAULT '[]',
        group_ids_json TEXT NOT NULL DEFAULT '[]',
        issue_tap INTEGER NOT NULL DEFAULT 0,
        force_password_change INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `,
  },
  {
    id: '0003_licensing_billing',
    sql: `
      CREATE TABLE IF NOT EXISTS license_state (
        id TEXT PRIMARY KEY NOT NULL,
        source TEXT NOT NULL,
        tier TEXT NOT NULL,
        licensee TEXT NOT NULL DEFAULT 'Self-Hosted',
        license_key_enc TEXT,
        stripe_customer_id TEXT,
        stripe_subscription_id TEXT,
        max_tenants INTEGER NOT NULL DEFAULT 1,
        max_users INTEGER NOT NULL DEFAULT 50,
        expires_at INTEGER,
        updated_by TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `,
  },
  {
    id: '0004_multi_tenant',
    sql: `
      ALTER TABLE sessions ADD COLUMN active_tenant_id TEXT;

      CREATE TABLE IF NOT EXISTS managed_tenants (
        id TEXT PRIMARY KEY NOT NULL,
        entra_tenant_id TEXT NOT NULL UNIQUE,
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
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_managed_tenants_entra_id
        ON managed_tenants (entra_tenant_id);

      CREATE TABLE IF NOT EXISTS tenant_access (
        id TEXT PRIMARY KEY NOT NULL,
        principal TEXT NOT NULL,
        managed_tenant_id TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tenant_access_principal
        ON tenant_access (principal);
    `,
  },
  {
    id: '0005_organizations',
    sql: `
      CREATE TABLE IF NOT EXISTS organizations (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        home_entra_tenant_id TEXT,
        owner_upn TEXT NOT NULL,
        plan_tier TEXT NOT NULL DEFAULT 'community',
        stripe_customer_id TEXT,
        stripe_subscription_id TEXT,
        subscription_status TEXT NOT NULL DEFAULT 'inactive',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_organizations_home_tenant
        ON organizations (home_entra_tenant_id);
      CREATE INDEX IF NOT EXISTS idx_organizations_stripe_customer
        ON organizations (stripe_customer_id);

      INSERT OR IGNORE INTO organizations (
        id, name, slug, home_entra_tenant_id, owner_upn, plan_tier, subscription_status, created_at, updated_at
      ) VALUES (
        'default', 'Default Organization', 'default', NULL, 'system', 'community', 'inactive', 0, 0
      );

      ALTER TABLE sessions ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_sessions_org ON sessions (organization_id);

      ALTER TABLE audit_logs ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_audit_logs_org ON audit_logs (organization_id, created_at);

      ALTER TABLE jobs ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_jobs_org ON jobs (organization_id, created_at);

      ALTER TABLE policy_snapshots ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_policy_snapshots_org ON policy_snapshots (organization_id, snapshot_type, created_at);

      ALTER TABLE cis_snapshots ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_cis_snapshots_org ON cis_snapshots (organization_id, created_at);

      ALTER TABLE alert_webhooks ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_alert_webhooks_org ON alert_webhooks (organization_id);

      ALTER TABLE alert_events ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_alert_events_org ON alert_events (organization_id, created_at);

      ALTER TABLE onboarding_templates ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_onboarding_templates_org ON onboarding_templates (organization_id);

      ALTER TABLE license_state ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_license_state_org ON license_state (organization_id);

      ALTER TABLE managed_tenants ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_managed_tenants_org ON managed_tenants (organization_id, entra_tenant_id);

      ALTER TABLE tenant_access ADD COLUMN organization_id TEXT NOT NULL DEFAULT 'default';
      CREATE INDEX IF NOT EXISTS idx_tenant_access_org ON tenant_access (organization_id, principal);
    `,
  },
  {
    id: '0006_ignored_action_items',
    sql: `
      CREATE TABLE IF NOT EXISTS ignored_action_items (
        id TEXT PRIMARY KEY NOT NULL,
        organization_id TEXT NOT NULL DEFAULT 'default',
        action_item_id TEXT NOT NULL,
        reason TEXT,
        ignored_by TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ignored_action_items_org
        ON ignored_action_items (organization_id, action_item_id);
    `,
  },
  {
    id: '0007_managed_tenants_org_unique',
    sql: `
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
    `,
  },
  {
    id: '0008_phase9_isolation_and_snapshots',
    sql: `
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
    `,
  },
]
