import { useMutation, useQuery } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  Printer,
  Search,
  ShieldAlert,
  UserX,
  XCircle,
} from 'lucide-react'
import { useState } from 'react'
import {
  executeOffboardingRunbookFn,
  previewUserOffboardingFn,
  searchOffboardingUsersFn,
} from '~/server/functions/offboarding'

export const Route = createFileRoute('/offboarding')({
  beforeLoad: ({ context, location }) => {
    if (!context.auth.user) {
      throw redirect({
        to: '/login',
        search: { returnTo: location.pathname },
      })
    }
  },
  head: () => ({
    meta: [{ title: 'Guided Offboarding Runbook — Pocket365' }],
  }),
  component: OffboardingPage,
})

function OffboardingPage() {
  const { auth } = Route.useRouteContext()
  const isAdmin = auth.user?.role === 'admin' || auth.user?.role === 'owner'

  const [searchInput, setSearchInput] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [ticketRef, setTicketRef] = useState('')
  const [confirmUpn, setConfirmUpn] = useState('')
  const [autoReplyMessage, setAutoReplyMessage] = useState(
    'Thank you for your message. This employee is no longer with the organization. Please reach out to our support team for assistance.',
  )
  const [steps, setSteps] = useState({
    blockSignIn: true,
    revokeSessions: true,
    scramblePassword: true,
    removeDirectoryRoles: true,
    removeGroups: true,
    clearManager: true,
    setAutoReply: true,
    removeLicenses: true,
  })

  const usersQuery = useQuery({
    queryKey: ['offboarding-users', appliedSearch],
    queryFn: () =>
      searchOffboardingUsersFn({
        data: { search: appliedSearch || undefined },
      }),
  })

  const previewQuery = useQuery({
    queryKey: ['offboarding-preview', selectedUserId],
    enabled: isAdmin && Boolean(selectedUserId),
    queryFn: () =>
      previewUserOffboardingFn({ data: { userId: selectedUserId! } }),
  })

  const executeMutation = useMutation({
    mutationFn: () =>
      executeOffboardingRunbookFn({
        data: {
          userId: selectedUserId!,
          ticketRef: ticketRef.trim() || undefined,
          autoReplyMessage,
          steps,
        },
      }),
    onSuccess: () => {
      setConfirmUpn('')
      previewQuery.refetch()
    },
  })

  const preview = previewQuery.data
  const targetUpn = preview?.user.userPrincipalName ?? ''
  const upnConfirmed =
    Boolean(targetUpn) &&
    confirmUpn.trim().toLowerCase() === targetUpn.toLowerCase()

  const downloadCertificate = () => {
    const certData = executeMutation.data
    if (!certData?.htmlCertificate) return
    const blob = new Blob([certData.htmlCertificate], {
      type: 'text/html;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `offboarding-certificate-${certData.certificateId}.html`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  const toggleStep = (key: keyof typeof steps) => {
    setSteps((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const STEP_CONFIG: Array<{
    key: keyof typeof steps
    title: string
    description: string
  }> = [
    {
      key: 'blockSignIn',
      title: 'Block Account Sign-In',
      description: 'Immediately sets accountEnabled = false in Entra ID.',
    },
    {
      key: 'revokeSessions',
      title: 'Revoke All Active Sessions & Refresh Tokens',
      description:
        'Forces invalidation of Outlook, Teams, and M365 web/mobile sessions.',
    },
    {
      key: 'scramblePassword',
      title: 'Scramble Password (Cryptographic Random)',
      description:
        'Rotates password to an unretained 24-character random secret (never logged).',
    },
    {
      key: 'removeDirectoryRoles',
      title: 'Remove All Directory Admin Roles',
      description:
        'Strips Global Admin, Helpdesk, Exchange, and other Entra admin roles.',
    },
    {
      key: 'removeGroups',
      title: 'Remove Direct Group & Team Memberships',
      description:
        'Removes user from direct security, M365, and Microsoft Teams groups.',
    },
    {
      key: 'clearManager',
      title: 'Clear Reporting Manager',
      description: 'Removes the manager attribute in Microsoft Entra ID.',
    },
    {
      key: 'setAutoReply',
      title: 'Set Out-of-Office Auto-Reply',
      description:
        'Enables internal & external automatic replies on the departing mailbox.',
    },
    {
      key: 'removeLicenses',
      title: 'Reclaim Paid M365 Licenses',
      description:
        'Strips assigned Microsoft 365 licenses back into your available pool.',
    },
  ]

  return (
    <div className="space-y-6">
      <div className="print:hidden">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2.5">
          <UserX className="h-6 w-6 text-rose-600" />
          Guided Employee Offboarding Runbook
        </h1>
        <p className="text-sm text-slate-600">
          Execute an atomic, audit-logged termination checklist and generate a
          SOC 2 / ISO 27001 Access Revocation Certificate.
        </p>
      </div>

      {!isAdmin && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-center gap-2 print:hidden">
          <ShieldAlert className="h-4 w-4 text-amber-600 shrink-0" />
          <span>
            Administrator privileges are required to preview memberships and
            execute user offboarding runbooks.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 print:hidden">
        {/* Left: User Search & Picker */}
        <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
          <h2 className="text-sm font-bold text-slate-900">
            1. Select Departing User
          </h2>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              setAppliedSearch(searchInput.trim())
            }}
            className="flex items-center gap-2"
          >
            <div className="relative flex-1">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search display name or UPN..."
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <button
              type="submit"
              className="px-3 py-2 rounded-lg text-xs font-semibold bg-slate-900 text-white cursor-pointer"
            >
              Find
            </button>
          </form>

          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {usersQuery.isLoading ? (
              <div className="p-4 text-xs text-slate-500 text-center">
                Loading directory users...
              </div>
            ) : (usersQuery.data?.users.length ?? 0) === 0 ? (
              <div className="p-4 text-xs text-slate-500 text-center">
                No matching users found.
              </div>
            ) : (
              usersQuery.data!.users.map((u) => {
                const active = selectedUserId === u.id
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      setSelectedUserId(u.id)
                      setConfirmUpn('')
                      executeMutation.reset()
                    }}
                    className={`w-full text-left px-3.5 py-2.5 text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-indigo-50 border-l-4 border-l-indigo-600'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900 truncate">
                        {u.displayName}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${
                          u.accountEnabled
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {u.accountEnabled ? 'Enabled' : 'Blocked'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {u.userPrincipalName}
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </section>

        {/* Right: Blast Radius Preview + Runbook Checklist */}
        <section className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5">
          {!selectedUserId ? (
            <div className="py-16 text-center text-sm text-slate-500">
              Select a user from the directory list on the left to inspect
              active licenses, roles, and group memberships before running the
              offboarding checklist.
            </div>
          ) : previewQuery.isLoading ? (
            <div className="py-16 text-center text-sm text-slate-500">
              Inspecting memberships, roles, and assigned licenses...
            </div>
          ) : previewQuery.isError ? (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-800">
              {previewQuery.error instanceof Error
                ? previewQuery.error.message
                : 'Unable to load user offboarding preview.'}
            </div>
          ) : preview ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    2. Impact Preview: {preview.user.displayName}
                  </h2>
                  <p className="text-xs text-slate-500 font-mono">
                    {preview.user.userPrincipalName}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold">
                    {preview.licenses.length} License(s)
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold">
                    {preview.groups.length} Direct Group(s)
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-lg font-semibold ${
                      preview.directoryRoles.length > 0
                        ? 'bg-rose-50 text-rose-700'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {preview.directoryRoles.length} Admin Role(s)
                  </span>
                </div>
              </div>

              {(preview.licenses.length > 0 ||
                preview.directoryRoles.length > 0 ||
                preview.groups.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <div className="font-semibold text-slate-700 mb-1">
                      Assigned SKUs
                    </div>
                    {preview.licenses.length === 0 ? (
                      <div className="text-slate-400">None</div>
                    ) : (
                      <ul className="space-y-0.5 text-slate-600 font-mono text-[11px]">
                        {preview.licenses.map((l) => (
                          <li key={l.skuId} className="truncate">
                            {l.skuPartNumber}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <div className="font-semibold text-slate-700 mb-1">
                      Privileged Roles
                    </div>
                    {preview.directoryRoles.length === 0 ? (
                      <div className="text-slate-400">None</div>
                    ) : (
                      <ul className="space-y-0.5 text-rose-700 font-medium">
                        {preview.directoryRoles.map((r) => (
                          <li key={r.id}>{r.displayName}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <div className="font-semibold text-slate-700 mb-1">
                      Direct Groups
                    </div>
                    {preview.groups.length === 0 ? (
                      <div className="text-slate-400">None</div>
                    ) : (
                      <ul className="space-y-0.5 text-slate-600 max-h-24 overflow-y-auto">
                        {preview.groups.map((g) => (
                          <li key={g.id} className="truncate">
                            {g.displayName}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <h3 className="text-sm font-bold text-slate-900">
                  3. Configure Atomic Runbook Actions
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {STEP_CONFIG.map((item) => (
                    <label
                      key={item.key}
                      className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer ${
                        steps[item.key]
                          ? 'bg-indigo-50/40 border-indigo-200'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={steps[item.key]}
                        onChange={() => toggleStep(item.key)}
                        className="mt-0.5 rounded border-slate-300 text-indigo-600"
                      />
                      <div>
                        <div className="font-semibold text-slate-900">
                          {item.title}
                        </div>
                        <div className="text-slate-500 mt-0.5">
                          {item.description}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">
                    HR / Ticket Reference (Optional)
                  </label>
                  <input
                    type="text"
                    value={ticketRef}
                    onChange={(e) => setTicketRef(e.target.value)}
                    placeholder="e.g., HR-4092 or INC-1182"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                {steps.setAutoReply && (
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">
                      Out-of-Office Auto-Reply Message
                    </label>
                    <textarea
                      rows={2}
                      value={autoReplyMessage}
                      onChange={(e) => setAutoReplyMessage(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                    />
                  </div>
                )}
              </div>

              <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 space-y-3">
                <div className="flex items-start gap-2 text-xs text-rose-900">
                  <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>
                    Type <strong>{targetUpn}</strong> below to confirm
                    immediate offboarding execution.
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={confirmUpn}
                    onChange={(e) => setConfirmUpn(e.target.value)}
                    placeholder={targetUpn}
                    className="flex-1 min-w-56 px-3 py-2 text-xs bg-white border border-rose-300 rounded-lg font-mono"
                  />
                  <button
                    type="button"
                    disabled={!upnConfirmed || executeMutation.isPending}
                    onClick={() => executeMutation.mutate()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white cursor-pointer"
                  >
                    <UserX className="h-3.5 w-3.5" />
                    {executeMutation.isPending
                      ? 'Executing Runbook...'
                      : 'Execute Offboarding Runbook'}
                  </button>
                </div>
                {executeMutation.isError && (
                  <div className="text-xs text-rose-800 font-medium">
                    {executeMutation.error instanceof Error
                      ? executeMutation.error.message
                      : 'Offboarding execution failed.'}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </section>
      </div>

      {/* Certificate Output */}
      {executeMutation.data && (
        <section className="bg-white rounded-2xl border border-emerald-300 p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <FileCheck2 className="h-5 w-5 text-emerald-600" />
                Offboarding Certificate{' '}
                <span className="font-mono text-sm text-indigo-700">
                  {executeMutation.data.certificateId}
                </span>
              </h2>
              <p className="text-xs text-slate-500">
                Target: {executeMutation.data.targetUser.displayName} (
                {executeMutation.data.targetUser.userPrincipalName}) • Executed{' '}
                {executeMutation.data.executedAt}
              </p>
            </div>
            <div className="flex items-center gap-2 print:hidden">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                Print / Save PDF
              </button>
              <button
                type="button"
                onClick={downloadCertificate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Download HTML Certificate
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2">Runbook Control</th>
                  <th className="px-3 py-2">Outcome</th>
                  <th className="px-3 py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {executeMutation.data.outcomes.map((o) => (
                  <tr key={o.step}>
                    <td className="px-3 py-2.5 font-semibold text-slate-900">
                      {o.label}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {o.status === 'success' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">
                          <CheckCircle2 className="h-3 w-3" />
                          Completed
                        </span>
                      ) : o.status === 'skipped' ? (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
                          Skipped
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-semibold">
                          <XCircle className="h-3 w-3" />
                          Failed
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{o.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
