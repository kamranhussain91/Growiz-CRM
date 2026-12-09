"use client"

import { useState } from "react"
import type { FormEvent } from "react"
import styles from "@/components/crm/productivity.module.css"
import { GrowizLoading } from "@/components/crm/loading"

async function post(body: Record<string, unknown>) {
  const response = await fetch("/api?route=crm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  const result = await response.json().catch(() => ({})) as { error?: string }
  if (!response.ok) throw new Error(result.error || "Something went wrong. Try again.")
  return result
}

/** Without a token: ask for the email. With a token (from the email link): choose a new password. */
export function ResetPassword({ token }: { token: string }) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError("")
    if (token && password !== confirmation) { setError("The passwords do not match."); return }
    setSaving(true)
    try {
      await post(token ? { action: "resetPassword", token, password } : { action: "requestPasswordReset", email })
      setDone(true)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong. Try again.")
    } finally {
      setSaving(false)
    }
  }

  const title = token ? (done ? "Password updated" : "Choose a new password") : (done ? "Check your email" : "Reset your password")
  const description = token
    ? (done ? "Your password has been changed and you were signed out everywhere. Sign in with your new password." : "Pick a new password for your Growiz workspace account.")
    : (done ? "If that email has a workspace account, a reset link is on its way. The link works once and expires in 1 hour." : "Enter the email you sign in with and we’ll send you a reset link.")

  return <main className="login-page">
    <div className="login-shell">
      <img className="login-brand" src="/growiz-logo-dark.png" alt="Growiz Media" width="208" height="50" />
      <section className="login-card" aria-labelledby="reset-title">
        <h1 id="reset-title">{title}</h1>
        <p className="login-description">{description}</p>
        {error ? <div className={styles.formError} role="alert"><span>{error}</span></div> : null}
        {done ? <a className="button-primary" href="/login">Back to sign in</a> : <form className="login-form" onSubmit={(event) => void submit(event)}>
          {token ? <>
            <div className="login-field"><label htmlFor="new-password">New password</label><input id="new-password" type="password" required minLength={8} maxLength={256} pattern=".*[0-9].*" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} /><small>8–256 characters, including a number.</small></div>
            <div className="login-field"><label htmlFor="confirm-password">Confirm password</label><input id="confirm-password" type="password" required minLength={8} maxLength={256} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></div>
          </> : <div className="login-field"><label htmlFor="reset-email">Work email</label><input id="reset-email" type="email" required maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></div>}
          <button className="login-submit" type="submit" disabled={saving}>{saving ? <GrowizLoading kind="login" /> : token ? "Save new password" : "Send reset link"}</button>
        </form>}
      </section>
      <p className="login-footer"><a href="/login">Back to sign in</a></p>
    </div>
  </main>
}
