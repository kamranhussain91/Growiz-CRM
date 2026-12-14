"use client"

import { useEffect, useMemo, useState } from "react"
import type { FormEvent } from "react"
import { FileText, Paperclip, X } from "lucide-react"
import type { CrmState } from "./types"
import { crmAction, refreshCrm } from "./client-api"
import { uploadGrowizFile } from "./file-upload"
import { showToast } from "./feedback"
import { assigneeLabel, isAdminRole, isTeamRole } from "./roles"
import { CoAssigneePicker } from "./task-people-picker"
import styles from "./productivity.module.css"
import "./portal.css"

const PRIORITIES = ["Low", "Medium", "High", "Urgent"]
const TASK_TYPES = ["Creative", "Campaign", "Reporting", "Strategy", "Client approval", "Other"]
const ACCEPTED_FILES = "image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain,video/mp4,video/webm"
const ALLOWED_TYPES = new Set(ACCEPTED_FILES.split(","))
const MAX_FILE_BYTES = 50 * 1024 * 1024
const MAX_FILES = 10
export const REQUEST_TYPES = [
  { value: "New creative", hint: "Posts, ads, videos or designs" },
  { value: "Ad change or pause", hint: "Edit, pause or restart ads" },
  { value: "Budget change", hint: "Increase or lower ad spend" },
  { value: "Question or report", hint: "Ask us anything about results" },
  { value: "Website or other", hint: "Website, landing page or other" },
]

type QueuedFile = { key: string; file: File; progress: number; error?: string; done?: boolean }

function fileSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * Create a task with file attachments.
 * Admins choose the client, assignee, priority. Files are always shared with everyone on the task, admins and the task's client.
 * Clients create a request for their own business; it starts unassigned and the files are client-visible.
 */
