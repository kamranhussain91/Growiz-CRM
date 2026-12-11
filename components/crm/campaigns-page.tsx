"use client"

import { useEffect, useMemo, useState } from "react"
import type { FormEvent } from "react"
import { ArrowUpRight, CalendarDays, Eye, EyeOff, Image as ImageIcon, Link2, Pencil, Plus, Search } from "lucide-react"
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { crmAction, refreshCrm } from "./client-api"
import { localDateKey } from "./productivity-data"
import { CrmRecord, CrmState, recordText } from "./types"
import { EmptyState, PageHeader, StatCard, StatusBadge } from "./design-system"
import { canManageCampaigns } from "./roles"
import { deleteCrmRecord } from "./delete-record"
import { CampaignMetaPanel, syncedLabel } from "./meta-ads"
import { AdsManager, adsManagerClients, CampaignBreakdown, campaignNumbers, COLUMNS, DateRangeControl, DEFAULT_RANGE, rangeDates, rangeLabel, useFormat, useLinkedCampaignMetrics, type DateRangeValue, type MetricKey as AdsMetricKey, type Metrics } from "./ads-manager"
import { MetaSyncStatus } from "./meta-auto-sync"

type CampaignSnapshot = { week: string; impressions: number; clicks: number; results: number; spend?: number }
type CampaignFile = { id: string; name: string; type: string; uploadedAt?: number; version?: number; purpose?: string }
type CampaignsPageProps = {
  state: CrmState
  onCreate: (kind: "campaign", clientId?: string) => void
  onEdit: (record: CrmRecord) => void
}

const platforms = ["Meta Ads", "Instagram", "Google Ads", "LinkedIn", "Email / WhatsApp", "Other"]
const campaignStatuses = ["Draft", "Scheduled", "Active", "Paused", "Complete"]
const metricOptions = ["impressions", "clicks", "results", "spend"] as const

type MetricKey = (typeof metricOptions)[number]

function amount(value: unknown) {
  const parsed = Number(value || 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function money(value: number, currency = "PKR") {
  return `${currency || "PKR"} ${Math.round(value).toLocaleString()}`
}

function percent(value: number) {
  return `${value.toFixed(2)}%`
}

function latestFile(record: CrmRecord): CampaignFile | null {
  const files = Array.isArray(record.data.attachments) ? (record.data.attachments as CampaignFile[]).filter((file) => file.purpose !== "comment") : []
  return [...files].sort((a, b) => (b.version || b.uploadedAt || 0) - (a.version || a.uploadedAt || 0))[0] || null
}

function fileHref(record: CrmRecord, file: CampaignFile) {
  return `/api/growiz/files?record=${encodeURIComponent(record.id)}&kind=${encodeURIComponent(record.kind)}&file=${encodeURIComponent(file.id)}`
}

function snapshotList(record: CrmRecord): CampaignSnapshot[] {
  const value = record.data.snapshots
  if (!Array.isArray(value)) return []
  return value.filter((item): item is CampaignSnapshot => Boolean(item && typeof item === "object" && typeof (item as CampaignSnapshot).week === "string"))
    .map((item) => ({
      week: item.week,
      impressions: amount(item.impressions),
      clicks: amount(item.clicks),
      results: amount(item.results),
      ...(item.spend !== undefined ? { spend: amount(item.spend) } : {}),
    }))
    .sort((a, b) => a.week.localeCompare(b.week))
}

function safeExternalUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === "https:" ? url.toString() : ""
  } catch {
    return ""
  }
}

function CampaignCreativePreview({ record }: { record: CrmRecord }) {
  const file = latestFile(record)
  const candidate = String(record.data.previewImage || (record.id === "creative-northstar" ? "/growiz/northstar-wellness-dropper.png" : ""))
  const demoPreview = typeof window !== "undefined" && window.GROWIZ_DEMO_MODE && candidate.startsWith("/growiz/") && !candidate.split("/").includes("..") ? candidate : ""
  const url = file ? fileHref(record, file) : safeExternalUrl(recordText(record, "url")) || demoPreview
  if (!url) return <div className="campaign-creative-placeholder"><ImageIcon aria-hidden="true" /><span>Creative not connected</span></div>
  const type = file?.type || ""
  if (type.startsWith("video/")) return <video src={url} controls muted playsInline preload="none" aria-label={`Video creative for ${record.name}`} />
  if (type.startsWith("image/") || !type) return <img src={url} alt={`Creative for ${record.name}`} loading="lazy" />
  return <div className="campaign-creative-placeholder"><Link2 aria-hidden="true" /><span>{file?.name || "Linked creative"}</span></div>
}

