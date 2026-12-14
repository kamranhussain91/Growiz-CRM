"use client"

import { useMemo, useState } from "react"
import type { ReactNode } from "react"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import type { ChartConfig } from "@/components/ui/chart"
import { Cell, Pie, PieChart } from "recharts"
import { RecordPager } from "./record-pager"
import { CrmActionError, crmAction, refreshCrm } from "./client-api"
import { EmptyState, StatusBadge } from "./design-system"
import type { BillingParty, CrmRecord } from "./types"
import { downloadInvoicePdf, invoiceForDisplay, styledInvoiceStatus } from "./invoice-data"
import type { FinanceCurrency, FinanceLedgerEntry, FinanceModel } from "./finance-utils"
import { cash, currencyLabel, dataOf, dateGap, dateKey, dateLabel, downloadCsv, financeExpenseCategories, financeInvoiceStatuses, invoiceNumber, monthKey, monthLabel } from "./finance-utils"
import { deleteCrmRecord } from "./delete-record"
import { confirmAction } from "./confirm-dialog"

type FinanceTab = "finance-overview" | "invoice" | "payment" | "expense" | "bank" | "reports"
type PaymentReport = { id: string; amount?: number; date?: string; reference?: string; status?: string; proof?: { id?: string; name?: string } }

declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- jsPDF is loaded at runtime without its types
    jspdf?: { jsPDF: new (options?: Record<string, unknown>) => any }
  }
}

type FinanceRecordTabsProps = {
  tab: FinanceTab
  model: FinanceModel
  businessProfile?: BillingParty
  currency: FinanceCurrency
  onOpenInvoice: (invoice: CrmRecord) => void
  onNewInvoice: () => void
  onNewRecord: (kind: "payment" | "expense" | "bank") => void
  onEditBank: (record: CrmRecord) => void
  onBankEntry: (bankId?: string) => void
  onEditRecord: (record: CrmRecord) => void
  onEditBankEntry: (entryId: string) => void
}

function SectionHeader({ eyebrow, title, description, actions }: { eyebrow: string; title: string; description: string; actions?: ReactNode }) {
  return <div className="finance-section-heading"><div><p className="finance-eyebrow">{eyebrow}</p><h2>{title}</h2><p>{description}</p></div>{actions ? <div className="finance-header-actions">{actions}</div> : null}</div>
}

function CsvButton({ onClick, children = "Export CSV" }: { onClick: () => void; children?: ReactNode }) {
  return <button className="button-secondary" type="button" onClick={onClick}>{children}</button>
}

function FinanceTable({ children, minWidth = 760 }: { children: ReactNode; minWidth?: number }) {
  return <div className="finance-table-scroll" tabIndex={0} role="region" aria-label="Finance records"><table className="finance-table" style={{ minWidth }}>{children}</table></div>
}

function SearchFilter({ search, setSearch, placeholder, children }: { search: string; setSearch: (value: string) => void; placeholder: string; children?: ReactNode }) {
  return <div className="finance-filter-row">
    <label className="finance-search"><span className="sr-only">Search finance records</span><input type="search" placeholder={placeholder} value={search} onChange={(event) => setSearch(event.target.value)} /></label>
    {children}
  </div>
}

