"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Activity, Bot, CircleDollarSign, ExternalLink, FileDown, Inbox, Pause, Play, Radar, Settings2, Sun, X } from "lucide-react"
import type { CrmState } from "./types"
import { crmAction, openTask, refreshCrm } from "./client-api"
import { confirmAction } from "./confirm-dialog"
import { showToast } from "./feedback"
import { EmptyState, PageHeader, StatCard } from "./design-system"
import { isAdminRole } from "./roles"
import "./leads.css"
import "./portal.css"
import "./automation.css"

type Row = { id?: string; kind?: string; text: string; meta?: string; owner?: string; due?: string; why?: string; route?: string; href?: string; draft?: string; angle?: string; output?: string }
type Brief = { id: string; variable: string; hook: string; visual: string; audience: string; offer: string; cta: string; metric: string }
type Post = { slot: string; date: string; format: string; name: string; caption: string; visual: string; language: string; script: string }
type Body = { summary: string; wording?: string; sample?: boolean; held?: boolean; notice?: string; excerpt?: string; facts?: Array<{ id: string; label: string; value: string | number }>; lists?: Array<{ title: string; rows: Row[] }>; table?: { columns: string[]; rows: Array<Array<string | number>> }; missing?: string[]; evidence?: Array<{ label: string; at: string; href?: string }>; next?: Row[]; briefs?: Brief[]; posts?: Post[]; pdf?: { report: string; month: string; deliverables: Array<{ label: string; done: number; qty: number }>; tests: string[] } }
type Output = { id: string; workflow: string; workflowTitle: string; agent: string; brand: string; brandName: string; day: string; title: string; revision: number; status: string; reason: string; decidedBy: string; decidedAt: number; updatedAt: number; creates: string; canDecide?: boolean; body: Body }
type Issue = { key: string; brandName: string; title: string; detail: string; owner: string; severity: string; route: string; since: number }
type Brand = { id: string; name: string; paused: boolean; off?: string[] }
type Today = { rehearsal: boolean; today: string; admin: boolean; paused: boolean; brands: Brand[]; brief: Output | null; briefIsToday: boolean; issues: Issue[]; pending: number; results: Output[] }
type WorkflowInfo = { id: string; title: string; output: string; phase: number; scope: string; when: string; enabled: boolean; next: number; last: { state: string; summary: string; at: number } | null }
type Agents = { rehearsal: boolean; scheduler: boolean; lastTick: number; paused: boolean; pauseReason: string; brands: Brand[]; agents: Array<{ id: string; name: string; does: string; workflows: WorkflowInfo[] }> }
type Ad = { libraryId: string; name: string; hook: string; start: string; age: number | null; url: string; lastActive: string; sightings: string[]; interrupted: boolean; angle: string }
type CoverageBrand = { id: string; name: string; country: string; status: string; gaps: string[]; watch: { enabled: boolean; version: number; targets: Array<{ name: string; pageId: string }> } | null; latest: { checked: string; coverage: string; note: string } | null; lastVerified: string; top: Ad[]; repeats: Ad[]; history: Ad[]; spend: Array<Ad & { spend: { currency: string; low: number; high: number | null; date: string } }> }
type Connection = { id: string; name: string; state: string; detail: string; usedBy: string; lastOk: number }
type Costs = { month: string; budget: { total: number; hosting: number; ai: number; reserve: number }; liveLimit: number; live: { settled: number; held: number; requests: number }; simulated: { settled: number; held: number; requests: number }; byPurpose: Array<{ purpose: string; mode: string; requests: number; amount: number }> }
type Coverage = { rehearsal: boolean; brands: CoverageBrand[]; connections?: Connection[]; costs?: Costs }
type Tab = "today" | "reviews" | "agents" | "activity" | "research" | "costs"

const usd = (micro: number, digits = 2) => `USD ${(micro / 1_000_000).toFixed(digits)}`
const when = (ms: number) => ms ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi" }).format(ms) : "Never"
const STATE_LABEL: Record<string, string> = { succeeded: "Done", waiting_review: "Needs review", blocked: "Blocked", failed: "Failed", cancelled: "Stopped", missed: "Missed", retry_due: "Will retry", pending: "Queued", leased: "Running", simulated: "Simulated", verified: "Verified", unavailable: "Unavailable", approved: "Approved", rejected: "Rejected", changes: "Changes requested" }
const TONE: Record<string, string> = { succeeded: "good", verified: "good", approved: "good", Checked: "good", waiting_review: "info", simulated: "info", pending: "info", leased: "info", blocked: "bad", failed: "bad", unavailable: "bad", rejected: "bad", Blocked: "bad", missed: "warn", retry_due: "warn", changes: "warn", "Partly checked": "warn", "Brand setup missing": "warn" }
const Tag = ({ state, label }: { state: string; label?: string }) => <span className={`auto-tag is-${TONE[state] || "muted"}`}>{label || STATE_LABEL[state] || state}</span>
const Skeleton = () => <div className="leads-skeleton" aria-busy="true"><span /><span /><span /></div>
const problem = (reason: unknown, fallback: string) => showToast(reason instanceof Error ? reason.message : fallback)

