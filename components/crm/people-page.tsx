"use client"

import { useEffect, useMemo, useState } from "react"
import type { FormEvent } from "react"
import { Plus, Search, X } from "lucide-react"
import type { CrmMember, CrmState } from "./types"
import { EmptyState, PageHeader, StatusBadge } from "./design-system"
import { crmAction, refreshCrm } from "./client-api"
import { formatCrmDateTime } from "./productivity-data"
import { showToast } from "./feedback"
import styles from "./productivity.module.css"
import { isTeamRole, roleLabel } from "./roles"

type MemberDraft = {
  email: string
  display_name: string
  role: "admin" | "team" | "designer" | "video_editor" | "client"
  client: string
  clients: string[]
  password: string
  active: boolean
}

const emptyDraft = (): MemberDraft => ({ email: "", display_name: "", role: "team", client: "", clients: [], password: "", active: true })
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

function draftRole(role: string): MemberDraft["role"] {
  return role === "admin" || role === "client" || role === "designer" || role === "video_editor" ? role : "team"
}

function memberStatus(member: CrmMember) {
  if (isPending(member)) return "Invite pending"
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
    })
    setInviteMode(false)
    setInviteUrl("")
    setError("")
  }

  async function submitDraft(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (!draft) return
    setSaving(true)
    setError("")
    try {
      if (inviteMode) {
        const result = await crmAction<{ ok?: boolean; inviteToken?: string }>({ action: "inviteMember", email: draft.email, display_name: draft.display_name, role: draft.role, client: draft.client, clients: draft.clients })
        if (!result.inviteToken) throw new Error("The invite link could not be created. Retry the request.")
        const url = `${window.location.origin}/invite?token=${encodeURIComponent(result.inviteToken)}`
        setInviteUrl(url)
        setSavedInviteEmail(draft.email)
        await refreshCrm()
        showToast("Invite link created. It expires in 7 days.")
      } else {
        if (!editingEmail && !draft.password) throw new Error("Generate a password or enter one before granting access.")
        await crmAction({ action: "member", email: draft.email, display_name: draft.display_name, role: draft.role, client: draft.client, clients: draft.clients, password: draft.password || undefined, active: draft.active })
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
    <PageHeader eyebrow="GROWIZ MEDIA / ACCESS" title="People & access" description="Manage workspace members, client access, and account security." actions={<div className={styles.headerActions}><button className="button-secondary" type="button" onClick={() => openNew(false)}><Plus aria-hidden="true" /> Grant access</button><button className="button-primary" type="button" onClick={() => openNew(true)}><Plus aria-hidden="true" /> Invite by email</button></div>} />

    <section className={`overview-panel ${styles.permissionPanel}`} aria-labelledby="role-permissions-title">
      <div className="workflow-panel-heading"><div><h2 id="role-permissions-title">Role permissions</h2><p>Access is scoped by role and client assignment.</p></div></div>
      <div className={styles.permissionGrid}>
        <article><span className={styles.roleMarker}>AD</span><div><strong>Admin</strong><p>All clients, delivery records, invoices, members, and workspace settings.</p></div></article>
        <article><span className={styles.roleMarker}>TM</span><div><strong>Team</strong><p>Tasks, campaigns, creatives, assets, and meetings for assigned clients. No invoices or payments.</p></div></article>
        <article><span className={styles.roleMarker}>DS</span><div><strong>Designer</strong><p>Tasks, creatives and files for their dedicated clients. No invoices or payments.</p></div></article>
        <article><span className={styles.roleMarker}>VE</span><div><strong>Video editor</strong><p>Video tasks, creatives and files for their dedicated clients. No invoices or payments.</p></div></article>
        <article><span className={styles.roleMarker}>CL</span><div><strong>Client</strong><p>Only their client hub, shared tasks, approved creative, invoices, and public conversation.</p></div></article>
        <article><span className={styles.roleMarker}>FN</span><div><strong>Finance</strong><p>Finance workspace only. Client, delivery, and member records are hidden.</p></div></article>
      </div>
    </section>

    <section className="overview-panel workflow-panel">
      <div className="workflow-panel-heading"><div><h2>Workspace members</h2><p>{state.members.length} accounts · last activity is recorded when a member uses the workspace.</p></div></div>
      <div className={styles.memberFilters}>
        <label className="filter-search"><Search aria-hidden="true" /><span className="sr-only">Search members</span><input aria-label="Search members" type="search" placeholder="Search name or email" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <label className="filter-select"><span className="sr-only">Filter by role</span><select aria-label="Filter by role" value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)}><option value="all">All roles</option><option value="owner">Owner</option><option value="admin">Admin</option><option value="team">Team</option><option value="designer">Designer</option><option value="video_editor">Video editor</option><option value="client">Client</option><option value="finance">Finance</option></select></label>
        <label className="filter-select"><span className="sr-only">Filter by status</span><select aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="pending">Invite pending</option><option value="disabled">Disabled</option></select></label>
      </div>
      {memberRows.length ? <div className={styles.memberTableWrap} tabIndex={0} role="region" aria-label="Workspace member records"><table className={styles.memberTable}>
        <thead><tr><th scope="col">Member</th><th scope="col">Role</th><th scope="col">Assigned clients</th><th scope="col">Status</th><th scope="col">Last active</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{memberRows.map((member) => <tr key={member.email}>
          <td><div className={styles.memberIdentity}><span className={styles.memberAvatar} aria-hidden="true">{initials(memberName(member))}</span><span><strong>{memberName(member)}</strong><small>{member.email}</small></span></div></td>
          <td><StatusBadge status={member.role === "team" ? "Team" : roleLabel(member.role)} /></td>
          <td className={styles.assignedClients}>{member.role === "client" ? clients.find((client) => client.id === member.client)?.name || "No client assigned" : isTeamRole(member.role) ? assignedClientsFor(member.email) || "No clients assigned" : "All workspace clients"}</td>
          <td><span className={`${styles.memberState} ${isPending(member) ? styles.pendingState : isActive(member) ? styles.activeState : styles.disabledState}`}><span aria-hidden="true" />{memberStatus(member)}</span></td>
          <td className={styles.lastActive}>{member.last_active ? formatCrmDateTime(Number(member.last_active)) : "Never signed in"}</td>
          <td><button className="button-secondary" type="button" disabled={member.role === "owner"} onClick={() => isPending(member) ? openInviteAgain(member) : openEdit(member)}>{isActive(member) ? "Manage" : isPending(member) ? "Resend invite" : "Enable"}</button></td>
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
          <label className={styles.fieldLabel}>Role<select value={draft.role} onChange={(event) => setDraft({ ...draft, role: event.target.value as MemberDraft["role"], client: "", clients: [] })}><option value="team">Team member</option><option value="designer">Designer</option><option value="video_editor">Video editor</option><option value="client">Client</option>{canInviteAdmin ? <option value="admin">Admin</option> : null}</select></label>
          {draft.role === "client" ? <label className={styles.fieldLabel}>Client account<select required value={draft.client} onChange={(event) => setDraft({ ...draft, client: event.target.value })}><option value="">Choose a client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label> : null}
          {isTeamRole(draft.role) ? <fieldset className={styles.assignmentFieldset}><legend>{draft.role === "team" ? "Assigned clients" : "Dedicated clients"}</legend><p>{roleLabel(draft.role)}s can only open the clients selected here. They never see invoices or payments.</p>{clients.length ? <div className={styles.assignmentList}>{clients.map((client) => <label key={client.id}><input type="checkbox" checked={draft.clients.includes(client.id)} disabled={saving} onChange={(event) => setDraft({ ...draft, clients: event.target.checked ? [...new Set([...draft.clients, client.id])] : draft.clients.filter((id) => id !== client.id) })} /><span>{client.name}</span></label>)}</div> : <p>No client accounts are available yet.</p>}</fieldset> : null}
          {!inviteMode ? <div className={styles.passwordField}><label className={styles.fieldLabel}>{editingEmail ? "Set a new password (optional)" : "Temporary password"}<input type="text" minLength={8} maxLength={256} pattern=".*[0-9].*" autoComplete="new-password" value={draft.password} onChange={(event) => setDraft({ ...draft, password: event.target.value })} placeholder="8+ characters with a number" /></label><div><button className="button-secondary" type="button" onClick={() => setDraft({ ...draft, password: generatedPassword() })}>Generate password</button><button className="button-secondary" type="button" disabled={!draft.password} onClick={() => void copyPassword()}>Copy</button></div><p className={styles.helperText}>Share temporary credentials privately. A reset is required after sharing.</p></div> : <p className={styles.helperText}>The member sets their own password using a one-time setup link. Email delivery opens in your mail app so you can review it before sending.</p>}
          {editingEmail ? <label className={styles.activeToggle}><input type="checkbox" checked={draft.active} disabled={draft.email === state.user.email} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /><span>Allow this member to sign in</span></label> : null}
          <footer className={styles.modalActions}><button className="button-secondary" type="button" disabled={saving} onClick={() => setDraft(null)}>Cancel</button><button className="button-primary" type="submit" disabled={saving}>{saving ? "Saving…" : inviteMode ? "Create invite link" : editingEmail ? "Save member" : "Grant access"}</button></footer>
        </form>}
      </section>
    </div> : null}
  </div>
}
