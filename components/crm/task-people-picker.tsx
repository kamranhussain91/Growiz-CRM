"use client"

import { Check } from "lucide-react"
import type { CrmMember } from "./types"
import { roleLabel } from "./roles"

/** Tick extra people who work on the task alongside the lead assignee. */
export function CoAssigneePicker({ options, lead, value, onChange, disabled = false }: { options: CrmMember[]; lead: string; value: string[]; onChange: (next: string[]) => void; disabled?: boolean }) {
  const choices = options.filter((member) => member.email !== lead)
  if (!choices.length) return <p className="co-assignee-empty">No one else is assigned to this client yet.</p>
  const toggle = (email: string) => onChange(value.includes(email) ? value.filter((item) => item !== email) : [...value, email])
  return <div className="co-assignee-picker" role="group" aria-label="Also working on this task">
    {choices.map((member) => {
      const on = value.includes(member.email)
      return <button key={member.email} type="button" className={`co-assignee-chip ${on ? "is-on" : ""}`} aria-pressed={on} disabled={disabled} onClick={() => toggle(member.email)}>
        <span className="co-assignee-check" aria-hidden="true">{on ? <Check /> : null}</span>
        <span>{member.display_name || member.email.split("@")[0]}</span><small>{roleLabel(member.role)}</small>
      </button>
    })}
  </div>
}
