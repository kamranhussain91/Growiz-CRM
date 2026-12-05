"use client"

import { useState, type FormEvent } from "react"
import { crmAction, refreshCrm } from "./client-api"
import { agencyDefaults } from "./invoice-data"
import type { BillingParty } from "./types"

export function BusinessProfileCard({ profile }: { profile?: BillingParty }) {
  const [values, setValues] = useState({ ...agencyDefaults, ...profile })
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<{ error: boolean; text: string }>()

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setMessage(undefined)
    try {
      await crmAction({ action: "businessProfile", data: values })
      await refreshCrm()
      setMessage({ error: false, text: "Business profile saved." })
    } catch (cause) {
      setMessage({ error: true, text: cause instanceof Error ? cause.message : "The business profile could not be saved." })
    } finally {
      setPending(false)
    }
  }

  return <section className="finance-panel invoice-business-profile" aria-labelledby="finance-business-profile">
    <div className="finance-panel-heading"><div><h2 id="finance-business-profile">Business profile</h2><p>Sets the Bill From details on new invoices. Previously issued invoices keep their saved details.</p></div></div>
    <form className="finance-form-section" onSubmit={(event) => void save(event)}>
      <div className="finance-form-grid">
        {([
          ["name", "Business name", "text", 180], ["email", "Billing email", "email", 254],
          ["phone", "Phone", "tel", 80], ["website", "Website", "text", 254], ["taxId", "Tax / NTN number", "text", 120],
        ] as const).map(([key, label, type, maxLength]) => <label key={key}>{label}<input type={type} required={key === "name"} maxLength={maxLength} value={values[key]} onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))} /></label>)}
      </div>
      <label>Business address<textarea rows={3} maxLength={600} value={values.address} onChange={(event) => setValues((current) => ({ ...current, address: event.target.value }))} /></label>
      <div className="invoice-profile-actions"><button className="button-primary" type="submit" disabled={pending}>{pending ? "Saving…" : "Save business profile"}</button>{message ? <span role={message.error ? "alert" : "status"} className={message.error ? "finance-inline-error" : ""}>{message.text}</span> : null}</div>
    </form>
  </section>
}
