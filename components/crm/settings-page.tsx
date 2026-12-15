"use client"

import { useState, type FormEvent } from 'react'
import useSWR from 'swr'
import './settings.css'
import { GrowizLoading } from './loading'
import { crmAction, CrmActionError, refreshCrm } from './client-api'
import { responseError } from '@/lib/growiz/response-error.mjs'
import { MetaSyncSettingsCard } from "./meta-auto-sync"
import type { CrmState } from "./types"
import { roleLabel, TEAM_ROLES } from "./roles"

type Settings = { name: string; email: string; timezone: string; currency: string; version: number }
type Backup = { id: string; created_at: number; size_bytes: number | null; status: 'completed' | 'failed'; trigger: 'auto' | 'manual' }
type Backups = { backups: Backup[]; lastBackup: number | null; nextBackup: string }
async function fetcher<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' })
  if (!response.ok) throw new Error(await responseError(response, 'Unable to load settings.'))
  return response.json()
}
const TIMEZONES = ['Asia/Karachi', 'Asia/Dubai', 'Europe/London', 'America/New_York', 'Australia/Sydney', 'UTC']
const formatDate = (value: string | number | null) => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Not yet'
const size = (value: number | null) => value == null ? '—' : value < 1024 ? `${value} B` : value < 1048576 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1048576).toFixed(1)} MB`

function BasicSettings({ initial, reload }: { initial: Settings; reload: () => Promise<unknown> }) {
  const [values, setValues] = useState(initial)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error: boolean }>()
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setNotice(undefined)
    try {
      const response = await crmAction<{ ok: boolean; settings: Settings }>({ action: 'settings', data: values })
      setValues(response.settings); await reload(); await refreshCrm()
      setNotice({ text: 'Settings saved.', error: false })
    } catch (error) {
      setNotice({ text: error instanceof CrmActionError && error.status === 409 ? 'Settings changed elsewhere. Refresh this page before saving again.' : error instanceof Error ? error.message : 'Settings could not be saved.', error: true })
    } finally { setPending(false) }
  }
  return <section className="finance-panel settings-card" aria-labelledby="basic-settings-title">
    <div className="settings-card-heading"><div><h2 id="basic-settings-title">Basic settings</h2><p>Your agency details and defaults.</p></div></div>
    <form className="settings-form" onSubmit={(event) => void save(event)}>
      <label>Agency name<input value={values.name} maxLength={180} required onChange={(event) => setValues({ ...values, name: event.target.value })} /></label>
      <label>Support / contact email<input type="email" maxLength={254} value={values.email} onChange={(event) => setValues({ ...values, email: event.target.value })} /></label>
      <label>Timezone<select value={values.timezone} required onChange={(event) => setValues({ ...values, timezone: event.target.value })}>{Array.from(new Set([values.timezone, ...TIMEZONES].filter(Boolean))).map((zone) => <option key={zone} value={zone}>{zone === 'Asia/Karachi' ? 'Asia/Karachi (Pakistan, UTC+5)' : zone}</option>)}</select></label>
      <label>Default currency<select value={values.currency} onChange={(event) => setValues({ ...values, currency: event.target.value })}>{['PKR','USD','GBP','AUD'].map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></label>
      <div className="settings-actions settings-span-field"><button className="button-primary" disabled={pending} type="submit">{pending ? 'Saving…' : 'Save'}</button>{notice ? <span role={notice.error ? 'alert' : 'status'}>{notice.text}</span> : null}</div>
    </form>
  </section>
}

function BackupCard({ isOwner = false }: { isOwner?: boolean }) {
  const { data, error, mutate } = useSWR<Backups>('/api/growiz/backups', fetcher)
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [restoreId, setRestoreId] = useState('')
  const [confirmText, setConfirmText] = useState('')
  async function runRestore() {
    setPending(true); setNotice('')
    try {
      const response = await fetch(`/api/growiz/backups/${encodeURIComponent(restoreId)}/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: confirmText }) })
      if (!response.ok) throw new Error(await responseError(response, 'The backup could not be restored.'))
      setRestoreId(''); await mutate(); await refreshCrm(); setNotice('Backup restored. A safety backup of the previous data was saved first.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'The backup could not be restored.') }
    finally { setPending(false) }
  }
  async function runBackup() {
    setPending(true); setNotice('')
    try {
      const response = await fetch('/api/growiz/backups', { method: 'POST' })
      if (!response.ok) throw new Error(await responseError(response, 'Backup could not be created.'))
      await mutate(); setNotice('Backup completed.')
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Backup could not be created.'); await mutate() }
    finally { setPending(false) }
  }
  return <section className="finance-panel settings-card" aria-labelledby="backups-title">
    <div className="settings-card-heading settings-backup-heading"><div><h2 id="backups-title">Backups</h2><p>Keep a secure copy of your workspace data.</p></div><button className="button-secondary" type="button" onClick={() => void runBackup()} disabled={pending}>{pending ? <><span aria-hidden="true"><GrowizLoading kind="login" /></span>Backing up…</> : 'Back up now'}</button></div>
    {error ? <p role="alert">{error.message}</p> : !data ? <GrowizLoading kind="dialog" /> : <><p className="settings-status">Automatic daily backup · Last backup: {formatDate(data.lastBackup)} · Next: {formatDate(data.nextBackup)}</p>{data.backups.length ? <ul className="settings-backup-list">{data.backups.map((backup) => <li key={backup.id}><div><strong>{formatDate(backup.created_at)}</strong><span>{size(backup.size_bytes)} · {backup.status === 'completed' ? 'Completed' : 'Failed'} <span className="settings-tag">{backup.trigger === 'auto' ? 'Automatic' : 'Manual'}</span></span></div><span className="settings-backup-actions">{backup.status === 'completed' ? <a className="button-secondary" href={`/api/growiz/backups/${encodeURIComponent(backup.id)}/download`}>Download</a> : <button className="button-secondary" type="button" disabled>Download</button>}{isOwner && backup.status === 'completed' ? <button className="finance-danger-button" type="button" onClick={() => { setRestoreId(backup.id); setConfirmText(''); setNotice('') }}>Restore</button> : null}</span></li>)}</ul> : <p className="settings-empty">No backups yet. The first backup runs automatically tonight.</p>}</>}
    {restoreId ? <div className="finance-reopen" role="dialog" aria-labelledby="restore-title">
      <h3 id="restore-title">Restore the backup from {formatDate(data?.backups.find((item) => item.id === restoreId)?.created_at ?? null)}?</h3>
      <p>Clients, tasks, campaigns, creatives, invoices, payments, expenses, bank entries, meetings and messages go back to how they were at that time. Anything added since is removed. Logins and passwords are not changed. A safety backup of the current data is taken first.</p>
      <label>Type RESTORE to confirm<input value={confirmText} onChange={(event) => setConfirmText(event.target.value)} autoComplete="off" /></label>
      <div><button className="button-secondary" type="button" disabled={pending} onClick={() => setRestoreId('')}>Cancel</button><button className="finance-danger-button" type="button" disabled={pending || confirmText !== 'RESTORE'} onClick={() => void runRestore()}>{pending ? 'Restoring…' : 'Restore backup'}</button></div>
    </div> : null}
    {notice ? <p role="status">{notice}</p> : null}
  </section>
}

