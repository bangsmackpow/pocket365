import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useRouter, useRouterState } from '@tanstack/react-router'
import {
  Activity,
  AppWindow,
  Bell,
  Building2,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  CreditCard,
  Crown,
  FileText,
  Gift,
  KeyRound,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Menu,
  Radar,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserMinus,
  UserPlus,
  Users,
  UsersRound,
  UserX,
  Wrench,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { UserRole } from '~/server/db/schema'
import { switchActiveTenantFn } from '~/server/functions/tenants'

export interface ClientSessionUser {
  oid: string
  upn: string
  displayName: string
  role: UserRole
  expiresAt: number
}

export interface TenantSwitcherOption {
  id: string
  displayName: string
  primaryDomain: string
  isPrimary: boolean
}

interface AppShellProps {
  user: ClientSessionUser
  deploymentMode?: 'self_hosted' | 'saas'
  tenantIdHint: string | null
  activeTenantId?: string | null
  accessibleTenants?: TenantSwitcherOption[]
  canManageTenants?: boolean
  children: ReactNode
}

interface NavItem {
  to: string
  label: string
  icon: typeof LayoutDashboard
  keywords?: string
}

interface NavSection {
  id: string
  label: string
  items: NavItem[]
}

const NAV_SECTIONS: NavSection[] = [
  {
    id: 'overview',
    label: 'Overview',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/tenants', label: 'Tenants (MSP)', icon: Building2, keywords: 'msp multi-tenant' },
      { to: '/reports', label: 'Executive Reports', icon: FileText, keywords: 'pdf schedule export' },
    ],
  },
  {
    id: 'identity',
    label: 'Identity & Access',
    items: [
      { to: '/users', label: 'Users', icon: Users },
      { to: '/onboarding', label: 'Onboarding', icon: UserPlus },
      { to: '/offboarding', label: 'Offboarding', icon: UserX, keywords: 'terminate leave certificate' },
      { to: '/groups', label: 'Groups & Teams', icon: UsersRound, keywords: 'oversharing owners' },
      { to: '/roles', label: 'Privileged Roles', icon: Crown },
      { to: '/cleanup', label: 'Stale & Guests', icon: UserMinus },
      { to: '/signins', label: 'Sign-in Logs', icon: KeyRound },
      { to: '/mfa', label: 'MFA Coverage', icon: ShieldAlert },
    ],
  },
  {
    id: 'security',
    label: 'Security & Compliance',
    items: [
      { to: '/standards', label: 'Standards & Drift', icon: Layers, keywords: 'baseline cipp profile' },
      { to: '/cis', label: 'CIS Benchmarks', icon: ClipboardCheck, keywords: 'nist compliance' },
      { to: '/posture', label: 'Posture & Devices', icon: Radar, keywords: 'conditional access bitlocker intune' },
      { to: '/apps', label: 'Apps & OAuth', icon: AppWindow },
      { to: '/mailboxes', label: 'Mailboxes', icon: Mail },
      { to: '/alerts', label: 'Alerts', icon: Bell, keywords: 'webhooks teams slack' },
    ],
  },
  {
    id: 'ai_optimization',
    label: 'AI & Optimization',
    items: [
      { to: '/copilot', label: 'AI & Copilot', icon: Sparkles, keywords: 'readiness oversharing' },
      { to: '/licenses', label: 'Free Licenses', icon: Gift, keywords: 'zero cost optimizer' },
    ],
  },
  {
    id: 'platform',
    label: 'Platform & System',
    items: [
      { to: '/security', label: 'Security & Sessions', icon: Lock },
      { to: '/audit', label: 'Audit & Jobs', icon: Activity },
      { to: '/billing', label: 'Plan & Licensing', icon: CreditCard },
      { to: '/admin', label: 'Admin & System', icon: Wrench },
    ],
  },
]

const NAV_STORAGE_KEY = 'pocket365.nav.sections.v1'

function isNavItemActive(to: string, pathname: string): boolean {
  return to === '/' ? pathname === '/' : pathname.startsWith(to)
}

function defaultOpenSections(): Record<string, boolean> {
  const initial: Record<string, boolean> = {}
  for (const section of NAV_SECTIONS) {
    initial[section.id] = true
  }
  return initial
}

