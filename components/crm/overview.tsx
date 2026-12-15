"use client"

import { isOnTask } from "./task-people"
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { ArrowRight, CalendarDays, CircleAlert } from "lucide-react"
import type { CashPoint } from "./overview-charts"
import { GrowizLoading } from "./loading"
import { CrmRecord, CrmState, recordText } from "./types"
import { buildAttentionNotices } from "./attention-notices"
import { DueBadge, EmptyState, PageHeader, StatCard, StatusBadge } from "./design-system"
import { MeetingCalendar } from "./meeting-calendar"
import { daysFromToday, localDateKey, parseLocalDate } from "./productivity-data"
import { cash, currencyLabel } from "./finance-utils"
import { crmAction } from "./client-api"
import { clientCan, clientRoleOf, isAdminRole, isTeamRole, roleLabel } from "./roles"
import { ClientKpis, PortalHighlights, usePortalDashboard } from "./client-dashboard"
import { ClientTeamDialog } from "./client-team-dialog"
import { DeliverablesPanel } from "./deliverables"

type OverviewProps = {
  state: CrmState
  onNavigate: (route: string) => void
  onOpenRecord: (record: CrmRecord) => void
  onOpenClientMeetings: (clientId: string) => void
  onRequestTask?: () => void
}

const OverviewChart = lazy(() => import("./overview-charts"))

function DeferredOverviewChart({ data, kind }: { data: CashPoint[]; kind: "revenue" | "cash" }) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!ref.current) return
    if (!("IntersectionObserver" in window)) { setVisible(true); return }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      setVisible(true)
      observer.disconnect()
    }, { rootMargin: "200px" })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return <div ref={ref} className="min-h-[220px]">{visible ? <Suspense fallback={<GrowizLoading kind="dialog" layout="rows" />}><OverviewChart data={data} kind={kind} /></Suspense> : null}</div>
}

function todayKey() {
  return localDateKey()
}

function dateFromKey(value: string) {
  return parseLocalDate(value)
}

function isoDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

function dayOffset(date: string) {
  return daysFromToday(date)
}

function money(value: number) {
  return `PKR ${Number(value).toLocaleString("en", { maximumFractionDigits: 2 })}`
}

function displayDate(value: string) {
  const parsed = dateFromKey(value)
  if (!parsed) return value
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(parsed)
}

function rowStatus(record: CrmRecord) {
  if (record.kind === "invoice") return invoiceStatus(record)
  return recordText(record, "status") || "Pending"
}

function isComplete(record: CrmRecord) {
  return ["complete", "completed", "paid", "void", "closed"].includes(rowStatus(record).toLowerCase())
}

function invoicePaid(record: CrmRecord, payments: CrmRecord[]) {
  return payments.filter((payment) => recordText(payment, "invoice") === record.id).reduce((sum, payment) => sum + Number(recordText(payment, "amount") || 0), 0)
}

function invoiceBalance(record: CrmRecord, payments: CrmRecord[]) {
  return Math.max(0, Number(recordText(record, "amount") || 0) - invoicePaid(record, payments))
}

function invoiceStatus(record: CrmRecord) {
  const status = recordText(record, "status")
  if (["Draft", "Void"].includes(status)) return status
  return status === "Payment reported" ? status : status || "Pending"
}

function taskDue(record: CrmRecord) {
  return recordText(record, "dueDate") || recordText(record, "date")
}

function isOverdueTask(record: CrmRecord) {
  const due = taskDue(record)
  return record.kind === "task" && !isComplete(record) && Boolean(due && due < todayKey())
}

function isOverdueInvoice(record: CrmRecord) {
  const due = recordText(record, "due")
  return record.kind === "invoice" && !["draft", "void", "paid"].includes(invoiceStatus(record).toLowerCase()) && Boolean(due && due < todayKey())
}

function RecordLine({ record, onOpen, supporting }: { record: CrmRecord; onOpen: (record: CrmRecord) => void; supporting?: string }) {
  const due = record.kind === "invoice" ? recordText(record, "due") : record.kind === "task" ? taskDue(record) : recordText(record, "followUp")
  return (
    <button className="overview-record-line" type="button" onClick={() => onOpen(record)}>
      <span className="record-line-main">
        <strong>{record.name}</strong>
        <small>{supporting || record.clientName || record.kind.replaceAll("-", " ")}</small>
      </span>
      <span className="record-line-meta">
        <StatusBadge status={rowStatus(record)} />
        <DueBadge due={due} complete={isComplete(record)} />
        <ArrowRight aria-hidden="true" strokeWidth={1.6} />
      </span>
    </button>
  )
}

function Panel({ title, detail, action, children, className = "" }: { title: string; detail?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`overview-panel ${className}`}>
      <div className="overview-panel-heading">
        <div><h2>{title}</h2>{detail ? <p>{detail}</p> : null}</div>
        {action}
      </div>
      {children}
    </section>
  )
}

