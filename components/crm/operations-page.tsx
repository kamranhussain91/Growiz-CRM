"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { ArrowDown, ArrowUp, Gauge, HeartPulse, ListChecks, PackageCheck, Play, Plus, RefreshCw, Trash2, Users, Wallet, Workflow, X } from "lucide-react"
import type { CrmState } from "./types"
import { crmAction, refreshCrm } from "./client-api"
import { confirmAction } from "./confirm-dialog"
import { showToast } from "./feedback"
import { EmptyState, PageHeader, StatCard } from "./design-system"
import { roleLabel } from "./roles"
import { DeliverablesPanel } from "./deliverables"
import "./leads.css"
import "./portal.css"

type HealthPart = { key: string; label: string; score: number; max: number; detail: string; reason?: string }
type Health = { client: string; name: string; score: number; grade: "Healthy" | "Watch" | "At risk"; parts: HealthPart[]; reasons: string[]; at: number; previousScore?: number | null }
type Person = { email: string; name: string; role: string; weeklyHours: number; hourlyCost: number; accessUntil: number; clients: number; open: number; overdue: number; dueThisWeek: number; hoursThisWeek: number; avgWeeklyHours: number; utilisation: number; status: string }
type ProfitRow = { client: string; name: string; status: string; fee: number; invoiced: number; received: number; expenses: number; hours: number; labour: number; profit: number; margin: number | null; perHour: number | null }
type Step = { id: string; day: number; role: string; title: string; type: string; notes: string; priority: string }
type WorkflowT = { id: string; version: number; name: string; trigger: string; description: string; active: boolean; clientIds: string[]; steps: Step[] }
type Tab = "health" | "workload" | "profit" | "deliverables" | "workflows"

