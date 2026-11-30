import { describe, expect, it } from 'vitest'
import type { CisCheckResult } from './cis-benchmarks'
import type {
  GraphGroup,
  GraphOrganization,
  GraphSubscribedSku,
  GraphUser,
  GraphUserRegistrationDetail,
} from './client'
import {
  buildCopilotUserEnablementGuide,
  evaluateCopilotReadiness,
} from './copilot-readiness'
import { buildExecutiveReport } from './executive-report'
import { analyzeFreeLicenseOpportunities } from './free-licenses'

const ORG: GraphOrganization = {
  id: 'org-1',
  displayName: 'Acme Veteran Logistics <Corp>',
  verifiedDomains: [{ name: 'acme.com', isDefault: true, isInitial: false }],
}

const CHECKS: CisCheckResult[] = [
  {
    id: 'sp_anonymous_links',
    cisRef: 'CIS M365 7.2.3',
    nistRef: 'NIST AC.L2-3.1.22',
    title: 'Disable SharePoint Anonymous Links',
    category: 'SharePoint & OneDrive',
    severity: 'critical',
    status: 'fail',
    currentValue: 'ExternalUserAndGuestSharing <script>alert(1)</script>',
    expectedValue: 'ExternalUserSharingOnly',
    howToResolve: ['Set SharePoint capability to ExternalUserSharingOnly.'],
    remediationId: 'sp_disable_anonymous_links',
    remediationLabel: 'Disable Anonymous Links',
    requiredPermissions: ['SharePointTenantSettings.ReadWrite.All'],
  },
  {
    id: 'admin_mfa',
    cisRef: 'CIS M365 5.2.2.1',
    nistRef: 'NIST IA.L2-3.5.3',
    title: 'Admin MFA Enforced',
    category: 'Identity & MFA',
    severity: 'critical',
    status: 'pass',
    currentValue: '100% of admins MFA-capable',
    expectedValue: '100% of admins MFA-capable',
    howToResolve: ['No action needed.'],
    requiredPermissions: ['UserAuthenticationMethod.Read.All'],
  },
]

