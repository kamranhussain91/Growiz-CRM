"use client"

import { lazy, Suspense, useEffect, useMemo, useState } from "react"
import type { FormEvent, ReactNode } from "react"
import { ArrowLeft, ArrowUpRight, BriefcaseBusiness, Download, ExternalLink, FileText, Globe2, Image, List, MessageSquare, Plus, Search, TrendingUp, Upload, Users } from "lucide-react"
import { ClientProfitability } from "./client-profitability"
import { deleteCrmRecord } from "./delete-record"
import { ClientMetaCard } from "./meta-ads"
import { ClientReport } from "./client-report"
import { DeliverablesPanel } from "./deliverables"
import { ClientLocalTime } from "./client-local-time"
import { CLIENT_CURRENCIES, DATE_FORMATS, countryByCode, timezoneLabel } from "@/public/locale-data.mjs"
import { createPortal } from "react-dom"
import { CrmRecord, CrmState, recordText } from "./types"
import { DataTable, DataTableColumn, EmptyState, PageHeader, StatCard, StatusBadge } from "./design-system"
import { crmAction, openTask, refreshCrm } from "./client-api"
import { uploadGrowizFile } from "./file-upload"
import { MeetingsPanel } from "./meetings"
import { daysFromToday, localDateKey } from "./productivity-data"
import { showToast } from "./feedback"
import { FinanceDialog } from "./finance-dialog"
import { GrowizLoading } from "./loading"
import { downloadInvoicePdf, invoiceForDisplay, styledInvoiceStatus } from "./invoice-data"
import { amountPaid, dateGap, invoiceNumber, invoiceStatus } from "./finance-utils"
import { canSeeBilling, canSeeCampaigns, clientRoleOf, isCreativeRole, isTeamRole, roleLabel } from "./roles"

const InvoicePaper = lazy(() => import("./invoice-paper").then((module) => ({ default: module.InvoicePaper })))

type ClientsPageProps = {
  state: CrmState
  onCreate: (kind: string, clientId: string) => void
  onEdit: (record: CrmRecord) => void
  initialClientId?: string
  initialTab?: ClientTab
}
type ClientTab = "Overview" | "Tasks" | "Campaigns" | "Creatives & Assets" | "Invoices & Payments" | "Profitability" | "Messages" | "Meetings" | "Files" | "Profile"
type Attachment = { id: string; name: string; type: string; size: number; visibility?: string }

const clientStatuses = ["Onboarding", "Active", "Paused", "Closed"]
const tabIcons: Record<ClientTab, typeof BriefcaseBusiness> = {
  Overview: BriefcaseBusiness,
  Tasks: List,
  Campaigns: ArrowUpRight,
  "Creatives & Assets": Image,
  "Invoices & Payments": FileText,
  Profitability: TrendingUp,
  Messages: MessageSquare,
  Meetings: Users,
  Files: FileText,
  Profile: Globe2,
}

function money(value: number) {
  return `PKR ${Math.round(value).toLocaleString()}`
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "C"
}

function taskDue(record: CrmRecord) {
  return recordText(record, "dueDate") || recordText(record, "date")
}

function isComplete(record: CrmRecord) {
  return ["complete", "completed", "done"].includes(recordText(record, "status").toLowerCase())
}

function isOverdue(record: CrmRecord) {
  const offset = daysFromToday(taskDue(record))
  return record.kind === "task" && !isComplete(record) && offset !== null && offset < 0
}

function attachmentUrl(taskId: string, attachmentId: string) {
  return `/api/growiz/files?task=${encodeURIComponent(taskId)}&file=${encodeURIComponent(attachmentId)}`
}

