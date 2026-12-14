"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { ArrowDown, ArrowLeft, ArrowUp, Check, Download, FilePlus2, FileSignature, ImagePlus, Palette, PenLine, Plus, Send, Trash2, Undo2, X } from "lucide-react"
import type { CrmState } from "./types"
import { crmAction } from "./client-api"
import { confirmAction } from "./confirm-dialog"
import { showToast } from "./feedback"
import { EmptyState, PageHeader } from "./design-system"
import { uploadGrowizFile } from "./file-upload"
import { clientRoleOf, isAdminRole } from "./roles"
import { AGENCY_PROFILE } from "@/public/invoice-pdf.mjs"
import { downloadAgreement } from "@/public/document-pdf.mjs"
import "./leads.css"
import "./portal.css"

type Section = { id: string; heading: string; body: string }
type Signature = { name: string; at: number; email?: string; ip?: string; title?: string } | null
export type Doc = {
  id: string; version: number; client: string; clientName: string; name: string; docType: "agreement" | "proposal"; number: string; status: string
  sections: Section[]; fee: { amount: number; currency: string; period: string } | null; startDate: string; clientSnapshot: { name?: string; address?: string; email?: string; contact?: string }
  contentHash: string; sentAt: number; signedAt: number; createdAt: number; updatedAt: number; clientSignature: Signature; agencySignature: Signature
  changeRequests: Array<{ id: string; by: string; text: string; at: number }>; activity: Array<{ id: string; text: string; actor: string; created: number }>
}
type Template = { id: string; version: number; name: string; docType: "agreement" | "proposal"; description: string; sections: Section[] }
type BrandKit = { id: string; version: number; client: string; clientName: string; colors: Array<{ name: string; hex: string }>; fonts: Array<{ name: string; usage: string }>; guidelines: string; links: Array<{ label: string; url: string }>; files: Array<{ id: string; name: string; type: string; size: number }>; updatedAt: number; updatedBy: string }

const CURRENCIES = ["PKR", "USD", "AED", "SAR", "GBP", "EUR", "AUD", "CAD"]
const STATUS_CLASS: Record<string, string> = { Draft: "is-draft", "Awaiting signature": "is-waiting", "Changes requested": "is-changes", "Awaiting countersignature": "is-counter", Signed: "is-signed", Accepted: "is-signed", Void: "is-void" }
const when = (ms: number) => ms ? new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" }).format(new Date(ms)) : ""
const whenTime = (ms: number) => ms ? new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(ms)) : ""
const typeLabel = (doc: { docType: string }) => doc.docType === "agreement" ? "Agreement" : "Proposal"
const clientStatus = (status: string) => status === "Awaiting signature" ? "Ready for your signature" : status === "Awaiting countersignature" ? "Signed by you · awaiting Growiz Media" : status

export function DocumentsPage({ state, onNavigate }: { state: CrmState; onNavigate: (route: string) => void }) {
  const admin = isAdminRole(state.user.role)
  const portalRole = clientRoleOf(state.user)
  const seesAgreements = admin || portalRole === "owner"
  // Clients see only their agreements; templates and brand kits are for the agency owner and admins.
  const tabs = [...(seesAgreements ? ["Agreements & proposals"] : []), ...(admin ? ["Templates", "Brand kit"] : [])] as const
  const [tab, setTab] = useState<string>(tabs[0])
  return <div className="portal-page documents-page">
    <PageHeader eyebrow="DOCUMENTS" title="Documents" description={admin ? "Agreements and proposals with e-signature, reusable templates, and each client's brand kit." : "Your agreements with Growiz Media. Sign, download and keep them here."}
      actions={portalRole === "owner" ? <button className="button-secondary" type="button" onClick={() => onNavigate("client")}>Invoices</button> : null} />
    {tabs.length > 1 ? <nav className="portal-tabs" aria-label="Documents sections">{tabs.map((name) => <button key={name} type="button" aria-current={tab === name ? "page" : undefined} onClick={() => setTab(name)}>{name === "Brand kit" ? <Palette aria-hidden="true" /> : name === "Templates" ? <FilePlus2 aria-hidden="true" /> : <FileSignature aria-hidden="true" />}{name === "Agreements & proposals" && !admin ? "Agreements" : name}</button>)}</nav> : null}
    {tab === "Agreements & proposals" ? <AgreementsTab state={state} admin={admin} /> : tab === "Templates" ? <TemplatesTab /> : admin ? <BrandKitTab state={state} admin={admin} /> : null}
  </div>
}

