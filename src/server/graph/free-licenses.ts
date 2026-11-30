import type { GraphSubscribedSku, GraphUser } from './client'

export type FreeOfferCategory =
  | 'Automation & BI'
  | 'AI & Productivity'
  | 'Security & Compliance'
  | 'Collaboration & Cost Optimization'

export interface FreeLicenseCatalogItem {
  id: string
  skuPartNumbers: string[]
  name: string
  category: FreeOfferCategory
  costLabel: '$0'
  requestType: 'manual_catalog_request' | 'included_zero_cost' | 'tenant_config'
  summary: string
  whyItMatters: string
  activationSteps: string[]
  adminCenterUrl: string
  /** Whether this SKU can be directly assigned via Graph assignLicense if present in subscribedSkus */
  assignableViaGraph: boolean
}

export const FREE_M365_CATALOG: FreeLicenseCatalogItem[] = [
  {
    id: 'flow_free',
    skuPartNumbers: ['FLOW_FREE'],
    name: 'Microsoft Power Automate Free',
    category: 'Automation & BI',
    costLabel: '$0',
    requestType: 'manual_catalog_request',
    summary:
      'Enables personal cloud flows, Teams approvals, and standard M365 connectors at zero additional cost.',
    whyItMatters:
      'Unlocks workflow automation for users without purchasing standalone Power Automate Premium seats.',
    activationSteps: [
      'Open Microsoft 365 Admin Center → Billing → Purchase services.',
      'Search for "Power Automate Free" ($0.00 / user / month) and complete the $0 checkout.',
      'Once provisioned in Licenses, assign seats directly to users here in Pocket365.',
    ],
    adminCenterUrl: 'https://admin.microsoft.com/Adminportal/Home#/catalog',
    assignableViaGraph: true,
  },
  {
    id: 'power_bi_free',
    skuPartNumbers: ['POWER_BI_STANDARD', 'FABRIC_FREE'],
    name: 'Microsoft Fabric / Power BI (Free)',
    category: 'Automation & BI',
    costLabel: '$0',
    requestType: 'manual_catalog_request',
    summary:
      'Lets users build personal interactive dashboards, connect to Excel/SharePoint data, and consume shared Fabric F64+ workspaces.',
    whyItMatters:
      'Eliminates shadow spreadsheet reporting while keeping internal analysts productive at $0.',
    activationSteps: [
      'Open Microsoft 365 Admin Center → Billing → Purchase services.',
      'Search for "Microsoft Fabric (Free)" or "Power BI (free)" and request $0 licenses.',
      'Assign seats directly to analysts or department leads once active.',
    ],
    adminCenterUrl: 'https://admin.microsoft.com/Adminportal/Home#/catalog',
    assignableViaGraph: true,
  },
  {
    id: 'copilot_chat_free',
    skuPartNumbers: ['M365_COPILOT_CHAT', 'BING_CHAT_ENTERPRISE'],
    name: 'Microsoft 365 Copilot Chat (Web-Grounded AI)',
    category: 'AI & Productivity',
    costLabel: '$0',
    requestType: 'included_zero_cost',
    summary:
      'Zero-cost AI chat with Enterprise Data Protection (prompts and responses are NOT saved or used to train foundation models) for Entra-signed-in users.',
    whyItMatters:
      'Reduces shadow AI usage (personal ChatGPT/Gemini accounts) safely across your whole staff for $0 before buying paid Copilot.',
    activationSteps: [
      'Verify users have a qualifying Microsoft 365 / Office 365 Entra work account.',
      'Open M365 Admin Center → Copilot → Settings to pin Copilot Chat in Teams, Edge, and Microsoft 365 app.',
      'Use Pocket365 AI & Copilot Onboarding to deploy safe AI guidance across staff.',
    ],
    adminCenterUrl: 'https://admin.microsoft.com/Adminportal/Home#/copilot',
    assignableViaGraph: false,
  },
  {
    id: 'rms_adhoc',
    skuPartNumbers: ['RIGHTSMANAGEMENT_ADHOC'],
    name: 'Microsoft Purview / Rights Management Ad-Hoc',
    category: 'Security & Compliance',
    costLabel: '$0',
    requestType: 'manual_catalog_request',
    summary:
      'Allows users to open IRM/Purview-encrypted emails and SharePoint/Office documents externally at zero cost.',
    whyItMatters:
      'Prevents friction when partners or unlicensed users need to view protected attachments safely.',
    activationSteps: [
      'Open Microsoft 365 Admin Center → Billing → Purchase services.',
      'Request "Rights Management Adhoc" ($0) or enable Azure RMS in Microsoft Purview portal.',
      'Assign to target accounts needing encrypted file decryption support.',
    ],
    adminCenterUrl: 'https://admin.microsoft.com/Adminportal/Home#/catalog',
    assignableViaGraph: true,
  },
  {
    id: 'power_apps_free',
    skuPartNumbers: ['POWERAPPS_VIRAL', 'POWERAPPS_PER_USER_FREE'],
    name: 'Microsoft Power Apps Free / Included Plan',
    category: 'Automation & BI',
    costLabel: '$0',
    requestType: 'manual_catalog_request',
    summary:
      'Allows building and running custom internal forms and SharePoint list apps using standard M365 connectors.',
    whyItMatters:
      'Replaces paid third-party form builders for internal IT, HR, and operations intake workflows.',
    activationSteps: [
      'Open Microsoft 365 Admin Center → Billing → Purchase services.',
      'Locate Power Apps Free / Developer plan ($0) and add licenses to your tenant.',
      'Assign seats to builders or enable self-service license requests for approved makers.',
    ],
    adminCenterUrl: 'https://admin.microsoft.com/Adminportal/Home#/catalog',
    assignableViaGraph: true,
  },
  {
    id: 'teams_exploratory',
    skuPartNumbers: ['TEAMS_EXPLORATORY', 'TEAMS_FREE'],
    name: 'Microsoft Teams Exploratory / Free Offer',
    category: 'Collaboration & Cost Optimization',
    costLabel: '$0',
    requestType: 'manual_catalog_request',
    summary:
      'Zero-cost Teams collaboration evaluation for Entra ID tenants without existing Teams licenses.',
    whyItMatters:
      'Useful when piloting Teams meetings and chat for Exchange-only or Entra-only users before upgrading.',
    activationSteps: [
      'Open Microsoft 365 Admin Center → Billing → Purchase services → Search "Microsoft Teams Exploratory".',
      'Activate the $0 offer if your tenant meets Microsoft eligibility (no prior Teams paid SKU).',
    ],
    adminCenterUrl: 'https://admin.microsoft.com/Adminportal/Home#/catalog',
    assignableViaGraph: true,
  },
  {
    id: 'shared_mailbox_free',
    skuPartNumbers: [],
    name: 'Exchange Online Shared Mailboxes (Up to 50 GB)',
    category: 'Collaboration & Cost Optimization',
    costLabel: '$0',
    requestType: 'tenant_config',
    summary:
      'Shared mailboxes under 50 GB require zero Exchange/M365 user licenses — convert departed user mailboxes or role addresses (info@, support@) to save seats.',
    whyItMatters:
      'Immediately frees paid Exchange/Business/E3 licenses from inactive staff or functional mailboxes while keeping mail history.',
    activationSteps: [
      'In M365 Admin Center → Users → Active users, convert departed user or role mailboxes to Shared Mailboxes.',
      'Block sign-in on the user account and remove its paid Microsoft 365 SKU in Pocket365 → Users.',
    ],
    adminCenterUrl: 'https://admin.microsoft.com/Adminportal/Home#/SharedMailbox',
    assignableViaGraph: false,
  },
  {
    id: 'entra_security_defaults',
    skuPartNumbers: [],
    name: 'Microsoft Entra Security Defaults (Baseline MFA)',
    category: 'Security & Compliance',
    costLabel: '$0',
    requestType: 'tenant_config',
    summary:
      'Free tenant-wide baseline MFA and legacy authentication blocking included with every Microsoft Entra ID Free tenant (no P1/P2 license needed).',
    whyItMatters:
      'If your tenant does not pay for Business Premium or Entra ID P1 Conditional Access, Security Defaults provides immediate $0 MFA.',
    activationSteps: [
      'Open Pocket365 → CIS Benchmarks and click "Enable Security Defaults" (if Conditional Access is not in use).',
      'Or configure in Entra admin center → Identity → Overview → Properties → Manage security defaults.',
    ],
    adminCenterUrl:
      'https://entra.microsoft.com/#view/Microsoft_AAD_IAM/ActiveDirectoryMenuBlade/~/Properties',
    assignableViaGraph: false,
  },
]

