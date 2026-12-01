import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Layers,
  Play,
  Radar,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  applySecurityStandardFn,
  evaluateSecurityStandardFn,
  getStandardsWorkspaceFn,
} from '~/server/functions/standards'
import type { CisRemediationId } from '~/server/graph/cis-benchmarks'

export const Route = createFileRoute('/standards')({
  beforeLoad: ({ context, location }) => {
    if (!context.auth.user) {
      throw redirect({
        to: '/login',
        search: { returnTo: location.pathname },
      })
    }
  },
  head: () => ({
    meta: [{ title: 'Security Standards & Drift — Pocket365' }],
  }),
  component: SecurityStandardsPage,
})

function SecurityStandardsPage() {
  const { auth } = Route.useRouteContext()
  const isAdmin = auth.user?.role === 'admin' || auth.user?.role === 'owner'

  const workspaceQuery = useQuery({
    queryKey: ['standards-workspace'],
    queryFn: () => getStandardsWorkspaceFn(),
  })

  const [selectedProfileId, setSelectedProfileId] = useState<string>('smb_core')
  const [selectedControls, setSelectedControls] = useState<CisRemediationId[]>([
    'block_user_app_consent',
    'disable_user_app_registration',
    'disable_user_tenant_creation',
    'disable_user_security_group_creation',
    'restrict_guest_access',
    'restrict_guest_invites',
    'block_msol_powershell',
    'enable_admin_consent_workflow',
    'disable_email_verified_join',
    'enable_authenticator_context',
  ])
  const [selectedTenantIds, setSelectedTenantIds] = useState<string[]>([])
  const [showCustomize, setShowCustomize] = useState(false)
  const [confirmApply, setConfirmApply] = useState(false)

  useEffect(() => {
    if (
      workspaceQuery.data?.tenants.length &&
      selectedTenantIds.length === 0
    ) {
      setSelectedTenantIds(workspaceQuery.data.tenants.map((t) => t.id))
    }
  }, [workspaceQuery.data, selectedTenantIds.length])

  const selectProfile = (profileId: string, remediationIds: CisRemediationId[]) => {
    setSelectedProfileId(profileId)
    setSelectedControls([...remediationIds])
    setConfirmApply(false)
  }

  const toggleControl = (id: CisRemediationId) => {
    setSelectedProfileId('custom')
    setConfirmApply(false)
    setSelectedControls((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const toggleTenant = (tenantId: string) => {
    setConfirmApply(false)
    setSelectedTenantIds((prev) =>
      prev.includes(tenantId)
        ? prev.filter((id) => id !== tenantId)
        : [...prev, tenantId],
    )
  }

  const evaluateMutation = useMutation({
    mutationFn: () =>
      evaluateSecurityStandardFn({
        data: {
          tenantIds: selectedTenantIds,
          remediationIds: selectedControls,
        },
      }),
  })

  const applyMutation = useMutation({
    mutationFn: () =>
      applySecurityStandardFn({
        data: {
          tenantIds: selectedTenantIds,
          remediationIds: selectedControls,
          profileId: selectedProfileId,
        },
      }),
    onSuccess: () => {
      setConfirmApply(false)
      evaluateMutation.mutate()
    },
  })

  const tenants = workspaceQuery.data?.tenants ?? []
  const profiles = workspaceQuery.data?.profiles ?? []
  const controls = workspaceQuery.data?.controls ?? []
  const selectedControlSet = new Set(selectedControls)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
            <Layers className="h-6 w-6 text-indigo-600" />
            Security Standards &amp; Baseline Deployment
          </h1>
          <p className="text-sm text-slate-600">
            Detect configuration drift across one or multiple managed M365
            tenants and deploy hardened baselines with 1 click.
          </p>
        </div>
      </div>

      {/* Step 1: Standard Profile Picker */}
      <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              1. Choose Baseline Standard Profile
            </h2>
            <p className="text-xs text-slate-500">
              Select a curated CIPP-style standard or customize individual
              Entra and SharePoint controls ({selectedControls.length} active).
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCustomize((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
          >
            {showCustomize ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
            Customize Controls ({selectedControls.length})
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {profiles.map((profile) => {
            const active = selectedProfileId === profile.id
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() =>
                  selectProfile(profile.id, profile.remediationIds)
                }
                className={`text-left rounded-xl border p-4 transition-all cursor-pointer space-y-2 ${
                  active
                    ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600'
                    : 'border-slate-200 hover:border-slate-300 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900">
                    {profile.name}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                      active
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {profile.badge}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {profile.description}
                </p>
                <div className="text-[11px] font-medium text-indigo-700">
                  {profile.remediationIds.length} automated controls
                </div>
              </button>
            )
          })}
        </div>

        {showCustomize && (
          <div className="pt-3 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {controls.map((ctrl) => {
              const checked = selectedControlSet.has(ctrl.remediationId)
              return (
                <label
                  key={ctrl.remediationId}
                  className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer ${
                    checked
                      ? 'bg-indigo-50/40 border-indigo-200'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleControl(ctrl.remediationId)}
                    className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                        {ctrl.cisRef}
                      </span>
                      <span>{ctrl.title}</span>
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {ctrl.description}
                    </div>
                  </div>
                </label>
              )
            })}
          </div>
        )}
      </section>

      {/* Step 2: Target Tenants & Actions */}
      <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Building2 className="h-4 w-4 text-slate-500" />
              2. Select Target Tenant(s) ({selectedTenantIds.length} of{' '}
              {tenants.length})
            </h2>
            <p className="text-xs text-slate-500">
              Run a non-destructive dry-run drift check first, or deploy the
              selected standard directly (already compliant controls are skipped).
            </p>
          </div>
          {tenants.length > 1 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setSelectedTenantIds(tenants.map((t) => t.id))
                }
                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setSelectedTenantIds([])}
                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {tenants.map((t) => {
            const checked = selectedTenantIds.includes(t.id)
            return (
              <label
                key={t.id}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-xs cursor-pointer ${
                  checked
                    ? 'bg-indigo-50/50 border-indigo-300'
                    : 'bg-slate-50/50 border-slate-200'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleTenant(t.id)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">
                    {t.displayName}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {t.primaryDomain || t.entraTenantId}
                  </div>
                </div>
              </label>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200">
          <button
            type="button"
            disabled={
              evaluateMutation.isPending ||
              selectedTenantIds.length === 0 ||
              selectedControls.length === 0
            }
            onClick={() => evaluateMutation.mutate()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white cursor-pointer"
          >
            <Radar className="h-4 w-4" />
            {evaluateMutation.isPending
              ? 'Scanning Tenants for Drift...'
              : 'Run Dry-Run Drift Check'}
          </button>

          {isAdmin &&
            (!confirmApply ? (
              <button
                type="button"
                disabled={
                  applyMutation.isPending ||
                  selectedTenantIds.length === 0 ||
                  selectedControls.length === 0
                }
                onClick={() => setConfirmApply(true)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white cursor-pointer"
              >
                <Play className="h-4 w-4" />
                Apply Baseline to Selected Tenants
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5 text-xs text-amber-950">
                <span>
                  Deploy {selectedControls.length} controls across{' '}
                  <strong>{selectedTenantIds.length}</strong> tenant(s)?
                </span>
                <button
                  type="button"
                  disabled={applyMutation.isPending}
                  onClick={() => applyMutation.mutate()}
                  className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  {applyMutation.isPending ? 'Deploying...' : 'Confirm Apply'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmApply(false)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-medium cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ))}
        </div>

        {evaluateMutation.isError && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-800">
            {evaluateMutation.error instanceof Error
              ? evaluateMutation.error.message
              : 'Failed to evaluate standard drift.'}
          </div>
        )}
        {applyMutation.isError && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-800">
            {applyMutation.error instanceof Error
              ? applyMutation.error.message
              : 'Failed to apply baseline standard.'}
          </div>
        )}
      </section>

      {/* Deployment Execution Summary */}
      {applyMutation.data && (
        <section className="bg-white rounded-2xl border border-indigo-200 p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-indigo-950">
            <ShieldCheck className="h-5 w-5 text-indigo-600" />
            Baseline Deployment Report
          </div>
          <div className="space-y-3">
            {applyMutation.data.results.map((res) => (
              <div
                key={res.tenantId}
                className="rounded-xl border border-slate-200 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-sm text-slate-900">
                    {res.displayName}{' '}
                    {res.primaryDomain && (
                      <span className="text-xs font-normal text-slate-500">
                        ({res.primaryDomain})
                      </span>
                    )}
                  </div>
                  {res.ok ? (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                        {res.appliedCount} Applied
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                        {res.skippedCount} Skipped (Compliant)
                      </span>
                      {res.failedCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-semibold">
                          {res.failedCount} Failed
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-xs text-rose-700 font-medium">
                      Error: {res.error}
                    </span>
                  )}
                </div>
                {res.outcomes.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-xs pt-2 border-t border-slate-100">
                    {res.outcomes.map((o) => (
                      <div
                        key={o.remediationId}
                        className="flex items-start gap-2 py-1"
                      >
                        {o.status === 'applied' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        ) : o.status === 'skipped' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-rose-600 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <span className="font-medium text-slate-800">
                            {o.cisRef}: {o.title}
                          </span>
                          <div className="text-[11px] text-slate-500 truncate">
                            {o.message}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Dry-Run Drift Matrix */}
      {evaluateMutation.data && (
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Multi-Tenant Drift Matrix
              </h2>
              <p className="text-xs text-slate-500">
                Live Graph baseline comparison across{' '}
                {evaluateMutation.data.results.length} tenant(s).
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-200">
            {evaluateMutation.data.results.map((tenantRes) => (
              <div key={tenantRes.tenantId} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-sm text-slate-900">
                      {tenantRes.displayName}
                    </div>
                    <div className="text-xs text-slate-500">
                      {tenantRes.primaryDomain}
                    </div>
                  </div>
                  {tenantRes.ok && tenantRes.evaluation ? (
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-bold text-indigo-700">
                        {tenantRes.evaluation.compliancePct}% Compliant
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                        {tenantRes.evaluation.compliantCount} Pass
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-semibold">
                        {tenantRes.evaluation.driftedCount} Drifted
                      </span>
                      {tenantRes.evaluation.unknownCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
                          {tenantRes.evaluation.unknownCount} Unavailable
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 text-xs font-medium">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {tenantRes.error || 'Scan failed'}
                    </span>
                  )}
                </div>

                {tenantRes.evaluation && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                        <tr>
                          <th className="px-3 py-2">Control</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Observed State</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {tenantRes.evaluation.controls.map((ctrl) => (
                          <tr key={ctrl.remediationId}>
                            <td className="px-3 py-2 font-medium text-slate-900">
                              <span className="font-mono text-[10px] text-slate-500 mr-1.5">
                                {ctrl.cisRef}
                              </span>
                              {ctrl.title}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {ctrl.status === 'pass' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                                  <CheckCircle2 className="h-3 w-3" />
                                  Pass
                                </span>
                              ) : ctrl.status === 'fail' ||
                                ctrl.status === 'warn' ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-semibold">
                                  <AlertTriangle className="h-3 w-3" />
                                  Drifted
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
                                  Unavailable
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {ctrl.currentValue}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
