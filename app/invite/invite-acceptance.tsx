"use client"

import { useState } from "react"
import type { FormEvent } from "react"
import { showToast, ToastViewport } from "@/components/crm/feedback"
import styles from "@/components/crm/productivity.module.css"
import { GrowizLoading } from "@/components/crm/loading"

export function InviteAcceptance({ token }: { token: string }) {
  const [password, setPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const [error, setError] = useState("")
  const [complete, setComplete] = useState(false)
  const [saving, setSaving] = useState(false)

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError("")
    if (!token) { setError("This invite link is missing its token. Ask the sender for a new link."); return }
    if (password !== confirmation) { setError("The passwords do not match."); return }
    setSaving(true)
    try {
      const response = await fetch("/api?route=crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "acceptInvite", token, password }) })
      const result = await response.json() as { error?: string; email?: string }
      if (!response.ok) throw new Error(result.error || "The invitation could not be accepted.")
      setComplete(true)
      showToast("Your workspace account is ready.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The invitation could not be accepted.")
    } finally {
      setSaving(false)
    }
  }

  return <>
  <main className="login-page">
    <div className="login-shell">
    <img className="login-brand" src="/growiz-logo-dark.png" alt="Growiz Media" width="208" height="50" />
    <section className="login-card" aria-labelledby="invite-title">
      <h1 id="invite-title">{complete ? "You’re all set" : "Set your password"}</h1>
      <p className="login-description">{complete ? "Your account is active. Sign in with your invited email and the password you just created." : "Choose a secure password to activate your Growiz workspace account."}</p>
      {error ? <div className={styles.formError} role="alert"><span>{error}</span><button className="button-secondary" type="button" disabled={saving} onClick={() => setError("")}>Dismiss</button></div> : null}
      {complete ? <a className="button-primary" href="/login">Continue to sign in</a> : <form className="login-form" onSubmit={(event) => void accept(event)}>
        <div className="login-field"><label htmlFor="new-password">New password</label><input id="new-password" type="password" required minLength={8} maxLength={256} pattern=".*[0-9].*" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} /><small>8–256 characters, including a number.</small></div>
        <div className="login-field"><label htmlFor="confirm-password">Confirm password</label><input id="confirm-password" type="password" required minLength={8} maxLength={256} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></div>
        <button className="login-submit" type="submit" disabled={saving}>{saving ? <GrowizLoading kind="login" /> : "Set password and activate"}</button>
      </form>}
    </section>
    <p className="login-footer">Need access? <strong>Contact your administrator.</strong></p>
    </div>
  </main>
  <ToastViewport />
  </>
}
