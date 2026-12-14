"use client"

import { useCallback, useEffect, useMemo, useState, type ComponentType, type ReactNode } from "react"
import { ArrowLeft, BookOpen, ChevronDown, ChevronRight, Database, Send, Settings2, CircleCheck, CircleMinus, CircleX, ShieldCheck, TriangleAlert, Copy, FileInput, LayoutGrid, Link2, List, RefreshCw, Search, Sheet, Trash2 } from "lucide-react"
import type { CrmState } from "./types"
import { crmAction } from "./client-api"
import { confirmAction } from "./confirm-dialog"
import { showToast } from "./feedback"
import { EmptyState, PageHeader, StatCard } from "./design-system"
import { DateRangeControl, DEFAULT_RANGE, isoDay, rangeLabel, rangeParams, type DateRangeValue } from "./ads-manager"
import { ago, MAPPING_FIELDS, minutesLabel, pct, type LeadCounts, type LeadSourceInfo, plural } from "./leads-shared"
import "./leads.css"

type OverviewRow = LeadCounts & { client: string; name: string; sources: number; lastSyncedAt: number; sourceErrors: number }
type Group = LeadCounts & { name?: string; campaign?: string; ad?: string }
type Stats = {
  client: { id: string; name: string }
  totals: LeadCounts
  campaigns: Group[]
  ads: Group[]
  sources: LeadSourceInfo[]
  daily: { date: string; total: number; qualified: number; junk: number; won: number }[]
  spend: null | { error?: string; currency?: string; total?: number; campaigns?: Record<string, number>; ads?: Record<string, number>; metaLeads?: number }
}

const rate = (part: number, total: number) => (total ? part / total : 0)
function tone(value: number, good: number, bad: number, higherIsBetter = true) {
  if (!Number.isFinite(value)) return ""
  if (higherIsBetter) return value >= good ? "lq-good" : value < bad ? "lq-bad" : "lq-warn"
  return value <= good ? "lq-good" : value > bad ? "lq-bad" : "lq-warn"
}

