"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowDown, ArrowUp, ChevronRight, Columns3, Download, RefreshCw, Search, X } from "lucide-react"
import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from "recharts"
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { crmAction } from "./client-api"
import type { CrmRecord, CrmState } from "./types"
import { canManageCampaigns } from "./roles"

export type Level = "campaign" | "adset" | "ad"
export type Metrics = Partial<Record<MetricKey, number>> & { resultType?: string }
export type ReportRow = Metrics & { id: string; name: string; status: string; objective: string; campaignId: string; adsetId: string; thumbnail?: string; budgetType?: string }
export type Report = {
  account: { id: string; name: string; currency: string; timezone: string }
  client: { id: string; name: string }
  rows: ReportRow[]
  totals: Metrics
  daily: Array<Metrics & { date: string }>
  showMoney: boolean
  cplTarget?: number
  fetchedAt: number
  cached?: boolean
}

export type MetricKey = "budget" | "results" | "costPerResult" | "spend" | "impressions" | "reach" | "frequency" | "cpm" | "linkClicks" | "cpc" | "ctr" | "clicks" | "ctrAll" | "leads" | "costPerLead" | "messages" | "costPerMessage" | "purchases" | "costPerPurchase" | "landingPageViews" | "videoViews" | "postEngagement"
export type Column = { key: MetricKey; label: string; kind: "money" | "number" | "percent" | "decimal"; money?: boolean; hint?: string }

export const COLUMNS: Column[] = [
  { key: "budget", label: "Budget", kind: "money", money: true },
  { key: "results", label: "Results", kind: "number", hint: "Leads, then messaging conversations, then purchases" },
  { key: "costPerResult", label: "Cost per result", kind: "money", money: true },
  { key: "spend", label: "Amount spent", kind: "money", money: true },
  { key: "impressions", label: "Impressions", kind: "number" },
  { key: "reach", label: "Reach", kind: "number" },
  { key: "frequency", label: "Frequency", kind: "decimal" },
  { key: "cpm", label: "CPM", kind: "money", money: true, hint: "Cost per 1,000 impressions" },
  { key: "linkClicks", label: "Link clicks", kind: "number" },
  { key: "cpc", label: "CPC (link)", kind: "money", money: true, hint: "Cost per link click" },
  { key: "ctr", label: "CTR (link)", kind: "percent", hint: "Link clicks ÷ impressions" },
  { key: "clicks", label: "Clicks (all)", kind: "number" },
  { key: "ctrAll", label: "CTR (all)", kind: "percent" },
  { key: "leads", label: "Leads", kind: "number" },
  { key: "costPerLead", label: "Cost per lead", kind: "money", money: true },
  { key: "messages", label: "Messaging conversations", kind: "number" },
  { key: "costPerMessage", label: "Cost per conversation", kind: "money", money: true },
  { key: "purchases", label: "Purchases", kind: "number" },
  { key: "costPerPurchase", label: "Cost per purchase", kind: "money", money: true },
  { key: "landingPageViews", label: "Landing page views", kind: "number" },
  { key: "videoViews", label: "3-sec video plays", kind: "number" },
  { key: "postEngagement", label: "Post engagement", kind: "number" },
]

const PRESETS: Record<string, { label: string; columns: MetricKey[] }> = {
  performance: { label: "Performance", columns: ["budget", "results", "costPerResult", "spend", "impressions", "reach", "frequency", "linkClicks", "ctr", "cpc", "cpm"] },
  leads: { label: "Leads", columns: ["spend", "leads", "costPerLead", "impressions", "reach", "linkClicks", "ctr", "cpc", "cpm"] },
  messaging: { label: "Messaging", columns: ["spend", "messages", "costPerMessage", "impressions", "reach", "linkClicks", "ctr", "cpc"] },
  clicks: { label: "Clicks & traffic", columns: ["spend", "impressions", "linkClicks", "ctr", "cpc", "clicks", "ctrAll", "landingPageViews", "cpm"] },
  engagement: { label: "Engagement", columns: ["spend", "impressions", "reach", "frequency", "postEngagement", "videoViews", "cpm"] },
  sales: { label: "Sales", columns: ["spend", "purchases", "costPerPurchase", "linkClicks", "ctr", "cpc", "landingPageViews"] },
}

export const DATE_OPTIONS = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last_7d", label: "Last 7 days" },
  { value: "last_14d", label: "Last 14 days" },
  { value: "last_30d", label: "Last 30 days" },
  { value: "last_90d", label: "Last 90 days" },
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "maximum", label: "Maximum" },
  { value: "custom", label: "Custom range…" },
]

const LEVEL_LABEL: Record<Level, string> = { campaign: "Campaigns", adset: "Ad sets", ad: "Ads" }
const STORAGE_KEY = "growiz-ads-manager"

