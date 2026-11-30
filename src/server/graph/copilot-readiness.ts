import type { CisCheckResult, CisRemediationId, CisSeverity } from './cis-benchmarks'
import type {
  GraphGroup,
  GraphOrganization,
  GraphSubscribedSku,
  GraphUser,
  GraphUserRegistrationDetail,
} from './client'

const COPILOT_PAID_SKU_PATTERNS = [
  /MICROSOFT_365_COPILOT/i,
  /COPILOT_FOR_MICROSOFT_365/i,
  /M365_COPILOT/i,
  /COPILOT_STUDIO/i,
  /EXCHANGE_COPILOT/i,
]

const COPILOT_PREREQUISITE_SKU_PATTERNS = [
  /^O365_BUSINESS_ESSENTIALS$/i,
  /^O365_BUSINESS_PREMIUM$/i,
  /^SMB_BUSINESS$/i,
  /^SMB_BUSINESS_ESSENTIALS$/i,
  /^SMB_BUSINESS_PREMIUM$/i,
  /^SPB$/i, // Microsoft 365 Business Premium
  /^SPE_E3$/i,
  /^SPE_E5$/i,
  /^SPE_F1$/i,
  /^M365_F1$/i,
  /^M365_F3$/i,
  /^ENTERPRISEPACK/i,
  /^ENTERPRISEPREMIUM/i,
  /^STANDARDPACK$/i,
  /^M365_A3/i,
  /^M365_A5/i,
]

const PURVIEW_CAPABLE_SKU_PATTERNS = [
  /^SPB$/i,
  /^SPE_E3$/i,
  /^SPE_E5$/i,
  /^ENTERPRISEPACK/i,
  /^ENTERPRISEPREMIUM/i,
  /^INFORMATION_PROTECTION/i,
]

export function isCopilotPaidSku(skuPartNumber: string): boolean {
  return COPILOT_PAID_SKU_PATTERNS.some((rx) => rx.test(skuPartNumber))
}

export function isCopilotPrerequisiteSku(skuPartNumber: string): boolean {
  return COPILOT_PREREQUISITE_SKU_PATTERNS.some((rx) => rx.test(skuPartNumber))
}

export interface CopilotSkuInventoryItem {
  skuId: string
  skuPartNumber: string
  totalSeats: number
  assignedSeats: number
  availableSeats: number
}

export interface CopilotUserCandidate {
  id: string
  displayName: string
  userPrincipalName: string
  department: string
  jobTitle: string
  hasCopilotLicense: boolean
  hasPrerequisiteLicense: boolean
  mfaCapable: boolean | null
  isAdmin: boolean | null
}

export interface CopilotPreflightCheck {
  id: string
  title: string
  severity: CisSeverity
  status: 'pass' | 'fail' | 'warn' | 'info'
  detail: string
  recommendation: string
  remediationId?: CisRemediationId
  remediationLabel?: string
}

export interface CopilotReadinessReport {
  organizationName: string
  primaryDomain: string
  readinessScorePct: number
  deploymentGate: 'ready' | 'caution' | 'blocked'
  paidCopilotSkus: CopilotSkuInventoryItem[]
  totalPaidCopilotSeats: number
  assignedCopilotSeats: number
  availableCopilotSeats: number
  copilotChatFreeEligibleCount: number
  licensedUsers: CopilotUserCandidate[]
  eligibleCandidates: CopilotUserCandidate[]
  preflightChecks: CopilotPreflightCheck[]
  groups: Array<{ id: string; displayName: string }>
}