function Greeting({ name }: { name: string }) {
  const hour = new Date().getHours()
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"
  return `${greeting}, ${name.split(" ")[0] || "there"}`
}

function getBounds(range: string, start: string, end: string) {
  const today = dateFromKey(todayKey()) || new Date()
  const endOfDay = isoDate(today)
  if (range === "custom") return { start: start || "0000-01-01", end: end || endOfDay }
  if (range === "today") return { start: endOfDay, end: endOfDay }
  if (range === "7d" || range === "30d") {
    const startDate = new Date(today)
    startDate.setDate(startDate.getDate() - (range === "7d" ? 6 : 29))
    return { start: isoDate(startDate), end: endOfDay }
  }
  if (range === "last-month") {
    const first = new Date(today.getFullYear(), today.getMonth() - 1, 1)
    const last = new Date(today.getFullYear(), today.getMonth(), 0)
    return { start: isoDate(first), end: isoDate(last) }
  }
  if (range === "this-month") return { start: isoDate(new Date(today.getFullYear(), today.getMonth(), 1)), end: endOfDay }
  const startDate = new Date(today)
  startDate.setMonth(startDate.getMonth() - 5, 1)
  return { start: isoDate(startDate), end: endOfDay }
}

function withinRange(date: string, bounds: { start: string; end: string }) {
  return Boolean(date && date >= bounds.start && date <= bounds.end)
}

