"use client"

import { monthYearLabel } from "./display-locale"

import { useEffect, useMemo, useState } from "react"
import type { DragEvent } from "react"
import useSWR from "swr"
import { GrowizLoading } from "./loading"
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, FileText, List, LockKeyhole, MessageSquare, Paperclip, Plus, Search, ShieldAlert, Trash2, UserRound } from "lucide-react"
import { CrmRecord, CrmState, recordText } from "./types"
import { crmAction, refreshCrm } from "./client-api"
import { uploadGrowizFile } from "./file-upload"
import { daysFromToday } from "./productivity-data"
import { assigneeLabel, isAssignableRole, isTeamRole, roleLabel } from "./roles"
import { deleteCrmRecord } from "./delete-record"
import { assignableMembers, canDeleteTask, coAssignees, isOnTask, taskPeopleLabel, taskPeopleNames } from "./task-people"
import { CoAssigneePicker } from "./task-people-picker"
import { DataTable, DataTableColumn, DueBadge, EmptyState, PageHeader, StatCard, StatusBadge } from "./design-system"
import { confirmAction } from "./confirm-dialog"

type TasksPageProps = {
  state: CrmState
  onCreate: () => void
  onEdit: (record: CrmRecord) => void
}
type TaskStatus = "Pending" | "In progress" | "In review" | "Complete"
type ThreadMessage = { id: string; role: string; author: string; body: string; created: number; visibility?: "client" | "internal" }
type ThreadResponse = { messages: ThreadMessage[]; unread: number; latest: number }
type Attachment = { id: string; name: string; type: string; size: number; visibility?: "client" | "internal"; uploadedAt?: number; uploader?: string }
type TaskActivity = { id?: string; text?: string; actor?: string; created?: number }

const statuses: TaskStatus[] = ["Pending", "In progress", "In review", "Complete"]
const priorities = ["Low", "Medium", "High", "Urgent"]
const threadFetcher = async (url: string): Promise<ThreadResponse> => {
  const response = await fetch(url, { cache: "no-store" })
  const data = await response.json() as ThreadResponse & { error?: string }
  if (!response.ok) throw new Error(data.error || "The conversation could not be loaded.")
  return data
}

function dueDate(task: CrmRecord) {
  return recordText(task, "dueDate") || recordText(task, "date")
}

function isComplete(task: CrmRecord) {
  return ["complete", "completed", "done"].includes(recordText(task, "status").toLowerCase())
}

function daysUntil(value: string) {
  return daysFromToday(value)
}

function taskOrder(left: CrmRecord, right: CrmRecord) {
  const leftDays = daysUntil(dueDate(left)) ?? Infinity
  const rightDays = daysUntil(dueDate(right)) ?? Infinity
  if (!isComplete(left) && leftDays < 0 && (isComplete(right) || rightDays >= 0)) return -1
  if (!isComplete(right) && rightDays < 0 && (isComplete(left) || leftDays >= 0)) return 1
  return leftDays - rightDays
}

function initials(value: string) {
  return value.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?"
}

function TaskCard({ task, onOpen, onDragStart, selected = false, onSelect, onDelete }: { task: CrmRecord; onOpen: () => void; onDragStart?: (event: DragEvent<HTMLElement>) => void; selected?: boolean; onSelect?: (selected: boolean) => void; onDelete?: () => void }) {
  const due = dueDate(task)
  const people = taskPeopleNames(task)
  const complete = isComplete(task)
  return <article className={`task-card ${selected ? "is-selected" : ""}`} draggable={Boolean(onDragStart)} onDragStart={onDragStart}>
    <div className="task-card-top"><span className="task-card-labels">{onSelect ? <label className="task-card-select"><input type="checkbox" checked={selected} onChange={(event) => onSelect(event.target.checked)} aria-label={`Select ${task.name}`} /></label> : null}<StatusBadge status={recordText(task, "priority") || "Normal"} className={`priority-badge priority-${(recordText(task, "priority") || "Normal").toLowerCase()}`} />{task.data.needsAttention === true ? <StatusBadge status="Needs attention" /> : null}{task.data.visibility === "internal" ? <span className="task-internal-badge">Internal</span> : null}</span><span className="task-card-owner" title={people.length ? people.join(", ") : "Unassigned"}><UserRound aria-hidden="true" />{people.length ? <span className="task-card-people">{people.slice(0, 3).map((person, index) => <span key={person + index} className="task-card-person">{initials(person)}</span>)}{people.length > 3 ? <span className="task-card-person is-more">+{people.length - 3}</span> : null}</span> : initials("Unassigned")}</span></div>
    <button className="task-card-title" type="button" onClick={onOpen}>{task.name}</button>
    <div className="task-card-client">{task.clientName || "Workspace task"}</div>
    <div className="task-card-meta"><DueBadge due={due} complete={complete} /><span>{recordText(task, "type") || "Task"}</span></div>
    {recordText(task, "notes") ? <p className="task-card-notes">{recordText(task, "notes")}</p> : null}
    <div className="task-card-footer"><button className="task-card-open" type="button" onClick={onOpen}><MessageSquare aria-hidden="true" /> Open task</button>{onDelete ? <button className="task-card-delete" type="button" aria-label={`Delete ${task.name}`} title="Delete task" onClick={onDelete}><Trash2 aria-hidden="true" /></button> : null}</div>
  </article>
}

