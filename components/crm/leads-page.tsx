"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CalendarClock, Download, KeyRound, UserPlus, Users, LayoutGrid, List, Mail, MessageCircle, Phone, Plus, Search, Trash2, Upload, X } from "lucide-react"
import type { CrmState } from "./types"
import { crmAction } from "./client-api"
import { confirmAction } from "./confirm-dialog"
import { showToast } from "./feedback"
import { EmptyState, PageHeader, StatCard } from "./design-system"
import { DateRangeControl, rangeDates, rangeLabel, type DateRangeValue } from "./ads-manager"
import { ago, BOARD_STAGES, countLeads, downloadText, guessMapping, MAPPING_FIELDS, minutesLabel, parseCsv, pct, pkr, SOURCE_LABEL, STAGES, stageLabel, toCsv, type Lead, type LeadSourceInfo, type LeadStage, type LeadPerson, plural, DEAL_CURRENCIES, dealMoney, wonTotals } from "./leads-shared"
import "./leads.css"

type ListResult = { isStaff?: boolean; people?: LeadPerson[]; leads: Lead[]; sources: LeadSourceInfo[]; meetingLabel: string; lostReasons: string[] }
const ALL_TIME: DateRangeValue = { preset: "maximum", since: "", until: "" }
const TICK_MS = 5 * 60 * 1000

function inRange(lead: Lead, range: DateRangeValue) {
  const { from, to } = rangeDates(range)
  if (!from && !to) return true
  const day = new Date(lead.leadAt).toLocaleDateString("en-CA")
  return (!from || day >= from) && (!to || day <= to)
}

function whatsappLink(lead: Lead) {
  const first = lead.name.split(" ")[0] || ""
  const text = `Hi ${first}, thank you for your enquiry. When is a good time to talk?`
  return `https://wa.me/${lead.phone}?text=${encodeURIComponent(text)}`
}

