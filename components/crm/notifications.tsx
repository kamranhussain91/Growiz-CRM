"use client"

import { useEffect, useMemo, useState } from "react"
import { CheckCheck, ChevronRight, Settings2 } from "lucide-react"
import type { CrmState } from "./types"
import type { NotificationItem } from "./productivity-data"
import { notificationDayLabel, notificationPreferenceLabels } from "./productivity-data"
import { crmAction, refreshCrm } from "./client-api"
import { showToast } from "./feedback"
import { EmptyState, PageHeader } from "./design-system"
import styles from "./productivity.module.css"
import { canSeeBilling } from "./roles"

const BILLING_PREFERENCES = ["invoiceIssued", "paymentReminder", "paymentReported", "paymentConfirmed", "recurringReminder"]

type NotificationPanelProps = {
  items: NotificationItem[]
  onOpen: (item: NotificationItem) => void
  onMarkRead: (ids: string[]) => Promise<void>
  onPreferences: () => void
  onConfirmPayment?: (item: NotificationItem) => Promise<void>
  confirmingReportId?: string
  errorNotice?: string
}

export function NotificationPanel({ items, onOpen, onMarkRead, onPreferences, onConfirmPayment, confirmingReportId = "", errorNotice = "" }: NotificationPanelProps) {
  const [error, setError] = useState("")
  const [marking, setMarking] = useState(false)
  const unread = items.filter((item) => !item.read)
  const groups = useMemo(() => {
    const grouped = new Map<string, NotificationItem[]>()
    items.forEach((item) => {
      const key = notificationDayLabel(item.createdAt)
      grouped.set(key, [...(grouped.get(key) || []), item])
    })
    return [...grouped.entries()]
  }, [items])

  async function markAll() {
    if (!unread.length) return
    setError("")
    setMarking(true)
    try {
      await onMarkRead(unread.map((item) => item.id))
      showToast("Notifications marked as read.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Notifications could not be marked as read.")
    } finally {
      setMarking(false)
    }
  }

  async function openItem(item: NotificationItem) {
    setError("")
    if (!item.read) {
      try { await onMarkRead([item.id]) }
      catch (cause) { setError(cause instanceof Error ? cause.message : "This notification could not be marked as read.") }
    }
    onOpen(item)
  }

  async function confirmPayment(item: NotificationItem) {
    if (!onConfirmPayment) return
    setError("")
    try { await onConfirmPayment(item) }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The payment could not be confirmed.") }
  }

  return <div className="notification-menu" role="region" aria-label="Notification center">
    <div className={styles.notificationHeader}><div><strong>Notifications</strong><span>{unread.length ? `${unread.length} unread` : "You’re up to date"}</span></div><button type="button" className={styles.textAction} onClick={() => void markAll()} disabled={!unread.length || marking}>{marking ? "Saving…" : <><CheckCheck aria-hidden="true" /> Mark all read</>}</button></div>
    <div className={styles.notificationList}>
      {groups.length ? groups.map(([day, group]) => <section className={styles.notificationGroup} key={day} aria-label={day}>
        <h3>{day}</h3>
        {group.map((item) => <div className={`${styles.notificationRow} ${item.read ? styles.notificationRead : ""}`} key={item.id}>
          <button className={styles.notificationOpen} type="button" onClick={() => void openItem(item)}>
            <span className={styles.notificationDot} aria-hidden="true" />
            <span className={styles.notificationCopy}><strong>{item.label}</strong><small>{item.detail}</small><time dateTime={new Date(item.createdAt).toISOString()}>{new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" }).format(new Date(item.createdAt))}</time></span>
            <ChevronRight aria-hidden="true" />
          </button>
          {item.reportId && onConfirmPayment ? <button className={styles.confirmPayment} type="button" disabled={confirmingReportId === `${item.record.id}:${item.reportId}`} onClick={() => void confirmPayment(item)}>{confirmingReportId === `${item.record.id}:${item.reportId}` ? "Confirming…" : "Confirm payment"}</button> : null}
        </div>)}
      </section>) : <EmptyState title="You’re all caught up" description="Updates about tasks, reviews, invoices, and payments will appear here." action={<button className="button-secondary" type="button" onClick={onPreferences}><Settings2 aria-hidden="true" /> Email preferences</button>} />}
    </div>
    {error || errorNotice ? <div className={styles.formError} role="alert"><span>{error || errorNotice}</span>{error ? <button className="button-secondary" type="button" disabled={marking} onClick={() => void markAll()}>Retry</button> : null}</div> : null}
    {groups.length ? <button className={styles.preferencesLink} type="button" onClick={onPreferences}><Settings2 aria-hidden="true" /> Email preferences</button> : null}
  </div>
}

export function NotificationPreferencesPage({ state }: { state: CrmState }) {
  const [preferences, setPreferences] = useState<Record<string, boolean>>(state.notificationPreferences || {})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => setPreferences(state.notificationPreferences || {}), [state.notificationPreferences])

  async function save() {
    setSaving(true)
    setError("")
    try {
      await crmAction({ action: "notificationPreferences", preferences })
      await refreshCrm()
      showToast("Email notification preferences saved.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Preferences could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  return <div className="overview-page workflow-page">
    <PageHeader eyebrow="GROWIZ MEDIA / PREFERENCES" title="Email notifications" description="Choose which workspace activity should send an email update." />
    <section className={`overview-panel ${styles.preferencesPanel}`} aria-labelledby="email-preferences-title">
      <div className="workflow-panel-heading"><div><h2 id="email-preferences-title">Activity updates</h2><p>Choose which workspace activity should send you an email. Your updates are delivered through the connected Resend service.</p></div></div>
      <div className={styles.preferenceRows}>{notificationPreferenceLabels.filter(([key]) => (canSeeBilling(state.user.role) || !BILLING_PREFERENCES.includes(key)) && (key !== "newLeads" || state.user.role === "client")).map(([key, label, description]) => <label className={styles.preferenceRow} key={key}>
        <span><strong>{label}</strong><small>{description}</small></span>
        <input type="checkbox" checked={preferences[key] !== false} onChange={(event) => setPreferences((current) => ({ ...current, [key]: event.target.checked }))} aria-label={`Email me about ${label.toLowerCase()}`} />
      </label>)}</div>
      {error ? <div className={styles.formError} role="alert"><span>{error}</span><button className="button-secondary" type="button" disabled={saving} onClick={() => void save()}>Retry</button></div> : null}
      <div className={styles.preferenceFooter}><button className="button-primary" type="button" disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save preferences"}</button></div>
    </section>
  </div>
}