// ---------- Agreements ----------
function AgreementsTab({ state, admin }: { state: CrmState; admin: boolean }) {
  const [docs, setDocs] = useState<Doc[] | null>(null)
  const [error, setError] = useState("")
  const [openId, setOpenId] = useState("")
  const [client, setClient] = useState("")
  const [creating, setCreating] = useState(false)
  const load = useCallback(async () => {
    try { setDocs((await crmAction<{ documents: Doc[] }>({ action: "documentsList" })).documents); setError("") }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Documents could not be loaded.") }
  }, [])
  useEffect(() => { void load() }, [load])
  const replace = (doc: Doc) => setDocs((current) => current ? (current.some((item) => item.id === doc.id) ? current.map((item) => item.id === doc.id ? doc : item) : [doc, ...current]) : [doc])
  const clients = useMemo(() => state.records.filter((record) => record.kind === "client").sort((a, b) => a.name.localeCompare(b.name)), [state.records])
  const open = docs?.find((doc) => doc.id === openId)
  if (open) return admin ? <AgencyDocument key={open.id} doc={open} isOwner={state.user.role === "owner"} onBack={() => setOpenId("")} onChange={replace} onDeleted={() => { setOpenId(""); void load() }} agency={state.businessProfile} /> : <ClientDocument key={open.id} doc={open} onBack={() => setOpenId("")} onChange={replace} />
  if (error && !docs) return <EmptyState title="Documents could not be loaded" description={error} action={<button className="button-primary" type="button" onClick={() => void load()}>Try again</button>} />
  const list = (docs || []).filter((doc) => !client || doc.client === client)
  const waiting = list.filter((doc) => doc.status === (admin ? "Awaiting countersignature" : "Awaiting signature"))
  return <section className="overview-panel">
    <div className="overview-panel-heading portal-toolbar">
      <div><h2>{admin ? "Agreements & proposals" : "Your agreements"}</h2><p>{admin ? "Draft, send for e-signature, countersign. Signed copies are locked and kept here." : "Only you, the business owner, can see and sign these."}</p></div>
      <div className="portal-toolbar-right">
        {admin && clients.length > 1 ? <select className="portal-select" aria-label="Client" value={client} onChange={(event) => setClient(event.target.value)}><option value="">All clients</option>{clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {admin ? <button className="button-primary" type="button" onClick={() => setCreating(true)}><Plus aria-hidden="true" /> New document</button> : null}
      </div>
    </div>
    {waiting.length ? <p className="report-banner">{admin ? `${waiting.length} agreement${waiting.length === 1 ? " is" : "s are"} signed by the client and waiting for the owner's countersignature.` : `${waiting.length} document${waiting.length === 1 ? " is" : "s are"} ready for your signature.`}</p> : null}
    {!docs ? <div className="leads-skeleton" aria-busy="true"><span /><span /><span /></div> : list.length ? <ul className="report-list">{list.map((doc) => <li key={doc.id}><button type="button" onClick={() => setOpenId(doc.id)}>
      <span className="report-list-icon"><FileSignature aria-hidden="true" /></span>
      <span className="request-main"><strong>{doc.name}</strong><small>{doc.number} · {typeLabel(doc)}{admin ? ` · ${doc.clientName}` : ""} · {doc.signedAt ? `signed ${when(doc.signedAt)}` : doc.sentAt ? `sent ${when(doc.sentAt)}` : `created ${when(doc.createdAt)}`}</small></span>
      <span className={`doc-status ${STATUS_CLASS[doc.status] || ""}`}>{admin ? doc.status : clientStatus(doc.status)}</span>
    </button></li>)}</ul> : <EmptyState title="No documents yet" description={admin ? "Create an agreement or proposal from a template, edit the points you agreed, then send it for signature." : "Agreements from Growiz Media appear here when they are sent to you."} />}
    {creating ? <NewDocumentDialog clients={clients.map((item) => ({ id: item.id, name: item.name }))} onClose={() => setCreating(false)} onCreated={(doc) => { setCreating(false); replace(doc); setOpenId(doc.id) }} /> : null}
  </section>
}

function NewDocumentDialog({ clients, onClose, onCreated }: { clients: Array<{ id: string; name: string }>; onClose: () => void; onCreated: (doc: Doc) => void }) {
  const [templates, setTemplates] = useState<Template[] | null>(null)
  const [client, setClient] = useState(clients[0]?.id || "")
  const [templateId, setTemplateId] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => { void crmAction<{ templates: Template[] }>({ action: "docTemplatesList" }).then((result) => { setTemplates(result.templates); setTemplateId(result.templates[0]?.id || "") }).catch((reason) => setError(reason instanceof Error ? reason.message : "Templates could not be loaded.")) }, [])
  async function create() {
    setBusy(true); setError("")
    try { onCreated((await crmAction<{ document: Doc }>({ action: "documentCreate", client, templateId })).document) }
    catch (reason) { setError(reason instanceof Error ? reason.message : "The document could not be created.") }
    finally { setBusy(false) }
  }
  return <div className="lead-modal-layer" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <div className="lead-modal" role="dialog" aria-modal="true" aria-labelledby="new-doc-title">
      <div className="lead-modal-head"><h2 id="new-doc-title">New document</h2><button className="icon-button" type="button" aria-label="Close" onClick={onClose}><X aria-hidden="true" /></button></div>
      <p className="lead-modal-note">The client&apos;s name, address, monthly fee and today&apos;s date are filled in from their profile. You can edit every point before sending.</p>
      <div className="lead-edit-grid">
        <label>Client<select value={client} onChange={(event) => setClient(event.target.value)}>{clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Template<select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>{(templates || []).map((item) => <option key={item.id} value={item.id}>{item.name} ({item.docType === "agreement" ? "agreement" : "proposal"})</option>)}</select></label>
      </div>
      {error ? <p className="lead-modal-error" role="alert">{error}</p> : null}
      <div className="lead-modal-actions"><button className="button-secondary" type="button" onClick={onClose}>Cancel</button><button className="button-primary" type="button" disabled={busy || !client || !templateId} onClick={() => void create()}>{busy ? "Creating…" : "Create draft"}</button></div>
    </div>
  </div>
}

function SectionsEditor({ sections, onChange }: { sections: Section[]; onChange: (sections: Section[]) => void }) {
  const update = (index: number, patch: Partial<Section>) => onChange(sections.map((section, i) => i === index ? { ...section, ...patch } : section))
  const move = (index: number, delta: number) => { const next = [...sections]; const [item] = next.splice(index, 1); next.splice(index + delta, 0, item); onChange(next) }
  return <div className="doc-sections-edit">
    {sections.map((section, index) => <div key={section.id} className="doc-section-edit">
      <div className="doc-section-edit-head"><span>{index + 1}.</span><input aria-label={`Section ${index + 1} heading`} value={section.heading} maxLength={160} placeholder="Section heading" onChange={(event) => update(index, { heading: event.target.value })} />
        <button type="button" className="icon-button" aria-label="Move up" disabled={!index} onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" /></button>
        <button type="button" className="icon-button" aria-label="Move down" disabled={index === sections.length - 1} onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" /></button>
        <button type="button" className="icon-button" aria-label="Remove section" disabled={sections.length < 2} onClick={() => onChange(sections.filter((_, i) => i !== index))}><Trash2 aria-hidden="true" /></button>
      </div>
      <textarea aria-label={`Section ${index + 1} text`} rows={Math.min(12, Math.max(3, section.body.split("\n").length + 1))} value={section.body} maxLength={8000} onChange={(event) => update(index, { body: event.target.value })} />
    </div>)}
    <button type="button" className="button-secondary" onClick={() => onChange([...sections, { id: crypto.randomUUID(), heading: "", body: "" }])}><Plus aria-hidden="true" /> Add section</button>
  </div>
}

function DocPaper({ doc }: { doc: Doc }) {
  const snap = doc.clientSnapshot
  return <article className="report-paper doc-paper">
    <header className="report-paper-head"><img src="/growiz-logo-dark.png" alt="Growiz Media" width="150" height="36" /><div><p>{typeLabel(doc).toUpperCase()}</p><h1>{doc.name}</h1><p>{doc.number}</p></div></header>
    <div className="doc-parties"><div><small>AGENCY</small><strong>Growiz Media</strong><span>{AGENCY_PROFILE.email}</span></div><div><small>CLIENT</small><strong>{snap.name || doc.clientName}</strong>{snap.contact ? <span>Attn: {snap.contact}</span> : null}{snap.address ? <span>{snap.address}</span> : null}</div></div>
    {doc.sections.map((section, index) => <section key={section.id} className="doc-clause"><h3>{index + 1}. {section.heading}</h3>{section.body.split("\n").map((line, i) => line.trim() ? <p key={i}>{line}</p> : <br key={i} />)}</section>)}
    {doc.fee ? <p className="doc-fee">Fee: {doc.fee.currency} {Number(doc.fee.amount).toLocaleString("en")} {doc.fee.period.toLowerCase()}{doc.startDate ? ` · starting ${new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${doc.startDate}T00:00:00Z`))}` : ""}. Advertising spend is billed separately by the platforms.</p> : null}
    <div className="doc-signatures">
      <SignatureBox label={doc.docType === "agreement" ? "For the client" : "Accepted by the client"} signature={doc.clientSignature} fallback={snap.contact || snap.name || ""} />
      {doc.docType === "agreement" ? <SignatureBox label="For Growiz Media" signature={doc.agencySignature} fallback="Owner, Growiz Media" /> : null}
    </div>
  </article>
}
function SignatureBox({ label, signature, fallback }: { label: string; signature: Signature; fallback: string }) {
  return <div className={`doc-signature ${signature ? "is-signed" : ""}`}><small>{label}</small><div className="doc-signature-box">{signature ? <><span className="doc-signature-name">{signature.name}</span><em>Electronically signed</em></> : <span className="portal-muted">Awaiting signature</span>}</div><strong>{signature?.name || fallback}</strong>{signature?.title ? <span>{signature.title}</span> : null}{signature ? <span>Signed {whenTime(signature.at)}{signature.ip ? ` · IP ${signature.ip}` : ""}</span> : null}</div>
}

function AgencyDocument({ doc, isOwner, agency, onBack, onChange, onDeleted }: { doc: Doc; isOwner: boolean; agency?: CrmState["businessProfile"]; onBack: () => void; onChange: (doc: Doc) => void; onDeleted: () => void }) {
  const editable = ["Draft", "Changes requested"].includes(doc.status)
  const [form, setForm] = useState({ title: doc.name, sections: doc.sections, fee: { amount: doc.fee ? String(doc.fee.amount) : "", currency: doc.fee?.currency || "PKR", period: doc.fee?.period || "Monthly" }, startDate: doc.startDate || "", clientSnapshot: { name: doc.clientSnapshot.name || "", contact: doc.clientSnapshot.contact || "", email: doc.clientSnapshot.email || "", address: doc.clientSnapshot.address || "" } })
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState("")
  const [signName, setSignName] = useState("")
  const [signTitle, setSignTitle] = useState("Owner, Growiz Media")
  const [agree, setAgree] = useState(false)
  const patch = (next: Partial<typeof form>) => { setForm((current) => ({ ...current, ...next })); setDirty(true) }
  const profile = { ...AGENCY_PROFILE, ...(agency || {}) }
  async function run(action: string, extra: Record<string, unknown> = {}, done = "") {
    setBusy(action)
    try { const result = await crmAction<{ document: Doc }>({ action, id: doc.id, version: doc.version, ...extra }); onChange(result.document); if (done) showToast(done); return result.document }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "That did not work."); return null }
    finally { setBusy("") }
  }
  const save = (silent = false) => run("documentSave", { title: form.title, sections: form.sections, fee: form.fee.amount === "" ? null : { ...form.fee, amount: Number(form.fee.amount) }, startDate: form.startDate, clientSnapshot: form.clientSnapshot }, silent ? "" : "Saved.").then((saved) => { if (saved) setDirty(false); return saved })
  async function send() {
    let current: Doc | null = doc
    if (dirty) current = await save(true)
    if (!current) return
    if (!await confirmAction({ title: `Send ${current.number} for signature?`, message: `${current.clientSnapshot.name || current.clientName}'s business owner gets a notification and can sign in their portal. The wording is locked while it waits; recall it to make changes.`, confirmLabel: "Send for signature" })) return
    setBusy("send")
    try { const result = await crmAction<{ document: Doc }>({ action: "documentSend", id: current.id, version: current.version }); onChange(result.document); showToast("Sent for signature.") }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not send.") } finally { setBusy("") }
  }
  async function voidDoc() {
    if (!await confirmAction({ title: `Void ${doc.number}?`, message: "The document stays on record but is no longer valid. This cannot be undone.", confirmLabel: "Void document", tone: "danger" })) return
    await run("documentVoid", { reason: "" }, "Document voided.")
  }
  async function remove() {
    if (!await confirmAction({ title: "Delete this draft?", message: "Drafts can be deleted. Sent and signed documents are kept as a record.", confirmLabel: "Delete", tone: "danger" })) return
    try { await crmAction({ action: "documentDelete", id: doc.id }); showToast("Draft deleted."); onDeleted() } catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not delete.") }
  }
  const pdf = async () => { setBusy("pdf"); try { await downloadAgreement(editable ? { ...doc, name: form.title, sections: form.sections, clientSnapshot: form.clientSnapshot, fee: form.fee.amount === "" ? null : { ...form.fee, amount: Number(form.fee.amount) }, startDate: form.startDate } : doc, profile) } catch (reason) { showToast(reason instanceof Error ? reason.message : "The PDF could not be created.") } finally { setBusy("") } }

  return <div className="doc-view">
    <div className="report-toolbar">
      <button className="button-secondary" type="button" onClick={() => { if (!dirty || window.confirm("Leave without saving your changes?")) onBack() }}><ArrowLeft aria-hidden="true" /> All documents</button>
      <span className="portal-foot-spacer" />
      <span className={`doc-status ${STATUS_CLASS[doc.status] || ""}`}>{doc.status}</span>
      <button className="button-secondary" type="button" disabled={busy === "pdf"} onClick={() => void pdf()}><Download aria-hidden="true" /> {["Signed", "Accepted"].includes(doc.status) ? "Signed PDF" : "PDF preview"}</button>
      {editable ? <><button className="button-secondary" type="button" disabled={!dirty || Boolean(busy)} onClick={() => void save()}>{busy === "documentSave" ? "Saving…" : dirty ? "Save" : "Saved"}</button><button className="button-primary" type="button" disabled={Boolean(busy)} onClick={() => void send()}><Send aria-hidden="true" /> Send for signature</button></> : null}
      {doc.status === "Awaiting signature" ? <button className="button-secondary" type="button" disabled={Boolean(busy)} onClick={() => void run("documentRecall", {}, "Recalled. You can edit it again.")}><Undo2 aria-hidden="true" /> Recall to edit</button> : null}
    </div>
    {doc.status === "Changes requested" && doc.changeRequests.length ? <div className="report-banner is-warning"><strong>The client asked for changes:</strong> {doc.changeRequests.at(-1)?.text} <small>({doc.changeRequests.at(-1)?.by}, {whenTime(doc.changeRequests.at(-1)?.at || 0)})</small></div> : null}
    {doc.status === "Awaiting countersignature" ? isOwner ? <section className="sign-panel">
      <h3><PenLine aria-hidden="true" /> Countersign for Growiz Media</h3>
      <p>{doc.clientSignature?.name} signed on {whenTime(doc.clientSignature?.at || 0)}. Type your full name to countersign. The agreement is then complete and locked.</p>
      <div className="sign-fields"><label>Full name<input value={signName} maxLength={120} placeholder="Your full name" onChange={(event) => setSignName(event.target.value)} /></label><label>Title<input value={signTitle} maxLength={80} onChange={(event) => setSignTitle(event.target.value)} /></label></div>
      {signName.trim() ? <p className="sign-preview">{signName}</p> : null}
      <label className="sign-agree"><input type="checkbox" checked={agree} onChange={(event) => setAgree(event.target.checked)} /> I agree to this agreement on behalf of Growiz Media. Typing my name is my electronic signature.</label>
      <button className="button-primary" type="button" disabled={!agree || signName.trim().length < 3 || Boolean(busy)} onClick={() => void run("documentCountersign", { fullName: signName, signerTitle: signTitle, agree: true }, "Agreement signed by both parties.")}><Check aria-hidden="true" /> Countersign</button>
    </section> : <p className="report-banner">The client has signed. Only the agency owner can countersign this agreement.</p> : null}

    {editable ? <div className="doc-editor">
      <section className="overview-panel">
        <div className="lead-edit-grid">
          <label className="is-full">Title<input value={form.title} maxLength={180} onChange={(event) => patch({ title: event.target.value })} /></label>
          <label>Client name on document<input value={form.clientSnapshot.name} maxLength={180} onChange={(event) => patch({ clientSnapshot: { ...form.clientSnapshot, name: event.target.value } })} /></label>
          <label>Contact person<input value={form.clientSnapshot.contact} maxLength={120} onChange={(event) => patch({ clientSnapshot: { ...form.clientSnapshot, contact: event.target.value } })} /></label>
          <label>Client email<input value={form.clientSnapshot.email} maxLength={254} onChange={(event) => patch({ clientSnapshot: { ...form.clientSnapshot, email: event.target.value } })} /></label>
          <label>Client address<input value={form.clientSnapshot.address} maxLength={400} onChange={(event) => patch({ clientSnapshot: { ...form.clientSnapshot, address: event.target.value } })} /></label>
          <label>Fee<input inputMode="decimal" value={form.fee.amount} placeholder="e.g. 60000" onChange={(event) => patch({ fee: { ...form.fee, amount: event.target.value.replace(/[^\d.]/g, "") } })} /></label>
          <label>Currency<select value={form.fee.currency} onChange={(event) => patch({ fee: { ...form.fee, currency: event.target.value } })}>{CURRENCIES.map((code) => <option key={code}>{code}</option>)}</select></label>
          <label>Billing<select value={form.fee.period} onChange={(event) => patch({ fee: { ...form.fee, period: event.target.value } })}>{["Monthly", "Quarterly", "Yearly", "One-time"].map((period) => <option key={period}>{period}</option>)}</select></label>
          <label>Start date<input type="date" value={form.startDate} onChange={(event) => patch({ startDate: event.target.value })} /></label>
        </div>
      </section>
      <section className="overview-panel"><div className="overview-panel-heading"><div><h2>Terms</h2><p>Edit the points you agreed with the client. Each section becomes a numbered clause.</p></div></div><SectionsEditor sections={form.sections} onChange={(sections) => patch({ sections })} /></section>
      <div className="report-danger"><button className="finance-danger-button" type="button" onClick={() => void remove()}><Trash2 aria-hidden="true" /> Delete draft</button></div>
    </div> : <>
      <DocPaper doc={doc} />
      <section className="overview-panel doc-history"><div className="overview-panel-heading"><div><h2>History</h2><p>Every step on this document.</p></div></div><ul>{[...doc.activity].reverse().map((item) => <li key={item.id}><span>{item.text}</span><small>{item.actor} · {whenTime(item.created)}</small></li>)}</ul>
        {doc.status !== "Void" ? <div className="report-danger"><button className="finance-danger-button" type="button" onClick={() => void voidDoc()}>Void document</button></div> : null}
      </section>
    </>}
  </div>
}