function OwnerOverview({ state, onNavigate, onOpenRecord, onOpenClientMeetings }: OverviewProps) {
  const [range, setRange] = useState("30d")
  const [customStart, setCustomStart] = useState("")
  const [customEnd, setCustomEnd] = useState("")
  const bounds = getBounds(range, customStart, customEnd)
  const records = state.records
  const tasks = records.filter((record) => record.kind === "task")
  const openTasks = tasks.filter((record) => !isComplete(record))
  const overdueTasks = tasks.filter(isOverdueTask)
  const payments = records.filter((record) => record.kind === "payment")
  // Paid status is derived from linked payments, so only invoices with a remaining balance count as unpaid.
  const invoices = records.filter((record) => record.kind === "invoice" && !["draft", "void", "paid"].includes(invoiceStatus(record).toLowerCase()) && invoiceBalance(record, payments) > 0.005)
  const expenses = records.filter((record) => record.kind === "expense")
  const campaigns = records.filter((record) => record.kind === "campaign")
  const activeClients = records.filter((record) => record.kind === "client" && rowStatus(record).toLowerCase() === "active")
  const liveCampaigns = campaigns.filter((record) => rowStatus(record).toLowerCase() === "active")
  const unpaidTotal = invoices.reduce((sum, record) => sum + invoiceBalance(record, payments), 0)
  const overdueInvoices = invoices.filter(isOverdueInvoice)
  const overdueInvoiceTotal = overdueInvoices.reduce((sum, record) => sum + invoiceBalance(record, payments), 0)
  const periodPayments = payments.filter((record) => withinRange(recordText(record, "date"), bounds))
  const periodExpenses = expenses.filter((record) => withinRange(recordText(record, "date"), bounds))
  const today = todayKey()

  const needsAttention = useMemo(() => buildAttentionNotices(state).slice(0, 8), [state])
  const chartData = useMemo(() => {
    const todayDate = dateFromKey(todayKey()) || new Date()
    return Array.from({ length: 6 }, (_, index) => {
      const monthDate = new Date(todayDate.getFullYear(), todayDate.getMonth() - (5 - index), 1)
      const key = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, "0")}`
      const monthRecords = (list: CrmRecord[]) => list.filter((record) => recordText(record, "date").startsWith(key) && withinRange(recordText(record, "date"), bounds))
      return {
        month: new Intl.DateTimeFormat("en", { month: "short" }).format(monthDate),
        income: monthRecords(payments).reduce((sum, record) => sum + Number(recordText(record, "amount") || 0), 0),
        expenses: monthRecords(expenses).reduce((sum, record) => sum + Number(recordText(record, "amount") || 0), 0),
        net: monthRecords(payments).reduce((sum, record) => sum + Number(recordText(record, "amount") || 0), 0) - monthRecords(expenses).reduce((sum, record) => sum + Number(recordText(record, "amount") || 0), 0),
      }
    })
  }, [bounds.end, bounds.start, expenses, payments])
  const platformData = useMemo(() => {
    const platforms = new Map<string, number>()
    campaigns.forEach((record) => {
      const platform = recordText(record, "platform") || "Other"
      platforms.set(platform, (platforms.get(platform) || 0) + Number(recordText(record, "results") || 0))
    })
    return Array.from(platforms.entries()).sort((left, right) => right[1] - left[1]).slice(0, 5)
  }, [campaigns])
  const taskDone = tasks.filter(isComplete).length
  const completionRate = tasks.length ? Math.round(taskDone / tasks.length * 100) : 0
  // Delivery roles always appear; admins appear when they have tasks assigned to them.
  const teamMembers = state.members.filter((member) => member.active !== false && member.active !== 0 && (isTeamRole(member.role) || (isAdminRole(member.role) && tasks.some((task) => isOnTask(task, member.email)))))
  const workload = teamMembers.map((member) => {
    const assigned = tasks.filter((task) => isOnTask(task, member.email))
    const overdue = assigned.filter(isOverdueTask).length
    const completed = assigned.filter(isComplete).length
    const inReview = assigned.filter((task) => rowStatus(task).toLowerCase() === "in review").length
    const minutes = tasks.reduce((sum, task) => sum + (Array.isArray(task.data.timeLogs) ? (task.data.timeLogs as Array<{ email?: string; minutes?: number }>).filter((entry) => entry.email === member.email).reduce((total, entry) => total + Number(entry.minutes || 0), 0) : 0), 0)
    return { name: member.display_name || member.email, email: member.email, role: roleLabel(member.role), open: assigned.length - completed, completed, inReview, overdue, total: assigned.length, minutes, percent: assigned.length ? Math.round(completed / assigned.length * 100) : 0 }
  }).sort((left, right) => right.total - left.total)
  const recentRecords = records.slice(0, 5)

  return (
    <div className="overview-page">
      <PageHeader
        title={<Greeting name={state.user.display_name || state.user.email.split("@")[0]} />}
        description="A clear picture of client work, delivery, and cash flow."
        actions={(
          <label className="date-range-select">
            <CalendarDays aria-hidden="true" strokeWidth={1.6} />
            <span className="sr-only">Date range</span>
            <select aria-label="Overview date range" value={range} onChange={(event) => setRange(event.target.value)}>
              <option value="today">Today</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="this-month">This month</option><option value="last-month">Last month</option><option value="6m">Last 6 months</option><option value="custom">Custom range</option>
            </select>
          </label>
        )}
      />
      {range === "custom" ? <div className="custom-date-range"><label>From<input aria-label="From date" type="date" value={customStart} onChange={(event) => setCustomStart(event.target.value)} /></label><label>To<input aria-label="To date" type="date" value={customEnd} onChange={(event) => setCustomEnd(event.target.value)} /></label></div> : null}
      <div className="stat-grid stat-grid-owner">
        <StatCard label="Active clients" value={activeClients.length} detail="Across your workspace" onClick={() => onNavigate("client")} />
        <StatCard label="Open tasks" value={openTasks.length} detail="Still in progress" onClick={() => onNavigate("task")} />
        <StatCard label="Overdue tasks" value={overdueTasks.length} detail="Need immediate attention" tone={overdueTasks.length ? "danger" : "default"} onClick={() => onNavigate("task")} />
        <StatCard label="Live campaigns" value={liveCampaigns.length} detail="Currently active" onClick={() => onNavigate("campaign")} />
        <StatCard label="Unpaid invoices" value={money(unpaidTotal)} detail={invoices.length ? `${invoices.length} outstanding` : "All invoices paid"} onClick={() => onNavigate("finance")} />
        <StatCard label="Overdue invoices" value={money(overdueInvoiceTotal)} detail={`${overdueInvoices.length} past due`} tone={overdueInvoices.length ? "danger" : "default"} onClick={() => onNavigate("finance")} />
        <StatCard label="Cash in" value={money(periodPayments.reduce((sum, record) => sum + Number(recordText(record, "amount") || 0), 0))} detail={`${periodPayments.length} payments in period`} onClick={() => onNavigate("finance")} />
        <StatCard label="Cash out" value={money(periodExpenses.reduce((sum, record) => sum + Number(recordText(record, "amount") || 0), 0))} detail={`${periodExpenses.length} expenses in period`} onClick={() => onNavigate("finance")} />
      </div>
      <Panel title="Needs attention" detail="Items that may need a follow-up" className="attention-panel">
        {needsAttention.length ? <div className="attention-list">{needsAttention.map(({ record, label, detail }) => (
          <button type="button" key={`${record.id}-${label}`} className="attention-row" onClick={() => onOpenRecord(record)}>
            <span className="attention-icon"><CircleAlert aria-hidden="true" strokeWidth={1.6} /></span>
            <span className="record-line-main"><strong>{label}: {record.name}</strong><small>{detail}</small></span>
            {record.kind === "task" ? <DueBadge due={taskDue(record)} /> : record.kind === "invoice" ? <DueBadge due={recordText(record, "due")} /> : null}
            <ArrowRight aria-hidden="true" strokeWidth={1.6} />
          </button>
        ))}</div> : <EmptyState title="Nothing needs attention" description="Overdue tasks, invoices, and pending reviews will appear here." />}
      </Panel>
      <MeetingCalendar state={state} onOpenClientMeetings={onOpenClientMeetings} onNavigate={onNavigate} />
      <div className="overview-columns overview-columns-charts">
        <Panel title="Revenue vs expenses" detail="Monthly totals in the selected date range" className="chart-panel">
          <DeferredOverviewChart data={chartData} kind="revenue" />
        </Panel>
        <Panel title="Cash flow trend" detail="Net payments less expenses by month" className="chart-panel">
          <DeferredOverviewChart data={chartData} kind="cash" />
        </Panel>
      </div>
      <div className="overview-columns overview-columns-lower">
        <Panel title="Task completion" detail={`${taskDone} of ${tasks.length} tasks completed`}>
          <div className="completion-summary"><strong>{completionRate}%</strong><span>completion rate</span></div>
          <div className="progress-track" role="progressbar" aria-label="Task completion rate" aria-valuenow={completionRate} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${completionRate}%` }} /></div>
          <div className="completion-counts"><span>Open <strong>{openTasks.length}</strong></span><span>Overdue <strong className={overdueTasks.length ? "text-danger" : ""}>{overdueTasks.length}</strong></span></div>
        </Panel>
        <Panel title="Campaign results by platform" detail="Reported conversions across active and completed campaigns">
          {platformData.length ? <div className="platform-results">{platformData.map(([platform, results]) => {
            const maxResults = Math.max(1, ...platformData.map(([, value]) => value))
            return <div className="platform-result" key={platform}><div><strong>{platform}</strong><span>{results.toLocaleString()}</span></div><div className="progress-track"><span style={{ width: `${Math.max(3, results / maxResults * 100)}%` }} /></div></div>
          })}</div> : <EmptyState title="No campaign results yet" description="Campaign performance will appear when there are recorded results." />}
        </Panel>
        <Panel title="Team progress" detail="Completed tasks out of all assigned tasks, per team member" className="workload-panel" action={<button type="button" className="inline-action" onClick={() => onNavigate("task")}>Open tasks</button>}>
          {workload.length ? <div className="workload-list">{workload.map((member) => (
            <div className="workload-row" key={member.email}>
              <span className="workload-avatar" aria-hidden="true">{member.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase()}</span>
              <div className="workload-copy">
                <span className="workload-name"><strong>{member.name}</strong><small>{member.role}</small></span>
                <div className="progress-track" role="progressbar" aria-label={`${member.name} task completion`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={member.percent}><span style={{ width: `${member.percent}%` }} /></div>
                <span className="workload-breakdown">{member.completed}/{member.total} complete · {member.open} open{member.inReview ? ` · ${member.inReview} awaiting approval` : ""}{member.minutes ? ` · ${Math.floor(member.minutes / 60)}h ${member.minutes % 60}m logged` : ""}{member.overdue ? <b className="text-danger"> · {member.overdue} overdue</b> : null}</span>
              </div>
              <span className="workload-percent">{member.percent}%</span>
            </div>
          ))}</div> : <EmptyState title="No team members yet" description="Add team members, designers or video editors in People & Access." />}
        </Panel>
        <Panel title="Recent records" detail="Latest workspace updates" action={<button type="button" className="inline-action" onClick={() => onNavigate("task")}>Open tasks</button>}>
          {recentRecords.length ? <div className="overview-record-list">{recentRecords.map((record) => <RecordLine key={record.id} record={record} onOpen={onOpenRecord} />)}</div> : <EmptyState title="No activity yet" description="New workspace records will appear here." />}
        </Panel>
      </div>
      {today ? <span className="sr-only">Today is {displayDate(today)}</span> : null}
    </div>
  )
}