function readStoredOpenSections(): Record<string, boolean> {
  const fallback = defaultOpenSections()
  if (typeof window === 'undefined') return fallback
  try {
    const raw = window.localStorage.getItem(NAV_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return fallback
    const merged: Record<string, boolean> = { ...fallback }
    for (const section of NAV_SECTIONS) {
      const val = (parsed as Record<string, unknown>)[section.id]
      if (typeof val === 'boolean') {
        merged[section.id] = val
      }
    }
    return merged
  } catch {
    return fallback
  }
}

function formatRoleLabel(role: UserRole): string {
  if (role === 'owner') return 'owner'
  if (role === 'admin') return 'full-admin'
  if (role === 'helpdesk') return 'helpdesk'
  if (role === 'security_auditor') return 'auditor'
  return 'read-only'
}

export function AppShell({
  user,
  deploymentMode = 'self_hosted',
  tenantIdHint,
  activeTenantId,
  accessibleTenants = [],
  canManageTenants = false,
  children,
}: AppShellProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const router = useRouter()
  const queryClient = useQueryClient()
  const isAdmin = user.role === 'admin' || user.role === 'owner'
  const isSaas = deploymentMode === 'saas'
  const showTenantsNav =
    isSaas && (accessibleTenants.length > 1 || Boolean(canManageTenants))

  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() =>
    defaultOpenSections(),
  )
  const [sectionsHydrated, setSectionsHydrated] = useState(false)
  const [navFilter, setNavFilter] = useState('')
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    setOpenSections(readStoredOpenSections())
    setSectionsHydrated(true)
  }, [])

  // Auto-expand the section containing the active route & close mobile drawer on navigation
  useEffect(() => {
    setMobileOpen(false)
    const activeSection = NAV_SECTIONS.find((sec) =>
      sec.items.some((item) => isNavItemActive(item.to, pathname)),
    )
    if (activeSection) {
      setOpenSections((prev) =>
        prev[activeSection.id]
          ? prev
          : { ...prev, [activeSection.id]: true },
      )
    }
  }, [pathname])

  useEffect(() => {
    if (!sectionsHydrated || typeof window === 'undefined') return
    try {
      window.localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify(openSections))
    } catch {
      // Ignore storage quota / private browsing errors
    }
  }, [openSections, sectionsHydrated])

  const visibleSections = useMemo(() => {
    const query = navFilter.trim().toLowerCase()
    return NAV_SECTIONS.map((section) => {
      const roleFiltered = showTenantsNav
        ? section.items
        : section.items.filter((item) => item.to !== '/tenants')
      const items = query
        ? roleFiltered.filter(
            (item) =>
              item.label.toLowerCase().includes(query) ||
              item.to.toLowerCase().includes(query) ||
              (item.keywords?.toLowerCase().includes(query) ?? false),
          )
        : roleFiltered
      return { ...section, items }
    }).filter((section) => section.items.length > 0)
  }, [navFilter, showTenantsNav])

  const toggleSection = (sectionId: string) => {
    setOpenSections((prev) => ({
      ...prev,
      [sectionId]: !(prev[sectionId] ?? true),
    }))
  }

  const switchTenantMutation = useMutation({
    mutationFn: (managedTenantId: string) =>
      switchActiveTenantFn({ data: { managedTenantId } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries()
      await router.invalidate()
    },
  })

  const sidebarContent = (
    <>
      <div className="px-5 py-4 border-b border-slate-800 space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <Link to="/" className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-indigo-600 flex items-center justify-center shadow-sm">
              <ShieldCheck className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="text-base font-semibold tracking-tight text-white">
                Pocket365
              </div>
              <div className="text-xs text-slate-400">
                {isSaas ? 'Cloud MSP Console' : 'Self-Hosted M365 Console'}
              </div>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
            className="md:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Global Multi-Tenant Switcher / Tenant Display (SaaS mode) */}
        {isSaas && accessibleTenants.length > 1 ? (
          <div className="space-y-1">
            <label className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1">
              <Building2 className="h-3 w-3" />
              Active Tenant
            </label>
            <select
              value={activeTenantId ?? accessibleTenants[0]?.id ?? ''}
              disabled={switchTenantMutation.isPending}
              onChange={(e) => switchTenantMutation.mutate(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            >
              {accessibleTenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.displayName}
                  {t.primaryDomain ? ` (${t.primaryDomain})` : ''}
                </option>
              ))}
            </select>
          </div>
        ) : isSaas && accessibleTenants.length === 1 && accessibleTenants[0] ? (
          <div className="space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold flex items-center gap-1">
              <Building2 className="h-3 w-3" />
              Tenant
            </div>
            <div
              className="px-2.5 py-1.5 rounded-lg bg-slate-900/60 border border-slate-800 text-xs text-slate-200 font-medium truncate"
              title={accessibleTenants[0].displayName}
            >
              {accessibleTenants[0].displayName}
              {accessibleTenants[0].primaryDomain
                ? ` (${accessibleTenants[0].primaryDomain})`
                : ''}
            </div>
          </div>
        ) : null}

        {/* Quick Menu Filter */}
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={navFilter}
            onChange={(e) => setNavFilter(e.target.value)}
            placeholder="Filter menu..."
            aria-label="Filter navigation menu"
            className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {visibleSections.length === 0 ? (
          <div className="px-3 py-4 text-xs text-slate-500 text-center">
            No matching pages for &ldquo;{navFilter}&rdquo;
          </div>
        ) : (
          visibleSections.map((section) => {
            const isSearching = navFilter.trim().length > 0
            const isOpen = isSearching || (openSections[section.id] ?? true)
            const hasActive = section.items.some((item) =>
              isNavItemActive(item.to, pathname),
            )
            return (
              <div key={section.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => toggleSection(section.id)}
                  aria-expanded={isOpen}
                  className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[11px] font-semibold uppercase tracking-wider transition-colors cursor-pointer ${
                    hasActive
                      ? 'text-indigo-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span>{section.label}</span>
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 opacity-75" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 opacity-75" />
                  )}
                </button>
                {isOpen && (
                  <div className="space-y-0.5">
                    {section.items.map(({ to, label, icon: Icon }) => {
                      const active = isNavItemActive(to, pathname)
                      return (
                        <Link
                          key={to}
                          to={to as '/'}
                          onClick={() => setMobileOpen(false)}
                          className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                            active
                              ? 'bg-indigo-600 text-white shadow-sm'
                              : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="truncate">{label}</span>
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })
        )}
      </nav>

      <div className="p-4 border-t border-slate-800 space-y-3 shrink-0">
        {tenantIdHint && (
          <div className="text-[11px] text-slate-400 font-mono truncate">
            Tenant: {tenantIdHint}
          </div>
        )}
        <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-white truncate">
              {user.displayName}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                isAdmin
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
              }`}
            >
              <Shield className="h-3 w-3" />
              {formatRoleLabel(user.role)}
            </span>
          </div>
          <div className="text-xs text-slate-400 truncate" title={user.upn}>
            {user.upn}
          </div>
          <form method="post" action="/api/auth/logout">
            <button
              type="submit"
              className="w-full mt-1 inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </form>
        </div>
      </div>
    </>
  )

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-slate-50 text-slate-900">
      {/* Mobile Header */}
      <header className="md:hidden sticky top-0 z-30 bg-slate-950 text-white px-4 py-3 flex items-center justify-between border-b border-slate-800 print:hidden">
        <Link to="/" className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-indigo-600 flex items-center justify-center">
            <ShieldCheck className="h-4 w-4 text-white" />
          </div>
          <span className="text-sm font-semibold tracking-tight">Pocket365</span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label="Open navigation menu"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer"
        >
          <Menu className="h-4 w-4" />
          Menu
        </button>
      </header>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden print:hidden">
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full bg-slate-950 text-slate-100 flex flex-col border-r border-slate-800 shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Desktop Sticky Sidebar */}
      <aside className="hidden md:flex md:sticky md:top-0 md:h-screen w-64 shrink-0 bg-slate-950 text-slate-100 flex-col border-r border-slate-800 print:hidden">
        {sidebarContent}
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {!isAdmin && (
          <div className="bg-sky-50 border-b border-sky-200 px-6 py-2 text-xs text-sky-900 flex items-center justify-between print:hidden">
            <span>
              <strong>Read-Only Session:</strong> You are signed in with the{' '}
              <code className="font-mono">viewer</code> role. Mutating actions
              are disabled and strictly enforced server-side.
            </span>
          </div>
        )}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  )
}