export function LeadQualityPage({ state }: { state: CrmState }) {
  const isAdmin = state.user.role === "owner" || state.user.role === "admin"
  const clients = useMemo(() => state.records.filter((record) => record.kind === "client").sort((a, b) => a.name.localeCompare(b.name)), [state.records])
  const [range, setRange] = useState<DateRangeValue>(DEFAULT_RANGE)
  const [rows, setRows] = useState<OverviewRow[] | null>(null)
  const [serviceAccount, setServiceAccount] = useState("")
  const [sheetsReady, setSheetsReady] = useState(true)
  const [error, setError] = useState("")
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState("leads")
  const [clientFilter, setClientFilter] = useState("")
  const [view, setView] = useState<"grid" | "table">(() => { try { return localStorage.getItem("growiz-lead-quality-view") === "table" ? "table" : "grid" } catch { return "grid" } })
  useEffect(() => { try { localStorage.setItem("growiz-lead-quality-view", view) } catch { /* private mode */ } }, [view])
  const [clientId, setClientId] = useState(() => (typeof window !== "undefined" && window.GROWIZ_CLIENT_FILTER) || "")

  const loadOverview = useCallback(async () => {
    if (!clients.length) { setRows([]); return }
    try {
      const result = await crmAction<{ clients: OverviewRow[]; sheetsReady: boolean; serviceAccount: string }>({ action: "leadOverview", clients: clients.map((client) => client.id), ...rangeParams(range) })
      setRows(result.clients); setSheetsReady(result.sheetsReady); setServiceAccount(result.serviceAccount); setError("")
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Lead quality could not be loaded.") }
  }, [clients, range])
  useEffect(() => { if (range.preset !== "custom" || (range.since && range.until)) void loadOverview() }, [loadOverview, range])

  if (clientId) return <ClientQuality isAdmin={isAdmin} clientId={clientId} clientName={clients.find((client) => client.id === clientId)?.name || "Client"} range={range} onRange={setRange} serviceAccount={serviceAccount} sheetsReady={sheetsReady} onBack={() => { setClientId(""); void loadOverview() }} />

  const term = query.trim().toLowerCase()
  const shown = (rows || []).filter((row) => (!clientFilter || row.client === clientFilter) && (!term || row.name.toLowerCase().includes(term))).sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "junk" ? rate(b.junk, b.total) - rate(a.junk, a.total) || b.total - a.total : sort === "qualified" ? rate(b.qualified, b.total) - rate(a.qualified, a.total) || b.total - a.total : b.total - a.total || a.name.localeCompare(b.name))
  const totals = shown.reduce((sum, row) => ({ total: sum.total + row.total, contacted: sum.contacted + row.contacted, qualified: sum.qualified + row.qualified, won: sum.won + row.won, junk: sum.junk + row.junk, lost: sum.lost + row.lost, waiting: sum.waiting + row.waiting24h }), { total: 0, contacted: 0, qualified: 0, won: 0, junk: 0, lost: 0, waiting: 0 })
  const sourceLabel = (row: OverviewRow) => row.sources ? (row.sourceErrors ? "Needs attention" : `Sheet · ${ago(row.lastSyncedAt)}`) : "Not connected"
  return <div className="lead-quality-page">
    <PageHeader eyebrow="DELIVERY" title="Lead Quality" />
    <div className="lead-quality-toolbar">
      <label className="leads-search"><Search aria-hidden="true" /><input type="search" placeholder="Search clients…" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <select aria-label="Client" value={clientFilter} onChange={(event) => setClientFilter(event.target.value)}><option value="">All clients</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select>
      <DateRangeControl compact value={range.preset === "custom" ? range : { ...range, since: range.since || isoDay(-29), until: range.until || isoDay(0) }} onChange={setRange} />
      {clientFilter || query || range.preset !== "maximum" ? <button className="lq-clear" type="button" onClick={() => { setClientFilter(""); setQuery(""); setRange(DEFAULT_RANGE) }}>Clear filters</button> : null}
      <select aria-label="Sort clients" value={sort} onChange={(event) => setSort(event.target.value)}><option value="leads">Most leads</option><option value="qualified">Best qualified %</option><option value="junk">Highest junk %</option><option value="name">Name A–Z</option></select>
      <div className="view-toggle" role="group" aria-label="Clients view"><button type="button" aria-pressed={view === "grid"} onClick={() => setView("grid")}><LayoutGrid aria-hidden="true" /> Grid</button><button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}><List aria-hidden="true" /> Table</button></div>
    </div>
    {error ? <EmptyState title="Lead quality could not be loaded" description={error} action={<button className="button-primary" type="button" onClick={() => void loadOverview()}>Try again</button>} /> : !rows ? <div className="leads-skeleton" aria-busy="true"><span /><span /><span /><span /></div> : <>
      <div className="leads-stats">
        <StatCard label="Leads" value={totals.total.toLocaleString()} detail={rangeLabel(range)} />
        <StatCard label="Contacted" value={pct(totals.contacted, totals.total)} detail={`${totals.contacted} of ${totals.total}`} />
        <StatCard label="Qualified" value={pct(totals.qualified, totals.total)} detail={`${plural(totals.qualified, "lead")}`} tone="info" />
        <StatCard label="Won" value={pct(totals.won, totals.total)} detail={`${plural(totals.won, "deal")}`} tone="success" />
        <StatCard label="Junk" value={pct(totals.junk, totals.total)} detail={`${plural(totals.junk, "lead")}`} tone={rate(totals.junk, totals.total) > .3 ? "danger" : "default"} />
        <StatCard label="Waiting 24h+" value={totals.waiting.toLocaleString()} detail="New leads not contacted" tone={totals.waiting ? "warning" : "default"} />
      </div>
      <section className="overview-panel">
        <div className="overview-panel-heading"><div><h2>Clients <span className="lq-count">{shown.length}</span></h2><p>Select a client to see quality by campaign and ad{isAdmin ? ", and to manage its lead connectivity" : ""}.</p></div></div>
        {!rows.length ? <EmptyState title="No clients yet" description="Clients assigned to you will appear here." /> : !shown.length ? <EmptyState title="No clients match" description="Clear the search to see every client." /> : view === "grid" ? <div className="lq-client-grid">
          {shown.map((row) => <button key={row.client} type="button" className="lq-client-card" onClick={() => setClientId(row.client)} aria-label={`Open lead quality for ${row.name}`}>
            <span className="lq-client-head"><strong>{row.name}</strong>{isAdmin ? <span className={`lq-source-pill ${row.sources ? (row.sourceErrors ? "is-error" : "is-on") : ""}`}>{sourceLabel(row)}</span> : null}</span>
            <span className="lq-client-total"><b>{row.total.toLocaleString()}</b> {row.total === 1 ? "lead" : "leads"}</span>
            <span className="lq-stage-bar" aria-hidden="true">{row.total ? (["new", "contacted", "interested", "meeting", "won", "lost", "unreachable", "junk"] as const).map((stage) => row.byStage[stage] ? <span key={stage} className={`stage-${stage}`} style={{ width: `${rate(row.byStage[stage], row.total) * 100}%` }} /> : null) : null}</span>
            <span className="lq-client-metrics">
              <span><small>Contacted</small><b className={row.total ? tone(rate(row.contacted, row.total), .8, .6) : ""}>{pct(row.contacted, row.total)}</b></span>
              <span><small>Qualified</small><b className={row.total ? tone(rate(row.qualified, row.total), .3, .15) : ""}>{pct(row.qualified, row.total)}</b></span>
              <span><small>Won</small><b>{pct(row.won, row.total)}</b></span>
              <span><small>Lost</small><b>{pct(row.lost, row.total)}</b></span>
              <span><small>Junk</small><b className={row.total ? tone(rate(row.junk, row.total), .15, .3, false) : ""}>{pct(row.junk, row.total)}</b></span>
              <span><small>First reply</small><b className={row.avgResponseMinutes === null ? "" : tone(row.avgResponseMinutes, 60, 180, false)}>{minutesLabel(row.avgResponseMinutes)}</b></span>
            </span>
            <span className="lq-client-foot"><span className={row.waiting24h ? "lq-warn" : ""}>{row.waiting24h ? `${row.waiting24h} waiting 24h+` : "No one waiting"}</span><span className="lq-open">Open <ChevronRight aria-hidden="true" /></span></span>
          </button>)}
        </div> : <div className="lq-table-wrap"><table className="lq-table">
          <thead><tr><th>Client</th><th>Leads</th><th>Contacted</th><th>Qualified</th><th>Won</th><th>Lost</th><th>Junk</th><th>First reply</th><th>Waiting 24h+</th>{isAdmin ? <th>Lead source</th> : null}</tr></thead>
          <tbody>{shown.map((row) => <tr key={row.client} className="is-clickable" tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter") setClientId(row.client) }} onClick={() => setClientId(row.client)}>
            <td><strong>{row.name}</strong></td>
            <td>{row.total.toLocaleString()}</td>
            <td className={row.total ? tone(rate(row.contacted, row.total), .8, .6) : ""}>{pct(row.contacted, row.total)}</td>
            <td className={row.total ? tone(rate(row.qualified, row.total), .3, .15) : ""}>{pct(row.qualified, row.total)}</td>
            <td>{pct(row.won, row.total)}</td>
            <td>{pct(row.lost, row.total)}</td>
            <td className={row.total ? tone(rate(row.junk, row.total), .15, .3, false) : ""}>{pct(row.junk, row.total)}</td>
            <td className={row.avgResponseMinutes === null ? "" : tone(row.avgResponseMinutes, 60, 180, false)}>{minutesLabel(row.avgResponseMinutes)}</td>
            <td className={row.waiting24h ? "lq-warn" : ""}>{row.waiting24h}</td>
            {isAdmin ? <td><span className={row.sourceErrors ? "lq-bad" : row.sources ? "" : "lq-hint"}>{sourceLabel(row)}</span></td> : null}
          </tr>)}</tbody>
        </table></div>}
      </section>
    </>}
  </div>
}

