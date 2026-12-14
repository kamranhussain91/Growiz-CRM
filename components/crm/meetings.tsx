"use client"

import { useEffect, useMemo, useState } from "react"
import type { FormEvent } from "react"
import { CalendarDays, ExternalLink, Plus, UsersRound, X } from "lucide-react"
import type { CrmMeeting, CrmMeetingAction, CrmMember, CrmRecord, CrmState } from "./types"
import { EmptyState, StatusBadge } from "./design-system"
import { crmAction, openTask, refreshCrm } from "./client-api"
import { formatCrmDateTime } from "./productivity-data"
import { clientLocale, dateTimeIn, wallTimeToInstant, workspaceZone } from "./display-locale"
import { showToast } from "./feedback"
import { GrowizLoading } from "./loading"
import styles from "./productivity.module.css"
import { isAdminRole, isTeamRole } from "./roles"

type MeetingDraft = {
  id?: string
  title: string
  starts_at: string
  link: string
  attendees: string[]
  agenda: string
  notes: string
  action_items: CrmMeetingAction[]
}

function initialDateTime() {
  const date = new Date()
  date.setMinutes(Math.ceil(date.getMinutes() / 30) * 30, 0, 0)
  if (date <= new Date()) date.setHours(date.getHours() + 1)
  const offset = date.getTimezoneOffset() * 60000
  return new Date(date.getTime() - offset).toISOString().slice(0, 16)
}

function blankMeeting(attendees: string[] = []): MeetingDraft {
  return { title: "", starts_at: initialDateTime(), link: "", attendees, agenda: "", notes: "", action_items: [] }
}

function isUpcoming(meeting: CrmMeeting) {
  return new Date(meeting.starts_at).getTime() >= Date.now()
}

function attendeeOptions(state: CrmState, client: CrmRecord): CrmMember[] {
  const assigned = new Set((state.assignments || []).filter((item) => item.client_id === client.id).map((item) => item.member_email))
  const members = state.members.filter((member) => Boolean(member.active) && (isAdminRole(member.role) || (isTeamRole(member.role) && (!isTeamRole(state.user.role) || assigned.has(member.email)))))
  const unique = new Map(members.map((member) => [member.email, member]))
  const contactEmail = String(client.data.email || "").toLowerCase()
  if (contactEmail && !unique.has(contactEmail)) unique.set(contactEmail, { email: contactEmail, role: "client", active: true, display_name: String(client.data.contact || "Client contact") })
  if (!unique.has(state.user.email)) unique.set(state.user.email, { email: state.user.email, role: state.user.role, active: true, display_name: state.user.display_name || state.user.email })
  return [...unique.values()]
}

