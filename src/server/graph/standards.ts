import type { CisCheckResult, CisRemediationId } from './cis-benchmarks'

export type StandardCategory =
  | 'Identity'
  | 'Guest & Apps'
  | 'Authentication'
  | 'SharePoint'

export type StandardRiskLevel = 'critical' | 'high' | 'medium'

export interface StandardControlDefinition {
  remediationId: CisRemediationId
  checkId: string
  cisRef: string
  title: string
  category: StandardCategory
  riskLevel: StandardRiskLevel
  description: string
}

export interface SecurityStandardProfile {
  id: 'smb_core' | 'cis_hardened' | 'copilot_guardrail'
  name: string
  badge: string
  description: string
  remediationIds: CisRemediationId[]
}

export const STANDARD_CONTROLS: StandardControlDefinition[] = [
  {
    remediationId: 'enable_security_defaults',
    checkId: 'security_defaults',
    cisRef: 'CIS 5.2.2.1',
    title: 'Enable Entra Security Defaults (or Conditional Access MFA)',
    category: 'Identity',
    riskLevel: 'critical',
    description:
      'Enforces baseline MFA and blocks legacy authentication if Conditional Access is not active.',
  },
  {
    remediationId: 'block_user_app_consent',
    checkId: 'user_app_consent',
    cisRef: 'CIS 5.1.2.1',
    title: 'Block unrestricted user consent to third-party apps',
    category: 'Guest & Apps',
    riskLevel: 'critical',
    description:
      'Prevents end users from granting OAuth consent to unverified third-party cloud apps.',
  },
  {
    remediationId: 'disable_user_app_registration',
    checkId: 'user_app_registration',
    cisRef: 'CIS 5.1.2.2',
    title: 'Disable non-admin Entra application registrations',
    category: 'Guest & Apps',
    riskLevel: 'high',
    description:
      'Stops standard users from registering new OAuth applications in the tenant.',
  },
  {
    remediationId: 'disable_user_tenant_creation',
    checkId: 'user_tenant_creation',
    cisRef: 'CIS 5.1.2.3',
    title: 'Block non-admin Entra tenant creation',
    category: 'Identity',
    riskLevel: 'medium',
    description:
      'Prevents employees from creating shadow Entra tenants linked to corporate accounts.',
  },
  {
    remediationId: 'disable_user_security_group_creation',
    checkId: 'user_security_groups',
    cisRef: 'CIS 5.1.2.4',
    title: 'Restrict non-admin security group creation',
    category: 'Identity',
    riskLevel: 'medium',
    description:
      'Limits creation of security groups in Entra portals and APIs to administrators.',
  },
  {
    remediationId: 'block_msol_powershell',
    checkId: 'block_msol_powershell',
    cisRef: 'CIS 5.1.2.5',
    title: 'Block legacy MSOL PowerShell enumeration for non-admins',
    category: 'Identity',
    riskLevel: 'medium',
    description:
      'Blocks standard users from reading directory data via legacy MSOnline PowerShell endpoints.',
  },
  {
    remediationId: 'restrict_guest_access',
    checkId: 'guest_access_restriction',
    cisRef: 'CIS 5.1.2.6',
    title: 'Set external guest directory access to most restrictive',
    category: 'Guest & Apps',
    riskLevel: 'high',
    description:
      'Restricts external B2B guests so they can only view properties of their own directory objects.',
  },
  {
    remediationId: 'restrict_guest_invites',
    checkId: 'guest_invite_restriction',
    cisRef: 'CIS 5.1.6.2',
    title: 'Restrict external guest invitations to admins & Guest Inviters',
    category: 'Guest & Apps',
    riskLevel: 'medium',
    description:
      'Prevents standard members from inviting arbitrary external email addresses into the directory.',
  },
  {
    remediationId: 'enable_admin_consent_workflow',
    checkId: 'admin_consent_workflow',
    cisRef: 'CIS 5.1.5.2',
    title: 'Enable Admin Consent Request Workflow',
    category: 'Guest & Apps',
    riskLevel: 'medium',
    description:
      'Allows users to submit app consent requests to designated reviewers when user consent is blocked.',
  },
  {
    remediationId: 'disable_email_verified_join',
    checkId: 'email_verified_join',
    cisRef: 'CIS 5.1.2.7',
    title: 'Block self-service email-verified tenant join',
    category: 'Identity',
    riskLevel: 'medium',
    description:
      'Blocks viral self-service sign-ups using verified email domains.',
  },
  {
    remediationId: 'enable_authenticator_context',
    checkId: 'auth_ms_authenticator_context',
    cisRef: 'CIS 5.2.3.1',
    title: 'Require app & location context in Microsoft Authenticator prompts',
    category: 'Authentication',
    riskLevel: 'high',
    description:
      'Defends against MFA fatigue attacks by displaying app name and sign-in location on push prompts.',
  },
  {
    remediationId: 'disable_sms_auth_method',
    checkId: 'auth_disable_sms',
    cisRef: 'CIS 5.2.3.2',
    title: 'Disable weak SMS authentication method',
    category: 'Authentication',
    riskLevel: 'medium',
    description:
      'Eliminates SIM-swap phishing vector once users have migrated to Authenticator/FIDO2.',
  },
  {
    remediationId: 'disable_voice_auth_method',
    checkId: 'auth_disable_voice',
    cisRef: 'CIS 5.2.3.3',
    title: 'Disable weak Voice Call authentication method',
    category: 'Authentication',
    riskLevel: 'medium',
    description:
      'Eliminates PSTN/voice call MFA fallback vulnerabilities.',
  },
  {
    remediationId: 'sp_disable_anonymous_links',
    checkId: 'sp_anonymous_links',
    cisRef: 'CIS 7.2.1',
    title: 'Disable anonymous "Anyone" links in SharePoint & OneDrive',
    category: 'SharePoint',
    riskLevel: 'high',
    description:
      'Prevents unauthenticated public links across SharePoint sites and OneDrive libraries.',
  },
  {
    remediationId: 'sp_disable_external_resharing',
    checkId: 'sp_external_resharing',
    cisRef: 'CIS 7.2.2',
    title: 'Block external guests from resharing items they do not own',
    category: 'SharePoint',
    riskLevel: 'medium',
    description:
      'Prevents external collaborators from forwarding SharePoint/OneDrive access further.',
  },
  {
    remediationId: 'sp_block_legacy_auth',
    checkId: 'sp_legacy_auth',
    cisRef: 'CIS 7.2.3',
    title: 'Block legacy authentication protocols in SharePoint Online',
    category: 'SharePoint',
    riskLevel: 'high',
    description:
      'Blocks legacy Office clients and basic auth apps from accessing SharePoint/OneDrive.',
  },
  {
    remediationId: 'sp_enable_idle_signout',
    checkId: 'sp_idle_signout',
    cisRef: 'CIS 7.2.4',
    title: 'Enable 60-minute SharePoint idle session sign-out',
    category: 'SharePoint',
    riskLevel: 'medium',
    description:
      'Automatically signs out inactive web sessions in SharePoint & OneDrive after 60 minutes.',
  },
]

