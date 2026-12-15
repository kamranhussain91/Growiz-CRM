"use client"

import { useEffect, useState } from "react"
import { ArrowDownRight, ArrowUpRight, FileChartColumn, FileSignature, CalendarRange } from "lucide-react"
import { crmAction } from "./client-api"
import "./portal.css"

type LeadMonth = { total: number; contacted: number; qualified: number; won: number; junk: number; wonValue: number; wonByCurrency: Record<string, number> }
export type PortalDashboard = {
  month: string
  lastMonth: string
  role: string
  spendShared: boolean
  leads: { thisMonth: LeadMonth; lastMonth: LeadMonth; overdueFollowUps: number } | null
  spend: { currency: string; thisMonth: number; lastMonth: number | null } | null
  posts: { published: number; publishedLast: number; awaiting: number; scheduled: number } | null
  documentsAwaiting: number
  latestReport: { id: string; month: string; label: string; sentAt: number } | null
}

const money = (value: number, currency = "PKR") => `${currency} ${Math.round(value).toLocaleString("en")}`
const pct = (part: number, whole: number) => whole ? Math.round(part / whole * 100) : 0

function Change({ now, before, invert = false, suffix = "" }: { now: number | null; before: number | null; invert?: boolean; suffix?: string }) {
  if (now === null || before === null) return <small className="kpi-change is-flat">No comparison yet</small>
  if (!before) return <small className="kpi-change is-flat">{now ? "None last month" : "None yet this month"}</small>
  const change = Math.round((now - before) / before * 100)
  if (!change) return <small className="kpi-change is-flat">Same as last month</small>
  const good = invert ? change < 0 : change > 0
  const Icon = change > 0 ? ArrowUpRight : ArrowDownRight
  return <small className={`kpi-change ${good ? "is-good" : "is-bad"}`}><Icon aria-hidden="true" />{Math.abs(change)}%{suffix} vs last month</small>
}

function Kpi({ label, value, children, onClick }: { label: string; value: string; children?: React.ReactNode; onClick?: () => void }) {
  const body = <><span className="kpi-label">{label}</span><strong className="kpi-value">{value}</strong>{children}</>
  return onClick ? <button type="button" className="portal-kpi" onClick={onClick}>{body}</button> : <div className="portal-kpi">{body}</div>
}

export function usePortalDashboard(enabled = true) {
  const [data, setData] = useState<PortalDashboard | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    if (!enabled) return
    let live = true
    crmAction<PortalDashboard>({ action: "portalDashboard" }).then((result) => { if (live) setData(result) }).catch((reason) => { if (live) setError(reason instanceof Error ? reason.message : "Results could not be loaded.") })
    return () => { live = false }
  }, [enabled])
  return { data, error }
}

/** This month at a glance: leads, quality, deals, content and (when shared) spend and cost per lead. */
export function ClientKpis({ data, error, onNavigate }: { data: PortalDashboard | null; error: string; onNavigate: (route: string) => void }) {
  if (error) return null
  if (!data) return <div className="portal-kpis is-loading" aria-busy="true">{Array.from({ length: 5 }, (_, index) => <span key={index} />)}</div>
  if (!data.leads) return null
  const cur = data.leads.thisMonth, prev = data.leads.lastMonth
  const spend = data.spend
  const cpl = spend && cur.total ? spend.thisMonth / cur.total : null
  const cpql = spend && cur.qualified ? spend.thisMonth / cur.qualified : null
  const prevCpl = spend && spend.lastMonth !== null && prev.total ? spend.lastMonth / prev.total : null
  const prevCpql = spend && spend.lastMonth !== null && prev.qualified ? spend.lastMonth / prev.qualified : null
  const wonValue = Object.entries(cur.wonByCurrency || {}).map(([code, value]) => money(value, code)).join(" + ")
  return <section className="portal-kpis" aria-label="This month">
    <Kpi label="Leads this month" value={cur.total.toLocaleString("en")} onClick={() => onNavigate("leads")}><Change now={cur.total} before={prev.total} /></Kpi>
    <Kpi label="Qualified leads" value={`${pct(cur.qualified, cur.total)}%`} onClick={() => onNavigate("leads")}><small className="kpi-change is-flat">{cur.qualified} of {cur.total} · last month {pct(prev.qualified, prev.total)}%</small></Kpi>
    <Kpi label="Deals won" value={cur.won.toLocaleString("en")} onClick={() => onNavigate("leads")}><small className="kpi-change is-flat">{wonValue || "No deal value yet"}</small></Kpi>
    {spend ? <Kpi label="Ad spend" value={money(spend.thisMonth, spend.currency)}><Change now={spend.thisMonth} before={spend.lastMonth} /></Kpi> : null}
    {spend ? <Kpi label="Cost per lead" value={cpl === null ? "–" : money(cpl, spend.currency)}><Change now={cpl} before={prevCpl} invert /></Kpi> : null}
    {spend ? <Kpi label="Cost per qualified lead" value={cpql === null ? "–" : money(cpql, spend.currency)}><Change now={cpql} before={prevCpql} invert /></Kpi> : null}
    {data.posts ? <Kpi label="Posts published" value={data.posts.published.toLocaleString("en")} onClick={() => onNavigate("content")}><Change now={data.posts.published} before={data.posts.publishedLast} /></Kpi> : null}
  </section>
}

/** Portal items waiting on the client: posts to approve, documents to sign, the latest report. */
export function PortalHighlights({ data, onNavigate }: { data: PortalDashboard | null; onNavigate: (route: string) => void }) {
  if (!data) return null
  const items = [
    data.posts?.awaiting ? { icon: CalendarRange, title: `${data.posts.awaiting} post${data.posts.awaiting === 1 ? "" : "s"} waiting for your approval`, detail: "Review captions and visuals before they go live", route: "content", action: "Review" } : null,
    data.documentsAwaiting ? { icon: FileSignature, title: `${data.documentsAwaiting} document${data.documentsAwaiting === 1 ? "" : "s"} ready to sign`, detail: "Read and sign in Documents", route: "documents", action: "Open" } : null,
    data.latestReport ? { icon: FileChartColumn, title: `${data.latestReport.label} report`, detail: "Results, insights and next month's plan", route: "monthly-reports", action: "View report" } : null,
  ].filter(Boolean) as Array<{ icon: typeof FileChartColumn; title: string; detail: string; route: string; action: string }>
  if (!items.length) return null
  return <div className="portal-highlights">{items.map((item) => { const Icon = item.icon; return <button type="button" key={item.title} onClick={() => onNavigate(item.route)}><span className="portal-highlight-icon"><Icon aria-hidden="true" /></span><span><strong>{item.title}</strong><small>{item.detail}</small></span><b>{item.action}</b></button> })}</div>
}
