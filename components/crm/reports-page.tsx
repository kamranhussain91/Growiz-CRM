"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { ArrowLeft, Download, FileChartColumn, Plus, RefreshCw, Send, Trash2, X } from "lucide-react"
import type { CrmState } from "./types"
import { crmAction } from "./client-api"
import { confirmAction } from "./confirm-dialog"
import { showToast } from "./feedback"
import { EmptyState, PageHeader, StatCard } from "./design-system"
import { isAdminRole } from "./roles"
import { downloadReport } from "@/public/document-pdf.mjs"
import "./leads.css"
import "./portal.css"

type Kpis = { leads: number; qualified: number; won: number; spend: number | null; cpl: number | null; cpql: number | null; postsPublished: number; tasksCompleted: number }
type Sections = { summary: string; explanation: string; insights: string; impact: string; nextPlan: string[] }
export type Report = {
  id: string; version: number; client: string; clientName: string; name: string; month: string; label: string; reportVersion: number
  status: "Draft" | "Sent" | "Replaced"; sentAt: number; sentByName: string; updatedAt: number; sections: Sections; kpis: Kpis; spendShared: boolean
  overrides?: Partial<Record<keyof Kpis, number>>; editedKeys?: string[]
  metrics: {
    month: string; prevMonth: string
    leads: { total: number; qualified: number; won: number; wonByCurrency: Record<string, number> }; prevLeads: { total: number; qualified: number; won: number }
    spend: { currency: string; total: number; impressions: number; reach: number; clicks: number } | null; prevSpend: { currency: string; total: number } | null
    campaigns: Array<{ name: string; spend?: number; impressions: number; clicks: number; results: number }>
    tasksCompleted: Array<{ name: string; date: string }>; creatives: Array<{ name: string; status: string }>; posts: Array<{ name: string; platform: string; date: string; link: string }>
  }
}
const KPI_FIELDS: Array<[keyof Kpis, string, boolean]> = [["leads", "Leads", false], ["qualified", "Qualified leads", false], ["won", "Deals won", false], ["spend", "Ad spend", true], ["cpl", "Cost per lead", true], ["cpql", "Cost per qualified lead", true], ["postsPublished", "Posts published", false], ["tasksCompleted", "Tasks completed", false]]
const fmt = (value: number | null | undefined) => value === null || value === undefined ? "–" : Math.round(value).toLocaleString("en")
const sentDate = (ms: number) => ms ? new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" }).format(new Date(ms)) : ""
const change = (now: number, before: number) => before ? Math.round((now - before) / before * 100) : null

