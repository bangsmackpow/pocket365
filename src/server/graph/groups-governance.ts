import type { GraphGroupGovernanceItem } from './client'

export type GroupGovernanceRisk = 'high' | 'medium' | 'low'

export interface GroupGovernanceFinding {
  id: string
  displayName: string
  mail: string | null
  kind: 'Microsoft Team' | 'Microsoft 365 Group' | 'Security' | 'Distribution'
  isMicrosoft365Group: boolean
  isTeam: boolean
  visibility: string
  isPublic: boolean
  ownerCount: number | null
  owners: Array<{ id: string; label: string }>
  isOwnerless: boolean
  copilotOversharingRisk: GroupGovernanceRisk
  recommendation: string
}

export interface GroupsGovernanceSummary {
  totalGroups: number
  m365Groups: number
  teamsCount: number
  publicGroupsCount: number
  ownerlessCount: number
  highRiskOversharingCount: number
  ownersExpanded: boolean
}

export interface GroupsGovernanceAuditResult {
  summary: GroupsGovernanceSummary
  findings: GroupGovernanceFinding[]
}

export function analyzeGroupsGovernance(
  groups: GraphGroupGovernanceItem[],
  ownersExpanded: boolean,
): GroupsGovernanceAuditResult {
  const findings: GroupGovernanceFinding[] = []

  let m365Groups = 0
  let teamsCount = 0
  let publicGroupsCount = 0
  let ownerlessCount = 0
  let highRiskOversharingCount = 0

  for (const g of groups) {
    const isMicrosoft365Group = (g.groupTypes ?? []).includes('Unified')
    const isTeam = (g.resourceProvisioningOptions ?? []).includes('Team')
    const visibility = g.visibility || (isMicrosoft365Group ? 'Private' : 'N/A')
    const isPublic = isMicrosoft365Group && g.visibility === 'Public'

    if (isMicrosoft365Group) m365Groups++
    if (isTeam) teamsCount++
    if (isPublic) publicGroupsCount++

    const rawOwners = g.owners ?? []
    const owners = rawOwners.map((o) => ({
      id: o.id,
      label: o.userPrincipalName || o.displayName || o.id,
    }))
    const ownerCount = ownersExpanded ? owners.length : null
    const isOwnerless = ownersExpanded && isMicrosoft365Group && owners.length === 0
    if (isOwnerless) ownerlessCount++

    let copilotOversharingRisk: GroupGovernanceRisk = 'low'
    if (isPublic) {
      copilotOversharingRisk = 'high'
      highRiskOversharingCount++
    } else if (isOwnerless) {
      copilotOversharingRisk = 'medium'
    }

    const kind: GroupGovernanceFinding['kind'] = isTeam
      ? 'Microsoft Team'
      : isMicrosoft365Group
        ? 'Microsoft 365 Group'
        : g.securityEnabled
          ? 'Security'
          : 'Distribution'

    const recommendations: string[] = []
    if (isPublic) {
      recommendations.push(
        'Public visibility allows any internal employee (and Microsoft 365 Copilot) to discover SharePoint files; switch to Private unless org-wide access is intentional.',
      )
    }
    if (isOwnerless) {
      recommendations.push(
        'Assign at least 2 active owners to manage access reviews and prevent orphaned workspace sprawl.',
      )
    }
    if (recommendations.length === 0) {
      recommendations.push(
        isMicrosoft365Group
          ? 'Private visibility with active ownership.'
          : 'Non-M365 directory group.',
      )
    }

    findings.push({
      id: g.id,
      displayName: g.displayName,
      mail: g.mail,
      kind,
      isMicrosoft365Group,
      isTeam,
      visibility,
      isPublic,
      ownerCount,
      owners,
      isOwnerless,
      copilotOversharingRisk,
      recommendation: recommendations.join(' '),
    })
  }

  const riskRank: Record<GroupGovernanceRisk, number> = {
    high: 0,
    medium: 1,
    low: 2,
  }
  findings.sort((a, b) => {
    const rDiff = riskRank[a.copilotOversharingRisk] - riskRank[b.copilotOversharingRisk]
    if (rDiff !== 0) return rDiff
    if (a.isOwnerless !== b.isOwnerless) return a.isOwnerless ? -1 : 1
    return a.displayName.localeCompare(b.displayName)
  })

  return {
    summary: {
      totalGroups: groups.length,
      m365Groups,
      teamsCount,
      publicGroupsCount,
      ownerlessCount,
      highRiskOversharingCount,
      ownersExpanded,
    },
    findings,
  }
}