export function ClientsPage({ state, onCreate, onEdit, initialClientId = "", initialTab = "Overview" }: ClientsPageProps) {
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [view, setView] = useState<"cards" | "table">("cards")
  const [selectedClientId, setSelectedClientId] = useState(initialClientId || (state.user.role === "client" ? state.user.client || "" : ""))
  const [tab, setTab] = useState<ClientTab>(initialTab)
  const isClient = state.user.role === "client"
  const canManageClients = state.user.role === "owner" || state.user.role === "admin"
  const showBilling = canSeeBilling(state.user.role)
  const clients = useMemo(() => state.records.filter((record) => record.kind === "client"), [state.records])

  useEffect(() => {
    if (isClient && state.user.client) setSelectedClientId(state.user.client)
  }, [isClient, state.user.client])

  const visible = useMemo(() => clients.filter((client) => {
    const text = `${client.name} ${recordText(client, "contact")} ${recordText(client, "email")} ${recordText(client, "website")}`.toLowerCase()
    return (!status || recordText(client, "status") === status) && text.includes(query.trim().toLowerCase())
  }), [clients, query, status])
  const selectedClient = clients.find((client) => client.id === selectedClientId) || (isClient ? clients.find((client) => client.id === state.user.client) : null) || null

  function openHub(client: CrmRecord) {
    setSelectedClientId(client.id)
    setTab("Overview")
  }

  const allColumns: DataTableColumn<CrmRecord>[] = [
    { key: "client", label: "Client", value: (client) => client.name, render: (client) => <span className="table-record-name"><strong>{client.name}</strong><small>{recordText(client, "contact") || recordText(client, "email") || "No primary contact"}</small></span> },
    { key: "status", label: "Status", value: (client) => recordText(client, "status"), render: (client) => <StatusBadge status={recordText(client, "status")} /> },
    { key: "tasks", label: "Open tasks", value: (client) => state.records.filter((record) => record.kind === "task" && record.client === client.id && !isComplete(record)).length, render: (client) => state.records.filter((record) => record.kind === "task" && record.client === client.id && !isComplete(record)).length },
    { key: "billing", label: "Outstanding", value: (client) => state.records.filter((record) => record.kind === "invoice" && record.client === client.id).reduce((sum, invoice) => sum + Math.max(0, Number(invoice.data.amount || 0) - state.records.filter((payment) => payment.kind === "payment" && recordText(payment, "invoice") === invoice.id).reduce((paid, payment) => paid + Number(payment.data.amount || 0), 0)), 0), render: (client) => <span className="tabular-nums">{money(state.records.filter((record) => record.kind === "invoice" && record.client === client.id).reduce((sum, invoice) => sum + Math.max(0, Number(invoice.data.amount || 0) - state.records.filter((payment) => payment.kind === "payment" && recordText(payment, "invoice") === invoice.id).reduce((paid, payment) => paid + Number(payment.data.amount || 0), 0)), 0))}</span> },
    { key: "team", label: "Assigned team", value: (client) => Array.from(new Set(state.records.filter((record) => record.client === client.id && (record.assignee || record.workerName)).map((record) => record.assignee || record.workerName))).length, render: (client) => <span>{Array.from(new Set(state.records.filter((record) => record.client === client.id && (record.assignee || record.workerName)).map((record) => record.assignee || record.workerName))).length} assigned</span> },
  ]
  const columns = allColumns.filter((column) => showBilling || column.key !== "billing")

  if (selectedClient) return <ClientHub key={selectedClient.id} client={selectedClient} state={state} tab={tab} setTab={setTab}   onBack={isClient ? null : () => setSelectedClientId("")} onCreate={onCreate} onEdit={onEdit} />

  return (
    <div className="overview-page workflow-page clients-page">
      <PageHeader eyebrow="GROWIZ MEDIA / RELATIONSHIPS" title="Clients" description={showBilling ? "See account health, delivery activity, and billing at a glance." : "See account health and delivery activity for your clients."} actions={canManageClients ? <button className="button-primary" type="button" onClick={() => onCreate("client", "")}><Plus aria-hidden="true" /> Add client</button> : undefined} />
      <div className="stat-grid stat-grid-clients">
        <StatCard label="Total clients" value={clients.length} detail="Visible in this workspace" />
        <StatCard label="Active accounts" value={clients.filter((client) => recordText(client, "status") === "Active").length} detail="Currently delivering" tone="success" />
        <StatCard label="Open tasks" value={state.records.filter((record) => record.kind === "task" && !isComplete(record)).length} detail="Across assigned clients" />
        <StatCard label="Overdue tasks" value={state.records.filter(isOverdue).length} detail="Need a follow-up" tone={state.records.some(isOverdue) ? "warning" : "default"} />
      </div>
      <section className="overview-panel workflow-panel">
        <div className="workflow-panel-heading"><div><h2>Client accounts</h2><p>Open any account for its tasks, campaigns, files, and profile.</p></div><div className="view-toggle" role="group" aria-label="Client display"><button type="button" aria-pressed={view === "cards"} onClick={() => setView("cards")}><BriefcaseBusiness aria-hidden="true" /> Cards</button><button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}><List aria-hidden="true" /> Table</button></div></div>
        <div className="workflow-filters"><label className="filter-search"><Search aria-hidden="true" /><span className="sr-only">Search clients</span><input aria-label="Search clients" type="search" placeholder="Search clients and contacts" value={query} onChange={(event) => setQuery(event.target.value)} /></label><label className="filter-select"><span className="sr-only">Filter by status</span><select aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{clientStatuses.map((item) => <option key={item}>{item}</option>)}</select></label></div>
        {view === "table" ? <DataTable columns={columns} rows={visible} onRowClick={openHub} rowLabel={(client) => `Open client ${client.name}`} emptyTitle="No clients found" emptyDescription="Try adjusting the search or status filter." /> : visible.length ? <div className="client-card-grid">{visible.map((client) => {
          const tasks = state.records.filter((record) => record.kind === "task" && record.client === client.id)
          const assigned = Array.from(new Set((state.assignments || []).filter((assignment) => assignment.client_id === client.id).map((assignment) => assignment.member_email)))
          const outstanding = state.records.filter((record) => record.kind === "invoice" && record.client === client.id && !["Paid", "Void", "Draft"].includes(recordText(record, "status"))).reduce((sum, invoice) => sum + Math.max(0, Number(invoice.data.amount || 0) - state.records.filter((payment) => payment.kind === "payment" && recordText(payment, "invoice") === invoice.id).reduce((paid, payment) => paid + Number(payment.data.amount || 0), 0)), 0)
          const related = state.records.filter((record) => record.client === client.id).sort((a, b) => String(b.data.date || b.data.due || "").localeCompare(String(a.data.date || a.data.due || "")))
          const activityDate = related[0] ? recordText(related[0], "date") || taskDue(related[0]) : ""
          return <article className="client-card" key={client.id}>
            <button className="client-card-open" type="button" onClick={() => openHub(client)} aria-label={`Open ${client.name} client hub`}>
              <div className="client-card-heading"><span className="client-avatar">{initials(client.name)}</span><div className="client-card-name"><strong>{client.name}</strong><small>{recordText(client, "contact") || recordText(client, "email") || "Primary contact not set"}</small></div><StatusBadge status={recordText(client, "status") || "Onboarding"} /></div>
              <div className="client-card-stats"><div><span>Open tasks</span><strong>{tasks.filter((task) => !isComplete(task)).length}</strong></div><div><span>Overdue</span><strong className={tasks.some(isOverdue) ? "text-danger" : ""}>{tasks.filter(isOverdue).length}</strong></div>{showBilling ? <div><span>Outstanding</span><strong className="tabular-nums">{money(outstanding)}</strong></div> : <div><span>In review</span><strong>{tasks.filter((task) => recordText(task, "status") === "In review").length}</strong></div>}</div>
              <div className="client-card-footer"><span className="client-team-stack" aria-label={`${assigned.length} assigned team members`}>{assigned.slice(0, 4).map((email) => { const name = state.members.find((member) => member.email === email)?.display_name || state.records.find((record) => record.assignee === email)?.workerName || email; return <span key={email} title={name}>{name.slice(0, 1).toUpperCase()}</span> })}{assigned.length === 0 ? <span className="team-none">—</span> : null}</span><span>Last activity {activityDate || "not yet"}</span><ArrowUpRight aria-hidden="true" /></div>
            </button>
          </article>
        })}</div> : <EmptyState title="No clients found" description="Create a client or change your search and filters." action={canManageClients ? <button className="button-primary" type="button" onClick={() => onCreate("client", "")}><Plus aria-hidden="true" /> Add client</button> : undefined} />}
      </section>
    </div>
  )
}

