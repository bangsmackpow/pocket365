# Pocket365 Production Security, Isolation & Architecture Guide

This document summarizes the **Phase 9** pre-production security/isolation audit, edge caching and concurrency architecture, and the production deployment checklist for **Pocket365** on Cloudflare Workers.

---

## 1. Security & Multi-Tenant Isolation Controls (Phase 9)

| Domain | Control Implemented | Source |
| :--- | :--- | :--- |
| **Organization-Scoped Audit Logs** | All mutating server functions, RBAC denial handlers, logout, and background jobs pass `organizationId: session.organizationId` (or `job.organizationId`) to `recordAuditLog(...)` and `listAuditLogs(...)`. | `src/server/db/audit.ts`, `src/server/auth/guards.ts`, `src/server/functions/*` |
| **Async Job Isolation** | `jobs` rows persist both `organization_id` and `managed_tenant_id`. Background job execution (`processJobById`, `processNextQueuedJob`) instantiates `getGraphClient(job.managedTenantId, job.organizationId)` and `retryFailedJob` rejects cross-org retries. | `src/server/graph/jobs.ts`, `src/server/functions/audit.ts` |
| **Org-Scoped Runtime Settings** | Non-default SaaS organizations persist runtime settings under `org:<orgId>:runtime.<key>` in `app_settings` with per-org isolate cache isolation (`DEFAULT_ORG_ID` preserves legacy bare keys). | `src/server/db/settings.ts` |
| **Multi-Org Alert Engine** | `runAutomatedAlertChecks` scopes `policy_snapshots`, `cis_snapshots`, `runtime_settings`, `alert_webhooks`, and `alert_events` by `organizationId`. `runScheduledAlertSweep` iterates distinct orgs with enabled webhooks (fanning out via `POCKET365_QUEUE` when bound). | `src/server/alerts/engine.ts`, `src/server/functions/alerts.ts` |
| **Cross-PoP Session Revocation** | Logout, `revokeSessionById`, and `revokeOtherUserSessions` write a 60-second revocation tombstone (`revoked:sess:<id>`) to `POCKET365_KV` so in-memory session caches across all Cloudflare PoPs reject revoked tokens immediately. | `src/server/auth/session.ts` |
| **CSRF & Logout Protection** | `POST`-only `/api/auth/logout` (HTTP `405` on `GET`) prevents third-party `<img>` logout CSRF; all mutations require same-origin `Origin` + `Sec-Fetch-Site` validation. | `src/routes/api/auth/logout.ts`, `src/server/security/headers.ts` |
| **Least-Privilege Health Endpoint** | Unauthenticated `/api/health` returns only `{ status, app, timestamp }`. Full infrastructure/config posture checks are gated to authenticated `admin` / `owner` sessions. | `src/routes/api/health.ts` |
| **Shared-NAT Rate Limiting** | Authenticated API and server-function RPCs enforce dual buckets: per-session (`api` 180/min, `mutation` 60/min) plus a higher corporate-NAT IP ceiling (`600` req/min read, `240` req/min mutation). | `src/server.ts`, `src/server/security/rate-limit.ts` |
| **Zero Secret Persistence** | Generated user passwords, Temporary Access Passes (TAP), BitLocker recovery keys, and Graph client secrets are never logged or stored unencrypted in `audit_logs`, `jobs`, or KV caches. | `src/server/security/crypto.ts`, `src/server/cf/cache.ts` |

---

## 2. High-Concurrency Edge Performance Architecture

1. **Instant Client Navigation (`src/routes/__root.tsx`, `src/router.tsx`)**
   - `beforeLoad` resolves `['session']` via `queryClient.fetchQuery(..., { staleTime: 60_000 })`, preventing a blocking RPC round-trip on sidebar navigation and link hover preloads while immediately refreshing when invalidated on tenant switch/add/delete.
   - TanStack Query defaults use `staleTime: 60_000`, `gcTime: 10 * 60_000`, and `refetchOnWindowFocus: false` (3–5 min `staleTime` for heavy posture pages).
2. **D1 Waterfall Elimination (`src/server/tenants/registry.ts`, `src/server/setup/service.ts`)**
   - `seededOrgIds` + 30-second isolate-local `tenantListCache` eliminate redundant `ensurePrimaryTenantSeeded` and `managed_tenants` queries per request, with explicit cache eviction on all tenant creates/updates/deletes.
   - `getSessionFn` and `getTenantsCommandCenterFn` compute the active tenant from the already-fetched accessible tenant list via `pickActiveTenant()`.