function readPrefs(): { columns?: string; custom?: MetricKey[]; preset?: string } {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") } catch { return {} }
}
function writePrefs(value: Record<string, unknown>) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...readPrefs(), ...value })) } catch { /* private mode */ }
}

export const isoDay = (offset = 0) => { const day = new Date(); day.setDate(day.getDate() + offset); return day.toLocaleDateString("en-CA") }

export function statusInfo(status: string) {
  const value = status.toUpperCase()
  if (value === "ACTIVE") return { label: "Active", tone: "is-active" }
  if (value.includes("PAUSED")) return { label: value === "PAUSED" ? "Off" : value === "CAMPAIGN_PAUSED" ? "Campaign off" : "Ad set off", tone: "is-off" }
  if (value === "ARCHIVED") return { label: "Archived", tone: "is-off" }
  if (value === "DELETED") return { label: "Deleted", tone: "is-off" }
  if (value.includes("REVIEW") || value === "IN_PROCESS" || value === "PREAPPROVED") return { label: "In review", tone: "is-review" }
  if (value === "DISAPPROVED" || value === "WITH_ISSUES" || value.includes("BILLING")) return { label: value === "DISAPPROVED" ? "Rejected" : value.includes("BILLING") ? "Billing issue" : "Has issues", tone: "is-error" }
  return { label: value ? value.toLowerCase().replace(/_/g, " ") : "—", tone: "is-off" }
}

export function useFormat(currency: string) {
  return useCallback((column: Column, value: number | undefined) => {
    const n = Number(value || 0)
    if (column.kind === "money") {
      if (!n) return "—"
      return `${currency} ${n.toLocaleString("en", { maximumFractionDigits: n < 100 ? 2 : 0, minimumFractionDigits: n < 100 ? 2 : 0 })}`
    }
    if (column.kind === "percent") return n ? `${n.toFixed(2)}%` : "—"
    if (column.kind === "decimal") return n ? n.toFixed(2) : "—"
    return n ? Math.round(n).toLocaleString("en") : "—"
  }, [currency])
}

export function adsManagerClients(state: CrmState): CrmRecord[] {
  return state.records.filter((record) => record.kind === "client" && record.data.metaAdAccountId).sort((a, b) => a.name.localeCompare(b.name))
}

