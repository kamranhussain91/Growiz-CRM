"use client"

import { useEffect, useMemo, useState } from "react"
import { CalendarClock, Columns3, List, Plus, Search } from "lucide-react"
import { CrmRecord, CrmState, recordText } from "./types"
import { crmAction, refreshCrm } from "./client-api"
import { DataTable, DataTableColumn, DueBadge, EmptyState, PageHeader, StatCard, StatusBadge } from "./design-system"
import { isAdminRole } from "./roles"
import styles from "./productivity.module.css"
import { deleteCrmRecord } from "./delete-record"
import { OnboardingDialog } from "./onboarding-dialog"

const stages = ["New", "Contacted", "Proposal", "Won", "Lost"]
const LOST_REASONS = ["Price too high", "No response", "Went with a competitor", "Bad timing / not ready", "Not a good fit", "Other"]
type PipelinePageProps = {
  state: CrmState
  onCreate: () => void
  onEdit: (record: CrmRecord) => void
  onOpenClient: (clientId: string) => void
}
type LeadActivity = { id?: string; text?: string; actor?: string; created?: number; role?: string }

function money(value: number) {
  return `PKR ${Math.round(value).toLocaleString()}`
}

function dateLabel(value: string) {
  if (!value) return "No follow-up"
  const date = new Date(`${value}T12:00:00`)
  if (!Number.isFinite(date.getTime())) return value
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(date)
}

function daysUntil(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [year, month, day] = value.split("-").map(Number)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return Math.round((new Date(year, month - 1, day).getTime() - today.getTime()) / 86400000)
}

function LeadDrawer({ lead, state, onClose, onEdit, onOpenClient }: {
  lead: CrmRecord
  state: CrmState
  onClose: () => void
  onEdit: (record: CrmRecord) => void
  onOpenClient: (clientId: string) => void
}) {
  const [tab, setTab] = useState("Details")
  const [onboardingId, setOnboardingId] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const campaign = state.records.find((record) => record.id === recordText(lead, "campaign"))
  const owner = state.members.find((member) => member.email === lead.assignee)
  const followUp = recordText(lead, "followUp")
  const activity = Array.isArray(lead.data.activity) ? lead.data.activity as LeadActivity[] : []

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [onClose])

  async function convertToClient() {
    setBusy(true)
    setError("")
    try {
      const result = await crmAction<{ id?: string }>({ action: "convert", id: lead.id })
      await refreshCrm()
      if (result.id) setOnboardingId(result.id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The lead could not be converted.")
    } finally {
      setBusy(false)
    }
  }

  if (onboardingId) return <OnboardingDialog state={state} clientId={onboardingId} clientName={lead.name} contactEmail={recordText(lead, "email")} onDone={(open) => { if (open) onOpenClient(onboardingId); else onClose() }} />

  return (
    <div className="drawer-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <aside className="entity-drawer lead-drawer" role="dialog" aria-modal="true" aria-labelledby="lead-drawer-title">
        <div className="entity-drawer-header">
          <div><p className="page-eyebrow">PIPELINE / LEAD</p><h2 id="lead-drawer-title">{lead.name}</h2></div>
          <button className="icon-button" type="button" aria-label="Close lead details" onClick={onClose}>×</button>
        </div>
        <div className="entity-drawer-status"><StatusBadge status={recordText(lead, "status")} />{followUp ? <DueBadge due={followUp} /> : null}</div>
        <div className="entity-drawer-tabs" role="tablist" aria-label="Lead details">
          {["Details", "Notes", "Activity"].map((name) => <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>{name}</button>)}
        </div>
        <div className="entity-drawer-content" role="tabpanel">
          {tab === "Details" ? <dl className="drawer-fields">
            <div><dt>Email</dt><dd>{recordText(lead, "email") || "—"}</dd></div>
            <div><dt>Source</dt><dd>{recordText(lead, "source") || "—"}</dd></div>
            <div><dt>Campaign</dt><dd>{campaign?.name || "—"}</dd></div>
            <div><dt>Expected value</dt><dd className="tabular-nums">{money(Number(recordText(lead, "value") || 0))}</dd></div>
            <div><dt>Follow-up</dt><dd>{dateLabel(followUp)}</dd></div>
            <div><dt>Owner</dt><dd>{owner?.display_name || lead.workerName || lead.assignee || "Unassigned"}</dd></div>
            {recordText(lead, "status") === "Lost" ? <div><dt>Lost reason</dt><dd>{recordText(lead, "lostReason") || "Not recorded"}</dd></div> : null}
          </dl> : null}
          {tab === "Notes" ? <p className="drawer-notes">{recordText(lead, "notes") || "No notes have been added yet."}</p> : null}
          {tab === "Activity" ? activity.length ? <ol className="activity-timeline">{[...activity].reverse().map((item, index) => <li key={item.id || `${item.created}-${index}`}><span className="timeline-dot" /><div><p>{item.text || "Lead updated"}</p><small>{item.actor || "Workspace"} · {item.created ? new Date(item.created).toLocaleString() : ""}</small></div></li>)}</ol> : <EmptyState title="No activity yet" description="Lead updates and follow-ups will appear here." /> : null}
          {error ? <p className="inline-error" role="alert">{error}</p> : null}
        </div>
        <div className="entity-drawer-footer lead-drawer-footer">
          <button className="finance-danger-button" type="button" disabled={busy} onClick={() => void deleteCrmRecord(lead).then((deleted) => { if (deleted) onClose() }).catch((cause) => setError(cause instanceof Error ? cause.message : "The lead could not be deleted."))}>Delete</button><button className="button-secondary" type="button" onClick={() => onEdit(lead)}>Edit lead</button>
          <button className="button-primary" type="button" disabled={busy || recordText(lead, "status") === "Lost"} onClick={convertToClient}>{busy ? "Converting…" : "Convert to client"}</button>
        </div>
      </aside>
    </div>
  )
}

