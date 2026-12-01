export type CaTemplateId =
  | 'require_mfa_admins'
  | 'require_mfa_all_users'
  | 'block_legacy_auth'
  | 'require_mfa_risky_signins'
  | 'require_mfa_admin_portals'

export interface CaTemplateMeta {
  id: CaTemplateId
  displayName: string
  category: 'Identity & MFA' | 'Attack Surface' | 'Risk-Based'
  cisRef: string
  description: string
  recommendedBadge: string
}

/**
 * 14 core Microsoft Entra built-in directory role template IDs recommended by Microsoft
 * for privileged admin MFA Conditional Access policies.
 */
export const CORE_ADMIN_ROLE_TEMPLATE_IDS = [
  '62e90394-69f5-4237-9190-012177145e10', // Global Administrator
  '194ae4cb-b126-40b2-bd5b-6091b380977d', // Security Administrator
  'f28a1f50-f6e7-4571-818b-6a12f2af6b6c', // SharePoint Administrator
  '29232cdf-9323-42fd-ade2-1d097af3e4de', // Exchange Administrator
  'b1be1c3e-b65d-4f19-8427-f6fa0d97feb9', // Conditional Access Administrator
  '729827e3-9c14-49f7-bb1b-9608f156bbb8', // Helpdesk Administrator
  'b0f54661-2d74-4c50-afa3-1ec803f12efe', // Billing Administrator
  'fe930be7-5e62-47db-91af-98c3a49a38b1', // User Administrator
  'c4e39bd9-1100-46d3-8c65-fb160da0071f', // Authentication Administrator
  '9b895d92-2cd3-44c7-9d02-a6ac2d5ea5c3', // Application Administrator
  '158c047a-c907-4556-b7ef-446551a6b5f7', // Cloud Application Administrator
  '966707d0-3269-4727-9be2-8c3a10f19b9d', // Password Administrator
  '7be44c8a-adaf-4e2a-84d6-ab2649e08a13', // Privileged Authentication Administrator
  'e8611ab8-c189-46e8-94e1-60213ab1f814', // Privileged Role Administrator
]

export const CA_POLICY_TEMPLATES: CaTemplateMeta[] = [
  {
    id: 'require_mfa_admins',
    displayName: 'Pocket365: Require MFA for All Administrators',
    category: 'Identity & MFA',
    cisRef: 'CIS 5.2.2.2',
    recommendedBadge: 'Report-Only • Baseline',
    description:
      'Enforces MFA across 14 core privileged Entra ID administrator roles on all cloud apps.',
  },
  {
    id: 'require_mfa_all_users',
    displayName: 'Pocket365: Require MFA for All Users',
    category: 'Identity & MFA',
    cisRef: 'CIS 5.2.2.3',
    recommendedBadge: 'Report-Only • Baseline',
    description:
      'Requires multifactor authentication for every organizational user signing into all cloud apps.',
  },
  {
    id: 'block_legacy_auth',
    displayName: 'Pocket365: Block Legacy Authentication Protocols',
    category: 'Attack Surface',
    cisRef: 'CIS 5.2.2.4',
    recommendedBadge: 'Report-Only • High Impact',
    description:
      'Blocks Exchange ActiveSync and older basic-auth protocols that bypass modern MFA controls.',
  },
  {
    id: 'require_mfa_risky_signins',
    displayName: 'Pocket365: Require MFA for Medium & High-Risk Sign-Ins',
    category: 'Risk-Based',
    cisRef: 'CIS 5.2.2.6',
    recommendedBadge: 'Report-Only • P2 License',
    description:
      'Challenges medium and high sign-in risk events (Entra ID Protection) with MFA.',
  },
  {
    id: 'require_mfa_admin_portals',
    displayName: 'Pocket365: Require MFA for Microsoft Admin Portals',
    category: 'Identity & MFA',
    cisRef: 'CIS 5.2.2.9',
    recommendedBadge: 'Report-Only • Safe Start',
    description:
      'Enforces MFA whenever any user accesses Microsoft Entra, Azure, M365, or Exchange admin portals.',
  },
]

export function buildCaPolicyPayload(
  templateId: CaTemplateId,
  options: { excludeGroupId?: string; displayNamePrefix?: string } = {},
): Record<string, unknown> {
  const meta = CA_POLICY_TEMPLATES.find((t) => t.id === templateId)
  if (!meta) {
    throw new Error(`Unknown Conditional Access template: ${templateId}`)
  }

  const excludeGroupId = options.excludeGroupId?.trim() || undefined
  const excludeGroups = excludeGroupId ? [excludeGroupId] : []
  const displayName = options.displayNamePrefix?.trim()
    ? `${options.displayNamePrefix.trim()} ${meta.displayName}`
    : meta.displayName

  // Safety invariant: Always deploy templates in Report-Only mode so existing access is never abruptly locked out.
  const state = 'enabledForReportingButNotEnforced' as const

  switch (templateId) {
    case 'require_mfa_admins':
      return {
        displayName,
        state,
        conditions: {
          users: {
            includeRoles: CORE_ADMIN_ROLE_TEMPLATE_IDS,
            excludeGroups,
          },
          applications: {
            includeApplications: ['All'],
          },
        },
        grantControls: {
          operator: 'OR',
          builtInControls: ['mfa'],
        },
      }

    case 'require_mfa_all_users':
      return {
        displayName,
        state,
        conditions: {
          users: {
            includeUsers: ['All'],
            excludeGroups,
          },
          applications: {
            includeApplications: ['All'],
          },
        },
        grantControls: {
          operator: 'OR',
          builtInControls: ['mfa'],
        },
      }

    case 'block_legacy_auth':
      return {
        displayName,
        state,
        conditions: {
          users: {
            includeUsers: ['All'],
            excludeGroups,
          },
          applications: {
            includeApplications: ['All'],
          },
          clientAppTypes: ['exchangeActiveSync', 'other'],
        },
        grantControls: {
          operator: 'OR',
          builtInControls: ['block'],
        },
      }

    case 'require_mfa_risky_signins':
      return {
        displayName,
        state,
        conditions: {
          users: {
            includeUsers: ['All'],
            excludeGroups,
          },
          applications: {
            includeApplications: ['All'],
          },
          signInRiskLevels: ['medium', 'high'],
        },
        grantControls: {
          operator: 'OR',
          builtInControls: ['mfa'],
        },
      }

    case 'require_mfa_admin_portals':
      return {
        displayName,
        state,
        conditions: {
          users: {
            includeUsers: ['All'],
            excludeGroups,
          },
          applications: {
            includeApplications: ['MicrosoftAdminPortals'],
          },
        },
        grantControls: {
          operator: 'OR',
          builtInControls: ['mfa'],
        },
      }
  }
}