export function AdsManager({ state }: { state: CrmState }) {
  const isClient = state.user.role === "client"
  const clients = useMemo(() => adsManagerClients(state), [state])
  const [clientId, setClientId] = useState(() => (isClient ? state.user.client : clients[0]?.id) || "")
  const [datePreset, setDatePreset] = useState("last_30d")
  const [since, setSince] = useState(isoDay(-6))
  const [until, setUntil] = useState(isoDay(0))
  const [level, setLevel] = useState<Level>("campaign")
  const [campaignIds, setCampaignIds] = useState<string[]>([])
  const [adsetIds, setAdsetIds] = useState<string[]>([])
  const [columnPreset, setColumnPreset] = useState(() => readPrefs().columns || "performance")
  const [customColumns, setCustomColumns] = useState<MetricKey[]>(() => readPrefs().custom || PRESETS.performance.columns)
  const [showColumnPicker, setShowColumnPicker] = useState(false)
  const [sort, setSort] = useState<{ key: MetricKey | "name"; dir: "asc" | "desc" }>({ key: "spend", dir: "desc" })
  const [query, setQuery] = useState("")
  const [onlyDelivering, setOnlyDelivering] = useState(false)
  const [report, setReport] = useState<Report | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [refreshKey, setRefreshKey] = useState(0)
  const requestId = useRef(0)
  // New numbers after every auto-sync.
  const syncStamp = Number(state.meta?.sync?.lastRunAt || 0)

  useEffect(() => { if (!clientId && clients[0]) setClientId(clients[0].id) }, [clientId, clients])

  const params = useMemo(() => ({
    action: "metaReport", client: clientId, level,
    ...(datePreset === "custom" ? { since, until } : { preset: datePreset }),
    campaignIds: level !== "campaign" ? campaignIds : [],
    adsetIds: level === "ad" ? adsetIds : [],
  }), [adsetIds, campaignIds, clientId, datePreset, level, since, until])

  useEffect(() => {
    if (!clientId) return
    if (datePreset === "custom" && (!since || !until || since > until)) return
    const id = ++requestId.current
    setLoading(true); setError("")
    crmAction<Report & { ok?: boolean }>(params).then((result) => { if (id === requestId.current) setReport(result) })
      .catch((cause) => { if (id === requestId.current) setError(cause instanceof Error ? cause.message : "Meta results could not be loaded.") })
      .finally(() => { if (id === requestId.current) setLoading(false) })
  }, [params, clientId, datePreset, since, until, refreshKey, syncStamp])

  const currency = report?.account.currency || "PKR"
  const format = useFormat(currency)
  const showMoney = report ? report.showMoney : !isClient
  const activeColumns = useMemo(() => {
    const keys = columnPreset === "custom" ? customColumns : PRESETS[columnPreset]?.columns || PRESETS.performance.columns
    return keys.map((key) => COLUMNS.find((column) => column.key === key)).filter((column): column is Column => Boolean(column) && (showMoney || !column!.money))
  }, [columnPreset, customColumns, showMoney])

  const rows = useMemo(() => {
    const list = (report?.rows || []).filter((row) => (!onlyDelivering || Number(row.impressions || 0) > 0) && row.name.toLowerCase().includes(query.trim().toLowerCase()))
    const dir = sort.dir === "asc" ? 1 : -1
    return [...list].sort((a, b) => sort.key === "name" ? a.name.localeCompare(b.name) * dir : (Number(a[sort.key] || 0) - Number(b[sort.key] || 0)) * dir || a.name.localeCompare(b.name))
  }, [onlyDelivering, query, report, sort])

  const selection = level === "campaign" ? campaignIds : level === "adset" ? adsetIds : []
  const setSelection = level === "campaign" ? setCampaignIds : setAdsetIds
  const toggle = (id: string) => setSelection((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  const allSelected = rows.length > 0 && rows.every((row) => selection.includes(row.id))

  function changeClient(next: string) {
    setClientId(next); setCampaignIds([]); setAdsetIds([]); setLevel("campaign"); setReport(null)
  }
  function drill(row: ReportRow) {
    if (level === "campaign") { setCampaignIds([row.id]); setAdsetIds([]); setLevel("adset") }
    else if (level === "adset") { setAdsetIds([row.id]); setLevel("ad") }
  }
  function changeLevel(next: Level) {
    if (next === "campaign") setAdsetIds([])
    setLevel(next)
  }
  function sortBy(key: MetricKey | "name") {
    setSort((current) => current.key === key ? { key, dir: current.dir === "asc" ? "desc" : "asc" } : { key, dir: key === "name" ? "asc" : "desc" })
  }
  function exportCsv() {
    if (!report) return
    const header = ["Name", "Delivery", ...activeColumns.map((column) => column.label)]
    const line = (values: Array<string | number>) => values.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")
    const body = rows.map((row) => line([row.name, statusInfo(row.status).label, ...activeColumns.map((column) => Number(row[column.key] || 0))]))
    const totals = line([`Total (${rows.length})`, "", ...activeColumns.map((column) => column.key === "budget" ? "" : Number(report.totals[column.key] || 0))])
    const blob = new Blob([[line(header), ...body, totals].join("\n")], { type: "text/csv;charset=utf-8" })
    const link = document.createElement("a")
    link.href = URL.createObjectURL(blob)
    link.download = `${report.client.name} ${LEVEL_LABEL[level]} ${datePreset === "custom" ? `${since} to ${until}` : DATE_OPTIONS.find((item) => item.value === datePreset)?.label}.csv`.replace(/[^\w .-]/g, "")
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }

  if (!clients.length) {
    return <section className="ads-manager-empty">
      <h3>Connect a client’s Meta ad account</h3>
      <p>{isClient ? "Your Meta ad account isn’t linked yet. Growiz Media will connect it for you." : canManageCampaigns(state.user.role) && state.meta?.connected === false ? "Meta isn’t connected yet. Add META_ACCESS_TOKEN in Vercel → Settings → Environment Variables." : "Open Clients → choose a client → Profile → Meta Ads, pick their ad account and save. Their campaigns appear here with live results."}</p>
    </section>
  }

  const totals = report?.totals || {}
  const target = Number(report?.cplTarget || 0)
  const cards: Array<{ key: MetricKey; label: string; column: Column; tone?: string }> = [
    { key: "spend", label: "Amount spent", column: COLUMNS[3] },
    { key: "results", label: "Results", column: COLUMNS[1] },
    { key: "costPerResult", label: "Cost per result", column: COLUMNS[2], tone: target && totals.costPerResult ? (Number(totals.costPerResult) <= target ? "is-good" : "is-bad") : "" },
    { key: "impressions", label: "Impressions", column: COLUMNS[4] },
    { key: "reach", label: "Reach", column: COLUMNS[5] },
    { key: "linkClicks", label: "Link clicks", column: COLUMNS[8] },
    { key: "ctr", label: "CTR (link)", column: COLUMNS[10] },
    { key: "cpc", label: "CPC (link)", column: COLUMNS[9] },
  ]
  const visibleCards = cards.filter((card) => showMoney || !card.column.money)
  const chartConfig = { spend: { label: `Spend (${currency})`, color: "var(--primary)" }, results: { label: "Results", color: "#16a34a" } } satisfies ChartConfig
  const chartData = (report?.daily || []).map((day) => ({ date: day.date.slice(5), spend: Number(day.spend || 0), results: Number(day.results || 0) }))

  return <section className="ads-manager" aria-busy={loading}>
    <div className="ads-manager-toolbar">
      {!isClient ? <label className="ads-manager-account"><span>Ad account</span><select value={clientId} onChange={(event) => changeClient(event.target.value)}>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label> : null}
      <label className="ads-manager-date"><span>Date range</span><select value={datePreset} onChange={(event) => setDatePreset(event.target.value)}>{DATE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      {datePreset === "custom" ? <div className="ads-manager-custom-dates"><label><span>From</span><input type="date" value={since} max={until || undefined} onChange={(event) => setSince(event.target.value)} /></label><label><span>To</span><input type="date" value={until} min={since || undefined} max={isoDay(0)} onChange={(event) => setUntil(event.target.value)} /></label></div> : null}
      <div className="ads-manager-toolbar-end">
        {report ? <span className="ads-manager-meta">{report.account.name} · {report.account.currency}{report.account.timezone ? ` · ${report.account.timezone}` : ""}</span> : null}
        <button className="button-secondary ads-manager-icon-button" type="button" disabled={loading} onClick={() => setRefreshKey((value) => value + 1)} aria-label="Refresh results" title="Refresh"><RefreshCw className={loading ? "is-spinning" : ""} aria-hidden="true" /></button>
      </div>
    </div>

    {error ? <p className="ads-manager-error" role="alert">{error}</p> : null}

    <div className="ads-manager-kpis">
      {visibleCards.map((card) => <div key={card.key} className={`ads-manager-kpi ${card.tone || ""}`}>
        <span>{card.label}</span>
        <strong>{report ? format(card.column, Number(totals[card.key] || 0)) : <span className="ads-manager-skeleton" />}</strong>
        {card.key === "costPerResult" && target && showMoney ? <small>Target {format(COLUMNS[2], target)}</small> : card.key === "results" && report ? <small>{[totals.leads ? `${Number(totals.leads).toLocaleString()} leads` : "", totals.messages ? `${Number(totals.messages).toLocaleString()} conversations` : "", totals.purchases ? `${Number(totals.purchases).toLocaleString()} purchases` : ""].filter(Boolean).join(" · ") || "No results yet"}</small> : null}
      </div>)}
    </div>

    {chartData.length > 1 ? <div className="ads-manager-chart">
      <div className="ads-manager-chart-head"><h3>Daily trend</h3><span>{showMoney ? "Spend and results per day" : "Results per day"}</span></div>
      <ChartContainer config={chartConfig} className="ads-manager-chart-canvas">
        <ComposedChart data={chartData} margin={{ left: 4, right: 4, top: 8, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={18} />
          {showMoney ? <YAxis yAxisId="spend" tickLine={false} axisLine={false} width={56} tickFormatter={(value) => Number(value) >= 1000 ? `${Math.round(Number(value) / 1000)}k` : String(value)} /> : null}
          <YAxis yAxisId="results" orientation={showMoney ? "right" : "left"} tickLine={false} axisLine={false} width={36} allowDecimals={false} />
          <ChartTooltip content={<ChartTooltipContent />} />
          {showMoney ? <Bar yAxisId="spend" dataKey="spend" fill="var(--color-spend)" fillOpacity={0.22} radius={[4, 4, 0, 0]} /> : null}
          <Line yAxisId="results" dataKey="results" stroke="var(--color-results)" strokeWidth={2} dot={false} type="monotone" />
        </ComposedChart>
      </ChartContainer>
    </div> : null}

    <div className="ads-manager-table-card">
      <div className="ads-manager-levels" role="tablist" aria-label="Level">
        {(["campaign", "adset", "ad"] as Level[]).map((item) => {
          const count = item === "adset" && campaignIds.length ? `for ${campaignIds.length} campaign${campaignIds.length > 1 ? "s" : ""}` : item === "ad" && adsetIds.length ? `for ${adsetIds.length} ad set${adsetIds.length > 1 ? "s" : ""}` : item === "ad" && campaignIds.length ? `for ${campaignIds.length} campaign${campaignIds.length > 1 ? "s" : ""}` : ""
          return <button key={item} type="button" role="tab" aria-selected={level === item} className={level === item ? "is-active" : ""} onClick={() => changeLevel(item)}>
            {LEVEL_LABEL[item]}{count ? <span className="ads-manager-level-filter">{count}<span role="button" tabIndex={0} aria-label="Clear selection" onClick={(event) => { event.stopPropagation(); if (item === "ad" && adsetIds.length) setAdsetIds([]); else { setCampaignIds([]); setAdsetIds([]) } }} onKeyDown={(event) => { if (event.key === "Enter") { event.stopPropagation(); setCampaignIds([]); setAdsetIds([]) } }}><X aria-hidden="true" /></span></span> : null}
          </button>
        })}
      </div>

      <div className="ads-manager-table-tools">
        <label className="ads-manager-search"><Search aria-hidden="true" /><input type="search" value={query} placeholder={`Search ${LEVEL_LABEL[level].toLowerCase()}`} onChange={(event) => setQuery(event.target.value)} aria-label={`Search ${LEVEL_LABEL[level]}`} /></label>
        <label className="ads-manager-toggle"><input type="checkbox" checked={onlyDelivering} onChange={(event) => setOnlyDelivering(event.target.checked)} /> Had delivery</label>
        <div className="ads-manager-tools-end">
          <label className="ads-manager-columns"><Columns3 aria-hidden="true" /><span className="sr-only">Columns</span><select value={columnPreset} onChange={(event) => { setColumnPreset(event.target.value); writePrefs({ columns: event.target.value }); if (event.target.value === "custom") setShowColumnPicker(true) }}>{Object.entries(PRESETS).map(([key, preset]) => <option key={key} value={key}>Columns: {preset.label}</option>)}<option value="custom">Columns: Custom…</option></select></label>
          {columnPreset === "custom" ? <button className="button-secondary" type="button" onClick={() => setShowColumnPicker((value) => !value)}>Edit columns</button> : null}
          <button className="button-secondary" type="button" disabled={!report || !rows.length} onClick={exportCsv}><Download aria-hidden="true" /> Export</button>
        </div>
      </div>

      {showColumnPicker && columnPreset === "custom" ? <div className="ads-manager-column-picker">
        {COLUMNS.filter((column) => showMoney || !column.money).map((column) => <label key={column.key}><input type="checkbox" checked={customColumns.includes(column.key)} onChange={(event) => { const next = event.target.checked ? COLUMNS.map((item) => item.key).filter((key) => key === column.key || customColumns.includes(key)) : customColumns.filter((key) => key !== column.key); setCustomColumns(next); writePrefs({ custom: next }) }} />{column.label}</label>)}
        <button className="button-primary" type="button" onClick={() => setShowColumnPicker(false)}>Done</button>
      </div> : null}

      <div className="ads-manager-table-wrap">
        <table className="ads-manager-table">
          <thead><tr>
            <th className="ads-col-check">{level !== "ad" ? <input type="checkbox" aria-label="Select all" checked={allSelected} onChange={() => setSelection(allSelected ? [] : rows.map((row) => row.id))} /> : null}</th>
            <th className="ads-col-name"><button type="button" onClick={() => sortBy("name")}>{level === "campaign" ? "Campaign" : level === "adset" ? "Ad set" : "Ad"}{sort.key === "name" ? sort.dir === "asc" ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" /> : null}</button></th>
            <th className="ads-col-status">Delivery</th>
            {activeColumns.map((column) => <th key={column.key} className="ads-col-num" title={column.hint}><button type="button" onClick={() => sortBy(column.key)}>{column.label}{sort.key === column.key ? sort.dir === "asc" ? <ArrowUp aria-hidden="true" /> : <ArrowDown aria-hidden="true" /> : null}</button></th>)}
          </tr></thead>
          <tbody>
            {loading && !report ? Array.from({ length: 4 }).map((_, index) => <tr key={index} className="ads-row-loading"><td /><td colSpan={2 + activeColumns.length}><span className="ads-manager-skeleton" /></td></tr>) : null}
            {report && !rows.length ? <tr><td colSpan={3 + activeColumns.length}><p className="ads-manager-no-rows">{query || onlyDelivering ? "Nothing matches these filters." : `No ${LEVEL_LABEL[level].toLowerCase()} in this account${level !== "campaign" && campaignIds.length ? " for the selected campaigns" : ""}.`}</p></td></tr> : null}
            {rows.map((row) => {
              const status = statusInfo(row.status)
              const selected = selection.includes(row.id)
              return <tr key={row.id} className={selected ? "is-selected" : ""}>
                <td className="ads-col-check">{level !== "ad" ? <input type="checkbox" aria-label={`Select ${row.name}`} checked={selected} onChange={() => toggle(row.id)} /> : null}</td>
                <td className="ads-col-name">
                  <div className="ads-name-cell">
                    {level === "ad" && row.thumbnail ? <img src={row.thumbnail} alt="" loading="lazy" /> : null}
                    <div>
                      {level !== "ad" ? <button type="button" className="ads-name-link" onClick={() => drill(row)} title={`Show ${level === "campaign" ? "ad sets" : "ads"}`}>{row.name}<ChevronRight aria-hidden="true" /></button> : <span className="ads-name-text">{row.name}</span>}
                      {row.objective ? <small>{row.objective.replace(/^OUTCOME_/, "").replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</small> : null}
                    </div>
                  </div>
                </td>
                <td className="ads-col-status"><span className={`ads-status ${status.tone}`}>{status.label}</span></td>
                {activeColumns.map((column) => <td key={column.key} className={`ads-col-num ${column.key === "costPerResult" && target && row.costPerResult ? (Number(row.costPerResult) <= target ? "is-good" : "is-bad") : ""}`}>
                  {column.key === "budget" ? row.budget ? <>{format(column, row.budget)}<small>{row.budgetType}</small></> : <span className="ads-muted">{level === "ad" ? "—" : "Using ad set budget"}</span> : column.key === "results" && row.results ? <>{format(column, row.results)}<small>{row.resultType}</small></> : format(column, row[column.key])}
                </td>)}
              </tr>
            })}
          </tbody>
          {report && rows.length ? <tfoot><tr>
            <td />
            <td className="ads-col-name"><strong>Results from {rows.length} {rows.length === 1 ? LEVEL_LABEL[level].toLowerCase().replace(/s$/, "") : LEVEL_LABEL[level].toLowerCase()}</strong><small>{query || onlyDelivering ? "Total for the account view, before search" : "Total"}</small></td>
            <td />
            {activeColumns.map((column) => <td key={column.key} className="ads-col-num">{column.key === "budget" ? "" : column.key === "results" && totals.results ? <>{format(column, totals.results)}<small>{totals.resultType === "Mixed" ? "Multiple types" : totals.resultType}</small></> : format(column, totals[column.key])}</td>)}
          </tr></tfoot> : null}
        </table>
      </div>
      {report ? <p className="ads-manager-foot">Live from Meta Ads Manager{!showMoney ? " · Spend is hidden for this account" : ""}</p> : null}
    </div>
  </section>
}


// ---------------------------------------------------------------------------
// Shared date range for the CRM campaigns view and the campaign drawer.
// ---------------------------------------------------------------------------
export type DateRangeValue = { preset: string; since: string; until: string }
export const DEFAULT_RANGE: DateRangeValue = { preset: "maximum", since: isoDay(-29), until: isoDay(0) }

export function rangeParams(range: DateRangeValue) {
  return range.preset === "custom" ? { since: range.since, until: range.until } : { preset: range.preset }
}

export function rangeLabel(range: DateRangeValue) {
  if (range.preset === "custom") return `${range.since} → ${range.until}`
  if (range.preset === "maximum") return "All time"
  return DATE_OPTIONS.find((option) => option.value === range.preset)?.label || "Last 30 days"
}

/** Calendar dates covered by a range, for filtering campaigns that are not linked to Meta. Empty = no limit. */
export function rangeDates(range: DateRangeValue): { from: string; to: string } {
  const day = (offset: number) => isoDay(offset)
  const today = new Date()
  const first = (y: number, m: number) => new Date(y, m, 1).toLocaleDateString("en-CA")
  const last = (y: number, m: number) => new Date(y, m + 1, 0).toLocaleDateString("en-CA")
  switch (range.preset) {
    case "custom": return { from: range.since, to: range.until }
    case "today": return { from: day(0), to: day(0) }
    case "yesterday": return { from: day(-1), to: day(-1) }
    case "last_7d": return { from: day(-7), to: day(-1) }
    case "last_14d": return { from: day(-14), to: day(-1) }
    case "last_30d": return { from: day(-30), to: day(-1) }
    case "last_90d": return { from: day(-90), to: day(-1) }
    case "this_month": return { from: first(today.getFullYear(), today.getMonth()), to: day(0) }
    case "last_month": return { from: first(today.getFullYear(), today.getMonth() - 1), to: last(today.getFullYear(), today.getMonth() - 1) }
    default: return { from: "", to: "" }
  }
}

export function DateRangeControl({ value, onChange, compact = false }: { value: DateRangeValue; onChange: (next: DateRangeValue) => void; compact?: boolean }) {
  return <div className={`date-range-control ${compact ? "is-compact" : ""}`}>
    <label><span className={compact ? "sr-only" : ""}>Date range</span><select aria-label="Date range" value={value.preset} onChange={(event) => onChange({ ...value, preset: event.target.value })}>{DATE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
    {value.preset === "custom" ? <>
      <label><span className={compact ? "sr-only" : ""}>From</span><input type="date" aria-label="From date" value={value.since} max={value.until || undefined} onChange={(event) => onChange({ ...value, since: event.target.value })} /></label>
      <label><span className={compact ? "sr-only" : ""}>To</span><input type="date" aria-label="To date" value={value.until} min={value.since || undefined} max={isoDay(0)} onChange={(event) => onChange({ ...value, until: event.target.value })} /></label>
    </> : null}
  </div>
}

/**
 * Live Meta numbers for CRM campaigns that are linked to a Meta campaign, for the chosen range.
 * One request per client ad account (cached on the server for 5 minutes).
 */
export function useLinkedCampaignMetrics(state: CrmState, campaigns: CrmRecord[], range: DateRangeValue) {
  const [byMetaId, setByMetaId] = useState<Map<string, ReportRow>>(new Map())
  const [moneyByClient, setMoneyByClient] = useState<Map<string, boolean>>(new Map())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const clientIds = useMemo(() => {
    const linkedClients = new Set(state.records.filter((record) => record.kind === "client" && record.data.metaAdAccountId).map((record) => record.id))
    return [...new Set(campaigns.filter((campaign) => campaign.data.metaCampaignId && campaign.client && linkedClients.has(campaign.client)).map((campaign) => String(campaign.client)))].sort()
  }, [campaigns, state.records])
  const key = JSON.stringify([clientIds, rangeParams(range), Number(state.meta?.sync?.lastRunAt || 0)])
  useEffect(() => {
    if (!clientIds.length) { setByMetaId(new Map()); return }
    if (range.preset === "custom" && (!range.since || !range.until || range.since > range.until)) return
    let live = true
    setLoading(true); setError("")
    Promise.allSettled(clientIds.map((client) => crmAction<Report & { ok?: boolean }>({ action: "metaReport", client, level: "campaign", ...rangeParams(range) }).then((report) => ({ client, report }))))
      .then((results) => {
        if (!live) return
        const rows = new Map<string, ReportRow>(), money = new Map<string, boolean>()
        const failures: string[] = []
        for (const result of results) {
          if (result.status === "fulfilled") { money.set(result.value.client, result.value.report.showMoney); for (const row of result.value.report.rows) rows.set(row.id, row) }
          else failures.push(result.reason instanceof Error ? result.reason.message : "Meta results could not be loaded.")
        }
        setByMetaId(rows); setMoneyByClient(money)
        if (failures.length) setError(failures[0])
      })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return { byMetaId, moneyByClient, loading, error, linkedClientCount: clientIds.length }
}

/** Effective numbers for a CRM campaign: live Meta row for the range when linked, otherwise the saved totals. */
export function campaignNumbers(campaign: CrmRecord, live: ReportRow | undefined): Metrics & { source: "meta" | "saved" } {
  if (live) return { ...live, source: "meta" }
  const n = (key: string) => Number(campaign.data[key] || 0) || 0
  const spend = n("spend"), impressions = n("impressions"), clicks = n("clicks"), results = n("results"), reach = n("reach")
  return {
    source: "saved", spend, impressions, reach, linkClicks: clicks, results, resultType: String(campaign.data.resultType || ""),
    ctr: impressions ? Math.round(clicks / impressions * 10000) / 100 : 0,
    cpc: clicks ? Math.round(spend / clicks * 100) / 100 : 0,
    cpm: impressions ? Math.round(spend / impressions * 100000) / 100 : 0,
    frequency: reach ? Math.round(impressions / reach * 100) / 100 : 0,
    costPerResult: results ? Math.round((String(campaign.data.resultType) === "Reach" ? spend / results * 1000 : spend / results) * 100) / 100 : 0,
    leads: n("leads"), messages: n("messages"), purchases: n("purchases"),
  }
}

const SHORT_RESULT: Record<string, [string, string]> = {
  Leads: ["Leads", "Cost/lead"], "Messaging conversations": ["Messages", "Cost/msg"], Purchases: ["Purchases", "Cost/sale"],
  "Link clicks": ["Clicks", "Cost/click"], "Landing page views": ["Page views", "Cost/view"], Reach: ["Reached", "Per 1K reach"],
  "Video plays": ["Plays", "Cost/play"], "Post engagement": ["Engagement", "Cost/eng."],
}
function breakdownLabel(key: MetricKey, resultType: string, fallback: string) {
  const short = SHORT_RESULT[resultType] || ["Results", "Cost/result"]
  if (key === "results") return short[0]
  if (key === "costPerResult") return short[1]
  if (key === "spend") return "Spent"
  if (key === "ctr") return "CTR"
  if (key === "cpc") return "CPC"
  return fallback
}

/** Ad set / ad breakdown inside an opened CRM campaign that is linked to Meta. */
export function CampaignBreakdown({ campaign, range, showMoney, syncStamp = 0 }: { campaign: CrmRecord; range: DateRangeValue; showMoney: boolean; syncStamp?: number }) {
  const metaId = String(campaign.data.metaCampaignId || "")
  const [level, setLevel] = useState<"adset" | "ad">("adset")
  const [report, setReport] = useState<Report | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const format = useFormat(report?.account.currency || "PKR")
  useEffect(() => {
    if (!metaId || !campaign.client) return
    if (range.preset === "custom" && (!range.since || !range.until || range.since > range.until)) return
    let live = true
    setLoading(true); setError("")
    crmAction<Report & { ok?: boolean }>({ action: "metaReport", client: campaign.client, level, campaignIds: [metaId], ...rangeParams(range) })
      .then((result) => { if (live) setReport(result) })
      .catch((cause) => { if (live) setError(cause instanceof Error ? cause.message : "Meta results could not be loaded.") })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [campaign.client, level, metaId, range, syncStamp])
  const money = report ? report.showMoney : showMoney
  const cols = (["results", "costPerResult", "spend", "impressions", "reach", "ctr", "cpc"] as MetricKey[]).map((key) => COLUMNS.find((column) => column.key === key)!).filter((column) => money || !column.money)
  const rows = [...(report?.rows || [])].sort((a, b) => Number(b.spend || b.impressions || 0) - Number(a.spend || a.impressions || 0))
  const chartConfig = { spend: { label: "Spend", color: "var(--primary)" }, results: { label: "Results", color: "#16a34a" } } satisfies ChartConfig
  const chartData = (report?.daily || []).map((day) => ({ date: day.date.slice(5), spend: Number(day.spend || 0), results: Number(day.results || 0) }))

  return <section className="campaign-breakdown">
    {chartData.length > 1 ? <div className="campaign-breakdown-chart">
      <div className="campaign-breakdown-head"><h3>Daily results</h3><span>{rangeLabel(range)}</span></div>
      <ChartContainer config={chartConfig} className="campaign-breakdown-canvas">
        <ComposedChart data={chartData} margin={{ left: 0, right: 0, top: 6, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={16} />
          {money ? <YAxis yAxisId="spend" hide /> : null}
          <YAxis yAxisId="results" orientation="right" tickLine={false} axisLine={false} width={28} allowDecimals={false} />
          <ChartTooltip content={<ChartTooltipContent />} />
          {money ? <Bar yAxisId="spend" dataKey="spend" fill="var(--color-spend)" fillOpacity={0.2} radius={[3, 3, 0, 0]} /> : null}
          <Line yAxisId="results" dataKey="results" stroke="var(--color-results)" strokeWidth={2} dot={false} type="monotone" />
        </ComposedChart>
      </ChartContainer>
    </div> : null}
    <div className="campaign-breakdown-head">
      <div className="campaign-breakdown-tabs" role="tablist" aria-label="Breakdown level">
        <button type="button" role="tab" aria-selected={level === "adset"} className={level === "adset" ? "is-active" : ""} onClick={() => setLevel("adset")}>Ad sets</button>
        <button type="button" role="tab" aria-selected={level === "ad"} className={level === "ad" ? "is-active" : ""} onClick={() => setLevel("ad")}>Ads</button>
      </div>
      <span>{loading ? "Loading from Meta…" : report ? `${rows.length} ${level === "adset" ? "ad set" : "ad"}${rows.length === 1 ? "" : "s"} · ${rangeLabel(range)}` : ""}</span>
    </div>
    {error ? <p className="ads-manager-error" role="alert">{error}</p> : null}
    <div className="campaign-breakdown-list">
      {loading && !report ? <div className="campaign-breakdown-item"><span className="ads-manager-skeleton" /></div> : null}
      {report && !rows.length ? <p className="ads-manager-no-rows">No {level === "adset" ? "ad sets" : "ads"} for this campaign.</p> : null}
      {rows.map((row) => {
        const status = statusInfo(row.status)
        return <article key={row.id} className="campaign-breakdown-item">
          <div className="campaign-breakdown-name">
            {level === "ad" ? row.thumbnail ? <img src={row.thumbnail} alt="" loading="lazy" /> : <span className="campaign-breakdown-thumb" aria-hidden="true" /> : null}
            <div><strong>{row.name}</strong><span className={`ads-status ${status.tone}`}>{status.label}{row.budget && money ? ` · ${format(COLUMNS[0], row.budget)} ${String(row.budgetType || "").toLowerCase()}` : ""}</span></div>
          </div>
          <dl className="campaign-breakdown-metrics">{cols.map((column) => <div key={column.key}><dt>{breakdownLabel(column.key, String(row.resultType || ""), column.label)}</dt><dd>{format(column, row[column.key])}</dd></div>)}</dl>
        </article>
      })}
    </div>
  </section>
}
