import {
  summarizeCisChecks,
  type CisCheckResult,
  type CisSeverity,
} from './cis-benchmarks'
import type {
  GraphOrganization,
  GraphRiskyUser,
  GraphSecureScore,
  GraphSecurityAlert,
  GraphSubscribedSku,
  GraphUserRegistrationDetail,
} from './client'

export interface ExecutiveReportOptions {
  includeTechnicalAppendix: boolean
  includePassedControls: boolean
  frameworkFocus: 'unified' | 'cis' | 'nist'
  preparedFor?: string
  preparedBy?: string
}

export interface ExecutiveReportInput {
  organization: GraphOrganization | null
  checks: CisCheckResult[]
  cisBenchmarksEnabled: boolean
  mfaRegistrations: GraphUserRegistrationDetail[] | null
  subscribedSkus: GraphSubscribedSku[]
  secureScore: GraphSecureScore | null
  riskyUsers: GraphRiskyUser[]
  securityAlerts: GraphSecurityAlert[]
}

export interface ExecutiveCategorySummary {
  category: string
  passed: number
  failed: number
  warned: number
  unavailable: number
  passRatePct: number
}

export interface ExecutiveFindingItem {
  id: string
  title: string
  category: string
  severity: CisSeverity
  status: 'fail' | 'warn'
  cisRef: string
  nistRef: string
  soc2Ref: string
  isoRef: string
  executiveImpact: string
  recommendedAction: string
  oneClickFixable: boolean
}

export interface TechnicalAppendixItem {
  id: string
  title: string
  category: string
  severity: CisSeverity
  status: CisCheckResult['status']
  cisRef: string
  nistRef: string
  soc2Ref: string
  isoRef: string
  currentValue: string
  expectedValue: string
  howToResolve: string[]
  requiredPermissions: string[]
}

export interface ExecutiveReportResult {
  generatedAt: string
  organizationName: string
  primaryDomain: string
  preparedBy: string
  preparedFor: string
  frameworkFocus: 'unified' | 'cis' | 'nist'
  cisBenchmarksEnabled: boolean
  overallGrade: 'A' | 'B' | 'C' | 'D'
  overallScorePct: number
  summaryNarrative: string[]
  kpis: {
    passedChecks: number
    failedChecks: number
    warnedChecks: number
    oneClickFixable: number
    allUsersMfaPct: number
    adminMfaPct: number
    licenseUtilizationPct: number
    unassignedSeats: number
    riskyUsersCount: number
    openSecurityAlerts: number
    secureScorePct: number | null
  }
  categoryBreakdown: ExecutiveCategorySummary[]
  topFindings: ExecutiveFindingItem[]
  riskyUsersSummary: Array<{
    displayName: string
    upn: string
    riskLevel: string
    riskState: string
  }>
  alertsSummary: Array<{
    title: string
    severity: string
    status: string
    createdDateTime: string
  }>
  technicalAppendix: TechnicalAppendixItem[] | null
  htmlDocument: string
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

const SEVERITY_RANK: Record<CisSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
}

function describeExecutiveImpact(check: CisCheckResult): string {
  if (check.severity === 'critical') {
    return `Critical business & breach exposure (${check.category}): weakens core identity, privilege, or data boundary protections.`
  }
  if (check.severity === 'high') {
    return `High compliance & operational risk (${check.category}): leaves tenant configuration below ${check.cisRef} / ${check.nistRef || 'baseline'} standards.`
  }
  return `Moderate governance gap (${check.category}): tightening this control improves audit readiness and defense-in-depth.`
}

