"use client"

import { useEffect, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"
import { crmAction, refreshCrm } from "./client-api"
import type { CrmMetaSync, CrmState } from "./types"
import { canSeeCampaigns } from "./roles"
import { showToast } from "./feedback"

const TICK_MS = 5 * 60 * 1000
export const SYNC_OPTIONS = [
  { value: 30, label: "Every 30 minutes" },
  { value: 60, label: "Every hour" },
  { value: 180, label: "Every 3 hours" },
  { value: 360, label: "Every 6 hours" },
  { value: 720, label: "Every 12 hours" },
  { value: 0, label: "Off (daily backup only)" },
]

export function intervalLabel(minutes: number) {
  if (!minutes) return "Off"
  return minutes < 60 ? `every ${minutes} min` : minutes === 60 ? "every hour" : `every ${minutes / 60} hours`
}

export function agoLabel(at: number) {
  if (!at) return "never"
  const minutes = Math.round((Date.now() - at) / 60000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
}

/**
 * While anyone who can see campaigns (admins, team, clients) has the CRM open, ask the server every 5 minutes whether the Meta sync is due.
 * The server decides (based on the interval in Settings), so several open tabs never sync more than once.
 */
export function useMetaAutoSync(state: CrmState | null) {
  const enabled = Boolean(state && state.meta?.connected && canSeeCampaigns(state.user.role) && !state.user.clientStaff && state.user.clientRole !== "accountant" && Number(state.meta.sync?.intervalMinutes || 0) > 0)
  const knownRun = Number(state?.meta?.sync?.lastRunAt || 0)
  const knownRef = useRef(knownRun)
  knownRef.current = knownRun
  useEffect(() => {
    if (!enabled) return
    let stopped = false
    const tick = async () => {
      if (stopped || document.visibilityState === "hidden") return
      try {
        const result = await crmAction<{ ok?: boolean; ran?: boolean; status?: { lastRunAt?: number } }>({ action: "metaSyncTick" })
        // A sync ran (here, in another tab, or by the scheduler): reload so every open view shows the new numbers.
        if (result.ran || Number(result.status?.lastRunAt || 0) > knownRef.current) await refreshCrm()
      } catch { /* the next tick retries */ }
    }
    const first = window.setTimeout(() => void tick(), 15000)
    const timer = window.setInterval(() => void tick(), TICK_MS)
    const onVisible = () => { if (document.visibilityState === "visible") void tick() }
    document.addEventListener("visibilitychange", onVisible)
    return () => { stopped = true; window.clearTimeout(first); window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible) }
  }, [enabled])
}

/** One-line status for the Campaigns toolbar. */
export function MetaSyncStatus({ sync }: { sync?: CrmMetaSync }) {
  if (!sync) return null
  const failed = Number(sync.lastResult?.failed || 0)
  return <span className={`meta-sync-status ${failed || sync.lastResult?.error ? "is-warning" : ""}`} title={sync.lastResult?.error || (failed ? `${failed} campaign(s) failed in the last sync` : "")}>
    <RefreshCw aria-hidden="true" /> Auto-sync {intervalLabel(sync.intervalMinutes)} · last {agoLabel(sync.lastRunAt)}
  </span>
}

/** Settings → Meta Ads auto-sync. */
export function MetaSyncSettingsCard({ state }: { state: CrmState }) {
  const sync = state.meta?.sync
  const [interval, setIntervalValue] = useState(Number(sync?.intervalMinutes ?? 60))
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  useEffect(() => { setIntervalValue(Number(sync?.intervalMinutes ?? 60)) }, [sync?.intervalMinutes])
  if (!state.meta?.connected) return <section className="settings-card meta-sync-card">
    <div className="meta-sync-card-head"><div><h2>Meta Ads auto-sync</h2><p>Connect Meta first: add META_ACCESS_TOKEN in Vercel → Settings → Environment Variables.</p></div></div>
  </section>

  async function saveInterval(next: number) {
    setIntervalValue(next); setBusy("interval"); setError("")
    try { await crmAction({ action: "metaSyncSettings", intervalMinutes: next }); await refreshCrm(); showToast(next ? `Auto-sync set to ${intervalLabel(next)}.` : "Auto-sync turned off. The daily backup sync still runs.") }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The interval could not be saved.") }
    finally { setBusy("") }
  }
  async function syncNow() {
    setBusy("sync"); setError("")
    try {
      const result = await crmAction<{ ok?: boolean; result?: { synced?: number; failed?: number; error?: string } }>({ action: "metaSyncNow" })
      await refreshCrm()
      if (result.result?.error) setError(result.result.error)
      else showToast(`Synced ${Number(result.result?.synced || 0)} campaign${result.result?.synced === 1 ? "" : "s"} from Meta${result.result?.failed ? ` · ${result.result.failed} failed` : ""}.`)
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Meta could not be synced.") }
    finally { setBusy("") }
  }

  const last = sync?.lastResult
  const appUrl = typeof window === "undefined" ? "" : window.location.origin
  return <section className="settings-card meta-sync-card">
    <div className="meta-sync-card-head">
      <div><h2>Meta Ads auto-sync</h2><p>Campaign results are imported from Ads Manager automatically. Pick how often.</p></div>
      <button className="button-primary" type="button" disabled={Boolean(busy)} onClick={() => void syncNow()}><RefreshCw className={busy === "sync" ? "is-spinning" : ""} aria-hidden="true" />{busy === "sync" ? "Syncing…" : "Sync now"}</button>
    </div>
    <div className="meta-sync-grid">
      <label><span>Sync interval</span><select value={interval} disabled={Boolean(busy)} onChange={(event) => void saveInterval(Number(event.target.value))}>{SYNC_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <div><span>Last sync</span><strong>{agoLabel(sync?.lastRunAt || 0)}</strong><small>{last ? `${Number(last.synced || 0)} updated${last.failed ? ` · ${last.failed} failed` : ""}${sync?.lastSource ? ` · ${sync.lastSource === "crm" ? "while the CRM was open" : sync.lastSource === "scheduler" ? "by the scheduler" : sync.lastSource === "daily" ? "daily backup" : "manual"}` : ""}` : "Waiting for the first sync"}</small></div>
      <div><span>Next sync</span><strong>{sync?.intervalMinutes ? (sync.nextRunAt <= Date.now() ? "Due now" : new Date(sync.nextRunAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })) : "Off"}</strong><small>{sync?.intervalMinutes ? "Runs while anyone (team or client) has the CRM open, and by your scheduler" : "Only the daily 9:00 AM backup sync runs"}</small></div>
    </div>
    {last?.error ? <p className="meta-error" role="alert">Last sync: {last.error}</p> : null}
    {error ? <p className="meta-error" role="alert">{error}</p> : null}
    <SchedulerHealth lastCallAt={state.scheduler?.lastCallAt || 0} />
    <details className="meta-sync-scheduler">
      <summary>Keep syncing when nobody has the CRM open (free scheduler)</summary>
      <ol>
        <li>Create a free account at <strong>cron-job.org</strong> and click <strong>Create cronjob</strong>.</li>
        <li>URL: <code>{appUrl}/api/growiz/meta/sync</code></li>
        <li>Schedule: <strong>every 30 minutes</strong> (the CRM still follows the interval above).</li>
        <li>Advanced → Headers: add <code>Authorization</code> = <code>Bearer YOUR_CRON_SECRET</code> (the CRON_SECRET value from Vercel → Settings → Environment Variables).</li>
        <li>Save. Within the next run, “Last sync” here shows “by the scheduler”.</li>
      </ol>
    </details>
  </section>
}

/** Shows whether cron-job.org is still calling the sync address (every 10 minutes keeps Meta and lead sheets fresh). */
function SchedulerHealth({ lastCallAt }: { lastCallAt: number }) {
  // eslint-disable-next-line react-hooks/purity -- a status line computed when the card renders
  const minutes = lastCallAt ? Math.round((Date.now() - lastCallAt) / 60000) : -1
  const ok = minutes >= 0 && minutes <= 20
  return <p className={`scheduler-health ${ok ? "is-ok" : "is-warn"}`} role="status">
    <span aria-hidden="true" />
    {minutes < 0 ? "Scheduler: no call received yet. Set cron-job.org to call the sync address every 10 minutes." : ok ? `Scheduler working · last call ${minutes < 1 ? "just now" : `${minutes} min ago`}` : `Scheduler stopped? Last call ${minutes >= 120 ? `${Math.round(minutes / 60)} h` : `${minutes} min`} ago. Check the job in cron-job.org (every 10 minutes).`}
  </p>
}
