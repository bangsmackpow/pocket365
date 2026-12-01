import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import {
  AlertTriangle,
  Archive,
  CalendarClock,
  CheckCircle2,
  Download,
  FileText,
  Play,
  Printer,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  generateExecutiveReportFn,
  getReportScheduleFn,
  runScheduledReportNowFn,
  saveReportScheduleFn,
} from '~/server/functions/reports'
import {
  DEFAULT_REPORT_SCHEDULE,
  type ReportScheduleConfig,
} from '~/server/graph/report-schedule-types'

export const Route = createFileRoute('/reports')({
  beforeLoad: ({ context, location }) => {
    if (!context.auth.user) {
      throw redirect({
        to: '/login',
        search: { returnTo: location.pathname },
      })
    }
  },
  head: () => ({
    meta: [{ title: 'Executive Reports — Pocket365' }],
  }),
  component: ExecutiveReportsPage,
})

function ExecutiveReportsPage() {
  const { auth } = Route.useRouteContext()
  const isAdmin = auth.user?.role === 'admin' || auth.user?.role === 'owner'
  const queryClient = useQueryClient()

  const [includeTechnicalAppendix, setIncludeTechnicalAppendix] = useState(true)
  const [includePassedControls, setIncludePassedControls] = useState(false)
  const [frameworkFocus, setFrameworkFocus] = useState<'unified' | 'cis' | 'nist'>('unified')
  const [preparedFor, setPreparedFor] = useState('')
  const [archiveToR2, setArchiveToR2] = useState(false)

  const [scheduleForm, setScheduleForm] = useState<ReportScheduleConfig>(() => ({
    ...DEFAULT_REPORT_SCHEDULE,
  }))
  const [scheduleNotice, setScheduleNotice] = useState<{
    type: 'success' | 'error'
    text: string
  } | null>(null)

  const scheduleQuery = useQuery({
    queryKey: ['report-schedule'],
    queryFn: () => getReportScheduleFn(),
  })

  useEffect(() => {
    if (scheduleQuery.data) {
      setScheduleForm(scheduleQuery.data)
    }
  }, [scheduleQuery.data])

  const saveScheduleMutation = useMutation({
    mutationFn: () =>
      saveReportScheduleFn({
        data: {
          enabled: scheduleForm.enabled,
          frequency: scheduleForm.frequency,
          dayOfWeek: scheduleForm.dayOfWeek,
          dayOfMonth: scheduleForm.dayOfMonth,
          hourUtc: scheduleForm.hourUtc,
          frameworkFocus: scheduleForm.frameworkFocus,
          includeTechnicalAppendix: scheduleForm.includeTechnicalAppendix,
          includePassedControls: scheduleForm.includePassedControls,
          preparedFor: scheduleForm.preparedFor,
          archiveToR2: scheduleForm.archiveToR2,
        },
      }),
    onSuccess: (saved) => {
      setScheduleForm(saved)
      setScheduleNotice({
        type: 'success',
        text: saved.enabled
          ? `Recurring ${saved.frequency} executive report schedule saved.`
          : 'Recurring report schedule paused.',
      })
      queryClient.invalidateQueries({ queryKey: ['report-schedule'] })
    },
    onError: (err) => {
      setScheduleNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save schedule.',
      })
    },
  })

  const runScheduleNowMutation = useMutation({
    mutationFn: () => runScheduledReportNowFn(),
    onSuccess: (res) => {
      setScheduleForm(res.schedule)
      setScheduleNotice({
        type: res.ok ? 'success' : 'error',
        text: res.ok
          ? `Report dispatched (${res.deliveredWebhooks} webhook(s)). ${res.summary}`
          : `Report execution failed: ${res.summary}`,
      })
      queryClient.invalidateQueries({ queryKey: ['report-schedule'] })
    },
    onError: (err) => {
      setScheduleNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to run report.',
      })
    },
  })

  const generateMutation = useMutation({
    mutationFn: () =>
      generateExecutiveReportFn({
        data: {
          includeTechnicalAppendix,
          includePassedControls,
          frameworkFocus,
          preparedFor: preparedFor.trim() || undefined,
          archiveToR2,
        },
      }),
  })

  const result = generateMutation.data
  const report = result?.report

  const downloadHtml = () => {
    if (!report) return
    const blob = new Blob([report.htmlDocument], {
      type: 'text/html;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `pocket365-executive-report-${new Date().toISOString().slice(0, 10)}.html`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Executive Security &amp; Posture Reports
          </h1>
          <p className="text-sm text-slate-600">
            Generate board-ready summaries of all live tenant findings, identity
            posture, and licensing — with an optional technical explanations
            appendix at the bottom.
          </p>
        </div>
        {report && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Printer className="h-3.5 w-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={downloadHtml}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Download HTML Report
            </button>
            {result?.downloadUrl && (
              <a
                href={result.downloadUrl}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                <Archive className="h-3.5 w-3.5" />
                Download R2 Archive
              </a>
            )}
          </div>
        )}
      </div>

      {/* Report Builder Options */}
      <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-5 print:hidden">
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <FileText className="h-4 w-4 text-indigo-600" />
          Report Generation Options
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Prepared For (Optional Recipient / Client Name)
            </label>
            <input
              type="text"
              value={preparedFor}
              onChange={(e) => setPreparedFor(e.target.value)}
              placeholder="e.g., Executive Leadership / Contoso Board"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              Framework Alignment Focus
            </label>
            <select
              value={frameworkFocus}
              onChange={(e) =>
                setFrameworkFocus(e.target.value as 'unified' | 'cis' | 'nist')
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-xl bg-white"
            >
              <option value="unified">Unified (CIS M365 + NIST + SOC 2 + ISO 27001)</option>
              <option value="cis">CIS Microsoft 365 Foundations</option>
              <option value="nist">NIST SP 800-171 / CSF 2.0</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
          <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
            <input
              type="checkbox"
              checked={includeTechnicalAppendix}
              onChange={(e) => setIncludeTechnicalAppendix(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span className="text-xs">
              <strong className="block text-slate-900">
                Include Technical Explanations at Bottom
              </strong>
              <span className="text-slate-600">
                Appends observed telemetry, expected baselines, permissions, and step-by-step engineering fixes.
              </span>
            </span>
          </label>

          <label
            className={`flex items-start gap-2.5 p-3.5 rounded-xl border border-slate-200 bg-slate-50 ${
              includeTechnicalAppendix ? 'cursor-pointer' : 'opacity-50'
            }`}
          >
            <input
              type="checkbox"
              disabled={!includeTechnicalAppendix}
              checked={includePassedControls}
              onChange={(e) => setIncludePassedControls(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span className="text-xs">
              <strong className="block text-slate-900">
                Include Passed Controls in Appendix
              </strong>
              <span className="text-slate-600">
                Include compliant controls alongside failing findings for audit evidence packages.
              </span>
            </span>
          </label>

          {isAdmin && (
            <label className="flex items-start gap-2.5 p-3.5 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={archiveToR2}
                onChange={(e) => setArchiveToR2(e.target.checked)}
                className="mt-0.5 rounded border-slate-300"
              />
              <span className="text-xs">
                <strong className="block text-slate-900">
                  Archive Snapshot to Cloudflare R2
                </strong>
                <span className="text-slate-600">
                  Stores an immutable org-scoped copy in Cloudflare R2 for compliance retention.
                </span>
              </span>
            </label>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 pt-1">
          <span className="text-xs text-slate-500">
            Pulls live Microsoft Graph findings, MFA coverage, risky users, alerts, and license telemetry.
          </span>
          <button
            type="button"
            disabled={generateMutation.isPending}
            onClick={() => generateMutation.mutate()}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer shadow-xs"
          >
            <Sparkles className="h-4 w-4" />
            {generateMutation.isPending
              ? 'Generating Executive Report...'
              : 'Generate Executive Report'}
          </button>
        </div>

        {generateMutation.isError && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-900">
            {generateMutation.error instanceof Error
              ? generateMutation.error.message
              : 'Failed to generate executive report.'}
          </div>
        )}
      </section>

      {/* Scheduled Recurring Delivery (AdminDroid Parity) */}
      <section className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-4 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-indigo-600" />
              Scheduled Recurring Delivery (Weekly / Monthly)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatically generate executive posture snapshots via Cloudflare
              Cron, archive to R2, and send executive summaries to your enabled
              webhooks on{' '}
              <Link to="/alerts" className="text-indigo-600 underline">
                Alerts
              </Link>
              .
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={scheduleForm.enabled}
              onChange={(e) =>
                setScheduleForm((prev) => ({
                  ...prev,
                  enabled: e.target.checked,
                }))
              }
              className="rounded border-slate-300 text-indigo-600"
            />
            Enable Recurring Schedule
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Frequency</label>
            <select
              disabled={!isAdmin}
              value={scheduleForm.frequency}
              onChange={(e) =>
                setScheduleForm((prev) => ({
                  ...prev,
                  frequency: e.target.value as 'weekly' | 'monthly',
                }))
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>

          {scheduleForm.frequency === 'weekly' ? (
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">
                Day of Week (UTC)
              </label>
              <select
                disabled={!isAdmin}
                value={scheduleForm.dayOfWeek}
                onChange={(e) =>
                  setScheduleForm((prev) => ({
                    ...prev,
                    dayOfWeek: Number(e.target.value),
                  }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value={0}>Sunday</option>
                <option value={1}>Monday</option>
                <option value={2}>Tuesday</option>
                <option value={3}>Wednesday</option>
                <option value={4}>Thursday</option>
                <option value={5}>Friday</option>
                <option value={6}>Saturday</option>
              </select>
            </div>
          ) : (
            <div className="space-y-1">
              <label className="font-semibold text-slate-700">
                Day of Month (1–28)
              </label>
              <input
                type="number"
                min={1}
                max={28}
                disabled={!isAdmin}
                value={scheduleForm.dayOfMonth}
                onChange={(e) =>
                  setScheduleForm((prev) => ({
                    ...prev,
                    dayOfMonth: Number(e.target.value) || 1,
                  }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          )}

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">
              Delivery Hour (UTC)
            </label>
            <select
              disabled={!isAdmin}
              value={scheduleForm.hourUtc}
              onChange={(e) =>
                setScheduleForm((prev) => ({
                  ...prev,
                  hourUtc: Number(e.target.value),
                }))
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              {Array.from({ length: 24 }, (_, hr) => (
                <option key={hr} value={hr}>
                  {String(hr).padStart(2, '0')}:00 UTC
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="font-semibold text-slate-700">Framework</label>
            <select
              disabled={!isAdmin}
              value={scheduleForm.frameworkFocus}
              onChange={(e) =>
                setScheduleForm((prev) => ({
                  ...prev,
                  frameworkFocus: e.target.value as 'unified' | 'cis' | 'nist',
                }))
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="unified">Unified</option>
              <option value="cis">CIS M365</option>
              <option value="nist">NIST</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={scheduleForm.includeTechnicalAppendix}
              onChange={(e) =>
                setScheduleForm((prev) => ({
                  ...prev,
                  includeTechnicalAppendix: e.target.checked,
                }))
              }
              className="rounded border-slate-300"
            />
            Include Technical Appendix
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              disabled={!isAdmin}
              checked={scheduleForm.archiveToR2}
              onChange={(e) =>
                setScheduleForm((prev) => ({
                  ...prev,
                  archiveToR2: e.target.checked,
                }))
              }
              className="rounded border-slate-300"
            />
            Archive HTML Snapshot to Cloudflare R2
          </label>
        </div>

        {scheduleNotice && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs ${
              scheduleNotice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            {scheduleNotice.text}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="text-xs text-slate-500">
            {scheduleForm.lastRunAt ? (
              <span>
                Last run:{' '}
                <strong>
                  {new Date(scheduleForm.lastRunAt).toLocaleString()}
                </strong>{' '}
                ({scheduleForm.lastRunStatus || 'done'})
                {scheduleForm.lastRunSummary
                  ? ` — ${scheduleForm.lastRunSummary}`
                  : ''}
              </span>
            ) : (
              'No scheduled execution recorded yet.'
            )}
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={runScheduleNowMutation.isPending}
                onClick={() => runScheduleNowMutation.mutate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" />
                {runScheduleNowMutation.isPending
                  ? 'Sending Now...'
                  : 'Run Scheduled Report Now'}
              </button>
              <button
                type="button"
                disabled={saveScheduleMutation.isPending}
                onClick={() => saveScheduleMutation.mutate()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                {saveScheduleMutation.isPending ? 'Saving...' : 'Save Schedule'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Rendered Report View */}
      {report && (
        <article className="space-y-6">
          {/* Executive Banner */}
          <div className="bg-slate-950 text-white rounded-2xl p-7 shadow-sm">
            <div className="text-xs text-indigo-300 font-semibold uppercase tracking-wider">
              Executive Security &amp; Operations Brief •{' '}
              {new Date(report.generatedAt).toLocaleString()}
            </div>
            <h2 className="text-2xl font-bold mt-1">
              {report.organizationName} ({report.primaryDomain})
            </h2>
            <p className="text-xs text-slate-300 mt-1">
              Prepared for <strong>{report.preparedFor}</strong> • Prepared by{' '}
              <strong>{report.preparedBy}</strong> • Framework:{' '}
              <strong>{report.frameworkFocus.toUpperCase()}</strong>
            </p>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Overall Posture
              </div>
              <div className="mt-1 text-2xl font-extrabold text-indigo-700">
                {report.cisBenchmarksEnabled
                  ? `${report.overallScorePct}% (Grade ${report.overallGrade})`
                  : 'Free Tier'}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {report.kpis.passedChecks} pass • {report.kpis.failedChecks} fail •{' '}
                {report.kpis.warnedChecks} warn
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Identity &amp; MFA
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {report.kpis.adminMfaPct}% Admin
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {report.kpis.allUsersMfaPct}% across all users
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                License Efficiency
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {report.kpis.licenseUtilizationPct}% Used
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {report.kpis.unassignedSeats} unassigned seat(s)
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-[11px] uppercase font-semibold text-slate-500">
                Active Risk Telemetry
              </div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">
                {report.kpis.riskyUsersCount} Risky / {report.kpis.openSecurityAlerts} Alerts
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {report.kpis.secureScorePct !== null
                  ? `MS Secure Score: ${report.kpis.secureScorePct}%`
                  : 'Live tenant snapshot'}
              </div>
            </div>
          </div>

          {/* Narrative Summary */}
          <section className="bg-white rounded-2xl border border-slate-200 p-6 space-y-3">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-indigo-600" />
              Executive Summary
            </h3>
            <ul className="space-y-2 text-sm text-slate-700 list-disc pl-5">
              {report.summaryNarrative.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </section>

          {/* Category Posture Breakdown */}
          {report.categoryBreakdown.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <h3 className="text-base font-bold text-slate-900">
                Domain Readiness Breakdown
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {report.categoryBreakdown.map((cat) => (
                  <div
                    key={cat.category}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                      <span>{cat.category}</span>
                      <span className="text-indigo-700">{cat.passRatePct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full bg-indigo-600"
                        style={{ width: `${cat.passRatePct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {cat.passed} passed • {cat.failed} failed • {cat.warned} warn
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Prioritized Executive Findings */}
          <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-amber-600" />
                Prioritized Findings &amp; Business Impact
              </h3>
              <span className="text-xs font-semibold text-slate-500">
                {report.topFindings.length} finding(s)
              </span>
            </div>
            {report.topFindings.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600 flex flex-col items-center gap-2">
                <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                <span>No open compliance findings in the evaluated scope.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {report.topFindings.map((f) => (
                  <div
                    key={f.id}
                    className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-3 text-sm"
                  >
                    <div className="lg:col-span-4 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            f.severity === 'critical'
                              ? 'bg-rose-100 text-rose-800'
                              : f.severity === 'high'
                                ? 'bg-orange-100 text-orange-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {f.severity}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {f.category}
                        </span>
                      </div>
                      <div className="font-bold text-slate-900">{f.title}</div>
                      <div className="text-[11px] font-mono text-indigo-700">
                        {f.cisRef} • {f.nistRef}
                      </div>
                    </div>
                    <div className="lg:col-span-4 text-xs text-slate-600">
                      <div className="font-semibold text-slate-800 mb-0.5">
                        Business Impact
                      </div>
                      {f.executiveImpact}
                    </div>
                    <div className="lg:col-span-4 text-xs text-slate-700">
                      <div className="font-semibold text-slate-800 mb-0.5">
                        Recommended Action
                      </div>
                      {f.recommendedAction}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Optional Technical Explanations Appendix (at bottom) */}
          {report.technicalAppendix && (
            <section className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <div className="border-b border-slate-200 pb-3">
                <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-indigo-600" />
                  Technical Explanations &amp; Remediation Appendix
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Control-level Graph observations, expected baselines, required permissions, and remediation procedures.
                </p>
              </div>

              {report.technicalAppendix.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No controls matched the technical appendix filter.
                </p>
              ) : (
                <div className="space-y-4">
                  {report.technicalAppendix.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-slate-200 p-5 space-y-3 bg-slate-50/60"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900 text-sm">
                            {item.title}
                          </div>
                          <div className="text-[11px] font-mono text-indigo-700 mt-0.5">
                            {item.cisRef} • {item.nistRef} • {item.soc2Ref} •{' '}
                            {item.isoRef}
                          </div>
                        </div>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-white border border-slate-200 text-slate-700">
                          {item.severity} • {item.status}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-white rounded-lg border border-slate-200 p-3 text-xs">
                        <div>
                          <div className="font-semibold uppercase text-[10px] text-slate-500">
                            Observed Configuration
                          </div>
                          <div className="text-slate-900 mt-0.5 break-words">
                            {item.currentValue}
                          </div>
                        </div>
                        <div>
                          <div className="font-semibold uppercase text-[10px] text-slate-500">
                            Expected Baseline
                          </div>
                          <div className="text-slate-700 mt-0.5">
                            {item.expectedValue}
                          </div>
                        </div>
                      </div>

                      <div className="text-xs text-slate-700 space-y-1">
                        <div className="font-semibold uppercase text-[10px] text-slate-500">
                          Technical Remediation Procedure
                        </div>
                        <ol className="list-decimal pl-5 space-y-1">
                          {item.howToResolve.map((step, idx) => (
                            <li key={idx}>{step}</li>
                          ))}
                        </ol>
                      </div>

                      {item.requiredPermissions.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          <span>Required Graph Scopes:</span>
                          {item.requiredPermissions.map((perm) => (
                            <code
                              key={perm}
                              className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-slate-800"
                            >
                              {perm}
                            </code>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </article>
      )}
    </div>
  )
}
