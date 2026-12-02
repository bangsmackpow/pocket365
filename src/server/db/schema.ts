import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

export type UserRole =
  | 'owner'
  | 'admin'
  | 'helpdesk'
  | 'security_auditor'
  | 'viewer'
export type AuditStatus = 'success' | 'failure' | 'queued'
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed'
export type PlanTier = 'community' | 'pro' | 'enterprise'
export type SubscriptionStatus =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'inactive'

export const organizations = sqliteTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    homeEntraTenantId: text('home_entra_tenant_id'),
    ownerUpn: text('owner_upn').notNull(),
    planTier: text('plan_tier').$type<PlanTier>().notNull().default('community'),
    stripeCustomerId: text('stripe_customer_id'),
    stripeSubscriptionId: text('stripe_subscription_id'),
    subscriptionStatus: text('subscription_status')
      .$type<SubscriptionStatus>()
      .notNull()
      .default('inactive'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_organizations_home_tenant').on(table.homeEntraTenantId),
    index('idx_organizations_stripe_customer').on(table.stripeCustomerId),
  ],
)

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(), // SHA-256 hash of raw session token
    organizationId: text('organization_id').notNull().default('default'),
    userOid: text('user_oid').notNull(),
    userUpn: text('user_upn').notNull(),
    displayName: text('display_name').notNull(),
    role: text('role').$type<UserRole>().notNull(),
    groupsJson: text('groups_json').notNull().default('[]'),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
    lastSeenAt: integer('last_seen_at').notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    activeTenantId: text('active_tenant_id'),
  },
  (table) => [
    index('idx_sessions_expires_at').on(table.expiresAt),
    index('idx_sessions_user_oid').on(table.userOid),
    index('idx_sessions_org').on(table.organizationId),
  ],
)

export const oidcStates = sqliteTable(
  'oidc_states',
  {
    state: text('state').primaryKey(),
    nonce: text('nonce').notNull(),
    codeVerifier: text('code_verifier').notNull(),
    cookieBindingHash: text('cookie_binding_hash').notNull(),
    returnTo: text('return_to').notNull().default('/'),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_oidc_states_expires_at').on(table.expiresAt)],
)

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    actorOid: text('actor_oid').notNull(),
    actorUpn: text('actor_upn').notNull(),
    actorRole: text('actor_role').notNull(),
    action: text('action').notNull(),
    target: text('target').notNull(),
    status: text('status').$type<AuditStatus>().notNull(),
    detailsJson: text('details_json').notNull().default('{}'),
    ipAddress: text('ip_address'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_audit_logs_created_at').on(table.createdAt),
    index('idx_audit_logs_action').on(table.action),
    index('idx_audit_logs_actor_oid').on(table.actorOid),
    index('idx_audit_logs_org').on(table.organizationId, table.createdAt),
  ],
)

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    managedTenantId: text('managed_tenant_id'),
    type: text('type').notNull(),
    status: text('status').$type<JobStatus>().notNull(),
    payloadJson: text('payload_json').notNull().default('{}'),
    resultJson: text('result_json'),
    error: text('error'),
    actorOid: text('actor_oid').notNull(),
    actorUpn: text('actor_upn').notNull(),
    actorRole: text('actor_role').$type<UserRole>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    createdAt: integer('created_at').notNull(),
    startedAt: integer('started_at'),
    completedAt: integer('completed_at'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_jobs_status_created_at').on(table.status, table.createdAt),
    index('idx_jobs_created_at').on(table.createdAt),
    index('idx_jobs_org').on(table.organizationId, table.createdAt),
    index('idx_jobs_org_tenant').on(
      table.organizationId,
      table.managedTenantId,
      table.createdAt,
    ),
  ],
)

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

export const policySnapshots = sqliteTable(
  'policy_snapshots',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    managedTenantId: text('managed_tenant_id'),
    snapshotType: text('snapshot_type').notNull(),
    label: text('label').notNull(),
    actorUpn: text('actor_upn').notNull(),
    policyCount: integer('policy_count').notNull(),
    payloadJson: text('payload_json').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_policy_snapshots_type_created').on(
      table.snapshotType,
      table.createdAt,
    ),
    index('idx_policy_snapshots_org').on(
      table.organizationId,
      table.snapshotType,
      table.createdAt,
    ),
    index('idx_policy_snapshots_org_tenant').on(
      table.organizationId,
      table.managedTenantId,
      table.snapshotType,
      table.createdAt,
    ),
  ],
)

export const cisSnapshots = sqliteTable(
  'cis_snapshots',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    managedTenantId: text('managed_tenant_id'),
    actorUpn: text('actor_upn').notNull(),
    scorePct: integer('score_pct').notNull(),
    passed: integer('passed').notNull(),
    failed: integer('failed').notNull(),
    warned: integer('warned').notNull(),
    unavailable: integer('unavailable').notNull(),
    checksJson: text('checks_json').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_cis_snapshots_created').on(table.createdAt),
    index('idx_cis_snapshots_org').on(table.organizationId, table.createdAt),
    index('idx_cis_snapshots_org_tenant').on(
      table.organizationId,
      table.managedTenantId,
      table.createdAt,
    ),
  ],
)

export type WebhookProvider = 'teams' | 'slack' | 'discord' | 'generic'

export const alertWebhooks = sqliteTable(
  'alert_webhooks',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    name: text('name').notNull(),
    provider: text('provider').$type<WebhookProvider>().notNull(),
    url: text('url').notNull(),
    enabled: integer('enabled').notNull().default(1),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_alert_webhooks_org').on(table.organizationId)],
)