function ClientDocument({ doc, onBack, onChange }: { doc: Doc; onBack: () => void; onChange: (doc: Doc) => void }) {
  const [name, setName] = useState("")
  const [agree, setAgree] = useState(false)
  const [note, setNote] = useState("")
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState("")
  async function run(action: string, extra: Record<string, unknown>, done: string) {
    setBusy(action)
    try { const result = await crmAction<{ document: Doc }>({ action, id: doc.id, version: doc.version, ...extra }); onChange(result.document); showToast(done) }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "That did not work.") }
    finally { setBusy("") }
  }
  const pdf = async () => { setBusy("pdf"); try { await downloadAgreement(doc, AGENCY_PROFILE) } catch (reason) { showToast(reason instanceof Error ? reason.message : "The PDF could not be created.") } finally { setBusy("") } }
  return <div className="doc-view">
    <div className="report-toolbar">
      <button className="button-secondary" type="button" onClick={onBack}><ArrowLeft aria-hidden="true" /> All documents</button>
      <span className="portal-foot-spacer" />
      <span className={`doc-status ${STATUS_CLASS[doc.status] || ""}`}>{clientStatus(doc.status)}</span>
      <button className="button-secondary" type="button" disabled={busy === "pdf"} onClick={() => void pdf()}><Download aria-hidden="true" /> {["Signed", "Accepted"].includes(doc.status) ? "Download signed copy" : "Download PDF"}</button>
    </div>
    <DocPaper doc={doc} />
    {doc.status === "Awaiting signature" ? <section className="sign-panel">
      <h3><PenLine aria-hidden="true" /> {doc.docType === "agreement" ? "Sign this agreement" : "Accept this proposal"}</h3>
      <p>Please read every section above. To sign, type your full name and confirm. Your name, the date and time are recorded with the document.</p>
      <div className="sign-fields"><label>Full name<input value={name} maxLength={120} placeholder="Your full name" autoComplete="name" onChange={(event) => setName(event.target.value)} /></label></div>
      {name.trim() ? <p className="sign-preview">{name}</p> : null}
      <label className="sign-agree"><input type="checkbox" checked={agree} onChange={(event) => setAgree(event.target.checked)} /> I have read and agree to this {doc.docType === "agreement" ? "agreement" : "proposal"}. Typing my name is my electronic signature.</label>
      <div className="sign-actions">
        <button className="button-secondary" type="button" onClick={() => setAsking(!asking)}>Request changes</button>
        <button className="button-primary" type="button" disabled={!agree || name.trim().length < 3 || Boolean(busy)} onClick={() => void run("documentSign", { fullName: name, agree: true }, doc.docType === "agreement" ? "Signed. Growiz Media will countersign shortly." : "Proposal accepted. Thank you!")}><Check aria-hidden="true" /> {doc.docType === "agreement" ? "Sign agreement" : "Accept and sign"}</button>
      </div>
      {asking ? <div className="sign-changes"><textarea rows={3} maxLength={2000} value={note} placeholder="What would you like changed?" onChange={(event) => setNote(event.target.value)} /><button className="button-secondary" type="button" disabled={!note.trim() || Boolean(busy)} onClick={() => void run("documentRequestChanges", { note }, "Sent to Growiz Media.")}>Send</button></div> : null}
    </section> : doc.status === "Changes requested" ? <p className="report-banner">You asked for changes. Growiz Media will send an updated version for you to sign.</p> : null}
  </div>
}

