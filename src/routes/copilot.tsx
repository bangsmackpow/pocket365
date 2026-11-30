import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import {
  AlertTriangle,
  CheckCircle2,
  Clipboard,
  Download,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  Wrench,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  addUsersToCopilotGroupFn,
  assignCopilotLicenseFn,
  getCopilotOnboardingStateFn,
} from '~/server/functions/copilot'
import { applyCisRemediationFn } from '~/server/functions/governance'
import type { CisRemediationId } from '~/server/graph/cis-benchmarks'

export const Route = createFileRoute('/copilot')({
  beforeLoad: ({ context, location }) => {
    if (!context.auth.user) {
      throw redirect({
        to: '/login',
        search: { returnTo: location.pathname },
      })
    }
  },
  head: () => ({
    meta: [{ title: 'AI & Copilot Safe Onboarding — Pocket365' }],
  }),
  component: CopilotOnboardingPage,
})

const ROLLOUT_WAVES = [
  'Wave 1: IT & Security Champions',
  'Wave 2: Department Pilot Group',
  'Wave 3: Broad Organization Rollout',
]

function CopilotOnboardingPage() {
  const { auth } = Route.useRouteContext()
  const isAdmin = auth.user?.role === 'admin' || auth.user?.role === 'owner'
  const queryClient = useQueryClient()

  const [waveName, setWaveName] = useState(ROLLOUT_WAVES[0]!)
  const [search, setSearch] = useState('')
  const [mfaOnlyFilter, setMfaOnlyFilter] = useState(true)
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([])
  const [selectedSkuId, setSelectedSkuId] = useState('')
  const [selectedGroupId, setSelectedGroupId] = useState('')
  const [activeRemediation, setActiveRemediation] =
    useState<CisRemediationId | null>(null)
  const [banner, setBanner] = useState<{
    type: 'success' | 'error'
    text: string
  } | null>(null)

  const query = useQuery({
    queryKey: ['copilot-onboarding'],
    queryFn: () => getCopilotOnboardingStateFn(),
  })

  const fixMutation = useMutation({
    mutationFn: (remediationId: CisRemediationId) => {
      setActiveRemediation(remediationId)
      return applyCisRemediationFn({ data: { remediationId } })
    },
    onSuccess: (res) => {
      setActiveRemediation(null)
      setBanner({ type: 'success', text: res.summary })
      void queryClient.invalidateQueries({ queryKey: ['copilot-onboarding'] })
    },
    onError: (err) => {
      setActiveRemediation(null)
      setBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : '1-Click security remediation failed.',
      })
    },
  })

  const assignMutation = useMutation({
    mutationFn: (skuId: string) =>
      assignCopilotLicenseFn({
        data: { userIds: selectedUserIds, skuId, waveName },
      }),
    onSuccess: (res) => {
      setSelectedUserIds([])
      setBanner({
        type: res.ok ? 'success' : 'error',
        text: `Assigned Copilot licenses for ${res.succeededCount} of ${res.results.length} selected user(s) in ${waveName}.`,
      })
      void queryClient.invalidateQueries({ queryKey: ['copilot-onboarding'] })
    },
    onError: (err) => {
      setBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to assign Copilot licenses.',
      })
    },
  })

  const groupMutation = useMutation({
    mutationFn: (groupId: string) =>
      addUsersToCopilotGroupFn({
        data: { userIds: selectedUserIds, groupId, waveName },
      }),
    onSuccess: (res) => {
      setSelectedUserIds([])
      setBanner({
        type: res.ok ? 'success' : 'error',
        text: `Added ${res.succeededCount} of ${res.results.length} selected user(s) to the Copilot pilot security group (${waveName}).`,
      })
      void queryClient.invalidateQueries({ queryKey: ['copilot-onboarding'] })
    },
    onError: (err) => {
      setBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to add users to pilot security group.',
      })
    },
  })

  const report = query.data?.report
  const guideMd = query.data?.enablementGuideMarkdown ?? ''

  const effectiveSkuId =
    selectedSkuId || report?.paidCopilotSkus.find((s) => s.availableSeats > 0)?.skuId || ''
  const effectiveGroupId = selectedGroupId || report?.groups[0]?.id || ''

  const filteredCandidates = useMemo(() => {
    const list = report?.eligibleCandidates ?? []
    const q = search.trim().toLowerCase()
    return list.filter((u) => {
      if (mfaOnlyFilter && u.mfaCapable === false) return false
      if (!q) return true
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.userPrincipalName.toLowerCase().includes(q) ||
        u.department.toLowerCase().includes(q)
      )
    })
  }, [report?.eligibleCandidates, search, mfaOnlyFilter])

  const selectedUsersWithoutMfa = useMemo(() => {
    const map = new Map((report?.eligibleCandidates ?? []).map((u) => [u.id, u]))
    return selectedUserIds.filter((id) => map.get(id)?.mfaCapable === false)
  }, [report?.eligibleCandidates, selectedUserIds])

  const toggleUser = (id: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length >= 25
          ? prev
          : [...prev, id],
    )
  }

  const downloadGuide = () => {
    if (!guideMd) return
    const blob = new Blob([guideMd], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `copilot-safe-onboarding-guide-${new Date().toISOString().slice(0, 10)}.md`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            AI &amp; Microsoft 365 Copilot Safe Onboarding
          </h1>
          <p className="text-sm text-slate-600">
            Verify oversharing &amp; MFA guardrails, remediate security gaps in
            1 click, and deploy Copilot safely in phased user waves.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {report && (
            <span
              className={`px-3 py-1.5 rounded-full text-xs font-bold border ${
                report.deploymentGate === 'ready'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                  : report.deploymentGate === 'caution'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
              }`}
            >
              Readiness: {report.readinessScorePct}% (
              {report.deploymentGate.toUpperCase()})
            </span>
          )}
          <button
            type="button"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${query.isFetching ? 'animate-spin' : ''}`}
            />
            Re-check Readiness
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {query.isLoading && (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
          Evaluating SharePoint oversharing guardrails, MFA coverage, and Copilot license eligibility...
        </div>
      )}

      {query.isError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-sm text-rose-900">
          {query.error instanceof Error
            ? query.error.message
            : 'Unable to load Copilot readiness state.'}
        </div>
      )}

      {report && (
        <>
          {/* Stage 1: Inventory KPIs */}
          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Paid Copilot Seats
              </div>
              <div className="mt-1 text-2xl font-extrabold text-indigo-700">
                {report.assignedCopilotSeats} / {report.totalPaidCopilotSeats}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {report.availableCopilotSeats} available to assign
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Eligible Candidates
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {report.eligibleCandidates.length}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Have prerequisite M365 license
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                $0 Copilot Chat Eligible
              </div>
              <div className="mt-1 text-2xl font-extrabold text-emerald-700">
                {report.copilotChatFreeEligibleCount}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Web-grounded AI with data protection
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Security Pre-Flight
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {report.readinessScorePct}%
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Gate: {report.deploymentGate}
              </div>
            </div>
          </section>

          {/* Stage 2: Oversharing & Security Pre-Flight Checklist */}
          <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-indigo-600" />
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Step 1 — Oversharing &amp; Security Pre-Flight Checklist
                  </h2>
                  <p className="text-xs text-slate-500">
                    Lock down SharePoint anonymous links, shadow AI app consent, and MFA before assigning Copilot seats.
                  </p>
                </div>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {report.preflightChecks.map((check) => (
                <div
                  key={check.id}
                  className="p-5 flex flex-wrap items-start justify-between gap-4"
                >
                  <div className="space-y-1 max-w-3xl">
                    <div className="flex items-center gap-2 flex-wrap">
                      {check.status === 'pass' ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      ) : check.status === 'fail' ? (
                        <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                      )}
                      <span className="font-bold text-sm text-slate-900">
                        {check.title}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          check.status === 'pass'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : check.status === 'fail'
                              ? 'bg-rose-50 text-rose-800 border border-rose-200'
                              : check.status === 'warn'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-slate-100 text-slate-700 border border-slate-200'
                        }`}
                      >
                        {check.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700">{check.detail}</p>
                    <p className="text-xs text-slate-500">
                      <strong>Guidance:</strong> {check.recommendation}
                    </p>
                  </div>

                  {isAdmin && check.remediationId && (
                    <button
                      type="button"
                      disabled={
                        fixMutation.isPending &&
                        activeRemediation === check.remediationId
                      }
                      onClick={() => fixMutation.mutate(check.remediationId!)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer shrink-0"
                    >
                      <Wrench className="h-3.5 w-3.5" />
                      {fixMutation.isPending &&
                      activeRemediation === check.remediationId
                        ? 'Applying Fix...'
                        : check.remediationLabel || 'Fix in 1 Click'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Stage 3: Phased Rollout Wave Deployment */}
          <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="px-6 py-4 border-b border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Users className="h-5 w-5 text-indigo-600" />
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Step 2 — Phased Rollout Wave Assignment
                    </h2>
                    <p className="text-xs text-slate-500">
                      Select up to 25 eligible licensed users per batch to assign paid Copilot seats or stage in a pilot security group.
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-full">
                  {selectedUserIds.length} selected
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={waveName}
                  onChange={(e) => setWaveName(e.target.value)}
                  className="px-3 py-2 text-xs font-semibold border border-slate-300 rounded-xl bg-white"
                >
                  {ROLLOUT_WAVES.map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search eligible users by name, UPN, or department..."
                  className="flex-1 min-w-[220px] px-3 py-2 text-xs border border-slate-300 rounded-xl"
                />

                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mfaOnlyFilter}
                    onChange={(e) => setMfaOnlyFilter(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Require MFA Ready Only
                </label>
              </div>
            </div>

            {selectedUsersWithoutMfa.length > 0 && (
              <div className="px-6 py-3 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>
                  Warning: {selectedUsersWithoutMfa.length} selected user(s) do
                  not have MFA enabled. Consider enabling MFA before granting
                  Copilot access.
                </span>
              </div>
            )}

            {filteredCandidates.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No eligible users match the current filters (or all eligible
                users already hold Copilot licenses).
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {filteredCandidates.map((u) => {
                  const checked = selectedUserIds.includes(u.id)
                  return (
                    <label
                      key={u.id}
                      className="px-6 py-3 flex items-center justify-between gap-3 text-xs hover:bg-slate-50 cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleUser(u.id)}
                          className="rounded border-slate-300"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {u.displayName}
                          </div>
                          <div className="text-slate-500 truncate">
                            {u.userPrincipalName} • {u.department}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {u.isAdmin && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold text-[10px]">
                            Admin Account
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 rounded-full font-semibold text-[10px] border ${
                            u.mfaCapable === true
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : u.mfaCapable === false
                                ? 'bg-rose-50 text-rose-800 border-rose-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {u.mfaCapable === true
                            ? 'MFA Ready'
                            : u.mfaCapable === false
                              ? 'No MFA'
                              : 'MFA Unknown'}
                        </span>
                      </div>
                    </label>
                  )
                })}
              </div>
            )}

            {isAdmin && (
              <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-2">
                  {report.paidCopilotSkus.length > 0 && (
                    <>
                      <select
                        value={effectiveSkuId}
                        onChange={(e) => setSelectedSkuId(e.target.value)}
                        className="px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white"
                      >
                        {report.paidCopilotSkus.map((s) => (
                          <option key={s.skuId} value={s.skuId}>
                            {s.skuPartNumber} ({s.availableSeats} free)
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={
                          selectedUserIds.length === 0 ||
                          !effectiveSkuId ||
                          assignMutation.isPending
                        }
                        onClick={() => assignMutation.mutate(effectiveSkuId)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {assignMutation.isPending
                          ? 'Assigning Licenses...'
                          : 'Assign Copilot License to Selected'}
                      </button>
                    </>
                  )}
                </div>

                {report.groups.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={effectiveGroupId}
                      onChange={(e) => setSelectedGroupId(e.target.value)}
                      className="px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white max-w-[220px]"
                    >
                      {report.groups.map((g) => (
                        <option key={g.id} value={g.id}>
                          Group: {g.displayName}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={
                        selectedUserIds.length === 0 ||
                        !effectiveGroupId ||
                        groupMutation.isPending
                      }
                      onClick={() => groupMutation.mutate(effectiveGroupId)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                    >
                      {groupMutation.isPending
                        ? 'Adding to Group...'
                        : 'Add Selected to Pilot Group'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Stage 4: User Enablement & Acceptable Use Guide */}
          <section className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Step 3 — User Safe AI &amp; Copilot Enablement Guide
                </h2>
                <p className="text-xs text-slate-500">
                  Send this tenant-customized onboarding brief to users when enabling Microsoft 365 Copilot or Copilot Chat.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void navigator.clipboard?.writeText(guideMd)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <Clipboard className="h-3.5 w-3.5" />
                  Copy Markdown
                </button>
                <button
                  type="button"
                  onClick={downloadGuide}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Guide (.md)
                </button>
              </div>
            </div>

            <pre className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-800 whitespace-pre-wrap overflow-x-auto max-h-72">
              {guideMd}
            </pre>
          </section>
        </>
      )}
    </div>
  )
}
