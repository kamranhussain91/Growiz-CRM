"use client"

import { useEffect, useMemo, useState } from "react"
import type { FormEvent } from "react"
import { Plus, Search, X } from "lucide-react"
import type { CrmMember, CrmState } from "./types"
import { EmptyState, PageHeader, StatusBadge } from "./design-system"
import { crmAction, refreshCrm } from "./client-api"
import { formatCrmDateTime } from "./productivity-data"
import { showToast } from "./feedback"
import { confirmAction } from "./confirm-dialog"
import styles from "./productivity.module.css"
import { isTeamRole, roleLabel, TEAM_ROLE_HINTS } from "./roles"

type MemberDraft = {
  email: string
  display_name: string
  role: "admin" | "team" | "marketer" | "designer" | "video_editor" | "account_manager" | "content_manager" | "freelancer" | "client"
  client: string
  accessUntil: string
  hourlyCost: string
  weeklyHours: string
  clients: string[]
  password: string
  active: boolean
}

const emptyDraft = (): MemberDraft => ({ email: "", display_name: "", role: "team", client: "", clients: [], password: "", active: true, accessUntil: "", hourlyCost: "", weeklyHours: "40" })
const dayKey = (ms: number) => { const d = new Date(ms + 5 * 3600000); return d.toISOString().slice(0, 10) }
const workFields = (member: CrmMember) => ({ accessUntil: Number(member.access_until || 0) ? dayKey(Number(member.access_until)) : "", hourlyCost: Number(member.hourly_cost || 0) ? String(member.hourly_cost) : "", weeklyHours: String(member.weekly_hours || 40) })
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "U"
const memberName = (member: CrmMember) => member.display_name?.trim() || member.email.split("@")[0].replace(/[._+-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
const isActive = (member: CrmMember) => member.active !== false && member.active !== 0
const isPending = (member: CrmMember) => Boolean(member.pendingInvite)

function generatedPassword() {
  const bytes = new Uint8Array(16)
  window.crypto.getRandomValues(bytes)
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%"
  return `${Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("")}7`
}

const CURRENT_ROLES = ["owner", "admin", "client", "team", "marketer", "designer", "video_editor", "account_manager", "content_manager", "freelancer"]
function retiredRole(role: string) {
  return !CURRENT_ROLES.includes(role)
}

function draftRole(role: string): MemberDraft["role"] {
  return ["admin", "client", "marketer", "designer", "video_editor", "account_manager", "content_manager", "freelancer"].includes(role) ? role as MemberDraft["role"] : "team"
}

function needsPassword(member: CrmMember) {
  return member.role !== "owner" && isActive(member) && member.hasPassword !== undefined && !Number(member.hasPassword)
}

function memberStatus(member: CrmMember) {
  if (isPending(member)) return "Invite pending"
  if (needsPassword(member)) return "No password yet"
  return isActive(member) ? "Active" : "Disabled"
}

export function PeoplePage({ state, initialSearch = "" }: { state: CrmState; initialSearch?: string }) {
  const [query, setQuery] = useState(initialSearch)
  const [roleFilter, setRoleFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState("all")
  const [draft, setDraft] = useState<MemberDraft | null>(null)
  const [editingEmail, setEditingEmail] = useState("")
  const [inviteMode, setInviteMode] = useState(false)
  const [inviteUrl, setInviteUrl] = useState("")
  const [savedInviteEmail, setSavedInviteEmail] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const canInviteAdmin = state.user.role === "owner"
  const clients = useMemo(() => state.records.filter((record) => record.kind === "client").sort((a, b) => a.name.localeCompare(b.name)), [state.records])
  const assignments = state.assignments || []
  const memberRows = useMemo(() => state.members.filter((member) => {
    const haystack = `${member.email} ${memberName(member)}`.toLowerCase()
    const status = isPending(member) ? "pending" : isActive(member) ? "active" : "disabled"
    return haystack.includes(query.trim().toLowerCase()) && (roleFilter === "all" || member.role === roleFilter) && (statusFilter === "all" || status === statusFilter)
  }), [query, roleFilter, state.members, statusFilter])

  useEffect(() => {
    if (initialSearch) setQuery(initialSearch)
  }, [initialSearch])

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setDraft(null) }
    window.addEventListener("keydown", closeOnEscape)
    return () => window.removeEventListener("keydown", closeOnEscape)
  }, [])

  function openNew(invite: boolean) {
    setEditingEmail("")
    setDraft({ ...emptyDraft(), password: invite ? "" : generatedPassword() })
    setInviteMode(invite)
    setInviteUrl("")
    setSavedInviteEmail("")
    setError("")
  }

  function openInviteAgain(member: CrmMember) {
    setEditingEmail(member.email)
    setDraft({
      email: member.email,
      display_name: member.display_name || "",
      role: draftRole(member.role),
      client: member.client || "",
      clients: assignments.filter((assignment) => assignment.member_email === member.email).map((assignment) => assignment.client_id),
      password: "",
      active: false,
      ...workFields(member),
    })
    setInviteMode(true)
    setInviteUrl("")
    setSavedInviteEmail("")
    setError("")
  }

  function openEdit(member: CrmMember) {
    if (member.role === "owner") return
    setEditingEmail(member.email)
    setDraft({
      email: member.email,
      display_name: member.display_name || "",
      role: draftRole(member.role),
      client: member.client || "",
      clients: assignments.filter((assignment) => assignment.member_email === member.email).map((assignment) => assignment.client_id),
      password: "",
      active: isActive(member),
      ...workFields(member),
    })
    setInviteMode(false)
    setInviteUrl("")
    setError("")
  }

  // Owners delete anyone except themselves and the owner; admins delete team members and client logins.
  const canDelete = Boolean(editingEmail) && editingEmail !== state.user.email && (() => { const target = state.members.find((member) => member.email === editingEmail); return Boolean(target) && target?.role !== "owner" && (target?.role !== "admin" || state.user.role === "owner") })()
  async function deleteMember() {
    if (!editingEmail) return
    const target = state.members.find((member) => member.email === editingEmail)
    const name = target?.display_name || editingEmail
    if (!await confirmAction({ title: `Delete ${name}?`, message: `${editingEmail} loses access right away and is removed from People & Access. Their open tasks go back to the admins and their leads become unassigned. Past activity, messages and completed work stay in the CRM. This cannot be undone.`, confirmLabel: "Delete person", tone: "danger" })) return
    setSaving(true)
    setError("")
    try {
      const result = await crmAction<{ releasedTasks?: number }>({ action: "memberDelete", email: editingEmail })
      await refreshCrm()
      setDraft(null)
      showToast(result.releasedTasks ? `${name} deleted. ${result.releasedTasks} open task${result.releasedTasks === 1 ? "" : "s"} returned to the admins.` : `${name} deleted.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "This person could not be deleted.")
    } finally {
      setSaving(false)
    }
  }

  async function submitDraft(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (!draft) return
    setSaving(true)
    setError("")
    const address = draft.email.trim().toLowerCase()
    if (!editingEmail && state.members.some((member) => member.email.toLowerCase() === address)) {
      setError("This email is already added. Open the existing person to change their access.")
      setSaving(false)
      return
    }
    try {
      if (inviteMode) {
        const result = await crmAction<{ ok?: boolean; inviteToken?: string }>({ action: "inviteMember", resend: Boolean(editingEmail), email: draft.email, display_name: draft.display_name, role: draft.role, client: draft.client, clients: draft.clients, ...(isTeamRole(draft.role) ? { accessUntil: draft.accessUntil, hourlyCost: draft.hourlyCost, weeklyHours: draft.weeklyHours } : {}) })
        if (!result.inviteToken) throw new Error("The invite link could not be created. Retry the request.")
        const url = `${window.location.origin}/invite?token=${encodeURIComponent(result.inviteToken)}`
        setInviteUrl(url)
        setSavedInviteEmail(draft.email)
        await refreshCrm()
        showToast("Invite link created. It expires in 7 days.")
      } else {
        if (!editingEmail && !draft.password) throw new Error("Generate a password or enter one before granting access.")
        await crmAction({ action: "member", isNew: !editingEmail, email: draft.email, display_name: draft.display_name, role: draft.role, client: draft.client, clients: draft.clients, password: draft.password || undefined, active: draft.active, ...(isTeamRole(draft.role) ? { accessUntil: draft.accessUntil, hourlyCost: draft.hourlyCost, weeklyHours: draft.weeklyHours } : {}) })
        await refreshCrm()
        setDraft(null)
        showToast(editingEmail ? "Workspace member updated." : "Workspace access granted.")
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The member could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  async function copyInvite() {
    if (!inviteUrl) return
    try {
      await navigator.clipboard.writeText(inviteUrl)
      showToast("Invite link copied.")
    } catch {
      setError("Clipboard access is unavailable. Select and copy the invite link manually.")
    }
  }

  async function copyPassword() {
    if (!draft?.password) return
    try {
      await navigator.clipboard.writeText(draft.password)
      showToast("Temporary password copied.")
    } catch {
      setError("Clipboard access is unavailable. Select and copy the password manually.")
    }
  }

  const assignedClientsFor = (email: string) => {
    const ids = assignments.filter((assignment) => assignment.member_email === email).map((assignment) => assignment.client_id)
    return ids.map((id) => clients.find((client) => client.id === id)?.name).filter(Boolean).join(", ")
  }

  const inviteMailto = inviteUrl
    ? `mailto:${encodeURIComponent(savedInviteEmail)}?subject=${encodeURIComponent("Your Growiz workspace invitation")}&body=${encodeURIComponent(`You have been invited to join the Growiz workspace. Use this secure link to set your password (expires in 7 days): ${inviteUrl}`)}`
    : ""

  return <div className="overview-page workflow-page">
    <PageHeader eyebrow="GROWIZ MEDIA / ACCESS" title="People & Access" description="Manage workspace members, client access, and account security." actions={<div className={styles.headerActions}><button className="button-secondary" type="button" onClick={() => openNew(false)}><Plus aria-hidden="true" /> Grant access</button><button className="button-primary" type="button" onClick={() => openNew(true)}><Plus aria-hidden="true" /> Invite by email</button></div>} />

    {(state.accessRequests || []).length ? <section className="overview-panel workflow-panel access-requests" aria-labelledby="access-requests-title">
      <div className="workflow-panel-heading"><div><h2 id="access-requests-title">Access requests</h2><p>Team members asking to be added to a client (last 30 days).</p></div></div>
      <ul>{(state.accessRequests || []).map((request) => { const member = state.members.find((item) => item.email === request.actor); return <li key={request.id}><span><strong>{request.actor_name || request.actor}</strong> asked for <b>{request.record_name}</b><small>{formatCrmDateTime(request.created_at)}</small></span>{member ? <button className="button-secondary" type="button" onClick={() => openEdit(member)}>Manage access</button> : null}</li> })}</ul>
    </section> : null}

    <section className="overview-panel workflow-panel">
      <div className="workflow-panel-heading"><div><h2>Workspace members</h2><p>{state.members.length} accounts · last activity is recorded when a member uses the workspace.</p></div></div>
      <div className={styles.memberFilters}>
        <label className="filter-search"><Search aria-hidden="true" /><span className="sr-only">Search members</span><input aria-label="Search members" type="search" placeholder="Search name or email" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <label className="filter-select"><span className="sr-only">Filter by role</span><select aria-label="Filter by role" value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}><option value="all">All roles</option><option value="owner">Owner</option><option value="admin">Admin</option><option value="team">Team</option><option value="account_manager">Account manager</option><option value="marketer">Media buyer</option><option value="content_manager">Content manager</option><option value="freelancer">Freelancer</option><option value="designer">Designer</option><option value="video_editor">Video editor</option><option value="client">Client</option></select></label>
        <label className="filter-select"><span className="sr-only">Filter by status</span><select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="pending">Invite pending</option><option value="disabled">Disabled</option></select></label>
      </div>
      {memberRows.length ? <div className={styles.memberTableWrap} tabIndex={0} role="region" aria-label="Workspace member records"><table className={styles.memberTable}>
        <thead><tr><th scope="col">Member</th><th scope="col">Role</th><th scope="col">Assigned clients</th><th scope="col">Status</th><th scope="col">Last active</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{memberRows.map((member) => <tr key={member.email}>
          <td><div className={styles.memberIdentity}><span className={styles.memberAvatar} aria-hidden="true">{initials(memberName(member))}</span><span><strong>{memberName(member)}</strong><small>{member.email}</small></span></div></td>
          <td><StatusBadge status={member.role === "team" ? "Team" : retiredRole(member.role) ? "Role retired" : roleLabel(member.role)} />{retiredRole(member.role) ? <small className={styles.helperText}>Open Manage to pick a current role.</small> : null}</td>
          <td className={styles.assignedClients}>{member.role === "client" ? clients.find((client) => client.id === member.client)?.name || "No client assigned" : isTeamRole(member.role) ? assignedClientsFor(member.email) || "No clients assigned" : "All workspace clients"}</td>
          <td><span className={`${styles.memberState} ${isPending(member) ? styles.pendingState : isActive(member) ? styles.activeState : styles.disabledState}`}><span aria-hidden="true" />{memberStatus(member)}</span></td>
          <td className={styles.lastActive}>{member.last_active ? formatCrmDateTime(Number(member.last_active)) : "Never signed in"}</td>
          <td><button className="button-secondary" type="button" disabled={member.role === "owner"} onClick={() => isPending(member) ? openInviteAgain(member) : openEdit(member)}>{needsPassword(member) ? "Set password" : isActive(member) ? "Manage" : isPending(member) ? "Resend invite" : "Enable"}</button></td>
        </tr>)}</tbody>
      </table></div> : <EmptyState title={state.members.length ? "No members match these filters" : "No workspace members yet"} description={state.members.length ? "Try another search term or clear the role and status filters." : "Invite a teammate or grant access to start collaborating."} action={!state.members.length ? <button className="button-primary" type="button" onClick={() => openNew(true)}><Plus aria-hidden="true" /> Invite a member</button> : undefined} />}
    </section>

    {draft ? <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDraft(null) }}>
      <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="member-dialog-title">
        <header className={styles.modalHeader}><div><p className="page-eyebrow">{inviteUrl ? "INVITE READY" : inviteMode ? "WORKSPACE INVITATION" : "MEMBER ACCESS"}</p><h2 id="member-dialog-title">{inviteUrl ? "Share the setup link" : inviteMode ? "Invite by email" : editingEmail ? "Manage member" : "Grant workspace access"}</h2></div><button className="icon-button" type="button" aria-label="Close member dialog" onClick={() => setDraft(null)}><X aria-hidden="true" /></button></header>
        {inviteUrl ? <div className={styles.modalBody}>
          <p className={styles.helperText}>A single-use password setup link for <strong>{savedInviteEmail}</strong>. It expires in seven days; the member will not be able to sign in until they finish setup.</p>
          <label className={styles.fieldLabel}>Secure invite link<input aria-label="Secure invite link" readOnly value={inviteUrl} onFocus={(event) => event.currentTarget.select()} /></label>
          <div className={styles.modalActions}><a className="button-secondary" href={inviteMailto}>Open email draft</a><button className="button-secondary" type="button" onClick={() => setDraft(null)}>Done</button><button className="button-primary" type="button" onClick={() => void copyInvite()}>Copy invite link</button></div>
        </div> : <form className={styles.modalBody} onSubmit={(event) => void submitDraft(event)}>
          {error ? <div className={styles.formError} role="alert"><span>{error}</span><button className="button-secondary" type="button" disabled={saving} onClick={() => void submitDraft()}>Retry</button></div> : null}
          <div className={styles.formGrid}><label className={styles.fieldLabel}>Email address<input type="email" required maxLength={254} autoComplete="email" value={draft.email} disabled={Boolean(editingEmail)} onChange={(event) => setDraft({ ...draft, email: event.target.value })} /></label><label className={styles.fieldLabel}>Display name<input type="text" maxLength={100} autoComplete="name" value={draft.display_name} onChange={(event) => setDraft({ ...draft, display_name: event.target.value })} placeholder="e.g. Maya Chen" /></label></div>
          {editingEmail && retiredRole(state.members.find((member) => member.email === editingEmail)?.role || "") ? <p className={styles.helperText}>This person has a retired role and currently sees nothing. Choose a current role and save to restore their access.</p> : null}
          <label className={styles.fieldLabel}>Role<select value={draft.role} onChange={(event) => setDraft({ ...draft, role: event.target.value as MemberDraft["role"], client: "", clients: [] })}><option value="team">Team member</option><option value="account_manager">Account manager</option><option value="marketer">Media buyer</option><option value="content_manager">Content / social manager</option><option value="designer">Designer</option><option value="video_editor">Video editor</option><option value="freelancer">Freelancer</option><option value="client">Client</option>{canInviteAdmin ? <option value="admin">Admin</option> : null}</select></label>
          {draft.role === "client" ? <label className={styles.fieldLabel}>Client account<select required value={draft.client} onChange={(event) => setDraft({ ...draft, client: event.target.value })}><option value="">Choose a client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label> : null}
          {isTeamRole(draft.role) ? <fieldset className={styles.assignmentFieldset}><legend>{draft.role === "team" ? "Assigned clients" : "Dedicated clients"}</legend><p>{TEAM_ROLE_HINTS[draft.role] || "Tasks, campaigns and creatives for these clients only."}</p>{clients.length ? <div className={styles.assignmentList}>{clients.map((client) => <label key={client.id}><input type="checkbox" checked={draft.clients.includes(client.id)} disabled={saving} onChange={(event) => setDraft({ ...draft, clients: event.target.checked ? [...new Set([...draft.clients, client.id])] : draft.clients.filter((id) => id !== client.id) })} /><span>{client.name}</span></label>)}</div> : <p>No client accounts are available yet.</p>}</fieldset> : null}
          {isTeamRole(draft.role) ? <div className={styles.formGrid}>
            <label className={styles.fieldLabel}>Access ends {draft.role === "freelancer" ? "(required)" : "(optional)"}<input type="date" required={draft.role === "freelancer"} value={draft.accessUntil} onChange={(event) => setDraft({ ...draft, accessUntil: event.target.value })} /><small>After this date the account stops working automatically.</small></label>
            <label className={styles.fieldLabel}>Cost per hour (PKR)<input inputMode="decimal" value={draft.hourlyCost} placeholder="e.g. 400" onChange={(event) => setDraft({ ...draft, hourlyCost: event.target.value.replace(/[^\d.]/g, "") })} /><small>Monthly salary ÷ working hours. Used for client profitability.</small></label>
            <label className={styles.fieldLabel}>Available hours per week<input inputMode="decimal" value={draft.weeklyHours} onChange={(event) => setDraft({ ...draft, weeklyHours: event.target.value.replace(/[^\d.]/g, "") })} /><small>Used for the workload view.</small></label>
          </div> : null}
          {!inviteMode ? <div className={styles.passwordField}><label className={styles.fieldLabel}>{editingEmail ? "Set a new password (optional)" : "Temporary password"}<input type="text" minLength={8} maxLength={256} pattern=".*[0-9].*" autoComplete="new-password" value={draft.password} onChange={(event) => setDraft({ ...draft, password: event.target.value })} placeholder="8+ characters with a number" /></label><div><button className="button-secondary" type="button" onClick={() => setDraft({ ...draft, password: generatedPassword() })}>Generate password</button><button className="button-secondary" type="button" disabled={!draft.password} onClick={() => void copyPassword()}>Copy</button></div><p className={styles.helperText}>Share temporary credentials privately. A reset is required after sharing.</p></div> : <p className={styles.helperText}>The member sets their own password using a one-time setup link. Email delivery opens in your mail app so you can review it before sending.</p>}
          {editingEmail ? <label className={styles.activeToggle}><input type="checkbox" checked={draft.active} disabled={draft.email === state.user.email} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /><span>Allow this member to sign in</span></label> : null}
          <footer className={styles.modalActions}>{canDelete && !inviteUrl ? <button className="finance-danger-button" type="button" disabled={saving} onClick={() => void deleteMember()}>Delete person</button> : null}<button className="button-secondary" type="button" disabled={saving} onClick={() => setDraft(null)}>Cancel</button><button className="button-primary" type="submit" disabled={saving}>{saving ? "Saving…" : inviteMode ? "Create invite link" : editingEmail ? "Save member" : "Grant access"}</button></footer>
        </form>}
      </section>
    </div> : null}
  </div>
}