export function ReportsPage({ state }: { state: CrmState }) {
  const admin = isAdminRole(state.user.role)
  const [reports, setReports] = useState<Report[] | null>(null)
  const [clients, setClients] = useState<Array<{ id: string; name: string }>>([])
  const [error, setError] = useState("")
  const [openId, setOpenId] = useState("")
  const [filter, setFilter] = useState<"Draft" | "Sent" | "all">(admin ? "Draft" : "all")
  const [client, setClient] = useState("")
  const [creating, setCreating] = useState(false)
  const load = useCallback(async (ensure = true) => {
    try { const result = await crmAction<{ reports: Report[]; clients?: Array<{ id: string; name: string }> }>({ action: "reportsList", ensure }); setReports(result.reports); setClients(result.clients || []); setError("") }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Reports could not be loaded.") }
  }, [])
  useEffect(() => { void load() }, [load])
  const replace = (report: Report) => setReports((current) => current ? (current.some((item) => item.id === report.id) ? current.map((item) => item.id === report.id ? report : item) : [report, ...current]) : [report])
  const scoped = useMemo(() => (reports || []).filter((report) => !client || report.client === client), [reports, client])
  const list = scoped.filter((report) => filter === "all" || report.status === filter)
  const open = reports?.find((report) => report.id === openId) || null

  if (open) return <ReportView key={open.id} report={open} admin={admin} onBack={() => { setOpenId(""); void load(false) }} onChange={replace} onOpen={setOpenId} onDeleted={() => { setOpenId(""); void load(false) }} />
  if (error && !reports) return <div className="portal-page"><PageHeader eyebrow="REPORTS" title="Reports" /><EmptyState title="Reports could not be loaded" description={error} action={<button className="button-primary" type="button" onClick={() => void load()}>Try again</button>} /></div>

  return <div className="portal-page reports-page">
    <PageHeader eyebrow={admin ? "CLIENT REPORTING" : "REPORTS"} title="Monthly reports" description={admin ? "A draft is prepared for every active client on the 1st. Review it, edit anything, then send it to the client." : "Your monthly performance reports from Growiz Media: results, what they mean, and the plan for next month."}
      actions={admin ? <button className="button-primary" type="button" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> New report</button> : null} />
    {admin ? <div className="stat-grid portal-stat-row">
      <StatCard label="Drafts to review" value={scoped.filter((report) => report.status === "Draft").length} detail="Edit and send" tone={scoped.some((report) => report.status === "Draft") ? "warning" : "default"} onClick={() => setFilter("Draft")} />
      <StatCard label="Sent" value={scoped.filter((report) => report.status === "Sent").length} detail="Visible to clients" tone="success" onClick={() => setFilter("Sent")} />
      <StatCard label="All reports" value={scoped.length} detail="Including replaced versions" onClick={() => setFilter("all")} />
    </div> : null}
    <section className="overview-panel">
      {admin ? <div className="overview-panel-heading portal-toolbar">
        <div className="portal-segmented" role="group" aria-label="Filter reports">{(["Draft", "Sent", "all"] as const).map((key) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{key === "all" ? "All" : key === "Draft" ? "Drafts" : "Sent"}</button>)}</div>
        {clients.length > 1 ? <select className="portal-select" aria-label="Client" value={client} onChange={(event) => setClient(event.target.value)}><option value="">All clients</option>{clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
      </div> : null}
      {!reports ? <div className="leads-skeleton" aria-busy="true"><span /><span /><span /></div> : list.length ? <ul className="report-list">{list.map((report) => {
        const leadChange = change(report.kpis.leads, report.metrics.prevLeads.total)
        return <li key={report.id}><button type="button" onClick={() => setOpenId(report.id)}>
          <span className="report-list-icon"><FileChartColumn aria-hidden="true" /></span>
          <span className="request-main"><strong>{admin ? `${report.clientName} · ` : ""}{report.label}{report.reportVersion > 1 ? ` (v${report.reportVersion})` : ""}</strong><small>{report.kpis.leads} leads{leadChange !== null ? ` (${leadChange >= 0 ? "+" : ""}${leadChange}%)` : ""} · {report.kpis.qualified} qualified · {report.kpis.won} won{report.status === "Sent" ? ` · sent ${sentDate(report.sentAt)}` : ""}</small></span>
          {admin ? <span className={`report-status is-${report.status.toLowerCase()}`}>{report.status}</span> : <span className="inline-action">Open report</span>}
        </button></li>
      })}</ul> : <EmptyState title={admin ? (filter === "Draft" ? "No drafts waiting" : "No reports yet") : "No reports yet"} description={admin ? "Drafts for last month appear here on the 1st, or create one with New report." : "Your first monthly report will appear here once the Growiz team sends it."} />}
    </section>
    {creating ? <NewReportDialog clients={clients} onClose={() => setCreating(false)} onCreated={(report) => { setCreating(false); replace(report); setOpenId(report.id) }} /> : null}
  </div>
}

function NewReportDialog({ clients, onClose, onCreated }: { clients: Array<{ id: string; name: string }>; onClose: () => void; onCreated: (report: Report) => void }) {
  const months = useMemo(() => Array.from({ length: 12 }, (_, index) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - index); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` }), [])
  const [client, setClient] = useState(clients[0]?.id || "")
  const [month, setMonth] = useState(months[1])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function create() {
    setBusy(true); setError("")
    try { onCreated((await crmAction<{ report: Report }>({ action: "reportCreate", client, month })).report) }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The report could not be created.") }
    finally { setBusy(false) }
  }
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <div className="lead-modal" role="dialog" aria-modal="true" aria-labelledby="new-report-title">
      <div className="lead-modal-head"><h2 id="new-report-title">New report</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button></div>
      <p className="lead-modal-note">The CRM fills in leads, results, spend and work delivered for the month. You review and edit it before sending.</p>
      <div className="lead-edit-grid">
        <label>Client<select value={client} onChange={(event) => setClient(event.target.value)}>{clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Month<select value={month} onChange={(event) => setMonth(event.target.value)}>{months.map((key) => { const [y, m] = key.split("-").map(Number); return <option key={key} value={key}>{new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)))}</option> })}</select></label>
      </div>
      {error ? <p className="lead-modal-error" role="alert">{error}</p> : null}
      <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={onClose}>Cancel</button><button className="button-primary" type="button" disabled={busy || !client} onClick={() => void create()}>{busy ? "Preparing…" : "Create draft"}</button></div>
    </div>
  </div>
}

function ReportView({ report, admin, onBack, onChange, onOpen, onDeleted }: { report: Report; admin: boolean; onBack: () => void; onChange: (report: Report) => void; onOpen: (id: string) => void; onDeleted: () => void }) {
  const editable = admin && report.status === "Draft"
  const [sections, setSections] = useState<Sections>({ ...report.sections, nextPlan: report.sections.nextPlan?.length ? report.sections.nextPlan : ["", "", ""] })
  const [overrides, setOverrides] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(report.overrides || {}).map(([key, value]) => [key, String(value)])))
  const [busy, setBusy] = useState("")
  const [dirty, setDirty] = useState(false)
  const setSection = (key: keyof Sections, value: string | string[]) => { setSections((current) => ({ ...current, [key]: value })); setDirty(true) }
  const cur = report.metrics.spend?.currency || "PKR"
  const showSpend = admin || report.spendShared

  async function save(silent = false) {
    setBusy("save")
    try { const result = await crmAction<{ report: Report }>({ action: "reportSave", id: report.id, version: report.version, sections, overrides }); onChange(result.report); setDirty(false); if (!silent) showToast("Report saved."); return result.report }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "The report could not be saved."); return null }
    finally { setBusy("") }
  }
  async function refresh() {
    let version = report.version
    if (dirty) { const saved = await save(true); if (!saved) return; version = saved.version }
    const reset = await confirmAction({ title: "Refresh the numbers?", message: "Leads, spend, posts and work delivered are recalculated for the month. Your written sections stay as they are.", confirmLabel: "Refresh numbers" })
    if (!reset) return
    setBusy("refresh")
    try { const result = await crmAction<{ report: Report }>({ action: "reportRefresh", id: report.id, version }); onChange(result.report); showToast("Numbers refreshed.") }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not refresh.") }
    finally { setBusy("") }
  }
  async function send() {
    let current = report
    if (dirty) { const saved = await save(true); if (!saved) return; current = saved }
    if (!await confirmAction({ title: `Send the ${report.label} report to ${report.clientName}?`, message: "The client sees it in their portal and gets a notification. After sending it is locked; corrections go out as a new version.", confirmLabel: "Send report" })) return
    setBusy("send")
    try { const result = await crmAction<{ report: Report }>({ action: "reportSend", id: current.id, version: current.version }); onChange(result.report); showToast("Report sent to the client.") }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "The report could not be sent.") }
    finally { setBusy("") }
  }
  async function revise() {
    setBusy("revise")
    try { const result = await crmAction<{ report: Report }>({ action: "reportRevise", id: report.id }); onChange(result.report); onOpen(result.report.id); showToast("Corrected draft created.") }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not create a new version.") }
    finally { setBusy("") }
  }
  async function remove() {
    if (!await confirmAction({ title: "Delete this draft?", message: "The draft is removed. You can create it again from New report.", confirmLabel: "Delete", tone: "danger" })) return
    try { await crmAction({ action: "reportDelete", id: report.id }); showToast("Draft deleted."); onDeleted() } catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not delete.") }
  }
  async function pdf() {
    setBusy("pdf")
    try { await downloadReport({ ...report, sections: editable ? sections : report.sections }) } catch (reason) { showToast(reason instanceof Error ? reason.message : "The PDF could not be created.") } finally { setBusy("") }
  }

  const kpiValue = (key: keyof Kpis) => report.kpis[key]
  const leadChange = change(report.kpis.leads, report.metrics.prevLeads.total)
  const planLines = (editable ? sections.nextPlan : report.sections.nextPlan || []).filter((line) => editable || String(line || "").trim())

  return <div className="portal-page report-view">
    <div className="report-toolbar">
      <button className="button-secondary" type="button" onClick={() => { if (!dirty || window.confirm("Leave without saving your changes?")) onBack() }}><ArrowLeft aria-hidden="true" /> All reports</button>
      <span className="portal-foot-spacer" />
      {admin ? <span className={`report-status is-${report.status.toLowerCase()}`}>{report.status}{report.reportVersion > 1 ? ` · v${report.reportVersion}` : ""}</span> : null}
      <button className="button-secondary" type="button" disabled={busy === "pdf"} onClick={() => void pdf()}><Download aria-hidden="true" /> {busy === "pdf" ? "Preparing…" : "Download PDF"}</button>
      {editable ? <>
        <button className="button-secondary" type="button" disabled={Boolean(busy)} onClick={() => void refresh()}><RefreshCw aria-hidden="true" /> Refresh numbers</button>
        <button className="button-secondary" type="button" disabled={Boolean(busy) || !dirty} onClick={() => void save()}>{busy === "save" ? "Saving…" : dirty ? "Save" : "Saved"}</button>
        <button className="button-primary" type="button" disabled={Boolean(busy)} onClick={() => void send()}><Send aria-hidden="true" /> Send to client</button>
      </> : admin && report.status === "Sent" ? <button className="button-secondary" type="button" disabled={Boolean(busy)} onClick={() => void revise()}>Create corrected version</button> : null}
    </div>
    {admin && report.status === "Sent" ? <p className="report-banner">Sent to {report.clientName} on {sentDate(report.sentAt)} by {report.sentByName}. This version is locked.</p> : null}
    {admin && report.status === "Replaced" ? <p className="report-banner">This version was replaced by a corrected one. The client sees the latest version only.</p> : null}
    {editable && !report.spendShared ? <p className="report-banner is-muted">Spend is not shared with this client: ad spend and cost per lead are hidden from the client&apos;s copy of this report.</p> : null}

    <article className="report-paper">
      <header className="report-paper-head"><img src="/growiz-logo-dark.png" alt="Growiz Media" width="150" height="36" /><div><p>MONTHLY REPORT</p><h1>{report.clientName}</h1><p>{report.label}</p></div></header>

      <section><h2>Executive summary</h2>{editable ? <textarea className="report-input is-lead" rows={4} maxLength={4000} value={sections.summary} onChange={(event) => setSection("summary", event.target.value)} /> : <p className="report-lead">{report.sections.summary}</p>}</section>

      <section><h2>Key results</h2>
        <div className="report-kpis">{KPI_FIELDS.filter(([key, , money]) => !money || (showSpend && (editable || kpiValue(key) !== null))).map(([key, label, money]) => {
          const edited = report.editedKeys?.includes(key)
          return <div key={key} className={edited ? "is-edited" : ""}>
            <span>{label}{edited && admin ? <em title="Edited by you; the client does not see this mark">edited</em> : null}</span>
            {editable ? <input inputMode="decimal" aria-label={label} value={overrides[key] ?? ""} placeholder={fmt(kpiValue(key))} onChange={(event) => { setOverrides((current) => ({ ...current, [key]: event.target.value.replace(/[^\d.]/g, "") })); setDirty(true) }} /> : <b>{money && kpiValue(key) !== null ? `${cur} ` : ""}{fmt(kpiValue(key))}</b>}
            {key === "leads" && leadChange !== null ? <small className={leadChange >= 0 ? "is-good" : "is-bad"}>{leadChange >= 0 ? "+" : ""}{leadChange}% vs last month</small> : key === "qualified" && kpiValue("leads") ? <small>{Math.round(Number(kpiValue("qualified")) / Number(kpiValue("leads")) * 100)}% of leads</small> : null}
          </div>
        })}</div>
        {editable ? <p className="report-hint">Leave a box empty to use the number the CRM calculated (shown in grey). Type a number to correct it.</p> : null}
      </section>

      <section><h2>What these numbers mean</h2>{editable ? <textarea className="report-input" rows={5} maxLength={4000} value={sections.explanation} placeholder="One line per metric, in plain business terms." onChange={(event) => setSection("explanation", event.target.value)} /> : <ul className="report-bullets">{report.sections.explanation.split("\n").filter((line) => line.trim()).map((line) => <li key={line}>{line}</li>)}</ul>}</section>

      {report.metrics.campaigns.length ? <section><h2>Campaigns</h2><div className="report-table-wrap"><table className="report-table"><thead><tr><th>Campaign</th><th>Impressions</th><th>Clicks</th><th>Results</th>{showSpend && report.metrics.campaigns.some((row) => row.spend !== undefined) ? <th>Spend</th> : null}</tr></thead><tbody>{report.metrics.campaigns.map((row) => <tr key={row.name}><td>{row.name}</td><td>{fmt(row.impressions)}</td><td>{fmt(row.clicks)}</td><td>{fmt(row.results)}</td>{showSpend && row.spend !== undefined ? <td>{cur} {fmt(row.spend)}</td> : null}</tr>)}</tbody></table></div></section> : null}

      <section><h2>Strategic insights</h2>{editable ? <textarea className="report-input" rows={4} maxLength={4000} value={sections.insights} placeholder="Why results are what they are, and the patterns you see." onChange={(event) => setSection("insights", event.target.value)} /> : report.sections.insights ? <p>{report.sections.insights}</p> : <p className="portal-muted">No notes this month.</p>}</section>
      <section><h2>Business impact</h2>{editable ? <textarea className="report-input" rows={3} maxLength={3000} value={sections.impact} placeholder="Revenue potential, deals won, pipeline value." onChange={(event) => setSection("impact", event.target.value)} /> : report.sections.impact ? <p>{report.sections.impact}</p> : <p className="portal-muted">–</p>}</section>

      {report.metrics.posts.length || report.metrics.tasksCompleted.length || report.metrics.creatives.length ? <section><h2>Work delivered</h2><ul className="report-work">
        {report.metrics.posts.map((post) => <li key={`p-${post.name}-${post.date}`}><span>{post.platform} post: {post.name}</span><small>{post.date}</small></li>)}
        {report.metrics.tasksCompleted.map((task) => <li key={`t-${task.name}-${task.date}`}><span>{task.name}</span><small>{task.date}</small></li>)}
        {report.metrics.creatives.map((item) => <li key={`c-${item.name}`}><span>Creative: {item.name}</span><small>{item.status}</small></li>)}
      </ul></section> : null}

      <section><h2>Next month plan</h2>{editable ? <div className="report-plan-edit">{sections.nextPlan.map((line, index) => <div key={index}><span>{index + 1}.</span><input value={line} maxLength={400} placeholder={index === 0 ? "e.g. Scale the best ad set by 20%" : "Another specific action"} onChange={(event) => setSection("nextPlan", sections.nextPlan.map((item, i) => i === index ? event.target.value : item))} />{sections.nextPlan.length > 1 ? <button type="button" className="icon-button" aria-label="Remove action" onClick={() => setSection("nextPlan", sections.nextPlan.filter((_, i) => i !== index))}><X aria-hidden="true" /></button> : null}</div>)}{sections.nextPlan.length < 8 ? <button type="button" className="inline-action" onClick={() => setSection("nextPlan", [...sections.nextPlan, ""])}><Plus aria-hidden="true" /> Add action</button> : null}</div> : <ol className="report-plan">{planLines.map((line) => <li key={line}>{line}</li>)}</ol>}</section>

      <footer>Prepared by Growiz Media{report.sentAt ? ` · ${sentDate(report.sentAt)}` : ""}</footer>
    </article>
    {editable ? <div className="report-danger"><button className="finance-danger-button" type="button" onClick={() => void remove()}><Trash2 aria-hidden="true" /> Delete draft</button></div> : null}
  </div>
}