export interface IncludedSuiteBenefit {
  suiteName: string
  matchedSkuPartNumber: string
  includedCapabilities: string[]
}

const INCLUDED_SUITE_DEFINITIONS: Array<{
  skuMatch: RegExp
  suiteName: string
  includedCapabilities: string[]
}> = [
  {
    skuMatch: /^SPB$/i,
    suiteName: 'Microsoft 365 Business Premium',
    includedCapabilities: [
      'Microsoft Entra ID P1 (Conditional Access & Dynamic Groups)',
      'Microsoft Intune Plan 1 (MDM/MAM & BitLocker Key Escrow)',
      'Microsoft Defender for Business (Endpoint EDR/AV)',
      'Microsoft Defender for Office 365 Plan 1 (Safe Links & Safe Attachments)',
      'Exchange Online Archiving & Basic Purview Sensitivity Labels',
    ],
  },
  {
    skuMatch: /^(SPE_E3|M365_E3|ENTERPRISEPACK)/i,
    suiteName: 'Microsoft 365 / Office 365 E3',
    includedCapabilities: [
      'Unlimited Exchange Online Archiving & Litigation Hold',
      'Microsoft Entra ID P1 Conditional Access (M365 E3)',
      'Microsoft Intune MDM & Windows Autopilot (M365 E3)',
      'Microsoft Purview Data Loss Prevention (DLP) & Sensitivity Labels',
    ],
  },
  {
    skuMatch: /^(SPE_E5|M365_E5|ENTERPRISEPREMIUM)/i,
    suiteName: 'Microsoft 365 / Office 365 E5',
    includedCapabilities: [
      'Microsoft Entra ID P2 (Identity Protection, Risky User Policies & PIM)',
      'Microsoft Defender XDR Suite (Endpoint, Identity, Office Plan 2, Cloud Apps)',
      'Purview Auto-Labeling, Insider Risk & eDiscovery Premium',
      'Power BI Pro & Audio Conferencing Included',
    ],
  },
]