function TaskDrawer({ task, state, onClose, onEdit }: { task: CrmRecord; state: CrmState; onClose: () => void; onEdit: (task: CrmRecord) => void }) {
  const [visibility, setVisibility] = useState<"client" | "internal">(task.data.visibility === "internal" ? "internal" : "client")
  const [draft, setDraft] = useState("")
  const [changeReason, setChangeReason] = useState("")
  const [concernReason, setConcernReason] = useState("")
  const [showChangeForm, setShowChangeForm] = useState(false)
  const [showConcernForm, setShowConcernForm] = useState(false)
  const [fileProgress, setFileProgress] = useState("")
  const [timeHours, setTimeHours] = useState("")
  const [timeMinutes, setTimeMinutes] = useState("")
  const [timeNote, setTimeNote] = useState("")
  const [submitFiles, setSubmitFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const isAdmin = state.user.role === "owner" || state.user.role === "admin"
  const isClient = state.user.role === "client"
  const canTeamMove = isAdmin || isTeamRole(state.user.role)
  const activeVisibility = isClient ? "client" : visibility
  const threadKey = `/api?route=crm&task=${encodeURIComponent(task.id)}&visibility=${activeVisibility}`
  const { data: thread, error: threadError, isLoading, mutate } = useSWR<ThreadResponse>(threadKey, threadFetcher, { refreshInterval: 15000, revalidateOnFocus: true })
  const taskAttachments = Array.isArray(task.data.attachments) ? task.data.attachments as Attachment[] : []
  // Task files are shared with everyone on the task, admins and the task's client; the server only sends them to those people.
  const visibleAttachments = taskAttachments
  const canUseFiles = isAdmin || isClient || isOnTask(task, state.user.email)
  const activities = Array.isArray(task.data.activity) ? task.data.activity as TaskActivity[] : []
  const due = dueDate(task)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose() }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [onClose])

  async function updateTask(payload: Record<string, unknown>) {
    setBusy(true)
    setError("")
    try {
      await crmAction(payload)
      await refreshCrm()
      await mutate()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The task could not be updated.")
    } finally {
      setBusy(false)
    }
  }

  async function moveStatus(status: TaskStatus, changeReasonValue = "") {
    if (status === "Complete" && !isAdmin && !isClient) return
    const data = { ...task.data, status, ...(changeReasonValue ? { changeReason: changeReasonValue } : {}) }
    await updateTask({ id: task.id, version: task.version, name: task.name, assignee: task.assignee || "", data })
    setChangeReason("")
    setShowChangeForm(false)
  }

  async function changePriority(priority: string) {
    if (!isAdmin || priority === recordText(task, "priority")) return
    await updateTask({ id: task.id, version: task.version, name: task.name, assignee: task.assignee || "", data: { ...task.data, priority } })
  }

  async function sendMessage() {
    const text = draft.trim()
    if (!text || busy) return
    setBusy(true)
    setError("")
    try {
      await crmAction({ action: "message", id: task.id, messageId: crypto.randomUUID(), text, visibility: activeVisibility })
      setDraft("")
      await mutate()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Your message could not be sent.")
    } finally {
      setBusy(false)
    }
  }

  async function markRead() {
    setError("")
    try {
      await crmAction({ action: "markRead", id: task.id, visibility: activeVisibility })
      await mutate()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Messages could not be marked as read.")
    }
  }

  async function uploadFile(file?: File) {
    if (!file) return
    setBusy(true)
    setError("")
    try {
      await uploadGrowizFile(file, { target: "task", recordId: task.id, kind: "task", visibility: "client" })
      await refreshCrm()
      await mutate()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The file could not be uploaded.")
    } finally {
      setBusy(false)
    }
  }

  async function uploadTaskFiles(list: FileList | File[] | null) {
    const chosen = Array.from(list || [])
    if (!chosen.length) return
    setBusy(true)
    setError("")
    const failures: string[] = []
    for (const [index, file] of chosen.entries()) {
      setFileProgress(`Uploading ${index + 1} of ${chosen.length}: ${file.name}`)
      try {
        await uploadGrowizFile(file, { target: "task", recordId: task.id, kind: "task", visibility: "client" })
      } catch (cause) {
        failures.push(`${file.name}: ${cause instanceof Error ? cause.message : "upload failed"}`)
      }
    }
    setFileProgress("")
    try { await refreshCrm(); await mutate() } catch { /* the list refreshes on the next poll */ }
    if (failures.length) setError(failures.join(" · "))
    setBusy(false)
  }

  const isAssignee = isOnTask(task, state.user.email)
  const [editingPeople, setEditingPeople] = useState(false)
  const [leadDraft, setLeadDraft] = useState("")
  const [coDraft, setCoDraft] = useState<string[]>([])
  const peopleOptions = useMemo(() => assignableMembers(state, task.client || ""), [state, task.client])
  async function savePeople() {
    await updateTask({ id: task.id, version: task.version, name: task.name, client: task.client, assignee: leadDraft, coAssignees: leadDraft ? coDraft.filter((email) => email !== leadDraft) : [], data: task.data })
    setEditingPeople(false)
  }
  const timeLogs = Array.isArray(task.data.timeLogs) ? task.data.timeLogs as Array<{ id: string; name?: string; minutes: number; date?: string; note?: string }> : []
  const totalMinutes = timeLogs.reduce((sum, entry) => sum + Number(entry.minutes || 0), 0)
  const canLogTime = isAdmin || (isTeamRole(state.user.role) && isAssignee)
  const canSubmitForReview = isTeamRole(state.user.role) && isAssignee && ["Pending", "In progress"].includes(recordText(task, "status"))

  async function logTime() {
    const minutes = Math.round(Number(timeHours || 0) * 60 + Number(timeMinutes || 0))
    if (!minutes) { setError("Enter the time you spent."); return }
    await updateTask({ action: "logTime", id: task.id, version: task.version, minutes, note: timeNote.trim() })
    setTimeHours(""); setTimeMinutes(""); setTimeNote("")
  }

  /** One step for the assignee: upload the finished files, then send the task for approval. */
  async function submitForReview() {
    // Change status first: file uploads bump the task version, which would make a later status save conflict.
    const files = submitFiles
    await moveStatus("In review")
    setSubmitFiles([])
    if (files.length) await uploadTaskFiles(files)
  }

  async function raiseConcern() {
    const reason = concernReason.trim()
    if (!reason) return
    await updateTask({ action: "concern", id: task.id, reason })
    setConcernReason("")
    setShowConcernForm(false)
  }

  const statusActions = canTeamMove ? <div className="task-status-stepper" aria-label="Task status">
    {statuses.map((status, index) => <button key={status} type="button" disabled={busy || (!isAdmin && status === "Complete")} aria-current={recordText(task, "status") === status ? "step" : undefined} className={statuses.indexOf(recordText(task, "status") as TaskStatus) >= index ? "is-reached" : ""} onClick={() => void moveStatus(status)}><span>{index + 1}</span>{status}</button>)}
    {isComplete(task) ? <button className="button-secondary task-reopen" type="button" disabled={busy} onClick={() => void moveStatus("In progress")}>Reopen task</button> : null}
  </div> : null

  return <div className="drawer-layer task-drawer-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <aside className="entity-drawer task-drawer" role="dialog" aria-modal="true" aria-labelledby="task-drawer-title">
      <div className="entity-drawer-header"><div><p className="page-eyebrow">TASK / {task.clientName || "WORKSPACE"}</p><h2 id="task-drawer-title">{task.name}</h2></div><button className="icon-button" type="button" aria-label="Close task" onClick={onClose}>×</button></div>
      <div className="entity-drawer-status"><StatusBadge status={recordText(task, "status")} />{task.data.visibility === "internal" && !isClient ? <span className="task-internal-badge">Internal</span> : null}{due ? <DueBadge due={due} complete={isComplete(task)} /> : null}<StatusBadge status={recordText(task, "priority") || "Normal"} className={`priority-badge priority-${(recordText(task, "priority") || "Normal").toLowerCase()}`} />{recordText(task, "requestedByRole") === "client" ? <StatusBadge status="Client request" /> : null}</div>
      {statusActions}
      <div className="task-drawer-content">
        <section className="task-details-panel"><div className="task-panel-heading"><div><h3>Task details</h3><p>Owner, schedule, priority, and context.</p></div>{isAdmin || canDeleteTask(task, state) ? <span className="task-admin-actions">{isAdmin ? <button className="button-secondary" type="button" onClick={() => onEdit(task)}>Edit details</button> : null}<button className="finance-danger-button" type="button" disabled={busy} onClick={() => void deleteCrmRecord(task).then((deleted) => { if (deleted) onClose() }).catch((cause) => setError(cause instanceof Error ? cause.message : "The task could not be deleted."))}><Trash2 aria-hidden="true" /> Delete task</button></span> : null}</div>
          <dl className="drawer-fields task-details-fields"><div><dt>Client</dt><dd>{task.clientName || "—"}</dd></div>{!isClient ? <div><dt>Client can see</dt><dd className="task-visibility-field">{task.data.visibility === "internal" ? "No · internal only" : "Yes"}{isAdmin ? <button className="button-secondary" type="button" disabled={busy} onClick={() => void updateTask({ id: task.id, version: task.version, name: task.name, client: task.client, assignee: task.assignee || "", data: { ...task.data, visibility: task.data.visibility === "internal" ? "" : "internal" } })}>{task.data.visibility === "internal" ? "Share with client" : "Make internal"}</button> : null}</dd></div> : null}<div className="task-people-field"><dt>Assigned to</dt><dd>{editingPeople ? <div className="task-people-editor">
            <label>Lead<select value={leadDraft} onChange={(event) => { setLeadDraft(event.target.value); setCoDraft((current) => current.filter((email) => email !== event.target.value)) }}><option value="">Unassigned (admins only)</option>{peopleOptions.map((member) => <option key={member.email} value={member.email}>{assigneeLabel(member)}</option>)}</select></label>
            {leadDraft ? <><span className="task-people-editor-label">Also working on this</span><CoAssigneePicker options={peopleOptions} lead={leadDraft} value={coDraft} onChange={setCoDraft} /></> : null}
            <div className="task-people-editor-actions"><button className="button-secondary" type="button" disabled={busy} onClick={() => setEditingPeople(false)}>Cancel</button><button className="button-primary" type="button" disabled={busy} onClick={() => void savePeople()}>{busy ? "Saving…" : "Save"}</button></div>
          </div> : <><span className="task-people-names">{taskPeopleNames(task, state).length ? taskPeopleNames(task, state).map((person, index) => <span key={person + index} className={index === 0 ? "is-lead" : ""}>{person}{index === 0 && coAssignees(task).length ? <small> · lead</small> : null}</span>) : "Unassigned"}</span>{isAdmin ? <button className="task-people-edit" type="button" onClick={() => { setLeadDraft(task.assignee || ""); setCoDraft(coAssignees(task)); setEditingPeople(true) }}>Change</button> : null}</>}{!task.assignee && isAdmin ? <small className="task-unassigned-hint">{recordText(task, "requestedByRole") === "client" ? "Client request: assign it to a team member to start work." : "Only admins can see this task until it is assigned."}</small> : null}</dd></div><div><dt>Start date</dt><dd>{recordText(task, "startDate") || "Not set"}</dd></div><div><dt>Due date</dt><dd>{due || "No deadline"}</dd></div><div><dt>Priority</dt><dd>{isAdmin ? <label className="task-priority-select"><span className="sr-only">Change task priority</span><select aria-label="Change task priority" value={recordText(task, "priority")} disabled={busy} onChange={(event) => void changePriority(event.target.value)}><option value="">Normal</option>{priorities.map((item) => <option key={item} value={item}>{item}</option>)}</select></label> : recordText(task, "priority") || "Normal"}</dd></div><div><dt>Task type</dt><dd>{recordText(task, "type") || "General"}</dd></div></dl>
          <div className="task-description"><span>Description</span><p>{recordText(task, "notes") || "No task description provided."}</p></div><section className="task-files" aria-label="Task files">
            <div className="task-files-heading"><span>Files ({taskAttachments.length}) · shared with everyone on the task, admins{task.data.visibility === "internal" ? " (internal only)" : " and client"}</span><div className="task-files-actions">{canUseFiles ? <label className="button-secondary attach-control"><Paperclip aria-hidden="true" /> Upload files<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain,video/mp4,video/webm" disabled={busy} onChange={(event) => { void uploadTaskFiles(event.target.files); event.currentTarget.value = "" }} /></label> : null}</div></div>
            {fileProgress ? <p className="muted-copy" role="status">{fileProgress}</p> : null}
            {taskAttachments.length ? <ul className="task-file-list">{[...taskAttachments].sort((a, b) => Number(b.uploadedAt || 0) - Number(a.uploadedAt || 0)).map((file) => <li key={file.id}><FileText aria-hidden="true" /><a href={`/api/growiz/files?task=${encodeURIComponent(task.id)}&file=${encodeURIComponent(file.id)}`} target="_blank" rel="noreferrer"><strong>{file.name}</strong><small>{(file.size / 1024 / 1024 >= 1 ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`)}{file.uploader ? ` · ${file.uploader}` : ""}{file.uploadedAt ? ` · ${new Date(file.uploadedAt).toLocaleDateString()}` : ""}</small></a>{file.visibility === "internal" ? <span className="task-file-tag">Internal</span> : null}</li>)}</ul> : <p className="muted-copy">{canUseFiles ? "No files yet. Upload briefs, references or finished work here." : "Files are shared with the task assignee, admins and the client."}</p>}
          </section>
          {canSubmitForReview ? <section className="task-submit-review" aria-label="Submit for review">
            <strong>Ready for approval?</strong>
            <p>Attach your finished files and send the task to an admin or the client to approve.</p>
            <div className="task-submit-row"><label className="button-secondary attach-control"><Paperclip aria-hidden="true" /> {submitFiles.length ? `${submitFiles.length} file${submitFiles.length === 1 ? "" : "s"} selected` : "Add final files"}<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain,video/mp4,video/webm" disabled={busy} onChange={(event) => { setSubmitFiles(Array.from(event.target.files || [])); event.currentTarget.value = "" }} /></label><button className="button-primary" type="button" disabled={busy} onClick={() => void submitForReview()}>{busy ? "Submitting…" : "Submit for review"}</button></div>
          </section> : null}
          <section className="task-time" aria-label="Time spent">
            <div className="task-files-heading"><span>Time spent · {Math.floor(totalMinutes / 60)}h {totalMinutes % 60}m</span></div>
            {canLogTime ? <div className="task-time-form"><label><span className="sr-only">Hours</span><input type="number" min="0" max="24" step="1" inputMode="numeric" placeholder="h" value={timeHours} onChange={(event) => setTimeHours(event.target.value)} /></label><label><span className="sr-only">Minutes</span><input type="number" min="0" max="59" step="5" inputMode="numeric" placeholder="min" value={timeMinutes} onChange={(event) => setTimeMinutes(event.target.value)} /></label><label className="task-time-note"><span className="sr-only">What did you work on?</span><input type="text" maxLength={300} placeholder="What did you work on? (optional)" value={timeNote} onChange={(event) => setTimeNote(event.target.value)} /></label><button className="button-secondary" type="button" disabled={busy} onClick={() => void logTime()}>Log time</button></div> : null}
            {timeLogs.length ? <ul className="task-time-list">{[...timeLogs].reverse().slice(0, 8).map((entry) => <li key={entry.id}><b>{Math.floor(entry.minutes / 60) ? `${Math.floor(entry.minutes / 60)}h ` : ""}{entry.minutes % 60 ? `${entry.minutes % 60}m` : ""}</b><span>{entry.name || "Team"}{entry.note ? ` · ${entry.note}` : ""}</span><small>{entry.date}</small></li>)}</ul> : <p className="muted-copy">No time logged yet.</p>}
          </section>
          {recordText(task, "changeReason") ? <div className="task-feedback"><strong>Requested changes</strong><p>{recordText(task, "changeReason")}</p></div> : null}
          {task.data.needsAttention === true ? <div className="task-feedback task-concern-flag"><strong>Needs attention</strong><p>{String(task.data.attentionReason || "A teammate raised a concern.")}</p>{isAdmin ? <button className="button-secondary" type="button" disabled={busy} onClick={() => void crmAction({ action: "resolveConcern", id: task.id }).then(refreshCrm).catch((cause) => setError(cause instanceof Error ? cause.message : "The concern could not be resolved."))}>Resolve concern</button> : null}</div> : null}
          {recordText(task, "completedOn") ? <div className="task-completed-note">Completed {recordText(task, "completedOn")}{recordText(task, "approvedBy") ? ` · approved by ${recordText(task, "approvedBy")}` : ""}</div> : null}
          {(isClient || isAdmin) && recordText(task, "status") === "In review" ? <div className="client-review-actions"><p>{isAdmin ? `${task.workerName || task.assignee || "The team"} submitted this work for review. Approve it to count it as a completed task, or send it back with changes.` : "Review the submitted work and approve it or request a change."}</p><button className="button-primary" type="button" disabled={busy} onClick={() => void moveStatus("Complete")}>Approve and complete</button><button className="button-secondary" type="button" disabled={busy} onClick={() => setShowChangeForm((value) => !value)}>Request changes</button>{showChangeForm ? <div className="inline-form"><label htmlFor="task-change-reason">What needs to change?</label><textarea id="task-change-reason" maxLength={2000} value={changeReason} onChange={(event) => setChangeReason(event.target.value)} /><button className="button-primary" type="button" disabled={!changeReason.trim() || busy} onClick={() => void moveStatus("In progress", changeReason.trim())}>Send request</button></div> : null}</div> : null}
          {!isAdmin && !isClient && !canSubmitForReview ? <div className="task-team-note">Upload your file, then move the task to <strong>In review</strong>. It counts as complete once an admin or the client approves it.</div> : null}
          {state.user.role !== "owner" && state.user.role !== "admin" ? <button className="task-concern-button" type="button" onClick={() => setShowConcernForm((value) => !value)}><ShieldAlert aria-hidden="true" /> Raise a concern</button> : null}
          {showConcernForm ? <div className="inline-form"><label htmlFor="task-concern-reason">What needs attention?</label><textarea id="task-concern-reason" maxLength={2000} value={concernReason} onChange={(event) => setConcernReason(event.target.value)} /><button className="button-secondary" type="button" disabled={!concernReason.trim() || busy} onClick={() => void raiseConcern()}>Send to workspace</button></div> : null}
        </section>
        <section className="task-conversation-panel"><div className="task-panel-heading"><div><h3>Conversation</h3><p>Keep client updates and internal notes in the right place.</p></div></div>
          <div className="thread-tabs" role="tablist" aria-label="Conversation visibility"><button type="button" role="tab" aria-selected={activeVisibility === "client"} onClick={() => setVisibility("client")}>{task.data.visibility === "internal" ? "Updates" : "Client-visible"}</button>{!isClient ? <button type="button" role="tab" aria-selected={activeVisibility === "internal"} onClick={() => setVisibility("internal")}><LockKeyhole aria-hidden="true" /> Internal notes</button> : null}</div>
          {thread?.unread ? <button className="new-messages-pill" type="button" onClick={() => void markRead()}>{thread.unread} new message{thread.unread === 1 ? "" : "s"} · Mark as read</button> : null}
          <div className="task-messages" aria-live="polite" aria-busy={isLoading}>{isLoading && !thread ? <GrowizLoading kind="thread" layout="rows" /> : threadError ? <div className="inline-error" role="alert">{threadError.message}</div> : thread?.messages.length ? thread.messages.map((message) => <article className={`task-message ${message.role === "system" ? "is-system" : message.visibility === "internal" ? "is-internal" : ""}`} key={message.id}><div className="task-message-meta"><strong>{message.role === "system" ? "Workspace activity" : message.author}</strong><span>{message.role === "system" ? "Update" : message.role}</span><time>{new Date(message.created).toLocaleString()}</time></div><p>{message.body}</p></article>) : <EmptyState title="No messages yet" description="Start the conversation with a short update." />}</div>
          {visibleAttachments.length ? <div className="task-attachments" aria-label="Shared files">{visibleAttachments.map((file) => {
            const url = `/api/growiz/files?task=${encodeURIComponent(task.id)}&file=${encodeURIComponent(file.id)}`
            return <a className="task-attachment" key={file.id} href={url} target="_blank" rel="noreferrer">{file.type.startsWith("image/") ? <img src={url} alt={`Attachment: ${file.name}`} loading="lazy" /> : <FileText aria-hidden="true" />}<span><strong>{file.name}</strong><small>{(file.size / 1024).toFixed(0)} KB</small></span></a>
          })}</div> : null}
          <div className="task-composer"><label className="sr-only" htmlFor="task-message-draft">Write a message</label><textarea id="task-message-draft" maxLength={4000} placeholder={activeVisibility === "internal" ? "Add an internal note" : "Write a client-visible update"} value={draft} onChange={(event) => setDraft(event.target.value)} /><div className="task-composer-actions">{canUseFiles ? <label className="button-secondary attach-control"><Paperclip aria-hidden="true" /> Attach file<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain" disabled={busy} onChange={(event) => { void uploadFile(event.target.files?.[0]); event.currentTarget.value = "" }} /></label> : <span />}<button className="button-primary" type="button" disabled={!draft.trim() || busy} onClick={() => void sendMessage()}>{busy ? "Sending…" : "Send message"}</button></div></div>
          {error ? <p className="inline-error" role="alert">{error}</p> : null}
        </section>
      </div>
      <section className="task-activity-panel"><h3>Activity timeline</h3>{activities.length ? <ol className="activity-timeline">{[...activities].reverse().map((item, index) => <li key={item.id || `${item.created}-${index}`}><span className="timeline-dot" /><div><p>{item.text || "Task updated"}</p><small>{item.actor || "Workspace"} · {item.created ? new Date(item.created).toLocaleString() : ""}</small></div></li>)}</ol> : <p className="muted-copy">Task changes will appear here.</p>}</section>
    </aside>
  </div>
}

/** Owner/admin "My tasks": a quick read of the work on your own plate. */
function MyTaskSummary({ tasks }: { tasks: CrmRecord[] }) {
  const open = tasks.filter((task) => !isComplete(task))
  const overdueCount = open.filter((task) => (daysUntil(dueDate(task)) ?? Infinity) < 0).length
  const weekCount = open.filter((task) => { const days = daysUntil(dueDate(task)); return days !== null && days >= 0 && days <= 7 }).length
  const reviewCount = tasks.filter((task) => recordText(task, "status") === "In review").length
  const items = [["My open tasks", open.length, ""], ["Overdue", overdueCount, overdueCount ? "is-danger" : ""], ["Due this week", weekCount, weekCount ? "is-warning" : ""], ["Waiting in review", reviewCount, ""]] as const
  return <div className="my-task-summary" aria-label="My task summary">{items.map(([label, value, tone]) => <div key={label} className={tone}><span>{label}</span><strong>{value}</strong></div>)}</div>
}

export function TasksPage({ state, onCreate, onEdit }: TasksPageProps) {
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [clientId, setClientId] = useState("")
  const [assignee, setAssignee] = useState("")
  const [priority, setPriority] = useState("")
  const [dueFilter, setDueFilter] = useState("")
  const [view, setView] = useState<"board" | "list" | "calendar" | "mine" | "workload">("board")
  // Team roles see their own deadlines on the calendar by default.
  const [calendarMine, setCalendarMine] = useState(false)
  const [groupBy, setGroupBy] = useState<"client" | "status">("client")
  const [selectedId, setSelectedId] = useState("")
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([])
  const [bulkStatus, setBulkStatus] = useState("")
  const [bulkAssignee, setBulkAssignee] = useState("")
  const [bulkDueDate, setBulkDueDate] = useState("")
  const [bulkPriority, setBulkPriority] = useState("")
  const [month, setMonth] = useState(() => { const today = new Date(); return new Date(today.getFullYear(), today.getMonth(), 1) })
  const [error, setError] = useState("")
  const isAdmin = state.user.role === "owner" || state.user.role === "admin"
  const tasks = useMemo(() => state.records.filter((record) => record.kind === "task"), [state.records])
  const clients = useMemo(() => state.records.filter((record) => record.kind === "client"), [state.records])
  const activeMembers = useMemo(() => state.members.filter((member) => member.active && isAssignableRole(member.role)), [state.members])
  const selectedTask = tasks.find((task) => task.id === selectedId) || null
  const overdue = tasks.filter((task) => !isComplete(task) && (daysUntil(dueDate(task)) ?? Infinity) < 0)
  const filtered = useMemo(() => tasks.filter((task) => {
    const date = dueDate(task)
    const days = daysUntil(date)
    const clientMatches = !clientId || task.client === clientId
    const assigneeMatches = !assignee || view === "mine" || isOnTask(task, assignee)
    const priorityMatches = !priority || recordText(task, "priority") === priority
    const dueMatches = !dueFilter || (dueFilter === "overdue" ? days !== null && days < 0 && !isComplete(task) : dueFilter === "today" ? days === 0 && !isComplete(task) : dueFilter === "week" ? days !== null && days >= 0 && days <= 7 && !isComplete(task) : days === null)
    const text = `${task.name} ${task.clientName || ""} ${task.workerName || task.assignee || ""} ${recordText(task, "notes")}`.toLowerCase()
    return (!status || recordText(task, "status") === status) && clientMatches && assigneeMatches && priorityMatches && dueMatches && text.includes(query.trim().toLowerCase()) && (view !== "mine" || isOnTask(task, state.user.email))
  }).sort(taskOrder), [assignee, clientId, dueFilter, priority, query, state.user.email, status, tasks, view])

  useEffect(() => {
    const pending = window.GROWIZ_TASK_TO_OPEN
    if (!pending) return
    window.GROWIZ_TASK_TO_OPEN = ""
    if (tasks.some((task) => task.id === pending)) setSelectedId(pending)
  }, [tasks])

  async function moveTask(task: CrmRecord, nextStatus: string) {
    if (nextStatus === "Complete" && !isAdmin) return
    if (recordText(task, "status") === nextStatus) return
    setError("")
    try {
      await crmAction({ id: task.id, version: task.version, name: task.name, assignee: task.assignee || "", data: { ...task.data, status: nextStatus } })
      await refreshCrm()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The task status could not be updated.")
    }
  }

  async function applyReassign(task: CrmRecord, email: string) {
    setError("")
    try {
      await crmAction({ id: task.id, version: task.version, name: task.name, client: task.client, assignee: email, data: task.data })
      await refreshCrm()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The task could not be reassigned.")
    }
  }

  async function applyBulkUpdate(patch: (task: CrmRecord) => Record<string, unknown>, assigneeValue?: string) {
    const selected = tasks.filter((task) => selectedTaskIds.includes(task.id))
    if (!selected.length) return
    setError("")
    try {
      await Promise.all(selected.map((task) => crmAction({
        id: task.id,
        version: task.version,
        name: task.name,
        assignee: assigneeValue ?? task.assignee ?? "",
        data: { ...task.data, ...patch(task) },
      })))
      setSelectedTaskIds([])
      await refreshCrm()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Some selected tasks could not be updated.")
      await refreshCrm()
    }
  }

  async function removeTask(task: CrmRecord) {
    setError("")
    try { await deleteCrmRecord(task) } catch (cause) { setError(cause instanceof Error ? cause.message : "The task could not be deleted.") }
  }

  async function deleteSelected() {
    const selected = tasks.filter((task) => selectedTaskIds.includes(task.id) && canDeleteTask(task, state))
    if (!selected.length || !await confirmAction({ title: `Delete ${selected.length} task${selected.length === 1 ? "" : "s"}?`, message: "Their conversation, files list and time log are removed too. This cannot be undone.", confirmLabel: `Delete ${selected.length} task${selected.length === 1 ? "" : "s"}` })) return
    setError("")
    const results = await Promise.allSettled(selected.map((task) => crmAction({ action: "deleteRecord", id: task.id, version: task.version })))
    const failed = results.filter((result) => result.status === "rejected").length
    setSelectedTaskIds([])
    await refreshCrm()
    if (failed) setError(`${failed} task${failed === 1 ? "" : "s"} could not be deleted. Refresh and try again.`)
  }

  function toggleTaskSelection(taskId: string, selected: boolean) {
    setSelectedTaskIds((current) => selected ? Array.from(new Set([...current, taskId])) : current.filter((id) => id !== taskId))
  }

  const columns: DataTableColumn<CrmRecord>[] = [
    { key: "task", label: "Task", value: (task) => task.name, render: (task) => <span className="table-record-name"><strong>{task.name}</strong><small>{recordText(task, "type") || "General task"}{task.data.visibility === "internal" ? " · Internal" : ""}</small></span> },
    { key: "client", label: "Client", value: (task) => task.clientName || "", render: (task) => task.clientName || "—" },
    { key: "assignee", label: "Assigned to", value: (task) => taskPeopleLabel(task, state), render: (task) => taskPeopleLabel(task, state) },
    { key: "due", label: "Due", value: (task) => dueDate(task), render: (task) => <DueBadge due={dueDate(task)} complete={isComplete(task)} /> },
    { key: "priority", label: "Priority", value: (task) => recordText(task, "priority"), render: (task) => <StatusBadge status={recordText(task, "priority") || "Normal"} className={`priority-badge priority-${(recordText(task, "priority") || "Normal").toLowerCase()}`} /> },
    { key: "status", label: "Status", value: (task) => recordText(task, "status"), render: (task) => <StatusBadge status={recordText(task, "status")} /> },
  ]
  const viewButtons: Array<{ id: "board" | "list" | "calendar" | "mine" | "workload"; label: string; icon: typeof List }> = [{ id: "list", label: "List", icon: List }, { id: "board", label: "Board", icon: Clock3 }, { id: "calendar", label: "Calendar", icon: CalendarDays }, { id: "mine", label: "My tasks", icon: UserRound }, ...(isAdmin ? [{ id: "workload" as const, label: "Workload", icon: UserRound }] : [])]

  const monthKey = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`
  const calendarTasks = calendarMine ? filtered.filter((task) => isOnTask(task, state.user.email)) : filtered
  const agenda = view === "calendar" ? calendarTasks.filter((task) => dueDate(task).startsWith(`${monthKey}-`)).sort((a, b) => dueDate(a).localeCompare(dueDate(b))) : []
  const firstDay = new Date(month.getFullYear(), month.getMonth(), 1)
  const calendarStart = new Date(firstDay)
  calendarStart.setDate(firstDay.getDate() - firstDay.getDay())
  const calendarDays = Array.from({ length: 42 }, (_, index) => { const date = new Date(calendarStart); date.setDate(calendarStart.getDate() + index); return date })

  return <div className="overview-page workflow-page tasks-page">
    <PageHeader eyebrow="GROWIZ MEDIA / DELIVERY" title="Tasks" description="Plan deadlines, move work through review, and keep client conversations together." actions={isAdmin || state.user.role === "client" || isTeamRole(state.user.role) ? <button className="button-primary" type="button" onClick={onCreate}><Plus aria-hidden="true" /> {state.user.role === "client" ? "Request a task" : "New task"}</button> : undefined} />
    <div className="stat-grid stat-grid-tasks"><StatCard label="Open tasks" value={tasks.filter((task) => !isComplete(task)).length} detail="Across your workspace" /><StatCard label="Overdue" value={overdue.length} detail="Sorted to the top" tone={overdue.length ? "danger" : "default"} /><StatCard label="Due this week" value={tasks.filter((task) => { const days = daysUntil(dueDate(task)); return !isComplete(task) && days !== null && days >= 0 && days <= 7 }).length} detail="Coming up next" tone="warning" /><StatCard label="In review" value={tasks.filter((task) => recordText(task, "status") === "In review").length} detail="Waiting for approval" /></div>
    <section className="overview-panel workflow-panel">
      <div className="workflow-panel-heading"><div><h2>Task workspace</h2><p>Filter by client, owner, priority, or deadline.</p></div><div className="view-toggle task-view-toggle" role="tablist" aria-label="Task view">{viewButtons.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}><Icon aria-hidden="true" />{label}</button>)}</div></div>
      <div className="workflow-filters task-filters"><label className="filter-search"><Search aria-hidden="true" /><span className="sr-only">Search tasks</span><input type="search" aria-label="Search tasks" placeholder="Search tasks and notes" value={query} onChange={(event) => setQuery(event.target.value)} /></label><label className="filter-select"><span className="sr-only">Filter by status</span><select aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{statuses.map((item) => <option key={item}>{item}</option>)}</select></label><label className="filter-select"><span className="sr-only">Filter by client</span><select aria-label="Filter by client" value={clientId} onChange={(event) => setClientId(event.target.value)}><option value="">All clients</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label>{isAdmin && view !== "mine" ? <label className="filter-select"><span className="sr-only">Filter by assignee</span><select aria-label="Filter by assignee" value={assignee} onChange={(event) => setAssignee(event.target.value)}><option value="">All assignees</option>{activeMembers.map((member) => <option key={member.email} value={member.email}>{assigneeLabel(member)}</option>)}</select></label> : null}<label className="filter-select"><span className="sr-only">Filter by priority</span><select aria-label="Filter by priority" value={priority} onChange={(event) => setPriority(event.target.value)}><option value="">All priorities</option>{priorities.map((item) => <option key={item}>{item}</option>)}</select></label><label className="filter-select"><span className="sr-only">Filter by deadline</span><select aria-label="Filter by deadline" value={dueFilter} onChange={(event) => setDueFilter(event.target.value)}><option value="">Any deadline</option><option value="overdue">Overdue</option><option value="today">Due today</option><option value="week">This week</option><option value="none">No deadline</option></select></label></div>
      {selectedTaskIds.length > 0 ? <div className="task-bulk-bar"><strong>{selectedTaskIds.length} selected</strong><button className="button-secondary" type="button" onClick={() => setSelectedTaskIds(filtered.map((task) => task.id))}>Select visible</button>{isAdmin || isTeamRole(state.user.role) ? <><label><span className="sr-only">Change selected task status</span><select aria-label="Change selected task status" value={bulkStatus} onChange={(event) => setBulkStatus(event.target.value)}><option value="">Change status…</option>{statuses.filter((item) => isAdmin || item !== "Complete").map((item) => <option key={item}>{item}</option>)}</select></label><button className="button-secondary bulk-apply" type="button" disabled={!bulkStatus} onClick={() => void applyBulkUpdate(() => ({ status: bulkStatus })).then(() => setBulkStatus(""))}>Apply status</button><label><span className="sr-only">Change selected due date</span><input aria-label="Change selected due date" type="date" value={bulkDueDate} onChange={(event) => setBulkDueDate(event.target.value)} /></label><button className="button-secondary bulk-apply" type="button" disabled={!bulkDueDate} onClick={() => void applyBulkUpdate(() => ({ dueDate: bulkDueDate, date: bulkDueDate }))}>Set due date</button></> : null}{isAdmin ? <><label><span className="sr-only">Reassign selected tasks</span><select aria-label="Reassign selected tasks" value={bulkAssignee} onChange={(event) => setBulkAssignee(event.target.value)}><option value="">Reassign to…</option><option value="__unassigned">Unassigned</option>{activeMembers.map((member) => <option key={member.email} value={member.email}>{assigneeLabel(member)}</option>)}</select></label><button className="button-secondary bulk-apply" type="button" disabled={!bulkAssignee} onClick={() => void applyBulkUpdate(() => ({}), bulkAssignee === "__unassigned" ? "" : bulkAssignee).then(() => setBulkAssignee(""))}>Apply owner</button><label><span className="sr-only">Change selected task priority</span><select aria-label="Change selected task priority" value={bulkPriority} onChange={(event) => setBulkPriority(event.target.value)}><option value="">Change priority…</option><option value="__normal">Normal</option>{priorities.map((item) => <option key={item} value={item}>{item}</option>)}</select></label><button className="button-secondary bulk-apply" type="button" disabled={!bulkPriority} onClick={() => void applyBulkUpdate(() => ({ priority: bulkPriority === "__normal" ? "" : bulkPriority })).then(() => setBulkPriority(""))}>Apply priority</button></> : null}{tasks.some((task) => selectedTaskIds.includes(task.id) && canDeleteTask(task, state)) ? <button className="finance-danger-button bulk-delete" type="button" onClick={() => void deleteSelected()}><Trash2 aria-hidden="true" /> Delete</button> : null}<button className="bulk-clear" type="button" onClick={() => setSelectedTaskIds([])}>Clear</button></div> : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {view === "mine" && isAdmin ? <MyTaskSummary tasks={filtered} /> : null}
      {view === "board" || (view === "mine" && isAdmin) ? <div className="task-board" aria-label={view === "mine" ? "My tasks by status" : "Tasks by status"}>{statuses.map((stage) => {
        const stageTasks = filtered.filter((task) => recordText(task, "status") === stage)
        return <section className="task-board-column" key={stage} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const task = tasks.find((record) => record.id === event.dataTransfer.getData("text/plain")); if (task) void moveTask(task, stage) }}><div className="task-board-heading"><h3>{stage}</h3><span>{stageTasks.length}</span></div><div className="task-board-list">{stageTasks.map((task) => <TaskCard key={task.id} task={task} onOpen={() => setSelectedId(task.id)} onDelete={canDeleteTask(task, state) ? () => void removeTask(task) : undefined} selected={selectedTaskIds.includes(task.id)} onSelect={isAdmin || isTeamRole(state.user.role) ? (selected) => toggleTaskSelection(task.id, selected) : undefined} onDragStart={isAdmin || isTeamRole(state.user.role) ? (event) => { event.dataTransfer.setData("text/plain", task.id); event.dataTransfer.effectAllowed = "move" } : undefined} />)}{stageTasks.length === 0 ? <div className="task-board-empty">No tasks in this stage</div> : null}</div></section>
      })}</div> : null}
      {view === "list" ? <><div className="task-group-toggle" role="group" aria-label="Group list by"><span>Group by</span><button type="button" aria-pressed={groupBy === "client"} onClick={() => setGroupBy("client")}>Client</button><button type="button" aria-pressed={groupBy === "status"} onClick={() => setGroupBy("status")}>Status</button></div>{filtered.length ? Array.from(new Map(filtered.map((task) => [groupBy === "client" ? task.client || "unassigned" : recordText(task, "status"), task.clientName || recordText(task, "status") || "Unassigned"])).entries()).map(([key, label]) => <section className="task-list-group" key={key}><div className="task-list-group-heading"><h3>{label}</h3><span>{filtered.filter((task) => (groupBy === "client" ? task.client || "unassigned" : recordText(task, "status")) === key).length}</span></div><DataTable columns={columns} rows={filtered.filter((task) => (groupBy === "client" ? task.client || "unassigned" : recordText(task, "status")) === key)} onRowClick={(task) => setSelectedId(task.id)} rowLabel={(task) => `Open task ${task.name}`} emptyTitle="No tasks" /></section>) : <EmptyState title="No tasks match these filters" description="Add a task or clear a filter." />}</> : null}
      {view === "workload" && isAdmin ? <div className="workload-board">{[{ email: "", name: "Unassigned", role: "Admins only" }, ...activeMembers.map((member) => ({ email: member.email, name: member.display_name || member.email, role: roleLabel(member.role) }))].map((person) => {
        const personTasks = filtered.filter((task) => !isComplete(task) && (person.email ? isOnTask(task, person.email) : !task.assignee))
        return <section className="task-board-column workload-column" key={person.email || "unassigned"} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const task = tasks.find((record) => record.id === event.dataTransfer.getData("text/plain")); if (task && (task.assignee || "") !== person.email) void applyReassign(task, person.email) }}>
          <div className="task-board-heading"><h3>{person.name}<small>{person.role}</small></h3><span>{personTasks.length}</span></div>
          <div className="task-board-list">{personTasks.map((task) => <TaskCard key={task.id} task={task} onOpen={() => setSelectedId(task.id)} onDelete={canDeleteTask(task, state) ? () => void removeTask(task) : undefined} onDragStart={(event) => { event.dataTransfer.setData("text/plain", task.id); event.dataTransfer.effectAllowed = "move" }} />)}{personTasks.length === 0 ? <div className="task-board-empty">No open tasks</div> : null}</div>
        </section>
      })}</div> : null}
      {view === "mine" && !isAdmin ? filtered.length ? <div className="my-task-list">{filtered.map((task) => <TaskCard key={task.id} task={task} onOpen={() => setSelectedId(task.id)} onDelete={canDeleteTask(task, state) ? () => void removeTask(task) : undefined} selected={selectedTaskIds.includes(task.id)} onSelect={isAdmin || isTeamRole(state.user.role) ? (selected) => toggleTaskSelection(task.id, selected) : undefined} />)}</div> : <EmptyState title="No tasks assigned to you" description="Tasks assigned to your account will appear here." /> : null}
      {view === "calendar" ? <div className="task-calendar"><div className="task-calendar-header"><div><h3>{monthYearLabel(month)}</h3><p>Tasks are placed on their due date.</p>{isTeamRole(state.user.role) ? null : <label className="calendar-mine-toggle"><input type="checkbox" checked={calendarMine} onChange={(event) => setCalendarMine(event.target.checked)} /> Only my tasks</label>}</div><div><button className="icon-button" type="button" aria-label="Previous month" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))}><ChevronLeft aria-hidden="true" /></button><button className="button-secondary" type="button" onClick={() => setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>Today</button><button className="icon-button" type="button" aria-label="Next month" onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))}><ChevronRight aria-hidden="true" /></button></div></div><div className="task-calendar-grid">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <div className="task-calendar-weekday" key={day}>{day}</div>)}{calendarDays.map((day) => { const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`; const dayTasks = calendarTasks.filter((task) => dueDate(task) === key); return <div className={`task-calendar-day ${day.getMonth() !== month.getMonth() ? "is-outside" : ""}`} key={key}><span>{day.getDate()}</span>{dayTasks.slice(0, 3).map((task) => <button type="button" key={task.id} title={task.name} onClick={() => setSelectedId(task.id)}>{task.name}</button>)}{dayTasks.length > 3 ? <small>+{dayTasks.length - 3} more</small> : null}</div> })}</div><div className="task-agenda" aria-label="Tasks due this month">{agenda.length ? agenda.map((task) => <button type="button" className="button-secondary" key={task.id} onClick={() => setSelectedId(task.id)}><strong>{task.name}</strong><time dateTime={dueDate(task)}>{new Intl.DateTimeFormat("en", { month: "short", day: "numeric" }).format(new Date(`${dueDate(task)}T12:00:00`))}</time></button>) : <p>No tasks due this month.</p>}</div></div> : null}
      {filtered.length === 0 && view === "mine" && isAdmin ? <EmptyState title="No tasks assigned to you" description="Tasks where you are the lead or also working on it appear here by status." /> : null}
      {filtered.length === 0 && view === "board" ? <EmptyState title="No tasks match these filters" description="Add a task or change the selected filters." action={<button className="button-primary" type="button" onClick={onCreate}><Plus aria-hidden="true" /> New task</button>} /> : null}
    </section>
    {selectedTask ? <TaskDrawer task={selectedTask} state={state} onClose={() => setSelectedId("")} onEdit={(record) => { setSelectedId(""); onEdit(record) }} /> : null}
  </div>
}