// ---------- Templates ----------
function TemplatesTab() {
  const [templates, setTemplates] = useState<Template[] | null>(null)
  const [editing, setEditing] = useState<Template | "new" | null>(null)
  const load = useCallback(async () => { try { setTemplates((await crmAction<{ templates: Template[] }>({ action: "docTemplatesList" })).templates) } catch (reason) { showToast(reason instanceof Error ? reason.message : "Templates could not be loaded.") } }, [])
  useEffect(() => { void load() }, [load])
  if (editing) return <TemplateEditor template={editing === "new" ? null : editing} onBack={() => setEditing(null)} onSaved={() => { setEditing(null); void load() }} />
  return <section className="overview-panel">
    <div className="overview-panel-heading portal-toolbar"><div><h2>Templates</h2><p>Reusable agreements and proposals. Placeholders like {"{{client_name}}"} are filled in for each client.</p></div><button className="button-primary" type="button" onClick={() => setEditing("new")}><Plus aria-hidden="true" /> New template</button></div>
    {!templates ? <div className="leads-skeleton" aria-busy="true"><span /><span /></div> : <ul className="report-list">{templates.map((template) => <li key={template.id}><button type="button" onClick={() => setEditing(template)}>
      <span className="report-list-icon"><FilePlus2 aria-hidden="true" /></span>
      <span className="request-main"><strong>{template.name}</strong><small>{template.docType === "agreement" ? "Agreement" : "Proposal"} · {template.sections.length} sections{template.description ? ` · ${template.description}` : ""}</small></span>
      <span className="inline-action">Edit</span>
    </button></li>)}</ul>}
  </section>
}