export function PipelinePage({ state, onCreate, onEdit, onOpenClient }: PipelinePageProps) {
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [campaignId, setCampaignId] = useState("")
  const [ownerId, setOwnerId] = useState("")
  const [followUpFilter, setFollowUpFilter] = useState("")
  const [view, setView] = useState<"board" | "list">("board")
  const [selectedId, setSelectedId] = useState("")
  const [savingId, setSavingId] = useState("")
  const [error, setError] = useState("")
  const leads = useMemo(() => state.records.filter((record) => record.kind === "lead"), [state.records])
  const campaigns = useMemo(() => state.records.filter((record) => record.kind === "campaign"), [state.records])
  const sourceRows = useMemo(() => {
    const rows = new Map<string, { key: string; label: string; leads: number; won: number; wonValue: number; spend: number }>()
    for (const lead of leads) {
      const campaign = campaigns.find((item) => item.id === recordText(lead, "campaign"))
      const key = campaign ? `campaign:${campaign.id}` : `source:${recordText(lead, "source") || "Not set"}`
      const row = rows.get(key) || { key, label: campaign ? campaign.name : recordText(lead, "source") || "Source not set", leads: 0, won: 0, wonValue: 0, spend: campaign ? Number(recordText(campaign, "spend") || 0) : 0 }
      row.leads += 1
      if (recordText(lead, "status") === "Won") { row.won += 1; row.wonValue += Number(recordText(lead, "value") || 0) }
      rows.set(key, row)
    }
    return [...rows.values()].sort((left, right) => right.won - left.won || right.leads - left.leads)
  }, [campaigns, leads])
  // Lead owners are admins: only admins can see the pipeline.
  const team = useMemo(() => state.members.filter((member) => member.active && isAdminRole(member.role)), [state.members])
  const selectedLead = leads.find((record) => record.id === selectedId) || null
  const visible = useMemo(() => leads.filter((lead) => {
    const campaign = state.records.find((record) => record.id === recordText(lead, "campaign"))
    const owner = state.members.find((member) => member.email === lead.assignee)
    const haystack = `${lead.name} ${recordText(lead, "email")} ${recordText(lead, "source")} ${campaign?.name || ""} ${owner?.display_name || lead.assignee || ""}`.toLowerCase()
    const dueDays = daysUntil(recordText(lead, "followUp"))
    const dueMatch = !followUpFilter || (followUpFilter === "overdue" ? dueDays !== null && dueDays < 0 : followUpFilter === "today" ? dueDays === 0 : followUpFilter === "upcoming" ? dueDays !== null && dueDays > 0 : dueDays === null)
    return (!status || recordText(lead, "status") === status) && (!campaignId || recordText(lead, "campaign") === campaignId) && (!ownerId || lead.assignee === ownerId) && dueMatch && haystack.includes(query.trim().toLowerCase())
  }), [campaignId, leads, ownerId, query, state.members, state.records, status, followUpFilter])
  const totalValue = leads.reduce((sum, lead) => sum + Number(recordText(lead, "value") || 0), 0)
  const wonValue = leads.filter((lead) => recordText(lead, "status") === "Won").reduce((sum, lead) => sum + Number(recordText(lead, "value") || 0), 0)
  const dueCount = leads.filter((lead) => { const days = daysUntil(recordText(lead, "followUp")); return days !== null && days <= 0 && !["Won", "Lost"].includes(recordText(lead, "status")) }).length

  const [lostLead, setLostLead] = useState<CrmRecord | null>(null)
  const [lostChoice, setLostChoice] = useState(LOST_REASONS[0])
  const [lostDetail, setLostDetail] = useState("")

  async function moveLead(lead: CrmRecord, nextStatus: string, lostReason = "") {
    if (recordText(lead, "status") === nextStatus) return
    if (nextStatus === "Lost" && !lostReason) { setLostLead(lead); setLostChoice(LOST_REASONS[0]); setLostDetail(""); return }
    setSavingId(lead.id)
    setError("")
    try {
      await crmAction({ id: lead.id, version: lead.version, kind: "lead", name: lead.name, assignee: lead.assignee || "", data: { ...lead.data, status: nextStatus, ...(lostReason ? { lostReason } : {}) } })
      await refreshCrm()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The lead stage could not be updated.")
    } finally {
      setSavingId("")
    }
  }

  const columns: DataTableColumn<CrmRecord>[] = [
    { key: "lead", label: "Lead", value: (lead) => lead.name, render: (lead) => <span className="table-record-name"><strong>{lead.name}</strong><small>{recordText(lead, "email") || recordText(lead, "source") || "No contact details"}</small></span> },
    { key: "stage", label: "Stage", value: (lead) => recordText(lead, "status"), render: (lead) => <StatusBadge status={recordText(lead, "status")} /> },
    { key: "source", label: "Campaign / source", value: (lead) => campaigns.find((campaign) => campaign.id === recordText(lead, "campaign"))?.name || recordText(lead, "source"), render: (lead) => campaigns.find((campaign) => campaign.id === recordText(lead, "campaign"))?.name || recordText(lead, "source") || "—" },
    { key: "followUp", label: "Follow-up", value: (lead) => recordText(lead, "followUp"), render: (lead) => <DueBadge due={recordText(lead, "followUp")} /> },
    { key: "value", label: "Expected value", value: (lead) => Number(recordText(lead, "value") || 0), render: (lead) => <span className="tabular-nums">{money(Number(recordText(lead, "value") || 0))}</span> },
  ]

  return (
    <div className="overview-page workflow-page pipeline-page">
      <PageHeader eyebrow="GROWIZ MEDIA / GROWTH" title="Pipeline" description="Keep every lead, next step, and potential client moving forward." actions={<button className="button-primary" type="button" onClick={onCreate}><Plus aria-hidden="true" /> Add lead</button>} />
      <div className="stat-grid stat-grid-pipeline">
        <StatCard label="Open opportunities" value={leads.filter((lead) => !["Won", "Lost"].includes(recordText(lead, "status"))).length} detail="Across all pipeline stages" />
        <StatCard label="Expected pipeline" value={<span className="tabular-nums">{money(totalValue)}</span>} detail="All open lead values" />
        <StatCard label="Won value" value={<span className="tabular-nums">{money(wonValue)}</span>} detail="Converted opportunities" tone="success" />
        <StatCard label="Follow-ups due" value={dueCount} detail="Overdue or due today" tone={dueCount ? "warning" : "default"} />
      </div>
      {sourceRows.length ? <section className="overview-panel lead-sources">
        <div className="workflow-panel-heading"><div><h2>Where clients come from</h2><p>Leads grouped by linked campaign (or source). Link leads to your own Growiz ad campaigns to see cost per lead and per client won.</p></div></div>
        <div className="profit-table-wrap"><table className="profit-table"><thead><tr><th scope="col">Campaign / source</th><th scope="col">Leads</th><th scope="col">Won</th><th scope="col">Win rate</th><th scope="col">Won value</th><th scope="col">Ad spend</th><th scope="col">Cost / lead</th><th scope="col">Cost / client won</th></tr></thead>
          <tbody>{sourceRows.map((row) => <tr key={row.key}><th scope="row">{row.label}</th><td>{row.leads}</td><td>{row.won}</td><td>{row.leads ? `${Math.round(row.won / row.leads * 100)}%` : "—"}</td><td>{money(row.wonValue)}</td><td>{row.spend ? money(row.spend) : "—"}</td><td>{row.spend && row.leads ? money(Math.round(row.spend / row.leads)) : "—"}</td><td>{row.spend && row.won ? money(Math.round(row.spend / row.won)) : "—"}</td></tr>)}</tbody>
        </table></div>
      </section> : null}
      <section className="overview-panel workflow-panel">
        <div className="workflow-panel-heading"><div><h2>Lead pipeline</h2><p>Move opportunities through each stage and keep the next action visible.</p></div><div className="view-toggle" role="group" aria-label="Pipeline view"><button type="button" aria-pressed={view === "board"} onClick={() => setView("board")}><Columns3 aria-hidden="true" /> Board</button><button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}><List aria-hidden="true" /> List</button></div></div>
        <div className="workflow-filters">
          <label className="filter-search"><Search aria-hidden="true" /><span className="sr-only">Search leads</span><input aria-label="Search leads" placeholder="Search leads, email, source" type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <label className="filter-select"><span className="sr-only">Filter by stage</span><select aria-label="Filter by stage" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All stages</option>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select></label>
          <label className="filter-select"><span className="sr-only">Filter by campaign</span><select aria-label="Filter by campaign" value={campaignId} onChange={(event) => setCampaignId(event.target.value)}><option value="">All campaigns</option>{campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label>
          <label className="filter-select"><span className="sr-only">Filter by owner</span><select aria-label="Filter by owner" value={ownerId} onChange={(event) => setOwnerId(event.target.value)}><option value="">All owners</option>{team.map((member) => <option key={member.email} value={member.email}>{member.display_name || member.email}</option>)}</select></label>
          <label className="filter-select"><span className="sr-only">Filter by follow-up</span><select aria-label="Filter by follow-up due" value={followUpFilter} onChange={(event) => setFollowUpFilter(event.target.value)}><option value="">Any follow-up</option><option value="overdue">Overdue</option><option value="today">Due today</option><option value="upcoming">Upcoming</option><option value="none">No date set</option></select></label>
        </div>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        {view === "board" ? <div className="pipeline-board" aria-label="Lead stages">
          {stages.map((stage) => {
            const stageLeads = visible.filter((lead) => recordText(lead, "status") === stage)
            const value = stageLeads.reduce((sum, lead) => sum + Number(recordText(lead, "value") || 0), 0)
            return <section className="pipeline-column" key={stage} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const lead = leads.find((record) => record.id === event.dataTransfer.getData("text/plain")); if (lead) void moveLead(lead, stage) }}>
              <div className="pipeline-column-heading"><div><h3>{stage}</h3><span>{stageLeads.length} lead{stageLeads.length === 1 ? "" : "s"}</span></div><strong className="tabular-nums">{money(value)}</strong></div>
              <div className="pipeline-card-list">{stageLeads.map((lead) => {
                const owner = state.members.find((member) => member.email === lead.assignee)
                const campaign = campaigns.find((item) => item.id === recordText(lead, "campaign"))
                const due = recordText(lead, "followUp")
                return <article key={lead.id} className={`pipeline-lead-card ${savingId === lead.id ? "is-saving" : ""}`} draggable onDragStart={(event) => { event.dataTransfer.setData("text/plain", lead.id); event.dataTransfer.effectAllowed = "move" }}>
                  <div className="pipeline-lead-top"><span className="lead-source-pill">{recordText(lead, "source") || campaign?.data.platform as string || "Lead"}</span><span className="lead-owner-avatar" title={owner?.display_name || lead.assignee || "Unassigned"}>{(owner?.display_name || lead.assignee || "?").slice(0, 1).toUpperCase()}</span></div>
                  <button className="pipeline-lead-title" type="button" onClick={() => setSelectedId(lead.id)}>{lead.name}</button>
                  <p className="pipeline-lead-email">{recordText(lead, "email") || "No email provided"}</p>
                  <div className="pipeline-lead-meta"><span>{campaign?.name || "No campaign"}</span><strong className="tabular-nums">{money(Number(recordText(lead, "value") || 0))}</strong></div>
                  <div className="pipeline-lead-bottom"><span className={`follow-up-inline ${daysUntil(due) !== null && daysUntil(due)! < 0 ? "is-overdue" : ""}`}><CalendarClock aria-hidden="true" />{due ? dateLabel(due) : "No follow-up"}</span><span>{owner?.display_name || lead.workerName || "Unassigned"}</span></div>
                </article>
              })}{stageLeads.length === 0 ? <div className="pipeline-empty">Drop leads here</div> : null}</div>
            </section>
          })}
        </div> : <DataTable columns={columns} rows={visible} onRowClick={(lead) => setSelectedId(lead.id)} rowLabel={(lead) => `Open lead ${lead.name}`} emptyTitle="No leads match these filters" emptyDescription="Add a lead or adjust the search and filters." />}
        {visible.length === 0 && view === "board" ? <EmptyState title="No leads match these filters" description="Clear a filter or add a new lead to get started." action={<button className="button-secondary" type="button" onClick={onCreate}><Plus aria-hidden="true" /> Add lead</button>} /> : null}
      </section>
      {selectedLead ? <LeadDrawer lead={selectedLead} state={state} onClose={() => setSelectedId("")} onEdit={(lead) => { setSelectedId(""); onEdit(lead) }} onOpenClient={onOpenClient} /> : null}
      {lostLead ? <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setLostLead(null) }}>
        <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="lost-title">
          <header className={styles.modalHeader}><div><p className="page-eyebrow">PIPELINE</p><h2 id="lost-title">Why was {lostLead.name} lost?</h2></div></header>
          <form className={styles.modalBody} onSubmit={(event) => { event.preventDefault(); const lead = lostLead; const reason = [lostChoice, lostDetail.trim()].filter(Boolean).join(": "); setLostLead(null); void moveLead(lead, "Lost", reason) }}>
            <label className={styles.fieldLabel}>Reason<select value={lostChoice} onChange={(event) => setLostChoice(event.target.value)}>{LOST_REASONS.map((reason) => <option key={reason}>{reason}</option>)}</select></label>
            <label className={styles.fieldLabel}>Details (optional)<textarea rows={3} maxLength={500} value={lostDetail} onChange={(event) => setLostDetail(event.target.value)} placeholder="e.g. Budget is PKR 20k/month, our Starter is 25k" /></label>
            <footer className={styles.modalActions}><button className="button-secondary" type="button" onClick={() => setLostLead(null)}>Cancel</button><button className="button-primary" type="submit">Mark as lost</button></footer>
          </form>
        </section>
      </div> : null}
    </div>
  )
}