describe('Phase 7 Features — Executive Report, Free Licenses & Copilot Readiness', () => {
  it('builds executive report with optional bottom technical appendix and XSS escaping', () => {
    const withAppendix = buildExecutiveReport(
      {
        organization: ORG,
        checks: CHECKS,
        cisBenchmarksEnabled: true,
        mfaRegistrations: null,
        subscribedSkus: [],
        secureScore: null,
        riskyUsers: [],
        securityAlerts: [],
      },
      {
        includeTechnicalAppendix: true,
        includePassedControls: false,
        frameworkFocus: 'unified',
        preparedFor: 'Board of Directors',
        preparedBy: 'CISO',
      },
    )

    expect(withAppendix.overallScorePct).toBe(50)
    expect(withAppendix.technicalAppendix).toHaveLength(1)
    expect(withAppendix.htmlDocument).toContain(
      'Technical Explanations &amp; Remediation Appendix',
    )
    expect(withAppendix.htmlDocument).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(withAppendix.htmlDocument).not.toContain('<script>alert(1)</script>')

    const withoutAppendix = buildExecutiveReport(
      {
        organization: ORG,
        checks: CHECKS,
        cisBenchmarksEnabled: true,
        mfaRegistrations: null,
        subscribedSkus: [],
        secureScore: null,
        riskyUsers: [],
        securityAlerts: [],
      },
      {
        includeTechnicalAppendix: false,
        includePassedControls: false,
        frameworkFocus: 'cis',
      },
    )

    expect(withoutAppendix.technicalAppendix).toBeNull()
    expect(withoutAppendix.htmlDocument).not.toContain(
      'Technical Explanations &amp; Remediation Appendix',
    )
  })

  it('detects requestable $0 licenses, active free seats, included suite benefits, and disabled paid holders', () => {
    const skus: GraphSubscribedSku[] = [
      {
        id: 's1',
        skuId: '11111111-1111-1111-1111-111111111111',
        skuPartNumber: 'FLOW_FREE',
        capabilityStatus: 'Enabled',
        consumedUnits: 2,
        prepaidUnits: { enabled: 10000, suspended: 0, warning: 0 },
      },
      {
        id: 's2',
        skuId: '22222222-2222-2222-2222-222222222222',
        skuPartNumber: 'SPB',
        capabilityStatus: 'Enabled',
        consumedUnits: 4,
        prepaidUnits: { enabled: 10, suspended: 0, warning: 0 },
      },
    ]

    const users: GraphUser[] = [
      {
        id: 'u-disabled',
        displayName: 'Former Employee',
        userPrincipalName: 'former@acme.com',
        mail: 'former@acme.com',
        accountEnabled: false,
        jobTitle: 'Analyst',
        department: 'Ops',
        officeLocation: null,
        assignedLicenses: [
          {
            skuId: '22222222-2222-2222-2222-222222222222',
            disabledPlans: [],
          },
        ],
      },
    ]

    const res = analyzeFreeLicenseOpportunities({ skus, users })
    const flowOffer = res.offers.find((o) => o.id === 'flow_free')
    const pbiOffer = res.offers.find((o) => o.id === 'power_bi_free')

    expect(flowOffer?.status).toBe('already_active')
    expect(flowOffer?.availableUnits).toBe(9998)
    expect(pbiOffer?.status).toBe('available_to_request')
    expect(res.includedSuiteBenefits[0]?.suiteName).toBe(
      'Microsoft 365 Business Premium',
    )
    expect(res.disabledUsersWithPaidLicenses).toHaveLength(1)
    expect(res.disabledUsersWithPaidLicenses[0]?.paidSkuPartNumbers).toEqual([
      'SPB',
    ])
    expect(res.summary.unassignedPaidSeatsCount).toBe(6)
  })

  it('evaluates Copilot oversharing risks, MFA readiness, and eligible wave candidates', () => {
    const skus: GraphSubscribedSku[] = [
      {
        id: 's-bp',
        skuId: 'bp-sku',
        skuPartNumber: 'SPB',
        capabilityStatus: 'Enabled',
        consumedUnits: 2,
        prepaidUnits: { enabled: 10, suspended: 0, warning: 0 },
      },
      {
        id: 's-cop',
        skuId: 'cop-sku',
        skuPartNumber: 'Microsoft_365_Copilot',
        capabilityStatus: 'Enabled',
        consumedUnits: 1,
        prepaidUnits: { enabled: 5, suspended: 0, warning: 0 },
      },
    ]

    const users: GraphUser[] = [
      {
        id: 'u-piloted',
        displayName: 'Alice Pilot',
        userPrincipalName: 'alice@acme.com',
        mail: 'alice@acme.com',
        accountEnabled: true,
        jobTitle: 'VP Ops',
        department: 'Ops',
        officeLocation: null,
        assignedLicenses: [
          { skuId: 'bp-sku', disabledPlans: [] },
          { skuId: 'cop-sku', disabledPlans: [] },
        ],
      },
      {
        id: 'u-candidate',
        displayName: 'Bob Candidate',
        userPrincipalName: 'bob@acme.com',
        mail: 'bob@acme.com',
        accountEnabled: true,
        jobTitle: 'Engineer',
        department: 'IT',
        officeLocation: null,
        assignedLicenses: [{ skuId: 'bp-sku', disabledPlans: [] }],
      },
    ]

    const mfaRegistrations: GraphUserRegistrationDetail[] = [
      {
        id: 'u-piloted',
        userPrincipalName: 'alice@acme.com',
        userDisplayName: 'Alice Pilot',
        isAdmin: false,
        isSsprRegistered: true,
        isSsprEnabled: true,
        isSsprCapable: true,
        isMfaRegistered: true,
        isMfaCapable: true,
        isPasswordlessCapable: true,
        methodsRegistered: ['microsoftAuthenticatorPush'],
      },
      {
        id: 'u-candidate',
        userPrincipalName: 'bob@acme.com',
        userDisplayName: 'Bob Candidate',
        isAdmin: false,
        isSsprRegistered: true,
        isSsprEnabled: true,
        isSsprCapable: true,
        isMfaRegistered: true,
        isMfaCapable: true,
        isPasswordlessCapable: false,
        methodsRegistered: ['microsoftAuthenticatorPush'],
      },
    ]

    const groups: GraphGroup[] = [
      {
        id: 'grp-1',
        displayName: 'Copilot Wave 1',
        description: null,
        mail: null,
        mailEnabled: false,
        securityEnabled: true,
        groupTypes: [],
      },
    ]

    const blocked = evaluateCopilotReadiness({
      organization: ORG,
      skus,
      users,
      mfaRegistrations,
      cisChecks: CHECKS,
      groups,
    })

    expect(blocked.deploymentGate).toBe('blocked')
    expect(blocked.availableCopilotSeats).toBe(4)
    expect(blocked.eligibleCandidates.map((u) => u.id)).toEqual(['u-candidate'])
    expect(
      blocked.preflightChecks.find((c) => c.id === 'copilot_sp_anon')
        ?.remediationId,
    ).toBe('sp_disable_anonymous_links')

    const guide = buildCopilotUserEnablementGuide({
      orgName: 'Acme Corp',
      primaryDomain: 'acme.com',
      hasPaidCopilot: true,
      waveName: 'Wave 1',
    })
    expect(guide).toContain('Microsoft 365 Copilot')
    expect(guide).toContain('@acme.com')
  })
})