function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Array<[string, string]> }) {
  return <label>{label}<select value={value} onChange={(event) => onChange(event.target.value)}>{options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
}

function DateFilter({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label>{label}<input type="date" value={value} onChange={(event) => onChange(event.target.value)} /></label>
}

export function FinanceRecordTabs({ tab, model, businessProfile, currency, onOpenInvoice, onNewInvoice, onNewRecord, onEditBank, onBankEntry, onEditRecord, onEditBankEntry }: FinanceRecordTabsProps) {
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("")
  const [clientId, setClientId] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [category, setCategory] = useState("")
  const [bankId, setBankId] = useState("")
  const [direction, setDirection] = useState("")
  const [confirming, setConfirming] = useState("")
  const [error, setError] = useState("")
  const [statusBusy, setStatusBusy] = useState("")
  const [reopen, setReopen] = useState<{ invoice: CrmRecord; reason: string } | null>(null)
  // International invoice into a PKR account: ask for the PKR actually received before posting it.
  const [received, setReceived] = useState<{ invoice: CrmRecord; report?: PaymentReport; value: string } | null>(null)
  const isCross = (invoice: CrmRecord) => { const bank = model.find(dataOf(invoice).bank); return Boolean(bank) && currencyLabel(dataOf(bank).currency) !== model.currencyForInvoice(invoice) }
  const bankCurrencyOf = (invoice: CrmRecord) => currencyLabel(dataOf(model.find(dataOf(invoice).bank)).currency)

  async function postReceived() {
    if (!received) return
    const { invoice, report, value } = received
    const bankAmount = Number(value)
    if (!(bankAmount > 0)) { setError(`Enter the ${bankCurrencyOf(invoice)} amount received in the bank.`); return }
    setStatusBusy(invoice.id)
    setError("")
    try {
      if (report?.id) await crmAction({ action: "confirmPaymentReport", id: invoice.id, version: invoice.version, reportId: report.id, bankAmount })
      else await crmAction({ action: "settleInvoice", id: invoice.id, version: invoice.version, bankAmount })
      setReceived(null)
      await refreshCrm()
    } catch (cause) {
      if (cause instanceof CrmActionError && cause.status === 409) await refreshCrm().catch(() => {})
      setError(cause instanceof Error ? cause.message : "The payment could not be recorded.")
    } finally {
      setStatusBusy("")
    }
  }

  /** Paid -> Pending: reverses every payment on the invoice and its bank credit, with a reason kept in the invoice history. */
  async function confirmReopen() {
    if (!reopen) return
    const { invoice, reason } = reopen
    if (reason.trim().length < 3) { setError("Add a short reason for changing this invoice back to pending."); return }
    setStatusBusy(invoice.id)
    setError("")
    try {
      await crmAction({ action: "reopenInvoice", id: invoice.id, version: invoice.version, reason: reason.trim() })
      setReopen(null)
      await refreshCrm()
    } catch (cause) {
      if (cause instanceof CrmActionError && cause.status === 409) await refreshCrm().catch(() => {})
      setError(cause instanceof Error ? cause.message : "The invoice could not be changed back to pending.")
    } finally {
      setStatusBusy("")
    }
  }

  const isInRange = (date: string) => (!from || date >= from) && (!to || date <= to)
  const matching = (text: string) => !search || text.toLowerCase().includes(search.trim().toLowerCase())

  const visibleInvoices = model.invoices.filter((invoice) => {
    const data = dataOf(invoice)
    return matching(`${invoiceNumber(invoice, model.invoices)} ${invoice.name} ${model.clientName(invoice)} ${data.reference || ""}`)
      && (!status || styledInvoiceStatus(invoice, model.invoicePaid(invoice)) === status)
      && (!clientId || invoice.client === clientId)
      && isInRange(String(data.date || ""))
  }).sort((left, right) => String(dataOf(right).date || "").localeCompare(String(dataOf(left).date || "")))

  const visiblePayments = model.payments.filter((payment) => {
    const data = dataOf(payment)
    const invoice = model.find(data.invoice)
    return matching(`${payment.name} ${model.clientName(payment)} ${invoice?.name || "Manual credit"} ${data.reference || ""} ${data.method || ""}`) && isInRange(String(data.date || ""))
  }).sort((left, right) => String(dataOf(right).date || "").localeCompare(String(dataOf(left).date || "")))

  const visibleExpenses = model.expenses.filter((expense) => {
    const data = dataOf(expense)
    const campaign = model.find(data.campaign)
    return matching(`${expense.name} ${data.vendor || ""} ${data.category || ""} ${model.clientName(expense)} ${campaign?.name || ""}`)
      && (!category || data.category === category)
      && isInRange(String(data.date || ""))
  }).sort((left, right) => String(dataOf(right).date || "").localeCompare(String(dataOf(left).date || "")))

  const pendingReports = model.invoices.flatMap((invoice) => {
    const reports = Array.isArray(dataOf(invoice).paymentReports) ? dataOf(invoice).paymentReports as PaymentReport[] : []
    return reports.filter((report) => report.status === "pending" && report.id).map((report) => ({ invoice, report }))
  })

  async function changeInvoiceStatus(invoice: CrmRecord, next: string) {
    if (next === "Reopen") { setReopen({ invoice, reason: "" }); return }
    if (next === "Paid" && isCross(invoice)) { setReceived({ invoice, value: "" }); return }
    const number = invoiceNumber(invoice, model.invoices)
    const message = next === "Paid" ? `Mark ${number} as paid? The full remaining balance is recorded as received in the invoice's receiving bank, and the client sees it as paid.` : next === "Void" ? `Void ${number}? Posted payments cannot be voided.` : `Reopen ${number} as pending?`
    if (!await confirmAction({ title: next === "Paid" ? `Mark ${number} as paid?` : next === "Void" ? `Void ${number}?` : `Reopen ${number}?`, message, confirmLabel: next === "Paid" ? "Mark as paid" : next === "Void" ? "Void invoice" : "Reopen", tone: next === "Void" ? "danger" : "default" })) return
    setStatusBusy(invoice.id)
    setError("")
    try {
      if (next === "Paid") await crmAction({ action: "settleInvoice", id: invoice.id, version: invoice.version })
      else await crmAction({ id: invoice.id, version: invoice.version, kind: "invoice", name: invoice.name, client: invoice.client, data: { ...dataOf(invoice), status: next } })
      await refreshCrm()
    } catch (cause) {
      if (cause instanceof CrmActionError && cause.status === 409) await refreshCrm().catch(() => {})
      setError(cause instanceof Error ? cause.message : "The invoice status could not be updated.")
    } finally {
      setStatusBusy("")
    }
  }

  async function confirmReport(invoice: CrmRecord, report: PaymentReport) {
    if (!report.id) return
    if (isCross(invoice)) { setReceived({ invoice, report, value: "" }); return }
    setConfirming(`${invoice.id}:${report.id}`)
    setError("")
    try {
      await crmAction({ action: "confirmPaymentReport", id: invoice.id, version: invoice.version, reportId: report.id })
      await refreshCrm()
    } catch (cause) {
      if (cause instanceof CrmActionError && cause.status === 409) await refreshCrm().catch(() => {})
      setError(cause instanceof Error ? cause.message : "The payment could not be confirmed.")
    } finally {
      setConfirming("")
    }
  }

  async function downloadInvoiceRow(invoice: CrmRecord) {
    setError("")
    try {
      await downloadInvoicePdf(invoiceForDisplay(invoice, model.invoices, model.find(invoice.client)), model.invoicePaid(invoice), invoice.data.status === "Draft" ? businessProfile : undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The invoice PDF could not be downloaded.")
    }
  }

  function exportInvoices() {
    const rows = visibleInvoices.map((invoice) => [invoiceNumber(invoice, model.invoices), invoice.name, model.clientName(invoice), dataOf(invoice).date, dataOf(invoice).due, model.currencyForInvoice(invoice), dataOf(invoice).amount, model.invoicePaid(invoice), model.invoiceDue(invoice), model.invoiceState(invoice)])
    downloadCsv("growiz-invoices.csv", ["Number", "Invoice", "Client", "Issue date", "Due date", "Currency", "Amount", "Paid", "Balance", "Status"], rows)
  }

  function exportPayments() {
    downloadCsv("growiz-payments.csv", ["Date", "Invoice", "Client", "Currency", "Amount", "Method", "Reference", "Status"], model.payments.map((payment) => [dataOf(payment).date, model.find(dataOf(payment).invoice)?.name || "Manual credit", model.clientName(payment), model.currencyForPayment(payment), dataOf(payment).amount, dataOf(payment).method || "Bank transfer", dataOf(payment).reference, "Posted"]))
  }

  function exportExpenses() {
    downloadCsv("growiz-expenses.csv", ["Date", "Vendor", "Category", "Client", "Campaign", "Bank", "Currency", "Amount", "Recurring"], model.expenses.map((expense) => [dataOf(expense).date, dataOf(expense).vendor || expense.name, dataOf(expense).category, model.clientName(expense), model.find(dataOf(expense).campaign)?.name, model.find(dataOf(expense).bank)?.name, model.currencyForExpense(expense), dataOf(expense).amount, dataOf(expense).recurring === "true" ? "Monthly" : "No"]))
  }

  function ledgerBalances() {
    const running = new Map<string, number>()
    const chronological = [...model.ledger].sort((left, right) => String(left.date).localeCompare(String(right.date)) || Number(left.createdAt || 0) - Number(right.createdAt || 0))
    for (const entry of chronological) {
      const bank = model.find(entry.bank)
      const prior = running.has(entry.bank) ? Number(running.get(entry.bank)) : Number(dataOf(bank).amount || 0)
      running.set(entry.bank, prior + (entry.direction === "credit" ? Number(entry.amount_cents) : -Number(entry.amount_cents)) / 100)
      entry.runningBalance = running.get(entry.bank)
    }
    return running
  }

  function exportLedger() {
    const balances = ledgerBalances()
    downloadCsv("growiz-bank-ledger.csv", ["Date", "Bank", "Currency", "Direction", "Reason", "Amount", "Running balance"], model.ledger.map((entry) => [entry.date, model.find(entry.bank)?.name || entry.bankName, model.ledgerCurrency(entry), entry.direction, entry.reason, Number(entry.amount_cents) / 100, entry.runningBalance ?? balances.get(entry.bank) ?? ""]))
  }

  function openAgingCsv() {
    const openInvoices = model.invoices.filter((invoice) => model.invoiceDue(invoice) > 0 && !["Draft", "Void"].includes(model.invoiceState(invoice)))
    downloadCsv("growiz-invoice-aging.csv", ["Invoice", "Client", "Due date", "Currency", "Balance", "Days overdue", "Status"], openInvoices.map((invoice) => [invoiceNumber(invoice, model.invoices), model.clientName(invoice), dataOf(invoice).due, model.currencyForInvoice(invoice), model.invoiceDue(invoice), Math.max(0, -(dateGap(dataOf(invoice).due) || 0)), model.invoiceState(invoice)]))
  }

  const monthlyReports = useMemo(() => {
    const byMonth = new Map<string, { month: string; revenue: number; expenses: number; payroll?: number }>()
    for (const payment of model.payments.filter((item) => model.currencyForPayment(item) === currency)) {
      const month = monthKey(model.dateFor(payment))
      if (!month) continue
      const row = byMonth.get(month) || { month, revenue: 0, expenses: 0 }
      row.revenue += Number(dataOf(payment).amount || 0)
      byMonth.set(month, row)
    }
    for (const expense of model.expenses.filter((item) => model.currencyForExpense(item) === currency)) {
      const month = monthKey(model.dateFor(expense))
      if (!month) continue
      const row = byMonth.get(month) || { month, revenue: 0, expenses: 0, payroll: 0 }
      row.expenses += Number(dataOf(expense).amount || 0)
      if (["Salary", "Payroll"].includes(String(dataOf(expense).category))) row.payroll = (row.payroll || 0) + Number(dataOf(expense).amount || 0)
      byMonth.set(month, row)
    }
    return [...byMonth.values()].sort((left, right) => left.month.localeCompare(right.month))
  }, [currency, model])

  const [profitMonth, setProfitMonth] = useState("")
  // Per-client profit: payments received minus expenses linked to the client, for one month or all time. Fee comes from the client profile.
  const clientProfit = useMemo(() => {
    const inMonth = (record: CrmRecord) => !profitMonth || String(dataOf(record).date || "").startsWith(profitMonth)
    const totals = new Map<string, { revenue: number; expenses: number; fee: number }>()
    const row = (record: CrmRecord) => {
      const name = model.clientName(record)
      const client = model.find(record.client)
      const item = totals.get(name) || { revenue: 0, expenses: 0, fee: Number(client ? dataOf(client).monthlyFee || 0 : 0) }
      totals.set(name, item)
      return item
    }
    for (const payment of model.payments.filter((item) => model.currencyForPayment(item) === currency && inMonth(item))) row(payment).revenue += Number(dataOf(payment).amount || 0)
    for (const expense of model.expenses.filter((item) => model.currencyForExpense(item) === currency && item.client && inMonth(item))) row(expense).expenses += Number(dataOf(expense).amount || 0)
    return [...totals.entries()].sort((left, right) => (right[1].revenue - right[1].expenses) - (left[1].revenue - left[1].expenses))
  }, [model, currency, profitMonth])

  const agingInvoices = model.invoices.filter((invoice) => model.currencyForInvoice(invoice) === currency && model.invoiceDue(invoice) > 0 && !["Draft", "Void"].includes(model.invoiceState(invoice)))
    .sort((left, right) => String(dataOf(left).due || "").localeCompare(String(dataOf(right).due || "")))
  const agingBuckets = [
    { label: "Current", matches: (invoice: CrmRecord) => { const days = dateGap(dataOf(invoice).due); return days === null || days >= 0 } },
    { label: "1–30 days", matches: (invoice: CrmRecord) => { const days = dateGap(dataOf(invoice).due); return days !== null && days < 0 && days >= -30 } },
    { label: "31–60 days", matches: (invoice: CrmRecord) => { const days = dateGap(dataOf(invoice).due); return days !== null && days < -30 && days >= -60 } },
    { label: "60+ days", matches: (invoice: CrmRecord) => { const days = dateGap(dataOf(invoice).due); return days !== null && days < -60 } },
  ].map((bucket) => ({ label: bucket.label, amount: agingInvoices.filter(bucket.matches).reduce((sum, invoice) => sum + model.invoiceDue(invoice), 0) }))

  async function exportReportPdf() {
    try {
      if (!window.jspdf) await new Promise<void>((resolve, reject) => {
        const script = document.createElement("script")
        script.src = "/jspdf.js"
        script.onload = () => resolve()
        script.onerror = () => reject(new Error("Could not load PDF tools."))
        document.head.append(script)
      })
      const Pdf = window.jspdf!.jsPDF
      const doc = new Pdf({ unit: "pt", format: "a4" })
      doc.setFont("helvetica", "bold")
      doc.setFontSize(18)
      doc.text(`Growiz Media · Finance report (${currency})`, 42, 48)
      doc.setFont("helvetica", "normal")
      doc.setFontSize(10)
      doc.text(`Generated ${dateLabel(dateKey())}`, 42, 68)
      let y = 100
      const line = (text: string) => {
        const wrapped = doc.splitTextToSize(text, 510)
        for (const part of wrapped) {
          if (y > 770) { doc.addPage(); y = 48 }
          doc.text(part, 42, y)
          y += 15
        }
      }
      const section = (title: string) => { if (y > 740) { doc.addPage(); y = 48 }; doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.text(title, 42, y); y += 19; doc.setFont("helvetica", "normal"); doc.setFontSize(9) }
      section("Profit & loss by month")
      for (const row of monthlyReports) line(`${row.month} · Revenue ${cash(row.revenue, currency)} · Expenses ${cash(row.expenses, currency)} · Net ${cash(row.revenue - row.expenses, currency)}`)
      if (!monthlyReports.length) line("No posted activity to report yet.")
      section("Client profitability")
      for (const [name, row] of clientProfit) line(`${name} · Revenue ${cash(row.revenue, currency)} · Expenses ${cash(row.expenses, currency)} · Net ${cash(row.revenue - row.expenses, currency)}`)
      if (!clientProfit.length) line("Link expenses to a client to see profitability.")
      section("Invoice aging")
      for (const invoice of agingInvoices) line(`${invoiceNumber(invoice, model.invoices)} · ${model.clientName(invoice)} · Due ${dataOf(invoice).due || "—"} · Balance ${cash(model.invoiceDue(invoice), currency)} · ${model.invoiceState(invoice)}`)
      if (!agingInvoices.length) line("No open invoices in this currency.")
      doc.save(`growiz-finance-report-${currency.toLowerCase()}.pdf`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The PDF report could not be created.")
    }
  }

  if (tab === "finance-overview") return null

  if (tab === "invoice") return <div className="finance-content">
    <SectionHeader eyebrow="BILLING" title="Invoices" description="Issue, track, and reconcile client invoices." actions={<><CsvButton onClick={exportInvoices} /><button className="button-primary" type="button" onClick={onNewInvoice}>New invoice</button></>} />
    {error ? <p className="finance-inline-error" role="alert">{error}</p> : null}
    <section className="finance-panel finance-table-panel">
      <SearchFilter search={search} setSearch={setSearch} placeholder="Search invoice, number, or client">
        <FilterSelect label="Status" value={status} onChange={setStatus} options={[["", "All statuses"], ...financeInvoiceStatuses.map((value) => [value, value] as [string, string])]} />
        <FilterSelect label="Client" value={clientId} onChange={setClientId} options={[["", "All clients"], ...model.clients.map((client) => [client.id, client.name] as [string, string])]} />
        <DateFilter label="From" value={from} onChange={setFrom} /><DateFilter label="To" value={to} onChange={setTo} />
      </SearchFilter>
      {error ? <p className="finance-inline-error" role="alert">{error}</p> : null}
      {received ? <div className="finance-reopen" role="dialog" aria-labelledby="received-title">
        <h3 id="received-title">{received.report ? "Confirm" : "Mark"} {invoiceNumber(received.invoice, model.invoices)} {received.report ? "payment" : "as paid"}</h3>
        <p>This invoice is in {model.currencyForInvoice(received.invoice)} and is received into a {bankCurrencyOf(received.invoice)} account. It settles {cash(received.report ? Number(received.report.amount || 0) : model.invoiceDue(received.invoice), model.currencyForInvoice(received.invoice))}. Enter the {bankCurrencyOf(received.invoice)} that actually arrived; finance and the bank balance use this amount.</p>
        <label>Received in bank ({bankCurrencyOf(received.invoice)})<input type="number" min="0.01" step="0.01" autoFocus value={received.value} onChange={(event) => setReceived({ ...received, value: event.target.value })} placeholder="e.g. 278500" /></label>
        <div><button className="button-secondary" type="button" disabled={statusBusy === received.invoice.id} onClick={() => setReceived(null)}>Cancel</button><button className="button-primary" type="button" disabled={statusBusy === received.invoice.id || !(Number(received.value) > 0)} onClick={() => void postReceived()}>{statusBusy === received.invoice.id ? "Saving…" : received.report ? "Confirm payment" : "Mark as paid"}</button></div>
      </div> : null}
      {reopen ? <div className="finance-reopen" role="dialog" aria-labelledby="reopen-title">
        <h3 id="reopen-title">Change {invoiceNumber(reopen.invoice, model.invoices)} back to pending?</h3>
        <p>{cash(model.invoicePaid(reopen.invoice), model.currencyForInvoice(reopen.invoice))} recorded on this invoice will be reversed: the payment is removed and the receiving bank balance goes down by the same amount. The reason is saved in the invoice history.</p>
        <label>Reason<textarea rows={2} maxLength={500} autoFocus value={reopen.reason} onChange={(event) => setReopen({ ...reopen, reason: event.target.value })} placeholder="e.g. Cheque bounced, payment marked by mistake" /></label>
        <div><button className="button-secondary" type="button" disabled={statusBusy === reopen.invoice.id} onClick={() => setReopen(null)}>Cancel</button><button className="finance-danger-button" type="button" disabled={statusBusy === reopen.invoice.id || reopen.reason.trim().length < 3} onClick={() => void confirmReopen()}>{statusBusy === reopen.invoice.id ? "Reversing…" : "Reverse payment and set pending"}</button></div>
      </div> : null}
      <RecordPager key={JSON.stringify([search, status, clientId, from, to])} records={visibleInvoices}>{(page) => <FinanceTable minWidth={920}><thead><tr>{["Invoice", "Client", "Issue date", "Due date", "Amount", "Paid", "Balance", "Status", ""].map((label, index) => <th key={label || index} scope="col">{label || <span className="sr-only">Actions</span>}</th>)}</tr></thead><tbody>
        {page.length ? page.map((invoice) => {
          const label = styledInvoiceStatus(invoice, model.invoicePaid(invoice))
          return <tr key={invoice.id}><td><button className="finance-table-primary" type="button" onClick={() => onOpenInvoice(invoice)}>{invoiceNumber(invoice, model.invoices)}<small>{invoice.name}</small></button></td><td>{model.clientName(invoice)}</td><td>{dateLabel(dataOf(invoice).date)}</td><td>{dateLabel(dataOf(invoice).due)}</td><td>{cash(dataOf(invoice).amount, model.currencyForInvoice(invoice))}</td><td>{cash(model.invoicePaid(invoice), model.currencyForInvoice(invoice))}</td><td>{cash(model.invoiceDue(invoice), model.currencyForInvoice(invoice))}</td><td>{dataOf(invoice).status === "Draft" ? <span className="invoice-paper-status" data-status={label}>{label}</span> : <select className="invoice-status-select" data-status={label} aria-label={`Status for ${invoiceNumber(invoice, model.invoices)}`} disabled={statusBusy === invoice.id} value={label} onChange={(event) => void changeInvoiceStatus(invoice, event.target.value)}><option value={label} disabled>{label}</option>{label === "VOID" ? <option value="Pending">Pending</option> : label === "PAID" ? <option value="Reopen">Pending (reverse payment)</option> : model.invoicePaid(invoice) > 0 ? <><option value="Paid">Paid (record remaining)</option><option value="Reopen">Pending (reverse payments)</option></> : <><option value="Paid">Paid</option><option value="Void">Void</option></>}</select>}</td><td><span className="finance-row-actions"><button className="button-secondary" type="button" aria-label={`Edit ${invoiceNumber(invoice, model.invoices)}`} onClick={() => onOpenInvoice(invoice)}>Edit</button><button className="button-secondary" type="button" aria-label={`Download PDF for ${invoiceNumber(invoice, model.invoices)}`} onClick={() => void downloadInvoiceRow(invoice)}>PDF</button></span></td></tr>
        }) : <tr><td colSpan={9}><p className="finance-empty">{model.invoices.length ? "No invoices match these filters." : "No invoices yet. Create an invoice to start tracking client billing."}</p></td></tr>}
      </tbody></FinanceTable>}</RecordPager>
    </section>
  </div>

  if (tab === "payment") return <div className="finance-content">
    <section className="finance-panel finance-reports-pending">
      <div className="finance-panel-heading"><div><h2>Payment reports to review</h2><p>Client-submitted transfers awaiting confirmation. Confirming posts the payment to the bank ledger.</p></div><StatusBadge status={`${pendingReports.length} pending`} /></div>
      {error ? <p className="finance-inline-error" role="alert">{error}</p> : null}
      {received ? <div className="finance-reopen" role="dialog" aria-labelledby="received-title">
        <h3 id="received-title">{received.report ? "Confirm" : "Mark"} {invoiceNumber(received.invoice, model.invoices)} {received.report ? "payment" : "as paid"}</h3>
        <p>This invoice is in {model.currencyForInvoice(received.invoice)} and is received into a {bankCurrencyOf(received.invoice)} account. It settles {cash(received.report ? Number(received.report.amount || 0) : model.invoiceDue(received.invoice), model.currencyForInvoice(received.invoice))}. Enter the {bankCurrencyOf(received.invoice)} that actually arrived; finance and the bank balance use this amount.</p>
        <label>Received in bank ({bankCurrencyOf(received.invoice)})<input type="number" min="0.01" step="0.01" autoFocus value={received.value} onChange={(event) => setReceived({ ...received, value: event.target.value })} placeholder="e.g. 278500" /></label>
        <div><button className="button-secondary" type="button" disabled={statusBusy === received.invoice.id} onClick={() => setReceived(null)}>Cancel</button><button className="button-primary" type="button" disabled={statusBusy === received.invoice.id || !(Number(received.value) > 0)} onClick={() => void postReceived()}>{statusBusy === received.invoice.id ? "Saving…" : received.report ? "Confirm payment" : "Mark as paid"}</button></div>
      </div> : null}
      {pendingReports.length ? pendingReports.map(({ invoice, report }) => {
        const proofHref = report.proof?.id ? `/api/growiz/files?record=${encodeURIComponent(invoice.id)}&kind=invoice&file=${encodeURIComponent(report.proof.id)}` : ""
        const pendingId = `${invoice.id}:${report.id}`
        return <div className="finance-report-row" key={pendingId}><div><strong>{model.clientName(invoice)} · {invoiceNumber(invoice, model.invoices)}</strong><small>{dateLabel(report.date)} · {cash(report.amount, model.currencyForInvoice(invoice))} · {report.reference || "No reference"}</small><small>{proofHref ? <a href={proofHref} target="_blank" rel="noopener noreferrer">{report.proof?.name || "View proof"}</a> : "No proof attached"}</small></div><button className="button-primary" type="button" disabled={confirming === pendingId} onClick={() => void confirmReport(invoice, report)}>{confirming === pendingId ? "Confirming…" : "Confirm payment"}</button></div>
      }) : <p className="finance-empty">No payment reports need confirmation.</p>}
    </section>
    <SectionHeader eyebrow="RECEIPTS" title="Payments" description="Posted receipts and manual credits. Editing or deleting one updates the bank balance and invoice automatically." actions={<><CsvButton onClick={exportPayments} /><button className="button-primary" type="button" onClick={() => onNewRecord("payment")}>Record payment</button></>} />
    <section className="finance-panel finance-table-panel">
      <SearchFilter search={search} setSearch={setSearch} placeholder="Search invoice, client, or reference"><DateFilter label="From" value={from} onChange={setFrom} /><DateFilter label="To" value={to} onChange={setTo} /></SearchFilter>
      {error ? <p className="finance-inline-error" role="alert">{error}</p> : null}
      <FinanceTable minWidth={1040}><thead><tr>{["Date", "Invoice", "Client", "Bank", "Amount", "Method", "Reference", "Proof", "Status", ""].map((label, index) => <th key={label || index} scope="col">{label || <span className="sr-only">Actions</span>}</th>)}</tr></thead><tbody>
        {visiblePayments.length ? visiblePayments.map((payment) => {
          const data = dataOf(payment)
          const invoice = model.find(data.invoice)
          const proof = data.proof as { id?: string; name?: string } | undefined
          const proofHref = proof?.id ? invoice ? `/api/growiz/files?record=${encodeURIComponent(invoice.id)}&kind=invoice&file=${encodeURIComponent(proof.id)}` : `/api/growiz/files?record=${encodeURIComponent(payment.id)}&kind=payment&file=${encodeURIComponent(proof.id)}` : ""
          return <tr key={payment.id}><td>{dateLabel(data.date)}</td><td>{invoice ? invoiceNumber(invoice, model.invoices) : "Manual credit"}<small>{invoice?.name || payment.name}</small></td><td>{model.clientName(payment)}</td><td>{model.find(data.bank)?.name || "—"}</td><td>{cash(data.amount, model.currencyForPayment(payment))}{data.invoiceAmount !== undefined ? <small>for {cash(data.invoiceAmount, String(data.invoiceCurrency || ""))}</small> : null}</td><td>{String(data.method || "Bank transfer")}</td><td>{String(data.reference || "—")}</td><td>{proofHref ? <a href={proofHref} target="_blank" rel="noopener noreferrer">{proof?.name || "Proof"}</a> : "—"}</td><td><StatusBadge status={Array.isArray(data.edits) && data.edits.length ? "Edited" : "Posted"} /></td><td><span className="finance-row-actions"><button className="button-secondary" type="button" aria-label={`Edit payment ${payment.name}`} onClick={() => onEditRecord(payment)}>Edit</button><button className="finance-danger-button" type="button" aria-label={`Delete payment ${payment.name}`} onClick={() => void deleteCrmRecord(payment).catch((cause) => setError(cause instanceof Error ? cause.message : "The payment could not be deleted."))}>Delete</button></span></td></tr>
        }) : <tr><td colSpan={10}><p className="finance-empty">{model.payments.length ? "No payments match these filters." : "No posted payments yet. Record a payment or manual credit."}</p></td></tr>}
      </tbody></FinanceTable>
    </section>
  </div>

  if (tab === "expense") return <div className="finance-content">
    <SectionHeader eyebrow="COSTS" title="Expenses" description="Track operating costs with receipts and client profitability links." actions={<><CsvButton onClick={exportExpenses} /><button className="button-primary" type="button" onClick={() => onNewRecord("expense")}>Record expense</button></>} />
    <div className="finance-expense-grid">
      <ExpenseBreakdown model={model} currency={currency} />
      <section className="finance-panel finance-expense-summary"><div><span>Recorded expenses</span><strong>{model.expenses.length}</strong></div><div><span>Current currency total</span><strong>{cash(model.expenses.filter((expense) => model.currencyForExpense(expense) === currency).reduce((sum, expense) => sum + Number(dataOf(expense).amount || 0), 0), currency)}</strong></div><div><span>Linked to clients</span><strong>{model.expenses.filter((expense) => expense.client).length}</strong></div></section>
    </div>
    <section className="finance-panel finance-table-panel">
      <SearchFilter search={search} setSearch={setSearch} placeholder="Search vendor, category, or client"><FilterSelect label="Category" value={category} onChange={setCategory} options={[["", "All categories"], ...financeExpenseCategories.map((item) => [item, item] as [string, string])]} /><DateFilter label="From" value={from} onChange={setFrom} /><DateFilter label="To" value={to} onChange={setTo} /></SearchFilter>
      <FinanceTable minWidth={950}><thead><tr>{["Vendor", "Category", "Client", "Campaign", "Bank", "Date", "Amount", "Recurring", "Receipt", ""].map((label, index) => <th key={label || index} scope="col">{label || <span className="sr-only">Actions</span>}</th>)}</tr></thead><tbody>
        {visibleExpenses.length ? visibleExpenses.map((expense) => {
          const data = dataOf(expense)
          const attachment = (data.receipt || (Array.isArray(data.attachments) ? data.attachments[0] : undefined)) as { id?: string; name?: string } | undefined
          const receipt = attachment?.id ? `/api/growiz/files?record=${encodeURIComponent(expense.id)}&kind=expense&file=${encodeURIComponent(attachment.id)}` : ""
          return <tr key={expense.id}><td><strong>{String(data.vendor || expense.name)}</strong><small>{expense.name}</small></td><td>{String(data.category || "Other")}</td><td>{model.clientName(expense)}</td><td>{model.find(data.campaign)?.name || "—"}</td><td>{model.find(data.bank)?.name || "—"}</td><td>{dateLabel(data.date)}</td><td>{cash(data.amount, model.currencyForExpense(expense))}</td><td>{data.recurring === "true" ? <StatusBadge status="Monthly" /> : "—"}</td><td>{receipt ? <a href={receipt} target="_blank" rel="noopener noreferrer">{attachment?.name || "Receipt"}</a> : "—"}</td><td><span className="finance-row-actions"><button className="button-secondary" type="button" aria-label={`Edit expense ${expense.name}`} onClick={() => onEditRecord(expense)}>Edit</button><button className="finance-danger-button" type="button" aria-label={`Delete expense ${expense.name}`} onClick={() => void deleteCrmRecord(expense).catch((cause) => setError(cause instanceof Error ? cause.message : "The expense could not be deleted."))}>Delete</button></span></td></tr>
        }) : <tr><td colSpan={10}><p className="finance-empty">{model.expenses.length ? "No expenses match these filters." : "No expenses recorded yet."}</p></td></tr>}
      </tbody></FinanceTable>
    </section>
  </div>

  if (tab === "bank") return <BankTab model={model} bankId={bankId} setBankId={setBankId} direction={direction} setDirection={setDirection} from={from} setFrom={setFrom} to={to} setTo={setTo} onNewRecord={() => onNewRecord("bank")} onEditBank={onEditBank} onBankEntry={onBankEntry} onExport={exportLedger} onEditEntry={(entry) => { if (entry.sourceKind === "adjustment") onEditBankEntry(entry.id); else { const source = model.find(entry.sourceId); if (source) onEditRecord(source) } }} />

  return <ReportsTab model={model} currency={currency} monthlyReports={monthlyReports} clientProfit={clientProfit} profitMonth={profitMonth} onProfitMonth={setProfitMonth} agingInvoices={agingInvoices} agingBuckets={agingBuckets} onExportAging={openAgingCsv} onExportPdf={() => void exportReportPdf()} onExportCsv={() => exportReportsCsv(model, currency, monthlyReports, clientProfit, agingInvoices)} />
}

function ExpenseBreakdown({ model, currency }: { model: FinanceModel; currency: FinanceCurrency }) {
  const breakdown = new Map<string, number>()
  for (const expense of model.expenses.filter((item) => model.currencyForExpense(item) === currency)) {
    const name = String(dataOf(expense).category || "Other")
    breakdown.set(name, (breakdown.get(name) || 0) + Number(dataOf(expense).amount || 0))
  }
  const entries = [...breakdown.entries()].sort((left, right) => right[1] - left[1])
  const total = entries.reduce((sum, [, value]) => sum + value, 0)
  const chartConfig = Object.fromEntries(entries.slice(0, 5).map(([name], index) => [`category${index}`, { label: name, color: `var(--chart-${index + 1})` }])) as ChartConfig
  const chartData = entries.map(([name, value], index) => ({ key: `category${index % 5}`, category: name, value }))
  return <section className="finance-panel"><div className="finance-panel-heading"><div><h2>Category breakdown</h2><p>{currency} · all recorded expenses</p></div></div><div className="finance-donut-layout">
    {total ? <ChartContainer config={chartConfig} className="h-36 w-36 shrink-0" aria-label={`Expense breakdown totaling ${cash(total, currency)}`}><PieChart><Pie data={chartData} dataKey="value" nameKey="key" innerRadius={45} outerRadius={66} strokeWidth={2}>{chartData.map((item, index) => <Cell key={`${item.category}-${index}`} fill={`var(--color-${item.key})`} />)}</Pie><ChartTooltip content={<ChartTooltipContent hideLabel formatter={(value) => cash(value, currency)} />} /></PieChart></ChartContainer> : <div className="finance-donut finance-donut-empty" role="img" aria-label="No expenses recorded"><i>No data</i></div>}
    <div className="finance-category-legend">{entries.length ? entries.map(([name, value], index) => <div key={name}><span><i style={{ background: `var(--chart-${index % 5 + 1})` }} />{name}</span><strong>{cash(value, currency)}</strong></div>) : <p className="finance-empty">Expenses will be summarized by category.</p>}</div>
  </div></section>
}

function BankTab({ model, bankId, setBankId, direction, setDirection, from, setFrom, to, setTo, onNewRecord, onEditBank, onBankEntry, onExport, onEditEntry }: {
  model: FinanceModel
  bankId: string
  setBankId: (value: string) => void
  direction: string
  setDirection: (value: string) => void
  from: string
  setFrom: (value: string) => void
  to: string
  setTo: (value: string) => void
  onNewRecord: () => void
  onEditBank: (record: CrmRecord) => void
  onBankEntry: (bankId?: string) => void
  onExport: () => void
  onEditEntry: (entry: FinanceLedgerEntry) => void
}) {
  const chronological = [...model.ledger].sort((left, right) => String(left.date).localeCompare(String(right.date)) || Number(left.createdAt || 0) - Number(right.createdAt || 0))
  const running = new Map<string, number>()
  for (const entry of chronological) {
    const opening = Number(dataOf(model.find(entry.bank)).amount || 0)
    const prior = running.has(entry.bank) ? Number(running.get(entry.bank)) : opening
    running.set(entry.bank, prior + (entry.direction === "credit" ? Number(entry.amount_cents) : -Number(entry.amount_cents)) / 100)
    entry.runningBalance = running.get(entry.bank)
  }
  const visible = model.ledger.filter((entry) => (!bankId || entry.bank === bankId) && (!direction || entry.direction === direction) && (!from || entry.date >= from) && (!to || entry.date <= to))
    .sort((left, right) => String(right.date).localeCompare(String(left.date)) || Number(right.createdAt || 0) - Number(left.createdAt || 0))
  return <div className="finance-content">
    <SectionHeader eyebrow="CASH MANAGEMENT" title="Bank accounts" description="Opening balance plus locked credits, debits, and adjustments." actions={<><button className="button-secondary" type="button" onClick={() => onBankEntry()}>Record bank entry</button><button className="button-primary" type="button" onClick={onNewRecord}>Add bank account</button></>} />
    <div className="finance-account-grid finance-bank-grid">{model.banks.length ? model.banks.map((bank) => <article className="finance-account-card finance-bank-card" key={bank.id}><div><strong>{bank.name}</strong><StatusBadge status={String(dataOf(bank).status || "Active")} /></div><small>{String(dataOf(bank).accountTitle || "Account title not set")} · {model.currencyForBank(bank.id)}</small><b>{cash(model.accountBalance(bank), model.currencyForBank(bank.id))}</b><small>{dataOf(bank).accountNumber ? `•••• ${String(dataOf(bank).accountNumber).slice(-4)}` : "Account details not set"}</small><div className="finance-header-actions"><button className="button-secondary" type="button" onClick={() => onEditBank(bank)}>Details</button>{String(dataOf(bank).status || "Active") === "Active" ? <button className="finance-link-button" type="button" onClick={() => onBankEntry(bank.id)}>Record entry</button> : null}</div></article>) : <EmptyState title="No bank accounts" description="Add an account to receive payments and track balances." />}</div>
    <section className="finance-panel finance-table-panel"><div className="finance-panel-heading"><div><h2>Bank ledger</h2><p>Running balances include each posted entry in its account currency.</p></div><CsvButton onClick={onExport} /></div>
      <div className="finance-filter-row"><FilterSelect label="Account" value={bankId} onChange={setBankId} options={[["", "All accounts"], ...model.banks.map((bank) => [bank.id, `${bank.name} · ${model.currencyForBank(bank.id)}`] as [string, string])]} /><FilterSelect label="Direction" value={direction} onChange={setDirection} options={[["", "All entries"], ["credit", "Credit"], ["debit", "Debit"]]} /><DateFilter label="From" value={from} onChange={setFrom} /><DateFilter label="To" value={to} onChange={setTo} /></div>
      <FinanceTable minWidth={800}><thead><tr>{["Date", "Bank account", "Entry", "Direction", "Amount", "Running balance", ""].map((label, index) => <th key={label || index} scope="col">{label || <span className="sr-only">Actions</span>}</th>)}</tr></thead><tbody>
        {visible.length ? visible.map((entry) => { const credit = entry.direction === "credit"; const bank = model.find(entry.bank); const source = entry.sourceKind === "adjustment" ? "Manual adjustment" : entry.sourceKind === "payment" ? "Payment received" : "Expense recorded"; return <tr key={entry.id}><td>{dateLabel(entry.date)}</td><td>{bank?.name || entry.bankName || "—"}</td><td><strong>{entry.reason}</strong><small>{source}</small></td><td><StatusBadge status={credit ? "Credit" : "Debit"} /></td><td className={credit ? "finance-credit" : "finance-debit"}>{credit ? "+" : "−"}{cash(Number(entry.amount_cents) / 100, model.currencyForBank(entry.bank))}</td><td>{cash(entry.runningBalance, model.currencyForBank(entry.bank))}</td><td>{entry.sourceKind === "adjustment" || model.find(entry.sourceId) ? <button className="button-secondary" type="button" aria-label={`Edit entry ${entry.reason}`} onClick={() => onEditEntry(entry)}>Edit</button> : null}</td></tr> }) : <tr><td colSpan={7}><p className="finance-empty">{model.ledger.length ? "No ledger entries match these filters." : "Bank entries appear after payments, expenses, or adjustments are recorded."}</p></td></tr>}
      </tbody></FinanceTable>
    </section>
  </div>
}

function ReportsTab({ model, currency, monthlyReports, clientProfit, profitMonth, onProfitMonth, agingInvoices, agingBuckets, onExportAging, onExportPdf, onExportCsv }: {
  model: FinanceModel
  currency: FinanceCurrency
  monthlyReports: Array<{ month: string; revenue: number; expenses: number; payroll?: number }>
  clientProfit: Array<[string, { revenue: number; expenses: number; fee?: number }]>
  profitMonth: string
  onProfitMonth: (month: string) => void
  agingInvoices: CrmRecord[]
  agingBuckets: Array<{ label: string; amount: number }>
  onExportAging: () => void
  onExportPdf: () => void
  onExportCsv: () => void
}) {
  const maxAging = Math.max(1, ...agingBuckets.map((bucket) => bucket.amount))
  return <div className="finance-content">
    <SectionHeader eyebrow="FINANCIAL STATEMENTS" title="Reports" description={`Profit and loss, client profitability, and invoice aging · ${currency} totals.`} actions={<><CsvButton onClick={onExportCsv} /><button className="button-primary" type="button" onClick={onExportPdf}>Download PDF</button></>} />
    <div className="finance-report-grid">
      <section className="finance-panel"><div className="finance-panel-heading"><div><h2>Profit &amp; loss by month</h2><p>Money received less all recorded expenses, including salaries and payroll.</p></div></div><div className="finance-report-table-wrap"><FinanceTable minWidth={560}><thead><tr>{["Month", "Revenue", "Salaries & payroll", "All expenses", "Net profit", "Margin"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{monthlyReports.length ? [...monthlyReports].reverse().map((row) => <tr key={row.month}><td>{monthLabel(row.month)} {row.month.slice(0, 4)}</td><td>{cash(row.revenue, currency)}</td><td>{cash(row.payroll || 0, currency)}</td><td>{cash(row.expenses, currency)}</td><td className={row.revenue - row.expenses < 0 ? "is-loss" : ""}>{cash(row.revenue - row.expenses, currency)}</td><td>{row.revenue ? `${Math.round((row.revenue - row.expenses) / row.revenue * 100)}%` : "—"}</td></tr>) : <tr><td colSpan={6}><p className="finance-empty">No posted activity to report yet.</p></td></tr>}</tbody></FinanceTable></div></section>
      <section className="finance-panel finance-panel-wide"><div className="finance-panel-heading"><div><h2>Client profitability</h2><p>Received from each client minus the expenses linked to them. Set each client&apos;s monthly fee in their profile.</p></div><label className="profit-month-select"><span className="sr-only">Period</span><select value={profitMonth} onChange={(event) => onProfitMonth(event.target.value)}><option value="">All time</option>{Array.from({ length: 12 }, (_, index) => { const date = new Date(); date.setDate(1); date.setMonth(date.getMonth() - index); const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`; return <option key={key} value={key}>{new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(date)}</option> })}</select></label></div><div className="finance-report-table-wrap"><FinanceTable minWidth={560}><thead><tr>{["Client", "Monthly fee", "Received", "Expenses", "Net profit", "Margin"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{clientProfit.length ? clientProfit.map(([name, row]) => { const net = row.revenue - row.expenses; return <tr key={name}><td>{name}</td><td>{row.fee ? cash(row.fee, currency) : "—"}</td><td>{cash(row.revenue, currency)}</td><td>{cash(row.expenses, currency)}</td><td className={net < 0 ? "is-loss" : ""}>{cash(net, currency)}</td><td>{row.revenue ? `${Math.round(net / row.revenue * 100)}%` : "—"}</td></tr> }) : <tr><td colSpan={6}><p className="finance-empty">No payments or client expenses in this period.</p></td></tr>}</tbody></FinanceTable></div></section>
      <section className="finance-panel"><div className="finance-panel-heading"><div><h2>Invoice aging</h2><p>Outstanding balance by due date · {currency}</p></div><button className="finance-link-button" type="button" onClick={onExportAging}>Export aging CSV</button></div><div className="finance-aging-list">{agingBuckets.map((bucket) => <div className="finance-aging-row" key={bucket.label}><div><span>{bucket.label}</span><strong>{cash(bucket.amount, currency)}</strong></div><div className="finance-aging-track" role="meter" aria-label={`${bucket.label} invoice balance`} aria-valuemin={0} aria-valuemax={maxAging} aria-valuenow={bucket.amount}><i style={{ width: `${Math.round(bucket.amount / maxAging * 100)}%` }} /></div></div>)}</div><div className="finance-report-table-wrap"><FinanceTable minWidth={650}><thead><tr>{["Invoice", "Client", "Due date", "Balance", "Days overdue", "Status"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead><tbody>{agingInvoices.length ? agingInvoices.map((invoice) => <tr key={invoice.id}><td>{invoiceNumber(invoice, model.invoices)}</td><td>{model.clientName(invoice)}</td><td>{dateLabel(dataOf(invoice).due)}</td><td>{cash(model.invoiceDue(invoice), model.currencyForInvoice(invoice))}</td><td>{Math.max(0, -(dateGap(dataOf(invoice).due) || 0))}</td><td><StatusBadge status={model.invoiceState(invoice)} /></td></tr>) : <tr><td colSpan={6}><p className="finance-empty">No open invoices in this currency.</p></td></tr>}</tbody></FinanceTable></div></section>
    </div>
  </div>
}

function exportReportsCsv(model: FinanceModel, currency: FinanceCurrency, monthly: Array<{ month: string; revenue: number; expenses: number }>, clientTotals: Array<[string, { revenue: number; expenses: number }]>, openInvoices: CrmRecord[]) {
  const rows = [
    ...monthly.map((row) => ["Profit & loss", row.month, currency, row.revenue, row.expenses, row.revenue - row.expenses, "", "", "", "", ""]),
    ...clientTotals.map(([name, row]) => ["Client profitability", name, currency, row.revenue, row.expenses, row.revenue - row.expenses, "", "", "", "", ""]),
    ...openInvoices.map((invoice) => ["Aging", invoiceNumber(invoice, model.invoices), currency, "", "", "", model.clientName(invoice), dataOf(invoice).due, model.invoiceDue(invoice), Math.max(0, -(dateGap(dataOf(invoice).due) || 0)), model.invoiceState(invoice)]),
  ]
  downloadCsv(`growiz-financial-report-${currency.toLowerCase()}.csv`, ["Report", "Period / client / invoice", "Currency", "Revenue", "Expenses", "Net", "Client", "Due date", "Balance", "Days overdue", "Status"], rows)
}