export function buildExecutiveReport(
  input: ExecutiveReportInput,
  options: ExecutiveReportOptions,
): ExecutiveReportResult {
  const generatedAt = new Date().toISOString()
  const organizationName = input.organization?.displayName || 'Microsoft 365 Tenant'
  const primaryDomain =
    input.organization?.verifiedDomains.find((d) => d.isDefault)?.name ||
    input.organization?.verifiedDomains[0]?.name ||
    'Primary Domain'

  const summary = summarizeCisChecks(input.checks)
  const overallScorePct = input.cisBenchmarksEnabled ? summary.scorePct : 0
  const overallGrade: ExecutiveReportResult['overallGrade'] =
    overallScorePct >= 85
      ? 'A'
      : overallScorePct >= 70
        ? 'B'
        : overallScorePct >= 55
          ? 'C'
          : 'D'

  const regs = input.mfaRegistrations ?? []
  const mfaCapableCount = regs.filter((r) => Boolean(r.isMfaCapable)).length
  const allUsersMfaPct =
    regs.length > 0 ? Math.round((mfaCapableCount / regs.length) * 100) : 0
  const adminRegs = regs.filter((r) => Boolean(r.isAdmin))
  const adminMfaCount = adminRegs.filter((r) => Boolean(r.isMfaCapable)).length
  const adminMfaPct =
    adminRegs.length > 0
      ? Math.round((adminMfaCount / adminRegs.length) * 100)
      : input.checks.find((c) => c.id === 'admin_mfa')?.status === 'pass'
        ? 100
        : 0

  let totalEnabled = 0
  let totalConsumed = 0
  for (const sku of input.subscribedSkus) {
    totalEnabled += sku.prepaidUnits.enabled || 0
    totalConsumed += sku.consumedUnits || 0
  }
  const unassignedSeats = Math.max(0, totalEnabled - totalConsumed)
  const licenseUtilizationPct =
    totalEnabled > 0 ? Math.round((totalConsumed / totalEnabled) * 100) : 100

  const activeRiskyUsers = input.riskyUsers.filter(
    (u) => (u.riskState || '').toLowerCase() !== 'dismissed',
  )
  const openAlerts = input.securityAlerts.filter(
    (a) => (a.status || '').toLowerCase() !== 'resolved',
  )
  const secureScorePct =
    input.secureScore && input.secureScore.maxScore > 0
      ? Math.round(
          (input.secureScore.currentScore / input.secureScore.maxScore) * 100,
        )
      : null

  // Category breakdown
  const catMap = new Map<string, ExecutiveCategorySummary>()
  for (const c of input.checks) {
    const existing = catMap.get(c.category) ?? {
      category: c.category,
      passed: 0,
      failed: 0,
      warned: 0,
      unavailable: 0,
      passRatePct: 0,
    }
    if (c.status === 'pass') existing.passed++
    else if (c.status === 'fail') existing.failed++
    else if (c.status === 'warn') existing.warned++
    else existing.unavailable++
    catMap.set(c.category, existing)
  }

  const categoryBreakdown: ExecutiveCategorySummary[] = Array.from(
    catMap.values(),
  ).map((cat) => {
    const evalCount = cat.passed + cat.failed + cat.warned
    return {
      ...cat,
      passRatePct: evalCount > 0 ? Math.round((cat.passed / evalCount) * 100) : 0,
    }
  })

  const actionableChecks = input.checks
    .filter((c) => c.status === 'fail' || c.status === 'warn')
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])

  const topFindings: ExecutiveFindingItem[] = actionableChecks.map((c) => ({
    id: c.id,
    title: c.title,
    category: c.category,
    severity: c.severity,
    status: c.status === 'warn' ? 'warn' : 'fail',
    cisRef: c.cisRef,
    nistRef: c.nistRef || 'NIST SP 800-171',
    soc2Ref: c.soc2Ref || 'SOC 2 CC6.1',
    isoRef: c.isoRef || 'ISO 27001:2022',
    executiveImpact: describeExecutiveImpact(c),
    recommendedAction: c.remediationLabel || c.howToResolve[0] || c.expectedValue,
    oneClickFixable: Boolean(c.remediationId),
  }))

  const summaryNarrative: string[] = []
  if (input.cisBenchmarksEnabled) {
    summaryNarrative.push(
      `${organizationName} (${primaryDomain}) achieved a ${overallScorePct}% security posture score (Grade ${overallGrade}) across ${summary.evaluated} evaluated Microsoft 365 baseline controls (${summary.passed} passed, ${summary.failed} failed, ${summary.warned} warnings).`,
    )
    if (summary.oneClickFixable > 0) {
      summaryNarrative.push(
        `${summary.oneClickFixable} open finding(s) can be remediated automatically in one click through Pocket365 without manual scripting.`,
      )
    }
  } else {
    summaryNarrative.push(
      `${organizationName} (${primaryDomain}) executive health snapshot generated on Free Edition (full CIS/NIST benchmark evaluation requires Pro or MSP).`,
    )
  }

  summaryNarrative.push(
    `Identity protection stands at ${adminMfaPct}% MFA coverage for privileged administrators and ${allUsersMfaPct}% across all user accounts.`,
  )
  summaryNarrative.push(
    `Microsoft 365 licensing is ${licenseUtilizationPct}% utilized (${totalConsumed} assigned of ${totalEnabled} enabled seats, leaving ${unassignedSeats} unassigned seat(s)).`,
  )
  if (activeRiskyUsers.length > 0 || openAlerts.length > 0) {
    summaryNarrative.push(
      `Active threat telemetry flagged ${activeRiskyUsers.length} risky user account(s) and ${openAlerts.length} unresolved Microsoft security alert(s) requiring review.`,
    )
  } else {
    summaryNarrative.push(
      `No active Entra ID risky users or unresolved Microsoft security alerts were detected at report generation time.`,
    )
  }

  const technicalAppendix: TechnicalAppendixItem[] | null =
    options.includeTechnicalAppendix
      ? input.checks
          .filter((c) => {
            if (options.includePassedControls) {
              return c.status !== 'unavailable'
            }
            return c.status === 'fail' || c.status === 'warn'
          })
          .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
          .map((c) => ({
            id: c.id,
            title: c.title,
            category: c.category,
            severity: c.severity,
            status: c.status,
            cisRef: c.cisRef,
            nistRef: c.nistRef || 'NIST SP 800-171',
            soc2Ref: c.soc2Ref || 'SOC 2 CC6.1',
            isoRef: c.isoRef || 'ISO 27001:2022',
            currentValue: c.currentValue,
            expectedValue: c.expectedValue,
            howToResolve: c.howToResolve,
            requiredPermissions: c.requiredPermissions,
          }))
      : null

  const baseResult: Omit<ExecutiveReportResult, 'htmlDocument'> = {
    generatedAt,
    organizationName,
    primaryDomain,
    preparedBy: options.preparedBy || 'Pocket365 Administrator',
    preparedFor: options.preparedFor?.trim() || 'Executive Leadership & Stakeholders',
    frameworkFocus: options.frameworkFocus,
    cisBenchmarksEnabled: input.cisBenchmarksEnabled,
    overallGrade,
    overallScorePct,
    summaryNarrative,
    kpis: {
      passedChecks: summary.passed,
      failedChecks: summary.failed,
      warnedChecks: summary.warned,
      oneClickFixable: summary.oneClickFixable,
      allUsersMfaPct,
      adminMfaPct,
      licenseUtilizationPct,
      unassignedSeats,
      riskyUsersCount: activeRiskyUsers.length,
      openSecurityAlerts: openAlerts.length,
      secureScorePct,
    },
    categoryBreakdown,
    topFindings,
    riskyUsersSummary: activeRiskyUsers.slice(0, 15).map((u) => ({
      displayName: u.userDisplayName || u.userPrincipalName || u.id,
      upn: u.userPrincipalName || '',
      riskLevel: u.riskLevel || 'unknown',
      riskState: u.riskState || 'atRisk',
    })),
    alertsSummary: openAlerts.slice(0, 15).map((a) => ({
      title: a.title,
      severity: a.severity,
      status: a.status,
      createdDateTime: a.createdDateTime,
    })),
    technicalAppendix,
  }

  return {
    ...baseResult,
    htmlDocument: renderExecutiveReportHtml(baseResult),
  }
}