export function ClientQuality({ isAdmin, clientId, clientName, range, onRange, serviceAccount, sheetsReady, onBack, eyebrow = "LEAD QUALITY", initialTab = "performance", header }: { isAdmin: boolean; clientId: string; clientName: string; range: DateRangeValue; onRange: (next: DateRangeValue) => void; serviceAccount: string; sheetsReady: boolean; onBack?: () => void; eyebrow?: string; initialTab?: "performance" | "connectivity"; header?: ReactNode }) {
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState("")
  const [groupBy, setGroupBy] = useState<"campaigns" | "ads">("campaigns")
  const [tab, setTab] = useState<"performance" | "connectivity">(initialTab)
  const load = useCallback(async () => {
    try { setStats(await crmAction<Stats & { ok?: boolean }>({ action: "leadStats", client: clientId, ...rangeParams(range) })); setError("") }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Lead quality could not be loaded.") }
  }, [clientId, range])
  useEffect(() => { if (range.preset !== "custom" || (range.since && range.until)) void load() }, [load, range])
  // Pull new sheet rows while the page is open.
  useEffect(() => { void crmAction<{ added?: number }>({ action: "leadsSyncTick", client: clientId }).then((result) => { if (result.added) void load() }).catch(() => undefined) }, [clientId, load])

  const t = stats?.totals
  const spend = stats?.spend && !stats.spend.error ? stats.spend : null
  const money = (value: number) => `${spend?.currency === "PKR" || !spend?.currency ? "Rs" : spend.currency} ${Math.round(value).toLocaleString("en-PK")}`
  const costPer = (amount: number | undefined, count: number) => amount && count ? money(amount / count) : "—"
  const groups = stats ? (groupBy === "campaigns" ? stats.campaigns : stats.ads) : []

  return <div className="lead-quality-page">
    {onBack ? <button className="lq-back" type="button" onClick={onBack}><ArrowLeft aria-hidden="true" /> All clients</button> : null}
    {header}
    <PageHeader eyebrow={eyebrow} title={clientName} actions={<DateRangeControl compact value={range.preset === "custom" ? range : { ...range, since: range.since || isoDay(-29), until: range.until || isoDay(0) }} onChange={onRange} />} />
    {isAdmin ? <div className="lq-tabs" role="tablist" aria-label="Client lead views"><button type="button" role="tab" aria-selected={tab === "performance"} onClick={() => setTab("performance")}>Performance</button><button type="button" role="tab" aria-selected={tab === "connectivity"} onClick={() => setTab("connectivity")}>Lead Connectivity</button></div> : null}
    {tab === "connectivity" && isAdmin ? <LeadConnectivity clientId={clientId} sources={stats?.sources || []} serviceAccount={serviceAccount} sheetsReady={sheetsReady} onChanged={() => void load()} /> : error ? <EmptyState title="Lead quality could not be loaded" description={error} action={<button className="button-primary" type="button" onClick={() => void load()}>Try again</button>} /> : !stats || !t ? <div className="leads-skeleton" aria-busy="true"><span /><span /><span /><span /></div> : <>
      <div className="leads-stats is-stages">
        <StatCard label="Leads in CRM" value={t.total.toLocaleString()} detail={spend?.metaLeads ? `Meta reports ${spend.metaLeads.toLocaleString()} leads` : rangeLabel(range)} />
        <StatCard label="New · not contacted" value={pct(t.new, t.total)} detail={t.waiting24h ? `${plural(t.new, "lead")} · ${t.waiting24h} waiting 24h+` : plural(t.new, "lead")} tone={t.waiting24h ? "warning" : "default"} />
        <StatCard label="Contacted" value={pct(t.contacted, t.total)} detail={`${plural(t.contacted, "lead")} · first reply ${minutesLabel(t.avgResponseMinutes)}`} tone={t.total && rate(t.contacted, t.total) < .6 ? "warning" : "default"} />
        <StatCard label="Qualified" value={pct(t.qualified, t.total)} detail={spend ? `Cost per qualified ${costPer(spend.total, t.qualified)}` : plural(t.qualified, "lead")} tone="info" />
        <StatCard label="Meeting stage" value={pct(t.byStage.meeting, t.total)} detail={plural(t.byStage.meeting, "lead")} tone="info" />
        <StatCard label="Won" value={pct(t.won, t.total)} detail={spend ? `Cost per deal ${costPer(spend.total, t.won)}` : plural(t.won, "deal")} tone="success" />
        <StatCard label="Lost" value={pct(t.lost, t.total)} detail={plural(t.lost, "lead")} tone={t.lost ? "danger" : "default"} />
        <StatCard label="Not reachable" value={pct(t.unreachable, t.total)} detail={plural(t.unreachable, "lead")} tone={t.unreachable ? "warning" : "default"} />
        <StatCard label="Junk" value={pct(t.junk, t.total)} detail={plural(t.junk, "lead")} tone={rate(t.junk, t.total) > .3 ? "danger" : "default"} />
        <StatCard label="Duplicates" value={pct(t.duplicates, t.total)} detail={`${plural(t.duplicates, "repeat number")} in 30 days`} />
      </div>

      <section className="overview-panel">
          <div className="overview-panel-heading"><div><h2>Funnel</h2><p>Share of leads that reached each step{spend ? ` · ad spend ${money(spend.total || 0)}` : ""}.</p></div></div>
          <div className="lq-funnel">
            {[["Leads", t.total, "#7F5AFF"], ["Contacted", t.contacted, "#0ea5e9"], ["Qualified", t.qualified, "#6340D3"], ["Won", t.won, "#16a34a"], ["Lost", t.lost, "#dc2626"], ["Not reachable", t.unreachable, "#d97706"], ["Junk", t.junk, "#475569"]].map(([label, value, color]) => <div className="lq-funnel-row" key={String(label)}>
              <span>{label}</span><span className="lq-funnel-track"><span style={{ width: `${t.total ? Math.max(Number(value) ? 2 : 0, rate(Number(value), t.total) * 100) : 0}%`, ["--stage" as string]: String(color) }} /></span><b>{Number(value).toLocaleString()} · {pct(Number(value), t.total)}</b>
            </div>)}
          </div>
          {t.waiting24h || t.overdueFollowUps ? <p className="lq-hint" style={{ marginTop: 12 }}>{t.waiting24h ? `${t.waiting24h} new lead${t.waiting24h === 1 ? " is" : "s are"} waiting over 24 hours. ` : ""}{t.overdueFollowUps ? `${t.overdueFollowUps} follow-up${t.overdueFollowUps === 1 ? " is" : "s are"} overdue.` : ""} Worth a reminder to the client: slow follow-up lowers quality more than the ads do.</p> : null}
          {stats.spend?.error ? <p className="lq-hint" style={{ marginTop: 12 }}>Ad spend unavailable: {stats.spend.error}</p> : null}
        </section>

      <section className="overview-panel">
        <div className="overview-panel-heading"><div><h2>Quality by {groupBy === "campaigns" ? "campaign" : "ad"}</h2><p>Scale what brings qualified leads and deals; fix or pause what brings junk.</p></div>
          <div className="lq-section-tabs" role="group" aria-label="Group by"><button type="button" aria-pressed={groupBy === "campaigns"} onClick={() => setGroupBy("campaigns")}>Campaigns</button><button type="button" aria-pressed={groupBy === "ads"} onClick={() => setGroupBy("ads")}>Ads</button></div></div>
        {!groups.length ? <EmptyState title="No leads in this range" description="Pick a wider date range, or connect the client's lead sheet." /> : <div className="lq-table-wrap"><table className="lq-table">
          <thead><tr><th>{groupBy === "campaigns" ? "Campaign" : "Ad"}</th><th>Leads</th><th>Contacted</th><th>Qualified</th><th>Won</th><th>Lost</th><th>Junk</th>{spend ? <><th>Spend</th><th>Cost / lead</th><th>Cost / qualified</th><th>Cost / won</th></> : null}</tr></thead>
          <tbody>{groups.map((group, index) => {
            const label = groupBy === "campaigns" ? group.name || "" : group.ad || ""
            const groupSpend = spend ? (groupBy === "campaigns" ? spend.campaigns?.[label] : spend.ads?.[`${group.campaign || ""}\u0001${label}`]) : undefined
            return <tr key={index}>
              <td title={label}><strong>{label}</strong>{groupBy === "ads" && group.campaign ? <small>{group.campaign}</small> : null}</td>
              <td>{group.total}</td>
              <td>{pct(group.contacted, group.total)}</td>
              <td className={tone(rate(group.qualified, group.total), .3, .15)}>{pct(group.qualified, group.total)}</td>
              <td>{pct(group.won, group.total)}</td>
              <td>{pct(group.lost, group.total)}</td>
              <td className={tone(rate(group.junk, group.total), .15, .3, false)}>{pct(group.junk, group.total)}</td>
              {spend ? <><td>{groupSpend !== undefined ? money(groupSpend) : "—"}</td><td>{costPer(groupSpend, group.total)}</td><td><strong>{costPer(groupSpend, group.qualified)}</strong></td><td>{costPer(groupSpend, group.won)}</td></> : null}
            </tr>
          })}</tbody>
        </table></div>}
      </section>
    </>}
  </div>
}