const FREE_SKU_PATTERNS = [
  /^FLOW_FREE$/i,
  /^POWER_BI_STANDARD$/i,
  /^FABRIC_FREE$/i,
  /^RIGHTSMANAGEMENT_ADHOC$/i,
  /^POWERAPPS_VIRAL$/i,
  /^POWERAPPS_DEV$/i,
  /^TEAMS_EXPLORATORY$/i,
  /^TEAMS_FREE$/i,
  /^CCIBOTS_PRIVPREV_VIRAL$/i,
  /^WINDOWS_STORE$/i,
  /^STREAM$/i,
]

export function isFreeSkuPartNumber(skuPartNumber: string): boolean {
  return FREE_SKU_PATTERNS.some((rx) => rx.test(skuPartNumber))
}

export interface EvaluatedFreeOffer extends FreeLicenseCatalogItem {
  status: 'already_active' | 'available_to_request'
  activeSkuId: string | null
  activeSkuPartNumber: string | null
  enabledUnits: number
  consumedUnits: number
  availableUnits: number
}

export interface DisabledUserPaidLicense {
  userId: string
  displayName: string
  userPrincipalName: string
  paidSkuPartNumbers: string[]
}

export interface UnassignedPaidSeat {
  skuId: string
  skuPartNumber: string
  enabledUnits: number
  consumedUnits: number
  availableUnits: number
}

export interface FreeLicenseAnalysisResult {
  offers: EvaluatedFreeOffer[]
  includedSuiteBenefits: IncludedSuiteBenefit[]
  disabledUsersWithPaidLicenses: DisabledUserPaidLicense[]
  unassignedPaidSeats: UnassignedPaidSeat[]
  summary: {
    requestableOffersCount: number
    activeFreeSkusCount: number
    activeFreeSeatsAvailable: number
    disabledAccountsWithPaidLicenses: number
    unassignedPaidSeatsCount: number
  }
}

