"use client"

import { useEffect, useState } from "react"
import { KeyRound, Trash2, UserPlus, X } from "lucide-react"
import { crmAction } from "./client-api"
import { confirmAction } from "./confirm-dialog"
import { showToast } from "./feedback"
import { CLIENT_ROLE_HINTS, CLIENT_ROLE_LABELS, type ClientRole } from "./roles"
import "./leads.css"
import "./portal.css"

type TeamRole = Exclude<ClientRole, "owner">
type StaffMember = { email: string; name: string; role: TeamRole; active: boolean; lastActive: number; leads: number; addedAt: number }
const ROLES: TeamRole[] = ["manager", "sales", "accountant", "viewer"]

function tempPassword() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz"
  const pick = (n: number) => Array.from(crypto.getRandomValues(new Uint32Array(n)), (value) => letters[value % letters.length]).join("")
  return `${pick(4)}${1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000)}${pick(3)}`
}
function ago(ms: number) {
  const minutes = Math.round((Date.now() - ms) / 60000)
  if (minutes < 60) return `${Math.max(1, minutes)} min ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`
}

/** The business owner adds their own people and chooses what each of them can see in the portal. */
export function ClientTeamDialog({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const [staff, setStaff] = useState<StaffMember[] | null>(null)
  const [form, setForm] = useState({ name: "", email: "", password: tempPassword(), role: "manager" as TeamRole })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null)
  useEffect(() => { void crmAction<{ staff: StaffMember[] }>({ action: "clientStaffList" }).then((result) => setStaff(result.staff)).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load your team.")) }, [])
  useEffect(() => { const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onClose() }; window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey) }, [busy, onClose])
  async function add() {
    const address = form.email.trim().toLowerCase()
    if (staff?.some((member) => member.email.toLowerCase() === address)) { setError("This email is already added. Use a different email."); return }
    setBusy(true); setError("")
    try {
      const result = await crmAction<{ staff: StaffMember[] }>({ action: "clientStaffSave", ...form })
      setStaff(result.staff); setCreated({ email: form.email.trim().toLowerCase(), password: form.password }); setForm({ name: "", email: "", password: tempPassword(), role: form.role }); onChanged?.()
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not add this person.") }
    finally { setBusy(false) }
  }
  async function changeRole(member: StaffMember, role: TeamRole) {
    if (role === member.role) return
    if (!await confirmAction({ title: `Make ${member.name} ${CLIENT_ROLE_LABELS[role].toLowerCase()}?`, message: `${CLIENT_ROLE_HINTS[role]} They are signed out and see the new access when they sign in again.${["accountant", "viewer"].includes(role) && member.leads ? " Their assigned leads go back to you to reassign." : ""}`, confirmLabel: "Change role" })) return
    try { const result = await crmAction<{ staff: StaffMember[] }>({ action: "clientStaffRole", email: member.email, role }); setStaff(result.staff); onChanged?.(); showToast("Role updated.") }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not change the role.") }
  }
  async function remove(member: StaffMember) {
    if (!await confirmAction({ title: `Remove ${member.name}?`, message: "They can no longer log in. Any leads assigned to them become unassigned so you can give them to someone else.", confirmLabel: "Remove", tone: "danger" })) return
    try { const result = await crmAction<{ staff: StaffMember[] }>({ action: "clientStaffRemove", email: member.email }); setStaff(result.staff); onChanged?.(); showToast("Removed.") }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not remove.") }
  }
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <div className="lead-modal is-wide" role="dialog" aria-modal="true" aria-labelledby="team-title">
      <div className="lead-modal-head"><h2 id="team-title">Your team</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button></div>
      <p className="lead-modal-note">Add the people who help run your business. Each person logs in with their own email and only sees what their role allows. Agreements stay visible to you only.</p>
      {staff === null ? <p className="lead-modal-note">Loading…</p> : staff.length ? <ul className="lead-staff-list">{staff.map((member) => <li key={member.email}>
        <div><strong>{member.name}</strong><small>{member.email}{member.role === "sales" ? ` · ${member.leads} lead${member.leads === 1 ? "" : "s"} assigned` : ""} · {member.lastActive ? `active ${ago(member.lastActive)}` : "not logged in yet"}</small></div>
        <label className="team-role-select"><span className="sr-only">Role for {member.name}</span><select value={member.role} onChange={(event) => void changeRole(member, event.target.value as TeamRole)}>{ROLES.map((role) => <option key={role} value={role}>{CLIENT_ROLE_LABELS[role]}</option>)}</select></label>
        <button className="finance-danger-button" type="button" onClick={() => void remove(member)}><Trash2 aria-hidden="true" /> Remove</button>
      </li>)}</ul> : <p className="lead-modal-note">No team members yet.</p>}
      {created ? <div className="lead-staff-created" role="status"><KeyRound aria-hidden="true" /><div><strong>Share these login details with them</strong><span>Email: {created.email}</span><span>Temporary password: <code>{created.password}</code></span><small>They should change it after the first login. This password is not shown again.</small></div></div> : null}
      <div className="lead-edit-grid">
        <label>Name<input value={form.name} placeholder="e.g. Ahmed" onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label>Email<input type="email" value={form.email} placeholder="ahmed@yourbusiness.com" onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
        <label>Role<select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as TeamRole })}>{ROLES.map((role) => <option key={role} value={role}>{CLIENT_ROLE_LABELS[role]}</option>)}</select></label>
        <label>Temporary password<input value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>
      </div>
      <p className="team-role-hint"><strong>{CLIENT_ROLE_LABELS[form.role]}:</strong> {CLIENT_ROLE_HINTS[form.role]}</p>
      {error ? <p className="lead-modal-error" role="alert">{error}</p> : null}
      <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={onClose}>Done</button><button className="button-primary" type="button" disabled={busy || !form.email.trim() || form.password.length < 8} onClick={() => void add()}><UserPlus aria-hidden="true" /> Add to team</button></div>
    </div>
  </div>
}