type FoldTone = "ok" | "warn" | "fail" | "none"
type FoldProps = { open: boolean; onToggle: () => void }
const PILL: Record<FoldTone, string> = { ok: "Working", warn: "Review", fail: "Fix", none: "Not set" }

/** One Lead Connectivity section: a compact card that opens like a dropdown. */
function Fold({ id, open, onToggle, icon: Icon, title, summary, tone, pill, children }: FoldProps & { id: string; icon: ComponentType<{ "aria-hidden"?: boolean }>; title: string; summary: ReactNode; tone: FoldTone; pill?: string; children: ReactNode }) {
  return <section className={`lq-fold is-${tone}${open ? " is-open" : ""}`}>
    <button type="button" className="lq-fold-head" aria-expanded={open} aria-controls={`lq-fold-${id}`} onClick={onToggle}>
      <span className="lq-fold-icon"><Icon aria-hidden /></span>
      <span className="lq-fold-text"><strong>{title}</strong><small>{summary}</small></span>
      {pill !== "" ? <span className={`lq-pill is-${tone}`}>{pill || PILL[tone]}</span> : null}
      <ChevronDown aria-hidden="true" className="lq-fold-chevron" />
    </button>
    {open ? <div className="lq-fold-body" id={`lq-fold-${id}`}>{children}</div> : null}
  </section>
}