export function LeadsPage({ state }: { state: CrmState }) {
  const [data, setData] = useState<ListResult | null>(null)
  const [error, setError] = useState("")
  const [range, setRange] = useState<DateRangeValue>(ALL_TIME)
  const [query, setQuery] = useState("")
  const [stageFilter, setStageFilter] = useState("")
  const [campaignFilter, setCampaignFilter] = useState("")
  const [sourceFilter, setSourceFilter] = useState("")
  const [followUpsOnly, setFollowUpsOnly] = useState(false)
  const [view, setView] = useState<"board" | "table">(() => { try { return localStorage.getItem("growiz-leads-view") === "table" ? "table" : "board" } catch { return "board" } })
  const [selectedId, setSelectedId] = useState("")
  const [checked, setChecked] = useState<string[]>([])
  const [dialog, setDialog] = useState<"" | "add" | "import" | "team">("")
  const [assigneeFilter, setAssigneeFilter] = useState("")
  const loading = useRef(false)

  const load = useCallback(async (quiet = false) => {
    if (loading.current) return
    loading.current = true
    try { setData(await crmAction<ListResult & { ok?: boolean }>({ action: "leadsList" })); setError("") }
    catch (caught) { if (!quiet) setError(caught instanceof Error ? caught.message : "Leads could not be loaded.") }
    finally { loading.current = false }
  }, [])

  // New sheet rows arrive while the page is open: ask the server to sync when due, then reload if anything was added.
  useEffect(() => {
    void load()
    // Opening Leads marks new leads as seen (clears the bell and the menu badge).
    void crmAction({ action: "leadsSeen" }).then(() => window.GROWIZ_REFRESH?.()).catch(() => undefined)
    let stopped = false
    const tick = async () => {
      if (document.visibilityState !== "visible") return
      try { const result = await crmAction<{ added?: number }>({ action: "leadsSyncTick" }); if (!stopped && result.added) { void load(true); void crmAction({ action: "leadsSeen" }).catch(() => undefined); showToast(`${result.added} new lead${result.added === 1 ? "" : "s"} arrived.`) } } catch { /* offline: next tick */ }
    }
    void tick()
    const timer = window.setInterval(() => void tick(), TICK_MS)
    return () => { stopped = true; window.clearInterval(timer) }
  }, [load])

  useEffect(() => { try { localStorage.setItem("growiz-leads-view", view) } catch { /* private mode */ } }, [view])

  const meetingLabel = data?.meetingLabel || "Meeting"
  const isStaff = Boolean(data?.isStaff)
  const people = useMemo(() => data?.people || [], [data])
  const leads = useMemo(() => data?.leads || [], [data])
  const ranged = useMemo(() => leads.filter((lead) => inRange(lead, range)), [leads, range])
  const counts = useMemo(() => countLeads(ranged), [ranged])
  const campaigns = useMemo(() => [...new Set(leads.map((lead) => lead.campaign).filter(Boolean))].sort(), [leads])
  const today = new Date().toLocaleDateString("en-CA")
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    return ranged.filter((lead) => (!stageFilter || lead.stage === stageFilter) && (!campaignFilter || lead.campaign === campaignFilter) && (!sourceFilter || lead.source === sourceFilter) && (!assigneeFilter || (assigneeFilter === "__none" ? !lead.assignee : lead.assignee === assigneeFilter))
      && (!followUpsOnly || (lead.followUp && lead.followUp <= today && !["won", "lost", "junk"].includes(lead.stage)))
      && (!term || [lead.name, lead.phone, lead.phoneDisplay, lead.email, lead.city, lead.campaign, lead.ad].join(" ").toLowerCase().includes(term)))
  }, [ranged, query, stageFilter, campaignFilter, sourceFilter, assigneeFilter, followUpsOnly, today])
  const selected = leads.find((lead) => lead.id === selectedId) || null

  const replaceLead = (lead: Lead) => setData((current) => current ? { ...current, leads: current.leads.map((item) => item.id === lead.id ? lead : item) } : current)

  async function save(lead: Lead, patch: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    try {
      const result = await crmAction<{ ok?: boolean; lead: Lead }>({ action: "leadSave", id: lead.id, version: lead.version, lead: patch, ...extra })
      replaceLead(result.lead)
      return result.lead
    } catch (caught) {
      showToast(caught instanceof Error ? caught.message : "The lead could not be saved.")
      if (caught instanceof Error && /changed in another window/.test(caught.message)) void load(true)
      return null
    }
  }

  async function moveStage(lead: Lead, stage: LeadStage) {
    if (stage === lead.stage) return
    if (stage === "won" || stage === "lost") { setSelectedId(lead.id); showToast(stage === "won" ? "Add the deal value to mark this lead as won." : "Pick a reason to mark this lead as lost."); return }
    const saved = await save(lead, { stage })
    if (saved) showToast(`${lead.name} moved to ${stageLabel(stage, meetingLabel)}.`)
  }

  async function bulkStage(stage: string) {
    if (!stage || !checked.length) return
    try { await crmAction({ action: "leadsBulkStage", ids: checked, stage }); showToast(`${checked.length} lead${checked.length === 1 ? "" : "s"} updated.`); setChecked([]); await load(true) }
    catch (caught) { showToast(caught instanceof Error ? caught.message : "Leads could not be updated.") }
  }

  async function bulkAssign(assignee: string) {
    if (!checked.length) return
    try { await crmAction({ action: "leadsBulkAssign", ids: checked, assignee: assignee === "__none" ? "" : assignee }); showToast(`${plural(checked.length, "lead")} ${assignee === "__none" ? "unassigned" : "assigned"}.`); setChecked([]); await load(true) }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not assign.") }
  }

  async function deleteLeads(ids: string[]) {
    if (!ids.length || !await confirmAction({ title: `Delete ${ids.length} lead${ids.length === 1 ? "" : "s"}?`, message: "Deleted leads are removed from your pipeline and reports, and won't be imported again.", confirmLabel: "Delete", tone: "danger" })) return
    try { await crmAction({ action: "leadDelete", ids }); setChecked([]); setSelectedId(""); await load(true); showToast("Deleted.") }
    catch (caught) { showToast(caught instanceof Error ? caught.message : "Leads could not be deleted.") }
  }

  function exportCsv(list: Lead[]) {
    const rows = [["Name", "Phone", "Email", "City", "Stage", "Lost reason", "Deal value", "Follow-up", "Campaign", "Ad set", "Ad", "Form", "Source", "Received", ...new Set(list.flatMap((lead) => lead.answers.map((answer) => answer.q)))]]
    const answerColumns = rows[0].slice(14)
    for (const lead of list) rows.push([lead.name, lead.phoneDisplay, lead.email, lead.city, stageLabel(lead.stage, meetingLabel), lead.lostReason, lead.dealValue ? `${lead.dealCurrency || "PKR"} ${lead.dealValue}` : "", lead.followUp, lead.campaign, lead.adset, lead.ad, lead.form, SOURCE_LABEL[lead.source] || lead.source, new Date(lead.leadAt).toLocaleString("en-GB"), ...answerColumns.map((q) => lead.answers.find((answer) => answer.q === q)?.a || "")])
    downloadText(`leads-${new Date().toLocaleDateString("en-CA")}.csv`, toCsv(rows))
  }

  if (error && !data) return <div className="leads-page"><PageHeader eyebrow="LEADS" title="Leads" /><EmptyState title="Leads could not be loaded" description={error} action={<button className="button-primary" type="button" onClick={() => void load()}>Try again</button>} /></div>
  if (!data) return <div className="leads-page"><PageHeader eyebrow="LEADS" title="Leads" description="Loading your leads…" /><div className="leads-skeleton" aria-busy="true"><span /><span /><span /><span /></div></div>

  return <div className="leads-page">
    <PageHeader eyebrow={`LEADS · ${state.records.find((record) => record.kind === "client" && record.id === state.user.client)?.name || "YOUR BUSINESS"}`.toUpperCase()} title={isStaff ? "My leads" : "Leads"} description={isStaff ? "Leads assigned to you. Call or WhatsApp, move each lead forward and never miss a follow-up." : "Every enquiry from your ads in one place. Call or WhatsApp, move each lead forward and never miss a follow-up."}
      actions={<>
        {!isStaff ? <button className="button-secondary" type="button" onClick={() => setDialog("team")}><Users aria-hidden="true" /> Sales team</button> : null}
        {!isStaff ? <button className="button-secondary" type="button" onClick={() => setDialog("import")}><Upload aria-hidden="true" /> Import CSV</button> : null}
        <button className="button-secondary" type="button" disabled={!filtered.length} onClick={() => exportCsv(filtered)}><Download aria-hidden="true" /> Export</button>
        <button className="button-primary" type="button" onClick={() => setDialog("add")}><Plus aria-hidden="true" /> Add lead</button>
      </>} />


    <div className="leads-toolbar">
      <label className="leads-search"><Search aria-hidden="true" /><input type="search" placeholder="Search name, phone, email, campaign…" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <DateRangeControl compact value={range.since ? range : { ...range, since: new Date(Date.now() - 29 * 864e5).toLocaleDateString("en-CA"), until: today }} onChange={setRange} />
      <select aria-label="Stage" value={stageFilter} onChange={(event) => setStageFilter(event.target.value)}><option value="">All stages</option>{STAGES.map((stage) => <option key={stage} value={stage}>{stageLabel(stage, meetingLabel)}</option>)}</select>
      {campaigns.length ? <select aria-label="Campaign" value={campaignFilter} onChange={(event) => setCampaignFilter(event.target.value)}><option value="">All campaigns</option>{campaigns.map((name) => <option key={name} value={name}>{name}</option>)}</select> : null}
      <select aria-label="Source" value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}><option value="">All sources</option>{Object.entries(SOURCE_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
      {!isStaff && people.length > 1 ? <select aria-label="Assigned to" value={assigneeFilter} onChange={(event) => setAssigneeFilter(event.target.value)}><option value="">Everyone</option><option value="__none">Unassigned</option>{people.map((person) => <option key={person.email} value={person.email}>{person.name}</option>)}</select> : null}
      <button className={`leads-chip-toggle ${followUpsOnly ? "is-on" : ""}`} type="button" aria-pressed={followUpsOnly} onClick={() => setFollowUpsOnly(!followUpsOnly)}><CalendarClock aria-hidden="true" /> Follow-ups due{counts.overdueFollowUps ? <b>{counts.overdueFollowUps}</b> : null}</button>
    </div>

    <div className="leads-stats is-stages">
      <StatCard label="Total leads" value={counts.total.toLocaleString()} detail={rangeLabel(range)} onClick={() => setStageFilter("")} />
      <StatCard label="New · not contacted" value={counts.new.toLocaleString()} detail={counts.waiting24h ? `${counts.waiting24h} waiting over 24h` : `${pct(counts.new, counts.total)} of leads`} tone={counts.waiting24h ? "warning" : "default"} onClick={() => setStageFilter("new")} />
      <StatCard label="Contacted" value={pct(counts.contacted, counts.total)} detail={`${plural(counts.contacted, "lead")} · first reply ${minutesLabel(counts.avgResponseMinutes)}`} onClick={() => setStageFilter("contacted")} />
      <StatCard label="Qualified" value={pct(counts.qualified, counts.total)} detail={`${plural(counts.qualified, "lead")} interested or better`} tone="info" onClick={() => setStageFilter("interested")} />
      <StatCard label={stageLabel("meeting", meetingLabel)} value={pct(counts.byStage.meeting, counts.total)} detail={plural(counts.byStage.meeting, "lead")} tone="info" onClick={() => setStageFilter("meeting")} />
      <StatCard label="Won" value={pct(counts.won, counts.total)} detail={wonTotals(counts.wonByCurrency) ? `${plural(counts.won, "deal")} · ${wonTotals(counts.wonByCurrency)}` : plural(counts.won, "deal")} tone="success" onClick={() => setStageFilter("won")} />
      <StatCard label="Lost" value={pct(counts.lost, counts.total)} detail={plural(counts.lost, "lead")} tone={counts.lost ? "danger" : "default"} onClick={() => setStageFilter("lost")} />
      <StatCard label="Not reachable" value={pct(counts.unreachable, counts.total)} detail={plural(counts.unreachable, "lead")} tone={counts.unreachable ? "warning" : "default"} onClick={() => setStageFilter("unreachable")} />
      <StatCard label="Junk" value={pct(counts.junk, counts.total)} detail={plural(counts.junk, "lead")} tone={counts.junk / Math.max(1, counts.total) > 0.3 ? "danger" : "default"} onClick={() => setStageFilter("junk")} />
      <StatCard label="Follow-ups due" value={counts.overdueFollowUps.toLocaleString()} detail={counts.overdueFollowUps ? "Overdue · tap to see them" : "Nothing overdue"} tone={counts.overdueFollowUps ? "danger" : "default"} onClick={() => setFollowUpsOnly(true)} />
    </div>

    <section className="overview-panel leads-panel">
      <div className="overview-panel-heading">
        <div><h2>{filtered.length.toLocaleString()} lead{filtered.length === 1 ? "" : "s"}</h2><p>{view === "board" ? "Drag a card to change its stage, or open it to call, WhatsApp and add notes." : "Tick leads to update several at once."}</p></div>
        <div className="view-toggle" role="group" aria-label="Leads view"><button type="button" aria-pressed={view === "board"} onClick={() => setView("board")}><LayoutGrid aria-hidden="true" /> Board</button><button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}><List aria-hidden="true" /> Table</button></div>
      </div>
      {!leads.length ? <EmptyState title="No leads yet" description={isStaff ? "Leads your business owner assigns to you appear here. You can also add a lead you received yourself." : "Add a lead or import a CSV. Leads from your ad forms appear here once your Growiz team connects them."} action={<button className="button-primary" type="button" onClick={() => setDialog("add")}>Add your first lead</button>} />
        : !filtered.length ? <EmptyState title="No leads match these filters" description="Clear a filter or widen the date range." />
          : view === "board" ? <LeadBoard leads={filtered} meetingLabel={meetingLabel} onOpen={setSelectedId} onMove={moveStage} />
            : <LeadTable leads={filtered} meetingLabel={meetingLabel} checked={checked} onCheck={setChecked} onOpen={setSelectedId} onBulkStage={bulkStage} people={isStaff ? [] : people} onBulkAssign={bulkAssign} onDelete={isStaff ? undefined : () => void deleteLeads(checked)} onExport={() => exportCsv(filtered.filter((lead) => checked.includes(lead.id)))} />}
    </section>

    {selected ? <LeadDrawer key={selected.id} lead={selected} meetingLabel={meetingLabel} lostReasons={data.lostReasons} people={isStaff ? [] : people} onClose={() => setSelectedId("")} onSave={save} onDelete={isStaff ? undefined : () => void deleteLeads([selected.id])} /> : null}
    {dialog === "add" ? <AddLeadDialog campaigns={campaigns} onClose={() => setDialog("")} onCreated={(lead) => { setData((current) => current ? { ...current, leads: [lead, ...current.leads] } : current); setDialog(""); setSelectedId(lead.id); showToast("Lead added.") }} /> : null}
    {dialog === "team" ? <TeamDialog onClose={() => setDialog("")} onChanged={() => void load(true)} /> : null}
    {dialog === "import" ? <ImportDialog onClose={() => setDialog("")} onImported={(message) => { setDialog(""); showToast(message); void load(true) }} /> : null}
  </div>
}