export function evaluateCopilotReadiness(params: {
  organization: GraphOrganization | null
  skus: GraphSubscribedSku[]
  users: GraphUser[]
  mfaRegistrations: GraphUserRegistrationDetail[] | null
  cisChecks: CisCheckResult[]
  groups: GraphGroup[]
}): CopilotReadinessReport {
  const organizationName = params.organization?.displayName || 'Microsoft 365 Tenant'
  const primaryDomain =
    params.organization?.verifiedDomains.find((d) => d.isDefault)?.name ||
    params.organization?.verifiedDomains[0]?.name ||
    'contoso.com'

  const skuById = new Map(params.skus.map((s) => [s.skuId, s]))
  const mfaByUpn = new Map<string, GraphUserRegistrationDetail>()
  const mfaById = new Map<string, GraphUserRegistrationDetail>()
  for (const reg of params.mfaRegistrations ?? []) {
    mfaById.set(reg.id, reg)
    if (reg.userPrincipalName) {
      mfaByUpn.set(reg.userPrincipalName.toLowerCase(), reg)
    }
  }

  const paidCopilotSkus: CopilotSkuInventoryItem[] = params.skus
    .filter((s) => isCopilotPaidSku(s.skuPartNumber))
    .map((s) => {
      const totalSeats = s.prepaidUnits?.enabled ?? 0
      const assignedSeats = s.consumedUnits ?? 0
      return {
        skuId: s.skuId,
        skuPartNumber: s.skuPartNumber,
        totalSeats,
        assignedSeats,
        availableSeats: Math.max(0, totalSeats - assignedSeats),
      }
    })

  const totalPaidCopilotSeats = paidCopilotSkus.reduce((a, b) => a + b.totalSeats, 0)
  const assignedCopilotSeats = paidCopilotSkus.reduce(
    (a, b) => a + b.assignedSeats,
    0,
  )
  const availableCopilotSeats = paidCopilotSkus.reduce(
    (a, b) => a + b.availableSeats,
    0,
  )

  const copilotSkuIds = new Set(paidCopilotSkus.map((s) => s.skuId))
  const licensedUsers: CopilotUserCandidate[] = []
  const eligibleCandidates: CopilotUserCandidate[] = []
  let copilotChatFreeEligibleCount = 0

  for (const user of params.users) {
    if (user.accountEnabled === false) continue

    const assignedIds = (user.assignedLicenses ?? []).map((l) => l.skuId)
    const hasCopilotLicense = assignedIds.some((id) => copilotSkuIds.has(id))
    const hasPrerequisiteLicense = assignedIds.some((id) => {
      const part = skuById.get(id)?.skuPartNumber ?? ''
      return isCopilotPrerequisiteSku(part)
    })

    if (hasPrerequisiteLicense || assignedIds.length > 0) {
      copilotChatFreeEligibleCount++
    }

    const reg =
      mfaById.get(user.id) ??
      mfaByUpn.get((user.userPrincipalName || '').toLowerCase())

    const candidate: CopilotUserCandidate = {
      id: user.id,
      displayName: user.displayName,
      userPrincipalName: user.userPrincipalName,
      department: user.department || 'General',
      jobTitle: user.jobTitle || '',
      hasCopilotLicense,
      hasPrerequisiteLicense,
      mfaCapable: reg ? Boolean(reg.isMfaCapable) : null,
      isAdmin: reg ? Boolean(reg.isAdmin) : null,
    }

    if (hasCopilotLicense) {
      licensedUsers.push(candidate)
    } else if (hasPrerequisiteLicense) {
      eligibleCandidates.push(candidate)
    }
  }

  const checkById = new Map(params.cisChecks.map((c) => [c.id, c]))
  const preflightChecks: CopilotPreflightCheck[] = []

  // 1. SharePoint anonymous links
  const spAnon = checkById.get('sp_anonymous_links')
  preflightChecks.push({
    id: 'copilot_sp_anon',
    title: 'SharePoint / OneDrive Anonymous "Anyone" Links Disabled',
    severity: 'critical',
    status:
      spAnon?.status === 'pass'
        ? 'pass'
        : spAnon?.status === 'fail' || spAnon?.status === 'warn'
          ? 'fail'
          : 'info',
    detail:
      spAnon?.currentValue ||
      'SharePoint sharing settings could not be verified automatically.',
    recommendation:
      'Disable anonymous "Anyone" links before deploying Copilot so AI grounding cannot surface broadly exposed internal files.',
    remediationId: spAnon?.status === 'fail' ? 'sp_disable_anonymous_links' : undefined,
    remediationLabel:
      spAnon?.status === 'fail' ? 'Disable Anonymous Links (1-Click)' : undefined,
  })

  // 2. SharePoint external resharing
  const spReshare = checkById.get('sp_external_resharing')
  preflightChecks.push({
    id: 'copilot_sp_resharing',
    title: 'SharePoint External Resharing & Oversharing Guardrail',
    severity: 'high',
    status:
      spReshare?.status === 'pass'
        ? 'pass'
        : spReshare?.status === 'fail' || spReshare?.status === 'warn'
          ? 'warn'
          : 'info',
    detail:
      spReshare?.currentValue ||
      'Verify external users cannot reshare files they do not own.',
    recommendation:
      'Restrict external resharing and audit broad "Everyone except external users" SharePoint permissions prior to Wave 2.',
    remediationId:
      spReshare?.status === 'fail' ? 'sp_disable_external_resharing' : undefined,
    remediationLabel:
      spReshare?.status === 'fail' ? 'Restrict External Resharing' : undefined,
  })

  // 3. MFA enforcement on Copilot users
  const copilotWithoutMfa = licensedUsers.filter((u) => u.mfaCapable === false)
  const candidatesWithoutMfa = eligibleCandidates.filter(
    (u) => u.mfaCapable === false,
  )
  preflightChecks.push({
    id: 'copilot_user_mfa',
    title: 'Strong MFA Enforced for Copilot-Licensed Users',
    severity: 'critical',
    status:
      copilotWithoutMfa.length > 0
        ? 'fail'
        : licensedUsers.length > 0
          ? 'pass'
          : candidatesWithoutMfa.length > 0
            ? 'warn'
            : 'pass',
    detail:
      copilotWithoutMfa.length > 0
        ? `${copilotWithoutMfa.length} Copilot-licensed user(s) lack MFA registration.`
        : licensedUsers.length > 0
          ? `All ${licensedUsers.length} Copilot-licensed user(s) are MFA-capable.`
          : `${candidatesWithoutMfa.length} eligible pilot candidate(s) still need MFA enabled before onboarding.`,
    recommendation:
      'Require strong MFA (Microsoft Authenticator / FIDO2) on every Copilot user so compromised credentials cannot query tenant-wide Graph data.',
  })

  // 4. Privileged admins holding Copilot
  const adminsWithCopilot = licensedUsers.filter((u) => u.isAdmin === true)
  preflightChecks.push({
    id: 'copilot_admin_separation',
    title: 'Privileged Admin Account Separation',
    severity: 'medium',
    status: adminsWithCopilot.length > 0 ? 'warn' : 'pass',
    detail:
      adminsWithCopilot.length > 0
        ? `${adminsWithCopilot.length} privileged admin user(s) hold Copilot licenses (${adminsWithCopilot.map((a) => a.userPrincipalName).slice(0, 3).join(', ')}).`
        : 'No dedicated admin accounts hold Copilot seats.',
    recommendation:
      'Assign Copilot to standard daily-driver accounts only — keep Global Admin / Privileged Role accounts separate and license-free.',
  })

  // 5. Shadow AI / OAuth app consent
  const appConsent = checkById.get('user_app_consent')
  preflightChecks.push({
    id: 'copilot_shadow_ai_oauth',
    title: 'Shadow AI Third-Party OAuth App Consent Restricted',
    severity: 'high',
    status:
      appConsent?.status === 'pass'
        ? 'pass'
        : appConsent?.status === 'fail' || appConsent?.status === 'warn'
          ? 'fail'
          : 'info',
    detail:
      appConsent?.currentValue ||
      'Check whether users can consent to unverified third-party AI plugins.',
    recommendation:
      'Block end-user OAuth consent so employees cannot authorize unsanctioned external AI note-takers or assistants against M365 data.',
    remediationId:
      appConsent?.status === 'fail' ? 'block_user_app_consent' : undefined,
    remediationLabel:
      appConsent?.status === 'fail' ? 'Block User App Consent' : undefined,
  })

  // 6. Guest directory access
  const guestAccess = checkById.get('guest_access_restriction')
  preflightChecks.push({
    id: 'copilot_guest_boundaries',
    title: 'External Guest Access Boundaries Hardened',
    severity: 'medium',
    status:
      guestAccess?.status === 'pass'
        ? 'pass'
        : guestAccess?.status === 'fail' || guestAccess?.status === 'warn'
          ? 'warn'
          : 'info',
    detail:
      guestAccess?.currentValue ||
      'Verify external guests have limited Entra directory visibility.',
    recommendation:
      'Restrict guest directory permissions and review sensitive Teams channels containing external guests before Copilot rollout.',
    remediationId:
      guestAccess?.status === 'fail' ? 'restrict_guest_access' : undefined,
    remediationLabel:
      guestAccess?.status === 'fail' ? 'Restrict Guest Access' : undefined,
  })

  // 7. Purview Sensitivity Labels capability
  const hasPurviewSku = params.skus.some(
    (s) =>
      PURVIEW_CAPABLE_SKU_PATTERNS.some((rx) => rx.test(s.skuPartNumber)) &&
      (s.prepaidUnits?.enabled ?? 0) > 0,
  )
  preflightChecks.push({
    id: 'copilot_purview_labels',
    title: 'Microsoft Purview Sensitivity Labels Eligibility',
    severity: 'medium',
    status: hasPurviewSku ? 'pass' : 'warn',
    detail: hasPurviewSku
      ? 'Tenant holds Purview-capable SKUs (Business Premium / E3 / E5) for sensitivity labeling.'
      : 'No Business Premium, E3, or E5 Purview sensitivity-label SKUs detected.',
    recommendation:
      'Publish "Confidential" and "Restricted — No AI" sensitivity labels in Microsoft Purview so Copilot respects labeled files.',
  })

  // 8. Copilot license readiness
  preflightChecks.push({
    id: 'copilot_license_capacity',
    title: 'Copilot License Capacity & Phased Wave Readiness',
    severity: 'medium',
    status:
      totalPaidCopilotSeats > 0
        ? 'pass'
        : copilotChatFreeEligibleCount > 0
          ? 'info'
          : 'warn',
    detail:
      totalPaidCopilotSeats > 0
        ? `${totalPaidCopilotSeats} paid Copilot license(s) provisioned (${availableCopilotSeats} available for Wave assignment).`
        : `0 paid Copilot seats detected — ${copilotChatFreeEligibleCount} user(s) can immediately start with $0 Copilot Chat (web-grounded) via a pilot group.`,
    recommendation:
      totalPaidCopilotSeats > 0
        ? 'Assign available Copilot seats in phased waves starting with IT & Security Champions.'
        : 'Start Wave 1 using $0 M365 Copilot Chat with Commercial Data Protection while preparing SharePoint permissions.',
  })

  const scoredChecks = preflightChecks.filter((c) => c.status !== 'info')
  const passedCount = scoredChecks.filter((c) => c.status === 'pass').length
  const readinessScorePct =
    scoredChecks.length > 0
      ? Math.round((passedCount / scoredChecks.length) * 100)
      : 0

  const hasCriticalFail = preflightChecks.some(
    (c) => c.severity === 'critical' && c.status === 'fail',
  )
  const hasAnyFailOrWarn = preflightChecks.some(
    (c) => c.status === 'fail' || c.status === 'warn',
  )

  const deploymentGate: CopilotReadinessReport['deploymentGate'] = hasCriticalFail
    ? 'blocked'
    : hasAnyFailOrWarn
      ? 'caution'
      : 'ready'

  const securityGroups = params.groups
    .filter((g) => g.securityEnabled)
    .map((g) => ({ id: g.id, displayName: g.displayName }))
    .slice(0, 100)

  return {
    organizationName,
    primaryDomain,
    readinessScorePct,
    deploymentGate,
    paidCopilotSkus,
    totalPaidCopilotSeats,
    assignedCopilotSeats,
    availableCopilotSeats,
    copilotChatFreeEligibleCount,
    licensedUsers,
    eligibleCandidates,
    preflightChecks,
    groups: securityGroups,
  }
}

