import { describe, expect, it } from 'vitest'
import {
  CA_POLICY_TEMPLATES,
  buildCaPolicyPayload,
} from './ca-templates'
import type { CisCheckResult } from './cis-benchmarks'
import { REMEDIATION_TO_CHECK_ID } from './cis-remediation'
import { analyzeGroupsGovernance } from './groups-governance'
import { buildOffboardingCertificateHtml } from './offboarding'
import {
  DEFAULT_REPORT_SCHEDULE,
  isReportScheduleDue,
} from './report-schedule-types'
import {
  SECURITY_STANDARD_PROFILES,
  STANDARD_CONTROLS,
  evaluateStandardAgainstChecks,
} from './standards'

describe('Phase 8 CIPP & AdminDroid parity features', () => {
  it('maps every standard control and profile cleanly to CIS remediations', () => {
    const remediationKeys = new Set(Object.keys(REMEDIATION_TO_CHECK_ID))
    for (const ctrl of STANDARD_CONTROLS) {
      expect(remediationKeys.has(ctrl.remediationId)).toBe(true)
      expect(REMEDIATION_TO_CHECK_ID[ctrl.remediationId]).toBe(ctrl.checkId)
    }
    for (const profile of SECURITY_STANDARD_PROFILES) {
      expect(profile.remediationIds.length).toBeGreaterThan(0)
      for (const remId of profile.remediationIds) {
        expect(remediationKeys.has(remId)).toBe(true)
      }
    }
  })

  it('evaluates standard compliance percentages and drift accurately', () => {
    const checks: CisCheckResult[] = [
      {
        id: 'user_app_consent',
        cisRef: 'CIS 5.1.2.1',
        title: 'Block user app consent',
        category: 'Apps & Consent',
        severity: 'critical',
        status: 'pass',
        currentValue: 'Blocked',
        expectedValue: 'Blocked',
        howToResolve: [],
        requiredPermissions: [],
      },
      {
        id: 'user_app_registration',
        cisRef: 'CIS 5.1.2.2',
        title: 'Disable app registration',
        category: 'Apps & Consent',
        severity: 'high',
        status: 'fail',
        currentValue: 'Allowed',
        expectedValue: 'Blocked',
        howToResolve: [],
        requiredPermissions: [],
      },
    ]

    const evaluation = evaluateStandardAgainstChecks(checks, [
      'block_user_app_consent',
      'disable_user_app_registration',
      'sp_disable_anonymous_links',
    ])

    expect(evaluation.compliantCount).toBe(1)
    expect(evaluation.driftedCount).toBe(1)
    expect(evaluation.unknownCount).toBe(1)
    expect(evaluation.compliancePct).toBe(50)
  })

  it('generates XSS-safe offboarding certificates without secret leakage', () => {
    const html = buildOffboardingCertificateHtml({
      certificateId: 'OFF-1234ABCD',
      executedAt: '2026-12-01T12:00:00.000Z',
      tenantName: 'Contoso <Ltd>',
      primaryDomain: 'contoso.com',
      operatorUpn: 'admin@contoso.com',
      operatorName: 'Admin User',
      ticketRef: '<script>alert(1)</script>',
      targetUser: {
        id: 'u-1',
        displayName: 'Bob <Departed>',
        userPrincipalName: 'bob@contoso.com',
        jobTitle: 'Analyst',
        department: 'Finance',
      },
      outcomes: [
        {
          step: 'block_signin',
          label: 'Block Account Sign-In',
          status: 'success',
          detail: 'Disabled accountEnabled flag.',
          executedAt: '2026-12-01T12:00:00.000Z',
        },
        {
          step: 'scramble_password',
          label: 'Scramble Password',
          status: 'success',
          detail: 'Rotated password to a non-retained cryptographic secret.',
          executedAt: '2026-12-01T12:00:01.000Z',
        },
      ],
    })

    expect(html).toContain('OFF-1234ABCD')
    expect(html).toContain('Block Account Sign-In')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('Bob &lt;Departed&gt;')
    expect(html).toContain('never retained in plaintext')
  })

  it('always builds Conditional Access templates in Report-Only state with optional break-glass exclusions', () => {
    expect(CA_POLICY_TEMPLATES.length).toBe(5)
    for (const tpl of CA_POLICY_TEMPLATES) {
      const payload = buildCaPolicyPayload(tpl.id, {
        excludeGroupId: '00000000-0000-0000-0000-000000000999',
      })
      expect(payload.state).toBe('enabledForReportingButNotEnforced')
      const conditions = payload.conditions as {
        users: { excludeGroups: string[] }
      }
      expect(conditions.users.excludeGroups).toEqual([
        '00000000-0000-0000-0000-000000000999',
      ])
    }
  })

  it('evaluates weekly and monthly recurring report schedule windows accurately', () => {
    // Disabled schedule is never due
    expect(
      isReportScheduleDue(DEFAULT_REPORT_SCHEDULE, Date.UTC(2026, 11, 7, 8, 15)),
    ).toBe(false)

    // Monday Dec 7, 2026 (UTC dayOfWeek = 1) at 08:15 UTC matches weekly schedule
    const monday0815 = Date.UTC(2026, 11, 7, 8, 15)
    const weeklySchedule = {
      ...DEFAULT_REPORT_SCHEDULE,
      enabled: true,
      frequency: 'weekly' as const,
      dayOfWeek: 1,
      hourUtc: 8,
    }
    expect(isReportScheduleDue(weeklySchedule, monday0815)).toBe(true)

    // Wrong hour outside 2h window -> false
    expect(
      isReportScheduleDue(weeklySchedule, Date.UTC(2026, 11, 7, 11, 0)),
    ).toBe(false)

    // Recent execution prevents duplicate trigger
    expect(
      isReportScheduleDue(
        { ...weeklySchedule, lastRunAt: Date.UTC(2026, 11, 7, 8, 0) },
        monday0815,
      ),
    ).toBe(false)

    // Monthly schedule on 1st at 08:00 UTC
    const dec1At0830 = Date.UTC(2026, 11, 1, 8, 30)
    const monthlySchedule = {
      ...DEFAULT_REPORT_SCHEDULE,
      enabled: true,
      frequency: 'monthly' as const,
      dayOfMonth: 1,
      hourUtc: 8,
    }
    expect(isReportScheduleDue(monthlySchedule, dec1At0830)).toBe(true)
    expect(
      isReportScheduleDue(
        { ...monthlySchedule, lastRunAt: Date.UTC(2026, 11, 1, 8, 0) },
        dec1At0830,
      ),
    ).toBe(false)
  })

  it('flags public Teams oversharing and ownerless M365 groups accurately', () => {
    const sample = [
      {
        id: 'g-public-team',
        displayName: 'All Company Team',
        description: null,
        mail: 'allcompany@contoso.com',
        mailEnabled: true,
        securityEnabled: false,
        groupTypes: ['Unified'],
        visibility: 'Public',
        resourceProvisioningOptions: ['Team'],
        owners: [{ id: 'u1', displayName: 'Alice', userPrincipalName: 'alice@contoso.com' }],
      },
      {
        id: 'g-ownerless',
        displayName: 'Legacy Project Alpha',
        description: null,
        mail: 'alpha@contoso.com',
        mailEnabled: true,
        securityEnabled: false,
        groupTypes: ['Unified'],
        visibility: 'Private',
        resourceProvisioningOptions: [],
        owners: [],
      },
      {
        id: 'g-sec',
        displayName: 'VPN Access Security Group',
        description: null,
        mail: null,
        mailEnabled: false,
        securityEnabled: true,
        groupTypes: [],
        visibility: null,
        resourceProvisioningOptions: [],
        owners: [],
      },
    ]

    const expanded = analyzeGroupsGovernance(sample, true)
    expect(expanded.summary.m365Groups).toBe(2)
    expect(expanded.summary.teamsCount).toBe(1)
    expect(expanded.summary.publicGroupsCount).toBe(1)
    expect(expanded.summary.ownerlessCount).toBe(1)
    expect(expanded.findings[0]?.id).toBe('g-public-team')
    expect(expanded.findings[0]?.copilotOversharingRisk).toBe('high')
    expect(expanded.findings[1]?.id).toBe('g-ownerless')
    expect(expanded.findings[1]?.copilotOversharingRisk).toBe('medium')
    expect(expanded.findings[2]?.copilotOversharingRisk).toBe('low')

    // Graceful handling when owners expansion is unavailable
    const noOwners = analyzeGroupsGovernance(sample, false)
    expect(noOwners.summary.ownerlessCount).toBe(0)
    expect(noOwners.findings[1]?.ownerCount).toBeNull()
  })
})