type AuditEntry = { id: string; created_at: number; actor: string; actor_name: string; role: string; action: string; kind: string; record_name: string }
type AuditPerson = { email: string; name: string; role: string; count: number }
const AUDIT_GROUPS: Array<{ id: string; label: string }> = [{ id: "", label: "Everyone" }, { id: "owner", label: "Owner" }, { id: "admin", label: "Admins" }, { id: "team", label: "Team members" }, { id: "client", label: "Clients" }]
const groupOfRole = (role: string) => role === "owner" || role === "admin" || role === "client" ? role : (TEAM_ROLES as readonly string[]).includes(role) ? "team" : ""
const ACTION_LABELS: Record<string, string> = {
  metaSyncNow: 'Synced Meta results now', metaSyncSettings: 'Changed Meta auto-sync interval', linkMetaCampaign: 'Linked Meta campaign for', syncMetaCampaign: 'Synced Meta results for', setClientMetaAccount: 'Set Meta ad account for', editBankEntry: 'Edited bank entry', deleteBankEntry: 'Deleted bank entry', deleteRecord: 'Deleted',
  create: "Created", update: "Updated", member: "Changed access for", inviteMember: "Invited", assignClientTeam: "Changed client team for",
  settings: "Updated workspace settings", businessProfile: "Updated business profile", convert: "Converted lead", createClientTask: "Requested task",
  message: "Messaged on", concern: "Raised a concern on", resolveConcern: "Resolved concern on", reviewAsset: "Reviewed", submitAssetForReview: "Submitted for review",
  assetComment: "Commented on", moveAsset: "Moved", assetFolder: "Changed folder", deleteAssets: "Deleted files from", deleteAssetFolder: "Deleted folder",
  reportPayment: "Reported payment for", confirmPaymentReport: "Confirmed payment for", settleInvoice: "Recorded full payment for", bankEntry: "Bank entry",
  saveMeeting: "Saved meeting", meetingActionToTask: "Created task from meeting", setCampaignSharing: "Changed client sharing for", saveCampaignSnapshot: "Updated results for",
  logTime: "Logged time on", passwordReset: "Reset their password", delete: "Deleted", reopenInvoice: "Reversed payment and reopened", restoreBackup: "Restored backup from", createOnboardingTasks: "Created onboarding checklist for", requestClientAccess: "Requested access to",
}
const KIND_LABELS: Record<string, string> = { task: "task", client: "client", lead: "lead", campaign: "campaign", creative: "creative", asset: "asset", invoice: "invoice", payment: "payment", expense: "expense", bank: "bank account" }