export function TaskCreateDialog({ state, initialClientId = "", initialRequestType = "", onClose, onCreated }: {
  state: CrmState
  initialClientId?: string
  initialRequestType?: string
  onClose: () => void
  onCreated?: (taskId: string) => void
}) {
  const isAdmin = isAdminRole(state.user.role)
  const isClient = state.user.role === "client"
  const isTeam = isTeamRole(state.user.role)
  // The server only sends team members the clients they are assigned to.
  const clients = useMemo(() => state.records.filter((record) => record.kind === "client").sort((a, b) => a.name.localeCompare(b.name)), [state.records])
  const [name, setName] = useState("")
  const [clientId, setClientId] = useState(isClient ? state.user.client || "" : initialClientId)
  const [assignee, setAssignee] = useState("")
  const [coAssignees, setCoAssignees] = useState<string[]>([])
  const [priority, setPriority] = useState("")
  const [type, setType] = useState("")
  const [dueDate, setDueDate] = useState("")
  const [notes, setNotes] = useState("")
  const [internalOnly, setInternalOnly] = useState(false)
  const [requestType, setRequestType] = useState(initialRequestType || "")
  const [files, setFiles] = useState<QueuedFile[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [createdId, setCreatedId] = useState("")

  // Admins and the owner can always be assigned; team roles only for clients they are assigned to.
  const assignees = useMemo(() => {
    const onClient = new Set((state.assignments || []).filter((item) => item.client_id === clientId).map((item) => item.member_email))
    return state.members
      .filter((member) => (member.active === true || member.active === 1) && (isAdminRole(member.role) || (isTeamRole(member.role) && onClient.has(member.email))))
      .sort((a, b) => Number(isAdminRole(a.role)) - Number(isAdminRole(b.role)) || (a.display_name || a.email).localeCompare(b.display_name || b.email))
  }, [clientId, state.assignments, state.members])

  useEffect(() => {
    if (assignee && !assignees.some((member) => member.email === assignee)) setAssignee("")
    setCoAssignees((current) => current.filter((email) => email !== assignee && assignees.some((member) => member.email === email)))
  }, [assignee, assignees])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape" && !saving) onClose() }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [onClose, saving])

  function addFiles(list: FileList | null) {
    if (!list) return
    const incoming = Array.from(list)
    const rejected = incoming.filter((file) => !ALLOWED_TYPES.has(file.type) || file.size <= 0 || file.size > MAX_FILE_BYTES)
    const accepted = incoming.filter((file) => !rejected.includes(file))
    setFiles((current) => [...current, ...accepted.map((file) => ({ key: crypto.randomUUID(), file, progress: 0 }))].slice(0, MAX_FILES))
    if (rejected.length) setError(`${rejected.map((file) => file.name).join(", ")}: use JPG, PNG, WebP, GIF, MP4, WebM, PDF or text files up to 50 MB.`)
    else if (files.length + accepted.length > MAX_FILES) setError(`You can attach up to ${MAX_FILES} files at once. Add more from the task after it is created.`)
    else setError("")
  }

  async function uploadQueued(taskId: string) {
    let failed = 0
    for (const item of files) {
      if (item.done) continue
      try {
        await uploadGrowizFile(item.file, { target: "task", recordId: taskId, kind: "task", visibility: "client" }, (progress) => {
          setFiles((current) => current.map((entry) => entry.key === item.key ? { ...entry, progress } : entry))
        })
        setFiles((current) => current.map((entry) => entry.key === item.key ? { ...entry, progress: 100, done: true, error: undefined } : entry))
      } catch (cause) {
        failed++
        const message = cause instanceof Error ? cause.message : "Upload failed."
        setFiles((current) => current.map((entry) => entry.key === item.key ? { ...entry, error: message } : entry))
      }
    }
    return failed
  }

  async function submit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (saving) return
    setSaving(true)
    setError("")
    try {
      let taskId = createdId
      if (!taskId) {
        if (!name.trim()) throw new Error("Enter a task title.")
        if (!clientId) throw new Error("Choose a client.")
        if (isClient && !requestType) throw new Error("Choose what kind of request this is.")
        const result = isClient
          ? await crmAction<{ id: string }>({ action: "createClientTask", name: name.trim(), notes: notes.trim(), dueDate, requestType })
          : await crmAction<{ id: string }>({ kind: "task", name: name.trim(), client: clientId, assignee: isTeam ? state.user.email : assignee, ...(isAdmin && assignee && coAssignees.length ? { coAssignees } : {}), data: { status: "Pending", priority: isTeam ? "" : priority, type, dueDate, date: dueDate, notes: notes.trim(), ...(internalOnly ? { visibility: "internal" } : {}) } })
        if (!result.id) throw new Error("The task could not be created.")
        taskId = result.id
        setCreatedId(taskId)
      }
      const failed = await uploadQueued(taskId)
      await refreshCrm()
      if (failed) {
        setError(`The task was created, but ${failed} file${failed === 1 ? "" : "s"} could not be uploaded. Retry the upload or close and add them from the task.`)
        return
      }
      showToast(isClient ? "Request sent to the Growiz team." : "Task created.")
      onCreated?.(taskId)
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The task could not be created.")
    } finally {
      setSaving(false)
    }
  }

  const uploading = saving && Boolean(createdId)
  return <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="task-create-title">
      <header className={styles.modalHeader}>
        <div><p className="page-eyebrow">{isClient ? "NEW REQUEST" : "NEW TASK"}</p><h2 id="task-create-title">{isClient ? "What do you need?" : "Create a task"}</h2></div>
        <button className="icon-button" type="button" aria-label="Close" disabled={saving} onClick={onClose}><X aria-hidden="true" /></button>
      </header>
      <form className={styles.modalBody} onSubmit={(event) => void submit(event)}>
        {error ? <div className={styles.formError} role="alert"><span>{error}</span></div> : null}
        {isClient ? <div className="request-type-picker" role="radiogroup" aria-label="Request type">{REQUEST_TYPES.map((item) => <button key={item.value} type="button" role="radio" aria-checked={requestType === item.value} className={requestType === item.value ? "is-selected" : ""} disabled={Boolean(createdId)} onClick={() => setRequestType(item.value)}><strong>{item.value}</strong><small>{item.hint}</small></button>)}</div> : null}
        <label className={styles.fieldLabel}>{isClient ? "Request title" : "Task title"}<input required maxLength={180} value={name} disabled={Boolean(createdId)} onChange={(event) => setName(event.target.value)} placeholder={isClient ? "e.g. Eid offer post for Instagram" : "e.g. 3 static ads for Eid offer"} autoFocus={!isClient} /></label>
        {isTeam ? <label className={styles.fieldLabel}>Client<select required value={clientId} disabled={Boolean(createdId)} onChange={(event) => setClientId(event.target.value)}><option value="">Choose a client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select><small>The task is assigned to you. An admin sets its priority.</small></label> : null}
        {isAdmin ? <div className={styles.formGrid}>
          <label className={styles.fieldLabel}>Client<select required value={clientId} disabled={Boolean(createdId)} onChange={(event) => setClientId(event.target.value)}><option value="">Choose a client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label>
          <label className={styles.fieldLabel}>Assignee<select value={assignee} disabled={Boolean(createdId) || !clientId} onChange={(event) => setAssignee(event.target.value)}><option value="">Unassigned (admins only)</option>{assignees.map((member) => <option key={member.email} value={member.email}>{assigneeLabel(member)}</option>)}</select>{clientId && !assignees.some((member) => isTeamRole(member.role)) ? <small>No team members are assigned to this client yet. Assign them in People &amp; access.</small> : null}</label>
          <label className={styles.fieldLabel}>Priority<select value={priority} disabled={Boolean(createdId)} onChange={(event) => setPriority(event.target.value)}><option value="">Normal</option>{PRIORITIES.map((item) => <option key={item}>{item}</option>)}</select></label>
          <label className={styles.fieldLabel}>Task type<select value={type} disabled={Boolean(createdId)} onChange={(event) => setType(event.target.value)}><option value="">General</option>{TASK_TYPES.map((item) => <option key={item}>{item}</option>)}</select></label>
        </div> : null}
        {isAdmin && assignee ? <div className={styles.fieldLabel}><span>Also working on this <span className="co-assignee-optional">(optional)</span></span><CoAssigneePicker options={assignees} lead={assignee} value={coAssignees} disabled={Boolean(createdId)} onChange={setCoAssignees} /><small>Everyone ticked sees this task, its files and chat, and can log time and submit it for review.</small></div> : null}
        <label className={styles.fieldLabel}>Due date<input type="date" value={dueDate} disabled={Boolean(createdId)} onChange={(event) => setDueDate(event.target.value)} /></label>
        <label className={styles.fieldLabel}>Description<textarea rows={4} maxLength={4000} value={notes} disabled={Boolean(createdId)} onChange={(event) => setNotes(event.target.value)} placeholder={isClient ? "Describe what you need, sizes, text, deadline…" : "Brief, deliverables and links"} /></label>

        {!isClient ? <label className="task-internal-toggle"><input type="checkbox" checked={internalOnly} disabled={Boolean(createdId)} onChange={(event) => setInternalOnly(event.target.checked)} /><span><strong>Internal only</strong><small>Hidden from the client portal, its files and client emails.</small></span></label> : null}
        <fieldset className="task-create-files">
          <legend>Attachments</legend>
          <label className="button-secondary attach-control"><Paperclip aria-hidden="true" /> Add files<input type="file" multiple accept={ACCEPTED_FILES} disabled={saving} onChange={(event) => { addFiles(event.target.files); event.currentTarget.value = "" }} /></label>
          <small>Images, videos (MP4/WebM), PDF or text · up to 50 MB each · {MAX_FILES} files max. Files are shared with everyone on the task, admins{internalOnly ? "" : " and the client"}.</small>
          {files.length ? <ul className="task-create-file-list">{files.map((item) => <li key={item.key}>
            <FileText aria-hidden="true" />
            <span><strong>{item.file.name}</strong><small>{fileSize(item.file.size)}{item.done ? " · uploaded" : item.error ? ` · ${item.error}` : uploading && item.progress ? ` · ${Math.round(item.progress)}%` : ""}</small></span>
            {!item.done && !saving ? <button type="button" className="icon-button" aria-label={`Remove ${item.file.name}`} onClick={() => setFiles((current) => current.filter((entry) => entry.key !== item.key))}><X aria-hidden="true" /></button> : null}
          </li>)}</ul> : null}
        </fieldset>
        {isClient ? <p className={styles.helperText}>Your request goes to the Growiz team. We reply within 24 working hours (Monday to Friday) and keep you updated in the request conversation.</p> : null}

        <footer className={styles.modalActions}>
          <button className="button-secondary" type="button" disabled={saving} onClick={onClose}>{createdId ? "Close" : "Cancel"}</button>
          <button className="button-primary" type="submit" disabled={saving}>{saving ? (createdId ? "Uploading files…" : "Creating…") : createdId ? "Retry upload" : isClient ? "Send request" : "Create task"}</button>
        </footer>
      </form>
    </section>
  </div>
}