function CampaignCard({ campaign, clientName, creatives, clientView, onOpen, cplTarget = 0, numbers, showMoney, liveLabel = "" }: {
  numbers: Metrics & { source: "meta" | "saved" }
  showMoney: boolean
  liveLabel?: string
  campaign: CrmRecord
  clientName: string
  cplTarget?: number
  creatives: CrmRecord[]
  clientView: boolean
  onOpen: () => void
}) {
  const budget = amount(campaign.data.budget)
  const spend = Number(numbers.spend || 0)
  const ratio = budget ? Math.min(100, spend / budget * 100) : 0
  const creative = creatives.find((item) => recordText(item, "campaign") === campaign.id)

  return (
    <article className="campaign-work-card">
      <div className="campaign-work-preview">{creative ? <CampaignCreativePreview record={creative} /> : <div className="campaign-creative-placeholder"><ImageIcon aria-hidden="true" /><span>No linked creative</span></div>}</div>
      <button className="campaign-work-body" type="button" onClick={onOpen} aria-label={`Open campaign ${campaign.name}`}>
        <div className="campaign-work-title-row"><div><span className="campaign-platform-badge">{recordText(campaign, "platform") || "Platform not set"}</span><h2>{campaign.name}</h2></div><StatusBadge status={recordText(campaign, "status")} /></div>
        <p className="campaign-client-name">{clientName}{campaign.data.metaCampaignId || campaign.data.metaSyncedAt ? <span className={`meta-sync-chip ${campaign.data.metaError ? "is-error" : ""}`} title={campaign.data.metaError ? String(campaign.data.metaError) : syncedLabel(campaign.data.metaSyncedAt)}>{campaign.data.metaError ? "Meta sync issue" : `Meta · ${syncedLabel(campaign.data.metaSyncedAt).replace(/^Synced /, "")}`}</span> : null}</p>
        {!clientView ? <div className="campaign-spend-row"><span>Spend vs budget</span><strong>{money(spend)} <span>/ {budget ? money(budget) : "Not set"}</span></strong></div> : null}
        {!clientView && budget > 0 ? <div className="campaign-progress-track" role="progressbar" aria-label={`${campaign.name} budget used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio)}><span style={{ width: `${ratio}%` }} /></div> : null}
        <div className="campaign-card-range"><span>{numbers.source === "meta" ? `Meta · ${liveLabel}` : "Saved totals · all time"}</span>{numbers.source === "meta" && !Number(numbers.impressions) ? <em>No delivery in this range</em> : null}</div>
        <MetricTiles numbers={numbers} showMoney={showMoney} cplTarget={clientView ? 0 : cplTarget} />
        <span className="campaign-card-open">View details <ArrowUpRight aria-hidden="true" /></span>
      </button>
    </article>
  )
}

/** What "results" means for each campaign goal (matches Meta's Results column). */
const GOAL_LABELS: Record<string, { name: string; short: string; cost: string; costShort: string }> = {
  Leads: { name: "Leads", short: "Leads", cost: "Cost per lead", costShort: "Cost/lead" },
  "Messaging conversations": { name: "Conversations", short: "Conversations", cost: "Cost per conversation", costShort: "Cost/conv." },
  Purchases: { name: "Purchases", short: "Purchases", cost: "Cost per purchase", costShort: "Cost/sale" },
  "Link clicks": { name: "Link clicks (result)", short: "Clicks", cost: "Cost per click", costShort: "Cost/click" },
  "Landing page views": { name: "Landing page views", short: "Page views", cost: "Cost per page view", costShort: "Cost/view" },
  Reach: { name: "People reached", short: "Reached", cost: "Cost per 1,000 reached", costShort: "Per 1K reach" },
  "Video plays": { name: "Video plays", short: "Plays", cost: "Cost per play", costShort: "Cost/play" },
  "Post engagement": { name: "Post engagement", short: "Engagement", cost: "Cost per engagement", costShort: "Cost/eng." },
  "": { name: "Results", short: "Results", cost: "Cost per result", costShort: "Cost/result" },
}

const TILE_KEYS: AdsMetricKey[] = ["results", "costPerResult", "spend", "impressions", "reach", "linkClicks", "ctr", "cpc"]
const CLIENT_TILE_KEYS: AdsMetricKey[] = ["results", "impressions", "reach", "linkClicks", "ctr", "frequency"]

/** Small metric tiles used on campaign cards and in the campaign drawer. */
function MetricTiles({ numbers, showMoney, cplTarget = 0, size = "card", currency = "PKR" }: { numbers: Metrics; showMoney: boolean; cplTarget?: number; size?: "card" | "drawer"; currency?: string }) {
  const fullFormat = useFormat(currency)
  // Cards are narrow: short labels and compact numbers (PKR 88.7K); the drawer shows full values.
  const format = (column: (typeof COLUMNS)[number], value: number) => {
    if (size === "drawer" || column.kind === "percent" || column.kind === "decimal") return fullFormat(column, value)
    if (!value) return "—"
    const symbol = currency === "PKR" ? "Rs" : currency
    if (column.kind === "money") return `${symbol} ${value >= 1000 ? new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value) : Math.round(value).toLocaleString("en")}`
    return value >= 10000 ? new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value) : Math.round(value).toLocaleString("en")
  }
  const SHORT: Partial<Record<AdsMetricKey, string>> = { spend: "Spent", impressions: "Impr.", linkClicks: "Link clicks", ctr: "CTR", cpc: "CPC", cpm: "CPM", frequency: "Freq." }
  const keys = size === "drawer" ? (showMoney ? [...TILE_KEYS, "cpm", "frequency"] as AdsMetricKey[] : [...CLIENT_TILE_KEYS, "clicks"] as AdsMetricKey[]) : showMoney ? TILE_KEYS : CLIENT_TILE_KEYS
  return <div className={`metric-tiles is-${size}`}>
    {keys.map((key) => {
      const column = COLUMNS.find((item) => item.key === key)!
      const value = Number(numbers[key] || 0)
      // The client's cost-per-lead target applies to lead and conversation campaigns only.
      const targetApplies = numbers.resultType === "Leads" || numbers.resultType === "Messaging conversations"
      const tone = key === "costPerResult" && cplTarget && targetApplies && value ? (value <= cplTarget ? "is-good" : "is-bad") : ""
      const goal = GOAL_LABELS[String(numbers.resultType || "")] || GOAL_LABELS[""]
      const label = key === "results" ? (size === "card" ? goal.short : goal.name) : key === "costPerResult" ? (size === "card" ? goal.costShort : goal.cost) : size === "card" ? SHORT[key] || column.label : column.label
      return <div key={key} title={`${column.label}: ${fullFormat(column, value)}`} className={`metric-tile ${key === "results" ? "is-primary" : ""} ${tone}`}>
        <span>{label}</span>
        <strong>{format(column, value)}</strong>
        {key === "costPerResult" && cplTarget && targetApplies ? <small>Target {format(column, cplTarget)}</small> : null}
      </div>
    })}
  </div>
}

function CampaignDrawer({ campaign, state, onClose, onEdit, range, onRangeChange, live, showMoney }: {
  range: DateRangeValue
  onRangeChange: (next: DateRangeValue) => void
  live?: Metrics & { id?: string }
  showMoney: boolean
  campaign: CrmRecord
  state: CrmState
  onClose: () => void
  onEdit: (record: CrmRecord) => void
}) {
  const clientView = state.user.role === "client"
  const admin = state.user.role === "owner" || state.user.role === "admin"
  const canEdit = canManageCampaigns(state.user.role)
  const [tab, setTab] = useState("Overview")
  const [metric, setMetric] = useState<MetricKey>("results")
  const [week, setWeek] = useState(localDateKey())
  const [snapshotValues, setSnapshotValues] = useState({ impressions: "", clicks: "", results: "", spend: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const current = state.records.find((record) => record.id === campaign.id) || campaign
  const share = current.data.shareBudgetWithClient === true
  const client = state.records.find((record) => record.id === current.client && record.kind === "client")
  const linkedCreatives = state.records.filter((record) => record.kind === "creative" && recordText(record, "campaign") === current.id)
  const tasks = state.records.filter((record) => record.kind === "task" && record.client === current.client)
  const snapshots = snapshotList(current)
  const sharedClientView = clientView && share
  const tabs = clientView ? ["Overview", "Performance", "Linked creatives"] : ["Overview", "Performance", "Ad details", "Linked creatives", "Tasks", "Notes"]
  const impressions = amount(current.data.impressions)
  const clicks = amount(current.data.clicks)
  const results = amount(current.data.results)
  const spend = amount(current.data.spend)
  const budget = amount(current.data.budget)
  const reach = amount(current.data.reach)
  const spendCurrency = String(current.data.spendCurrency || "PKR")
  const resultLabel = String(current.data.resultType || "Results")
  const labelByMetric: Record<MetricKey, string> = { impressions: "Impressions", clicks: "Clicks", results: "Results", spend: "Spend" }
  const chartData = snapshots.map((snapshot) => ({ week: snapshot.week, value: amount(snapshot[metric]) }))
  const selectedMetricConfig = { value: { label: labelByMetric[metric], color: "var(--chart-1)" } } satisfies ChartConfig

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    document.addEventListener("keydown", closeOnEscape)
    return () => document.removeEventListener("keydown", closeOnEscape)
  }, [onClose])

  async function saveSnapshot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError("")
    setNotice("")
    try {
      await crmAction({ action: "saveCampaignSnapshot", id: current.id, version: current.version, week, ...Object.fromEntries(Object.entries(snapshotValues).map(([key, value]) => [key, Number(value)])) })
      await refreshCrm()
      setSnapshotValues({ impressions: "", clicks: "", results: "", spend: "" })
      setNotice("Weekly snapshot saved.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The weekly snapshot could not be saved.")
    } finally {
      setBusy(false)
    }
  }

  async function toggleSharing() {
    setBusy(true)
    setError("")
    setNotice("")
    try {
      await crmAction({ action: "setCampaignSharing", id: current.id, version: current.version, enabled: !share })
      await refreshCrm()
      setNotice(!share ? "Performance and budget details are now shared with the client." : "Internal campaign details are hidden from the client.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The client sharing setting could not be saved.")
    } finally {
      setBusy(false)
    }
  }

  function openCreatives() {
    window.GROWIZ_CLIENT_FILTER = current.client || ""
    window.GROWIZ_NAVIGATE?.("creatives-assets")
    onClose()
  }

  return (
    <div className="drawer-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <aside className="entity-drawer campaign-detail-drawer" role="dialog" aria-modal="true" aria-labelledby="campaign-drawer-title">
        <div className="entity-drawer-header">
          <div><p className="page-eyebrow">CAMPAIGNS / DETAILS</p><h2 id="campaign-drawer-title">{current.name}</h2></div>
          <button className="icon-button" type="button" aria-label="Close campaign details" onClick={onClose}>×</button>
        </div>
        <div className="entity-drawer-status"><span className="campaign-platform-badge">{recordText(current, "platform") || "Platform not set"}</span><StatusBadge status={recordText(current, "status")} /></div>
        <div className="entity-drawer-tabs campaign-drawer-tabs" role="tablist" aria-label="Campaign details">
          {tabs.map((name) => <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>{name}</button>)}
        </div>
        <div className="entity-drawer-content campaign-drawer-content" role="tabpanel">
          {tab === "Overview" ? <>
            {current.data.metaCampaignId ? <section className="campaign-live-section">
              <div className="campaign-live-head"><div><h3>Results</h3><p>{live ? `Live from Meta · ${rangeLabel(range)}` : "Loading from Meta…"}</p></div><DateRangeControl value={range} onChange={onRangeChange} compact /></div>
              <MetricTiles numbers={campaignNumbers(current, live as never)} showMoney={showMoney} cplTarget={clientView ? 0 : Number(client?.data.cplTarget || 0)} size="drawer" />
              <CampaignBreakdown campaign={current} range={range} showMoney={showMoney} />
            </section> : null}
            {clientView && !current.data.metaCampaignId ? <div className="campaign-client-results-grid">
              {reach ? <div><span>People reached</span><strong>{reach.toLocaleString()}</strong></div> : null}<div><span>Impressions</span><strong>{impressions.toLocaleString()}</strong></div><div><span>Link clicks</span><strong>{clicks.toLocaleString()}</strong></div><div><span>{resultLabel}</span><strong>{results.toLocaleString()}</strong></div><div><span>CTR</span><strong>{percent(impressions ? clicks / impressions * 100 : 0)}</strong></div>
            </div> : null}
            {clientView && current.data.metaSyncedAt && !current.data.metaCampaignId ? <p className="meta-client-synced">Live from Meta Ads · {syncedLabel(current.data.metaSyncedAt).replace(/^Synced /, "updated ")}</p> : null}
            {!clientView || sharedClientView ? <dl className="campaign-detail-fields">
              {!clientView ? <div><dt>Client</dt><dd>{client?.name || current.clientName || "—"}</dd></div> : null}
              <div><dt>Platform</dt><dd>{recordText(current, "platform") || "—"}</dd></div>
              {!clientView ? <>
                <div><dt>Responsible person</dt><dd>{current.workerName || current.assignee || "Not assigned"}</dd></div>
                <div><dt>Objective</dt><dd>{recordText(current, "objective") || "—"}</dd></div>
                <div><dt>Dates</dt><dd>{recordText(current, "startDate") || recordText(current, "date") || "—"}{recordText(current, "endDate") ? ` – ${recordText(current, "endDate")}` : ""}</dd></div>
              </> : null}
              {!clientView || sharedClientView ? <>
                <div><dt>Budget</dt><dd>{budget ? `${money(budget)}${recordText(current, "budgetType") ? ` · ${recordText(current, "budgetType")}` : ""}` : "Not set"}</dd></div>
                <div><dt>Spend</dt><dd>{money(spend, spendCurrency)}</dd></div>
                {reach && !clientView ? <div><dt>Reach</dt><dd>{reach.toLocaleString()}</dd></div> : null}
                <div><dt>Cost per {resultLabel === "Results" ? "result" : resultLabel.toLowerCase().replace(/s$/, "")}</dt><dd>{results ? money(spend / results, spendCurrency) : "—"}</dd></div>
              </> : null}
            </dl> : null}
            <CampaignMetaPanel campaign={current} state={state} canEdit={canEdit} />
            {admin ? <div className="campaign-client-sharing-setting"><div><strong>Share campaign details</strong><span>Let this client see budget, spend, and notes.</span></div><button type="button" className={`asset-switch ${share ? "is-on" : ""}`} role="switch" aria-checked={share} aria-label="Share budget and notes with client" disabled={busy} onClick={() => void toggleSharing()}>{share ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}{share ? "Shared" : "Private"}</button></div> : null}
            {clientView && sharedClientView && recordText(current, "notes") ? <section className="campaign-note-card"><h3>Shared campaign notes</h3><p>{recordText(current, "notes")}</p></section> : null}
          </> : null}
          {tab === "Performance" ? <>
            <div className="campaign-performance-heading"><div><h3>Weekly performance</h3><p>Metric snapshots recorded over time.</p></div><label><span className="sr-only">Metric to chart</span><select aria-label="Metric to chart" value={metric} onChange={(event) => setMetric(event.target.value as MetricKey)}>{metricOptions.filter((value) => value !== "spend" || !clientView || share).map((value) => <option key={value} value={value}>{labelByMetric[value]}</option>)}</select></label></div>
            {chartData.length ? <ChartContainer config={selectedMetricConfig} className="campaign-performance-chart"><LineChart data={chartData} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="week" tickLine={false} axisLine={false} tickMargin={8} tickFormatter={(value) => new Date(`${value}T12:00:00`).toLocaleDateString("en", { month: "short", day: "numeric" })} />
              <YAxis tickLine={false} axisLine={false} width={48} />
              <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
              <Line type="monotone" dataKey="value" stroke="var(--color-value)" strokeWidth={2.5} dot={{ fill: "var(--color-value)", r: 3 }} activeDot={{ r: 5 }} />
            </LineChart></ChartContainer> : <EmptyState title="No weekly snapshots yet" description="Record a weekly snapshot to start the performance trend." />}
            {canEdit ? <form className="campaign-snapshot-form" onSubmit={(event) => void saveSnapshot(event)}>
              <div className="campaign-snapshot-form-heading"><div><h3>Add weekly snapshot</h3><p>Saving a snapshot updates the campaign’s current totals.</p></div><CalendarDays aria-hidden="true" /></div>
              <label>Week of<input type="date" required value={week} onChange={(event) => setWeek(event.target.value)} /></label>
              <div className="campaign-snapshot-fields">
                <label>Impressions<input type="number" min="0" step="1" required value={snapshotValues.impressions} onChange={(event) => setSnapshotValues({ ...snapshotValues, impressions: event.target.value })} /></label>
                <label>Clicks<input type="number" min="0" step="1" required value={snapshotValues.clicks} onChange={(event) => setSnapshotValues({ ...snapshotValues, clicks: event.target.value })} /></label>
                <label>Results<input type="number" min="0" step="1" required value={snapshotValues.results} onChange={(event) => setSnapshotValues({ ...snapshotValues, results: event.target.value })} /></label>
                <label>Spend (PKR)<input type="number" min="0" step="0.01" required value={snapshotValues.spend} onChange={(event) => setSnapshotValues({ ...snapshotValues, spend: event.target.value })} /></label>
              </div>
              <button className="button-primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save snapshot"}</button>
            </form> : null}
          </> : null}
          {tab === "Ad details" ? <dl className="campaign-detail-fields campaign-ad-fields">
            {[["Primary ad copy", "adCopy"], ["Headline", "headline"], ["Display URL", "displayUrl"], ["Call to action", "cta"], ["Destination URL", "destinationUrl"], ["UTM URL", "utmUrl"], ["Tracking source", "trackingSource"], ["Target audience", "audience"], ["Bidding", "bidding"]].map(([label, key]) => <div key={key}><dt>{label}</dt><dd>{recordText(current, key) || "—"}</dd></div>)}
          </dl> : null}
          {tab === "Linked creatives" ? linkedCreatives.length ? <div className="campaign-linked-creatives">{linkedCreatives.map((creative) => <article className="campaign-linked-creative" key={creative.id}><div className="campaign-linked-preview"><CampaignCreativePreview record={creative} /></div><div><strong>{creative.name}</strong><span><StatusBadge status={recordText(creative, "status")} /></span><button className="button-secondary" type="button" onClick={openCreatives}>Open in Creatives & Assets <ArrowUpRight aria-hidden="true" /></button></div></article>)}</div> : <EmptyState title="No linked creatives" description="Link a creative to this campaign to see it here." /> : null}
          {tab === "Tasks" ? tasks.length ? <div className="campaign-task-list">{tasks.map((task) => <div key={task.id}><span><strong>{task.name}</strong><small>{recordText(task, "dueDate") || recordText(task, "date") || "No due date"}</small></span><StatusBadge status={recordText(task, "status")} /></div>)}</div> : <EmptyState title="No client tasks" description="Tasks for this campaign’s client will appear here." /> : null}
          {tab === "Notes" ? <p className="drawer-notes">{recordText(current, "notes") || "No internal notes have been added yet."}</p> : null}
          {error ? <p className="inline-error" role="alert">{error}</p> : null}
          {notice ? <p className="campaign-action-notice" role="status">{notice}</p> : null}
        </div>
        {canEdit ? <div className="entity-drawer-footer"><button className="button-secondary" type="button" onClick={() => onEdit(current)} disabled={busy}><Pencil aria-hidden="true" /> Edit campaign fields</button>{admin ? <button className="finance-danger-button" type="button" disabled={busy} onClick={() => void deleteCrmRecord(current).then((deleted) => { if (deleted) onClose() }).catch((cause) => setError(cause instanceof Error ? cause.message : "The campaign could not be deleted."))}>Delete campaign</button> : null}</div> : null}
      </aside>
    </div>
  )
}

export function CampaignsPage({ state, onCreate, onEdit }: CampaignsPageProps) {
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("")
  const [platform, setPlatform] = useState("")
  const [clientId, setClientId] = useState("")
  const [range, setRange] = useState<DateRangeValue>(DEFAULT_RANGE)
  const [view, setView] = useState<"grid" | "list">("grid")
  const [selectedId, setSelectedId] = useState("")
  const clientView = state.user.role === "client"
  // Ads Manager is an internal tool: clients only get the Campaigns view.
  const hasAdsManager = !clientView && adsManagerClients(state).length > 0 && state.meta?.connected !== false
  const [mode, setMode] = useState<"ads" | "crm">(() => hasAdsManager ? "ads" : "crm")
  const canCreate = canManageCampaigns(state.user.role)
  const campaigns = useMemo(() => state.records.filter((record) => record.kind === "campaign"), [state.records])
  const creatives = useMemo(() => state.records.filter((record) => record.kind === "creative"), [state.records])
  const clients = useMemo(() => state.records.filter((record) => record.kind === "client"), [state.records])
  const selectedCampaign = campaigns.find((record) => record.id === selectedId) || null
  const live = useLinkedCampaignMetrics(state, campaigns, range)
  const liveFor = (record: CrmRecord) => record.data.metaCampaignId ? live.byMetaId.get(String(record.data.metaCampaignId)) : undefined
  const numbersFor = (record: CrmRecord) => campaignNumbers(record, liveFor(record))
  const moneyFor = (record: CrmRecord) => clientView ? live.moneyByClient.get(String(record.client)) === true : true
  const { from: rangeFrom, to: rangeTo } = rangeDates(range)
  const visibleCampaigns = useMemo(() => campaigns.filter((record) => {
    const client = clients.find((item) => item.id === record.client)
    const label = `${record.name} ${client?.name || record.clientName || ""} ${recordText(record, "platform")}`.toLowerCase()
    const start = recordText(record, "startDate") || recordText(record, "date")
    const end = recordText(record, "endDate") || start
    // Campaigns linked to Meta always show (with numbers for the range); others must run during the range.
    const dateMatches = Boolean(record.data.metaCampaignId) || ((!rangeFrom || !end || end >= rangeFrom) && (!rangeTo || !start || start <= rangeTo))
    return (!status || recordText(record, "status") === status) && (!platform || recordText(record, "platform") === platform) && (!clientId || record.client === clientId) && dateMatches && label.includes(search.trim().toLowerCase())
  }), [campaigns, clientId, clients, rangeFrom, platform, search, status, rangeTo])
  // Summary follows the filters; results are grouped by each campaign's goal (leads, conversations, …).
  const visibleNumbers = visibleCampaigns.map((record) => ({ record, numbers: numbersFor(record) }))
  const spendTotal = visibleNumbers.reduce((sum, item) => sum + Number(item.numbers.spend || 0), 0)
  const budgetTotal = visibleCampaigns.reduce((sum, record) => sum + amount(record.data.budget), 0)
  const impressionTotal = visibleNumbers.reduce((sum, item) => sum + Number(item.numbers.impressions || 0), 0)
  const clickTotal = visibleNumbers.reduce((sum, item) => sum + Number(item.numbers.linkClicks || 0), 0)
  const activeCount = visibleCampaigns.filter((record) => recordText(record, "status").toLowerCase() === "active").length
  const resultCtr = impressionTotal ? clickTotal / impressionTotal * 100 : 0
  const budgetProgress = budgetTotal ? Math.min(100, spendTotal / budgetTotal * 100) : 0
  const goalTotals = Array.from(visibleNumbers.reduce((map, item) => {
    const type = String(item.numbers.resultType || "")
    if (!type || !Number(item.numbers.results || 0)) return map
    const entry = map.get(type) || { type, results: 0, spend: 0, campaigns: 0 }
    entry.results += Number(item.numbers.results || 0); entry.spend += Number(item.numbers.spend || 0); entry.campaigns += 1
    return map.set(type, entry)
  }, new Map<string, { type: string; results: number; spend: number; campaigns: number }>()).values()).sort((a, b) => b.spend - a.spend).slice(0, 3)

  return (
    <div className="overview-page workflow-page campaigns-page">
      <PageHeader eyebrow="GROWIZ MEDIA / DELIVERY" title="Campaigns" description="Track channel performance, campaign delivery, and creative at a glance." actions={canCreate ? <button className="button-primary" type="button" onClick={() => onCreate("campaign")}><Plus aria-hidden="true" /> Add campaign</button> : undefined} />
      {!clientView && (hasAdsManager || canCreate) ? <div className="campaigns-mode-switch" role="tablist" aria-label="Campaign view">
        <button type="button" role="tab" aria-selected={mode === "ads"} className={mode === "ads" ? "is-active" : ""} onClick={() => setMode("ads")}>Ads Manager <span>Live from Meta</span></button>
        <button type="button" role="tab" aria-selected={mode === "crm"} className={mode === "crm" ? "is-active" : ""} onClick={() => setMode("crm")}>Campaigns <span>Results, budgets & creatives</span></button>
      </div> : null}
      {mode === "ads" && !clientView ? <AdsManager state={state} /> : <>
      <div className="campaign-toolbar">
        <div className="campaign-filter-row">
          <label className="filter-search"><Search aria-hidden="true" /><span className="sr-only">Search campaigns</span><input aria-label="Search campaigns" type="search" placeholder="Search campaigns" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label className="filter-select"><span className="sr-only">Filter by status</span><select aria-label="Filter campaigns by status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{campaignStatuses.map((value) => <option key={value}>{value}</option>)}</select></label>
          <label className="filter-select"><span className="sr-only">Filter by platform</span><select aria-label="Filter campaigns by platform" value={platform} onChange={(event) => setPlatform(event.target.value)}><option value="">All platforms</option>{platforms.map((value) => <option key={value}>{value}</option>)}</select></label>
          {!clientView ? <label className="filter-select"><span className="sr-only">Filter by client</span><select aria-label="Filter campaigns by client" value={clientId} onChange={(event) => setClientId(event.target.value)}><option value="">All clients</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label> : null}
          <DateRangeControl value={range} onChange={setRange} />
          {!clientView ? <MetaSyncStatus sync={state.meta?.sync} /> : null}
          {live.loading ? <span className="campaign-live-status">Updating from Meta…</span> : live.error ? <span className="campaign-live-status is-error" title={live.error}>Meta: {live.error}</span> : null}
        </div>
      </div>
      <div className={`campaign-stat-grid ${clientView ? "campaign-stat-grid-client" : ""}`}>
        {!clientView ? <>
          <StatCard label="Active campaigns" value={activeCount} detail={`${visibleCampaigns.length} campaign${visibleCampaigns.length === 1 ? "" : "s"} in view`} tone="success" />
          <StatCard label="Amount spent" value={<span className="campaign-stat-progress"><strong>{money(spendTotal)}</strong><span className="campaign-progress-track" role="progressbar" aria-label="Budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(budgetProgress)}><span style={{ width: `${budgetProgress}%` }} /></span></span>} detail={budgetTotal ? `${Math.round(budgetProgress)}% of ${money(budgetTotal)} budget` : "Budget not set"} />
        </> : null}
        <StatCard label="Impressions" value={impressionTotal.toLocaleString()} detail={rangeLabel(range)} />
        <StatCard label="Link clicks" value={clickTotal.toLocaleString()} detail={`CTR ${percent(resultCtr)}`} />
        {goalTotals.length ? goalTotals.map((goal) => <StatCard key={goal.type} label={goal.type === "Messaging conversations" ? "Conversations" : goal.type} value={goal.results.toLocaleString()} tone="info" detail={!clientView || visibleNumbers.some((item) => moneyFor(item.record)) ? `${goal.type === "Reach" ? money(goal.spend / goal.results * 1000) + " per 1,000 reached" : money(goal.spend / goal.results) + " per " + (goal.type === "Leads" ? "lead" : goal.type === "Messaging conversations" ? "conversation" : goal.type === "Purchases" ? "purchase" : goal.type === "Link clicks" ? "click" : "result")}` : `${goal.campaigns} campaign${goal.campaigns === 1 ? "" : "s"}`} />) : <StatCard label="Results" value="—" detail="No results in this range" />}
      </div>
      <section className="overview-panel campaign-list-panel">
        <div className="overview-panel-heading"><div><h2>All campaigns</h2><p>Each card shows results for its goal: leads, conversations, purchases, clicks or reach. Campaigns linked to Meta use live numbers for the selected range.</p></div><div className="view-toggle" role="group" aria-label="Campaign card layout"><button type="button" aria-pressed={view === "grid"} onClick={() => setView("grid")}>Grid</button><button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>List</button></div></div>
        {visibleCampaigns.length ? <div className={`campaign-work-grid ${view === "list" ? "is-list" : ""}`}>
          {visibleCampaigns.map((campaign) => <CampaignCard key={campaign.id} numbers={numbersFor(campaign)} showMoney={moneyFor(campaign)} liveLabel={rangeLabel(range)} campaign={campaign} cplTarget={Number(clients.find((client) => client.id === campaign.client)?.data.cplTarget || 0)} clientName={clients.find((client) => client.id === campaign.client)?.name || campaign.clientName || "Client"} creatives={creatives.filter((creative) => creative.client === campaign.client)} clientView={clientView} onOpen={() => setSelectedId(campaign.id)} />)}
        </div> : <EmptyState title="No campaigns match these filters" description={campaigns.length ? "Clear a filter or adjust the search and date range." : "Create a campaign to start tracking delivery and results."} action={canCreate && campaigns.length === 0 ? <button className="button-primary" type="button" onClick={() => onCreate("campaign")}><Plus aria-hidden="true" /> Add campaign</button> : undefined} />}
      </section>
      {selectedCampaign ? <CampaignDrawer campaign={selectedCampaign} state={state} range={range} onRangeChange={setRange} live={liveFor(selectedCampaign)} showMoney={moneyFor(selectedCampaign)} onClose={() => setSelectedId("")} onEdit={(record) => { setSelectedId(""); onEdit(record) }} /> : null}
      </>}
    </div>
  )
}