3. **Two-Tier Tenant-Isolated Graph Read Cache (`src/server/cf/cache.ts`)**
   - **L1 (Isolate Memory, max 60s, capped at 250 entries)** + **Single-Flight In-Flight Deduplication** collapses simultaneous concurrent requests from multiple users on the same PoP into a single upstream Graph call.
   - **L2 (Cloudflare KV `POCKET365_KV`)** caches slow-changing Graph reads (`organization`, `subscribedSkus`, `domains`, `directoryRoles`, `conditionalAccessPolicies`, `secureScore`, `securityAlerts`, `cis_scan`, `groups_governance`, first-page `mfa_registrations`) strictly keyed by `gcache:v1:<organizationId>:<tenantKey>:<namespace>:<subkey>`.
   - Explicit "Re-scan" buttons and automated remediation/consent flows pass `forceRefresh: true` or call `invalidateGraphCache(...)`.
4. **Snapshot-First Dashboard + Stale-While-Revalidate (`src/server/graph/posture-snapshots.ts`)**
   - `getDashboardDataFn` serves from D1 `tenant_posture_snapshots` in <50ms when a snapshot under 30 minutes old exists.
   - If the snapshot is between 5 and 30 minutes old, it serves immediately and triggers an asynchronous background refresh via `POCKET365_QUEUE` (`kind: 'posture_refresh'`) or `ctx.waitUntil()`.
5. **Automated D1 Retention Pruning (`src/server/db/maintenance.ts`)**
   - Executed by Cloudflare Cron (`*/15 * * * *` via `handleCloudflareScheduled`) to prune expired `sessions`, expired `oidc_states`, `alert_events` (>90 days), and aged `audit_logs` (respecting `auditRetentionDays`).
6. **Cloudflare Smart Placement (`wrangler.jsonc`)**
   - `"placement": { "mode": "smart" }` runs Workers close to D1 and Microsoft Graph upstream endpoints.

---

## 3. Production Launch & Scaling Checklist

### Required Before Going Live
1. **Apply D1 Migrations to Remote Production Database:**
   ```bash
   npx wrangler d1 migrations apply pocket365-db --remote
   ```
   *(Includes `0008_phase9_isolation_and_snapshots.sql`.)*
2. **Enable Strict Commercial Enforcement (SaaS Launch):**
   In `wrangler.jsonc`, change:
   ```jsonc
   "LICENSE_ENFORCEMENT": "strict"
   ```
3. **Verify Production Worker Secrets:**
   Ensure the following Cloudflare Worker secrets are set via `wrangler secret put`:
   - `SESSION_SECRET` (32+ byte random string)
   - `DATA_ENCRYPTION_KEY` (+ `DATA_ENCRYPTION_KEY_ID` if rotating keys)
   - `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `APP_BASE_URL`
   - `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`, `STRIPE_PRICE_ENTERPRISE` (for SaaS billing)

### Recommended Cloudflare Paid-Plan Scaling Upgrades
1. **Enable Cloudflare Queues (`POCKET365_QUEUE`):**
   Create the queue and uncomment the `queues` block in `wrangler.jsonc`:
   ```bash
   npx wrangler queues create pocket365-jobs
   ```
   This moves bulk user/group jobs, BEC sweeps, background `posture_refresh`, and per-org `alert_sweep` tasks off `ctx.waitUntil()` onto durable, retried Queue consumers (`src/server/cf/handlers.ts`).
2. **Enable D1 Global Read Replication:**
   Enable D1 Read Replication on `pocket365-db` in the Cloudflare Dashboard so edge reads hit regional read replicas while writes route to the primary.
3. **Add Cloudflare WAF Rate Limiting Rules:**
   Configure edge WAF rate limiting on `/api/auth/*` and `/_server*` to block volumetric floods before Worker execution.
4. **High-Concurrency Future Enhancement (Optional):**
   If multiple technicians across different Cloudflare PoPs heavily query the same large Entra tenant simultaneously, add a Durable Object keyed by `entraTenantId` to coordinate a global per-tenant Graph `429` token bucket and cross-PoP single-flight lock.
