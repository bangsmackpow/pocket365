import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import {
  CheckCircle2,
  ExternalLink,
  Gift,
  Layers,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserMinus,
} from 'lucide-react'
import { useState } from 'react'
import {
  assignFreeLicenseToUserFn,
  getFreeLicenseOpportunitiesFn,
} from '~/server/functions/licenses'

export const Route = createFileRoute('/licenses')({
  beforeLoad: ({ context, location }) => {
    if (!context.auth.user) {
      throw redirect({
        to: '/login',
        search: { returnTo: location.pathname },
      })
    }
  },
  head: () => ({
    meta: [{ title: 'Free Licenses & $0 Optimizer — Pocket365' }],
  }),
  component: FreeLicensesPage,
})

type OfferFilter = 'all' | 'available_to_request' | 'already_active'

function FreeLicensesPage() {
  const { auth } = Route.useRouteContext()
  const isAdmin = auth.user?.role === 'admin' || auth.user?.role === 'owner'
  const queryClient = useQueryClient()

  const [filter, setFilter] = useState<OfferFilter>('all')
  const [selectedUserBySku, setSelectedUserBySku] = useState<
    Record<string, string>
  >({})
  const [banner, setBanner] = useState<{
    type: 'success' | 'error'
    text: string
  } | null>(null)

  const query = useQuery({
    queryKey: ['free-licenses'],
    queryFn: () => getFreeLicenseOpportunitiesFn(),
  })

  const assignMutation = useMutation({
    mutationFn: (params: { userId: string; skuId: string }) =>
      assignFreeLicenseToUserFn({ data: params }),
    onSuccess: (res) => {
      setBanner({
        type: 'success',
        text: `Assigned free ${res.skuPartNumber} license successfully.`,
      })
      void queryClient.invalidateQueries({ queryKey: ['free-licenses'] })
    },
    onError: (err) => {
      setBanner({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Failed to assign free license.',
      })
    },
  })

  const analysis = query.data?.analysis
  const activeUsers = query.data?.activeUsers ?? []
  const filteredOffers = (analysis?.offers ?? []).filter((o) => {
    if (filter === 'all') return true
    return o.status === filter
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Free Licenses &amp; Zero-Cost Optimizer
          </h1>
          <p className="text-sm text-slate-600">
            Discover $0 Microsoft 365 licenses you can manually request and
            activate, assign unused free seats, and reclaim wasted paid
            licenses.
          </p>
        </div>
        <button
          type="button"
          onClick={() => query.refetch()}
          disabled={query.isFetching}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${query.isFetching ? 'animate-spin' : ''}`}
          />
          Refresh SKUs
        </button>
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
          Analyzing Microsoft 365 subscribed SKUs and user license assignments...
        </div>
      )}

      {query.isError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-sm text-rose-900">
          {query.error instanceof Error
            ? query.error.message
            : 'Unable to load tenant license inventory.'}
        </div>
      )}

      {analysis && (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Requestable $0 Offers
              </div>
              <div className="mt-1 text-2xl font-extrabold text-indigo-700">
                {analysis.summary.requestableOffersCount}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Can be activated in M365 Catalog
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Active Free SKUs
              </div>
              <div className="mt-1 text-2xl font-extrabold text-emerald-700">
                {analysis.summary.activeFreeSkusCount}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {analysis.summary.activeFreeSeatsAvailable.toLocaleString()} free
                seat(s) ready
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Disabled Users Holding Paid
              </div>
              <div className="mt-1 text-2xl font-extrabold text-rose-700">
                {analysis.summary.disabledAccountsWithPaidLicenses}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Immediate $0 seat reclamation
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Unassigned Paid Seats
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {analysis.summary.unassignedPaidSeatsCount}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                Available without buying more
              </div>
            </div>
          </div>

          {/* Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Gift className="h-5 w-5 text-indigo-600" />
              Zero-Cost Licenses &amp; Manual Request Catalog
            </h2>
            <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-semibold text-slate-600">
              {(
                [
                  ['all', 'All ($0 Offers)'],
                  ['available_to_request', 'Ready to Request'],
                  ['already_active', 'Already Active in Tenant'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setFilter(val)}
                  className={`px-3 py-1.5 rounded-lg cursor-pointer transition-all ${
                    filter === val
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Offers Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {filteredOffers.map((offer) => (
              <div
                key={offer.id}
                className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs flex flex-col justify-between space-y-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-600">
                        {offer.category}
                      </span>
                      <h3 className="text-base font-bold text-slate-900 mt-0.5">
                        {offer.name}
                      </h3>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                        {offer.costLabel}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                          offer.status === 'already_active'
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {offer.status === 'already_active'
                          ? 'Active in Tenant'
                          : 'Manual Request ($0)'}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">
                    {offer.summary}
                  </p>

                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700">
                    <strong className="text-slate-900">Why activate: </strong>
                    {offer.whyItMatters}
                  </div>

                  {offer.status === 'already_active' && (
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700 bg-indigo-50/60 border border-indigo-100 rounded-xl px-3.5 py-2.5">
                      <span>
                        SKU:{' '}
                        <code className="font-mono font-semibold">
                          {offer.activeSkuPartNumber}
                        </code>
                      </span>
                      <span>
                        Assigned: <strong>{offer.consumedUnits}</strong> /{' '}
                        <strong>{offer.enabledUnits}</strong>
                      </span>
                      <span>
                        Available: <strong>{offer.availableUnits}</strong>
                      </span>
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold uppercase text-slate-500">
                      How to Activate / Request
                    </div>
                    <ol className="list-decimal pl-4 space-y-1 text-xs text-slate-700">
                      {offer.activationSteps.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <a
                    href={offer.adminCenterUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                  >
                    Open in Microsoft 365 Admin Center
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>

                  {isAdmin &&
                    offer.status === 'already_active' &&
                    offer.assignableViaGraph &&
                    offer.activeSkuId &&
                    offer.availableUnits > 0 &&
                    activeUsers.length > 0 && (
                      <div className="flex items-center gap-2">
                        <select
                          value={selectedUserBySku[offer.activeSkuId] ?? ''}
                          onChange={(e) =>
                            setSelectedUserBySku((prev) => ({
                              ...prev,
                              [offer.activeSkuId!]: e.target.value,
                            }))
                          }
                          className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white max-w-[190px]"
                        >
                          <option value="">Select user to assign...</option>
                          {activeUsers.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.displayName} ({u.userPrincipalName})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={
                            !selectedUserBySku[offer.activeSkuId] ||
                            assignMutation.isPending
                          }
                          onClick={() => {
                            const uid = selectedUserBySku[offer.activeSkuId!]
                            if (!uid) return
                            assignMutation.mutate({
                              userId: uid,
                              skuId: offer.activeSkuId!,
                            })
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-indigo-600 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          Assign $0
                        </button>
                      </div>
                    )}
                </div>
              </div>
            ))}
          </div>

          {/* Included in Existing Paid Suites */}
          {analysis.includedSuiteBenefits.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-600" />
                <h2 className="text-base font-bold text-slate-900">
                  Already Included in Your Existing Plan ($0 Extra Cost)
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {analysis.includedSuiteBenefits.map((suite) => (
                  <div
                    key={suite.matchedSkuPartNumber}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-bold text-sm text-slate-900">
                        {suite.suiteName}
                      </div>
                      <code className="text-[11px] font-mono bg-white border border-slate-200 px-2 py-0.5 rounded">
                        {suite.matchedSkuPartNumber}
                      </code>
                    </div>
                    <ul className="space-y-1 text-xs text-slate-700">
                      {suite.includedCapabilities.map((cap) => (
                        <li key={cap} className="flex items-start gap-2">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span>{cap}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Reclamation Opportunities */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <UserMinus className="h-4 w-4 text-rose-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Disabled Users Holding Paid Licenses
                  </h3>
                </div>
                <Link
                  to="/users"
                  className="text-xs font-semibold text-indigo-600 hover:underline"
                >
                  Reclaim in Users →
                </Link>
              </div>
              {analysis.disabledUsersWithPaidLicenses.length === 0 ? (
                <div className="p-6 text-xs text-slate-500">
                  No disabled users are currently consuming paid licenses.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {analysis.disabledUsersWithPaidLicenses.map((u) => (
                    <div
                      key={u.userId}
                      className="px-6 py-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {u.displayName}
                        </div>
                        <div className="text-slate-500 truncate">
                          {u.userPrincipalName}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1 justify-end">
                        {u.paidSkuPartNumbers.map((pn) => (
                          <code
                            key={pn}
                            className="px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-800 font-mono text-[10px]"
                          >
                            {pn}
                          </code>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-indigo-600" />
                  <h3 className="text-sm font-bold text-slate-900">
                    Unassigned Paid Seats Available
                  </h3>
                </div>
              </div>
              {analysis.unassignedPaidSeats.length === 0 ? (
                <div className="p-6 text-xs text-slate-500">
                  All paid licenses are currently assigned.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                  {analysis.unassignedPaidSeats.map((s) => (
                    <div
                      key={s.skuId}
                      className="px-6 py-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <code className="font-mono font-semibold text-slate-900">
                        {s.skuPartNumber}
                      </code>
                      <span className="text-slate-600">
                        <strong>{s.availableUnits}</strong> free of{' '}
                        {s.enabledUnits}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  )
}
