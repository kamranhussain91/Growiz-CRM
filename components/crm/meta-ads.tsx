"use client"

import { useEffect, useState } from "react"
import { RefreshCw, Link2, Unlink } from "lucide-react"
import { crmAction, refreshCrm } from "./client-api"
import type { CrmRecord, CrmState } from "./types"
import { confirmAction } from "./confirm-dialog"

type MetaAccount = { id: string; name: string; currency: string; status: string }
type MetaCampaign = { id: string; name: string; status: string; objective: string }

const statusLabel = (value: string) => value ? value.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : ""

export function syncedLabel(value: unknown) {
  const at = Number(value || 0)
  if (!at) return "Never synced"
  const minutes = Math.round((Date.now() - at) / 60000)
  if (minutes < 1) return "Synced just now"
  if (minutes < 60) return `Synced ${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `Synced ${hours} h ago`
  return `Synced ${new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
}

/** Clients → Profile: which Meta ad account belongs to this client (admins choose it). */
export function ClientMetaCard({ client, state, isAdmin }: { client: CrmRecord; state: CrmState; isAdmin: boolean }) {
  const current = String(client.data.metaAdAccountId || "")
  const [accounts, setAccounts] = useState<MetaAccount[] | null>(null)
  const [choice, setChoice] = useState(current)
  const [rate, setRate] = useState(String(client.data.metaFxRate || ""))
  const savedShare = client.data.metaShareSpend === "true"
  const [shareSpend, setShareSpend] = useState(savedShare)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const connected = state.meta?.connected === true

  useEffect(() => {
    if (!isAdmin || !connected) return
    let live = true
    crmAction<{ ok?: boolean; accounts?: MetaAccount[] }>({ action: "metaAdAccounts" })
      .then((result) => { if (live) setAccounts(result.accounts || []) })
      .catch((cause) => { if (live) { setAccounts([]); setError(cause instanceof Error ? cause.message : "Meta ad accounts could not be loaded.") } })
    return () => { live = false }
  }, [isAdmin, connected])

  const linkedElsewhere = new Map(state.records.filter((record) => record.kind === "client" && record.id !== client.id && record.data.metaAdAccountId).map((record) => [String(record.data.metaAdAccountId), record.name]))
  const selected = accounts?.find((account) => account.id === choice)
  const currentAccount = accounts?.find((account) => account.id === current)
  const needsRate = Boolean(selected && selected.currency !== "PKR")

  async function save() {
    setBusy(true); setError(""); setNotice("")
    try {
      await crmAction({ action: "setClientMetaAccount", id: client.id, version: client.version, account: choice, fxRate: needsRate ? rate : "", shareSpend })
      await refreshCrm()
      setNotice(choice ? "Meta ad account linked. Link each campaign from Campaigns → open a campaign." : "Meta ad account removed.")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The Meta ad account could not be saved.")
    } finally { setBusy(false) }
  }

  if (!isAdmin) return current ? <section className="meta-card"><div className="meta-card-head"><h3>Meta Ads</h3><span className="meta-pill is-on">Connected</span></div><p className="meta-muted">Campaign results update automatically every day.</p></section> : null

  return <section className="meta-card">
    <div className="meta-card-head"><div><h3>Meta Ads</h3><p className="meta-muted">Import campaign results from this client’s ad account.</p></div>{current ? <span className="meta-pill is-on">Linked</span> : <span className="meta-pill">Not linked</span>}</div>
    {!connected ? <p className="meta-muted">Meta isn’t connected yet. Add <code>META_ACCESS_TOKEN</code> in Vercel → Settings → Environment Variables, then redeploy.</p> : <>
      {current ? <p className="meta-current"><strong>{currentAccount?.name || current}</strong> <span>{current}{currentAccount ? ` · ${currentAccount.currency} · ${currentAccount.status}` : ""}</span></p> : null}
      <div className="meta-form-row">
        <label>Ad account<select value={choice} disabled={busy || accounts === null} onChange={(event) => setChoice(event.target.value)}>
          <option value="">{accounts === null ? "Loading ad accounts…" : "No ad account"}</option>
          {(accounts || []).map((account) => <option key={account.id} value={account.id} disabled={linkedElsewhere.has(account.id)}>{account.name} · {account.currency}{account.status !== "Active" ? ` · ${account.status}` : ""}{linkedElsewhere.has(account.id) ? ` (linked to ${linkedElsewhere.get(account.id)})` : ""}</option>)}
        </select></label>
        {needsRate ? <label>PKR per 1 {selected?.currency}<input type="number" min="0" step="0.01" value={rate} placeholder="e.g. 280" onChange={(event) => setRate(event.target.value)} /></label> : null}
        <button className="button-primary" type="button" disabled={busy || accounts === null || (choice === current && shareSpend === savedShare && (!needsRate || rate === String(client.data.metaFxRate || "")))} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
      </div>
      {choice ? <label className="meta-share-toggle"><input type="checkbox" checked={shareSpend} disabled={busy} onChange={(event) => setShareSpend(event.target.checked)} /><span><strong>Show ad spend to this client</strong><small>When off, the client sees results, reach, clicks and CTR in Ads Manager, but no spend, CPC, CPM or cost per result.</small></span></label> : null}
      {accounts && !accounts.length && !error ? <p className="meta-muted">No ad accounts found. Assign them to the Growiz CRM system user in Business settings.</p> : null}
    </>}
    {error ? <p className="meta-error" role="alert">{error}</p> : null}
    {notice ? <p className="meta-notice" role="status">{notice}</p> : null}
  </section>
}

/** Campaign drawer: link a CRM campaign to a Meta campaign and sync results. */
export function CampaignMetaPanel({ campaign, state, canEdit }: { campaign: CrmRecord; state: CrmState; canEdit: boolean }) {
  const client = state.records.find((record) => record.id === campaign.client && record.kind === "client")
  const account = String(client?.data.metaAdAccountId || "")
  const linkedId = String(campaign.data.metaCampaignId || "")
  const [options, setOptions] = useState<MetaCampaign[] | null>(null)
  const [choice, setChoice] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const connected = state.meta?.connected === true

  useEffect(() => {
    if (!canEdit || !connected || !account || linkedId || !campaign.client) return
    let live = true
    crmAction<{ ok?: boolean; campaigns?: MetaCampaign[] }>({ action: "metaCampaigns", client: campaign.client })
      .then((result) => { if (live) setOptions(result.campaigns || []) })
      .catch((cause) => { if (live) { setOptions([]); setError(cause instanceof Error ? cause.message : "Meta campaigns could not be loaded.") } })
    return () => { live = false }
  }, [canEdit, connected, account, linkedId, campaign.client])

  async function run(payload: Record<string, unknown>, done: string) {
    setBusy(true); setError(""); setNotice("")
    try {
      await crmAction(payload)
      await refreshCrm()
      setNotice(done)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Meta could not be reached.")
      await refreshCrm()
    } finally { setBusy(false) }
  }

  if (!canEdit) return null
  const linkedElsewhere = new Set(state.records.filter((record) => record.kind === "campaign" && record.id !== campaign.id && record.data.metaCampaignId).map((record) => String(record.data.metaCampaignId)))

  // Linked campaigns: results are shown above, so only a small line with the link and Unlink.
  if (linkedId && connected && account) return <div className="meta-link-line">
    <span><strong>Meta campaign:</strong> {String(campaign.data.metaName || linkedId)}{campaign.data.metaStatus ? ` · ${statusLabel(String(campaign.data.metaStatus))}` : ""}</span>
    {campaign.data.metaError ? <em title={String(campaign.data.metaError)}>Sync issue</em> : null}
    <button type="button" disabled={busy} onClick={() => void confirmAction({ title: "Stop importing from Meta?", message: "Imported weekly numbers are removed. Your manual snapshots stay.", confirmLabel: "Unlink" }).then((ok) => { if (ok) void run({ action: "linkMetaCampaign", id: campaign.id, version: campaign.version, metaCampaignId: "" }, "Unlinked from Meta.") })}><Unlink aria-hidden="true" />Unlink</button>
    {error ? <p className="meta-error" role="alert">{error}</p> : null}
  </div>

  return <section className="meta-card meta-campaign-card">
    <div className="meta-card-head"><div><h3>Meta Ads</h3><p className="meta-muted">{linkedId ? "Results update automatically from Ads Manager." : "Link to Ads Manager to import results automatically."}</p></div>{linkedId ? <span className="meta-pill is-on">Live sync</span> : <span className="meta-pill">Manual</span>}</div>
    {!connected ? <p className="meta-muted">Meta isn’t connected yet. Ask an admin to add the Meta token in Vercel.</p>
      : !account ? <p className="meta-muted">Link {client?.name || "this client"}’s ad account first: Clients → {client?.name || "client"} → Profile → Meta Ads.</p>
      : linkedId ? <>
        <p className="meta-current"><strong>{String(campaign.data.metaName || linkedId)}</strong> <span>{statusLabel(String(campaign.data.metaStatus || ""))}{campaign.data.resultType ? ` · Results = ${String(campaign.data.resultType).toLowerCase()}` : ""}</span></p>
        {campaign.data.metaError ? <p className="meta-error" role="alert">Last sync failed: {String(campaign.data.metaError)}</p> : null}
        <div className="meta-form-row">
          <button className="button-primary" type="button" disabled={busy} onClick={() => void run({ action: "syncMetaCampaign", id: campaign.id }, "Results updated from Meta.")}><RefreshCw aria-hidden="true" />{busy ? "Syncing…" : "Sync now"}</button>
          <button className="button-secondary" type="button" disabled={busy} onClick={() => void confirmAction({ title: "Stop importing from Meta?", message: "Imported weekly numbers are removed. Your manual snapshots stay.", confirmLabel: "Unlink" }).then((ok) => { if (ok) void run({ action: "linkMetaCampaign", id: campaign.id, version: campaign.version, metaCampaignId: "" }, "Unlinked from Meta.") })}><Unlink aria-hidden="true" />Unlink</button>
        </div>
      </> : <div className="meta-form-row">
        <label>Meta campaign<select value={choice} disabled={busy || options === null} onChange={(event) => setChoice(event.target.value)}>
          <option value="">{options === null ? "Loading campaigns…" : options.length ? "Choose a campaign…" : "No campaigns in this ad account"}</option>
          {(options || []).map((item) => <option key={item.id} value={item.id} disabled={linkedElsewhere.has(item.id)}>{item.name} · {statusLabel(item.status)}{linkedElsewhere.has(item.id) ? " (already linked)" : ""}</option>)}
        </select></label>
        <button className="button-primary" type="button" disabled={busy || !choice} onClick={() => void run({ action: "linkMetaCampaign", id: campaign.id, version: campaign.version, metaCampaignId: choice }, "Linked. Results imported from Meta.")}><Link2 aria-hidden="true" />{busy ? "Importing…" : "Link & import"}</button>
      </div>}
    {error ? <p className="meta-error" role="alert">{error}</p> : null}
    {notice ? <p className="meta-notice" role="status">{notice}</p> : null}
  </section>
}
