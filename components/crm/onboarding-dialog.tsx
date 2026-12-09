"use client"

import { useMemo, useState } from "react"
import type { FormEvent } from "react"
import { X } from "lucide-react"
import type { CrmState } from "./types"
import { crmAction, refreshCrm } from "./client-api"
import { showToast } from "./feedback"
import { assigneeLabel, isAdminRole, isTeamRole, roleLabel } from "./roles"
import styles from "./productivity.module.css"

declare global { interface Window { GROWIZ_CREATE_RECORD?: (kind: string, clientId?: string) => void } }

/**
 * Shown right after a lead is converted: give the team access, create the onboarding checklist,
 * invite the client's login and start the first invoice, all in one place. Every step is optional.
 */
export function OnboardingDialog({ state, clientId, clientName, contactEmail, onDone }: {
  state: CrmState
  clientId: string
  clientName: string
  contactEmail: string
  onDone: (openClient: boolean) => void
}) {
  const team = useMemo(() => state.members.filter((member) => (member.active === true || member.active === 1) && isTeamRole(member.role)), [state.members])
  const admins = useMemo(() => state.members.filter((member) => (member.active === true || member.active === 1) && isAdminRole(member.role)), [state.members])
  const [members, setMembers] = useState<string[]>([])
  const [checklist, setChecklist] = useState(true)
  const [assignee, setAssignee] = useState(state.user.email)
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [invite, setInvite] = useState(Boolean(contactEmail))
  const [email, setEmail] = useState(contactEmail)
  const [invoice, setInvoice] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [inviteUrl, setInviteUrl] = useState("")
  const assigneeOptions = [...admins, ...team.filter((member) => members.includes(member.email))]

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError("")
    try {
      if (members.length) await crmAction({ action: "assignClientTeam", client: clientId, members })
      if (checklist) await crmAction({ action: "createOnboardingTasks", client: clientId, assignee, startDate })
      if (invite && email.trim()) {
        const result = await crmAction<{ inviteToken?: string }>({ action: "inviteMember", email: email.trim(), role: "client", client: clientId, display_name: clientName })
        if (result.inviteToken) setInviteUrl(`${window.location.origin}/invite?token=${encodeURIComponent(result.inviteToken)}`)
      }
      await refreshCrm()
      showToast(`${clientName} is set up.`)
      if (invoice) window.GROWIZ_CREATE_RECORD?.("invoice", clientId)
      if (!(invite && email.trim()) && !invoice) onDone(true)
      else if (invoice && !(invite && email.trim())) onDone(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Setup could not be completed.")
    } finally {
      setSaving(false)
    }
  }

  return <div className={styles.modalBackdrop} role="presentation">
    <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
      <header className={styles.modalHeader}><div><p className="page-eyebrow">NEW CLIENT</p><h2 id="onboarding-title">Set up {clientName}</h2></div><button className="icon-button" type="button" aria-label="Skip setup" disabled={saving} onClick={() => onDone(true)}><X aria-hidden="true" /></button></header>
      {inviteUrl ? <div className={styles.modalBody}>
        <p className={styles.helperText}>Share this one-time link with <strong>{email}</strong> so they can set their password. It expires in 7 days.</p>
        <label className={styles.fieldLabel}>Client login link<input readOnly value={inviteUrl} onFocus={(event) => event.currentTarget.select()} /></label>
        <footer className={styles.modalActions}><button className="button-secondary" type="button" onClick={() => void navigator.clipboard.writeText(inviteUrl).then(() => showToast("Link copied."))}>Copy link</button><button className="button-primary" type="button" onClick={() => onDone(!invoice)}>{invoice ? "Done" : "Open client"}</button></footer>
      </div> : <form className={styles.modalBody} onSubmit={(event) => void submit(event)}>
        {error ? <div className={styles.formError} role="alert"><span>{error}</span></div> : null}
        <fieldset className={styles.assignmentFieldset}><legend>Give team access</legend>{team.length ? <div className={styles.assignmentList}>{team.map((member) => <label key={member.email}><input type="checkbox" checked={members.includes(member.email)} onChange={(event) => setMembers(event.target.checked ? [...members, member.email] : members.filter((value) => value !== member.email))} /><span>{member.display_name || member.email} <small>· {roleLabel(member.role)}</small></span></label>)}</div> : <p>No team members yet.</p>}</fieldset>
        <label className={styles.activeToggle}><input type="checkbox" checked={checklist} onChange={(event) => setChecklist(event.target.checked)} /><span>Create the onboarding checklist (9 tasks: welcome, assets, Pixel/CAPI, discovery, research, creatives, strategy, launch, Day-3 update)</span></label>
        {checklist ? <div className={styles.formGrid}><label className={styles.fieldLabel}>Assign checklist to<select value={assignee} onChange={(event) => setAssignee(event.target.value)}>{assigneeOptions.map((member) => <option key={member.email} value={member.email}>{assigneeLabel(member)}</option>)}</select></label><label className={styles.fieldLabel}>Start date<input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></label></div> : null}
        <label className={styles.activeToggle}><input type="checkbox" checked={invite} onChange={(event) => setInvite(event.target.checked)} /><span>Create the client&apos;s login (invite link)</span></label>
        {invite ? <label className={styles.fieldLabel}>Client login email<input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label> : null}
        <label className={styles.activeToggle}><input type="checkbox" checked={invoice} onChange={(event) => setInvoice(event.target.checked)} /><span>Create the first invoice next</span></label>
        <footer className={styles.modalActions}><button className="button-secondary" type="button" disabled={saving} onClick={() => onDone(true)}>Skip</button><button className="button-primary" type="submit" disabled={saving}>{saving ? "Setting up…" : "Set up client"}</button></footer>
      </form>}
    </section>
  </div>
}