export function buildCopilotUserEnablementGuide(params: {
  orgName: string
  primaryDomain: string
  hasPaidCopilot: boolean
  waveName: string
}): string {
  return `# Safe AI & Microsoft 365 Copilot Onboarding Guide
**Organization:** ${params.orgName} (${params.primaryDomain})
**Rollout Wave:** ${params.waveName}
**Generated:** ${new Date().toISOString().slice(0, 10)}

---

## 1. Approved AI Tooling
- **Always sign in with your work account** (\`@${params.primaryDomain}\`) so Enterprise Data Protection is active.
${
  params.hasPaidCopilot
    ? '- **Microsoft 365 Copilot** is enabled across Teams, Outlook, Word, Excel, and PowerPoint for your assigned wave.'
    : '- **Microsoft 365 Copilot Chat ($0 Web-Grounded)** is enabled with commercial data protection (prompts and outputs are not retained to train public models).'
}
- **Do not paste company, customer, or regulated data into unapproved personal AI tools** (personal ChatGPT, Gemini, Claude, or third-party meeting bots).

## 2. How Copilot Accesses Your Data (Security Model)
- Copilot respects **your exact Microsoft 365 permissions** — it can only read files, emails, and Teams chats you already have access to.
- Before sharing documents broadly in Teams or SharePoint, confirm links are scoped to **People you choose** or **People in ${params.orgName}** (never anonymous "Anyone" links).
- Check Microsoft Purview sensitivity labels before summarizing restricted HR, finance, or legal files.

## 3. Responsible Review Checklist
1. **Verify every factual claim, citation, and number** generated by AI before sending externally.
2. **Never bypass MFA or approve unexpected Authenticator prompts** — report suspicious sign-ins immediately to IT.
3. **Report suspected overshared SharePoint/OneDrive files** surfaced by Copilot directly to your IT security administrator.
`
}
