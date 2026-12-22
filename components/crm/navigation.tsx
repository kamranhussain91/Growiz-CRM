"use client"

import { useEffect, useRef, useState } from "react"
import {
  Activity,
  Bell,
  Bot,
  BriefcaseBusiness,
  CalendarRange,
  FileChartColumn,
  FileSignature,
  MessageSquarePlus,
  ChevronDown,
  CircleDollarSign,
  Command,
  FolderOpen,
  Gauge,
  GitBranch,
  Inbox,
  LayoutDashboard,
  ListTodo,
  LogOut,
  Menu,
  Megaphone,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sun,
  UsersRound,
  X,
} from "lucide-react"
import type { CrmRecord, CrmRole, CrmUser, ThemeChoice } from "./types"
import type { NotificationItem } from "./productivity-data"
import { NotificationPanel } from "./notifications"
import { showToast } from "./feedback"
import styles from "./productivity.module.css"
import { canManageCampaigns, canSeeCampaigns, CLIENT_ROLE_LABELS, clientCan, clientRoleOf, isTeamRole, ROLE_LABELS } from "./roles"

const sections = [
  {
    title: "WORKSPACE",
    items: [
      { id: "overview", label: "Overview", icon: LayoutDashboard },
      { id: "lead", label: "Sales pipeline", icon: GitBranch },
      { id: "client", label: "Clients", icon: BriefcaseBusiness },
      { id: "task", label: "Tasks", icon: ListTodo },
      { id: "requests", label: "Requests", icon: MessageSquarePlus },
      { id: "automation", label: "Automation", icon: Bot },
    ],
  },
  {
    title: "DELIVERY",
    items: [
      { id: "campaign", label: "Campaigns", icon: Megaphone },
      { id: "leads", label: "Leads", icon: Inbox },
      { id: "lead-quality", label: "Lead Quality", icon: Gauge },
      { id: "content", label: "Content Calendar", icon: CalendarRange },
      { id: "creatives-assets", label: "Creatives & Assets", icon: FolderOpen },
      { id: "monthly-reports", label: "Reports", icon: FileChartColumn },
      { id: "documents", label: "Documents", icon: FileSignature },
      { id: "finance", label: "Finance", icon: CircleDollarSign },
    ],
  },
  {
    title: "ADMINISTRATION",
    items: [{ id: "operations", label: "Operations", icon: Activity }, { id: "member", label: "People & Access", icon: UsersRound }, { id: "settings", label: "Settings", icon: Settings }],
  },
]

export function roleLabel(role: CrmRole) {
  return ROLE_LABELS[String(role)] || "Workspace member"
}

export function displayName(user: CrmUser) {
  const savedName = user.display_name?.trim()
  if (savedName) return savedName
  const localPart = user.email.split("@")[0]
  return localPart.split(/[._+-]+/).filter(Boolean).map((part) => part[0]?.toUpperCase() + part.slice(1)).join(" ") || "Workspace member"
}

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "U"
}

export function canSeeRoute(id: string, user: Pick<CrmUser, "role" | "clientRole" | "clientStaff">) {
  return canSeeItem(id, user.role, Boolean(user.clientStaff), user)
}

function canSeeItem(id: string, role: CrmRole, staff = false, user?: Pick<CrmUser, "role" | "clientRole" | "clientStaff">) {
  if (staff) return id === "leads"
  if (id === "overview") return true
  // Client team members: each role sees only its part of the portal.
  if (role === "client" && user) {
    const can = (area: Parameters<typeof clientCan>[1]) => clientCan(user, area)
    if (id === "client") return can("work") || can("billing")
    if (id === "task") return can("work")
    if (id === "requests") return can("request") || clientRoleOf(user) === "viewer"
    if (id === "campaign" || id === "creatives-assets") return can("work")
    if (id === "leads") return can("leads")
    if (id === "content") return can("content")
    if (id === "monthly-reports") return can("reports")
    // Documents holds the client's agreements: the business owner only.
    if (id === "documents") return can("documents")
    return false
  }
  if (id === "requests" || id === "monthly-reports" || id === "documents" || id === "operations") return role === "owner" || role === "admin"
  if (id === "automation") return role === "owner" || role === "admin" || isTeamRole(role)
  if (id === "content") return role === "owner" || role === "admin" || isTeamRole(role)
  if (id === "finance" || id === "member" || id === "lead" || id === "settings") return role === "owner" || role === "admin"
  if (id === "client") return role === "owner" || role === "admin" || isTeamRole(role) || role === "client"
  if (id === "campaign") return canSeeCampaigns(role)
  // Leads are the client's own; the agency side only sees quality percentages.
  if (id === "leads") return role === "client"
  if (id === "lead-quality") return canManageCampaigns(role)
  return role === "owner" || role === "admin" || isTeamRole(role) || role === "client"
}