export const alertEvents = sqliteTable(
  'alert_events',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    ruleKey: text('rule_key').notNull(),
    dedupeKey: text('dedupe_key').notNull(),
    severity: text('severity').notNull(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    detailsJson: text('details_json').notNull().default('{}'),
    deliveryStatus: text('delivery_status').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_alert_events_created').on(table.createdAt),
    index('idx_alert_events_dedupe').on(table.dedupeKey, table.createdAt),
    index('idx_alert_events_org').on(table.organizationId, table.createdAt),
  ],
)

export const onboardingTemplates = sqliteTable(
  'onboarding_templates',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    department: text('department').notNull().default(''),
    jobTitle: text('job_title').notNull().default(''),
    officeLocation: text('office_location').notNull().default(''),
    usageLocation: text('usage_location').notNull().default('US'),
    skuIdsJson: text('sku_ids_json').notNull().default('[]'),
    groupIdsJson: text('group_ids_json').notNull().default('[]'),
    issueTap: integer('issue_tap').notNull().default(0),
    forcePasswordChange: integer('force_password_change').notNull().default(1),
    createdBy: text('created_by').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_onboarding_templates_org').on(table.organizationId)],
)

export const licenseState = sqliteTable(
  'license_state',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    source: text('source').notNull(), // 'env' | 'license_key' | 'stripe'
    tier: text('tier').$type<PlanTier>().notNull(),
    licensee: text('licensee').notNull().default('Self-Hosted'),
    licenseKeyEnc: text('license_key_enc'),
    stripeCustomerId: text('stripe_customer_id'),
    stripeSubscriptionId: text('stripe_subscription_id'),
    maxTenants: integer('max_tenants').notNull().default(1),
    maxUsers: integer('max_users').notNull().default(50),
    expiresAt: integer('expires_at'),
    updatedBy: text('updated_by').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_license_state_org').on(table.organizationId)],
)

export type TenantConnectionMode =
  | 'env_primary'
  | 'admin_consent'
  | 'app_credentials'

export type TenantStatus = 'active' | 'pending_consent' | 'error' | 'disabled'

export const managedTenants = sqliteTable(
  'managed_tenants',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    entraTenantId: text('entra_tenant_id').notNull(),
    displayName: text('display_name').notNull(),
    primaryDomain: text('primary_domain').notNull().default(''),
    connectionMode: text('connection_mode')
      .$type<TenantConnectionMode>()
      .notNull(),
    clientId: text('client_id').notNull().default(''),
    clientSecretEnc: text('client_secret_enc'),
    certThumbprint: text('cert_thumbprint'),
    certPrivateKeyEnc: text('cert_private_key_enc'),
    isPrimary: integer('is_primary').notNull().default(0),
    status: text('status').$type<TenantStatus>().notNull().default('active'),
    lastHealthCheckAt: integer('last_health_check_at'),
    lastHealthError: text('last_health_error'),
    lastCisScorePct: integer('last_cis_score_pct'),
    lastMfaCoveragePct: integer('last_mfa_coverage_pct'),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_managed_tenants_entra_id').on(table.entraTenantId),
    uniqueIndex('idx_managed_tenants_org_entra_unique').on(
      table.organizationId,
      table.entraTenantId,
    ),
  ],
)

export const tenantAccess = sqliteTable(
  'tenant_access',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    principal: text('principal').notNull(), // lowercase UPN or OID
    managedTenantId: text('managed_tenant_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_tenant_access_principal').on(table.principal),
    index('idx_tenant_access_org').on(table.organizationId, table.principal),
  ],
)

export const ignoredActionItems = sqliteTable(
  'ignored_action_items',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    actionItemId: text('action_item_id').notNull(),
    reason: text('reason'),
    ignoredBy: text('ignored_by').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('idx_ignored_action_items_org').on(
      table.organizationId,
      table.actionItemId,
    ),
  ],
)

export const tenantPostureSnapshots = sqliteTable(
  'tenant_posture_snapshots',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull().default('default'),
    managedTenantId: text('managed_tenant_id').notNull(),
    entraTenantId: text('entra_tenant_id').notNull(),
    organizationJson: text('organization_json'),
    skusJson: text('skus_json').notNull().default('[]'),
    cisScanJson: text('cis_scan_json'),
    mfaSummaryJson: text('mfa_summary_json'),
    cisScorePct: integer('cis_score_pct'),
    mfaCoveragePct: integer('mfa_coverage_pct'),
    refreshedAt: integer('refreshed_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_tenant_posture_org_tenant_unique').on(
      table.organizationId,
      table.managedTenantId,
    ),
    index('idx_tenant_posture_org_refreshed').on(
      table.organizationId,
      table.refreshedAt,
    ),
  ],
)

export type OrganizationRow = typeof organizations.$inferSelect
export type SessionRow = typeof sessions.$inferSelect
export type AuditLogRow = typeof auditLogs.$inferSelect
export type JobRow = typeof jobs.$inferSelect
export type AppSettingRow = typeof appSettings.$inferSelect
export type PolicySnapshotRow = typeof policySnapshots.$inferSelect
export type CisSnapshotRow = typeof cisSnapshots.$inferSelect
export type AlertWebhookRow = typeof alertWebhooks.$inferSelect
export type AlertEventRow = typeof alertEvents.$inferSelect
export type OnboardingTemplateRow = typeof onboardingTemplates.$inferSelect
export type LicenseStateRow = typeof licenseState.$inferSelect
export type ManagedTenantRow = typeof managedTenants.$inferSelect
export type TenantAccessRow = typeof tenantAccess.$inferSelect
export type IgnoredActionItemRow = typeof ignoredActionItems.$inferSelect
export type TenantPostureSnapshotRow = typeof tenantPostureSnapshots.$inferSelect
