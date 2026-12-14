"use client"

import { useMemo, useState } from "react"
import type { FormEvent } from "react"
import { crmAction, refreshCrm } from "./client-api"
import { FinanceDialog } from "./finance-dialog"
import { uploadGrowizFile } from "./file-upload"
import { financeExpenseCategories, currencyLabel, dateKey, dataOf } from "./finance-utils"
import type { CrmRecord, CrmState } from "./types"

type FinanceRecordDialogProps = {
  state: CrmState
  kind: "payment" | "expense"
  initialInvoice?: CrmRecord | null
  record?: CrmRecord | null
  onClose: () => void
}

type EditEntry = { id?: string; at?: number; by?: string; changes?: string[] }

const paymentMethods = ["Bank transfer", "Card", "JazzCash / Easypaisa", "Cash"]

export function FinanceRecordDialog({ state, kind, initialInvoice = null, record = null, onClose }: FinanceRecordDialogProps) {
  const isPayment = kind === "payment"
  const editing = Boolean(record)
  const saved = dataOf(record)
  const invoices = state.records.filter((item) => item.kind === "invoice" && (!["Draft", "Void"].includes(String(dataOf(item).status)) || item.id === saved.invoice))
  const banks = state.records.filter((record) => record.kind === "bank")
  const clients = state.records.filter((record) => record.kind === "client")
  const campaigns = state.records.filter((record) => record.kind === "campaign")
  const [invoiceId, setInvoiceId] = useState(String(saved.invoice || initialInvoice?.id || ""))
  const linkedInvoice = invoices.find((invoice) => invoice.id === invoiceId) || null
  const initialCurrency = currencyLabel(dataOf(linkedInvoice).currency || dataOf(banks[0]).currency)
  const [bankId, setBankId] = useState(String(saved.bank || dataOf(linkedInvoice).bank || banks.find((bank) => String(dataOf(bank).status || "Active") === "Active")?.id || ""))
  const [name, setName] = useState(record ? String(isPayment ? record.name : saved.vendor || record.name) : isPayment ? linkedInvoice ? `Payment for ${linkedInvoice.name}` : "" : "")
  const [date, setDate] = useState(String(saved.date || dateKey()))
  const [amount, setAmount] = useState(record ? String(saved.amount ?? "") : linkedInvoice ? String(dataOf(linkedInvoice).amount || "") : "")
  const [invoiceAmount, setInvoiceAmount] = useState(record && saved.invoiceAmount !== undefined ? String(saved.invoiceAmount) : "")
  const [method, setMethod] = useState(String(saved.method || paymentMethods[0]))
  const [reference, setReference] = useState(String(saved.reference || ""))
  const [category, setCategory] = useState(String(saved.category || financeExpenseCategories[0]))
  const [clientId, setClientId] = useState(String(record?.client || saved.client || ""))
  const [campaignId, setCampaignId] = useState(String(saved.campaign || ""))
  const [recurring, setRecurring] = useState(saved.recurring === "true")
  const [notes, setNotes] = useState(String(saved.notes || ""))
  const edits = (Array.isArray(saved.edits) ? saved.edits : []) as EditEntry[]
  const [file, setFile] = useState<File | null>(null)
  const [savedId, setSavedId] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const activeBanks = useMemo(() => banks.filter((bank) => String(dataOf(bank).status || "Active") === "Active" || bank.id === bankId), [bankId, banks])
  const selectedBank = banks.find((bank) => bank.id === bankId)
  const invoiceCurrency = linkedInvoice ? currencyLabel(dataOf(linkedInvoice).currency) : ""
  const bankCurrency = currencyLabel(dataOf(selectedBank).currency || initialCurrency)
  // International invoice received into a PKR account: record the PKR that arrived and the invoice amount it settles.
  const crossCurrency = Boolean(isPayment && linkedInvoice && selectedBank && invoiceCurrency !== bankCurrency)
  const currency = crossCurrency ? bankCurrency : currencyLabel(dataOf(linkedInvoice).currency || dataOf(selectedBank).currency || initialCurrency)

  function chooseInvoice(value: string) {
    const nextInvoice = invoices.find((invoice) => invoice.id === value)
    setInvoiceId(value)
    if (nextInvoice) {
      setBankId(String(dataOf(nextInvoice).bank || ""))
      const nextBank = banks.find((bank) => bank.id === String(dataOf(nextInvoice).bank || ""))
      const due = String(Math.max(0, Number(dataOf(nextInvoice).amount || 0)))
      if (nextBank && currencyLabel(dataOf(nextBank).currency) !== currencyLabel(dataOf(nextInvoice).currency)) { setInvoiceAmount(due); setAmount("") } else { setInvoiceAmount(""); setAmount(due) }
      setName(`Payment for ${nextInvoice.name}`)
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError("")
    let recordId = savedId
    try {
      if (record && !recordId) {
        await crmAction(isPayment
          ? { id: record.id, version: record.version, kind, name: name.trim(), data: { status: "Received", invoice: invoiceId, bank: bankId, date, amount: Number(amount), currency, ...(crossCurrency ? { invoiceAmount: Number(invoiceAmount) } : {}), method, reference: reference.trim(), notes: notes.trim() } }
          : { id: record.id, version: record.version, kind, name: name.trim(), client: clientId, data: { status: "Recorded", vendor: name.trim(), category, client: clientId, campaign: campaignId, bank: bankId, date, amount: Number(amount), currency, recurring: recurring ? "true" : "false", notes: notes.trim() } })
        recordId = record.id
        setSavedId(record.id)
      } else if (!recordId) {
        const result = isPayment
          ? await crmAction({
            kind,
            name: name.trim(),
            data: { status: "Received", invoice: invoiceId, bank: bankId, date, amount: Number(amount), currency, ...(crossCurrency ? { invoiceAmount: Number(invoiceAmount) } : {}), method, reference: reference.trim(), notes: notes.trim() },
          })
          : await crmAction({
            kind,
            name: name.trim(),
            client: clientId,
            data: { status: "Recorded", vendor: name.trim(), category, client: clientId, campaign: campaignId, bank: bankId, date, amount: Number(amount), currency, recurring: recurring ? "true" : "false", notes: notes.trim() },
          })
        if (!result.id) throw new Error("The finance record was saved without an identifier.")
        recordId = result.id
        setSavedId(result.id)
      }
      if (file && recordId) {
        await uploadGrowizFile(file, { target: "record", recordId, kind, visibility: "internal", purpose: isPayment ? "payment-proof" : "receipt" })
      }
      await refreshCrm()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `The ${isPayment ? "payment" : "expense"} could not be saved.`)
    } finally {
      setBusy(false)
    }
  }

  return <FinanceDialog
    eyebrow="FINANCE / LEDGER"
    title={editing ? (isPayment ? "Edit payment" : "Edit expense") : isPayment ? "Record payment" : "Record expense"}
    description={editing ? "Changes update the bank balance, reports and client profitability automatically." : isPayment ? "Post a receipt or manual credit to the selected bank account." : "Record an operating cost and link it to its bank account."}
    error={error}
    className="finance-entry-drawer"
    variant="center"
    onClose={onClose}
    footer={<div className="finance-form-actions"><button className="button-secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button-primary" type="submit" form="finance-record-form" disabled={busy}>{busy ? "Saving…" : savedId ? "Finish upload" : editing ? "Save changes" : isPayment ? "Record payment" : "Record expense"}</button></div>}
  >
    <form id="finance-record-form" className="finance-invoice-layout finance-record-form" onSubmit={(event) => void save(event)}>
      <section className="finance-form-section">
        <h3>{isPayment ? "Payment details" : "Expense details"}</h3>
        <div className="finance-form-grid">
          <label className="finance-form-wide">{isPayment ? "Payment reason or reference" : "Vendor / expense"}<input required maxLength={180} value={name} disabled={Boolean(savedId)} placeholder={isPayment ? "e.g. Client payment or manual credit" : "e.g. Monthly software plan"} onChange={(event) => setName(event.target.value)} /></label>
          {isPayment ? <label className="finance-form-wide">Invoice (optional)<select value={invoiceId} disabled={Boolean(savedId) || Boolean(initialInvoice) || editing} onChange={(event) => chooseInvoice(event.target.value)}><option value="">Manual credit</option>{invoices.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.name} · {invoice.clientName || "Client"}</option>)}</select></label> : <>
            <label>Category<select value={category} disabled={Boolean(savedId)} onChange={(event) => setCategory(event.target.value)}>{financeExpenseCategories.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Client<select value={clientId} disabled={Boolean(savedId)} onChange={(event) => setClientId(event.target.value)}><option value="">Not linked</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}</select></label>
            <label>Campaign<select value={campaignId} disabled={Boolean(savedId)} onChange={(event) => setCampaignId(event.target.value)}><option value="">Not linked</option>{campaigns.filter((campaign) => !clientId || campaign.client === clientId).map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select></label>
          </>}
          <label className="finance-form-wide">{isPayment ? "Credit to bank account" : "Debit from bank account"}<select required value={bankId} disabled={Boolean(savedId) || Boolean(linkedInvoice)} onChange={(event) => setBankId(event.target.value)}><option value="">Select active bank account</option>{activeBanks.map((bank) => <option key={bank.id} value={bank.id}>{bank.name} · {currencyLabel(dataOf(bank).currency)}</option>)}</select><small className="finance-field-help">{linkedInvoice ? `Invoice payments are credited to ${selectedBank?.name || "the invoice bank"}.` : "Choose the account used for this transaction."}</small></label>
          {isPayment ? <>
            <label>Payment method<select value={method} disabled={Boolean(savedId)} onChange={(event) => setMethod(event.target.value)}>{paymentMethods.map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Transaction reference<input maxLength={160} value={reference} disabled={Boolean(savedId)} placeholder="Bank reference or receipt number" onChange={(event) => setReference(event.target.value)} /></label>
          </> : <label className="finance-recurring-field"><input type="checkbox" checked={recurring} disabled={Boolean(savedId)} onChange={(event) => setRecurring(event.target.checked)} /><span>Recurring monthly expense</span></label>}
          <label>Date<input required type="date" value={date} disabled={Boolean(savedId)} onChange={(event) => setDate(event.target.value)} /></label>
          {crossCurrency ? <>
            <label>Invoice amount settled ({invoiceCurrency})<input required type="number" min="0.01" step="0.01" value={invoiceAmount} disabled={Boolean(savedId)} onChange={(event) => setInvoiceAmount(event.target.value)} /></label>
            <label>Received in bank ({bankCurrency})<input required type="number" min="0.01" step="0.01" value={amount} placeholder="Amount credited after conversion" disabled={Boolean(savedId)} onChange={(event) => setAmount(event.target.value)} /></label>
            {Number(amount) && Number(invoiceAmount) ? <p className="finance-form-note finance-form-wide">Rate on this payment: 1 {invoiceCurrency} = {(Number(amount) / Number(invoiceAmount)).toLocaleString("en", { maximumFractionDigits: 2 })} {bankCurrency}. Finance records the {bankCurrency} received.</p> : null}
          </> : <label>Amount ({currency})<input required type="number" min="0.01" step="0.01" value={amount} disabled={Boolean(savedId)} onChange={(event) => setAmount(event.target.value)} /></label>}
          <label className="finance-form-wide">{isPayment ? "Proof attachment" : "Receipt upload"}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,application/pdf,text/plain" disabled={busy} onChange={(event) => setFile(event.currentTarget.files?.[0] || null)} /><small className="finance-field-help">{editing && (saved.proof || saved.receipt) ? "Optional · choose a file only to add a new one. The current file stays." : "Optional private file · up to 50 MB."}</small></label>
          {file ? <p className="finance-form-note finance-form-wide">{file.name}</p> : null}
          <label className="finance-form-wide">Notes / purpose<textarea rows={3} maxLength={4000} value={notes} disabled={Boolean(savedId)} onChange={(event) => setNotes(event.target.value)} /></label>
        </div>
        {edits.length ? <div className="finance-edit-history"><h4>Edit history</h4><ul>{edits.slice().reverse().map((entry, index) => <li key={entry.id || index}><span>{(entry.changes || []).join(" · ")}</span><small>{entry.by || "Admin"} · {entry.at ? new Date(entry.at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : ""}</small></li>)}</ul></div> : null}
      </section>
    </form>
  </FinanceDialog>
}
