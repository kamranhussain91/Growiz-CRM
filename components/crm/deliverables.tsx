"use client"

import { useCallback, useEffect, useState } from "react"
import { Minus, PackageCheck, Pencil, Plus, Trash2, X } from "lucide-react"
import type { CrmState } from "./types"
import { crmAction, refreshCrm } from "./client-api"
import { showToast } from "./feedback"
import { EmptyState } from "./design-system"
import "./leads.css"
import "./portal.css"

type Item = { id: string; type: string; label: string; qty: number; done: number }
export type Deliverables = { client: string; clientName: string; month: string; name: string; items: Item[]; total: number; done: number; progress: number; expected: number; behind: boolean }
const TYPES: Record<string, string> = { posts: "Social posts", reels: "Reels / videos", stories: "Stories", creatives: "Ad creatives", campaigns: "Ad campaigns", reports: "Monthly report", meetings: "Meetings", custom: "Other (counted by hand)" }
const SOURCE: Record<string, string> = { posts: "Published in the content calendar", reels: "Published in the content calendar", stories: "Published in the content calendar", creatives: "Approved in Creatives & Assets", campaigns: "Campaigns started this month", reports: "Monthly report sent", meetings: "Meetings this month", custom: "Counted by your team" }
const monthNow = () => new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 7)
const monthName = (key: string) => new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`))

/** Monthly package progress. admin: all clients + edit; team: assigned clients; client: what they received. */
export function DeliverablesPanel({ state, mode, clientId = "", onOpenClient }: { state: CrmState; mode: "admin" | "team" | "client" | "hub"; clientId?: string; onOpenClient?: (id: string) => void }) {
  const [month, setMonth] = useState(monthNow())
  const [rows, setRows] = useState<Deliverables[] | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const isAdmin = ["owner", "admin"].includes(state.user.role)
  const load = useCallback(async () => {
    try { setRows((await crmAction<{ deliverables: Deliverables[] }>({ action: "deliverablesSummary", month, ...(clientId ? { client: clientId } : {}) })).deliverables) }
    catch { setRows([]) }
  }, [month, clientId])
  useEffect(() => { void load() }, [load])
  async function count(row: Deliverables, item: Item, delta: number) {
    try { const result = await crmAction<{ deliverables: Deliverables }>({ action: "deliverableCount", client: row.client, itemId: item.id, delta, month }); setRows((current) => (current || []).map((entry) => entry.client === row.client ? result.deliverables : entry)) }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not update.") }
  }
  const forClient = mode === "client"
  const months = Array.from({ length: 6 }, (_, index) => { const d = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - index, 1)); return d.toISOString().slice(0, 7) })
  const withoutPackage = isAdmin && mode === "admin" ? state.records.filter((record) => record.kind === "client" && ["Active", "Onboarding"].includes(String(record.data.status || "Active")) && !(rows || []).some((row) => row.client === record.id)) : []
  // Package delivery is internal: never shown to a client login.
  if (state.user.role === "client") return null
  if (mode === "client" && rows && !rows.length) return null
  return <section className={`overview-panel deliverables ${mode === "hub" || mode === "client" ? "is-compact" : ""}`}>
    <div className="overview-panel-heading portal-toolbar">
      <div><h2>{forClient ? "Delivered this month" : mode === "hub" ? "Package & deliverables" : "Monthly deliverables"}</h2><p>{forClient ? "What your Growiz team delivered against your package." : "Counted automatically from the content calendar, creatives, campaigns and reports."}</p></div>
      <div className="portal-toolbar-right">
        <select className="portal-select" aria-label="Month" value={month} onChange={(event) => setMonth(event.target.value)}>{months.map((key) => <option key={key} value={key}>{monthName(key)}</option>)}</select>
        {isAdmin && clientId ? <button className="button-secondary" type="button" onClick={() => setEditing(clientId)}><Pencil aria-hidden="true" /> {rows?.length ? "Edit package" : "Set package"}</button> : null}
      </div>
    </div>
    {!rows ? <div className="leads-skeleton" aria-busy="true"><span /><span /></div> : rows.length ? <div className="deliverable-clients">{rows.map((row) => <article key={row.client} className={`deliverable-card ${row.behind ? "is-behind" : ""}`}>
      {mode === "admin" || mode === "team" ? <header><button type="button" className="inline-action" onClick={() => onOpenClient?.(row.client)}>{row.clientName}</button><small>{row.name} · {row.done} of {row.total}{row.behind ? " · behind schedule" : ""}</small>{isAdmin && mode === "admin" ? <button type="button" className="icon-button" aria-label={`Edit ${row.clientName} package`} onClick={() => setEditing(row.client)}><Pencil aria-hidden="true" /></button> : null}</header> : <header><strong>{row.name}</strong><small>{row.done} of {row.total} delivered{!forClient && row.behind ? " · behind schedule" : ""}</small></header>}
      <div className="deliverable-progress" role="progressbar" aria-valuenow={row.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${row.clientName} progress`}><span style={{ width: `${row.progress}%` }} />{!forClient && row.expected ? <i style={{ left: `${Math.min(100, row.expected / Math.max(1, row.total) * 100)}%` }} title="Expected by today" /> : null}</div>
      <ul>{row.items.map((item) => <li key={item.id}>
        <span><strong>{item.label}</strong><small>{SOURCE[item.type]}</small></span>
        <b className={item.done >= item.qty ? "is-done" : ""}>{item.done} / {item.qty}</b>
        {!forClient ? <span className="deliverable-left">{item.done >= item.qty ? "Done" : `${item.qty - item.done} left`}</span> : null}
        {!forClient ? <span className="deliverable-count"><button type="button" className="icon-button" aria-label={`Count one less ${item.label}`} onClick={() => void count(row, item, -1)}><Minus aria-hidden="true" /></button><button type="button" className="icon-button" aria-label={`Count one more ${item.label}`} onClick={() => void count(row, item, 1)}><Plus aria-hidden="true" /></button></span> : null}
      </li>)}</ul>
    </article>)}</div> : <EmptyState icon={<PackageCheck aria-hidden="true" />} title={isAdmin ? "No packages set" : "No package for these clients"} description={isAdmin ? "Set each client's monthly package (for example 12 posts, 4 reels, 2 campaigns) to track progress." : "Your admin sets each client's monthly package."} />}
    {withoutPackage.length ? <p className="report-hint">No package yet: {withoutPackage.slice(0, 12).map((client, index) => <span key={client.id}>{index ? ", " : ""}<button type="button" className="inline-action" onClick={() => setEditing(client.id)}>{client.name}</button></span>)}</p> : null}
    {editing ? <PackageDialog state={state} clientId={editing} current={rows?.find((row) => row.client === editing) || null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); void refreshCrm() }} /> : null}
  </section>
}