function TemplateEditor({ template, onBack, onSaved }: { template: Template | null; onBack: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ name: template?.name || "", docType: template?.docType || "agreement", description: template?.description || "", sections: template?.sections.length ? template.sections : [{ id: crypto.randomUUID(), heading: "", body: "" }] })
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    try { await crmAction({ action: "docTemplateSave", ...(template ? { id: template.id, version: template.version } : {}), ...form }); showToast("Template saved."); onSaved() }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "The template could not be saved.") }
    finally { setBusy(false) }
  }
  async function remove() {
    if (!template || !await confirmAction({ title: `Delete ${template.name}?`, message: "Documents already created from it are not affected.", confirmLabel: "Delete", tone: "danger" })) return
    try { await crmAction({ action: "docTemplateDelete", id: template.id }); showToast("Template deleted."); onSaved() } catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not delete.") }
  }
  return <div className="doc-view">
    <div className="report-toolbar"><button className="button-secondary" type="button" onClick={onBack}><ArrowLeft aria-hidden="true" /> Templates</button><span className="portal-foot-spacer" /><button className="button-primary" type="button" disabled={busy || !form.name.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save template"}</button></div>
    <section className="overview-panel"><div className="lead-edit-grid">
      <label>Name<input value={form.name} maxLength={160} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      <label>Type<select value={form.docType} onChange={(event) => setForm({ ...form, docType: event.target.value as Template["docType"] })}><option value="agreement">Agreement (client signs, owner countersigns)</option><option value="proposal">Proposal (client accepts)</option></select></label>
      <label className="is-full">Description<input value={form.description} maxLength={400} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
    </div><p className="report-hint">Placeholders: {"{{client_name}}"}, {"{{client_address_line}}"}, {"{{date}}"}, {"{{start_date}}"}, {"{{fee}}"}, {"{{services}}"}.</p></section>
    <section className="overview-panel"><div className="overview-panel-heading"><div><h2>Sections</h2></div></div><SectionsEditor sections={form.sections} onChange={(sections) => setForm({ ...form, sections })} /></section>
    {template ? <div className="report-danger"><button className="finance-danger-button" type="button" onClick={() => void remove()}><Trash2 aria-hidden="true" /> Delete template</button></div> : null}
  </div>
}

