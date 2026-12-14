"use client"

import { useCallback, useEffect, useState } from "react"
import { BarChart3, Check, CircleDollarSign, FileSignature, GitBranch, History, PlugZap, Sparkles, X } from "lucide-react"
import type { CrmRecord, CrmState } from "./types"
import { crmAction } from "./client-api"
import { confirmAction } from "./confirm-dialog"
import { showToast } from "./feedback"
import { EmptyState, PageHeader } from "./design-system"
import { LeadsPage } from "./leads-page"
import { ClientQuality } from "./lead-quality-page"
import { ClientMetaCard } from "./meta-ads"
import { AdsManager, type DateRangeValue } from "./ads-manager"
import { PipelinePage } from "./pipeline-page"
import type { Lead } from "./leads-shared"
import "./portal.css"

export const AGENCY_CLIENT_ID = "growiz-agency"
type DocLink = { id: string; name: string; number: string; status: string } | null
export type Deal = { leadId: string; client: { id: string; name: string; status: string } | null; trialStart: string; trialEnd: string; trialDay: number; trialOver: boolean; proposal: DocLink; contract: DocLink; monthlyFee: number; package: string; convertedAt: number }
type Profile = { record: CrmRecord; serviceAccount: string; sheetsReady: boolean }
type Tab = "pipeline" | "quality" | "ads" | "previous"

/** Growiz Media's own sales pipeline (owner and admins): Meta lead forms, Google Sheets, Conversions API, Ads Manager. */
export function AgencyPipelinePage({ state, onCreate, onEdit, onOpenClient, onNavigate }: { state: CrmState; onCreate: () => void; onEdit: (record: CrmRecord) => void; onOpenClient: (id: string) => void; onNavigate: (route: string) => void }) {
  const [tab, setTab] = useState<Tab>("pipeline")
  const [profile, setProfile] = useState<Profile | null>(null)
  const [deals, setDeals] = useState<Record<string, Deal>>({})
  const [range, setRange] = useState<DateRangeValue>({ preset: "last_30d", since: "", until: "" } as DateRangeValue)
  const loadProfile = useCallback(async () => { try { setProfile(await crmAction<Profile>({ action: "agencyProfile" })) } catch (reason) { showToast(reason instanceof Error ? reason.message : "Agency settings could not be loaded.") } }, [])
  const loadDeals = useCallback(async () => { try { setDeals((await crmAction<{ deals: Record<string, Deal> }>({ action: "agencyDealsList" })).deals) } catch { /* shown on next action */ } }, [])
  useEffect(() => { void loadProfile(); void loadDeals() }, [loadProfile, loadDeals])

  const tabs: Array<[Tab, string, typeof GitBranch]> = [["pipeline", "Pipeline", GitBranch], ["quality", "Performance & connections", PlugZap], ["ads", "Ads Manager", BarChart3], ["previous", "Earlier pipeline", History]]
  const nav = <nav className="portal-tabs agency-tabs" aria-label="Sales pipeline sections">{tabs.map(([id, label, Icon]) => <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}><Icon aria-hidden="true" />{label}</button>)}</nav>

  if (tab === "pipeline") return <div className="agency-pipeline">{nav}<LeadsPage state={state} scope="agency" onLoaded={() => void loadDeals()} dealPanel={(lead, reload) => <DealPanel key={lead.id} lead={lead} deal={deals[lead.id]} onChanged={(deal) => { if (deal) setDeals((current) => ({ ...current, [lead.id]: deal })); reload() }} onNavigate={onNavigate} onOpenClient={onOpenClient} />} /></div>
  if (tab === "previous") return <div className="agency-pipeline">{nav}<PipelinePage state={state} onCreate={onCreate} onEdit={onEdit} onOpenClient={onOpenClient} /></div>
  if (!profile) return <div className="agency-pipeline">{nav}<div className="leads-skeleton" aria-busy="true"><span /><span /><span /><span /></div></div>
  if (tab === "ads") return <div className="agency-pipeline">{nav}{profile.record.data.metaAdAccountId ? <AdsManager state={{ ...state, records: [profile.record] }} /> : <><PageHeader eyebrow="GROWIZ MEDIA · SALES" title="Ads Manager" /><EmptyState title="Link your Meta ad account first" description="Open Performance & connections and link the ad account that runs Growiz Media's own ads." action={<button className="button-primary" type="button" onClick={() => setTab("quality")}>Link ad account</button>} /></>}</div>
  return <div className="agency-pipeline">{nav}
    <section className="overview-panel agency-meta-card"><ClientMetaCard client={profile.record} state={state} isAdmin /></section>
    <ClientQuality isAdmin clientId={AGENCY_CLIENT_ID} clientName="Growiz Media sales" eyebrow="SALES PERFORMANCE" range={range} onRange={setRange} serviceAccount={profile.serviceAccount} sheetsReady={profile.sheetsReady} />
  </div>
}