const pkr = (value: number) => `PKR ${Math.round(value).toLocaleString("en")}`
const monthNow = () => { const d = new Date(Date.now() + 5 * 3600000); return d.toISOString().slice(0, 7) }
const monthOptions = () => Array.from({ length: 12 }, (_, index) => { const d = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - index, 1)); return d.toISOString().slice(0, 7) })
const monthName = (key: string) => new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`))
const TRIGGER_LABEL: Record<string, string> = { manual: "Run by hand", onboarding: "When a client is won", monthly: "Every month (1st)", trial: "When a free trial starts" }
const ROLE_OPTIONS = ["account_manager", "marketer", "content_manager", "designer", "video_editor", "team", "admin"]

export function OperationsPage({ state, onOpenClient }: { state: CrmState; onOpenClient: (id: string) => void }) {
  const [tab, setTab] = useState<Tab>("health")
  const tabs: Array<[Tab, string, typeof Gauge]> = [["health", "Client health", HeartPulse], ["workload", "Team workload", Users], ["profit", "Profitability", Wallet], ["deliverables", "Deliverables", PackageCheck], ["workflows", "Workflows", Workflow]]
  return <div className="portal-page operations-page">
    <PageHeader eyebrow="GROWIZ MEDIA / OPERATIONS" title="Agency operations" description="Client health, team capacity, real profit per client, monthly deliverables and the workflows that create your team's tasks." />
    <nav className="portal-tabs" aria-label="Operations sections">{tabs.map(([id, label, Icon]) => <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}><Icon aria-hidden="true" />{label}</button>)}</nav>
    {tab === "health" ? <HealthTab onOpenClient={onOpenClient} /> : tab === "workload" ? <WorkloadTab /> : tab === "profit" ? <ProfitTab onOpenClient={onOpenClient} /> : tab === "deliverables" ? <DeliverablesPanel state={state} mode="admin" onOpenClient={onOpenClient} /> : <WorkflowsTab state={state} />}
  </div>
}

// ---------- Client health ----------
function HealthTab({ onOpenClient }: { onOpenClient: (id: string) => void }) {
  const [rows, setRows] = useState<Health[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState("")
  const load = useCallback(async (refresh = false) => {
    setBusy(true)
    try { setRows((await crmAction<{ clients: Health[] }>({ action: refresh ? "healthRefresh" : "healthList" })).clients); if (refresh) { showToast("Health scores recalculated."); void refreshCrm() } }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "Health scores could not be loaded.") }
    finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])
  if (!rows) return <div className="leads-skeleton" aria-busy="true"><span /><span /><span /></div>
  const count = (grade: string) => rows.filter((row) => row.grade === grade).length
  return <>
    <div className="stat-grid portal-stat-row">
      <StatCard label="At risk" value={count("At risk")} detail="Score below 50 · task created for the account manager" tone={count("At risk") ? "danger" : "default"} />
      <StatCard label="Watch" value={count("Watch")} detail="Score 50–74" tone={count("Watch") ? "warning" : "default"} />
      <StatCard label="Healthy" value={count("Healthy")} detail="Score 75+" tone="success" />
      <StatCard label="Average score" value={rows.length ? Math.round(rows.reduce((sum, row) => sum + row.score, 0) / rows.length) : 0} detail={`${rows.length} active and onboarding clients`} />
    </div>
    <section className="overview-panel">
      <div className="overview-panel-heading"><div><h2>Clients by health</h2><p>Lead quality, cost per lead vs target, payments, request response, last contact and delivery. Updated daily.</p></div><button className="button-secondary" type="button" disabled={busy} onClick={() => void load(true)}><RefreshCw aria-hidden="true" /> {busy ? "Calculating…" : "Recalculate"}</button></div>
      {rows.length ? <ul className="health-list">{rows.map((row) => <li key={row.client} className={open === row.client ? "is-open" : ""}>
        <button type="button" className="health-row" aria-expanded={open === row.client} onClick={() => setOpen(open === row.client ? "" : row.client)}>
          <span className={`health-score is-${row.grade.replace(" ", "-").toLowerCase()}`}><b>{row.score}</b><small>/100</small></span>
          <span className="request-main"><strong>{row.name}</strong><small>{row.reasons.length ? row.reasons.join(" · ") : "No issues found"}</small></span>
          {row.previousScore !== null && row.previousScore !== undefined && row.previousScore !== row.score ? <span className={`health-trend ${row.score > row.previousScore ? "is-up" : "is-down"}`}>{row.score > row.previousScore ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" />}{Math.abs(row.score - row.previousScore)}</span> : null}
          <span className={`health-grade is-${row.grade.replace(" ", "-").toLowerCase()}`}>{row.grade}</span>
        </button>
        {open === row.client ? <div className="health-detail">
          {row.parts.map((part) => <div key={part.key}><span>{part.label}</span><span className="health-bar"><span style={{ width: `${part.max ? part.score / part.max * 100 : 0}%` }} /></span><b>{part.score}/{part.max}</b><small>{part.detail}</small></div>)}
          <button type="button" className="inline-action" onClick={() => onOpenClient(row.client)}>Open client</button>
        </div> : null}
      </li>)}</ul> : <EmptyState title="No active clients" description="Health scores appear for Active and Onboarding clients." />}
    </section>
  </>
}

// ---------- Workload ----------
function WorkloadTab() {
  const [data, setData] = useState<{ weekStart: string; people: Person[] } | null>(null)
  useEffect(() => { void crmAction<{ weekStart: string; people: Person[] }>({ action: "workloadSummary" }).then(setData).catch((reason) => showToast(reason instanceof Error ? reason.message : "Workload could not be loaded.")) }, [])
  if (!data) return <div className="leads-skeleton" aria-busy="true"><span /><span /><span /></div>
  const people = data.people
  return <>
    <div className="stat-grid portal-stat-row">
      <StatCard label="Overloaded" value={people.filter((p) => p.status === "Overloaded").length} detail="Over capacity, 20+ open or 5+ overdue" tone={people.some((p) => p.status === "Overloaded") ? "danger" : "default"} />
      <StatCard label="Has capacity" value={people.filter((p) => p.status === "Has capacity").length} detail="Can take more work" tone="success" />
      <StatCard label="Hours logged this week" value={Math.round(people.reduce((sum, p) => sum + p.hoursThisWeek, 0) * 10) / 10} detail={`Week starting ${data.weekStart}`} />
      <StatCard label="Overdue tasks" value={people.reduce((sum, p) => sum + p.overdue, 0)} detail="Across the team" tone={people.some((p) => p.overdue) ? "warning" : "default"} />
    </div>
    <section className="overview-panel">
      <div className="overview-panel-heading"><div><h2>Team capacity</h2><p>Open tasks and hours logged this week against each person&apos;s available hours. Set hours and cost per hour in People &amp; Access.</p></div></div>
      <div className="report-table-wrap"><table className="report-table ops-table"><thead><tr><th>Person</th><th>Clients</th><th>Open</th><th>Due this week</th><th>Overdue</th><th>Hours this week</th><th>Capacity used</th><th>Status</th></tr></thead>
        <tbody>{people.map((p) => <tr key={p.email}><td><strong>{p.name}</strong><small>{roleLabel(p.role)}{p.accessUntil ? ` · access until ${new Date(p.accessUntil).toLocaleDateString()}` : ""}</small></td><td>{p.clients || "All"}</td><td>{p.open}</td><td>{p.dueThisWeek}</td><td className={p.overdue ? "is-bad" : ""}>{p.overdue}</td><td>{p.hoursThisWeek} / {p.weeklyHours}h</td><td><span className="ops-meter"><span style={{ width: `${Math.min(100, p.utilisation)}%` }} className={p.utilisation > 100 ? "is-over" : ""} /></span>{p.utilisation}%</td><td><span className={`ops-status is-${p.status.replace(/\s/g, "-").toLowerCase()}`}>{p.status}</span></td></tr>)}</tbody>
      </table></div>
    </section>
  </>
}

// ---------- Profitability ----------
function ProfitTab({ onOpenClient }: { onOpenClient: (id: string) => void }) {
  const [month, setMonth] = useState(monthNow())
  const [data, setData] = useState<{ clients: ProfitRow[]; missingCost: string[]; totals: { received: number; expenses: number; labour: number; profit: number; hours: number } } | null>(null)
  useEffect(() => { setData(null); void crmAction<NonNullable<typeof data>>({ action: "profitSummary", month }).then(setData).catch((reason) => showToast(reason instanceof Error ? reason.message : "Profitability could not be loaded.")) }, [month])
  return <>
    <div className="portal-toolbar-right ops-month"><select className="portal-select" aria-label="Month" value={month} onChange={(event) => setMonth(event.target.value)}>{monthOptions().map((key) => <option key={key} value={key}>{monthName(key)}</option>)}</select></div>
    {!data ? <div className="leads-skeleton" aria-busy="true"><span /><span /><span /></div> : <>
      <div className="stat-grid portal-stat-row">
        <StatCard label="Received" value={pkr(data.totals.received)} detail="Client payments (PKR)" />
        <StatCard label="Team time cost" value={pkr(data.totals.labour)} detail={`${Math.round(data.totals.hours * 10) / 10} hours logged`} />
        <StatCard label="Client expenses" value={pkr(data.totals.expenses)} detail="Linked to clients" />
        <StatCard label="Profit" value={pkr(data.totals.profit)} detail={data.totals.received ? `${Math.round(data.totals.profit / data.totals.received * 100)}% margin` : "—"} tone={data.totals.profit < 0 ? "danger" : "success"} />
      </div>
      {data.missingCost.length ? <p className="report-banner is-warning">No cost per hour set for {data.missingCost.join(", ")}. Their hours count as PKR 0; set it in People &amp; Access.</p> : null}
      <section className="overview-panel">
        <div className="overview-panel-heading"><div><h2>Profit per client · {monthName(month)}</h2><p>Payments received − linked expenses − team hours × cost per hour.</p></div></div>
        {data.clients.length ? <div className="report-table-wrap"><table className="report-table ops-table"><thead><tr><th>Client</th><th>Monthly fee</th><th>Received</th><th>Expenses</th><th>Hours</th><th>Time cost</th><th>Profit</th><th>Margin</th><th>Earned / hour</th></tr></thead>
          <tbody>{data.clients.map((row) => <tr key={row.client}><td><button type="button" className="inline-action" onClick={() => onOpenClient(row.client)}>{row.name}</button></td><td>{row.fee ? pkr(row.fee) : "—"}</td><td>{pkr(row.received)}</td><td>{pkr(row.expenses)}</td><td>{row.hours}</td><td>{pkr(row.labour)}</td><td className={row.profit < 0 ? "is-bad" : "is-good"}><strong>{pkr(row.profit)}</strong></td><td>{row.margin === null ? "—" : `${row.margin}%`}</td><td>{row.perHour === null ? "—" : pkr(row.perHour)}</td></tr>)}</tbody>
        </table></div> : <EmptyState title="Nothing recorded this month" description="Payments, linked expenses and logged hours appear here." />}
      </section>
    </>}
  </>
}

// ---------- Workflows ----------
function WorkflowsTab({ state }: { state: CrmState }) {
  const [list, setList] = useState<WorkflowT[] | null>(null)
  const [editing, setEditing] = useState<WorkflowT | "new" | null>(null)
  const [running, setRunning] = useState<WorkflowT | null>(null)
  const load = useCallback(async () => { try { setList((await crmAction<{ workflows: WorkflowT[] }>({ action: "workflowsList" })).workflows) } catch (reason) { showToast(reason instanceof Error ? reason.message : "Workflows could not be loaded.") } }, [])
  useEffect(() => { void load() }, [load])
  if (editing) return <WorkflowEditor state={state} workflow={editing === "new" ? null : editing} onBack={() => setEditing(null)} onSaved={() => { setEditing(null); void load() }} />
  return <section className="overview-panel">
    <div className="overview-panel-heading portal-toolbar"><div><h2>Workflow templates</h2><p>Each template creates tasks for the right person on the client&apos;s team (by role). Monthly templates run by themselves on the 1st.</p></div><button className="button-primary" type="button" onClick={() => setEditing("new")}><Plus aria-hidden="true" /> New workflow</button></div>
    {!list ? <div className="leads-skeleton" aria-busy="true"><span /><span /></div> : <ul className="report-list">{list.map((workflow) => <li key={workflow.id}><div className="workflow-row">
      <span className="report-list-icon"><ListChecks aria-hidden="true" /></span>
      <span className="request-main"><strong>{workflow.name}{workflow.active ? "" : " (off)"}</strong><small>{TRIGGER_LABEL[workflow.trigger]} · {workflow.steps.length} tasks{workflow.description ? ` · ${workflow.description}` : ""}</small></span>
      <button className="button-secondary" type="button" onClick={() => setRunning(workflow)}><Play aria-hidden="true" /> Run for a client</button>
      <button className="button-secondary" type="button" onClick={() => setEditing(workflow)}>Edit</button>
    </div></li>)}</ul>}
    {running ? <RunDialog state={state} workflow={running} onClose={() => setRunning(null)} /> : null}
  </section>
}

function RunDialog({ state, workflow, onClose }: { state: CrmState; workflow: WorkflowT; onClose: () => void }) {
  const clients = state.records.filter((record) => record.kind === "client").sort((a, b) => a.name.localeCompare(b.name))
  const [client, setClient] = useState(clients[0]?.id || "")
  const [start, setStart] = useState(new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10))
  const [busy, setBusy] = useState(false)
  async function run() {
    setBusy(true)
    try { const result = await crmAction<{ created: number }>({ action: "workflowRun", id: workflow.id, client, startDate: start }); showToast(`${result.created} tasks created.`); await refreshCrm(); onClose() }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "The workflow could not run.") }
    finally { setBusy(false) }
  }
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <div className="lead-modal" role="dialog" aria-modal="true" aria-labelledby="run-title">
      <div className="lead-modal-head"><h2 id="run-title">Run “{workflow.name}”</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button></div>
      <p className="lead-modal-note">Creates {workflow.steps.length} tasks, each assigned to the person with that role on the client&apos;s team. Due dates count from the start date.</p>
      <div className="lead-edit-grid"><label>Client<select value={client} onChange={(event) => setClient(event.target.value)}>{clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Start date<input type="date" value={start} onChange={(event) => setStart(event.target.value)} /></label></div>
      <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={onClose}>Cancel</button><button className="button-primary" type="button" disabled={busy || !client} onClick={() => void run()}>{busy ? "Creating…" : "Create tasks"}</button></div>
    </div>
  </div>
}

function WorkflowEditor({ state, workflow, onBack, onSaved }: { state: CrmState; workflow: WorkflowT | null; onBack: () => void; onSaved: () => void }) {
  const clients = useMemo(() => state.records.filter((record) => record.kind === "client").sort((a, b) => a.name.localeCompare(b.name)), [state.records])
  const [form, setForm] = useState({ name: workflow?.name || "", trigger: workflow?.trigger || "manual", description: workflow?.description || "", active: workflow?.active !== false, clientIds: workflow?.clientIds || [], steps: workflow?.steps.length ? workflow.steps : [{ id: crypto.randomUUID(), day: 0, role: "account_manager", title: "", type: "Strategy", notes: "", priority: "Medium" }] })
  const [busy, setBusy] = useState(false)
  const setStep = (index: number, patch: Partial<Step>) => setForm({ ...form, steps: form.steps.map((item, i) => i === index ? { ...item, ...patch } : item) })
  async function save() {
    setBusy(true)
    try { await crmAction({ action: "workflowSave", ...(workflow ? { id: workflow.id, version: workflow.version } : {}), ...form }); showToast("Workflow saved."); onSaved() }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "The workflow could not be saved.") }
    finally { setBusy(false) }
  }
  async function remove() {
    if (!workflow || !await confirmAction({ title: `Delete ${workflow.name}?`, message: "Tasks it already created stay.", confirmLabel: "Delete", tone: "danger" })) return
    await crmAction({ action: "workflowDelete", id: workflow.id }); showToast("Workflow deleted."); onSaved()
  }
  return <div className="doc-view">
    <div className="report-toolbar"><button className="button-secondary" type="button" onClick={onBack}>Back to workflows</button><span className="portal-foot-spacer" /><button className="button-primary" type="button" disabled={busy || !form.name.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save workflow"}</button></div>
    <section className="overview-panel"><div className="lead-edit-grid">
      <label>Name<input value={form.name} maxLength={120} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      <label>Runs<select value={form.trigger} onChange={(event) => setForm({ ...form, trigger: event.target.value })}>{Object.entries(TRIGGER_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label className="is-full">Description<input value={form.description} maxLength={300} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
      {form.trigger === "monthly" ? <label className="is-full">Clients<select multiple value={form.clientIds} onChange={(event) => setForm({ ...form, clientIds: Array.from(event.target.selectedOptions, (option) => option.value) })} style={{ minHeight: 90 }}>{clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><small>None selected = every Active client.</small></label> : null}
      <label className="sign-agree is-full"><input type="checkbox" checked={form.active} onChange={(event) => setForm({ ...form, active: event.target.checked })} /> Active</label>
    </div></section>
    <section className="overview-panel"><div className="overview-panel-heading"><div><h2>Tasks</h2><p>Day 0 is the start date (or the 1st for monthly workflows). The role decides who on the client&apos;s team gets the task.</p></div></div>
      <div className="workflow-steps">{form.steps.map((item, index) => <div key={item.id} className="workflow-step">
        <label>Day<input type="number" min={0} max={90} value={item.day} onChange={(event) => setStep(index, { day: Number(event.target.value) })} /></label>
        <label className="is-grow">Task<input value={item.title} maxLength={180} placeholder="What needs doing" onChange={(event) => setStep(index, { title: event.target.value })} /></label>
        <label>Role<select value={item.role} onChange={(event) => setStep(index, { role: event.target.value })}>{ROLE_OPTIONS.map((role) => <option key={role} value={role}>{role === "admin" ? "Admin backlog" : roleLabel(role)}</option>)}</select></label>
        <label>Priority<select value={item.priority} onChange={(event) => setStep(index, { priority: event.target.value })}>{["Low", "Medium", "High", "Urgent"].map((p) => <option key={p}>{p}</option>)}</select></label>
        <button type="button" className="icon-button" aria-label="Remove task" disabled={form.steps.length < 2} onClick={() => setForm({ ...form, steps: form.steps.filter((_, i) => i !== index) })}><Trash2 aria-hidden="true" /></button>
        <label className="is-full">Checklist / notes<textarea rows={2} maxLength={2000} value={item.notes} onChange={(event) => setStep(index, { notes: event.target.value })} /></label>
      </div>)}
        <button type="button" className="button-secondary" onClick={() => setForm({ ...form, steps: [...form.steps, { id: crypto.randomUUID(), day: 0, role: "account_manager", title: "", type: "Strategy", notes: "", priority: "Medium" }] })}><Plus aria-hidden="true" /> Add task</button>
      </div>
    </section>
    {workflow ? <div className="report-danger"><button className="finance-danger-button" type="button" onClick={() => void remove()}><Trash2 aria-hidden="true" /> Delete workflow</button></div> : null}
  </div>
}