export const SECURITY_STANDARD_PROFILES: SecurityStandardProfile[] = [
  {
    id: 'smb_core',
    name: 'SMB Core Baseline',
    badge: 'Recommended Default',
    description:
      'Safe day-one Entra hardening across identity, guest collaboration, app consent, and Authenticator context without breaking existing SMS users.',
    remediationIds: [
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
    ],
  },
  {
    id: 'cis_hardened',
    name: 'CIS Hardened Baseline',
    badge: 'Maximum Posture',
    description:
      'Full SMB Core controls plus weak MFA deprecation (SMS/Voice disabled) and SharePoint/OneDrive sharing & legacy auth lockdown.',
    remediationIds: [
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
      'disable_sms_auth_method',
      'disable_voice_auth_method',
      'sp_disable_anonymous_links',
      'sp_disable_external_resharing',
      'sp_block_legacy_auth',
      'sp_enable_idle_signout',
    ],
  },
  {
    id: 'copilot_guardrail',
    name: 'Copilot Oversharing Guardrail',
    badge: 'AI Readiness',
    description:
      'Locks down SharePoint anonymous links, external resharing, guest directory visibility, and third-party app consent before rolling out Microsoft 365 Copilot.',
    remediationIds: [
      'sp_disable_anonymous_links',
      'sp_disable_external_resharing',
      'sp_block_legacy_auth',
      'sp_enable_idle_signout',
      'restrict_guest_access',
      'restrict_guest_invites',
      'block_user_app_consent',
    ],
  },
]

export type StandardControlStatus = 'pass' | 'fail' | 'warn' | 'unknown'

export interface EvaluatedControlResult {
  remediationId: CisRemediationId
  checkId: string
  cisRef: string
  title: string
  status: StandardControlStatus
  currentValue: string
}

export interface StandardEvaluationSummary {
  controls: EvaluatedControlResult[]
  compliantCount: number
  driftedCount: number
  unknownCount: number
  totalCount: number
  compliancePct: number
}

export function evaluateStandardAgainstChecks(
  checks: CisCheckResult[],
  remediationIds: CisRemediationId[],
): StandardEvaluationSummary {
  const controlsByRemediation = new Map(
    STANDARD_CONTROLS.map((c) => [c.remediationId, c]),
  )
  const checksById = new Map(checks.map((c) => [c.id, c]))

  const evaluated: EvaluatedControlResult[] = []
  let compliantCount = 0
  let driftedCount = 0
  let unknownCount = 0

  for (const remId of remediationIds) {
    const def = controlsByRemediation.get(remId)
    if (!def) continue
    const match = checksById.get(def.checkId)
    let status: StandardControlStatus = 'unknown'
    let currentValue = 'Control could not be evaluated (missing Graph permission or unavailable)'

    if (match) {
      if (match.status === 'pass') {
        status = 'pass'
        compliantCount++
      } else if (match.status === 'fail' || match.status === 'warn') {
        status = match.status
        driftedCount++
      } else {
        status = 'unknown'
        unknownCount++
      }
      currentValue = match.currentValue
    } else {
      unknownCount++
    }

    evaluated.push({
      remediationId: def.remediationId,
      checkId: def.checkId,
      cisRef: def.cisRef,
      title: def.title,
      status,
      currentValue,
    })
  }

  const totalCount = evaluated.length
  const evaluatedTotal = compliantCount + driftedCount
  const compliancePct =
    evaluatedTotal > 0
      ? Math.round((compliantCount / evaluatedTotal) * 100)
      : totalCount > 0 && unknownCount === totalCount
        ? 0
        : 100

  return {
    controls: evaluated,
    compliantCount,
    driftedCount,
    unknownCount,
    totalCount,
    compliancePct,
  }
}