function PackageDialog({ state, clientId, current, onClose, onSaved }: { state: CrmState; clientId: string; current: Deliverables | null; onClose: () => void; onSaved: () => void }) {
  const client = state.records.find((record) => record.id === clientId)
  const [name, setName] = useState(current?.name || "Monthly package")
  const [items, setItems] = useState<Array<{ id?: string; type: string; label: string; qty: number }>>(current?.items.map(({ id, type, label, qty }) => ({ id, type, label, qty })) || [{ type: "posts", label: "Social posts", qty: 12 }, { type: "reels", label: "Reels / videos", qty: 4 }, { type: "campaigns", label: "Ad campaigns", qty: 2 }, { type: "reports", label: "Monthly report", qty: 1 }])
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    try { await crmAction({ action: "packageSave", client: clientId, version: client?.version, name, items }); showToast("Package saved."); onSaved() }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "The package could not be saved.") }
    finally { setBusy(false) }
  }
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <div className="lead-modal is-wide" role="dialog" aria-modal="true" aria-labelledby="package-title">
      <div className="lead-modal-head"><h2 id="package-title">{client?.name || "Client"} package</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button></div>
      <p className="lead-modal-note">What this client gets every month. Most items count themselves from the CRM; “Other” items are counted by your team.</p>
      <div className="lead-edit-grid"><label className="is-full">Package name<input value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></label></div>
      <div className="package-items">{items.map((item, index) => <div key={index} className="package-item">
        <select aria-label="Type" value={item.type} onChange={(event) => setItems(items.map((entry, i) => i === index ? { ...entry, type: event.target.value, label: entry.label === TYPES[entry.type] || !entry.label ? TYPES[event.target.value].replace(" (counted by hand)", "") : entry.label } : entry))}>{Object.entries(TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <input aria-label="Label" value={item.label} maxLength={80} onChange={(event) => setItems(items.map((entry, i) => i === index ? { ...entry, label: event.target.value } : entry))} />
        <input aria-label="Per month" type="number" min={1} max={500} value={item.qty} onChange={(event) => setItems(items.map((entry, i) => i === index ? { ...entry, qty: Number(event.target.value) } : entry))} />
        <button type="button" className="icon-button" aria-label="Remove" onClick={() => setItems(items.filter((_, i) => i !== index))}><Trash2 aria-hidden="true" /></button>
      </div>)}
        <button type="button" className="inline-action" onClick={() => setItems([...items, { type: "custom", label: "", qty: 1 }])}><Plus aria-hidden="true" /> Add item</button>
      </div>
      <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={onClose}>Cancel</button><button className="button-primary" type="button" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save package"}</button></div>
    </div>
  </div>
}