function LeadCard({ lead, meetingLabel, onOpen, draggable }: { lead: Lead; meetingLabel: string; onOpen: () => void; draggable?: boolean }) {
  const today = new Date().toLocaleDateString("en-CA")
  const waiting = lead.stage === "new" && Date.now() - Math.max(lead.leadAt, lead.createdAt) > 24 * 3600000
  const followDue = lead.followUp && !["won", "lost", "junk"].includes(lead.stage) && lead.followUp <= today
  return <button type="button" className={`lead-card ${waiting ? "is-waiting" : ""}`} draggable={draggable} onDragStart={(event) => { event.dataTransfer.setData("text/lead", lead.id); event.dataTransfer.effectAllowed = "move" }} onClick={onOpen} aria-label={`Open ${lead.name}, ${stageLabel(lead.stage, meetingLabel)}`}>
    <span className="lead-card-top"><strong>{lead.name || "Unnamed lead"}</strong><small>{ago(lead.leadAt)}</small></span>
    {lead.phoneDisplay ? <span className="lead-card-phone">{lead.phoneDisplay}</span> : lead.email ? <span className="lead-card-phone">{lead.email}</span> : null}
    {lead.campaign || lead.ad ? <span className="lead-card-meta">{[lead.campaign, lead.ad].filter(Boolean).join(" · ")}</span> : null}
    <span className="lead-card-badges">
      {waiting ? <span className="lead-badge is-warning">Waiting 24h+</span> : null}
      {lead.followUp && !["won", "lost", "junk"].includes(lead.stage) ? <span className={`lead-badge ${followDue ? "is-danger" : ""}`}><CalendarClock aria-hidden="true" />{lead.followUp === today ? "Today" : new Date(lead.followUp + "T00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span> : null}
      {lead.duplicateOf ? <span className="lead-badge">Duplicate</span> : null}
      {lead.stage === "won" && lead.dealValue ? <span className="lead-badge is-success">{dealMoney(lead.dealValue, lead.dealCurrency)}</span> : null}
      {lead.stage === "lost" && lead.lostReason ? <span className="lead-badge">{lead.lostReason}</span> : null}
    </span>
  </button>
}

function LeadBoard({ leads, meetingLabel, onOpen, onMove }: { leads: Lead[]; meetingLabel: string; onOpen: (id: string) => void; onMove: (lead: Lead, stage: LeadStage) => void }) {
  const [over, setOver] = useState("")
  const LIMIT = 60
  return <div className="lead-board" role="list">
    {BOARD_STAGES.map((stage) => {
      const items = leads.filter((lead) => lead.stage === stage)
      return <section key={stage} role="listitem" className={`lead-column stage-${stage} ${over === stage ? "is-over" : ""}`} aria-label={stageLabel(stage, meetingLabel)}
        onDragOver={(event) => { event.preventDefault(); setOver(stage) }} onDragLeave={() => setOver("")}
        onDrop={(event) => { event.preventDefault(); setOver(""); const lead = leads.find((item) => item.id === event.dataTransfer.getData("text/lead")); if (lead) onMove(lead, stage) }}>
        <header><span className="lead-stage-dot" />{stageLabel(stage, meetingLabel)}<b>{items.length}</b></header>
        <div className="lead-column-body">
          {items.slice(0, LIMIT).map((lead) => <LeadCard key={lead.id} lead={lead} meetingLabel={meetingLabel} draggable onOpen={() => onOpen(lead.id)} />)}
          {items.length > LIMIT ? <p className="lead-column-more">+{items.length - LIMIT} more · use Table view or filters</p> : null}
          {!items.length ? <p className="lead-column-empty">Drop leads here</p> : null}
        </div>
      </section>
    })}
  </div>
}

function LeadTable({ leads, meetingLabel, checked, onCheck, onOpen, onBulkStage, onDelete, onExport, people, onBulkAssign }: { leads: Lead[]; meetingLabel: string; checked: string[]; onCheck: (ids: string[]) => void; onOpen: (id: string) => void; onBulkStage: (stage: string) => void; onDelete?: () => void; onExport: () => void; people: LeadPerson[]; onBulkAssign: (assignee: string) => void }) {
  const [page, setPage] = useState(0)
  const PER = 50
  const rows = leads.slice(page * PER, page * PER + PER)
  const allOnPage = rows.length > 0 && rows.every((lead) => checked.includes(lead.id))
  useEffect(() => { setPage(0) }, [leads.length])
  return <>
    {checked.length ? <div className="lead-bulk-bar" role="region" aria-label="Selected leads"><strong>{checked.length} selected</strong>
      <select aria-label="Move selected to stage" value="" onChange={(event) => onBulkStage(event.target.value)}><option value="">Move to stage…</option>{STAGES.filter((stage) => stage !== "won" && stage !== "lost").map((stage) => <option key={stage} value={stage}>{stageLabel(stage, meetingLabel)}</option>)}</select>
      <button className="button-secondary" type="button" onClick={onExport}><Download aria-hidden="true" /> Export</button>
      {people.length ? <select aria-label="Assign selected to" value="" onChange={(event) => { if (event.target.value) onBulkAssign(event.target.value) }}><option value="">Assign to…</option>{people.map((person) => <option key={person.email} value={person.email}>{person.name}</option>)}<option value="__none">Unassign</option></select> : null}
      {onDelete ? <button className="finance-danger-button" type="button" onClick={onDelete}><Trash2 aria-hidden="true" /> Delete</button> : null}
      <button className="button-secondary" type="button" onClick={() => onCheck([])}>Clear</button>
    </div> : null}
    <div className="lead-table-wrap"><table className="lead-table">
      <thead><tr><th><input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={(event) => onCheck(event.target.checked ? [...new Set([...checked, ...rows.map((lead) => lead.id)])] : checked.filter((id) => !rows.some((lead) => lead.id === id)))} /></th><th>Name</th><th>Phone</th><th>Stage</th><th className="lead-num">Deal value</th><th>Campaign / Ad</th><th>City</th><th>Received</th><th>Follow-up</th></tr></thead>
      <tbody>{rows.map((lead) => <tr key={lead.id} onClick={(event) => { if ((event.target as HTMLElement).closest("input")) return; onOpen(lead.id) }}>
        <td><input type="checkbox" aria-label={`Select ${lead.name}`} checked={checked.includes(lead.id)} onChange={(event) => onCheck(event.target.checked ? [...checked, lead.id] : checked.filter((id) => id !== lead.id))} /></td>
        <td><strong>{lead.name}</strong>{lead.duplicateOf ? <span className="lead-badge">Duplicate</span> : null}</td>
        <td className="lead-nowrap">{lead.phoneDisplay || lead.email || "—"}</td>
        <td><span className={`lead-stage-pill stage-${lead.stage}`}>{stageLabel(lead.stage, meetingLabel)}</span></td>
        <td className="lead-num lead-nowrap">{lead.stage === "won" && lead.dealValue ? <strong className="lead-deal-value">{dealMoney(lead.dealValue, lead.dealCurrency)}</strong> : <span className="lead-muted">—</span>}</td>
        <td><span className="lead-table-sub">{lead.campaign || "—"}{lead.ad ? <small>{lead.ad}</small> : null}</span></td>
        <td>{lead.city || "—"}</td>
        <td className="lead-nowrap">{ago(lead.leadAt)}</td>
        <td className="lead-nowrap">{lead.followUp || "—"}</td>
      </tr>)}</tbody>
    </table></div>
    {leads.length > PER ? <div className="lead-pager"><button className="button-secondary" type="button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button><span>{page * PER + 1}–{Math.min(leads.length, page * PER + PER)} of {leads.length}</span><button className="button-secondary" type="button" disabled={(page + 1) * PER >= leads.length} onClick={() => setPage(page + 1)}>Next</button></div> : null}
  </>
}

function LeadDrawer({ lead, meetingLabel, lostReasons, people, onClose, onSave, onDelete }: { lead: Lead; meetingLabel: string; lostReasons: string[]; people: LeadPerson[]; onClose: () => void; onSave: (lead: Lead, patch: Record<string, unknown>, extra?: Record<string, unknown>) => Promise<Lead | null>; onDelete?: () => void }) {
  const [pending, setPending] = useState<"" | "won" | "lost">("")
  const [reason, setReason] = useState(lead.lostReason || "")
  const [dealValue, setDealValue] = useState(lead.dealValue ? String(lead.dealValue) : "")
  const [currency, setCurrency] = useState<string>(lead.dealCurrency || "PKR")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState({ name: lead.name, phone: lead.phoneDisplay, email: lead.email, city: lead.city })
  useEffect(() => { const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }; document.addEventListener("keydown", close); return () => document.removeEventListener("keydown", close) }, [onClose])

  const run = async (patch: Record<string, unknown>, extra: Record<string, unknown> = {}) => { setBusy(true); const saved = await onSave(lead, patch, extra); setBusy(false); return saved }
  const pickStage = async (stage: LeadStage) => {
    if (stage === "won" || stage === "lost") { setPending(stage); return }
    setPending("")
    await run({ stage })
  }
  const contact = (channel: "call" | "whatsapp" | "email") => { void run({}, { contact: channel }) }

  return <div className="drawer-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <aside className="entity-drawer lead-drawer" role="dialog" aria-modal="true" aria-labelledby="lead-drawer-title">
      <div className="entity-drawer-header"><div><p className="page-eyebrow">LEAD · {SOURCE_LABEL[lead.source] || lead.source}</p><h2 id="lead-drawer-title">{lead.name || "Unnamed lead"}</h2></div><button className="icon-button" type="button" aria-label="Close lead" onClick={onClose}><X aria-hidden="true" /></button></div>
      <div className="lead-drawer-body">
        <section className="lead-contact-card">
          <div className="lead-contact-lines">
            {lead.phoneDisplay ? <span><Phone aria-hidden="true" />{lead.phoneDisplay}</span> : null}
            {lead.email ? <span><Mail aria-hidden="true" />{lead.email}</span> : null}
            <small>Received {new Date(lead.leadAt).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} · {ago(lead.leadAt)}</small>
          </div>
          <div className="lead-contact-actions">
            {lead.phone ? <a className="button-primary" href={`tel:${lead.phone.startsWith("0") ? lead.phone : "+" + lead.phone}`} onClick={() => contact("call")}><Phone aria-hidden="true" /> Call</a> : null}
            {lead.phone && !lead.phone.startsWith("0") ? <a className="lead-whatsapp-button" href={whatsappLink(lead)} target="_blank" rel="noreferrer" onClick={() => contact("whatsapp")}><MessageCircle aria-hidden="true" /> WhatsApp</a> : null}
            {lead.email ? <a className="button-secondary" href={`mailto:${lead.email}`} onClick={() => contact("email")}><Mail aria-hidden="true" /> Email</a> : null}
          </div>
        </section>

        <section className="lead-section">
          <h3>Stage</h3>
          <div className="lead-stage-picker" role="group" aria-label="Lead stage">
            {STAGES.map((stage) => <button key={stage} type="button" disabled={busy} className={`stage-${stage}`} aria-pressed={lead.stage === stage || pending === stage} onClick={() => void pickStage(stage)}>{stageLabel(stage, meetingLabel)}</button>)}
          </div>
          {pending === "lost" ? <div className="lead-inline-form"><label>Why was it lost?<select value={reason} onChange={(event) => setReason(event.target.value)}><option value="">Choose a reason…</option>{lostReasons.map((item) => <option key={item}>{item}</option>)}</select></label><button className="button-primary" type="button" disabled={!reason || busy} onClick={async () => { if (await run({ stage: "lost", lostReason: reason })) setPending("") }}>Mark as lost</button></div> : null}
          {pending === "won" ? <div className="lead-inline-form lead-deal-form">
            <label>Currency<select value={currency} onChange={(event) => setCurrency(event.target.value)}>{DEAL_CURRENCIES.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}</select></label>
            <label>Deal value<input inputMode="decimal" placeholder="e.g. 250000" value={dealValue} onChange={(event) => setDealValue(event.target.value.replace(/[^\d.]/g, ""))} /></label>
            {Number(dealValue) ? <p className="lead-deal-preview">{dealMoney(Number(dealValue), currency)}</p> : null}
            <button className="button-primary" type="button" disabled={busy} onClick={async () => { if (await run({ stage: "won", dealValue: Number(dealValue || 0), dealCurrency: currency })) setPending("") }}>{lead.stage === "won" ? "Save deal value" : "Mark as won"}</button>
          </div> : null}
          {lead.stage === "won" && !pending ? <p className="lead-stage-note">Deal value: <strong>{lead.dealValue ? dealMoney(lead.dealValue, lead.dealCurrency) : "not set"}</strong> <button className="lead-link-button" type="button" onClick={() => { setDealValue(lead.dealValue ? String(lead.dealValue) : ""); setCurrency(lead.dealCurrency || "PKR"); setPending("won") }}>Edit</button></p> : null}
          {lead.stage === "lost" && !pending ? <p className="lead-stage-note">Reason: <strong>{lead.lostReason || "—"}</strong></p> : null}
        </section>

        {people.length ? <section className="lead-section">
          <h3>Assigned to</h3>
          <div className="lead-inline-form"><select aria-label="Assigned to" value={lead.assignee || ""} disabled={busy} onChange={(event) => void run({ assignee: event.target.value })}><option value="">Nobody yet</option>{people.map((person) => <option key={person.email} value={person.email}>{person.name}{person.staff ? "" : " (you)"}</option>)}</select></div>
        </section> : null}

        <section className="lead-section lead-followup">
          <h3>Next follow-up</h3>
          <div className="lead-inline-form"><input type="date" aria-label="Follow-up date" value={lead.followUp} onChange={(event) => void run({ followUp: event.target.value })} />{lead.followUp ? <button className="button-secondary" type="button" onClick={() => void run({ followUp: "" })}>Clear</button> : null}
            <span className="lead-quick-dates">{[["Tomorrow", 1], ["In 3 days", 3], ["Next week", 7]].map(([label, days]) => <button key={label} type="button" className="leads-chip-toggle" onClick={() => void run({ followUp: new Date(Date.now() + Number(days) * 864e5).toLocaleDateString("en-CA") })}>{label}</button>)}</span>
          </div>
        </section>

        <section className="lead-section">
          <div className="lead-section-head"><h3>Details</h3><button className="button-secondary" type="button" onClick={() => setEditing(!editing)}>{editing ? "Cancel" : "Edit"}</button></div>
          {editing ? <div className="lead-edit-grid">
            {(["name", "phone", "email", "city"] as const).map((key) => <label key={key}>{key[0].toUpperCase() + key.slice(1)}<input value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>)}
            <button className="button-primary" type="button" disabled={busy} onClick={async () => { if (await run(draft)) setEditing(false) }}>Save details</button>
          </div> : <dl className="lead-details">
            {[["City", lead.city], ["Campaign", lead.campaign], ["Ad set", lead.adset], ["Ad", lead.ad], ["Form", lead.form], ["Platform", lead.platform === "ig" ? "Instagram" : lead.platform === "fb" ? "Facebook" : lead.platform], ["Source", SOURCE_LABEL[lead.source]], ["First contacted", lead.firstContactAt ? ago(lead.firstContactAt) : "Not yet"]].filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>}
          {lead.duplicateOf ? <p className="lead-stage-note">This phone number already enquired in the last 30 days.</p> : null}
        </section>

        {lead.answers.length ? <section className="lead-section"><h3>Form answers</h3><dl className="lead-answers">{lead.answers.map((answer, index) => <div key={index}><dt>{answer.q}</dt><dd>{answer.a}</dd></div>)}</dl></section> : null}

        <section className="lead-section">
          <h3>Notes & activity</h3>
          <div className="lead-note-box"><textarea rows={3} placeholder="Add a note: what they said, budget, best time to call…" value={note} onChange={(event) => setNote(event.target.value)} /><button className="button-primary" type="button" disabled={!note.trim() || busy} onClick={async () => { if (await run({}, { note })) setNote("") }}>Add note</button></div>
          <ol className="lead-timeline">{[...lead.activity].reverse().map((entry, index) => <li key={index} className={`is-${entry.type}`}><span>{entry.text}</span><small>{entry.by ? `${entry.by} · ` : ""}{new Date(entry.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small></li>)}</ol>
        </section>

        {onDelete ? <div className="lead-drawer-footer"><button className="finance-danger-button" type="button" onClick={onDelete}><Trash2 aria-hidden="true" /> Delete lead</button></div> : null}
      </div>
    </aside>
  </div>
}

function AddLeadDialog({ campaigns, onClose, onCreated }: { campaigns: string[]; onClose: () => void; onCreated: (lead: Lead) => void }) {
  const [form, setForm] = useState({ name: "", phone: "", email: "", city: "", campaign: "", notes: "" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <form className="lead-modal" role="dialog" aria-modal="true" aria-labelledby="add-lead-title" onSubmit={async (event) => {
      event.preventDefault(); setBusy(true); setError("")
      try { const result = await crmAction<{ ok?: boolean; lead: Lead }>({ action: "leadSave", lead: form }); onCreated(result.lead) }
      catch (caught) { setError(caught instanceof Error ? caught.message : "The lead could not be added.") }
      finally { setBusy(false) }
    }}>
      <div className="lead-modal-head"><h2 id="add-lead-title">Add lead</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button></div>
      <div className="lead-edit-grid">
        <label>Name<input autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label>Phone<input inputMode="tel" placeholder="03xx xxxxxxx" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
        <label>Email<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
        <label>City<input value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} /></label>
        <label className="is-wide">Campaign (optional)<input list="lead-campaigns" value={form.campaign} placeholder="Walk-in, Referral, campaign name…" onChange={(event) => setForm({ ...form, campaign: event.target.value })} /><datalist id="lead-campaigns">{campaigns.map((name) => <option key={name} value={name} />)}</datalist></label>
        <label className="is-wide">Notes (optional)<textarea rows={3} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></label>
      </div>
      {error ? <p className="lead-error" role="alert">{error}</p> : null}
      <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={onClose}>Cancel</button><button className="button-primary" type="submit" disabled={busy || (!form.name.trim() && !form.phone.trim() && !form.email.trim())}>{busy ? "Adding…" : "Add lead"}</button></div>
    </form>
  </div>
}

function ImportDialog({ onClose, onImported }: { onClose: () => void; onImported: (message: string) => void }) {
  const [file, setFile] = useState<{ name: string; headers: string[]; rows: string[][] } | null>(null)
  const [mapping, setMapping] = useState<Record<string, number>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const read = async (input: File) => {
    setError("")
    if (input.size > 5 * 1024 * 1024) { setError("Choose a CSV under 5 MB."); return }
    const rows = parseCsv(await input.text())
    if (rows.length < 2) { setError("The file has no rows to import."); return }
    const headers = rows[0].map((cell) => cell.trim())
    setFile({ name: input.name, headers, rows: rows.slice(1, 2001) })
    setMapping(guessMapping(headers))
  }
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="lead-modal" role="dialog" aria-modal="true" aria-labelledby="import-leads-title">
      <div className="lead-modal-head"><h2 id="import-leads-title">Import leads from CSV</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button></div>
      {!file ? <label className="lead-file-drop"><Upload aria-hidden="true" /><strong>Choose a CSV file</strong><span>Export from Excel, Google Sheets or Meta Leads Center. Up to 2,000 rows.</span><input type="file" accept=".csv,text/csv" onChange={(event) => { const input = event.target.files?.[0]; if (input) void read(input) }} /></label>
        : <>
          <p className="lead-stage-note"><strong>{file.name}</strong> · {file.rows.length.toLocaleString()} rows. Check which column holds each detail. Other columns are kept as form answers.</p>
          <div className="lead-mapping-grid">{MAPPING_FIELDS.map((field) => <label key={field.key}>{field.label}<select value={mapping[field.key] ?? ""} onChange={(event) => { const next = { ...mapping }; if (event.target.value === "") delete next[field.key]; else next[field.key] = Number(event.target.value); setMapping(next) }}><option value="">— Not in file —</option>{file.headers.map((header, index) => <option key={index} value={index}>{header || `Column ${index + 1}`}</option>)}</select></label>)}</div>
        </>}
      {error ? <p className="lead-error" role="alert">{error}</p> : null}
      <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={file ? () => setFile(null) : onClose}>{file ? "Choose another file" : "Cancel"}</button>{file ? <button className="button-primary" type="button" disabled={busy || (mapping.name === undefined && mapping.firstName === undefined && mapping.phone === undefined && mapping.email === undefined)} onClick={async () => {
        setBusy(true); setError("")
        try { const result = await crmAction<{ added: number; updated: number; duplicates: number }>({ action: "leadsImport", headers: file.headers, rows: file.rows, mapping }); onImported(`${result.added} lead${result.added === 1 ? "" : "s"} imported${result.duplicates ? ` · ${result.duplicates} flagged as duplicates` : ""}.`) }
        catch (caught) { setError(caught instanceof Error ? caught.message : "The file could not be imported.") }
        finally { setBusy(false) }
      }}>{busy ? "Importing…" : `Import ${file.rows.length.toLocaleString()} rows`}</button> : null}</div>
    </div>
  </div>
}

type StaffMember = { email: string; name: string; active: boolean; lastActive: number; leads: number; addedAt: number }

function tempPassword() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz"
  const pick = (n: number) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (value) => letters[value % letters.length]).join("")
  return `${pick(4)}${1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000)}${pick(3)}`
}

/** Business owner adds sales staff who can log in and work only the leads assigned to them. */
function TeamDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [staff, setStaff] = useState<StaffMember[] | null>(null)
  const [form, setForm] = useState({ name: "", email: "", password: tempPassword() })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null)
  useEffect(() => { void crmAction<{ staff: StaffMember[] }>({ action: "clientStaffList" }).then((result) => setStaff(result.staff)).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load your team.")) }, [])
  async function add() {
    setBusy(true); setError("")
    try {
      const result = await crmAction<{ staff: StaffMember[] }>({ action: "clientStaffSave", ...form })
      setStaff(result.staff); setCreated({ email: form.email.trim().toLowerCase(), password: form.password }); setForm({ name: "", email: "", password: tempPassword() }); onChanged()
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not add this person.") }
    finally { setBusy(false) }
  }
  async function remove(member: StaffMember) {
    if (!await confirmAction({ title: `Remove ${member.name}?`, message: "They can no longer log in. Their leads become unassigned so you can give them to someone else.", confirmLabel: "Remove", tone: "danger" })) return
    try { const result = await crmAction<{ staff: StaffMember[] }>({ action: "clientStaffRemove", email: member.email }); setStaff(result.staff); onChanged(); showToast("Removed.") }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not remove.") }
  }
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="lead-modal is-wide" role="dialog" aria-modal="true" aria-labelledby="team-title">
      <div className="lead-modal-head"><h2 id="team-title">Sales team</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button></div>
      <p className="lead-modal-note">Add the people who call your leads. They log in with their own email and only see the leads you assign to them: no billing, reports or other pages.</p>
      {staff === null ? <p className="lead-modal-note">Loading…</p> : staff.length ? <ul className="lead-staff-list">{staff.map((member) => <li key={member.email}>
        <div><strong>{member.name}</strong><small>{member.email} · {plural(member.leads, "lead")} assigned · {member.lastActive ? `active ${ago(member.lastActive)}` : "not logged in yet"}</small></div>
        <button className="finance-danger-button" type="button" onClick={() => void remove(member)}><Trash2 aria-hidden="true" /> Remove</button>
      </li>)}</ul> : <p className="lead-modal-note">No sales staff yet.</p>}
      {created ? <div className="lead-staff-created" role="status"><KeyRound aria-hidden="true" /><div><strong>Share these login details with them</strong><span>Email: {created.email}</span><span>Temporary password: <code>{created.password}</code></span><small>They should change it after the first login. This password is not shown again.</small></div></div> : null}
      <div className="lead-edit-grid">
        <label>Name<input value={form.name} placeholder="e.g. Ahmed" onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label>Email<input type="email" value={form.email} placeholder="ahmed@yourbusiness.com" onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
        <label>Temporary password<input value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>
      </div>
      {error ? <p className="lead-modal-error" role="alert">{error}</p> : null}
      <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={onClose}>Done</button><button className="button-primary" type="button" disabled={busy || !form.email.trim() || form.password.length < 8} onClick={() => void add()}><UserPlus aria-hidden="true" /> Add to team</button></div>
    </div>
  </div>
}