export function analyzeFreeLicenseOpportunities(params: {
  skus: GraphSubscribedSku[]
  users: GraphUser[]
}): FreeLicenseAnalysisResult {
  const skuById = new Map(params.skus.map((s) => [s.skuId, s]))

  const offers: EvaluatedFreeOffer[] = FREE_M365_CATALOG.map((item) => {
    const matchedSku = params.skus.find((sku) =>
      item.skuPartNumbers.some(
        (pn) => pn.toLowerCase() === sku.skuPartNumber.toLowerCase(),
      ),
    )

    if (matchedSku) {
      const enabledUnits = matchedSku.prepaidUnits?.enabled ?? 0
      const consumedUnits = matchedSku.consumedUnits ?? 0
      const availableUnits = Math.max(0, enabledUnits - consumedUnits)
      return {
        ...item,
        status: 'already_active',
        activeSkuId: matchedSku.skuId,
        activeSkuPartNumber: matchedSku.skuPartNumber,
        enabledUnits,
        consumedUnits,
        availableUnits,
      }
    }

    return {
      ...item,
      status: 'available_to_request',
      activeSkuId: null,
      activeSkuPartNumber: null,
      enabledUnits: 0,
      consumedUnits: 0,
      availableUnits: 0,
    }
  })

  // Included $0 capabilities from existing paid suites
  const includedSuiteBenefits: IncludedSuiteBenefit[] = []
  for (const def of INCLUDED_SUITE_DEFINITIONS) {
    const match = params.skus.find(
      (s) =>
        def.skuMatch.test(s.skuPartNumber) &&
        (s.prepaidUnits?.enabled ?? 0) > 0,
    )
    if (match) {
      includedSuiteBenefits.push({
        suiteName: def.suiteName,
        matchedSkuPartNumber: match.skuPartNumber,
        includedCapabilities: def.includedCapabilities,
      })
    }
  }

  // Disabled users still holding non-free paid licenses
  const disabledUsersWithPaidLicenses: DisabledUserPaidLicense[] = []
  for (const user of params.users) {
    if (user.accountEnabled !== false) continue
    const paidParts = (user.assignedLicenses ?? [])
      .map((l) => skuById.get(l.skuId)?.skuPartNumber ?? '')
      .filter((pn) => Boolean(pn) && !isFreeSkuPartNumber(pn))
    if (paidParts.length > 0) {
      disabledUsersWithPaidLicenses.push({
        userId: user.id,
        displayName: user.displayName,
        userPrincipalName: user.userPrincipalName,
        paidSkuPartNumbers: paidParts,
      })
    }
  }

  // Paid SKUs with unassigned seats
  const unassignedPaidSeats: UnassignedPaidSeat[] = params.skus
    .filter((s) => !isFreeSkuPartNumber(s.skuPartNumber))
    .map((s) => {
      const enabledUnits = s.prepaidUnits?.enabled ?? 0
      const consumedUnits = s.consumedUnits ?? 0
      const availableUnits = Math.max(0, enabledUnits - consumedUnits)
      return {
        skuId: s.skuId,
        skuPartNumber: s.skuPartNumber,
        enabledUnits,
        consumedUnits,
        availableUnits,
      }
    })
    .filter((s) => s.availableUnits > 0 && s.enabledUnits < 10_000)

  const activeFreeOffers = offers.filter((o) => o.status === 'already_active')
  const requestableOffers = offers.filter(
    (o) => o.status === 'available_to_request',
  )

  return {
    offers,
    includedSuiteBenefits,
    disabledUsersWithPaidLicenses,
    unassignedPaidSeats,
    summary: {
      requestableOffersCount: requestableOffers.length,
      activeFreeSkusCount: activeFreeOffers.length,
      activeFreeSeatsAvailable: activeFreeOffers.reduce(
        (acc, o) => acc + o.availableUnits,
        0,
      ),
      disabledAccountsWithPaidLicenses: disabledUsersWithPaidLicenses.length,
      unassignedPaidSeatsCount: unassignedPaidSeats.reduce(
        (acc, s) => acc + s.availableUnits,
        0,
      ),
    },
  }
}