export function MeetingsPanel({ client, state }: { client: CrmRecord; state: CrmState }) {
  const [draft, setDraft] = useState<MeetingDraft | null>(null)
  const [readOnly, setReadOnly] = useState(false)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [convertingAction, setConvertingAction] = useState("")
  const canManage = (["owner", "admin"].includes(state.user.role) || isTeamRole(state.user.role))
  const meetings = (state.meetings || []).filter((meeting) => meeting.client_id === client.id).sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const upcoming = meetings.filter(isUpcoming)
  const history = meetings.filter((meeting) => !isUpcoming(meeting)).sort((a, b) => b.starts_at.localeCompare(a.starts_at))
  const options = useMemo(() => attendeeOptions(state, client), [client, state])

  useEffect(() => {
    if (!draft) return
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setDraft(null) }
    document.addEventListener("keydown", closeOnEscape)
    return () => document.removeEventListener("keydown", closeOnEscape)
  }, [draft])

  function openNew() {
    setReadOnly(false)
    setError("")
    setDraft(blankMeeting([state.user.email]))
  }

  function openMeeting(meeting: CrmMeeting) {
    setReadOnly(!canManage)
    setError("")
    setDraft({ id: meeting.id, title: meeting.title, starts_at: meeting.starts_at, link: meeting.link, attendees: meeting.attendees || [], agenda: meeting.agenda, notes: meeting.notes, action_items: meeting.action_items || [] })
  }

  async function saveMeeting(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (!draft || readOnly) return
    setSaving(true)
    setError("")
    try {
      const result = await crmAction<{ ok?: boolean; id?: string }>({ action: "saveMeeting", client_id: client.id, ...draft })
      await refreshCrm()
      setDraft({ ...draft, id: result.id || draft.id })
      showToast(draft.id ? "Meeting details saved." : "Meeting scheduled.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The meeting could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  async function convertAction(action: CrmMeetingAction) {
    if (!draft?.id || !action.id) return
    setConvertingAction(action.id)
    setError("")
    try {
      const result = await crmAction<{ taskId?: string }>({ action: "meetingActionToTask", meetingId: draft.id, actionItemId: action.id })
      await refreshCrm()
      setDraft((current) => current ? { ...current, action_items: current.action_items.map((item) => item.id === action.id ? { ...item, taskId: result.taskId || item.taskId } : item) } : current)
      showToast("Meeting action converted to a task.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The action item could not be converted.")
    } finally {
      setConvertingAction("")
    }
  }

  function updateAction(id: string, patch: Partial<CrmMeetingAction>) {
    setDraft((current) => current ? { ...current, action_items: current.action_items.map((item) => item.id === id ? { ...item, ...patch } : item) } : current)
  }

  function addAction() {
    setDraft((current) => current ? { ...current, action_items: [...current.action_items, { id: window.crypto.randomUUID(), title: "", dueDate: "", assignee: "" }] } : current)
  }

  function renderMeetingList(items: CrmMeeting[], emptyTitle: string, emptyDescription: string) {
    return items.length ? <div className={styles.meetingList}>{items.map((meeting) => <article className={styles.meetingCard} key={meeting.id}>
      <div className={styles.meetingDate}><CalendarDays aria-hidden="true" /><strong>{formatCrmDateTime(meeting.starts_at)}</strong></div>
      <div className={styles.meetingCopy}><h3>{meeting.title}</h3><p>{meeting.agenda || "No agenda added."}</p><small><UsersRound aria-hidden="true" /> {meeting.attendees.length ? `${meeting.attendees.length} attendee${meeting.attendees.length === 1 ? "" : "s"}` : "No attendees selected"}</small>{meeting.link ? <a className={styles.meetingLink} href={meeting.link} target="_blank" rel="noreferrer">Join meeting <ExternalLink aria-hidden="true" /></a> : null}</div>
      <div className={styles.meetingActions}><StatusBadge status={isUpcoming(meeting) ? "Scheduled" : "Complete"} /><button className="button-secondary" type="button" onClick={() => openMeeting(meeting)}>{canManage ? "Open / edit" : "View details"}</button></div>
    </article>)}</div> : <EmptyState title={emptyTitle} description={emptyDescription} action={canManage && !meetings.length ? <button className="button-primary" type="button" onClick={openNew}><Plus aria-hidden="true" /> Schedule a meeting</button> : undefined} />
  }

  return <div className={styles.meetingsPage}>
    <div className="hub-section-heading"><div><h2>Meetings</h2><p>Plan conversations, keep notes, and turn follow-ups into assigned tasks.</p></div>{canManage ? <button className="button-primary" type="button" onClick={openNew}><Plus aria-hidden="true" /> Schedule meeting</button> : null}</div>
    {state.meetings === undefined ? <GrowizLoading kind="dialog" /> : null}
    <section className={styles.meetingSection}><div className={styles.meetingSectionHeading}><h3>Upcoming</h3><span>{upcoming.length}</span></div>{renderMeetingList(upcoming, "No upcoming meetings", canManage ? "Schedule a time to align on priorities and decisions." : "Your account team has not scheduled a meeting yet.")}</section>
    <section className={styles.meetingSection}><div className={styles.meetingSectionHeading}><h3>Meeting history</h3><span>{history.length}</span></div>{renderMeetingList(history, "No past meetings", "Completed meetings will be saved here for future reference.")}</section>

    {draft ? <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDraft(null) }}>
      <section className={`${styles.modal} ${styles.meetingModal}`} role="dialog" aria-modal="true" aria-labelledby="meeting-dialog-title">
        <header className={styles.modalHeader}><div><p className="page-eyebrow">{client.name.toUpperCase()} / MEETING</p><h2 id="meeting-dialog-title">{readOnly ? "Meeting details" : draft.id ? "Edit meeting" : "Schedule a meeting"}</h2></div><button className="icon-button" type="button" aria-label="Close meeting dialog" onClick={() => setDraft(null)}><X aria-hidden="true" /></button></header>
        {error ? <div className={`${styles.formError} ${styles.meetingError}`} role="alert"><span>{error}</span><button className="button-secondary" type="button" disabled={saving || Boolean(convertingAction)} onClick={() => void saveMeeting()}>Retry</button></div> : null}
        <form className={styles.modalBody} onSubmit={(event) => void saveMeeting(event)}>
          <label className={styles.fieldLabel}>Meeting title<input required minLength={2} maxLength={120} disabled={readOnly || saving} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="e.g. December campaign review" /></label>
          <div className={styles.formGrid}><label className={styles.fieldLabel}>Date and time<input type="datetime-local" required disabled={readOnly || saving} value={draft.starts_at} onChange={(event) => setDraft({ ...draft, starts_at: event.target.value })} />{(() => { const zone = clientLocale(client); return state.user.role !== "client" && zone.timeZone && zone.timeZone !== workspaceZone && draft.starts_at ? <small className="meeting-client-time">Client time: {dateTimeIn(zone.timeZone, wallTimeToInstant(draft.starts_at))} · {zone.label}</small> : null })()}</label><label className={styles.fieldLabel}>Meeting link<input type="url" maxLength={500} disabled={readOnly || saving} value={draft.link} onChange={(event) => setDraft({ ...draft, link: event.target.value })} placeholder="https://meet.google.com/…" /></label></div>
          <fieldset className={styles.assignmentFieldset}><legend>Attendees</legend><p>Choose the client contact and people assigned to this account.</p><div className={styles.assignmentList}>{options.map((person) => <label key={person.email}><input type="checkbox" checked={draft.attendees.includes(person.email)} disabled={readOnly || saving} onChange={(event) => setDraft({ ...draft, attendees: event.target.checked ? [...new Set([...draft.attendees, person.email])] : draft.attendees.filter((email) => email !== person.email) })} /><span><strong>{person.display_name || person.email}</strong><small>{person.email}</small></span></label>)}</div></fieldset>
          <label className={styles.fieldLabel}>Agenda<textarea rows={3} maxLength={5000} disabled={readOnly || saving} value={draft.agenda} onChange={(event) => setDraft({ ...draft, agenda: event.target.value })} placeholder="Topics, decisions, or preparation" /></label>
          <label className={styles.fieldLabel}>Notes<textarea rows={4} maxLength={10000} disabled={readOnly || saving} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} placeholder={readOnly ? "No shared notes." : "Capture key decisions and discussion notes"} /></label>
          <fieldset className={styles.assignmentFieldset}><legend>Action items</legend><p>Convert a saved action into a task for the assigned client team.</p>
            {draft.action_items.length ? <div className={styles.actionItemList}>{draft.action_items.map((action) => <div className={styles.actionItem} key={action.id}>
              <label className={styles.fieldLabel}>Action<input type="text" required minLength={2} maxLength={180} disabled={readOnly || saving || Boolean(action.taskId)} value={action.title} onChange={(event) => updateAction(action.id, { title: event.target.value })} placeholder="e.g. Share revised media plan" /></label>
              <div className={styles.actionItemFields}><label className={styles.fieldLabel}>Due date<input type="date" disabled={readOnly || saving || Boolean(action.taskId)} value={action.dueDate || ""} onChange={(event) => updateAction(action.id, { dueDate: event.target.value })} /></label><label className={styles.fieldLabel}>Assignee<select disabled={readOnly || saving || Boolean(action.taskId)} value={action.assignee || ""} onChange={(event) => updateAction(action.id, { assignee: event.target.value })}><option value="">Unassigned</option>{options.filter((person) => isTeamRole(person.role) || isAdminRole(person.role)).map((person) => <option key={person.email} value={person.email}>{person.display_name || person.email}</option>)}</select></label></div>
              {action.taskId ? <button className="button-secondary" type="button" onClick={() => openTask(action.taskId!)}>Open linked task</button> : canManage && draft.id ? <button className="button-secondary" type="button" disabled={Boolean(convertingAction) || action.title.trim().length < 2} onClick={() => void convertAction(action)}>{convertingAction === action.id ? "Converting…" : "Convert to task"}</button> : null}
              {!readOnly && !action.taskId ? <button className={styles.removeAction} type="button" aria-label={`Remove action item ${action.title || "new item"}`} onClick={() => setDraft({ ...draft, action_items: draft.action_items.filter((item) => item.id !== action.id) })}>Remove</button> : null}
            </div>)}</div> : <p className={styles.helperText}>No action items yet.</p>}
            {!readOnly && draft.action_items.length < 20 ? <button className="button-secondary" type="button" onClick={addAction}><Plus aria-hidden="true" /> Add action item</button> : null}
          </fieldset>
          <footer className={styles.modalActions}><button className="button-secondary" type="button" onClick={() => setDraft(null)}>Close</button>{!readOnly ? <button className="button-primary" type="submit" disabled={saving || Boolean(convertingAction)}>{saving ? "Saving…" : draft.id ? "Save meeting" : "Schedule meeting"}</button> : draft.link ? <a className="button-primary" href={draft.link} target="_blank" rel="noreferrer">Open meeting link <ExternalLink aria-hidden="true" /></a> : null}</footer>
        </form>
      </section>
    </div> : null}
  </div>
}