function ClientHub({ client, state, tab, setTab, onBack, onCreate, onEdit }: {
  client: CrmRecord
  state: CrmState
  tab: ClientTab
  setTab: (tab: ClientTab) => void
  onBack: (() => void) | null
  onCreate: (kind: string, clientId: string) => void
  onEdit: (record: CrmRecord) => void
}) {
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState("")
  const [showReport, setShowReport] = useState(false)
  const [assignmentMembers, setAssignmentMembers] = useState<string[]>([])
  const [assignmentSaving, setAssignmentSaving] = useState(false)
  const [assignmentError, setAssignmentError] = useState("")
  const isClient = state.user.role === "client"
  const isAdmin = state.user.role === "owner" || state.user.role === "admin"
  const showBilling = canSeeBilling(state.user.role)
  const eligibleTeam = state.members.filter((member) => isTeamRole(member.role) && Boolean(member.active))
  const clientAssignments = (state.assignments || []).filter((assignment) => assignment.client_id === client.id)
  // Invoices and payments are only for admins and the client who is billed. Team, designers and video editors never see them.
  const tabs: ClientTab[] = (isClient ? ["Overview", "Tasks", "Invoices & Payments", "Messages", "Meetings", "Files", "Profile"] as ClientTab[] : ["Overview", "Tasks", "Campaigns", "Creatives & Assets", "Invoices & Payments", ...(isAdmin ? ["Profitability"] : []), "Messages", "Meetings", "Files", "Profile"] as ClientTab[]).filter((name) => (showBilling || name !== "Invoices & Payments") && (canSeeCampaigns(state.user.role) || name !== "Campaigns"))
  // A client's team members only see the tabs their role covers (accountant: billing; manager/viewer: no billing).
  const portalRole = clientRoleOf(state.user)
  const roleTabs = portalRole === "accountant" ? tabs.filter((name) => ["Invoices & Payments", "Profile"].includes(name)) : portalRole && portalRole !== "owner" ? tabs.filter((name) => name !== "Invoices & Payments") : tabs
  const activeTab: ClientTab = roleTabs.includes(tab) ? tab : roleTabs[0] || "Overview"
  const related = state.records.filter((record) => record.client === client.id)
  const tasks = related.filter((record) => record.kind === "task")
  const openTasks = tasks.filter((task) => !isComplete(task))
  const campaigns = related.filter((record) => record.kind === "campaign")
  const creatives = related.filter((record) => ["creative", "asset"].includes(record.kind))
  const invoices = showBilling ? related.filter((record) => record.kind === "invoice") : []
  const payments = showBilling ? related.filter((record) => record.kind === "payment") : []
  const teamEmails = clientAssignments.length ? clientAssignments.map((assignment) => assignment.member_email) : isClient ? Array.from(new Set(related.map((record) => record.workerName).filter(Boolean))) : []
  const teamNames = teamEmails.map((email) => state.members.find((member) => member.email === email)?.display_name || state.records.find((record) => record.assignee === email || record.workerName === email)?.workerName || email)
  const clientFiles = Array.isArray(client.data.attachments) ? client.data.attachments as Attachment[] : []
  const files = [...clientFiles.map((file) => ({ task: null as CrmRecord | null, file })), ...tasks.flatMap((task) => (Array.isArray(task.data.attachments) ? task.data.attachments as Attachment[] : []).map((file) => ({ task, file })))]
  const recent = [...related].sort((a, b) => String(b.data.date || b.data.due || "").localeCompare(String(a.data.date || a.data.due || ""))).slice(0, 5)

  useEffect(() => {
    setAssignmentMembers(clientAssignments.map((assignment) => assignment.member_email))
  }, [client.id, state.assignments])

  async function saveAssignments() {
    setAssignmentSaving(true)
    setAssignmentError("")
    try {
      await crmAction({ action: "assignClientTeam", client: client.id, members: assignmentMembers })
      await refreshCrm()
      showToast("Client team assignments saved.")
    } catch (cause) {
      setAssignmentError(cause instanceof Error ? cause.message : "The client team could not be saved.")
    } finally {
      setAssignmentSaving(false)
    }
  }

  async function uploadClientFile(file?: File) {
    if (!file) return
    setUploading(true)
    setUploadError("")
    try {
      await uploadGrowizFile(file, { target: "client", recordId: client.id, kind: "client", visibility: "client" })
      await refreshCrm()
    } catch (cause) {
      setUploadError(cause instanceof Error ? cause.message : "The file could not be uploaded.")
    } finally {
      setUploading(false)
    }
  }

  function openCreatives() {
    window.GROWIZ_CLIENT_FILTER = client.id
    window.GROWIZ_NAVIGATE?.("creatives-assets")
  }

  function renderRows(records: CrmRecord[], emptyTitle: string, action?: (record: CrmRecord) => void) {
    return records.length ? <div className="hub-record-list">{records.map((record) => <div className="hub-record" key={record.id}>
      <div className="hub-record-icon"><FileText aria-hidden="true" /></div><div className="hub-record-copy"><strong>{record.name}</strong><small>{record.kind === "task" ? `${recordText(record, "priority") || "Normal"} priority · ${recordText(record, "type") || "Task"}` : record.kind}</small></div><StatusBadge status={recordText(record, "status")} />{action ? <button className="button-secondary" type="button" onClick={() => action(record)}>Open</button> : null}
    </div>)}</div> : <EmptyState title={emptyTitle} description="Records linked to this client will appear here." />
  }

  function profileField(label: string, value: string, url = false) {
    if (!value) return null
    return <div className="client-profile-field" key={label}><span>{label}</span>{url ? <a href={value} target="_blank" rel="noopener noreferrer">{value}</a> : <strong>{value}</strong>}</div>
  }

  const invoiceTotal = invoices.reduce((sum, invoice) => sum + Number(invoice.data.amount || 0), 0)
  const paymentTotal = payments.reduce((sum, payment) => sum + Number(payment.data.amount || 0), 0)
  const tabsContent = activeTab === "Overview" ? <div className="hub-overview-grid">
    <div className="hub-summary-stats"><div><span>Open tasks</span><strong>{openTasks.length}</strong></div>{canSeeCampaigns(state.user.role) ? <div><span>Active campaigns</span><strong>{campaigns.filter((campaign) => recordText(campaign, "status") === "Active").length}</strong></div> : null}{showBilling ? <><div><span>Invoiced</span><strong className="tabular-nums">{money(invoiceTotal)}</strong></div><div><span>Payments</span><strong className="tabular-nums">{money(paymentTotal)}</strong></div></> : <><div><span>In review</span><strong>{tasks.filter((task) => recordText(task, "status") === "In review").length}</strong></div><div><span>Completed</span><strong>{tasks.length - openTasks.length}</strong></div></>}</div>
    <section className="overview-panel"><div className="workflow-panel-heading"><div><h2>Recent activity</h2><p>Latest records linked to this account.</p></div></div>{recent.length ? <div className="hub-record-list">{recent.map((record) => <div className="hub-record" key={record.id}><div className="hub-record-icon"><FileText aria-hidden="true" /></div><div className="hub-record-copy"><strong>{record.name}</strong><small>{record.kind} · {recordText(record, "date") || taskDue(record) || "Recently updated"}</small></div><StatusBadge status={recordText(record, "status")} /></div>)}</div> : <EmptyState title="No activity yet" description="New work and account updates will appear here." />}</section>
    <section className="overview-panel"><div className="workflow-panel-heading"><div><h2>Account notes</h2><p>Internal context for this relationship.</p></div></div><p className="client-notes">{recordText(client, "notes") || "No account notes added."}</p>{showBilling ? <div className="client-billing-contact"><span>Billing contact</span><strong>{recordText(client, "contact") || "Not set"}</strong><a href={recordText(client, "email") ? `mailto:${recordText(client, "email")}` : undefined}>{recordText(client, "email") || "No email address"}</a></div> : <div className="client-billing-contact"><span>Primary contact</span><strong>{recordText(client, "contact") || "Not set"}</strong></div>}</section>
    {isAdmin ? <section className="overview-panel client-team-assignment-panel"><div className="workflow-panel-heading"><div><h2>Assigned team</h2><p>Assignments grant access to all delivery records, files, and conversations for this client.</p></div></div><div className="client-assignment-options">{eligibleTeam.length ? eligibleTeam.map((member) => <label className="client-assignment-option" key={member.email}><input type="checkbox" checked={assignmentMembers.includes(member.email)} disabled={assignmentSaving} onChange={(event) => { const checked = event.currentTarget.checked; setAssignmentMembers((current) => checked ? Array.from(new Set([...current, member.email])) : current.filter((email) => email !== member.email)) }} /><span><strong>{member.display_name || member.email}</strong><small>{roleLabel(member.role)} · {member.email}</small></span></label>) : <p className="client-notes">No active team members are available.</p>}</div>{assignmentError ? <p className="inline-error" role="alert">{assignmentError} <button className="button-secondary" type="button" disabled={assignmentSaving} onClick={() => void saveAssignments()}>Retry</button></p> : null}<button className="button-primary" type="button" disabled={assignmentSaving} onClick={() => void saveAssignments()}>{assignmentSaving ? "Saving…" : "Save team assignments"}</button></section> : null}
  </div> : null
  const tabsByName: Record<ClientTab, ReactNode> = {
    Overview: isClient ? tabsContent : <><DeliverablesPanel state={state} mode="hub" clientId={client.id} />{tabsContent}</>,
    Tasks: <><div className="hub-section-heading"><div><h2>Tasks</h2><p>{tasks.length} tasks · {openTasks.length} still open</p></div>{isAdmin || isClient || isTeamRole(state.user.role) ? <button className="button-primary" type="button" onClick={() => onCreate("task", client.id)}><Plus aria-hidden="true" /> {isClient ? "Request a task" : "New task"}</button> : null}</div>{renderRows(tasks, "No tasks for this client", (task) => openTask(task.id))}</>,
    Campaigns: <><div className="hub-section-heading"><div><h2>Campaigns</h2><p>Campaign delivery and performance linked to this client.</p></div>{isAdmin ? <button className="button-primary" type="button" onClick={() => onCreate("campaign", client.id)}><Plus aria-hidden="true" /> New campaign</button> : null}</div>{renderRows(campaigns, "No campaigns linked yet")}</>,
    "Creatives & Assets": <><div className="hub-section-heading"><div><h2>Creatives & Assets</h2><p>Shared campaign materials and account assets.</p></div><button className="button-secondary" type="button" onClick={openCreatives}>View all items <ArrowUpRight aria-hidden="true" /></button></div>{renderRows(creatives, "No creatives or assets yet")}</>,
    "Invoices & Payments": <><div className="hub-section-heading"><div><h2>Invoices & Payments</h2><p>Invoices, due dates, payment instructions, and receipts for this client.</p></div>{isAdmin ? <button className="button-primary" type="button" onClick={() => onCreate("invoice", client.id)}><Plus aria-hidden="true" /> New invoice</button> : null}</div><ClientInvoicePortal client={client} invoices={invoices} payments={payments} state={state} /></>,
    Messages: <><div className="hub-section-heading"><div><h2>Messages</h2><p>Open the conversation attached to any active task.</p></div></div>{tasks.length ? <div className="hub-message-list">{tasks.map((task) => <button key={task.id} className="hub-message-link" type="button" onClick={() => openTask(task.id)}><span className="hub-record-icon"><MessageSquare aria-hidden="true" /></span><span><strong>{task.name}</strong><small>{recordText(task, "status")} · {task.workerName || "Team conversation"}</small></span><ArrowUpRight aria-hidden="true" /></button>)}</div> : <EmptyState title="No conversations yet" description="Task conversations will appear here." />}</>,
    Profitability: isAdmin ? <ClientProfitability client={client} state={state} onRecordExpense={() => onCreate("expense", client.id)} /> : null,
    Meetings: <MeetingsPanel client={client} state={state} />,
    Files: <><div className="hub-section-heading"><div><h2>Files</h2><p>Private client uploads, task attachments, and shared account assets.</p></div><div className="hub-file-actions">{isAdmin ? <button className="button-secondary" type="button" onClick={() => onCreate("asset", client.id)}><Plus aria-hidden="true" /> Add asset link</button> : null}<label className="button-primary client-upload-action">{uploading ? "Uploading…" : "Upload file"}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain" disabled={uploading} onChange={(event) => { void uploadClientFile(event.target.files?.[0]); event.currentTarget.value = "" }} /></label></div></div>{uploadError ? <p className="inline-error" role="alert">{uploadError}</p> : null}{creatives.length ? <div className="hub-record-list">{creatives.filter((record) => record.kind === "asset").map((record) => <div className="hub-record" key={record.id}><div className="hub-record-icon"><Image aria-hidden="true" /></div><div className="hub-record-copy"><strong>{record.name}</strong><small>Shared account asset</small></div><StatusBadge status={recordText(record, "status")} /></div>)}</div> : null}{files.length ? <div className="hub-file-list">{files.map(({ task, file }) => { const href = task ? attachmentUrl(task.id, file.id) : `/api/growiz/files?client=${encodeURIComponent(client.id)}&file=${encodeURIComponent(file.id)}`; return <a className="hub-file" href={href} key={`${task?.id || client.id}-${file.id}`} target="_blank" rel="noreferrer"><span className="hub-record-icon"><FileText aria-hidden="true" /></span><span><strong>{file.name}</strong><small>{task?.name || "Client library"} · {(file.size / 1024).toFixed(0)} KB</small></span><ArrowUpRight aria-hidden="true" /></a> })}</div> : null}{!creatives.some((record) => record.kind === "asset") && !files.length ? <EmptyState title="No files yet" description="Uploaded files and client assets will appear here." /> : null}</>,
    Profile: <><div className="hub-section-heading"><div><h2>Client profile</h2><p>{showBilling ? "Contact, billing, website, and social details." : "Contact, website, and social details."}</p></div>{isAdmin ? <span className="task-admin-actions"><button className="button-secondary" type="button" onClick={() => onEdit(client)}>Edit profile</button><button className="finance-danger-button" type="button" onClick={() => void deleteCrmRecord(client).then((deleted) => { if (deleted && onBack) onBack() }).catch((cause) => setUploadError(cause instanceof Error ? cause.message : "The client could not be deleted."))}>Delete client</button></span> : null}</div>{uploadError ? <p className="inline-error" role="alert">{uploadError}</p> : null}<div className="client-profile-grid">{profileField("Contact name", recordText(client, "contact"))}{isCreativeRole(state.user.role) ? null : <>{profileField("Email", recordText(client, "email"))}{profileField("Phone", recordText(client, "phone"))}</>}{showBilling ? profileField("Billing address", recordText(client, "address")) : null}{isAdmin ? profileField("Monthly fee", recordText(client, "monthlyFee") ? `PKR ${Number(recordText(client, "monthlyFee")).toLocaleString("en")}` : "Not set (Edit profile to add)") : null}{recordText(client, "cplTarget") ? profileField("Target cost per lead", `PKR ${Number(recordText(client, "cplTarget")).toLocaleString("en")}`) : null}{profileField("Country", countryByCode(recordText(client, "country"))?.name || "")}{profileField("Time zone", recordText(client, "timezone") ? timezoneLabel(recordText(client, "timezone")) : "")}{showBilling ? profileField("Billing currency", CLIENT_CURRENCIES.includes(recordText(client, "billingCurrency")) ? recordText(client, "billingCurrency") : "") : null}{profileField("Date format", DATE_FORMATS.find((format) => format.id === recordText(client, "dateFormat"))?.label || "")}{profileField("Website", recordText(client, "website"), true)}{profileField("Instagram", recordText(client, "instagram"), true)}{profileField("Facebook", recordText(client, "facebook"), true)}{profileField("LinkedIn", recordText(client, "linkedin"), true)}{profileField("TikTok", recordText(client, "tiktok"), true)}{profileField("Other social", recordText(client, "social"))}</div><div className="client-profile-team"><span>Assigned team</span><strong>{teamNames.length ? teamNames.join(", ") : "No team members assigned"}</strong></div><p className="client-notes">{recordText(client, "notes") || "No profile notes added."}</p>{isAdmin || isClient ? <ClientMetaCard key={client.id + client.version} client={client} state={state} isAdmin={isAdmin} /> : null}</>,
  }

  return <div className="overview-page workflow-page client-hub-page">
    <PageHeader eyebrow="GROWIZ MEDIA / CLIENT HUB" title={<span className="client-hub-title"><span className="client-avatar">{initials(client.name)}</span>{client.name}</span>} description={`${recordText(client, "contact") || "Primary contact not set"}${recordText(client, "email") ? ` · ${recordText(client, "email")}` : ""}`} actions={<>
      {isAdmin ? <><button className="button-secondary" type="button" onClick={() => onCreate("task", client.id)}><Plus aria-hidden="true" /> New task</button><button className="button-secondary" type="button" onClick={() => onCreate("invoice", client.id)}><Plus aria-hidden="true" /> New invoice</button></> : null}
      {isAdmin || isClient ? <button className="button-secondary" type="button" onClick={() => setShowReport(true)}><FileText aria-hidden="true" /> Monthly report</button> : null}
      {!isClient ? <label className="button-secondary client-upload-action">{uploading ? "Uploading…" : "Upload file"}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain" disabled={uploading} onChange={(event) => { void uploadClientFile(event.target.files?.[0]); event.currentTarget.value = "" }} /></label> : null}
      {onBack ? <button className="button-secondary" type="button" onClick={onBack}><ArrowLeft aria-hidden="true" /> All clients</button> : null}
    </>} />
    <section className="client-hub-contact-strip"><StatusBadge status={recordText(client, "status")} /><span>{recordText(client, "website") ? <a href={recordText(client, "website")} target="_blank" rel="noopener noreferrer">{recordText(client, "website")} <ArrowUpRight aria-hidden="true" /></a> : "Website not set"}</span><span><Users aria-hidden="true" /> {teamNames.length ? teamNames.join(", ") : "No assigned team"}</span>{!isClient ? <ClientLocalTime client={client} /> : null}</section>
    <nav className="client-hub-tabs" aria-label="Client workspace sections">{roleTabs.map((name) => { const Icon = tabIcons[name]; return <button key={name} type="button" aria-current={activeTab === name ? "page" : undefined} onClick={() => setTab(name)}><Icon aria-hidden="true" />{name}</button> })}</nav>
    <section className="overview-panel client-hub-content" aria-live="polite">{tabsByName[activeTab]}</section>
    {showReport ? createPortal(<div className="client-report-host"><ClientReport client={client} state={state} onClose={() => setShowReport(false)} /></div>, document.body) : null}
  </div>
}

type ClientInvoicePortalProps = {
  client: CrmRecord
  invoices: CrmRecord[]
  payments: CrmRecord[]
  state: CrmState
  initialInvoiceId?: string
  onClose?: () => void
  onEdit?: (invoice: CrmRecord) => void
}

function clientCurrency(record: CrmRecord) {
  const currency = recordText(record, "currency").toUpperCase()
  return ["PKR", "USD", "GBP", "AUD"].includes(currency) ? currency : "PKR"
}

function clientMoney(value: number, currency: string) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(value)
}