function ActivityLogCard() {
  const [group, setGroup] = useState('')
  const [actor, setActor] = useState('')
  const params = new URLSearchParams({ route: 'crm', scope: 'audit' })
  if (group) params.set('group', group)
  if (actor) params.set('actor', actor)
  const { data, error } = useSWR<{ entries: AuditEntry[]; people?: AuditPerson[] }>(`/api?${params.toString()}`, fetcher, { refreshInterval: 60000, keepPreviousData: true })
  const [query, setQuery] = useState('')
  // People in the chosen group, for the person filter (kept from the last reply while a new filter loads).
  const people = (data?.people || []).filter((person) => !group || groupOfRole(person.role) === group)
  const filterLabel = actor ? (people.find((person) => person.email === actor)?.name || actor) : AUDIT_GROUPS.find((item) => item.id === group)?.label || 'Everyone'
  const entries = (data?.entries || []).filter((entry) => `${entry.actor_name} ${entry.actor} ${entry.record_name} ${entry.action} ${entry.kind}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="finance-panel settings-card" aria-labelledby="activity-title">
    <div className="settings-card-heading"><div><h2 id="activity-title">Activity log</h2><p>Who created, changed, approved, paid or deleted what. Visible to admins only. Latest 300 changes.</p></div></div>
    <div className="settings-activity-filters">
      <label><span>People</span><select aria-label="Filter activity by people" value={group} onChange={(event) => { setGroup(event.target.value); setActor('') }}>{AUDIT_GROUPS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <label><span>Person</span><select aria-label="Filter activity by person" value={actor} onChange={(event) => setActor(event.target.value)}><option value="">{group ? `All ${AUDIT_GROUPS.find((item) => item.id === group)?.label.toLowerCase()}` : 'All people'}</option>{people.map((person) => <option key={person.email} value={person.email}>{person.name}{person.role ? ` · ${person.role === 'client' ? 'Client' : roleLabel(person.role as never)}` : ''}</option>)}</select></label>
      {group || actor ? <button type="button" className="button-secondary" onClick={() => { setGroup(''); setActor('') }}>Clear filter</button> : null}
    </div>
    {data ? <p className="settings-activity-showing">Showing {entries.length} {entries.length === 1 ? 'change' : 'changes'} by <strong>{filterLabel}</strong>{query.trim() ? ` matching "${query.trim()}"` : ''}</p> : null}
    <label className="settings-activity-search"><span className="sr-only">Search activity</span><input type="search" placeholder="Search by person, record or action" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
    {error ? <p role="alert">{error.message}</p> : !data ? <GrowizLoading kind="dialog" /> : entries.length ? <ul className="settings-activity-list">{entries.map((entry) => <li key={entry.id}>
      <span><strong>{entry.actor_name || entry.actor}</strong> <small>{entry.role}</small></span>
      <span>{ACTION_LABELS[entry.action] || entry.action} {entry.kind && !['settings', 'businessProfile', 'passwordReset'].includes(entry.action) ? <em>{KIND_LABELS[entry.kind] || entry.kind}</em> : null} {entry.record_name ? <b>{entry.record_name}</b> : null}</span>
      <time>{formatDate(entry.created_at)}</time>
    </li>)}</ul> : <p className="settings-status">No activity recorded yet.</p>}
  </section>
}

export function SettingsPage({ isOwner = false, state = null }: { isOwner?: boolean; state?: CrmState | null }) {
  const { data, error, mutate } = useSWR<{ settings: Settings }>('/api?route=crm&scope=settings', fetcher)
  return <div className="settings-page"><header className="page-header"><div><h1>Settings</h1></div></header>{error ? <p role="alert">{error.message}</p> : !data ? <GrowizLoading kind="tab" /> : <div className="settings-grid"><BasicSettings initial={data.settings} reload={() => mutate()} /><BackupCard isOwner={isOwner} />{state ? <div className="settings-span"><MetaSyncSettingsCard state={state} /></div> : null}<div className="settings-span"><ActivityLogCard /></div></div>}</div>
}