export function renderExecutiveReportHtml(
  report: Omit<ExecutiveReportResult, 'htmlDocument'>,
): string {
  const sevBadge = (sev: string) => {
    const s = sev.toLowerCase()
    if (s === 'critical') return 'background:#fee2e2;color:#991b1b;'
    if (s === 'high') return 'background:#ffedd5;color:#9a3412;'
    return 'background:#fef3c7;color:#92400e;'
  }

  const appendixHtml =
    report.technicalAppendix && report.technicalAppendix.length > 0
      ? `
    <section class="section page-break">
      <h2>Technical Explanations &amp; Remediation Appendix</h2>
      <p class="muted">Detailed control telemetry, regulatory cross-mappings, and step-by-step remediation guidance for engineering teams.</p>
      ${report.technicalAppendix
        .map(
          (item) => `
        <div class="tech-card">
          <div class="tech-head">
            <div>
              <strong>${escapeHtml(item.title)}</strong>
              <div class="meta-refs">${escapeHtml(item.cisRef)} • ${escapeHtml(item.nistRef)} • ${escapeHtml(item.soc2Ref)} • ${escapeHtml(item.isoRef)}</div>
            </div>
            <span class="pill" style="${sevBadge(item.severity)}">${escapeHtml(item.severity.toUpperCase())} / ${escapeHtml(item.status.toUpperCase())}</span>
          </div>
          <div class="tech-grid">
            <div><div class="label">Observed State</div><div>${escapeHtml(item.currentValue)}</div></div>
            <div><div class="label">Expected Baseline</div><div>${escapeHtml(item.expectedValue)}</div></div>
          </div>
          <div class="label" style="margin-top:10px;">Remediation Steps</div>
          <ol>
            ${item.howToResolve.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}
          </ol>
          ${
            item.requiredPermissions.length > 0
              ? `<div class="perms">Required Graph Scopes: ${item.requiredPermissions.map((p) => `<code>${escapeHtml(p)}</code>`).join(' ')}</div>`
              : ''
          }
        </div>`,
        )
        .join('')}
    </section>`
      : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Executive Security Report — ${escapeHtml(report.organizationName)}</title>
  <style>
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #ffffff; line-height: 1.5; }
    .wrap { max-width: 960px; margin: 0 auto; padding: 36px 28px; }
    .hero { background: #0f172a; color: #ffffff; border-radius: 14px; padding: 28px; margin-bottom: 24px; }
    .hero h1 { margin: 8px 0 4px; font-size: 26px; }
    .hero .sub { font-size: 13px; color: #cbd5e1; }
    .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 24px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; background: #f8fafc; }
    .kpi .k-label { font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 600; }
    .kpi .k-val { font-size: 24px; font-weight: 800; color: #0f172a; margin-top: 4px; }
    .section { margin-bottom: 26px; }
    h2 { font-size: 17px; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; margin-bottom: 12px; }
    .muted { color: #64748b; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 10px 8px; text-align: left; vertical-align: top; }
    th { font-size: 11px; text-transform: uppercase; color: #64748b; background: #f8fafc; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; }
    .tech-card { border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-bottom: 12px; page-break-inside: avoid; }
    .tech-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 10px; }
    .meta-refs { font-size: 11px; color: #4f46e5; margin-top: 2px; }
    .tech-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; background: #f8fafc; padding: 10px; border-radius: 8px; font-size: 12px; }
    .label { font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700; margin-bottom: 3px; }
    ol { margin: 4px 0 8px 18px; padding: 0; font-size: 12px; }
    .perms { font-size: 11px; color: #64748b; }
    code { background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 11px; }
    .page-break { page-break-before: always; }
    @media print { .wrap { padding: 0; } }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hero">
      <div class="sub">Pocket365 Executive Security &amp; Operations Brief • ${escapeHtml(new Date(report.generatedAt).toLocaleString())}</div>
      <h1>${escapeHtml(report.organizationName)} (${escapeHtml(report.primaryDomain)})</h1>
      <div class="sub">Prepared for: ${escapeHtml(report.preparedFor)} • Prepared by: ${escapeHtml(report.preparedBy)} • Framework: ${escapeHtml(report.frameworkFocus.toUpperCase())}</div>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="k-label">Posture Score</div><div class="k-val">${report.cisBenchmarksEnabled ? `${report.overallScorePct}% (${report.overallGrade})` : 'Free Tier'}</div></div>
      <div class="kpi"><div class="k-label">Open Findings</div><div class="k-val">${report.kpis.failedChecks + report.kpis.warnedChecks}</div></div>
      <div class="kpi"><div class="k-label">Admin / User MFA</div><div class="k-val">${report.kpis.adminMfaPct}% / ${report.kpis.allUsersMfaPct}%</div></div>
      <div class="kpi"><div class="k-label">License Utilization</div><div class="k-val">${report.kpis.licenseUtilizationPct}%</div></div>
    </div>

    <section class="section">
      <h2>Executive Summary</h2>
      <ul>
        ${report.summaryNarrative.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}
      </ul>
    </section>

    <section class="section">
      <h2>Prioritized Findings &amp; Business Impact</h2>
      ${
        report.topFindings.length === 0
          ? '<p class="muted">No failing or warning findings identified in evaluated scope.</p>'
          : `<table>
              <thead><tr><th>Finding</th><th>Severity</th><th>Business Impact</th><th>Recommended Action</th></tr></thead>
              <tbody>
                ${report.topFindings
                  .map(
                    (f) => `<tr>
                      <td><strong>${escapeHtml(f.title)}</strong><div class="muted">${escapeHtml(f.category)}</div></td>
                      <td><span class="pill" style="${sevBadge(f.severity)}">${escapeHtml(f.severity.toUpperCase())}</span></td>
                      <td>${escapeHtml(f.executiveImpact)}</td>
                      <td>${escapeHtml(f.recommendedAction)}</td>
                    </tr>`,
                  )
                  .join('')}
              </tbody>
            </table>`
      }
    </section>

    ${appendixHtml}
  </div>
</body>
</html>`
}