function LeadConnectivity({ clientId, sources, serviceAccount, sheetsReady, onChanged }: { clientId: string; sources: LeadSourceInfo[]; serviceAccount: string; sheetsReady: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState("")
  const fold = (id: string): FoldProps => ({ open: open === id, onToggle: () => setOpen((current) => current === id ? "" : id) })
  return <div className="lq-folds">
    <MetaHealthCheck clientId={clientId} {...fold("health")} />
    <LeadSources clientId={clientId} sources={sources} serviceAccount={serviceAccount} sheetsReady={sheetsReady} onChanged={onChanged} {...fold("sources")} />
    <ConversionsApiCard clientId={clientId} {...fold("capi")} />
    <PipelineSettings clientId={clientId} {...fold("pipeline")} />
    <Fold id="howto" icon={BookOpen} title="How to connect" summary="Share the client's sheet with the Growiz service account, or connect their Meta forms." tone="none" pill="" {...fold("howto")}>
      <p className="lq-hint">Only the owner and admins see this tab. The client never sees which sheet feeds their pipeline.</p>
      <ol className="lq-steps">
        <li>Open the client&apos;s leads spreadsheet → <strong>Share</strong> → add this email as <strong>Viewer</strong>:
          <div className="lq-copy"><code>{serviceAccount || "Service account not configured"}</code><button className="button-secondary" type="button" onClick={() => { void navigator.clipboard?.writeText(serviceAccount); showToast("Email copied.") }}><Copy aria-hidden="true" style={{ width: 13, height: 13 }} /> Copy</button></div></li>
        <li>Open <strong>Lead sources</strong> above → <strong>Connect sheet</strong>, paste the link and click <strong>Check sheet</strong>.</li>
        <li>Choose the <strong>tab</strong> (a spreadsheet with several tabs shows a dropdown; a link ending in #gid picks that tab).</li>
        <li>Match the columns (map the <strong>id</strong> column to Lead ID), then <strong>Connect &amp; import</strong>.</li>
        <li>Or use <strong>Connect Meta forms</strong>: pick the client&apos;s Page and tick its forms.</li>
      </ol>
    </Fold>
  </div>
}

type HealthCheck = { key: string; label: string; status: "ok" | "warn" | "fail" | "skip"; detail: string; fix: string }
type HealthResult = { checkedAt: number; overall: "ok" | "warn" | "fail"; tally: Record<string, number>; checks: HealthCheck[] }
const HEALTH_ICON = { ok: CircleCheck, warn: TriangleAlert, fail: CircleX, skip: CircleMinus }

/** Verifies the client's whole Meta setup with the system user's own access, and says how to fix each gap. */
function MetaHealthCheck({ clientId, ...foldProps }: { clientId: string } & FoldProps) {
  const [result, setResult] = useState<HealthResult | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setResult(null); void crmAction<{ last: HealthResult | null }>({ action: "metaHealthLast", client: clientId }).then((data) => setResult(data.last)).catch(() => undefined) }, [clientId])
  async function run() {
    setBusy(true)
    try { setResult(await crmAction<HealthResult>({ action: "metaHealthCheck", client: clientId })) }
    catch (caught) { showToast(caught instanceof Error ? caught.message : "The check could not run.") }
    finally { setBusy(false) }
  }
  const headline = !result ? "Not checked yet" : result.overall === "ok" ? "Everything works" : result.overall === "warn" ? `${result.tally.warn} to review` : `${result.tally.fail} to fix${result.tally.warn ? ` · ${result.tally.warn} to review` : ""}`
  const tone: FoldTone = result?.overall || "none"
  return <Fold id="health" icon={ShieldCheck} title="Meta health check" summary={result ? `${headline} · checked ${ago(result.checkedAt)}` : "Not checked yet: tests token, ad account, Page, leads, dataset and delivery"} tone={tone} pill={!result ? "Not run" : result.overall === "ok" ? "Working" : result.overall === "warn" ? `${result.tally.warn} to review` : `${result.tally.fail} to fix`} {...foldProps}>
    <div className="lq-fold-toolbar"><span>{result ? `Checked ${ago(result.checkedAt)} with the Growiz CRM system user's own access.` : "Runs with the Growiz CRM system user's own access."}</span><button className="button-primary" type="button" disabled={busy} onClick={() => void run()}><RefreshCw aria-hidden="true" className={busy ? "is-spinning" : ""} /> {busy ? "Checking…" : result ? "Run again" : "Run check"}</button></div>
    {result ? <ul className="lq-health-list">{result.checks.map((check) => {
      const Icon = HEALTH_ICON[check.status]
      return <li key={check.key} className={`is-${check.status}`}>
        <Icon aria-hidden="true" />
        <div><strong>{check.label}</strong><span>{check.detail}</span>{check.fix && check.status !== "ok" ? <small><b>Fix:</b> {check.fix}</small> : null}</div>
      </li>
    })}</ul> : null}
  </Fold>
}

type CapiState = { datasetId: string; enabled: boolean; adAccount: string; datasets: { id: string; name: string }[]; datasetError: string; summary: { sent7d: number; failed7d: number; pending: number; lastAt: number; metaLeads28d: number; coverage: number; recent: { event: string; status: string; message: string; at: number }[] } }

