"use client"

import { useMemo, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { paymentDetails } from "@/public/invoice-pdf.mjs"
import { crmAction, refreshCrm } from "./client-api"
import { FinanceDialog } from "./finance-dialog"
import { InvoicePaper } from "./invoice-paper"
import { bankRemittance, billingContact, downloadInvoicePdf, styledInvoiceStatus } from "./invoice-data"
import type { BillingParty, CrmRecord, CrmState } from "./types"
import { bankCanReceive, currencyLabel, dateKey, dateLabel, invoiceCurrencies, invoiceNumber, toCents } from "./finance-utils"
import { confirmAction } from "./confirm-dialog"

type InvoiceLine = { description: string; qty: number; rate: number | string }
type InvoiceData = Record<string, unknown>

type FinanceInvoiceDialogProps = {
  state: CrmState
  invoice: CrmRecord | null
  initialClientId?: string
  initialData?: InvoiceData
  initialName?: string
  paid: number
  balance: number
  status: string
  onClose: () => void
  onSaved: () => Promise<void>
  onRecordPayment: (invoice: CrmRecord) => void
  onDuplicate: (invoice: CrmRecord) => void
}

function initialLines(data: InvoiceData, invoice: CrmRecord | null): InvoiceLine[] {
  const items = Array.isArray(data.items) ? data.items as InvoiceLine[] : []
  if (items.length) return items.map((item) => ({ description: String(item.description || ""), qty: Number(item.qty || 1), rate: item.rate ?? "" }))
  return [{ description: invoice?.name || "", qty: 1, rate: invoice ? Number(data.amount || 0) : "" }]
}

export function FinanceInvoiceDialog({ state, invoice, initialClientId = "", initialData = {}, initialName = "", paid, balance, status, onClose, onSaved, onRecordPayment, onDuplicate }: FinanceInvoiceDialogProps) {
  const source = invoice
  const data = source?.data ?? initialData
  const records = state.records || []
  const clients = records.filter((record) => record.kind === "client")
  const banks = records.filter((record) => record.kind === "bank")
  const initialClient = clients.find((client) => client.id === (source?.client || initialClientId))
  const [billTo, setBillTo] = useState(() => billingContact((data.billTo as Record<string, unknown>) || initialClient?.data || {}, initialClient?.name || ""))
  const [clientId, setClientId] = useState(source?.client || initialClientId)
  const [issueDate, setIssueDate] = useState(String(data.date || dateKey()))
  const [dueDate, setDueDate] = useState(String(data.due || dateKey(new Date(Date.now() + 14 * 86_400_000))))
  const [bankId, setBankId] = useState(String(data.bank || ""))
  const [currency, setCurrency] = useState(currencyLabel(data.currency || (!source ? initialClient?.data.billingCurrency : "")))
  const [discount, setDiscount] = useState(String(data.discount || "0"))
  const [taxRate, setTaxRate] = useState(String(data.taxRate || "0"))
  const [recurring, setRecurring] = useState(data.recurring === "true")
  const [paymentUrl, setPaymentUrl] = useState(String(data.paymentUrl || ""))
  const [notes, setNotes] = useState(String(data.notes || ""))
  const [lines, setLines] = useState<InvoiceLine[]>(() => initialLines(data, source))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const selectedClient = clients.find((client) => client.id === clientId)
  const matchingBanks = banks.filter((bank) => (bank.data.status === "Active" && bankCanReceive(bank, currency)) || bank.id === bankId).sort((a, b) => Number(currencyLabel(b.data.currency) === currency) - Number(currencyLabel(a.data.currency) === currency))
  const selectedBank = banks.find((bank) => bank.id === bankId)
  const receivingBankValid = selectedBank?.data.status === "Active" && bankCanReceive(selectedBank, currency)
  const internationalReceipt = Boolean(selectedBank && currencyLabel(selectedBank.data.currency) !== currency)
  const remittance = source && data.status !== "Draft" && bankId === data.bank && data.remittance ? data.remittance : bankRemittance(selectedBank)
  const paymentRows = paymentDetails(remittance as Record<string, unknown> | undefined)
  const clientName = selectedClient?.name || source?.clientName || "Client"
  const agency = !source || data.status === "Draft" ? state.businessProfile : undefined

  const totals = useMemo(() => {
    const subtotalCents = lines.reduce((sum, line) => sum + toCents(line.rate) * Number(line.qty || 0), 0)
    const subtotal = subtotalCents / 100
    const discountCents = Math.min(toCents(discount), subtotalCents)
    const taxableCents = Math.max(0, subtotalCents - discountCents)
    const taxCents = Math.round(taxableCents * Number(taxRate || 0) / 100)
    return { subtotal, discount: discountCents / 100, tax: taxCents / 100, total: Math.max(0, (taxableCents + taxCents) / 100) }
  }, [discount, lines, taxRate])

  function updateLine(index: number, field: keyof InvoiceLine, value: string) {
    setLines((current) => current.map((line, lineIndex) => lineIndex === index ? { ...line, [field]: field === "qty" ? Number(value) : value } : line))
  }

  const previewInvoice: CrmRecord = {
    ...(source || { id: "preview", kind: "invoice", name: initialName || "Invoice preview", client: clientId }),
    clientName,
    data: {
      ...data,
      number: source ? invoiceNumber(source, records.filter((record) => record.kind === "invoice")) : "INV-0000",
      status: source ? data.status : "Draft",
      date: issueDate,
      due: dueDate,
      currency,
      bank: bankId,
      billTo,
      remittance,
      items: lines,
      discount: totals.discount,
      taxRate: Number(taxRate || 0),
      subtotal: totals.subtotal,
      taxAmount: totals.tax,
      amount: totals.total,
      notes,
    },
  }

  function changeClient(id: string) {
    const client = clients.find((record) => record.id === id)
    setClientId(id)
    setBillTo(billingContact(client?.data || {}, client?.name || ""))
    // New invoices start in the client's billing currency (set in their profile).
    if (!source && client?.data.billingCurrency) { const next = currencyLabel(client.data.billingCurrency); if (selectedBank && !bankCanReceive(selectedBank, next)) setBankId(""); setCurrency(next) }
  }

  function updateBillingField(key: keyof BillingParty, value: string) {
    setBillTo((current) => ({ ...current, [key]: value }))
  }

  async function saveInvoice(nextStatus: "Draft" | "Pending", sendToClient = false, markIssued = false) {
    if (!clientId) { setError("Choose a client for this invoice."); return }
    if (!issueDate || !dueDate) { setError("Enter an issue date and due date."); return }
    if (dueDate < issueDate) { setError("Due date must be on or after the issue date."); return }
    if (nextStatus !== "Draft" && !receivingBankValid) { setError("Select an active receiving bank in the invoice currency before issuing or sending."); return }
    if (nextStatus !== "Draft" && totals.total <= 0) { setError("Issued invoices need a total greater than zero."); return }
    if (lines.some((line) => !String(line.description || "").trim() || !Number.isInteger(Number(line.qty)) || Number(line.qty) < 1 || Number(line.rate) < 0)) {
      setError("Every line needs a description, positive whole quantity, and non-negative unit price.")
      return
    }
    setBusy(true)
    setError("")
    try {
      const name = source?.name || initialName || `Invoice · ${selectedClient?.name || "Client"}`
      const saved = await crmAction({
        id: source?.id,
        version: source?.version,
        kind: "invoice",
        name,
        client: clientId,
        data: {
          status: nextStatus,
          date: issueDate,
          due: dueDate,
          bank: bankId,
          billTo,
          currency,
          items: lines.map((line) => ({ description: String(line.description).trim(), qty: Number(line.qty), rate: Number(line.rate) })),
          discount: String(totals.discount),
          taxRate: String(Number(taxRate || 0)),
          subtotal: String(totals.subtotal),
          taxAmount: String(totals.tax),
          amount: String(totals.total),
          recurring: recurring ? "true" : "false",
          paymentUrl: paymentUrl.trim(),
          notes: notes.trim(),
        },
      })
      if (sendToClient || markIssued) {
        await crmAction({ action: "invoiceEvent", id: saved.id || source?.id, version: source ? Number(source.version || 0) + 1 : 1, event: markIssued ? "issued" : "sent" })
      }
      await onSaved()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The invoice could not be saved.")
    } finally {
      setBusy(false)
    }
  }

  async function saveVoid() {
    if (!source || !await confirmAction({ title: "Void this invoice?", message: "The invoice is cancelled and no longer counts as due. Posted payments cannot be voided.", confirmLabel: "Void invoice" })) return
    setBusy(true)
    setError("")
    try {
      await crmAction({
        id: source.id,
        version: source.version,
        kind: "invoice",
        name: source.name,
        client: source.client,
        data: { ...source.data, status: "Void" },
      })
      await onSaved()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The invoice could not be voided.")
    } finally {
      setBusy(false)
    }
  }

  async function remindClient() {
    if (!source) return
    setBusy(true)
    setError("")
    try {
      await crmAction({ action: "invoiceEvent", id: source.id, version: source.version, event: "reminder" })
      await refreshCrm()
      setError("")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The reminder could not be sent.")
    } finally {
      setBusy(false)
    }
  }

  async function downloadPdf() {
    setError("")
    try {
      await downloadInvoicePdf(previewInvoice, paid, agency)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The invoice PDF could not be downloaded.")
    }
  }

  const timeline = Array.isArray(data.timeline) ? data.timeline as Array<{ id?: string; label?: string; event?: string; actor?: string; created?: number }> : []
  const canRemind = source && !["Draft", "Void", "Paid"].includes(status) && balance > 0

  return <FinanceDialog
    eyebrow={source ? String(data.number || source.id) : "NEW CLIENT INVOICE"}
    title={source?.name || initialName || "Create invoice"}
    description={source ? `${billTo.name || clientName} · ${styledInvoiceStatus(previewInvoice, paid)}` : "Build, preview, and send a branded invoice."}
    error={error}
    className="finance-invoice-drawer"
    onClose={onClose}
    footer={<>
      <div className="finance-invoice-timeline" aria-label="Invoice timeline">
        {source ? (timeline.slice(-4).reverse().map((item, index) => <span key={item.id || `${item.event}-${index}`}><b>{item.label || item.event || "Invoice updated"}</b><small>{item.actor || "Workspace"} · {item.created ? dateLabel(new Date(Number(item.created))) : "Saved"}</small></span>)) : <span><b>Timeline</b><small>Events appear after the invoice is saved.</small></span>}
      </div>
      <div className="finance-form-actions">
        <button className="button-secondary" type="button" disabled={busy} onClick={() => void downloadPdf()}>Download PDF</button>
        {source && balance > 0 && !["Draft", "Void"].includes(status) ? <button className="button-secondary" type="button" disabled={busy} onClick={() => onRecordPayment(source)}>Record payment</button> : null}
        {canRemind ? <button className="button-secondary" type="button" disabled={busy} onClick={() => void remindClient()}>Send reminder</button> : null}
        {source ? <button className="button-secondary" type="button" disabled={busy} onClick={() => onDuplicate(source)}>Duplicate</button> : null}
        {source && status !== "Void" ? <button className="finance-danger-button" type="button" disabled={busy} onClick={() => void saveVoid()}>Void invoice</button> : null}
      </div>
    </>}
  >
    <div className="finance-invoice-layout">
      <form className="finance-invoice-form" onSubmit={(event) => { event.preventDefault(); void saveInvoice(!source || source.data.status === "Draft" ? "Draft" : "Pending", false) }}>
        <section className="finance-form-section">
          <div><h3>Invoice details</h3><p>Dates, billing contact, currency, and payment account.</p></div>
          <div className="finance-form-grid">
            <label>Client<select required value={clientId} disabled={Boolean(source) && paid > 0} title={source && paid > 0 ? "This invoice has payments, so its client cannot change." : undefined} onChange={(event) => changeClient(event.target.value)}><option value="">Select a client</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label>
            <label>Invoice number<span className="finance-number-input">{String(data.number || (source ? source.id : "Assigned when saved"))}</span></label>
            <label>Issue date<input required type="date" value={issueDate} onChange={(event) => setIssueDate(event.target.value)} /></label>
            <label>Due date<input required type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>
            <label>Currency<select value={currency} onChange={(event) => { const next = currencyLabel(event.target.value); if (next !== currency && selectedBank && !bankCanReceive(selectedBank, next)) setBankId(""); setCurrency(next) }}>{invoiceCurrencies.map((code) => <option key={code}>{code}</option>)}</select></label>
            <label>Receiving bank<select value={bankId} aria-describedby={!receivingBankValid ? "invoice-bank-warning" : undefined} onChange={(event) => setBankId(event.target.value)}><option value="">Select a receiving account</option>{matchingBanks.map((bank) => <option key={bank.id} value={bank.id}>{bank.name} · {currencyLabel(bank.data.currency)}</option>)}</select></label>
          </div>
          {!receivingBankValid ? <p className="invoice-bank-warning" id="invoice-bank-warning" role="status">Select an active receiving account ({currency} or PKR) to issue or send this invoice. You can still save a draft.</p> : internationalReceipt ? <p className="finance-form-note">International payment: the client pays {currency} by bank transfer into this {currencyLabel(selectedBank?.data.currency)} account using the SWIFT and IBAN details below. When it arrives, record the {currencyLabel(selectedBank?.data.currency)} amount received.</p> : null}
        </section>
        <section className="finance-form-section">
          <div><h3>Bill to</h3><p>These details are saved on the invoice, not on the client record.</p></div>
          <div className="finance-form-grid">
            <label>Business name<input required maxLength={180} value={billTo.name} onChange={(event) => updateBillingField("name", event.target.value)} /></label>
            <label>Contact person<input maxLength={180} value={billTo.contact || ""} onChange={(event) => updateBillingField("contact", event.target.value)} /></label>
            <label>Billing email<input type="email" maxLength={254} value={billTo.email} onChange={(event) => updateBillingField("email", event.target.value)} /></label>
            <label>Billing phone<input type="tel" maxLength={80} value={billTo.phone} onChange={(event) => updateBillingField("phone", event.target.value)} /></label>
          </div>
          <label>Billing address<textarea rows={2} maxLength={600} value={billTo.address} onChange={(event) => updateBillingField("address", event.target.value)} /></label>
        </section>
        <section className="finance-form-section">
          <div className="finance-form-title-row"><div><h3>Services</h3><p>Add the work and quantity to be billed.</p></div><button className="button-secondary" type="button" onClick={() => setLines((current) => [...current, { description: "", qty: 1, rate: "" }])}><Plus aria-hidden="true" /> Add line</button></div>
          <div className="finance-line-items">
            {lines.map((line, index) => <div className="finance-line-row" key={index}>
              <label>Description<input required maxLength={300} value={line.description} placeholder="e.g. Monthly account management" onChange={(event) => updateLine(index, "description", event.target.value)} /></label>
              <label>Qty<input required type="number" min={1} max={100000} step={1} value={line.qty} onChange={(event) => updateLine(index, "qty", event.target.value)} /></label>
              <label>Unit price<input required type="number" min={0} step="0.01" value={line.rate} onChange={(event) => updateLine(index, "rate", event.target.value)} /></label>
              <button className="finance-line-remove" type="button" aria-label={`Remove line ${index + 1}`} disabled={lines.length < 2} onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}><Trash2 aria-hidden="true" /></button>
            </div>)}
          </div>
          <div className="finance-form-grid">
            <label>Discount<input type="number" min={0} max={totals.subtotal} step="0.01" value={discount} onChange={(event) => setDiscount(event.target.value)} /></label>
            <label>Tax rate (%)<input type="number" min={0} max={100} step="0.01" value={taxRate} onChange={(event) => setTaxRate(event.target.value)} /></label>
          </div>
        </section>
        <section className="finance-form-section">
          <div className="finance-form-grid">
            <label className="finance-recurring-field"><input type="checkbox" checked={recurring} onChange={(event) => setRecurring(event.target.checked)} /><span>Recurring monthly invoice</span></label>
            <label>Hosted payment link<input type="url" value={paymentUrl} placeholder="https://…" onChange={(event) => setPaymentUrl(event.target.value)} /></label>
          </div>
          <label>Notes<textarea rows={3} maxLength={4000} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
        </section>
        <section className="finance-form-section">
          <div className="finance-form-title-row"><div><h3>Payment instructions</h3><p>Copied into the saved invoice for the client.</p></div></div>
          <div className="finance-payment-instructions">{paymentRows.length ? paymentRows.map(([label, value]) => <span key={label}><strong>{label}:</strong> {String(value)}</span>) : <span>Select a receiving account to preview payment instructions.</span>}</div>
        </section>
        <div className="finance-invoice-actions">
          <button className="button-secondary" type="submit" disabled={busy}>{busy ? "Saving…" : source ? "Save changes" : "Save draft"}</button>
          {!source || data.status === "Draft" ? <button className="button-secondary" type="button" disabled={busy} onClick={(event) => { const form = event.currentTarget.form; if (form?.reportValidity()) void saveInvoice("Pending", false, true) }}>{busy ? "Issuing…" : "Issue invoice"}</button> : null}
          <button className="button-primary" type="button" disabled={busy} onClick={(event) => { const form = event.currentTarget.form; if (form?.reportValidity()) void saveInvoice("Pending", true) }}>{busy ? "Sending…" : source ? "Send to client" : "Issue and send"}</button>
        </div>
      </form>
      <aside className="finance-pdf-preview" aria-label="Live invoice preview">
        <InvoicePaper invoice={previewInvoice} paid={paid} agency={agency} draft={!source || data.status === "Draft"} />
      </aside>
    </div>
  </FinanceDialog>
}
