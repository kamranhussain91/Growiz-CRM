"use client"

import { useEffect, useState } from "react"
import { X } from "lucide-react"
import { crmAction } from "./client-api"
import { showToast } from "./feedback"
import styles from "./productivity.module.css"

export function ChangePasswordDialog() {
  const [open, setOpen] = useState(false)
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const onOpen = () => { setOpen(true); setError("") }
    window.addEventListener("growiz:open-password", onOpen)
    return () => window.removeEventListener("growiz:open-password", onOpen)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false) }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [open])

  async function submit() {
    setError("")
    if (newPassword !== confirmation) { setError("The new passwords do not match."); return }
    setSaving(true)
    try {
      await crmAction({ action: "changePassword", currentPassword, newPassword })
      setCurrentPassword("")
      setNewPassword("")
      setConfirmation("")
      setOpen(false)
      showToast("Your workspace password has been changed.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The password could not be changed.")
    } finally {
      setSaving(false)
    }
  }

  if (!open) return null
  return <div className={styles.modalBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false) }}>
    <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="password-dialog-title">
      <header className={styles.modalHeader}><div><p className="page-eyebrow">ACCOUNT SECURITY</p><h2 id="password-dialog-title">Change password</h2></div><button className="icon-button" type="button" aria-label="Close password dialog" onClick={() => setOpen(false)}><X aria-hidden="true" /></button></header>
      <form className={styles.modalBody} onSubmit={(event) => { event.preventDefault(); void submit() }}>
        {error ? <div className={styles.formError} role="alert"><span>{error}</span><button className="button-secondary" type="button" disabled={saving} onClick={() => void submit()}>Retry</button></div> : null}
        <label className={styles.fieldLabel}>Current password<input type="password" required autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} /></label>
        <div className={styles.formGrid}><label className={styles.fieldLabel}>New password<input type="password" required minLength={8} maxLength={256} pattern=".*[0-9].*" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} /><small>8–256 characters, including a number.</small></label><label className={styles.fieldLabel}>Confirm new password<input type="password" required minLength={8} maxLength={256} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label></div>
        <footer className={styles.modalActions}><button className="button-secondary" type="button" disabled={saving} onClick={() => setOpen(false)}>Cancel</button><button className="button-primary" type="submit" disabled={saving}>{saving ? "Updating…" : "Update password"}</button></footer>
      </form>
    </section>
  </div>
}