/** Sends each stage change back to Meta so the ad delivery optimises for leads that turn into customers. */
function ConversionsApiCard({ clientId, ...foldProps }: { clientId: string } & FoldProps) {
  const [data, setData] = useState<CapiState | null>(null)
  const [datasetId, setDatasetId] = useState("")
  const [testCode, setTestCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const apply = (result: CapiState) => { setData(result); setDatasetId(result.datasetId || (result.datasets.length === 1 ? result.datasets[0].id : "")) }
  useEffect(() => { void crmAction<CapiState>({ action: "capiSettings", client: clientId }).then(apply).catch((caught) => setError(caught instanceof Error ? caught.message : "Could not load.")) }, [clientId])
  async function call(body: Record<string, unknown>, done: string) {
    setBusy(true)
    try { apply(await crmAction<CapiState>({ client: clientId, ...body })); showToast(done) }
    catch (caught) { showToast(caught instanceof Error ? caught.message : "Something went wrong.") }
    finally { setBusy(false) }
  }
  const capiTone: FoldTone = error ? "fail" : !data ? "none" : data.summary.failed7d ? "fail" : data.enabled ? (data.summary.metaLeads28d && data.summary.coverage < 60 ? "warn" : "ok") : data.datasetId ? "warn" : "none"
  const capiSummary = error ? error : !data ? "Loading…" : !data.adAccount ? "Link the client's Meta ad account first" : data.enabled ? `On · ${plural(data.summary.sent7d, "event")} sent in 7 days${data.summary.metaLeads28d ? ` · coverage ${data.summary.coverage}%` : ""}${data.summary.failed7d ? ` · ${data.summary.failed7d} failed` : ""}` : data.datasetId ? "Off · dataset chosen, not switched on" : "Off · no dataset chosen"
  return <Fold id="capi" icon={Send} title="Conversions API" summary={capiSummary} tone={capiTone} pill={capiTone === "none" ? "Off" : capiTone === "warn" && data && !data.enabled ? "Off" : undefined} {...foldProps}>
    <p className="lq-hint">Sends each lead&apos;s stage (Contacted, Qualified, Converted, Lost…) back to the client&apos;s own Meta dataset, so their ads find more buyers, not just form fillers.</p>
    {error ? <p className="lead-modal-error">{error}</p> : !data ? <p className="lead-modal-note">Loading…</p> : !data.adAccount ? <p className="lead-modal-note">Link this client&apos;s Meta ad account first (client → Meta Ads). Then choose its dataset here.</p> : <>
      <div className="lead-inline-form">
        <label>Dataset (pixel)<select value={datasetId} disabled={busy} onChange={(event) => setDatasetId(event.target.value)}><option value="">Choose…</option>{data.datasets.map((dataset) => <option key={dataset.id} value={dataset.id}>{dataset.name} · {dataset.id}</option>)}{datasetId && !data.datasets.some((dataset) => dataset.id === datasetId) ? <option value={datasetId}>{datasetId}</option> : null}</select></label>
        <button className={data.enabled ? "button-secondary" : "button-primary"} type="button" disabled={busy || (!data.enabled && !datasetId)} onClick={() => void call({ action: "capiSave", datasetId, enabled: !data.enabled }, data.enabled ? "Conversions API switched off." : "Conversions API switched on.")}>{data.enabled ? "Switch off" : "Switch on"}</button>
        {data.enabled && datasetId !== data.datasetId ? <button className="button-primary" type="button" disabled={busy || !datasetId} onClick={() => void call({ action: "capiSave", datasetId, enabled: true }, "Dataset saved.")}>Save dataset</button> : null}
      </div>
      {data.datasetError ? <p className="lead-modal-error">{data.datasetError}</p> : !data.datasets.length ? <p className="lead-modal-note">No datasets found on {data.adAccount}. Create one in Events Manager and assign it to the system user.</p> : null}
      <div className="leads-stats capi-stats">
        <StatCard label="Status" value={data.enabled ? "On" : "Off"} detail={data.summary.lastAt ? `Last sent ${ago(data.summary.lastAt)}` : "Nothing sent yet"} tone={data.enabled ? "success" : "default"} />
        <StatCard label="Events · 7 days" value={data.summary.sent7d.toLocaleString()} detail={data.summary.failed7d ? `${data.summary.failed7d} failed · retried every 10 min` : data.summary.pending ? `${data.summary.pending} waiting` : "All delivered"} tone={data.summary.failed7d ? "warning" : "default"} />
        <StatCard label="Lead coverage" value={data.summary.metaLeads28d ? `${data.summary.coverage}%` : "—"} detail={`Meta needs 60%+ · ${plural(data.summary.metaLeads28d, "Meta lead")} in 28 days`} tone={!data.summary.metaLeads28d ? "default" : data.summary.coverage >= 60 ? "success" : "warning"} />
        <StatCard label="Leads / month" value={data.summary.metaLeads28d.toLocaleString()} detail={data.summary.metaLeads28d >= 200 ? "Enough for Conversion Leads goal" : "Meta wants 200+ for the Conversion Leads goal"} tone={data.summary.metaLeads28d >= 200 ? "success" : "default"} />
      </div>
      <p className="lead-modal-note">Sent automatically: <strong>Lead</strong> when a Meta lead arrives, then <strong>Contacted → Qualified → {"Meeting"} → Converted</strong> (or Lost / Disqualified / Unreachable) when the client changes the stage. Only leads with a Meta lead ID are sent; walk-in leads are not.</p>
      <div className="lead-inline-form">
        <label>Test event code (optional)<input value={testCode} placeholder="TEST12345" onChange={(event) => setTestCode(event.target.value)} /></label>
        <button className="button-secondary" type="button" disabled={busy || !datasetId || datasetId !== data.datasetId} onClick={() => void call({ action: "capiTest", testCode }, "Test event sent. Check Events Manager → Test events.")}>Send test event</button>
      </div>
      {data.summary.recent.length ? <ul className="capi-events">{data.summary.recent.map((item, index) => <li key={index} className={item.status === "failed" ? "is-failed" : ""}><span>{item.event}{item.status === "failed" && item.message ? ` · ${item.message}` : ""}</span><small>{ago(item.at)}</small></li>)}</ul> : null}
    </>}
  </Fold>
}

function PipelineSettings({ clientId, ...foldProps }: { clientId: string } & FoldProps) {
  const [label, setLabel] = useState("")
  const [saved, setSaved] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => { void crmAction<{ meetingLabel: string }>({ action: "leadSources", client: clientId }).then((result) => { setLabel(result.meetingLabel); setSaved(result.meetingLabel) }).catch(() => undefined) }, [clientId])
  return <Fold id="pipeline" icon={Settings2} title="Pipeline settings" summary={saved ? `Meeting stage is called “${saved}” in the client's Leads page` : "Loading…"} tone="none" pill="" {...foldProps}>
    <div className="lead-inline-form">
      <label>Meeting stage name<select value={label} disabled={!saved || busy} onChange={(event) => setLabel(event.target.value)}>{["Meeting", "Site visit", "Appointment", "Demo"].map((option) => <option key={option}>{option}</option>)}</select></label>
      <button className="button-primary" type="button" disabled={!label || label === saved || busy} onClick={async () => {
        setBusy(true)
        try { await crmAction({ action: "leadMeetingLabel", client: clientId, meetingLabel: label }); setSaved(label); showToast(`Stage renamed to ${label}.`) }
        catch (caught) { showToast(caught instanceof Error ? caught.message : "The stage name could not be saved.") }
        finally { setBusy(false) }
      }}>{busy ? "Saving…" : "Save"}</button>
    </div>
  </Fold>
}

