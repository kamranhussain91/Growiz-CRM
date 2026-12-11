"use client"

import { useState } from "react"
import type { FormEvent } from "react"
import { crmAction, refreshCrm } from "./client-api"
import { FinanceDialog } from "./finance-dialog"
import { currencyLabel, dataOf, dateKey } from "./finance-utils"
import type { FinanceLedgerEntry } from "./finance-utils"
import type { CrmState } from "./types"
import { confirmAction } from "./confirm-dialog"

type FinanceBankEntryDialogProps = {
  state: CrmState
  initialBankId?: string
  /** An existing manual entry to correct. */
  entry?: FinanceLedgerEntry | null
  onClose: () => void
}

export function FinanceBankEntryDialog({ state, initialBankId = "", entry = null, onClose }: FinanceBankEntryDialogProps) {
  const editing = Boolean(entry)
  const accounts = state.records.filter((record) => record.kind === "bank" && (String(dataOf(record).status || "Active") === "Active" || record.id === entry?.bank))
  const startBank = entry?.bank || initialBankId
  const [bankId, setBankId] = useState(accounts.some((account) => account.id === startBank) ? startBank : accounts[0]?.id || "")
  const [direction, setDirection] = useState(entry?.direction || "credit")
  const [date, setDate] = useState(entry?.date || dateKey())
  const [amount, setAmount] = useState(entry ? String(Number(entry.amount_cents) / 100) : "")
  const [reason, setReason] = useState(entry?.reason || "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const selected = accounts.find((account) => account.id === bankId)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError("")
    try {
      await crmAction(entry ? { action: "editBankEntry", entry: entry.id, direction, bank: bankId, date, amount: Number(amount), reason: reason.trim() } : { action: "bankEntry", direction, bank: bankId, date, amount: Number(amount), reason: reason.trim() })
      await refreshCrm()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The bank entry could not be posted.")
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!entry || !await confirmAction({ title: "Delete this bank entry?", message: "The account balance is recalculated without it. This cannot be undone.", confirmLabel: "Delete entry" })) return
    setBusy(true)
    setError("")
    try {
      await crmAction({ action: "deleteBankEntry", entry: entry.id })
      await refreshCrm()
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The bank entry could not be deleted.")
    } finally {
      setBusy(false)
    }
  }

  return <FinanceDialog eyebrow="CASH MANAGEMENT" title={editing ? "Edit bank entry" : "Record bank entry"} description={editing ? "Correct this manual entry. The account balance updates automatically." : "Post a credit or debit adjustment to an active account."} error={error} className="finance-entry-drawer" onClose={onClose} footer={<div className="finance-form-actions">{editing ? <button className="finance-danger-button" type="button" disabled={busy} onClick={() => void remove()}>Delete entry</button> : null}<button className="button-secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button><button className="button-primary" type="submit" form="finance-bank-entry-form" disabled={busy || !accounts.length}>{busy ? (editing ? "Saving…" : "Posting…") : editing ? "Save changes" : "Post entry"}</button></div>}>
    {accounts.length ? <form id="finance-bank-entry-form" className="finance-invoice-layout finance-record-form" onSubmit={(event) => void submit(event)}>
      <section className="finance-form-section"><h3>Transaction details</h3><div className="finance-form-grid">
        <label>Entry type<select value={direction} onChange={(event) => setDirection(event.target.value)}><option value="credit">Credit · add funds</option><option value="debit">Debit · deduct funds</option></select></label>
        <label>Bank account<select required value={bankId} onChange={(event) => setBankId(event.target.value)}>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
        <label>Date<input required type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <label>Amount ({currencyLabel(dataOf(selected).currency)})<input required type="number" min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
        <label className="finance-form-wide">Reason / purpose<textarea required maxLength={500} rows={3} value={reason} placeholder="What is this bank entry for?" onChange={(event) => setReason(event.target.value)} /></label>
      </div><p className="finance-form-note">Debits are checked against the selected account&apos;s available balance. Posted entries stay in the bank ledger.</p></section>
    </form> : <div className="finance-empty">Create an active bank account before recording a transaction.</div>}
  </FinanceDialog>
}