type SidebarProps = {
  user: CrmUser
  activeRoute: string
  collapsed: boolean
  mobileOpen: boolean
  overdueTasks: number
  overdueInvoices: number
  newLeads?: number
  onNavigate: (route: string) => void
  onPrefetch: (route: string) => void
  onSignOut: () => void
}

export function Sidebar({ user, activeRoute, collapsed, mobileOpen, overdueTasks, overdueInvoices, newLeads = 0, onNavigate, onPrefetch, onSignOut }: SidebarProps) {
  const drawer = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!mobileOpen) return
    const panel = drawer.current
    const focusable = () => Array.from(panel?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]") ?? []).filter((item) => item.getClientRects().length > 0)
    panel?.querySelector<HTMLElement>(".sidebar-mobile-close")?.focus()
    const keepFocus = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return
      const items = focusable()
      const first = items[0]
      const last = items.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    panel?.addEventListener("keydown", keepFocus)
    return () => {
      panel?.removeEventListener("keydown", keepFocus)
      requestAnimationFrame(() => document.getElementById("menu")?.focus())
    }
  }, [mobileOpen])
  const name = displayName(user)
  const clientRole = clientRoleOf(user)
  const role = clientRole ? CLIENT_ROLE_LABELS[clientRole] : roleLabel(user.role)
  const visibleSections = sections.map((section) => ({ ...section, items: section.items.filter((item) => canSeeItem(item.id, user.role, Boolean(user.clientStaff), user)) })).filter((section) => section.items.length > 0)

  return (
    <>
      <aside ref={drawer} className={`sidebar ${collapsed ? "is-collapsed" : ""} ${mobileOpen ? "is-mobile-open" : ""}`} aria-label="Workspace sidebar" role={mobileOpen ? "dialog" : undefined} aria-modal={mobileOpen || undefined}>
        <div className="sidebar-brand">
          <a href="#overview" aria-label="Growiz Media overview" onClick={(event) => { event.preventDefault(); onNavigate("overview") }}>
            <img src="/growiz-logo.png" alt="Growiz Media" width="720" height="173" />
          </a>
          {mobileOpen ? <button className="topbar-icon sidebar-mobile-close" type="button" aria-label="Close navigation" aria-controls="main-navigation" onClick={() => onNavigate("__close-menu")}><X aria-hidden="true" /></button> : null}
        </div>
        <nav id="main-navigation" className="sidebar-nav" aria-label="Main navigation">
          {visibleSections.map((section) => (
            <div className="nav-section" key={section.title}>
              <small className="nav-section-label">{section.title}</small>
              {section.items.map((item) => {
                const Icon = item.icon
                const selected = activeRoute === item.id || (item.id === "creatives-assets" && activeRoute === "creatives-assets")
                const badge = item.id === "task" ? overdueTasks : item.id === "finance" ? overdueInvoices : item.id === "leads" ? newLeads : 0
                return (
                  <button
                    key={item.id}
                    className={`nav-item ${selected ? "on" : ""}`}
                    type="button"
                    aria-current={selected ? "page" : undefined}
                    aria-label={`${item.id === "client" && user.role === "client" ? "My Business" : item.label}${badge ? `, ${badge} ${item.id === "leads" ? "new" : "overdue"}` : ""}`}
                    title={item.id === "client" && user.role === "client" ? "My Business" : item.label}
                    onPointerEnter={(event) => { if (event.pointerType === "mouse") onPrefetch(item.id) }}
                    onFocus={() => onPrefetch(item.id)}
                    onClick={() => onNavigate(item.id)}
                  >
                    <Icon aria-hidden="true" strokeWidth={1.6} />
                    <span>{item.id === "client" && user.role === "client" ? "My Business" : item.label}</span>
                    {badge > 0 ? <span className="nav-count" aria-hidden="true">{badge > 99 ? "99+" : badge}</span> : null}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-profile">
          <span className="profile-avatar" aria-hidden="true">{initials(name)}</span>
          <div className="profile-copy">
            <strong title={name}>{name}</strong>
            <small>{role}</small>
          </div>
          <button className="profile-signout" type="button" aria-label="Sign out" title="Sign out" onClick={onSignOut}><LogOut aria-hidden="true" /></button>
        </div>
      </aside>
      <button className={`sidebar-scrim ${mobileOpen ? "is-visible" : ""}`} type="button" aria-hidden="true" tabIndex={-1} onClick={() => onNavigate("__close-menu")} />
    </>
  )
}

export type AttentionNotice = { record: CrmRecord; label: string; detail: string; reportId?: string }

type TopBarProps = {
  user: CrmUser
  activeLabel: string
  records: CrmRecord[]
  notifications: NotificationItem[]
  onMarkNotificationsRead: (ids: string[]) => Promise<void>
  demoMode?: boolean
  dark: boolean
  collapsed: boolean
  mobileOpen: boolean
  themeChoice: ThemeChoice
  onChooseTheme: (choice: ThemeChoice) => void
  onToggleSidebar: () => void
  onOpenMobileMenu: () => void
  onNavigate: (route: string) => void
  onOpenRecord: (record: CrmRecord) => void
  onConfirmPayment: (record: CrmRecord, reportId: string) => Promise<void>
  onSignOut: () => void
}

function sectionForRecord(record: CrmRecord) {
  if (record.kind === "creative" || record.kind === "asset") return "creatives-assets"
  if (record.kind === "lead") return "lead"
  if (record.kind === "client") return "client"
  if (["invoice", "payment", "expense", "bank"].includes(record.kind)) return "finance"
  if (record.kind === "member") return "member"
  return record.kind
}

export function TopBar({ user, activeLabel, records, notifications, onMarkNotificationsRead, demoMode = false, dark, collapsed, mobileOpen, themeChoice, onChooseTheme, onToggleSidebar, onOpenMobileMenu, onNavigate, onOpenRecord, onConfirmPayment, onSignOut }: TopBarProps) {
  const [search, setSearch] = useState("")
  const [searchOpen, setSearchOpen] = useState(false)
  const [noticeOpen, setNoticeOpen] = useState(false)
  const [confirmingReport, setConfirmingReport] = useState("")
  const [noticeError, setNoticeError] = useState("")
  const searchRef = useRef<HTMLInputElement>(null)
  const name = displayName(user)
  const clientRole = clientRoleOf(user)
  const role = clientRole ? CLIENT_ROLE_LABELS[clientRole] : roleLabel(user.role)
  const unreadCount = notifications.filter((item) => !item.read).length
  const matches = search.trim()
    ? records.filter((record) => `${record.name} ${record.clientName || ""} ${record.kind}`.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 6)
    : []

  useEffect(() => {
    function onShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        searchRef.current?.focus()
        setSearchOpen(true)
      }
      if (event.key === "Escape") {
        setSearchOpen(false)
        setNoticeOpen(false)
        if (mobileOpen) onOpenMobileMenu()
      }
    }
    window.addEventListener("keydown", onShortcut)
    return () => window.removeEventListener("keydown", onShortcut)
  }, [mobileOpen, onOpenMobileMenu])

  function chooseRecord(record: CrmRecord) {
    onNavigate(sectionForRecord(record))
    onOpenRecord(record)
    setSearch("")
    setSearchOpen(false)
  }

  async function confirmReport(record: CrmRecord, reportId: string) {
    const key = `${record.id}:${reportId}`
    setConfirmingReport(key)
    setNoticeError("")
    try {
      await onConfirmPayment(record, reportId)
      setNoticeOpen(false)
      showToast("Payment confirmed.")
    } catch (cause) {
      setNoticeError(cause instanceof Error ? cause.message : "The payment could not be confirmed.")
    } finally {
      setConfirmingReport("")
    }
  }

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button className="topbar-icon mobile-menu" id="menu" type="button" aria-label={mobileOpen ? "Close navigation" : "Open navigation"} aria-expanded={mobileOpen} aria-controls="main-navigation" onClick={onOpenMobileMenu}><Menu aria-hidden="true" /></button>
        <button className="topbar-icon desktop-collapse" type="button" aria-label={collapsed ? "Expand navigation" : "Collapse navigation"} onClick={onToggleSidebar}>
          {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
        </button>
        <div className="breadcrumbs" aria-label="Breadcrumb"><span>Workspace</span><span className="breadcrumb-divider" aria-hidden="true">/</span><strong>{activeLabel}</strong></div>
      </div>
      <div className="topbar-right">
        {demoMode ? <span className={`${styles.demoFlag} topbar-demo-flag`} title="Demo data"><span aria-hidden="true" /><span className="topbar-demo-label">Demo data</span></span> : null}
        <button className="topbar-icon mobile-search" type="button" aria-label="Search workspace" onClick={() => window.dispatchEvent(new Event("growiz:open-command"))}><Search aria-hidden="true" /></button>
        <div className={`global-search ${searchOpen ? "is-open" : ""}`}>
          <Search className="global-search-icon" aria-hidden="true" strokeWidth={1.6} />
          <input
            ref={searchRef}
            type="search"
            aria-label="Search clients, tasks, invoices, creatives, and people"
            placeholder="Search anything"
            value={search}
            readOnly
            onFocus={() => { setSearchOpen(false); window.dispatchEvent(new Event("growiz:open-command")) }}
            onClick={() => window.dispatchEvent(new Event("growiz:open-command"))}
          />
          {!search ? <kbd><Command aria-hidden="true" /> K</kbd> : <button type="button" className="search-clear" aria-label="Clear search" onClick={() => setSearch("")}><X aria-hidden="true" /></button>}
          {searchOpen && search.trim() ? (
            <div className="global-search-results" role="listbox" aria-label="Search results">
              {matches.length ? matches.map((record) => (
                <button key={record.id} type="button" role="option" aria-selected="false" onMouseDown={(event) => event.preventDefault()} onClick={() => chooseRecord(record)}>
                  <span className="search-result-type">{record.kind.replaceAll("-", " ")}</span>
                  <strong>{record.name}</strong>
                  {record.clientName ? <small>{record.clientName}</small> : null}
                </button>
              )) : <p className="search-no-results">No matching records</p>}
            </div>
          ) : null}
        </div>
        <div className="notice-wrap">
          <button className="topbar-icon notification-button" type="button" aria-label={`Notifications: ${unreadCount} unread`} aria-expanded={noticeOpen} onClick={() => setNoticeOpen((value) => !value)}>
            <Bell aria-hidden="true" />
            {unreadCount > 0 ? <span className="notification-count" aria-hidden="true">{unreadCount > 99 ? "99+" : unreadCount}</span> : null}
          </button>
          {noticeOpen ? <NotificationPanel
            items={notifications}
            onMarkRead={onMarkNotificationsRead}
            onOpen={(item) => { onNavigate(sectionForRecord(item.record)); if (item.record.kind !== "member") onOpenRecord(item.record); setNoticeOpen(false) }}
            onPreferences={() => { setNoticeOpen(false); onNavigate("preferences") }}
            onConfirmPayment={(item) => item.reportId ? confirmReport(item.record, item.reportId) : Promise.resolve()}
            confirmingReportId={confirmingReport}
            errorNotice={noticeError}
          /> : null}
        </div>
        <span className="topbar-divider" aria-hidden="true" />
        <button className="topbar-icon theme-toggle" type="button" onClick={() => onChooseTheme(dark ? "light" : "dark")} aria-label={dark ? "Switch to light theme" : "Switch to dark theme"} title={dark ? "Switch to light theme" : "Switch to dark theme"}>
          {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
        </button>
        <details className="user-menu">
          <summary aria-label={`Account menu for ${name}`}>
            <span className="user-avatar" aria-hidden="true">{initials(name)}</span>
            <span className="user-menu-copy"><strong>{name}</strong><small>{role}</small></span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <div className="user-menu-popover">
            <div><strong>{name}</strong><small>{user.email}</small><span>{role}</span></div>
            <button className={styles.menuAction} type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); window.dispatchEvent(new Event("growiz:open-password")) }}>Change password</button>
            <button className={styles.menuAction} type="button" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); onNavigate("preferences") }}>Email notification preferences</button>
            <label className="user-theme-label">Appearance<select aria-label="Theme" value={themeChoice} onChange={(event) => onChooseTheme(event.target.value as ThemeChoice)}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
            <button type="button" onClick={onSignOut}>Sign out</button>
          </div>
        </details>
      </div>
    </header>
  )
}