function LeadSources({ clientId, sources, serviceAccount, sheetsReady, onChanged, ...foldProps }: { clientId: string; sources: LeadSourceInfo[]; serviceAccount: string; sheetsReady: boolean; onChanged: () => void } & FoldProps) {
  const [connecting, setConnecting] = useState<LeadSourceInfo | "new" | null>(null)
  const [metaSource, setMetaSource] = useState<LeadSourceInfo | "new" | null>(null)
  const [busy, setBusy] = useState("")
  const sync = async (source: LeadSourceInfo) => {
    setBusy(source.id)
    try { const result = await crmAction<{ added: number; rows: number }>({ action: "leadSourceSync", client: clientId, id: source.id }); showToast(`Synced ${result.rows} rows · ${result.added} new lead${result.added === 1 ? "" : "s"}.`); onChanged() }
    catch (caught) { showToast(caught instanceof Error ? caught.message : "Sync failed.") }
    finally { setBusy("") }
  }
  const remove = async (source: LeadSourceInfo) => {
    if (!await confirmAction({ title: "Disconnect this sheet?", message: "New rows stop arriving. Leads already imported stay with the client.", confirmLabel: "Disconnect", tone: "danger" })) return
    try { await crmAction({ action: "leadSourceDelete", client: clientId, id: source.id }); showToast("Sheet disconnected."); onChanged() }
    catch (caught) { showToast(caught instanceof Error ? caught.message : "The sheet could not be disconnected.") }
  }
  const edit = async (source: LeadSourceInfo) => {
    try { const result = await crmAction<{ sources: LeadSourceInfo[] }>({ action: "leadSources", client: clientId }); setConnecting(result.sources.find((item) => item.id === source.id) || source) }
    catch (caught) { showToast(caught instanceof Error ? caught.message : "The sheet settings could not be opened.") }
  }
  const failing = sources.filter((source) => source.status === "error" || source.lastError).length
  const lastSync = Math.max(0, ...sources.map((source) => source.lastSyncedAt))
  const sheets = sources.filter((source) => source.kind !== "meta").length
  const metas = sources.length - sheets
  const sourceTone: FoldTone = !sources.length ? "none" : failing ? "fail" : "ok"
  const sourceSummary = !sources.length ? "Nothing connected yet" : [metas ? plural(metas, "Meta form connection") : "", sheets ? plural(sheets, "sheet") : "", lastSync ? `synced ${ago(lastSync)}` : "waiting for first sync", `${sources.reduce((sum, source) => sum + source.lastCount, 0).toLocaleString()} rows`, failing ? `${failing} failing` : ""].filter(Boolean).join(" · ")
  return <>
  <Fold id="sources" icon={Database} title="Lead sources" summary={sourceSummary} tone={sourceTone} pill={!sources.length ? "Not connected" : undefined} {...foldProps}>
    <div className="lq-fold-toolbar"><span>New leads arrive in the client&apos;s portal every 10 minutes.{sheetsReady ? "" : " Google Sheets isn't set up yet (GOOGLE_SERVICE_ACCOUNT_JSON)."}</span><div className="lq-source-actions">{sheetsReady ? <button className="button-primary" type="button" onClick={() => setConnecting("new")}><Link2 aria-hidden="true" /> Connect sheet</button> : null}<button className="button-secondary" type="button" onClick={() => setMetaSource("new")}><FileInput aria-hidden="true" /> Connect Meta forms</button></div></div>
    <div style={{ display: "grid", gap: 8 }}>
      {sources.map((source) => <div className="lq-source" key={source.id}>
        <div className="lq-source-head"><strong><Sheet aria-hidden="true" style={{ width: 14, height: 14, verticalAlign: -2 }} /> {source.kind === "meta" ? "Meta forms · " : ""}{source.title || "Google Sheet"}{source.tab ? ` · ${source.tab}` : ""}</strong><small>{source.status === "syncing" ? "Syncing…" : source.lastSyncedAt ? `Synced ${ago(source.lastSyncedAt)} · ${source.lastCount} ${source.kind === "meta" ? "leads" : "rows"}` : "Waiting for first sync"}</small></div>
        {source.lastError ? <p className="is-error">{source.lastError}</p> : null}
        <div className="lq-source-actions"><button className="button-secondary" type="button" disabled={busy === source.id} onClick={() => void sync(source)}><RefreshCw aria-hidden="true" style={{ width: 13, height: 13 }} /> {busy === source.id ? "Syncing…" : "Sync now"}</button>{source.kind === "meta" ? <button className="button-secondary" type="button" onClick={() => setMetaSource(source)}>Forms</button> : <button className="button-secondary" type="button" onClick={() => void edit(source)}>Columns</button>}<button className="finance-danger-button" type="button" onClick={() => void remove(source)}><Trash2 aria-hidden="true" style={{ width: 13, height: 13 }} /> Disconnect</button></div>
      </div>)}
      {!sources.length ? <p className="lq-hint">Nothing connected yet.</p> : null}
    </div>
  </Fold>
    {metaSource ? <ConnectMetaDialog clientId={clientId} source={metaSource === "new" ? null : metaSource} onClose={() => setMetaSource(null)} onSaved={() => { setMetaSource(null); onChanged() }} /> : null}
    {connecting ? <ConnectSheetDialog clientId={clientId} source={connecting === "new" ? null : connecting} serviceAccount={serviceAccount} onClose={() => setConnecting(null)} onSaved={() => { setConnecting(null); onChanged() }} /> : null}
  </>
}

function ConnectMetaDialog({ clientId, source, onClose, onSaved }: { clientId: string; source: LeadSourceInfo | null; onClose: () => void; onSaved: () => void }) {
  const [pages, setPages] = useState<{ id: string; name: string; canLeads: boolean }[] | null>(null)
  const [pageId, setPageId] = useState(source?.pageId || "")
  const [forms, setForms] = useState<{ id: string; name: string; status: string; leadsCount: number }[] | null>(null)
  const [picked, setPicked] = useState<string[]>(source?.formIds || [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { void crmAction<{ pages: { id: string; name: string; canLeads: boolean }[] }>({ action: "metaLeadPages", client: clientId }).then((result) => setPages(result.pages)).catch((caught) => setError(caught instanceof Error ? caught.message : "Pages could not be loaded.")) }, [clientId])
  useEffect(() => {
    if (!pageId) return
    let live = true
    void crmAction<{ forms: { id: string; name: string; status: string; leadsCount: number }[] }>({ action: "metaLeadForms", client: clientId, pageId }).then((result) => { if (live) { setForms(result.forms); setError("") } }).catch((caught) => { if (live) { setForms([]); setError(caught instanceof Error ? caught.message : "Forms could not be loaded.") } })
    return () => { live = false }
  }, [clientId, pageId])
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="lead-modal is-wide" role="dialog" aria-modal="true" aria-labelledby="connect-meta-title">
      <div className="lead-modal-head"><h2 id="connect-meta-title">{source ? "Meta lead forms" : "Connect Meta lead forms"}</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}>×</button></div>
      <div className="lq-connect">
        <p className="lq-hint">Leads come straight from Meta every 10 minutes (first sync: last 90 days). Needs <strong>leads_retrieval</strong> approved for your Meta app, and the client&apos;s Page assigned to the Growiz system user with lead access.</p>
        <label>Facebook Page<select value={pageId} disabled={!pages || Boolean(source)} onChange={(event) => { setPageId(event.target.value); setForms(null); setPicked([]) }}><option value="">{pages ? "Choose a Page…" : "Loading Pages…"}</option>{(pages || []).map((page) => <option key={page.id} value={page.id}>{page.name}</option>)}</select></label>
        {pageId ? !forms ? <p className="lq-hint">Loading lead forms…</p> : forms.length ? <fieldset className="lq-form-list"><legend>Lead forms</legend>{forms.map((form) => <label key={form.id}><input type="checkbox" checked={picked.includes(form.id)} onChange={(event) => setPicked(event.target.checked ? [...picked, form.id] : picked.filter((id) => id !== form.id))} /><span><strong>{form.name}</strong><small>{form.status === "ACTIVE" ? "Active" : form.status.toLowerCase() || "—"} · {form.leadsCount.toLocaleString()} leads</small></span></label>)}</fieldset> : !error ? <p className="lq-hint">This Page has no lead forms.</p> : null : null}
        {error ? <p className="lead-error" role="alert">{error}</p> : null}
      </div>
      <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={onClose}>Cancel</button><button className="button-primary" type="button" disabled={busy || !pageId || !picked.length} onClick={async () => {
        setBusy(true); setError("")
        try { const result = await crmAction<{ added: number; error: string }>({ action: "metaLeadSourceSave", client: clientId, id: source?.id, pageId, formIds: picked }); showToast(result.error ? `Saved, but the first sync failed: ${result.error}` : `Connected · ${result.added} lead${result.added === 1 ? "" : "s"} imported.`); onSaved() }
        catch (caught) { setError(caught instanceof Error ? caught.message : "The forms could not be connected.") }
        finally { setBusy(false) }
      }}>{busy ? "Connecting…" : source ? "Save forms" : "Connect & import"}</button></div>
    </div>
  </div>
}

