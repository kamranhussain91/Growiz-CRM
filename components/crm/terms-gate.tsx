"use client"

import { useState } from "react"
import { crmAction, refreshCrm } from "./client-api"

/** Shown once to client users (and again when the terms change). Nothing else in the portal changes. */
export function TermsGate() {
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function accept() {
    setBusy(true)
    setError("")
    try { await crmAction({ action: "acceptTerms" }); await refreshCrm() }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Please try again.") ; setBusy(false) }
  }
  return <div className="terms-gate" role="dialog" aria-modal="true" aria-labelledby="terms-gate-title">
    <div className="terms-gate-card">
      <h2 id="terms-gate-title">Welcome to your Growiz Media portal</h2>
      <p>Before you continue, please review how this portal works and how your information is handled.</p>
      <label className="terms-gate-check"><input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} /><span>I agree to the <a href="/terms" target="_blank" rel="noopener noreferrer">Terms of Use</a> and <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</span></label>
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      <button className="button-primary" type="button" disabled={!agreed || busy} onClick={() => void accept()}>{busy ? "Saving…" : "Continue"}</button>
    </div>
  </div>
}
