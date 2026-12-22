"use client"

import { applyDisplayLocale, clientLocale } from "@/components/crm/display-locale"
import { OfflineBanner, useLiveRefresh } from "@/components/crm/live-refresh"
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle } from "lucide-react"
import { GrowizLoading } from "@/components/crm/loading"
import { buildAttentionNotices } from "@/components/crm/attention-notices"
import { canSeeRoute, displayName, roleLabel, Sidebar, TopBar } from "@/components/crm/navigation"
import type { CrmRecord, CrmState, ThemeChoice } from "@/components/crm/types"
import { uploadGrowizFile } from "@/components/crm/file-upload"
import { showToast, ToastViewport } from "@/components/crm/feedback"
import { buildNotifications, localDateKey } from "@/components/crm/productivity-data"
import type { NotificationItem } from "@/components/crm/productivity-data"
import { crmAction, prefetchFinanceLedger } from "@/components/crm/client-api"
import { canManageCampaigns, canSeeCampaigns, clientRoleOf, isTeamRole } from "@/components/crm/roles"
import { confirmAction } from "@/components/crm/confirm-dialog"
import { useMetaAutoSync } from "@/components/crm/meta-auto-sync"
import { TermsGate } from "@/components/crm/terms-gate"

const tabModules: Record<string, () => Promise<unknown>> = {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- lazily loaded pages each take their own props
function lazyTab<T extends React.ComponentType<any>>(route: string, load: () => Promise<{ default: T }>) {
  let chunk: ReturnType<typeof load> | undefined
  const preload = () => (chunk ??= load().catch((error) => { chunk = undefined; throw error }))
  tabModules[route] = preload
  return lazy(preload)
}

const Overview = lazyTab("overview", () => import("@/components/crm/overview").then((mod) => ({ default: mod.Overview })))
const PipelinePage = lazyTab("lead", () => import("@/components/crm/pipeline-page").then((mod) => ({ default: mod.PipelinePage })))
const ClientsPage = lazyTab("client", () => import("@/components/crm/clients-page").then((mod) => ({ default: mod.ClientsPage })))
const TasksPage = lazyTab("task", () => import("@/components/crm/tasks-page").then((mod) => ({ default: mod.TasksPage })))
const CampaignsPage = lazyTab("campaign", () => import("@/components/crm/campaigns-page").then((mod) => ({ default: mod.CampaignsPage })))
const CreativeAssetsPage = lazyTab("creatives-assets", () => import("@/components/crm/creative-assets-page").then((mod) => ({ default: mod.CreativeAssetsPage })))
const FinancePage = lazyTab("finance", () => import("@/components/crm/finance-page").then((mod) => ({ default: mod.FinancePage })))
const PeoplePage = lazyTab("member", () => import("@/components/crm/people-page").then((mod) => ({ default: mod.PeoplePage })))
const SettingsPage = lazyTab("settings", () => import("@/components/crm/settings-page").then((mod) => ({ default: mod.SettingsPage })))
const LeadsPage = lazyTab("leads", () => import("@/components/crm/leads-page").then((mod) => ({ default: mod.LeadsPage })))
const LeadQualityPage = lazyTab("lead-quality", () => import("@/components/crm/lead-quality-page").then((mod) => ({ default: mod.LeadQualityPage })))
const AgencyPipelinePage = lazyTab("lead", () => import("@/components/crm/agency-pipeline-page").then((mod) => ({ default: mod.AgencyPipelinePage })))
const OperationsPage = lazyTab("operations", () => import("@/components/crm/operations-page").then((mod) => ({ default: mod.OperationsPage })))
const AutomationPage = lazyTab("automation", () => import("@/components/crm/automation-page").then((mod) => ({ default: mod.AutomationPage })))
const RequestsPage = lazyTab("requests", () => import("@/components/crm/requests-page").then((mod) => ({ default: mod.RequestsPage })))
const ContentCalendarPage = lazyTab("content", () => import("@/components/crm/content-calendar-page").then((mod) => ({ default: mod.ContentCalendarPage })))
const ReportsPage = lazyTab("monthly-reports", () => import("@/components/crm/reports-page").then((mod) => ({ default: mod.ReportsPage })))
const DocumentsPage = lazyTab("documents", () => import("@/components/crm/documents-page").then((mod) => ({ default: mod.DocumentsPage })))
const NotificationPreferencesPage = lazyTab("preferences", () => import("@/components/crm/notifications").then((mod) => ({ default: mod.NotificationPreferencesPage })))
const ClientInvoicePortal = lazy(() => import("@/components/crm/clients-page").then((mod) => ({ default: mod.ClientInvoicePortal })))
const EntityDrawer = lazy(() => import("@/components/crm/design-system").then((mod) => ({ default: mod.EntityDrawer })))
const CommandPalette = lazy(() => import("@/components/crm/command-palette").then((mod) => ({ default: mod.CommandPalette })))
const TaskCreateDialog = lazy(() => import("@/components/crm/task-create-dialog").then((mod) => ({ default: mod.TaskCreateDialog })))
const ChangePasswordDialog = lazy(() => import("@/components/crm/security-dialog").then((mod) => ({ default: mod.ChangePasswordDialog })))

function prefetchTab(route: string) {
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return
  void tabModules[route]?.().catch(() => {})
  if (route === "finance") prefetchFinanceLedger()
}

declare global {
  interface Window {
    GROWIZ_DEMO_MODE?: boolean
    GROWIZ_SET_THEME?: (choice: ThemeChoice) => void
    GROWIZ_NAVIGATE?: (route: string) => void
    GROWIZ_CREATE_RECORD?: (kind: string, clientId?: string) => void
    GROWIZ_EDIT_RECORD?: (id: string) => void
    GROWIZ_REFRESH?: () => Promise<void>
    GROWIZ_CONFIRM_PAYMENT_REPORT?: (invoiceId: string, reportId: string) => Promise<void>
    GROWIZ_CLIENT_FILTER?: string
    GROWIZ_TASK_TO_OPEN?: string
      GROWIZ_UPLOAD_FILE?: typeof uploadGrowizFile
    GROWIZ_FINANCE_NEW_INVOICE?: (clientId?: string) => void
    GROWIZ_FINANCE_CREATE_PAYMENT?: (invoiceId: string) => void
  }
}

const routeLabels: Record<string, string> = {
  automation: "Automation",
  overview: "Overview",
  lead: "Sales pipeline",
  operations: "Operations",
  client: "Clients",
  task: "Tasks",
  requests: "Requests",
  content: "Content Calendar",
  "monthly-reports": "Reports",
  documents: "Documents",
  campaign: "Campaigns",
  "creatives-assets": "Creatives & Assets",
  finance: "Finance",
  member: "People & Access",
  preferences: "Email notification preferences",
  settings: "Settings",
  leads: "Leads",
  "lead-quality": "Lead Quality",
}

function dateKey() {
  return localDateKey()
}

function isOverdueTask(record: CrmRecord) {
  const status = String(record.data.status || "").toLowerCase()
  const due = String(record.data.dueDate || record.data.date || "")
  return record.kind === "task" && !["complete", "completed", "done"].includes(status) && Boolean(due && due < dateKey())
}

function isOverdueInvoice(record: CrmRecord) {
  const status = String(record.data.status || "").toLowerCase()
  const due = String(record.data.due || "")
  return record.kind === "invoice" && !["paid", "void", "draft"].includes(status) && Boolean(due && due < dateKey())
}

export function CrmShell({ demoMode }: { demoMode: boolean }) {
  const [crm, setCrm] = useState<CrmState | null>(null)
  // Meta Ads auto-sync timer while an admin/marketer has the CRM open.
  useMetaAutoSync(crm)
  const [route, setRoute] = useState("overview")
  const [error, setError] = useState("")
  const [locked, setLocked] = useState(false)
  const offline = useLiveRefresh(crm, locked)
  const [taskDialogClient, setTaskDialogClient] = useState<string | null>(null)
  const [dark, setDark] = useState(false)
  const [themeChoice, setThemeChoice] = useState<ThemeChoice>("system")
  const themeWrites = useRef<Promise<unknown>>(Promise.resolve())
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [selectedRecord, setSelectedRecord] = useState<CrmRecord | null>(null)
  const [requestedInvoiceId, setRequestedInvoiceId] = useState("")
  const [openedClientId, setOpenedClientId] = useState("")
  const [openedClientTab, setOpenedClientTab] = useState<"Overview" | "Meetings">("Overview")
  const [peopleSearch, setPeopleSearch] = useState("")
  const [clientFilterId, setClientFilterId] = useState("")

  const navigate = useCallback((nextRoute: string) => {
    if (nextRoute === "__close-menu") {
      setMobileOpen(false)
      document.body.classList.remove("open")
      return
    }
    setSelectedRecord(null)
    setMobileOpen(false)
    document.body.classList.remove("open")
    if (window.GROWIZ_NAVIGATE) window.GROWIZ_NAVIGATE(nextRoute)
    else window.location.hash = nextRoute
  }, [])

  const closeDrawer = useCallback(() => setSelectedRecord(null), [])
  const notices = useMemo(() => {
    if (!crm) return []
    const financeNotices = crm.user.role === "owner" || crm.user.role === "admin"
      ? crm.records.flatMap((record) => record.kind === "invoice" && Array.isArray(record.data.paymentReports)
        ? (record.data.paymentReports as Array<{ id?: string; status?: string; amount?: number; reference?: string }>).filter((report) => report.status === "pending" && report.id).map((report) => ({ record, reportId: report.id, label: "Payment reported", detail: `${record.clientName || "Client"} · ${String(record.data.currency || "PKR")} ${Number(report.amount || 0).toLocaleString()} · ${report.reference || "Transfer pending"}` }))
        : [])
      : []
    return [...financeNotices, ...buildAttentionNotices(crm)].slice(0, 12)
  }, [crm])
  const notifications = useMemo<NotificationItem[]>(() => {
    if (!crm) return []
    const generated = buildNotifications(crm)
    const readIds = new Set(crm.notificationReadIds || [])
    const extras = notices.filter((notice) => {
      if (notice.reportId) return !generated.some((item) => item.reportId === notice.reportId)
      if (notice.label === "Overdue task") return !generated.some((item) => item.record.id === notice.record.id && item.label === "Task overdue")
      if (notice.label === "Creative review") return !generated.some((item) => item.record.id === notice.record.id && item.label === "Creative ready for review")
      if (notice.label === "Client requested changes") return !generated.some((item) => item.record.id === notice.record.id && item.label === "Change requested")
      if (notice.label === "Upcoming task deadline") return !generated.some((item) => item.record.id === notice.record.id && item.label === "Due tomorrow")
      return true
    }).map((notice) => {
      const id = notice.reportId ? `payment-reported:${notice.record.id}:${notice.reportId}` : `attention:${notice.record.id}:${notice.label}`
      return { id, record: notice.record, label: notice.label, detail: notice.detail, createdAt: Date.now(), read: readIds.has(id), reportId: notice.reportId }
    })
    // Portal notices (reports, posts to approve, documents to sign) open their page.
    const portalItems: NotificationItem[] = (crm.portalNotices || []).map((notice) => ({ id: notice.id, record: { id: `__route__:${notice.route}`, kind: notice.route, name: notice.label, data: {}, version: 0 } as unknown as CrmRecord, label: notice.label, detail: notice.detail, createdAt: notice.createdAt, read: readIds.has(notice.id) }))
    const leadNotice: NotificationItem[] = crm.leadInbox?.unseen ? [{ id: `leads:${crm.leadInbox.latestAt}`, record: { id: "__leads__", kind: "leads", name: "Leads", data: {}, version: 0 } as unknown as CrmRecord, label: "New leads", detail: `${crm.leadInbox.unseen} new lead${crm.leadInbox.unseen === 1 ? "" : "s"} waiting in Leads`, createdAt: crm.leadInbox.latestAt, read: readIds.has(`leads:${crm.leadInbox.latestAt}`) }] : []
    return [...leadNotice, ...portalItems, ...generated, ...extras].sort((left, right) => right.createdAt - left.createdAt).slice(0, 100)
  }, [crm, notices])
  const overdueTasks = useMemo(() => crm?.records.filter(isOverdueTask).length || 0, [crm])
  const overdueInvoices = useMemo(() => crm?.records.filter(isOverdueInvoice).length || 0, [crm])
  const canEditSelected = Boolean(selectedRecord && crm && (
    crm.user.role === "owner" || crm.user.role === "admin" ||
    (isTeamRole(crm.user.role) && ["task", "campaign", "creative", "asset"].includes(selectedRecord.kind)) ||
    (crm.user.role === "client" && selectedRecord.kind === "task" && clientRoleOf(crm.user) !== "viewer")
  ))

  // Client portal: dates and times follow the client's own time zone and date order.
  const portalClient = crm?.user?.role === "client" ? crm.records.find((record) => record.kind === "client" && record.id === crm.user.client) : null
  const portalLocaleKey = portalClient ? `${portalClient.data.timezone || ""}|${portalClient.data.dateFormat || ""}|${portalClient.data.country || ""}` : ""
  useEffect(() => {
    applyDisplayLocale(portalClient ? clientLocale(portalClient) : { timeZone: "", locale: "" })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portalLocaleKey])

  // Client sales staff only work their assigned leads.
  const isClientStaff = Boolean(crm?.user?.clientStaff)
  useEffect(() => {
    if (isClientStaff && route !== "leads" && route !== "preferences") navigate("leads")
  }, [isClientStaff, route, navigate])
  // Other client team roles go back to the overview from any page their role does not cover.
  const portalUser = crm?.user
  useEffect(() => {
    if (!portalUser || portalUser.role !== "client" || portalUser.clientStaff) return
    if (!["overview", "preferences"].includes(route) && !canSeeRoute(route, portalUser)) navigate("overview")
  }, [portalUser, route, navigate])

  useEffect(() => {
    document.body.classList.remove("sidebar-collapsed", "open", "locked")
    window.GROWIZ_DEMO_MODE = demoMode

    const onState = (event: Event) => {
      setCrm((event as CustomEvent<CrmState>).detail)
      setError("")
      setLocked(false)
    }
    const onRoute = (event: Event) => {
      const nextRoute = (event as CustomEvent<string>).detail
      setRoute(nextRoute)
      setSelectedRecord(null)
      if (nextRoute !== "client") { setOpenedClientId(""); setOpenedClientTab("Overview") }
      if (nextRoute === "creatives-assets") setClientFilterId(window.GROWIZ_CLIENT_FILTER || "")
    }
    const onLocked = () => setLocked(true)
    const onUnlocked = () => setLocked(false)
    const onError = (event: Event) => setError((event as CustomEvent<string>).detail)
    const onMenu = (event: Event) => {
      const open = (event as CustomEvent<boolean>).detail
      setMobileOpen(open)
      document.body.classList.toggle("open", open)
    }
    window.addEventListener("growiz:state", onState)
    window.addEventListener("growiz:route", onRoute)
    window.GROWIZ_CONFIRM = confirmAction
    window.addEventListener("growiz:locked", onLocked)
    window.addEventListener("growiz:unlocked", onUnlocked)
    window.addEventListener("growiz:error", onError)
    window.addEventListener("growiz:menu", onMenu)
    window.GROWIZ_UPLOAD_FILE = uploadGrowizFile

    const script = document.createElement("script")
    script.type = "module"
    script.src = "/ui.mjs?v=crm-workspace-v17"
    script.onerror = () => setError("The CRM interface could not be loaded. Refresh the page to try again.")
    document.body.appendChild(script)

    return () => {
      script.remove()
      window.removeEventListener("growiz:state", onState)
      window.removeEventListener("growiz:route", onRoute)
      window.removeEventListener("growiz:locked", onLocked)
      window.removeEventListener("growiz:unlocked", onUnlocked)
      window.removeEventListener("growiz:error", onError)
      window.removeEventListener("growiz:menu", onMenu)
      window.GROWIZ_UPLOAD_FILE = undefined
      document.body.classList.remove("sidebar-collapsed", "open", "locked")
    }
  }, [demoMode])

  useEffect(() => {
    const syncTheme = () => {
      const root = document.documentElement
      setDark(root.dataset.theme === "dark")
      const saved = root.dataset.themePreference
      setThemeChoice(saved === "light" || saved === "dark" ? saved : "system")
    }
    syncTheme()
    window.addEventListener("growiz:theme", syncTheme)
    return () => window.removeEventListener("growiz:theme", syncTheme)
  }, [])

  function chooseTheme(choice: ThemeChoice) {
    window.GROWIZ_SET_THEME?.(choice)
    themeWrites.current = themeWrites.current.then(() => crmAction({ action: "setTheme", theme: choice })).catch(() => {
      showToast("Theme changed here, but couldn’t sync to your profile. Try again.")
    })
  }

  function toggleSidebar() {
    const nextCollapsed = !collapsed
    setCollapsed(nextCollapsed)
    document.body.classList.toggle("sidebar-collapsed", nextCollapsed)
  }

  function toggleMobileMenu() {
    const nextOpen = !mobileOpen
    setMobileOpen(nextOpen)
    document.body.classList.toggle("open", nextOpen)
  }

  async function signOut() {
    await themeWrites.current
    window.location.assign("/api?route=logout")
  }

  function createRecord(kind: string, clientId?: string) {
    // Tasks use the React form so admins and clients can attach files while creating them.
    if (kind === "task") {
      if (crm && (["owner", "admin"].includes(crm.user.role) || crm.user.role === "client" || isTeamRole(crm.user.role))) setTaskDialogClient(clientId || "")
      return
    }
    window.GROWIZ_CREATE_RECORD?.(kind, clientId)
  }

  function openClientHub(clientId: string) {
    setOpenedClientId(clientId)
    setOpenedClientTab("Overview")
    navigate("client")
  }

  function openClientMeetings(clientId: string) {
    setOpenedClientId(clientId)
    setOpenedClientTab("Meetings")
    navigate("client")
  }

  function openPerson(email: string) {
    setPeopleSearch(email)
    navigate("member")
  }

  function openRecord(record: CrmRecord) {
    if (record.id === "__leads__") { navigate("leads"); return }
    if (record.id.startsWith("__route__:")) { navigate(record.id.slice("__route__:".length)); return }
    setSelectedRecord(record)
    if (record.kind === "invoice" && crm?.user.role === "client") {
      void crmAction({ action: "invoiceEvent", id: record.id, version: record.version, event: "viewed" }).then(() => window.GROWIZ_REFRESH?.()).catch(() => {})
    }
  }

  function editRecord(record: CrmRecord) {
    setSelectedRecord(null)
    if (record.kind === "invoice") {
      setRequestedInvoiceId(record.id)
      navigate("finance")
      return
    }
    window.GROWIZ_EDIT_RECORD?.(record.id)
  }

  const confirmPaymentNotice = useCallback(async (record: CrmRecord, reportId: string) => {
    if (!window.GROWIZ_CONFIRM_PAYMENT_REPORT) throw new Error("Payment confirmation is unavailable. Refresh the workspace and try again.")
    await window.GROWIZ_CONFIRM_PAYMENT_REPORT(record.id, reportId)
  }, [])

  const markNotificationsRead = useCallback(async (ids: string[]) => {
    await crmAction({ action: "notificationsRead", ids })
    await window.GROWIZ_REFRESH?.()
  }, [])

  const activeLabel = route === "client" && crm?.user.role === "client" ? "My Business" : routeLabels[route] || "Workspace"
  const user = crm?.user
  const linkedBillingClient = selectedRecord?.kind === "invoice" ? crm?.records.find((item) => item.kind === "client" && item.id === selectedRecord.client) : undefined
  const showOverview = Boolean(crm && route === "overview" && !locked)
  const showCampaigns = Boolean(crm && route === "campaign" && canSeeCampaigns(crm.user.role) && !locked)
  const showAssets = Boolean(crm && route === "creatives-assets" && !locked)
  const showPipeline = Boolean(crm && route === "lead" && !locked)
  const showClients = Boolean(crm && route === "client" && !locked)
  const showTasks = Boolean(crm && route === "task" && !locked)
  const showPeople = Boolean(crm && route === "member" && ["owner", "admin"].includes(crm.user.role) && !locked)
  const showSettings = Boolean(crm && route === "settings" && ["owner", "admin"].includes(crm.user.role) && !locked)
  const showPreferences = Boolean(crm && route === "preferences" && !locked)
  const showFinance = Boolean(crm && route === "finance" && ["owner", "admin"].includes(crm.user.role) && !locked)
  const showLeads = Boolean(crm && route === "leads" && crm.user.role === "client" && !locked)
  const showLeadQuality = Boolean(crm && route === "lead-quality" && canManageCampaigns(crm.user.role) && !locked)
  const showOperations = Boolean(crm && route === "operations" && ["owner", "admin"].includes(crm.user.role) && !locked)
  const showAutomation = Boolean(crm && route === "automation" && canSeeRoute("automation", crm.user) && !locked)
  const showRequests = Boolean(crm && route === "requests" && canSeeRoute("requests", crm.user) && !locked)
  const showContent = Boolean(crm && route === "content" && canSeeRoute("content", crm.user) && !locked)
  const showReports = Boolean(crm && route === "monthly-reports" && canSeeRoute("monthly-reports", crm.user) && !locked)
  const showDocuments = Boolean(crm && route === "documents" && canSeeRoute("documents", crm.user) && !locked)

  return (
    <div className={`crm-shell${!user && !locked ? " is-booting" : ""}`}>
      <a className="skip-link" href="#main-content">Skip to workspace</a>
      {user ? <Sidebar user={user} activeRoute={route} collapsed={collapsed} mobileOpen={mobileOpen} overdueTasks={overdueTasks} overdueInvoices={overdueInvoices} newLeads={crm?.leadInbox?.unseen || 0} onNavigate={navigate} onPrefetch={prefetchTab} onSignOut={signOut} /> : !locked ? <aside className="sidebar workspace-rail-placeholder" aria-hidden="true"><div className="sidebar-brand"><img src="/growiz-logo.png" alt="" width="720" height="173" /></div><div className="sidebar-nav workspace-nav-placeholder"><small className="nav-section-label">WORKSPACE</small><span /><span /><span /><span /><small className="nav-section-label">DELIVERY</small><span /><span /><span /></div></aside> : null}
      <div className="workspace" inert={mobileOpen || undefined}>
        {user ? <TopBar
          user={user}
          activeLabel={activeLabel}
          records={crm?.records || []}
          notifications={notifications}
          onMarkNotificationsRead={markNotificationsRead}
          demoMode={demoMode}
          dark={dark}
          collapsed={collapsed}
          mobileOpen={mobileOpen}
          themeChoice={themeChoice}
          onChooseTheme={chooseTheme}
          onToggleSidebar={toggleSidebar}
          onOpenMobileMenu={toggleMobileMenu}
          onNavigate={navigate}
          onOpenRecord={openRecord}
          onConfirmPayment={confirmPaymentNotice}
          onSignOut={signOut}
        /> : !locked ? <header className="topbar workspace-header-placeholder" aria-hidden="true"><span>Growiz Media</span></header> : null}
        <OfflineBanner offline={offline} />
        <main className="main-content" id="main-content" aria-busy={!crm && !error && !locked}>
          {error && !crm && !locked ? <section className="load-error" role="alert"><AlertTriangle aria-hidden="true" /><h1>Workspace unavailable</h1><p>{error}</p><div className="page-header-actions"><button className="button-secondary" type="button" onClick={() => { setError(""); void window.GROWIZ_REFRESH?.() }}>Retry</button><a href="/login">Return to sign in</a></div></section> : null}
          {!crm && !error && !locked ? <GrowizLoading kind="workspace" /> : null}
          <div id="app" className="app-view" aria-live="polite" aria-busy={!crm && !locked} hidden={!locked && (!crm || showOverview || showCampaigns || showAssets || showPipeline || showClients || showTasks || showPeople || showPreferences || showFinance || showSettings || showLeads || showLeadQuality || showOperations || showAutomation || showRequests || showContent || showReports || showDocuments)} />
          <Suspense fallback={<GrowizLoading />}>
          {showOverview && crm ? <Overview state={crm} onNavigate={navigate} onOpenRecord={openRecord} onOpenClientMeetings={openClientMeetings} onRequestTask={crm.user.role === "client" ? () => createRecord("task", crm.user.client || "") : undefined} /> : null}
          {showCampaigns && crm ? <CampaignsPage state={crm} onCreate={(kind) => createRecord(kind)} onEdit={editRecord} /> : null}
          {showAssets && crm ? <CreativeAssetsPage state={crm} onEdit={editRecord} clientFilterId={clientFilterId} /> : null}
          {showPipeline && crm ? ["owner", "admin"].includes(crm.user.role) ? <AgencyPipelinePage state={crm} onCreate={() => createRecord("lead")} onEdit={editRecord} onOpenClient={openClientHub} onNavigate={navigate} /> : <PipelinePage state={crm} onCreate={() => createRecord("lead")} onEdit={editRecord} onOpenClient={openClientHub} /> : null}
          {showOperations && crm ? <OperationsPage state={crm} onOpenClient={openClientHub} /> : null}
          {showClients && crm ? <ClientsPage state={crm} onCreate={createRecord} onEdit={editRecord} initialClientId={openedClientId} initialTab={openedClientTab} /> : null}
          {showTasks && crm ? <TasksPage state={crm} onCreate={() => createRecord("task")} onEdit={editRecord} /> : null}
          {showPeople && crm ? <PeoplePage state={crm} initialSearch={peopleSearch} /> : null}
          {showSettings ? <SettingsPage isOwner={crm?.user.role === "owner"} state={crm} /> : null}
          {showFinance && crm ? <FinancePage state={crm} requestedInvoiceId={requestedInvoiceId} onRequestHandled={() => setRequestedInvoiceId("")} onCreate={(kind) => createRecord(kind)} onEdit={editRecord} /> : null}
          {showPreferences && crm ? <NotificationPreferencesPage state={crm} /> : null}
          {showLeads && crm ? <LeadsPage state={crm} /> : null}
          {showLeadQuality && crm ? <LeadQualityPage state={crm} /> : null}
          {showAutomation && crm ? <AutomationPage state={crm} onNavigate={navigate} /> : null}
          {showRequests && crm ? <RequestsPage state={crm} onOpenRecord={openRecord} onNewRequest={crm.user.role === "client" ? () => createRecord("task", crm.user.client || "") : undefined} /> : null}
          {showContent && crm ? <ContentCalendarPage state={crm} /> : null}
          {showReports && crm ? <ReportsPage state={crm} /> : null}
          {showDocuments && crm ? <DocumentsPage state={crm} onNavigate={navigate} /> : null}
          </Suspense>
          {locked ? <p className="sr-only">Enter your workspace password to continue.</p> : null}
        </main>
      </div>
      <Suspense fallback={<div className="growiz-dialog-loading"><GrowizLoading kind="dialog" /></div>}>
      {selectedRecord && linkedBillingClient && crm ? <ClientInvoicePortal key={selectedRecord.id} client={linkedBillingClient} invoices={crm.records.filter((record) => record.kind === "invoice" && record.client === linkedBillingClient.id)} payments={crm.records.filter((record) => record.kind === "payment" && record.client === linkedBillingClient.id)} state={crm} initialInvoiceId={selectedRecord.id} onClose={closeDrawer} onEdit={canEditSelected ? editRecord : undefined} /> : user && selectedRecord ? <EntityDrawer record={selectedRecord} role={user.role} canEdit={canEditSelected} onClose={closeDrawer} onEdit={editRecord} /> : null}
      {crm && taskDialogClient !== null ? <TaskCreateDialog state={crm} initialClientId={taskDialogClient} onClose={() => setTaskDialogClient(null)} /> : null}
      </Suspense>
      <dialog id="dialog" className="crm-dialog" aria-labelledby="dialog-title"><form id="form" className="crm-form" /></dialog>
      {user ? <><span className="sr-only">Signed in as {displayName(user)}, {roleLabel(user.role)}.</span><Suspense fallback={null}><ChangePasswordDialog /><CommandPalette state={crm} onNavigate={navigate} onOpenRecord={openRecord} onOpenPerson={openPerson} /></Suspense></> : null}
      {crm?.user?.role === "client" && crm.user.termsAccepted === false ? <TermsGate /> : null}
      <ToastViewport />
    </div>
  )
}