// ---------- Brand kit ----------
function BrandKitTab({ state, admin }: { state: CrmState; admin: boolean }) {
  const clients = useMemo(() => state.records.filter((record) => record.kind === "client").sort((a, b) => a.name.localeCompare(b.name)), [state.records])
  const [client, setClient] = useState(admin ? clients[0]?.id || "" : state.user.client || "")
  const [kit, setKit] = useState<BrandKit | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [form, setForm] = useState<Pick<BrandKit, "colors" | "fonts" | "guidelines" | "links">>({ colors: [], fonts: [], guidelines: "", links: [] })
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [upload, setUpload] = useState<number | null>(null)
  const apply = (result: { brandKit: BrandKit; canEdit: boolean }) => { setKit(result.brandKit); setCanEdit(result.canEdit); setForm({ colors: result.brandKit.colors, fonts: result.brandKit.fonts, guidelines: result.brandKit.guidelines, links: result.brandKit.links }); setDirty(false) }
  const load = useCallback(async () => { if (!client) return; try { apply(await crmAction<{ brandKit: BrandKit; canEdit: boolean }>({ action: "brandKitGet", client })) } catch (reason) { showToast(reason instanceof Error ? reason.message : "The brand kit could not be loaded.") } }, [client])
  useEffect(() => { setKit(null); void load() }, [load])
  const patch = (next: Partial<typeof form>) => { setForm((current) => ({ ...current, ...next })); setDirty(true) }
  async function save() {
    if (!kit) return
    setBusy(true)
    try { apply(await crmAction<{ brandKit: BrandKit; canEdit: boolean }>({ action: "brandKitSave", client, version: kit.version, ...form })); showToast("Brand kit saved.") }
    catch (reason) { showToast(reason instanceof Error ? reason.message : "The brand kit could not be saved.") }
    finally { setBusy(false) }
  }
  async function addFiles(list: FileList | null) {
    if (!list?.length || !kit) return
    for (const file of Array.from(list)) { try { setUpload(0); await uploadGrowizFile(file, { target: "record", recordId: kit.id, kind: "brandkit", visibility: "client" }, setUpload) } catch (reason) { showToast(reason instanceof Error ? reason.message : "Upload failed.") } }
    setUpload(null); void load()
  }
  async function removeFile(id: string) {
    if (!kit || !await confirmAction({ title: "Remove this file?", message: "It is removed from the brand kit.", confirmLabel: "Remove", tone: "danger" })) return
    try { apply(await crmAction<{ brandKit: BrandKit; canEdit: boolean }>({ action: "brandKitRemoveFile", client, version: kit.version, fileId: id })) } catch (reason) { showToast(reason instanceof Error ? reason.message : "Could not remove.") }
  }
  const fileUrl = (id: string) => `/api/growiz/files?record=${encodeURIComponent(kit?.id || "")}&kind=brandkit&file=${encodeURIComponent(id)}`
  return <section className="overview-panel brand-kit">
    <div className="overview-panel-heading portal-toolbar">
      <div><h2>{kit ? `${kit.clientName} brand kit` : "Brand kit"}</h2><p>{canEdit ? "Logo files, colours, fonts and guidelines the team uses for every creative." : "Logo files, colours, fonts and guidelines used for your creatives."}{kit?.updatedAt ? ` Updated ${when(kit.updatedAt)}${kit.updatedBy ? ` by ${kit.updatedBy}` : ""}.` : ""}</p></div>
      <div className="portal-toolbar-right">
        {admin && clients.length > 1 ? <select className="portal-select" aria-label="Client" value={client} onChange={(event) => { if (!dirty || window.confirm("Discard unsaved changes?")) setClient(event.target.value) }}>{clients.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {canEdit ? <button className="button-primary" type="button" disabled={!dirty || busy} onClick={() => void save()}>{busy ? "Saving…" : dirty ? "Save brand kit" : "Saved"}</button> : null}
      </div>
    </div>
    {!kit ? <div className="leads-skeleton" aria-busy="true"><span /><span /></div> : <div className="brand-kit-grid">
      <div className="brand-kit-block is-wide"><h3>Logo and brand files</h3>
        {kit.files.length ? <div className="brand-files">{kit.files.map((file) => <div key={file.id} className="brand-file">{file.type.startsWith("image/") ? <a href={fileUrl(file.id)} target="_blank" rel="noreferrer"><img src={fileUrl(file.id)} alt={file.name} loading="lazy" /></a> : <a className="brand-file-doc" href={fileUrl(file.id)} target="_blank" rel="noreferrer">{file.name.split(".").pop()?.toUpperCase()}</a>}<span title={file.name}>{file.name}</span>{canEdit ? <button type="button" className="icon-button" aria-label={`Remove ${file.name}`} onClick={() => void removeFile(file.id)}><X aria-hidden="true" /></button> : null}</div>)}</div> : <p className="portal-muted">No files yet.</p>}
        {canEdit ? <label className="button-secondary attach-control"><ImagePlus aria-hidden="true" /> {upload !== null ? `Uploading ${Math.round(upload)}%` : "Upload logo or files"}<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" disabled={upload !== null} onChange={(event) => { void addFiles(event.target.files); event.currentTarget.value = "" }} /></label> : null}
      </div>
      <div className="brand-kit-block"><h3>Colours</h3>
        <div className="brand-colors">{form.colors.map((color, index) => <div key={index} className="brand-color">
          <span className="brand-swatch" style={{ background: /^#[0-9a-f]{6}$/i.test(color.hex) ? color.hex : "transparent" }}>{canEdit ? <input type="color" aria-label={`${color.name || "Colour"} picker`} value={/^#[0-9a-f]{6}$/i.test(color.hex) ? color.hex : "#6340d3"} onChange={(event) => patch({ colors: form.colors.map((item, i) => i === index ? { ...item, hex: event.target.value.toUpperCase() } : item) })} /> : null}</span>
          {canEdit ? <><input aria-label="Colour name" value={color.name} placeholder="Primary" maxLength={60} onChange={(event) => patch({ colors: form.colors.map((item, i) => i === index ? { ...item, name: event.target.value } : item) })} /><input aria-label="Hex code" value={color.hex} maxLength={7} onChange={(event) => patch({ colors: form.colors.map((item, i) => i === index ? { ...item, hex: event.target.value.toUpperCase() } : item) })} /><button type="button" className="icon-button" aria-label="Remove colour" onClick={() => patch({ colors: form.colors.filter((_, i) => i !== index) })}><X aria-hidden="true" /></button></> : <span><strong>{color.name}</strong><small>{color.hex}</small></span>}
        </div>)}</div>
        {!form.colors.length && !canEdit ? <p className="portal-muted">No colours yet.</p> : null}
        {canEdit && form.colors.length < 16 ? <button type="button" className="inline-action" onClick={() => patch({ colors: [...form.colors, { name: "", hex: "#6340D3" }] })}><Plus aria-hidden="true" /> Add colour</button> : null}
      </div>
      <div className="brand-kit-block"><h3>Fonts</h3>
        {form.fonts.map((font, index) => <div key={index} className="brand-font">{canEdit ? <><input aria-label="Font name" value={font.name} placeholder="e.g. Poppins" maxLength={80} onChange={(event) => patch({ fonts: form.fonts.map((item, i) => i === index ? { ...item, name: event.target.value } : item) })} /><input aria-label="Used for" value={font.usage} placeholder="Headings" maxLength={120} onChange={(event) => patch({ fonts: form.fonts.map((item, i) => i === index ? { ...item, usage: event.target.value } : item) })} /><button type="button" className="icon-button" aria-label="Remove font" onClick={() => patch({ fonts: form.fonts.filter((_, i) => i !== index) })}><X aria-hidden="true" /></button></> : <span><strong>{font.name}</strong><small>{font.usage}</small></span>}</div>)}
        {!form.fonts.length && !canEdit ? <p className="portal-muted">No fonts yet.</p> : null}
        {canEdit && form.fonts.length < 8 ? <button type="button" className="inline-action" onClick={() => patch({ fonts: [...form.fonts, { name: "", usage: "" }] })}><Plus aria-hidden="true" /> Add font</button> : null}
      </div>
      <div className="brand-kit-block is-wide"><h3>Guidelines</h3>{canEdit ? <textarea rows={6} maxLength={8000} value={form.guidelines} placeholder="Tone of voice, logo use, do's and don'ts, approved claims…" onChange={(event) => patch({ guidelines: event.target.value })} /> : form.guidelines ? <p className="brand-guidelines">{form.guidelines}</p> : <p className="portal-muted">No guidelines yet.</p>}</div>
      <div className="brand-kit-block is-wide"><h3>Links</h3>
        {form.links.map((link, index) => <div key={index} className="brand-font">{canEdit ? <><input aria-label="Link label" value={link.label} placeholder="Brand guide (Drive)" maxLength={80} onChange={(event) => patch({ links: form.links.map((item, i) => i === index ? { ...item, label: event.target.value } : item) })} /><input aria-label="URL" value={link.url} placeholder="https://…" maxLength={600} onChange={(event) => patch({ links: form.links.map((item, i) => i === index ? { ...item, url: event.target.value } : item) })} /><button type="button" className="icon-button" aria-label="Remove link" onClick={() => patch({ links: form.links.filter((_, i) => i !== index) })}><X aria-hidden="true" /></button></> : <a href={link.url} target="_blank" rel="noreferrer">{link.label || link.url}</a>}</div>)}
        {!form.links.length && !canEdit ? <p className="portal-muted">No links yet.</p> : null}
        {canEdit && form.links.length < 12 ? <button type="button" className="inline-action" onClick={() => patch({ links: [...form.links, { label: "", url: "" }] })}><Plus aria-hidden="true" /> Add link</button> : null}
      </div>
    </div>}
  </section>
}