const STEPS = ["Qualified", "Free trial", "Proposal", "Contract", "Client"]
function DealPanel({ lead, deal, onChanged, onNavigate, onOpenClient }: { lead: Lead; deal?: Deal; onChanged: (deal: Deal | null) => void; onNavigate: (route: string) => void; onOpenClient: (id: string) => void }) {
  const [busy, setBusy] = useState("")
  const [fee, setFee] = useState(deal?.monthlyFee ? String(deal.monthlyFee) : "")
  const [clientName, setClientName] = useState(deal?.client?.name || lead.name)
  const won = lead.stage === "won", lost = lead.stage === "lost"
  const stepIndex = deal?.convertedAt || won ? 4 : deal?.contract ? 3 : deal?.proposal ? 2 : deal?.trialStart ? 1 : ["interested", "meeting"].includes(lead.stage) ? 0 : -1
  async function run(action: string, extra: Record<string, unknown> = {}, done = "") {
    setBusy(action)
    try { const result = await crmAction<{ deal: Deal | null }>({ action, leadId: lead.id, clientName, ...(fee ? { monthlyFee: Number(fee) } : {}), ...extra }); onChanged(result.deal); if (done) showToast(done); return result.deal }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "That did not work.") ; return null }
    finally { setBusy("") }
  }
  async function convert() {
    const unsigned = deal?.contract && deal.contract.status !== "Signed"
    if (!await confirmAction({ title: `Make ${clientName} a client?`, message: `${unsigned ? "The contract is not signed yet. " : ""}The client becomes Active${fee ? ` at PKR ${Number(fee).toLocaleString("en")} a month` : ""}, the onboarding workflow creates its tasks, and Meta receives the Converted event.`, confirmLabel: "Convert to client" })) return
    await run("agencyConvert", {}, "Converted. Onboarding tasks created.")
  }
  return <section className="deal-panel" aria-label="Deal progress">
    <h3><Sparkles aria-hidden="true" /> Deal</h3>
    <ol className="deal-steps">{STEPS.map((label, index) => <li key={label} className={index <= stepIndex ? "is-done" : index === stepIndex + 1 && !lost ? "is-next" : ""}><span>{index <= stepIndex ? <Check aria-hidden="true" /> : index + 1}</span>{label}</li>)}</ol>
    {lost ? <p className="portal-muted">This lead is lost{deal?.client ? `; the trial client ${deal.client.name} was closed` : ""}.</p> : null}
    {!won && !lost ? <div className="deal-fields">
      <label>Client name<input value={clientName} maxLength={180} onChange={(event) => setClientName(event.target.value)} /></label>
      <label>Monthly fee (PKR)<input inputMode="decimal" value={fee} placeholder="e.g. 45000" onChange={(event) => setFee(event.target.value.replace(/[^\d.]/g, ""))} /></label>
    </div> : null}
    {deal?.trialStart ? <p className="deal-line"><b>Free trial</b> {deal.trialStart} to {deal.trialEnd} · {deal.trialOver ? "ended: decide next step" : `day ${deal.trialDay} of 7`}</p> : null}
    {deal?.proposal ? <p className="deal-line"><b>Proposal</b> {deal.proposal.number} · {deal.proposal.status}</p> : null}
    {deal?.contract ? <p className="deal-line"><b>Contract</b> {deal.contract.number} · {deal.contract.status}</p> : null}
    {deal?.client ? <p className="deal-line"><b>Client record</b> <button type="button" className="inline-action" onClick={() => onOpenClient(deal.client!.id)}>{deal.client.name} · {deal.client.status}</button></p> : null}
    {!won && !lost ? <div className="deal-actions">
      {!deal?.trialStart ? <button className="button-secondary" type="button" disabled={Boolean(busy)} onClick={() => void run("agencyStartTrial", {}, "Free trial started. Trial tasks created for the team.")}><Sparkles aria-hidden="true" /> Start 7-day trial</button> : null}
      {!deal?.proposal ? <button className="button-secondary" type="button" disabled={Boolean(busy)} onClick={() => void run("agencyCreateDocument", { docType: "proposal" }, "Proposal drafted. Edit and send it from Documents.")}><FileSignature aria-hidden="true" /> Draft proposal</button> : null}
      {!deal?.contract ? <button className="button-secondary" type="button" disabled={Boolean(busy)} onClick={() => void run("agencyCreateDocument", { docType: "agreement" }, "Contract drafted. Edit and send it for signature from Documents.")}><FileSignature aria-hidden="true" /> Draft contract</button> : null}
      {deal?.proposal || deal?.contract ? <button className="button-secondary" type="button" onClick={() => onNavigate("documents")}>Open Documents</button> : null}
      <button className="button-primary" type="button" disabled={Boolean(busy)} onClick={() => void convert()}><CircleDollarSign aria-hidden="true" /> Convert to client</button>
    </div> : null}
    {!won && !lost && deal?.client ? <button className="deal-lost" type="button" disabled={Boolean(busy)} onClick={async () => { if (await confirmAction({ title: "Mark as lost?", message: "The lead moves to Lost and the trial client is closed.", confirmLabel: "Mark lost", tone: "danger" })) void run("agencyMarkLost", { reason: "Not interested" }, "Marked as lost.") }}><X aria-hidden="true" /> Lost after trial</button> : null}
  </section>
}