function ConnectSheetDialog({ clientId, source, serviceAccount, onClose, onSaved }: { clientId: string; source: LeadSourceInfo | null; serviceAccount: string; onClose: () => void; onSaved: () => void }) {
  const [url, setUrl] = useState(source?.url || "")
  const [sheet, setSheet] = useState<{ title: string; tabs: string[]; tab: string; headers: string[]; rowCount: number; mapping: Record<string, number> } | null>(null)
  const [mapping, setMapping] = useState<Record<string, number>>(source?.mapping || {})
  const [meetingLabel, setMeetingLabel] = useState("Meeting")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { void crmAction<{ meetingLabel: string }>({ action: "leadSources", client: clientId }).then((result) => setMeetingLabel(result.meetingLabel)).catch(() => undefined) }, [clientId])
  const check = async (tab?: string) => {
    setBusy(true); setError("")
    try {
      const result = await crmAction<{ title: string; tabs: string[]; tab: string; headers: string[]; rowCount: number; mapping: Record<string, number> }>({ action: "leadSourceInspect", client: clientId, url, tab })
      setSheet(result)
      setMapping(source && result.tab === source.tab && source.mapping ? source.mapping : result.mapping)
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The sheet could not be opened.") }
    finally { setBusy(false) }
  }
  useEffect(() => { if (source?.url) void check(source.tab) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (!sheet) return
    setBusy(true); setError("")
    try {
      const result = await crmAction<{ added: number; rows: number; error: string }>({ action: "leadSourceSave", client: clientId, id: source?.id, url, tab: sheet.tab, mapping, meetingLabel })
      showToast(result.error ? `Saved, but the first sync failed: ${result.error}` : `Connected · ${result.added} lead${result.added === 1 ? "" : "s"} imported.`)
      onSaved()
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The sheet could not be connected.") }
    finally { setBusy(false) }
  }
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="lead-modal is-wide" role="dialog" aria-modal="true" aria-labelledby="connect-sheet-title">
      <div className="lead-modal-head"><h2 id="connect-sheet-title">{source ? "Sheet columns" : "Connect a Google Sheet"}</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}>×</button></div>
      <div className="lq-connect">
        {!source ? <ol className="lq-steps">
          <li>Open the client&apos;s leads sheet → <strong>Share</strong>.</li>
          <li>Add this email as <strong>Viewer</strong> (untick &ldquo;Notify people&rdquo;):
            <div className="lq-copy"><code>{serviceAccount || "Service account not configured"}</code><button className="button-secondary" type="button" onClick={() => { void navigator.clipboard?.writeText(serviceAccount); showToast("Email copied.") }}><Copy aria-hidden="true" style={{ width: 13, height: 13 }} /> Copy</button></div></li>
          <li>Paste the sheet link below and click <strong>Check sheet</strong>.</li>
        </ol> : null}
        <label>Google Sheet link<input type="url" placeholder="https://docs.google.com/spreadsheets/d/…" value={url} onChange={(event) => { setUrl(event.target.value); setSheet(null) }} /></label>
        {!sheet ? <div className="lead-modal-actions" style={{ justifyContent: "flex-start" }}><button className="button-primary" type="button" disabled={!url.trim() || busy} onClick={() => void check()}>{busy ? "Checking…" : "Check sheet"}</button></div> : <>
          <p className="lq-hint"><strong>{sheet.title}</strong> · {sheet.rowCount.toLocaleString()} rows. Only column names are shown here; the rows go straight to the client.</p>
          {sheet.tabs.length > 1 ? <label>Tab<select value={sheet.tab} onChange={(event) => void check(event.target.value)}>{sheet.tabs.map((tab) => <option key={tab}>{tab}</option>)}</select></label> : null}
          <div className="lead-mapping-grid">{MAPPING_FIELDS.map((field) => <label key={field.key}>{field.label}<select value={mapping[field.key] ?? ""} onChange={(event) => { const next = { ...mapping }; if (event.target.value === "") delete next[field.key]; else next[field.key] = Number(event.target.value); setMapping(next) }}><option value="">— Not in sheet —</option>{sheet.headers.map((header, index) => <option key={index} value={index}>{header || `Column ${index + 1}`}</option>)}</select></label>)}</div>
          <label>Name of the meeting stage for this client<select value={meetingLabel} onChange={(event) => setMeetingLabel(event.target.value)}>{["Meeting", "Site visit", "Appointment", "Demo"].map((label) => <option key={label}>{label}</option>)}</select></label>
          <p className="lq-hint">Columns you don&apos;t match (like form questions) are saved as the lead&apos;s answers.</p>
        </>}
        {error ? <p className="lead-error" role="alert">{error}</p> : null}
      </div>
      {sheet ? <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={onClose}>Cancel</button><button className="button-primary" type="button" disabled={busy || (mapping.name === undefined && mapping.firstName === undefined && mapping.phone === undefined && mapping.email === undefined)} onClick={() => void save()}>{busy ? "Saving…" : source ? "Save columns" : "Connect & import"}</button></div> : null}
    </div>
  </div>
}
