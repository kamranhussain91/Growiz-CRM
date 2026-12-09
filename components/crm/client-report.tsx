"use client"

import { useEffect, useMemo, useState } from "react"
import { Printer, X } from "lucide-react"
import type { CrmRecord, CrmState } from "./types"
import { localDateKey } from "./productivity-data"

const num = (value: unknown) => Number(value || 0)
const pkr = (value: number) => `PKR ${Math.round(value).toLocaleString("en")}`
const monthName = (key: string) => { const [y, m] = key.split("-").map(Number); return new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(new Date(y, m - 1, 1)) }
const touchedIn = (record: CrmRecord, key: string) => {
  const activity = Array.isArray(record.data.activity) ? record.data.activity as Array<{ created?: number }> : []
  return activity.some((item) => item.created && new Date(item.created).toISOString().startsWith(key)) || String(record.data.updatedAt ? new Date(Number(record.data.updatedAt)).toISOString() : "").startsWith(key)
}

/** Client-facing monthly summary in plain language. Print or "Save as PDF" from the browser. */
export function ClientReport({ client, state, onClose }: { client: CrmRecord; state: CrmState; onClose: () => void }) {
  const months = useMemo(() => Array.from({ length: 12 }, (_, index) => { const d = new Date(`${localDateKey()}T00:00:00`); d.setDate(1); d.setMonth(d.getMonth() - index); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` }), [])
  const [month, setMonth] = useState(months[0])
  useEffect(() => { document.body.classList.add("printing-report"); return () => document.body.classList.remove("printing-report") }, [])
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey) }, [onClose])

  const records = state.records.filter((record) => record.client === client.id)
  const tasks = records.filter((record) => record.kind === "task")
  const completed = tasks.filter((task) => String(task.data.completedOn || "").startsWith(month))
  const upcoming = tasks.filter((task) => String(task.data.status) !== "Complete").sort((a, b) => String(a.data.dueDate || a.data.date || "9").localeCompare(String(b.data.dueDate || b.data.date || "9"))).slice(0, 8)
  const creatives = records.filter((record) => ["creative", "asset"].includes(record.kind) && touchedIn(record, month))
  const approved = creatives.filter((record) => ["Approved", "Active"].includes(String(record.data.status)))
  const campaigns = records.filter((record) => record.kind === "campaign" && !["Draft"].includes(String(record.data.status)))
  const totals = campaigns.reduce((sum, campaign) => ({ impressions: sum.impressions + num(campaign.data.impressions), clicks: sum.clicks + num(campaign.data.clicks), results: sum.results + num(campaign.data.results), spend: sum.spend + (campaign.data.spend === undefined ? 0 : num(campaign.data.spend)) }), { impressions: 0, clicks: 0, results: 0, spend: 0 })
  const spendKnown = campaigns.some((campaign) => campaign.data.spend !== undefined)
  const ctr = totals.impressions ? (totals.clicks / totals.impressions * 100).toFixed(2) : "0.00"

  const summary = [
    completed.length ? `we completed ${completed.length} task${completed.length === 1 ? "" : "s"} for ${client.name}` : `work continued on ${tasks.filter((task) => String(task.data.status) !== "Complete").length} open tasks for ${client.name}`,
    creatives.length ? `delivered ${creatives.length} creative${creatives.length === 1 ? "" : "s"} and asset${creatives.length === 1 ? "" : "s"}${approved.length ? ` (${approved.length} approved)` : ""}` : "",
    totals.impressions ? `your campaigns were seen ${totals.impressions.toLocaleString("en")} times, got ${totals.clicks.toLocaleString("en")} clicks (${ctr}% click rate) and ${totals.results.toLocaleString("en")} results${spendKnown && totals.results ? ` at ${pkr(totals.spend / totals.results)} per result` : ""}` : "",
  ].filter(Boolean)

  return <div className="client-report-layer" role="dialog" aria-modal="true" aria-labelledby="client-report-title">
    <div className="client-report-toolbar"><label><span className="sr-only">Report month</span><select value={month} onChange={(event) => setMonth(event.target.value)}>{months.map((key) => <option key={key} value={key}>{monthName(key)}</option>)}</select></label><button className="button-primary" type="button" onClick={() => window.print()}><Printer aria-hidden="true" /> Print / Save as PDF</button><button className="icon-button" type="button" aria-label="Close report" onClick={onClose}><X aria-hidden="true" /></button></div>
    <article className="client-report">
      <header><img src="/growiz-logo-dark.png" alt="Growiz Media" width="150" height="36" /><div><p>MONTHLY REPORT</p><h1 id="client-report-title">{client.name}</h1><p>{monthName(month)}</p></div></header>
      <section><h2>Summary</h2><p className="client-report-lead">In {monthName(month)}, {summary.length > 1 ? `${summary.slice(0, -1).join(", ")} and ${summary.at(-1)}` : summary[0]}.</p></section>
      {campaigns.length ? <section><h2>Campaign results</h2><div className="client-report-kpis"><div><b>{totals.impressions.toLocaleString("en")}</b><span>Times your ads were seen</span></div><div><b>{totals.clicks.toLocaleString("en")}</b><span>Clicks</span></div><div><b>{ctr}%</b><span>Click rate</span></div><div><b>{totals.results.toLocaleString("en")}</b><span>Results (leads / conversions)</span></div>{spendKnown && totals.results ? <div><b>{pkr(totals.spend / totals.results)}</b><span>Cost per result</span></div> : null}</div>
        <table><thead><tr><th>Campaign</th><th>Platform</th><th>Status</th><th>Seen</th><th>Clicks</th><th>Results</th></tr></thead><tbody>{campaigns.map((campaign) => <tr key={campaign.id}><td>{campaign.name}</td><td>{String(campaign.data.platform || "—")}</td><td>{String(campaign.data.status || "—")}</td><td>{num(campaign.data.impressions).toLocaleString("en")}</td><td>{num(campaign.data.clicks).toLocaleString("en")}</td><td>{num(campaign.data.results).toLocaleString("en")}</td></tr>)}</tbody></table>
        <p className="client-report-note">Campaign figures are the latest totals recorded by your Growiz team.</p></section> : null}
      <section><h2>Work completed</h2>{completed.length ? <ul>{completed.map((task) => <li key={task.id}>{task.name}<span>{String(task.data.completedOn)}</span></li>)}</ul> : <p>No tasks were completed in this month.</p>}</section>
      {creatives.length ? <section><h2>Creatives and assets</h2><ul>{creatives.map((record) => <li key={record.id}>{record.name}<span>{String(record.data.status || "")}</span></li>)}</ul></section> : null}
      <section><h2>Coming up next</h2>{upcoming.length ? <ul>{upcoming.map((task) => <li key={task.id}>{task.name}<span>{String(task.data.dueDate || task.data.date || "No date")}</span></li>)}</ul> : <p>Nothing scheduled yet.</p>}</section>
      <footer>Prepared by Growiz Media · {new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(new Date())}</footer>
    </article>
  </div>
}