function invoiceDueLabel(due: string) {
  const days = dateGap(due)
  if (days === null) return "No due date"
  if (days < 0) return `Overdue by ${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"}`
  if (days === 0) return "Due today"
  return `Due in ${days} ${days === 1 ? "day" : "days"}`
}

function invoiceBalanceForClient(invoice: CrmRecord, payments: CrmRecord[]) {
  return recordText(invoice, "status") === "Void" ? 0 : Math.max(0, Math.round((Number(recordText(invoice, "amount") || 0) - amountPaid(invoice, payments)) * 100) / 100)
}

export function ClientInvoicePortal({ client, invoices, payments, state, initialInvoiceId = "", onClose, onEdit }: ClientInvoicePortalProps) {
  const [selectedId, setSelectedId] = useState(initialInvoiceId)
  const closeInvoice = () => { setSelectedId(""); setError(""); onClose?.() }
  const [reporting, setReporting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState("")
  const isClient = state.user.role === "client"
  const selected = invoices.find((invoice) => invoice.id === selectedId) || null
  const paymentRows = selected ? payments.filter((payment) => recordText(payment, "invoice") === selected.id).sort((left, right) => recordText(right, "date").localeCompare(recordText(left, "date"))) : []
  const reports = selected && Array.isArray(selected.data.paymentReports) ? selected.data.paymentReports as Array<{ id: string; amount: number; date: string; reference: string; status: string; proof?: { id: string; name?: string } }> : []
  const selectedBalance = selected ? invoiceBalanceForClient(selected, payments) : 0
  const selectedStatus = selected ? invoiceStatus(selected, payments) : ""
  const selectedCurrency = selected ? clientCurrency(selected) : "PKR"
  const displayed = selected ? invoiceForDisplay(selected, invoices, client) : null

  async function openInvoice(invoice: CrmRecord) {
    setSelectedId(invoice.id)
    setError("")
    if (isClient) {
      try {
        await crmAction({ action: "invoiceEvent", id: invoice.id, version: invoice.version, event: "viewed" })
        await refreshCrm()
      } catch {
        // BACKEND: Viewing remains available if the optional timeline event cannot be recorded.
      }
    }
  }

  async function downloadPdf(invoice: CrmRecord) {
    setError("")
    try {
      await downloadInvoicePdf(invoiceForDisplay(invoice, invoices, client), amountPaid(invoice, payments), invoice.data.status === "Draft" ? state.businessProfile : undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The invoice PDF could not be downloaded.")
    }
  }

  async function reportPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selected) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const amount = Number(fields.get("amount"))
    const date = String(fields.get("date") || "")
    const reference = String(fields.get("reference") || "").trim()
    const proof = fields.get("proof")
    if (!Number.isFinite(amount) || amount <= 0 || amount > selectedBalance + 0.005) {
      setError(`Enter an amount between 0.01 and ${clientMoney(selectedBalance, selectedCurrency)}.`)
      return
    }
    if (!(proof instanceof File) || proof.size === 0) {
      setError("Attach a transfer receipt or payment screenshot to continue.")
      return
    }
    setReporting(true)
    setUploading(true)
    setError("")
    try {
      const uploaded = await uploadGrowizFile(proof, { target: "record", recordId: selected.id, kind: "invoice", visibility: "client", purpose: "payment-proof" })
      await crmAction({ action: "reportPayment", id: selected.id, version: uploaded.version || selected.version, amount, date, reference, proof: uploaded.attachment })
      setReporting(false)
      setUploading(false)
      form.reset()
      await refreshCrm()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The payment could not be reported.")
    } finally {
      setReporting(false)
      setUploading(false)
    }
  }

  const openInvoices = invoices.filter((invoice) => !["Draft", "Void"].includes(recordText(invoice, "status")))
  const hasNewInvoiceNotice = isClient && invoices.some((invoice) => Number(invoice.data.clientNotifiedAt || 0) > Number(invoice.data.clientLastViewedAt || 0))
  const totalByCurrency = new Map<string, number>()
  for (const invoice of openInvoices) totalByCurrency.set(clientCurrency(invoice), (totalByCurrency.get(clientCurrency(invoice)) || 0) + invoiceBalanceForClient(invoice, payments))

  return <div className="client-invoice-portal">
    {!onClose ? <>
    {hasNewInvoiceNotice ? <p className="client-invoice-notice" role="status">Your account team sent an invoice update. Review the due date and payment instructions below.</p> : null}
    <div className="client-invoice-summary"><div><span>Open invoices</span><strong>{openInvoices.filter((invoice) => invoiceBalanceForClient(invoice, payments) > 0).length}</strong></div><div><span>Outstanding by currency</span><strong>{[...totalByCurrency.entries()].filter(([, amount]) => amount > 0).map(([currency, amount]) => `${clientMoney(amount, currency)} ${currency}`).join(" · ") || "—"}</strong></div><div><span>Payments received</span><strong>{payments.length}</strong></div></div>
    {error ? <p className="inline-error" role="alert">{error}</p> : null}
    {invoices.length ? <div className="client-invoice-list">{[...invoices].sort((left, right) => recordText(right, "date").localeCompare(recordText(left, "date"))).map((invoice) => {
      const balance = invoiceBalanceForClient(invoice, payments)
      const currency = clientCurrency(invoice)
      const status = styledInvoiceStatus(invoice, amountPaid(invoice, payments))
      return <article className="client-invoice-card" key={invoice.id}>
        <div className="client-invoice-main"><span className="client-invoice-icon"><FileText aria-hidden="true" /></span><div><strong>{invoiceNumber(invoice, invoices)}</strong><small>{invoice.name} · Issued {recordText(invoice, "date") || "—"}</small></div><span className="invoice-paper-status" data-status={status}>{status}</span></div>
        <div className="client-invoice-meta"><span><small>Due date</small><strong>{recordText(invoice, "due") || "—"}</strong><em className={status === "OVERDUE" ? "text-danger" : ""}>{status === "PAID" ? "Paid in full" : status === "VOID" ? "Voided" : status === "DRAFT" ? "Draft" : invoiceDueLabel(recordText(invoice, "due"))}</em></span><span><small>Amount</small><strong>{clientMoney(Number(recordText(invoice, "amount") || 0), currency)}</strong></span><span><small>Balance</small><strong>{clientMoney(balance, currency)}</strong></span></div>
        <div className="client-invoice-actions"><button className="button-secondary" type="button" onClick={() => void openInvoice(invoice)}>View invoice</button>{recordText(invoice, "paymentUrl") ? <a className="button-primary client-pay-online" href={recordText(invoice, "paymentUrl")} target="_blank" rel="noopener noreferrer">Pay online <ExternalLink aria-hidden="true" /></a> : null}</div>
      </article>
    })}</div> : <EmptyState title="No invoices yet" description="Invoices issued by your account team will appear here." />}
    </> : null}

    {selected && displayed ? <FinanceDialog
      className="portal-invoice-drawer"
      eyebrow={`INVOICE · ${displayed.data.number}`}
      title={selected.name}
      description={selectedStatus === "Paid" ? "Paid in full" : selectedStatus === "Void" ? "Voided" : selectedStatus === "Draft" ? "Draft" : invoiceDueLabel(recordText(selected, "due"))}
      error={error}
      onClose={closeInvoice}
      footer={<div className="finance-form-actions">
        <button className="button-secondary" type="button" onClick={() => void downloadPdf(selected)}><Download aria-hidden="true" /> Download PDF</button>
        {onEdit ? <button className="button-primary" type="button" onClick={() => onEdit(selected)}>Edit invoice</button> : null}
        {recordText(selected, "paymentUrl") ? <a className="button-primary client-pay-online" href={recordText(selected, "paymentUrl")} target="_blank" rel="noopener noreferrer">Pay online <ExternalLink aria-hidden="true" /></a> : null}
        <button className="button-secondary" type="button" onClick={closeInvoice}>Done</button>
      </div>}
    >
        <div className="client-invoice-drawer-content">
          <Suspense fallback={<GrowizLoading kind="dialog" layout="rows" />}><InvoicePaper invoice={displayed} paid={amountPaid(selected, payments)} agency={selectedStatus === "Draft" ? state.businessProfile : undefined} draft={selectedStatus === "Draft"} /></Suspense>
          <section className="client-invoice-section"><h4>Payment history &amp; receipts</h4>{paymentRows.length ? <div className="client-payment-history">{paymentRows.map((payment) => { const proof = payment.data.proof as { id?: string; name?: string } | undefined; const proofHref = proof?.id ? `/api/growiz/files?record=${encodeURIComponent(selected.id)}&kind=invoice&file=${encodeURIComponent(proof.id)}` : ""; return <div key={payment.id}><span><strong>{clientMoney(Number(recordText(payment, "amount") || 0), clientCurrency(payment))}</strong><small>{recordText(payment, "date")} · {recordText(payment, "method") || "Bank transfer"}{recordText(payment, "reference") ? ` · ${recordText(payment, "reference")}` : ""}</small></span>{proofHref ? <a href={proofHref} target="_blank" rel="noopener noreferrer">Receipt <ExternalLink aria-hidden="true" /></a> : null}</div> })}</div> : <p>No payments have been posted against this invoice yet.</p>}{reports.map((report) => <div className="client-payment-reported" key={report.id}><span><strong>{clientMoney(report.amount, selectedCurrency)} reported</strong><small>{report.date} · {report.reference}</small></span><StatusBadge status={report.status === "pending" ? "Payment reported" : "Confirmed"} />{report.proof?.id ? <a href={`/api/growiz/files?record=${encodeURIComponent(selected.id)}&kind=invoice&file=${encodeURIComponent(report.proof.id)}`} target="_blank" rel="noopener noreferrer">Proof</a> : null}</div>)}</section>
          {isClient && selectedStatus !== "Paid" && selectedStatus !== "Void" && selectedStatus !== "Draft" ? <section className="client-invoice-section client-payment-report-section"><div><h4>Pay now / I&apos;ve paid</h4><p>After a bank transfer, submit the amount and proof. Your team will verify it and update the balance.</p></div>{!reporting ? <form className="client-payment-report-form" onSubmit={(event) => void reportPayment(event)}><label>Amount paid<input name="amount" type="number" min="0.01" max={selectedBalance} step="0.01" defaultValue={selectedBalance} required /></label><label>Payment date<input name="date" type="date" defaultValue={localDateKey()} required /></label><label>Transaction reference<input name="reference" maxLength={160} required placeholder="Bank reference number" /></label><label className="client-proof-upload"><span><Upload aria-hidden="true" /> {uploading ? "Uploading proof…" : "Upload transfer proof"}</span><input name="proof" type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain" required disabled={uploading} /></label><button className="button-primary" type="submit" disabled={reporting || uploading}>{reporting ? "Submitting…" : "I’ve paid"}</button></form> : <p role="status">Submitting payment report…</p>}</section> : null}
        </div>
    </FinanceDialog> : null}
  </div>
}