function useAction<T extends object>(payload: Record<string, unknown>) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState("")
  const key = JSON.stringify(payload)
  const load = useCallback(async () => {
    try { setData(await crmAction<T>(JSON.parse(key))); setError("") }
    catch (reason) { setError(reason instanceof Error ? reason.message : "This could not be loaded.") }
  }, [key])
  // A different brand or filter never shows the previous answer while loading.
  useEffect(() => { setData(null); void load() }, [load])
  return { data, error, load }
}
const Failed = ({ error, retry }: { error: string; retry: () => void }) => <EmptyState title="This could not be loaded" description={error} action={<button className="button-secondary" type="button" onClick={retry}>Try again</button>} />

export function AutomationPage({ state, onNavigate }: { state: CrmState; onNavigate: (route: string) => void }) {
  const admin = isAdminRole(state.user.role)
  const research = admin || ["account_manager", "marketer", "team"].includes(String(state.user.role))
  const [tab, setTab] = useState<Tab>("today")
  const [brand, setBrand] = useState("")
  const [setup, setSetup] = useState("")
  const [pending, setPending] = useState<number | null>(null)
  const tabs = ([["today", "Today", Sun], ["reviews", "Reviews", Inbox], admin && ["agents", "Agents", Bot], admin && ["activity", "Activity", Activity], research && ["research", "Coverage", Radar], admin && ["costs", "Connections & costs", CircleDollarSign]] as Array<false | [Tab, string, typeof Sun]>).filter((item): item is [Tab, string, typeof Sun] => Boolean(item))
  const go = (route: string) => route === "automation" ? setTab(admin && research ? "research" : "today") : onNavigate(route)
  return <div className="portal-page automation-page">
    <PageHeader eyebrow="GROWIZ MEDIA / AUTOMATION" title="Automation" description="Agents prepare the work. You decide what happens with it." />
    <nav className="portal-tabs" aria-label="Automation sections">{tabs.map(([id, label, Icon]) => <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}><Icon aria-hidden="true" />{label}{id === "reviews" && pending ? <span className="auto-count">{pending}</span> : null}</button>)}</nav>
    {tab === "today" ? <TodayTab brand={brand} setBrand={setBrand} go={go} openReviews={() => setTab("reviews")} onPending={setPending} /> : null}
    {tab === "reviews" ? <ReviewsTab brand={brand} state={state} onChanged={setPending} /> : null}
    {tab === "agents" ? <AgentsTab openReviews={() => setTab("reviews")} /> : null}
    {tab === "activity" ? <ActivityTab /> : null}
    {tab === "research" ? <CoverageTab admin={admin} openSetup={setSetup} /> : null}
    {tab === "costs" ? <CostsTab /> : null}
    {setup ? <BrandSetup brand={setup} name={state.records.find((record) => record.id === setup)?.name || "Brand"} onClose={() => setSetup("")} /> : null}
  </div>
}

const Rehearsal = ({ show }: { show: boolean }) => show ? <p className="report-banner is-warning">Rehearsal: sample clients and simulated connections. Nothing here is real.</p> : null