function AccessRequestDialog({ onClose }: { onClose: () => void }) {
  const [clientName, setClientName] = useState("")
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [sent, setSent] = useState(false)
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError("")
    try { await crmAction({ action: "requestClientAccess", clientName: clientName.trim(), note: note.trim() }); setSent(true) }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The request could not be sent.") }
    finally { setSaving(false) }
  }
  return <div className="finance-reopen access-request-form" role="dialog" aria-labelledby="access-request-title">
    <h3 id="access-request-title">{sent ? "Request sent" : "Request access to a client"}</h3>
    {sent ? <><p>An admin will see your request and can add the client to your account.</p><div><button className="button-primary" type="button" onClick={onClose}>Done</button></div></> : <form onSubmit={(event) => void submit(event)}>
      <label>Client name<input required maxLength={180} value={clientName} onChange={(event) => setClientName(event.target.value)} placeholder="e.g. Renergy" /></label>
      <label>Why do you need access? (optional)<textarea rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      <div><button className="button-secondary" type="button" onClick={onClose}>Cancel</button><button className="button-primary" type="submit" disabled={saving || clientName.trim().length < 2}>{saving ? "Sending…" : "Send request"}</button></div>
    </form>}
  </div>
}

function TeamOverview({ state, onNavigate, onOpenRecord, onOpenClientMeetings }: OverviewProps) {
  const [filter, setFilter] = useState("all")
  const records = state.records
  const tasks = records.filter((record) => record.kind === "task")
  const today = todayKey()
  const todayDate = dateFromKey(today) || new Date()
  const weekday = (todayDate.getDay() + 6) % 7
  const weekStart = new Date(todayDate)
  weekStart.setDate(weekStart.getDate() - weekday)
  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekEnd.getDate() + 6)
  const [requestOpen, setRequestOpen] = useState(false)
  const weekFrom = isoDate(weekStart), weekTo = isoDate(weekEnd)
  const mine = tasks.filter((record) => isOnTask(record, state.user.email))
  const myCompletedWeek = mine.filter((record) => { const done = recordText(record, "completedOn"); return done >= weekFrom && done <= weekTo }).length
  const myMinutesWeek = tasks.reduce((sum, record) => sum + (Array.isArray(record.data.timeLogs) ? (record.data.timeLogs as Array<{ mine?: boolean; minutes?: number; date?: string }>).filter((entry) => entry.mine && String(entry.date) >= weekFrom && String(entry.date) <= weekTo).reduce((total, entry) => total + Number(entry.minutes || 0), 0) : 0), 0)
  const myOpen = mine.filter((record) => !isComplete(record)).length
  const myInReview = mine.filter((record) => rowStatus(record).toLowerCase() === "in review").length
  const overdue = tasks.filter(isOverdueTask)
  const dueToday = tasks.filter((record) => taskDue(record) === today && !isComplete(record))
  const dueThisWeek = tasks.filter((record) => {
    const due = taskDue(record)
    return due >= today && due >= isoDate(weekStart) && due <= isoDate(weekEnd) && !isComplete(record) && due !== today
  })
  const waiting = tasks.filter((record) => rowStatus(record).toLowerCase() === "in review")
  const completed = tasks.filter(isComplete).slice(0, 5)
  const attentionTasks = tasks.filter((record) => !isComplete(record) && (dayOffset(taskDue(record)) ?? Infinity) <= 2)
    .sort((left, right) => taskDue(left).localeCompare(taskDue(right)))
  const filteredTasks = filter === "overdue" ? overdue : filter === "today" ? dueToday : filter === "week" ? dueThisWeek : filter === "waiting" ? waiting : tasks.filter((record) => !isComplete(record))
  const clients = Array.from(new Map(records.filter((record) => record.client && record.clientName).map((record) => [record.client, { id: record.client as string, name: record.clientName as string }])).values())
  const todayTasksCount = dueToday.length

  return (
    <div className="overview-page">
      <PageHeader title="My day" description="Your priorities, deadlines, and client work in one place." actions={<><button className="button-secondary" type="button" onClick={() => setRequestOpen(true)}>Request client access</button><span className="today-chip"><CalendarDays aria-hidden="true" />{displayDate(today)}</span></>} />
      <div className="my-week" aria-label="My week">
        <div><span>Completed this week</span><strong>{myCompletedWeek}</strong></div>
        <div><span>Time logged this week</span><strong>{Math.floor(myMinutesWeek / 60)}h {myMinutesWeek % 60}m</strong></div>
        <div><span>My open tasks</span><strong>{myOpen}</strong></div>
        <div><span>Waiting for approval</span><strong>{myInReview}</strong></div>
      </div>
      {requestOpen ? <AccessRequestDialog onClose={() => setRequestOpen(false)} /> : null}
      <div className="stat-grid stat-grid-team">
        <StatCard label="Overdue" value={overdue.length} detail="Past-due assignments" tone={overdue.length ? "danger" : "default"} onClick={() => setFilter("overdue")} />
        <StatCard label="Due today" value={todayTasksCount} detail="Keep these moving" onClick={() => setFilter("today")} />
        <StatCard label="Due this week" value={dueThisWeek.length} detail="Upcoming deadlines" onClick={() => setFilter("week")} />
        <StatCard label="Waiting for approval" value={waiting.length} detail="In review with an admin or the client" tone={waiting.length ? "warning" : "default"} onClick={() => setFilter("waiting")} />
      </div>
      <MeetingCalendar state={state} onOpenClientMeetings={onOpenClientMeetings} onNavigate={onNavigate} />
      <DeliverablesPanel state={state} mode="team" />
      <div className="overview-columns overview-columns-team">
        <Panel title={filter === "overdue" ? "Overdue" : filter === "today" ? "Due today" : filter === "week" ? "Due this week" : filter === "waiting" ? "Waiting on client" : "My open work"} detail={`${filteredTasks.length} task${filteredTasks.length === 1 ? "" : "s"}`} action={<button type="button" className="inline-action" onClick={() => onNavigate("task")}>All tasks</button>}>
          <div className="quick-filters" role="group" aria-label="Filter my tasks">
            {[ ["all", "All open"], ["overdue", "Overdue"], ["today", "Today"], ["week", "This week"], ["waiting", "Waiting"] ].map(([key, label]) => <button key={key} type="button" className={filter === key ? "is-selected" : ""} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
          </div>
          {filteredTasks.length ? <div className="overview-record-list">{filteredTasks.slice(0, 8).map((record) => <RecordLine key={record.id} record={record} onOpen={onOpenRecord} supporting={record.clientName || record.workerName} />)}</div> : <EmptyState title="No tasks in this view" description="No tasks match this filter." />}
        </Panel>
        <div className="team-side-stack">
          <Panel title="Needs attention" detail={`${attentionTasks.length} upcoming or overdue task${attentionTasks.length === 1 ? "" : "s"}`} className="attention-panel">
            {attentionTasks.length ? <div className="overview-record-list">{attentionTasks.slice(0, 5).map((record) => <RecordLine key={record.id} record={record} onOpen={onOpenRecord} supporting={record.clientName || record.workerName} />)}</div> : <EmptyState title="Nothing needs attention" description="Overdue and near-term tasks will appear here." />}
          </Panel>
          <Panel title="Recently completed" detail="Your latest finished tasks">
            {completed.length ? <div className="overview-record-list">{completed.map((record) => <RecordLine key={record.id} record={record} onOpen={onOpenRecord} />)}</div> : <EmptyState title="Nothing completed yet" description="Completed tasks will show up here." />}
          </Panel>
          <Panel title="My clients" detail={`${clients.length} client${clients.length === 1 ? "" : "s"} on your work list`}>
            {clients.length ? <div className="client-card-grid">{clients.map((client) => {
              const clientTasks = tasks.filter((record) => record.client === client.id)
              const open = clientTasks.filter((record) => !isComplete(record)).length
              return <div className="overview-client-card" key={client.id}><span className="client-card-monogram" aria-hidden="true">{client.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join("").toUpperCase()}</span><span><strong>{client.name}</strong><small>{open} open task{open === 1 ? "" : "s"}</small></span></div>
            })}</div> : <EmptyState title="No clients assigned" description="Clients linked to your work will appear here." />}
          </Panel>
          <Panel title="Client reviews" detail="Work currently waiting for feedback">
            {waiting.length ? <div className="overview-record-list">{waiting.slice(0, 4).map((record) => <RecordLine key={record.id} record={record} onOpen={onOpenRecord} />)}</div> : <EmptyState title="No work waiting on a client" description="Reviews and feedback requests will appear here." />}
          </Panel>
        </div>
      </div>
    </div>
  )
}

function ClientOverview({ state, onNavigate, onOpenRecord, onOpenClientMeetings, onRequestTask }: OverviewProps) {
  const records = state.records
  // Sales staff only work leads and are sent there; they never load the owner's dashboard.
  const portal = usePortalDashboard(!state.user.clientStaff)
  const [teamOpen, setTeamOpen] = useState(false)
  // What this person's role covers: the owner sees everything; managers and viewers the work; accountants billing.
  const canWork = clientCan(state.user, "work"), canBilling = clientCan(state.user, "billing"), canRequest = clientCan(state.user, "request")
  const portalRole = clientRoleOf(state.user)
  const business = records.find((record) => record.kind === "client")
  const tasks = records.filter((record) => record.kind === "task")
  const invoices = records.filter((record) => record.kind === "invoice" && !["draft", "void"].includes(invoiceStatus(record).toLowerCase()))
  const payments = records.filter((record) => record.kind === "payment")
  const creatives = records.filter((record) => record.kind === "creative")
  const assets = records.filter((record) => record.kind === "asset")
  const campaigns = records.filter((record) => record.kind === "campaign")
  const pendingInvoices = invoices.filter((record) => invoiceBalance(record, payments) > 0)
  const reviewCreatives = creatives.filter((record) => ["in review", "changes requested"].includes(rowStatus(record).toLowerCase()))
  const deadlineTasks = tasks.filter((record) => !isComplete(record) && (dayOffset(taskDue(record)) ?? Infinity) <= 2)
    .sort((left, right) => taskDue(left).localeCompare(taskDue(right)))
  const deadlineTaskIds = new Set(deadlineTasks.map((record) => record.id))
  const reviewTasks = tasks.filter((record) => rowStatus(record).toLowerCase() === "in review" && !deadlineTaskIds.has(record.id))
  const attention = [
    ...deadlineTasks.map((record) => {
      const offset = dayOffset(taskDue(record))
      return { record, title: isOverdueTask(record) ? "Task is overdue" : offset === 0 ? "Task due today" : "Upcoming task deadline", detail: record.name }
    }),
    ...reviewCreatives.map((record) => ({ record, title: "Creative needs your review", detail: record.name })),
    ...pendingInvoices.filter((record) => {
      const due = recordText(record, "due")
      const difference = due ? dayOffset(due) : null
      return difference !== null && difference <= 7
    }).map((record) => ({ record, title: isOverdueInvoice(record) ? "Invoice is overdue" : "Invoice due soon", detail: `${record.name} · ${cash(invoiceBalance(record, payments), record.data.currency)}` })),
    ...reviewTasks.map((record) => ({ record, title: "Team update needs review", detail: record.name })),
  ].slice(0, 8)
  const statuses = ["Pending", "In progress", "In review", "Complete"]
  const counts = statuses.map((status) => tasks.filter((record) => rowStatus(record).toLowerCase() === status.toLowerCase()).length)
  const totalTasks = tasks.length
  const completion = totalTasks ? Math.round(counts[3] / totalTasks * 100) : 0
  const nextTasks = tasks.filter((record) => !isComplete(record)).sort((a, b) => taskDue(a).localeCompare(taskDue(b))).slice(0, 4)
  const recentCampaigns = campaigns.slice(0, 3)
  const outstandingByCurrency = new Map<string, number>()
  for (const invoice of pendingInvoices) {
    const currency = currencyLabel(invoice.data.currency)
    outstandingByCurrency.set(currency, (outstandingByCurrency.get(currency) || 0) + invoiceBalance(invoice, payments))
  }
  const totalOutstanding = [...outstandingByCurrency].map(([currency, value]) => cash(value, currency)).join(" · ") || cash(0)

  return (
    <div className="overview-page">
      <PageHeader title={business?.name || "Your workspace"} description={portalRole === "accountant" ? "Your invoices and payments with Growiz Media." : "This month's results, your team's work and what needs you, at a glance."} actions={<>{portalRole === "owner" ? <button className="button-secondary" type="button" onClick={() => setTeamOpen(true)}>Team</button> : null}{business?.data.website && canWork ? <a className="button-secondary" href={String(business.data.website)} target="_blank" rel="noreferrer">Business website</a> : null}{onRequestTask && canRequest ? <button className="button-primary" type="button" onClick={onRequestTask}>New request</button> : null}</>} />
      {teamOpen ? <ClientTeamDialog onClose={() => setTeamOpen(false)} /> : null}
      {canWork ? <ClientKpis data={portal.data} error={portal.error} onNavigate={onNavigate} /> : null}
      <PortalHighlights data={portal.data} onNavigate={onNavigate} />
      {portalRole === "accountant" ? <>
        <div className="stat-grid stat-grid-client"><StatCard label="Invoices due" value={totalOutstanding} detail={`${pendingInvoices.length} outstanding`} tone={pendingInvoices.some(isOverdueInvoice) ? "danger" : "default"} onClick={() => onNavigate("client")} /></div>
        <Panel title="Invoice summary" detail="Current balance and recent invoices" action={<button type="button" className="inline-action" onClick={() => onNavigate("client")}>All invoices</button>}>
          {invoices.length ? <div className="overview-record-list">{invoices.slice(0, 8).map((record) => <RecordLine key={record.id} record={record} onOpen={onOpenRecord} supporting={cash(invoiceBalance(record, payments), record.data.currency)} />)}</div> : <EmptyState title="No invoices" description="Your invoices will appear here when issued." />}
        </Panel>
      </> : <>
      <Panel title="Needs your attention" detail="Reviews and payments that need a response" className="attention-panel client-attention-panel">
        {attention.length ? <div className="attention-list">{attention.map(({ record, title, detail }) => (
          <button type="button" key={`${record.id}-${title}`} className="attention-row" onClick={() => onOpenRecord(record)}>
            <span className="attention-icon"><CircleAlert aria-hidden="true" strokeWidth={1.6} /></span>
            <span className="record-line-main"><strong>{title}</strong><small>{detail}</small></span>
            {record.kind === "invoice" ? <><DueBadge due={recordText(record, "due")} /><strong className="attention-amount">{cash(invoiceBalance(record, payments), record.data.currency)}</strong></> : record.kind === "task" ? <><StatusBadge status={rowStatus(record)} /><DueBadge due={taskDue(record)} complete={isComplete(record)} /></> : <StatusBadge status={rowStatus(record)} />}
            <ArrowRight aria-hidden="true" strokeWidth={1.6} />
          </button>
        ))}</div> : <EmptyState title="Nothing needs your attention" description="Creative approvals and invoices due soon will appear here." />}
      </Panel>
      <MeetingCalendar state={state} onOpenClientMeetings={onOpenClientMeetings} onNavigate={onNavigate} />
      {canWork ? <DeliverablesPanel state={state} mode="client" /> : null}
      <div className="stat-grid stat-grid-client">
        <StatCard label="Waiting for your approval" value={reviewCreatives.filter((record) => rowStatus(record).toLowerCase() === "in review").length + tasks.filter((record) => rowStatus(record).toLowerCase() === "in review").length} detail="Creatives and work ready to approve" tone={reviewCreatives.length || tasks.some((record) => rowStatus(record).toLowerCase() === "in review") ? "warning" : "default"} onClick={() => onNavigate("task")} />
        <StatCard label="Tasks complete" value={`${completion}%`} detail={`${counts[3]} of ${totalTasks} tasks`} onClick={() => onNavigate("task")} />
        <StatCard label="Open tasks" value={tasks.filter((record) => !isComplete(record)).length} detail="In progress with your team" onClick={() => onNavigate("task")} />
        <StatCard label="Campaigns live" value={campaigns.filter((record) => rowStatus(record).toLowerCase() === "active").length} detail="Currently delivering" onClick={() => onNavigate("campaign")} />
        {canBilling ? <StatCard label="Invoices due" value={totalOutstanding} detail={`${pendingInvoices.length} outstanding`} tone={pendingInvoices.some(isOverdueInvoice) ? "danger" : "default"} /> : null}
      </div>
      <div className="overview-columns overview-columns-client">
        <Panel title="Task progress" detail="Status of work across your account">
          <div className="client-task-progress">
            {statuses.map((status, index) => <div key={status}><span>{status}</span><strong>{counts[index]}</strong></div>)}
          </div>
          <div className="progress-track" role="progressbar" aria-label="Completed tasks" aria-valuenow={completion} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${completion}%` }} /></div>
        </Panel>
        <Panel title="Next deadlines" detail="Upcoming tasks and due dates" action={<button type="button" className="inline-action" onClick={() => onNavigate("task")}>All tasks</button>}>
          {nextTasks.length ? <div className="overview-record-list">{nextTasks.map((record) => <RecordLine key={record.id} record={record} onOpen={onOpenRecord} />)}</div> : <EmptyState title="No upcoming deadlines" description="Your next due dates will appear here." />}
        </Panel>
        <Panel title="Campaign performance" detail="Latest reported results">
          {recentCampaigns.length ? <div className="campaign-performance-list">{recentCampaigns.map((record) => {
            const impressions = Number(recordText(record, "impressions") || 0)
            const clicks = Number(recordText(record, "clicks") || 0)
            const results = Number(recordText(record, "results") || 0)
            const ctr = impressions ? (clicks / impressions * 100).toFixed(2) : "0.00"
            // Spend is only sent to clients when an admin shares the budget for this campaign.
            const spend = record.data.spend === undefined ? null : Number(recordText(record, "spend") || 0)
            return <button type="button" className="campaign-performance-row" key={record.id} onClick={() => onOpenRecord(record)}><span><strong>{record.name}</strong><small>{recordText(record, "platform") || "Campaign"} · {rowStatus(record)}</small></span><span><b>{impressions.toLocaleString()}</b><small>Impressions</small></span><span><b>{clicks.toLocaleString()}</b><small>Clicks</small></span><span><b>{results.toLocaleString()}</b><small>Results</small></span><span><b>{ctr}%</b><small>CTR</small></span>{spend !== null && results ? <span><b>PKR {Math.round(spend / results).toLocaleString()}</b><small>Cost / result</small></span> : null}</button>
          })}</div> : <EmptyState title="No campaign results yet" description="When campaigns report results they will show here." />}
        </Panel>
        <Panel title="Latest creative & assets" detail="Recent materials shared with your team" action={<button type="button" className="inline-action" onClick={() => onNavigate("creatives-assets")}>View all</button>}>
          {creatives.length + assets.length ? <div className="overview-record-list">{[...creatives, ...assets].slice(0, 5).map((record) => <RecordLine key={record.id} record={record} onOpen={onOpenRecord} />)}</div> : <EmptyState title="No creative files yet" description="Shared creatives and business assets will appear here." />}
        </Panel>
        {canBilling ? <Panel title="Invoice summary" detail="Current balance and recent invoices">
          {invoices.length ? <div className="overview-record-list">{invoices.slice(0, 4).map((record) => <RecordLine key={record.id} record={record} onOpen={onOpenRecord} supporting={cash(invoiceBalance(record, payments), record.data.currency)} />)}</div> : <EmptyState title="No invoices" description="Your invoices will appear here when issued." />}
        </Panel> : null}
      </div>
      </>}
    </div>
  )
}

export function Overview({ state, onNavigate, onOpenRecord, onOpenClientMeetings, onRequestTask }: OverviewProps) {
  if (state.user.role === "client") return <ClientOverview state={state} onNavigate={onNavigate} onOpenRecord={onOpenRecord} onOpenClientMeetings={onOpenClientMeetings} onRequestTask={onRequestTask} />
  if (isTeamRole(state.user.role)) return <TeamOverview state={state} onNavigate={onNavigate} onOpenRecord={onOpenRecord} onOpenClientMeetings={onOpenClientMeetings} />
  return <OwnerOverview state={state} onNavigate={onNavigate} onOpenRecord={onOpenRecord} onOpenClientMeetings={onOpenClientMeetings} />
}