function RowItem({ row, go }: { row: Row; go?: (route: string) => void }) {
  const open = row.route === "task" && row.id ? () => openTask(row.id!) : row.route && go ? () => go(row.route!) : null
  return <li className="auto-row">
    <div className="auto-row-main"><strong>{row.text}</strong>{row.meta ? <small>{row.meta}</small> : null}{row.why ? <small>{row.why}</small> : null}{row.angle ? <small className="auto-angle">Test idea: {row.angle}</small> : null}
      {row.draft ? <div className="auto-draft"><p>{row.draft}</p><button type="button" className="inline-action" onClick={() => { void navigator.clipboard.writeText(row.draft!).then(() => showToast("Copied.")) }}>Copy</button></div> : null}</div>
    {row.owner || row.due ? <div className="auto-row-side">{row.owner ? <span>{row.owner}</span> : null}{row.due ? <small>{row.due}</small> : null}</div> : null}
    {open ? <button type="button" className="inline-action" onClick={open}>Open</button> : row.href ? <a className="inline-action" href={row.href} target="_blank" rel="noreferrer">Meta <ExternalLink aria-hidden="true" /></a> : null}
  </li>
}
function Lists({ lists, go }: { lists?: Body["lists"]; go?: (route: string) => void }) {
  return <>{(lists || []).map((list) => <section key={list.title} className="auto-list"><h3>{list.title}{list.rows.length > 3 ? <span className="auto-count">{list.rows.length}</span> : null}</h3><ul>{list.rows.map((row, index) => <RowItem key={(row.id || row.text) + index} row={row} go={go} />)}</ul></section>)}</>
}
function Table({ table }: { table: NonNullable<Body["table"]> }) {
  return <div className="report-table-wrap"><table className="report-table ops-table"><thead><tr>{table.columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{table.rows.map((row, index) => <tr key={index}>{row.map((cell, i) => <td key={i}>{i ? cell : <strong>{cell}</strong>}</td>)}</tr>)}</tbody></table></div>
}
function BodyView({ body, go, skipSummary = false }: { body: Body; go?: (route: string) => void; skipSummary?: boolean }) {
  return <div className="auto-body">
    {skipSummary ? null : <p className="auto-summary">{body.summary}</p>}
    {body.facts?.length ? <dl className="auto-facts">{body.facts.map((item) => <div key={item.id}><dt>{item.label}</dt><dd>{typeof item.value === "number" ? item.value.toLocaleString("en") : item.value}</dd></div>)}</dl> : null}
    {body.table?.rows.length ? <Table table={body.table} /> : null}
    {body.briefs ? <div className="auto-briefs">{body.briefs.map((brief) => <article key={brief.id}><h3>{brief.id}. {brief.variable}</h3><p>{brief.hook}</p><p><b>Visual:</b> {brief.visual}</p></article>)}<p className="auto-note"><b>Same in both:</b> {body.briefs[0].audience} · {body.briefs[0].offer} · {body.briefs[0].cta} · measured by {body.briefs[0].metric.toLowerCase()}</p></div> : null}
    {body.posts ? <div className="auto-posts">{body.posts.map((post) => <details key={post.slot}><summary><b>{post.date}</b> {post.format}: {post.name}</summary><p className="auto-pre">{post.caption}</p><p><b>Visual:</b> {post.visual} <b>Language:</b> {post.language}</p>{post.script ? <p className="auto-pre">{post.script}</p> : null}</details>)}</div> : null}
    {body.excerpt ? <blockquote className="auto-pre">{body.excerpt}</blockquote> : null}
    <Lists lists={body.lists} go={go} />
    {body.missing?.length ? <div className="auto-missing"><h3>Missing</h3><ul>{body.missing.map((item) => <li key={item}>{item}</li>)}</ul></div> : null}
    {body.notice ? <p className="auto-note">{body.notice}</p> : null}
    {body.evidence?.length ? <p className="auto-evidence">Based on: {body.evidence.map((item, index) => <span key={index}>{index ? " · " : ""}{item.href ? <a href={item.href} target="_blank" rel="noreferrer">{item.label}</a> : item.label}{item.at ? ` (${item.at})` : ""}</span>)}{body.wording === "simulated" ? " · simulated AI wording" : body.wording === "ai" ? " · AI wording" : ""}{body.sample ? " · sample data" : ""}</p> : null}
  </div>
}

function TodayTab({ brand, setBrand, go, openReviews, onPending }: { brand: string; setBrand: (id: string) => void; go: (route: string) => void; openReviews: () => void; onPending: (count: number) => void }) {
  const { data, error, load } = useAction<Today>({ action: "automationToday", brand })
  useEffect(() => { if (data) onPending(data.pending) }, [data, onPending])
  if (error) return <Failed error={error} retry={load} />
  if (!data) return <Skeleton />
  const next = data.brief?.body.next || []
  return <>
    <Rehearsal show={data.rehearsal} />
    {data.paused ? <p className="report-banner is-warning">Everything is paused. History stays readable; no new work runs.</p> : null}
    <div className="portal-toolbar-right ops-month"><select className="portal-select" aria-label="Client" value={brand} onChange={(event) => setBrand(event.target.value)}><option value="">All clients</option>{data.brands.map((item) => <option key={item.id} value={item.id}>{item.name}{item.paused ? " (paused)" : ""}</option>)}</select></div>
    {!brand ? <section className="overview-panel auto-brief">
      <div className="overview-panel-heading"><div><h2>{data.briefIsToday ? "Today's brief" : data.brief ? `Last brief, ${data.brief.day}` : "Daily brief"}</h2><p>{data.brief ? data.brief.body.summary : "The first brief appears after 09:00 once the Daily brief workflow is on."}</p></div>{data.pending ? <button type="button" className="button-primary" onClick={openReviews}>{data.pending} to review</button> : null}</div>
      {next.length ? <ol className="auto-next">{next.map((row, index) => <li key={index}><span className="auto-next-n">{index + 1}</span><div><strong>{row.text}</strong><small>{[row.meta, row.owner, row.due].filter(Boolean).join(" · ")}</small><small>{row.why}</small></div>{row.route ? <button type="button" className="button-secondary" onClick={() => row.output ? openReviews() : row.route === "task" && row.id ? openTask(row.id) : go(row.route!)}>Open</button> : null}</li>)}</ol> : data.brief ? <p className="auto-note">Nothing needs you right now.</p> : null}
      {data.brief ? <details className="auto-more"><summary>Full brief</summary><BodyView body={data.brief.body} go={go} skipSummary /></details> : null}
    </section> : null}
    <section className="overview-panel">
      <div className="overview-panel-heading"><div><h2>Open problems</h2><p>Each problem is listed once and closes itself when it is fixed.</p></div></div>
      {data.issues.length ? <ul className="auto-list-plain">{data.issues.map((issue) => <li key={issue.key} className="auto-row"><div className="auto-row-main"><strong>{issue.title}</strong><small>{issue.detail}</small></div><div className="auto-row-side"><span>{issue.owner}</span><small>Since {when(issue.since)}</small></div>{issue.severity === "high" ? <Tag state="failed" label="Urgent" /> : null}{issue.route ? <button type="button" className="inline-action" onClick={() => go(issue.route)}>Fix</button> : null}</li>)}</ul> : <p className="auto-note">No open problems.</p>}
    </section>
    <section className="overview-panel">
      <div className="overview-panel-heading"><div><h2>Latest results</h2><p>Checks from the last seven days that need no approval.</p></div></div>
      {data.results.length ? <div className="auto-results">{data.results.map((item) => <details key={item.id}><summary><span className="auto-row-main"><strong>{item.title}</strong><small>{item.body.summary}</small></span><small>{item.agent}</small></summary><BodyView body={item.body} go={go} skipSummary /></details>)}</div> : <EmptyState title="No results yet" description="Results appear here after a workflow runs." />}
    </section>
  </>
}

function ReviewsTab({ brand, state, onChanged }: { brand: string; state: CrmState; onChanged: (count: number) => void }) {
  const [view, setView] = useState<"open" | "done">("open")
  const { data, error, load } = useAction<{ rehearsal: boolean; items: Output[] }>({ action: "automationReviews", view, brand })
  useEffect(() => { if (data && view === "open" && !brand) onChanged(data.items.filter((item) => item.canDecide && item.status === "pending").length) }, [data, view, brand, onChanged])
  return <>
    <Rehearsal show={Boolean(data?.rehearsal)} />
    <div className="portal-segmented auto-segment" role="group" aria-label="Show">{(["open", "done"] as const).map((id) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{id === "open" ? "To decide" : "Decided"}</button>)}</div>
    {error ? <Failed error={error} retry={load} /> : !data ? <Skeleton /> : data.items.length ? data.items.map((item) => <ReviewCard key={`${item.id}:${item.revision}:${item.status}`} item={item} state={state} onDone={load} />) : <EmptyState title={view === "open" ? "Nothing to decide" : "No decisions yet"} description={view === "open" ? "Drafts from the agents wait here for you." : "Approved and rejected drafts appear here."} />}
  </>
}
function ReviewCard({ item, state, onDone }: { item: Output; state: CrmState; onDone: () => Promise<void> }) {
  const [mode, setMode] = useState<"" | "changes" | "reject" | "edit">("")
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const open = item.canDecide && ["pending", "changes"].includes(item.status)
  async function send(payload: Record<string, unknown>) {
    setBusy(true)
    try { const result = await crmAction<{ message?: string }>({ id: item.id, revision: item.revision, ...payload }); showToast(result.message || "Saved."); await onDone(); if (payload.decision === "approve" && item.creates) await refreshCrm() }
    catch (reason) { problem(reason, "The decision could not be saved."); await onDone() }
    finally { setBusy(false) }
  }
  async function pdf() {
    setBusy(true)
    try { const { report } = await crmAction<{ report: Record<string, unknown> }>({ action: "reportGet", id: item.body.pdf!.report }); const { downloadInternalReport } = await import("@/public/document-pdf.mjs"); await downloadInternalReport(report, { ...item.body.pdf!, missing: item.body.missing || [], checked: item.body.table }) }
    catch (reason) { problem(reason, "The PDF could not be made.") }
    finally { setBusy(false) }
  }
  void state
  return <article className="overview-panel auto-review">
    <header><div><small>{item.agent} · {item.brandName} · version {item.revision}</small><h2>{item.title}</h2></div><Tag state={item.status === "pending" ? "waiting_review" : item.status} /></header>
    <BodyView body={item.body} />
    {item.reason ? <p className="auto-note"><b>{item.decidedBy || "Reason"}:</b> {item.reason}</p> : null}
    {item.decidedAt && !open ? <p className="auto-evidence">{STATE_LABEL[item.status]} by {item.decidedBy} on {when(item.decidedAt)}</p> : null}
    {open && mode ? <div className="auto-reason"><label>{mode === "edit" ? "Edit the summary" : mode === "reject" ? "Why is it rejected?" : "What should change?"}<textarea rows={3} maxLength={mode === "edit" ? 2000 : 1000} value={text} onChange={(event) => setText(event.target.value)} /></label><div className="auto-actions"><button type="button" className="button-secondary" onClick={() => setMode("")}>Cancel</button><button type="button" className="button-primary" disabled={busy || !text.trim()} onClick={() => void send(mode === "edit" ? { action: "automationEdit", summary: text } : { action: "automationDecide", decision: mode, reason: text })}>{mode === "edit" ? "Save new version" : "Send"}</button></div></div> : null}
    {open && !mode ? <div className="auto-actions">
      {item.body.pdf ? <button type="button" className="button-secondary" disabled={busy} onClick={() => void pdf()}><FileDown aria-hidden="true" /> Two-page PDF</button> : null}
      <span className="portal-foot-spacer" />
      <button type="button" className="button-secondary" onClick={() => { setText(item.body.summary); setMode("edit") }}>Edit</button>
      <button type="button" className="button-secondary" onClick={() => { setText(""); setMode("changes") }}>Request changes</button>
      <button type="button" className="button-secondary" onClick={() => { setText(""); setMode("reject") }}>Reject</button>
      <button type="button" className="button-primary" disabled={busy} title={item.creates || undefined} onClick={() => void send({ action: "automationDecide", decision: "approve" })}>Approve</button>
    </div> : null}
    {open && item.creates ? <p className="auto-evidence">Approving: {item.creates.toLowerCase()}.</p> : null}
  </article>
}

function AgentsTab({ openReviews }: { openReviews: () => void }) {
  const { data, error, load } = useAction<Agents>({ action: "automationAgents" })
  const [selected, setSelected] = useState<WorkflowInfo | null>(null)
  if (error) return <Failed error={error} retry={load} />
  if (!data) return <Skeleton />
  async function toggle(payload: Record<string, unknown>, done: string) {
    try { await crmAction({ action: "automationToggle", ...payload }); showToast(done); await load() } catch (reason) { problem(reason, "The change could not be saved.") }
  }
  async function pauseAll() {
    if (!data) return
    if (!data.paused && !await confirmAction({ title: "Pause all automation?", message: "Queued work stops now. History and finished drafts stay readable.", confirmLabel: "Pause everything", tone: "danger" })) return
    await toggle({ workflow: "*", enabled: data.paused }, data.paused ? "Automation resumed." : "Everything is paused.")
  }
  const all = data.agents.flatMap((agent) => agent.workflows), live = selected ? all.find((item) => item.id === selected.id) || selected : null
  return <>
    <Rehearsal show={data.rehearsal} />
    <div className="auto-status"><div><strong>{data.paused ? "Everything is paused" : `${all.filter((item) => item.enabled).length} of ${all.length} workflows on`}</strong><small>{data.scheduler ? `Schedule on, last ran ${when(data.lastTick)}` : "The schedule is off on the server. Workflows run only when you press Run now."}</small></div><button type="button" className={data.paused ? "button-primary" : "button-secondary"} onClick={() => void pauseAll()}>{data.paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />} {data.paused ? "Resume" : "Pause everything"}</button></div>
    {data.agents.map((agent) => <section key={agent.id} className="overview-panel">
      <div className="overview-panel-heading"><div><h2>{agent.name}</h2><p>{agent.does}</p></div></div>
      <ul className="auto-list-plain">{agent.workflows.map((item) => <li key={item.id} className="auto-row auto-workflow">
        <label className="auto-switch"><input type="checkbox" role="switch" checked={item.enabled} aria-label={`${item.title} on or off`} onChange={(event) => void toggle({ workflow: item.id, enabled: event.target.checked }, `${item.title} is ${event.target.checked ? "on" : "off"}.`)} /><span aria-hidden="true" /></label>
        <button type="button" className="auto-workflow-open" onClick={() => setSelected(item)}><strong>{item.title}</strong><small>{item.output}</small></button>
        <div className="auto-row-side"><span>{item.when}</span><small>{item.last ? `Last: ${when(item.last.at)}` : "Not run yet"}</small></div>
        {item.last ? <Tag state={item.last.state} /> : <Tag state="off" label={item.enabled ? "Ready" : "Off"} />}
      </li>)}</ul>
    </section>)}
    <section className="overview-panel"><div className="overview-panel-heading"><div><h2>Pause a client</h2><p>Stops every workflow for that client and keeps its setup.</p></div></div><ul className="auto-list-plain">{data.brands.map((item) => <li key={item.id} className="auto-row"><div className="auto-row-main"><strong>{item.name}</strong>{item.off?.length ? <small>{item.off.length} workflows off</small> : null}</div>{item.paused ? <Tag state="missed" label="Paused" /> : null}<button type="button" className="button-secondary" onClick={() => void toggle({ workflow: "*", brand: item.id, enabled: item.paused }, item.paused ? `${item.name} resumed.` : `${item.name} is paused.`)}>{item.paused ? "Resume" : "Pause"}</button></li>)}</ul></section>
    {live ? <WorkflowDrawer workflow={live} brands={data.brands} onClose={() => setSelected(null)} onChanged={load} openReviews={openReviews} toggle={toggle} /> : null}
  </>
}
function Drawer({ title, eyebrow, onClose, children, foot }: { title: string; eyebrow: string; onClose: () => void; children: React.ReactNode; foot?: React.ReactNode }) {
  useEffect(() => { const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }; window.addEventListener("keydown", close); return () => window.removeEventListener("keydown", close) }, [onClose])
  return <div className="portal-drawer-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><aside className="portal-drawer" role="dialog" aria-modal="true" aria-label={title}><div className="portal-drawer-head"><div><small className="portal-drawer-sub">{eyebrow}</small><h2>{title}</h2></div><button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button></div><div className="portal-drawer-body">{children}</div>{foot ? <div className="portal-drawer-foot">{foot}</div> : null}</aside></div>
}
function WorkflowDrawer({ workflow, brands, onClose, onChanged, openReviews, toggle }: { workflow: WorkflowInfo; brands: Brand[]; onClose: () => void; onChanged: () => Promise<void>; openReviews: () => void; toggle: (payload: Record<string, unknown>, done: string) => Promise<void> }) {
  const perBrand = ["brand", "client"].includes(workflow.scope), [brand, setBrand] = useState(brands[0]?.id || ""), [busy, setBusy] = useState(""), [preview, setPreview] = useState<{ summary: string; blocked?: boolean; outputs: Output[]; issues: Array<{ title: string; detail: string }> } | null>(null), [ran, setRan] = useState<{ state: string; summary: string; error: string } | null>(null)
  const chosen = brands.find((item) => item.id === brand), offHere = chosen?.off?.includes(workflow.id)
  async function act(action: "automationPreview" | "automationRun") {
    setBusy(action); setPreview(null); setRan(null)
    try { const payload = { action, workflow: workflow.id, ...(perBrand ? { brand } : {}) }; if (action === "automationRun") { setRan(await crmAction<NonNullable<typeof ran>>(payload)); await onChanged() } else setPreview(await crmAction<NonNullable<typeof preview>>(payload)) }
    catch (reason) { problem(reason, "The workflow could not run.") }
    finally { setBusy("") }
  }
  return <Drawer title={workflow.title} eyebrow={`Phase ${workflow.phase} · ${workflow.when}`} onClose={onClose} foot={<><button type="button" className="button-secondary" disabled={Boolean(busy) || (perBrand && !brand)} onClick={() => void act("automationPreview")}>{busy === "automationPreview" ? "Checking…" : "Preview"}</button><button type="button" className="button-primary" disabled={Boolean(busy) || !workflow.enabled || (perBrand && !brand)} onClick={() => void act("automationRun")}>{busy === "automationRun" ? "Running…" : "Run now"}</button></>}>
    <p>{workflow.output}</p>
    {workflow.scope === "client" ? <p className="auto-note">Results stay inside the client&apos;s own portal. You will only see how many reminders were made.</p> : null}
    <dl className="auto-facts"><div><dt>Next run</dt><dd>{workflow.next ? when(workflow.next) : workflow.enabled ? "On event" : "Off"}</dd></div><div><dt>Last run</dt><dd>{workflow.last ? `${STATE_LABEL[workflow.last.state] || workflow.last.state}, ${when(workflow.last.at)}` : "Not yet"}</dd></div></dl>
    {workflow.last?.summary ? <p className="auto-evidence">{workflow.last.summary}</p> : null}
    {perBrand ? <div className="lead-edit-grid"><label>Client<select value={brand} onChange={(event) => { setBrand(event.target.value); setPreview(null); setRan(null) }}>{brands.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>For this client<button type="button" className="button-secondary" onClick={() => void toggle({ workflow: workflow.id, brand, enabled: Boolean(offHere) }, offHere ? "Switched on for this client." : "Switched off for this client.")}>{offHere ? "Switch on" : "Switch off"}</button></label></div> : null}
    {!workflow.enabled ? <p className="report-banner is-muted">Switched off. You can still preview it.</p> : null}
    {ran ? <div className="auto-result"><Tag state={ran.state} /> <span>{ran.summary || ran.error}</span>{ran.state === "waiting_review" ? <button type="button" className="inline-action" onClick={openReviews}>Open Reviews</button> : null}</div> : null}
    {preview ? <div className="auto-result is-block"><p className="auto-evidence">Preview only. Nothing was saved. Estimated cost USD 0.</p><p>{preview.summary}</p>{preview.issues.map((item) => <p key={item.title} className="auto-note"><b>{item.title}</b> {item.detail}</p>)}{preview.outputs.map((item, index) => <div key={index}><h3>{item.title}</h3><BodyView body={item.body} /></div>)}</div> : null}
  </Drawer>
}

function ActivityTab() {
  const [filter, setFilter] = useState("")
  const { data, error, load } = useAction<{ jobs: Array<{ id: string; title: string; brandName: string; state: string; attempts: number; summary: string; error: string; source: string; at: number }>; decisions: Array<{ id: string; title: string; status: string; by: string; at: number; revision: number; reason: string }> }>({ action: "automationActivity", state: filter })
  if (error) return <Failed error={error} retry={load} />
  return <>
    <section className="overview-panel"><div className="overview-panel-heading"><div><h2>Runs</h2><p>The newest 200, without 10-minute checks that found nothing. Client lead details are never stored here.</p></div><select className="portal-select" aria-label="Result" value={filter} onChange={(event) => setFilter(event.target.value)}><option value="">All results</option>{["succeeded", "waiting_review", "blocked", "failed", "retry_due", "cancelled", "missed"].map((id) => <option key={id} value={id}>{STATE_LABEL[id]}</option>)}</select></div>
      {!data ? <Skeleton /> : data.jobs.length ? <div className="report-table-wrap"><table className="report-table ops-table auto-runs"><thead><tr><th>Workflow</th><th>Client</th><th>Result</th><th>Details</th><th>Started by</th><th>Time</th></tr></thead><tbody>{data.jobs.map((job) => <tr key={job.id}><td><strong>{job.title}</strong></td><td>{job.brandName}</td><td><Tag state={job.state} /></td><td>{job.error || job.summary}{job.attempts > 1 ? ` (try ${job.attempts} of 3)` : ""}</td><td>{job.source}</td><td>{when(job.at)}</td></tr>)}</tbody></table></div> : <EmptyState title="No runs" description="Runs appear here as soon as a workflow starts." />}
    </section>
    {data?.decisions.length ? <section className="overview-panel"><div className="overview-panel-heading"><div><h2>Decisions</h2></div></div><ul className="auto-list-plain">{data.decisions.map((item) => <li key={item.id} className="auto-row"><div className="auto-row-main"><strong>{item.title}</strong><small>Version {item.revision}{item.reason ? ` · ${item.reason}` : ""}</small></div><div className="auto-row-side"><span>{item.by}</span><small>{when(item.at)}</small></div><Tag state={item.status} /></li>)}</ul></section> : null}
  </>
}

function AdList({ title, ads, empty }: { title: string; ads: Ad[]; empty: string }) {
  return <section className="auto-list"><h3>{title}</h3>{ads.length ? <ul>{ads.map((ad) => <RowItem key={ad.libraryId} row={{ id: ad.libraryId, text: ad.hook || "No text", meta: `${ad.name}${ad.age === null ? "" : ` · ${ad.age} days old when last seen`} · seen active ${ad.sightings.join(", ")}${ad.interrupted ? " · may have paused" : ""}`, angle: ad.angle, href: ad.url }} />)}</ul> : <p className="auto-note">{empty}</p>}</section>
}
function CoverageTab({ admin, openSetup }: { admin: boolean; openSetup: (brand: string) => void }) {
  const { data, error, load } = useAction<Coverage>({ action: "automationCoverage" })
  const [watch, setWatch] = useState<CoverageBrand | null>(null)
  if (error) return <Failed error={error} retry={load} />
  if (!data) return <Skeleton />
  const count = (test: (brand: CoverageBrand) => boolean) => data.brands.filter(test).length
  return <>
    <Rehearsal show={data.rehearsal} />
    <div className="stat-grid portal-stat-row"><StatCard label="Active brands" value={data.brands.length} /><StatCard label="Checked" value={count((item) => ["Checked", "Partly checked"].includes(item.status))} tone="success" /><StatCard label="Blocked" value={count((item) => item.status === "Blocked")} tone={count((item) => item.status === "Blocked") ? "danger" : "default"} detail="Earlier evidence is kept" /><StatCard label="Setup missing" value={count((item) => item.gaps.length > 0)} tone={count((item) => item.gaps.length > 0) ? "warning" : "default"} /></div>
    <section className="overview-panel"><div className="overview-panel-heading"><div><h2>Brands</h2><p>A long-running ad is a sign worth testing. It does not prove sales or profit.</p></div></div>
      <div className="auto-results">{data.brands.map((brand) => <details key={brand.id}><summary><span className="auto-row-main"><strong>{brand.name}</strong><small>{brand.latest ? `Last attempt ${brand.latest.checked}${brand.lastVerified && brand.lastVerified !== brand.latest.checked ? `, last confirmed ${brand.lastVerified}` : ""}` : brand.gaps.length ? `Missing: ${brand.gaps.join(", ")}` : "No scan yet"}</small></span><Tag state={brand.status} label={brand.status} /></summary>
        <div className="auto-body">
          {admin ? <div className="auto-actions"><button type="button" className="button-secondary" onClick={() => openSetup(brand.id)}><Settings2 aria-hidden="true" /> Brand setup</button><button type="button" className="button-secondary" onClick={() => setWatch(brand)}>Edit competitors</button></div> : null}
          {brand.latest?.note ? <p className="auto-note">{brand.latest.note}</p> : null}
          {brand.watch ? <p className="auto-evidence">Watching: {brand.watch.targets.map((item) => item.name).join(", ") || "nobody"}{brand.watch.enabled ? "" : " (paused)"}</p> : null}
          <AdList title="Longest-running active ads" ads={brand.top} empty="None confirmed in the last check." />
          <AdList title="Repeats: seen active twice, six or more days apart" ads={brand.repeats} empty="None yet. This needs two confirmed checks." />
          <section className="auto-list"><h3>Spend published by Meta</h3>{brand.spend.length ? <ul>{brand.spend.map((ad) => <RowItem key={ad.libraryId} row={{ text: ad.name, meta: `${ad.spend.currency} ${ad.spend.low.toLocaleString("en")}${ad.spend.high === null ? "+" : `–${ad.spend.high.toLocaleString("en")}`} on ${ad.spend.date}`, href: ad.url }} />)}</ul> : <p className="auto-note">Spend not disclosed.</p>}</section>
          {brand.history.length ? <AdList title="Earlier evidence, not confirmed as current" ads={brand.history} empty="" /> : null}
        </div></details>)}</div>
    </section>
    {watch ? <WatchlistDrawer brand={watch} onClose={() => setWatch(null)} onSaved={async () => { setWatch(null); await load() }} /> : null}
  </>
}
function WatchlistDrawer({ brand, onClose, onSaved }: { brand: CoverageBrand; onClose: () => void; onSaved: () => Promise<void> }) {
  const [targets, setTargets] = useState(brand.watch?.targets.length ? brand.watch.targets : [{ name: "", pageId: "" }]), [enabled, setEnabled] = useState(brand.watch?.enabled !== false), [busy, setBusy] = useState(false)
  async function save() { setBusy(true); try { await crmAction({ action: "automationWatchlist", brand: brand.id, enabled, version: brand.watch?.version || 0, targets: targets.filter((item) => item.name.trim() || item.pageId.trim()) }); showToast("Competitors saved."); await onSaved() } catch (reason) { problem(reason, "The list could not be saved.") } finally { setBusy(false) } }
  return <Drawer title={`${brand.name}: competitors`} eyebrow="Your edits always win over automatic discovery" onClose={onClose} foot={<button type="button" className="button-primary" disabled={busy} onClick={() => void save()}>Save</button>}>
    <label className="sign-agree"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Track these competitors</label>
    {targets.map((item, index) => <div key={index} className="lead-edit-grid"><label>Name<input value={item.name} maxLength={120} onChange={(event) => setTargets(targets.map((row, i) => i === index ? { ...row, name: event.target.value } : row))} /></label><label>Meta Page ID<input value={item.pageId} inputMode="numeric" onChange={(event) => setTargets(targets.map((row, i) => i === index ? { ...row, pageId: event.target.value.replace(/\D/g, "") } : row))} /></label></div>)}
    {targets.length < 10 ? <button type="button" className="button-secondary" onClick={() => setTargets([...targets, { name: "", pageId: "" }])}>Add competitor</button> : null}
  </Drawer>
}

function CostsTab() {
  const { data, error, load } = useAction<Coverage>({ action: "automationCoverage" })
  if (error) return <Failed error={error} retry={load} />
  if (!data?.costs || !data.connections) return <Skeleton />
  const { costs, connections } = data, used = data.rehearsal ? costs.simulated : costs.live, total = used.settled + used.held
  return <>
    <Rehearsal show={data.rehearsal} />
    <div className="stat-grid portal-stat-row"><StatCard label="Monthly limit" value={usd(costs.budget.total)} detail="5 hosting + 4 AI + 1 reserve" /><StatCard label="Real AI spend" value={usd(costs.live.settled + costs.live.held, 4)} detail={costs.liveLimit ? `Allowed: ${usd(costs.liveLimit)}` : "Allowed: USD 0 until you approve it"} tone="success" /><StatCard label="Simulated AI spend" value={usd(costs.simulated.settled + costs.simulated.held, 4)} detail={`${costs.simulated.requests} rehearsal requests`} /><StatCard label="Held for unknown results" value={usd(used.held, 4)} detail="Counted at the worst case" /></div>
    <section className="overview-panel"><div className="overview-panel-heading"><div><h2>AI budget for {costs.month}</h2><p>The worst-case cost is set aside before each request. At the limit, rule-based drafts continue.</p></div><strong>{Math.min(100, total / costs.budget.ai * 100).toFixed(1)}%</strong></div>
      <div className="auto-meter" role="img" aria-label={`${usd(total, 4)} of ${usd(costs.budget.ai)} used`}><span style={{ width: `${Math.min(100, total / costs.budget.ai * 100)}%` }} /></div>
      {costs.byPurpose.length ? <Table table={{ columns: ["Used for", "Type", "Requests", "Cost"], rows: costs.byPurpose.map((row) => [row.purpose, row.mode === "live" ? "Real" : "Simulated", row.requests, usd(row.amount, 4)]) }} /> : <p className="auto-note">No AI requests this month.</p>}
    </section>
    <section className="overview-panel"><div className="overview-panel-heading"><div><h2>Connections</h2><p>Verified means it worked recently, not only that a key exists.</p></div></div><ul className="auto-list-plain">{connections.map((item) => <li key={item.id} className="auto-row"><div className="auto-row-main"><strong>{item.name}</strong><small>{item.detail}</small></div><div className="auto-row-side"><span>{item.usedBy}</span>{item.lastOk ? <small>Last worked {when(item.lastOk)}</small> : null}</div><Tag state={item.state} label={item.state === "pending" ? "Pending setup" : undefined} /></li>)}</ul></section>
  </>
}

type Profile = Record<string, string | string[] | number>
const FIELDS: Array<[string, string, string, "text" | "list" | "long" | "number" | "date"]> = [["products", "Products or services", "Separate with commas. The first three are used to find competitors.", "list"], ["audience", "Audience", "For example: solar dealers and installers", "text"], ["locations", "Cities or areas", "Needed for local brands", "list"], ["qualifiedLabel", "What you call a qualified lead", "For example: qualified dealer", "text"], ["qualifiedRule", "When a lead counts as qualified", "Shared with whoever marks lead quality", "long"], ["adPlanMonthly", "Approved monthly ad budget (PKR)", "Used only to check pacing", "number"], ["offer", "Approved offer", "Exact words that may appear in drafts", "long"], ["offerExpiry", "Offer ends on", "", "date"], ["claims", "Approved claims", "Prices, warranties and other statements the client has approved", "list"], ["cta", "Call to action", "For example: Send your city and required kW on WhatsApp", "text"], ["contactLine", "Approved phone number for posts", "", "text"], ["language", "Content language", "", "text"], ["objective", "What tests should measure", "", "text"], ["ownPageIds", "The brand's own Meta Page IDs", "So it is never listed as its own competitor", "list"]]
function BrandSetup({ brand, name, onClose }: { brand: string; name: string; onClose: () => void }) {
  const { data, error, load } = useAction<{ profile: Profile; version: number; gaps: string[] }>({ action: "automationBrand", brand })
  const [form, setForm] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false)
  const initial = useMemo(() => data ? Object.fromEntries(Object.entries(data.profile).map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value ?? "")])) : {}, [data])
  useEffect(() => setForm(initial), [initial])
  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }))
  async function save() { setBusy(true); try { await crmAction({ action: "automationBrandSave", brand, version: data?.version || 0, profile: form }); showToast("Brand setup saved."); onClose() } catch (reason) { problem(reason, "The form could not be saved.") } finally { setBusy(false) } }
  return <Drawer title={`${name}: brand setup`} eyebrow="Internal. Clients never see this" onClose={onClose} foot={<button type="button" className="button-primary" disabled={busy || !data} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>}>
    {error ? <Failed error={error} retry={load} /> : !data ? <Skeleton /> : <div className="auto-form">
      {data.gaps.length ? <p className="report-banner is-warning">Still needed for research: {data.gaps.join(", ")}.</p> : null}
      <label>Market<select value={form.marketScope || ""} onChange={(event) => set("marketScope", event.target.value)}><option value="">Choose</option><option value="local">Local: certain cities</option><option value="national">National</option></select></label>
      <label>Country code<input value={form.country || ""} maxLength={2} placeholder="PK" onChange={(event) => set("country", event.target.value.toUpperCase())} /><small>The client record&apos;s country is used when it is set.</small></label>
      {FIELDS.map(([key, label, hint, type]) => <label key={key} className={type === "long" ? "is-full" : ""}>{label}{type === "long" ? <textarea rows={2} value={form[key] || ""} onChange={(event) => set(key, event.target.value)} /> : <input type={type === "number" ? "number" : type === "date" ? "date" : "text"} min={type === "number" ? 0 : undefined} value={form[key] || ""} onChange={(event) => set(key, event.target.value)} />}{hint ? <small>{hint}</small> : null}</label>)}
    </div>}
  </Drawer>
}
