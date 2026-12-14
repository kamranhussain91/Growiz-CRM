import type { CrmRecord, CrmState } from "./types"

export type FinanceLedgerEntry = NonNullable<CrmState["ledger"]>[number] & {
  sourceKind?: string
  sourceId?: string
  createdAt?: number
  runningBalance?: number
}
export type FinanceCurrency = "PKR" | "USD" | "AED" | "SAR" | "GBP" | "EUR" | "AUD" | "CAD"
export type FinancePeriod = "month" | "quarter" | "year" | "all"

/** Bank accounts and finance views (agency money stays in these). */
export const financeCurrencies: FinanceCurrency[] = ["PKR", "USD", "GBP", "AUD"]
/** Invoices to local and international clients can be issued in any of these. */
export const invoiceCurrencies: FinanceCurrency[] = ["PKR", "USD", "AED", "SAR", "GBP", "EUR", "AUD", "CAD"]
export const financeExpenseCategories = ["Salary", "Payroll", "Contractor", "Software", "Marketing", "Operations", "Travel", "Other"]
export const financeInvoiceStatuses = ["DRAFT", "DUE", "OVERDUE", "PARTIALLY PAID", "PAYMENT REPORTED", "PAID", "VOID"]

export function dataOf(record?: CrmRecord | null): Record<string, unknown> {
  return record?.data || {}
}

export function currencyLabel(value: unknown): FinanceCurrency {
  const code = String(value || "PKR").toUpperCase()
  return invoiceCurrencies.includes(code as FinanceCurrency) ? code as FinanceCurrency : "PKR"
}

export function cash(value: unknown, currency: unknown = "PKR") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currencyLabel(currency), maximumFractionDigits: 2 }).format(Number(value || 0))
}

export function toCents(value: unknown) {
  return Math.round(Number(value || 0) * 100)
}

export function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

export function dateLabel(value: unknown) {
  if (!value) return "—"
  const parsed = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T12:00:00`)
  return Number.isNaN(parsed.getTime()) ? "—" : new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(parsed)
}

export function dateGap(value: unknown, reference = new Date()) {
  const date = String(value || "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const [year, month, day] = date.split("-").map(Number)
  const target = new Date(year, month - 1, day)
  if (target.getFullYear() !== year || target.getMonth() !== month - 1 || target.getDate() !== day) return null
  const today = new Date(reference.getFullYear(), reference.getMonth(), reference.getDate())
  return Math.round((target.getTime() - today.getTime()) / 86_400_000)
}

export function periodBounds(period: FinancePeriod, reference = new Date()) {
  const year = reference.getFullYear()
  const month = reference.getMonth()
  if (period === "month") return { from: dateKey(new Date(year, month, 1)), to: dateKey(new Date(year, month + 1, 0)) }
  if (period === "quarter") {
    const startMonth = Math.floor(month / 3) * 3
    return { from: dateKey(new Date(year, startMonth, 1)), to: dateKey(new Date(year, startMonth + 3, 0)) }
  }
  if (period === "year") return { from: `${year}-01-01`, to: `${year}-12-31` }
  return { from: "0000-01-01", to: "9999-12-31" }
}

export function invoiceNumber(invoice: CrmRecord, invoices: CrmRecord[]) {
  const saved = dataOf(invoice).number
  if (saved) return String(saved)
  const ordered = [...invoices].sort((left, right) => `${dataOf(left).date || ""}-${left.id}`.localeCompare(`${dataOf(right).date || ""}-${right.id}`))
  const index = ordered.findIndex((item) => item.id === invoice.id)
  return `INV-${String(index + 1).padStart(4, "0")}`
}

export function amountPaid(invoice: CrmRecord, payments: CrmRecord[]) {
  return payments.filter((payment) => dataOf(payment).invoice === invoice.id).reduce((sum, payment) => sum + toCents(dataOf(payment).invoiceAmount ?? dataOf(payment).amount), 0) / 100
}

export function invoiceBalance(invoice: CrmRecord, payments: CrmRecord[]) {
  return Math.max(0, Number(dataOf(invoice).amount || 0) - amountPaid(invoice, payments))
}

export function invoiceStatus(invoice: CrmRecord, payments: CrmRecord[]) {
  const data = dataOf(invoice)
  const remaining = invoiceBalance(invoice, payments)
  if (["Draft", "Void"].includes(String(data.status))) return String(data.status)
  if (remaining <= 0.005) return "Paid"
  if (data.status === "Payment reported" || (Array.isArray(data.paymentReports) && data.paymentReports.some((report) => (report as { status?: string }).status === "pending"))) return "Payment reported"
  if (remaining < Number(data.amount || 0) - 0.005) return "Partially paid"
  if (data.due && String(data.due) < dateKey()) return "Overdue"
  return "Pending"
}

export function recordCurrencyForBank(records: CrmRecord[], bankId: unknown) {
  return currencyLabel(dataOf(records.find((record) => record.id === bankId)).currency)
}

export function paymentCurrency(payment: CrmRecord, records: CrmRecord[]) {
  const data = dataOf(payment)
  const invoice = records.find((record) => record.id === data.invoice)
  return currencyLabel(data.currency || (invoice ? dataOf(invoice).currency : recordCurrencyForBank(records, data.bank)))
}

export function expenseCurrency(expense: CrmRecord, records: CrmRecord[]) {
  const data = dataOf(expense)
  return currencyLabel(data.currency || recordCurrencyForBank(records, data.bank))
}

export function bankBalance(bank: CrmRecord, ledger: FinanceLedgerEntry[]) {
  return Number(dataOf(bank).amount || 0) + ledger.filter((entry) => entry.bank === bank.id).reduce((sum, entry) => sum + (entry.direction === "credit" ? Number(entry.amount_cents) : -Number(entry.amount_cents)), 0) / 100
}

export function dateForRecord(record: CrmRecord) {
  return String(dataOf(record).date || dataOf(record).due || "")
}

export function monthKey(value: unknown) {
  return String(value || "").slice(0, 7)
}

export function monthLabel(value: string) {
  return value ? new Intl.DateTimeFormat("en", { month: "short" }).format(new Date(`${value}-01T12:00:00`)) : "—"
}

export function downloadCsv(filename: string, headers: unknown[], rows: unknown[][]) {
  const quote = (value: unknown) => `"${String(value ?? "").replaceAll('"', '""')}"`
  const contents = [headers, ...rows].map((row) => row.map(quote).join(",")).join("\r\n")
  const link = document.createElement("a")
  const url = URL.createObjectURL(new Blob(["\uFEFF", contents], { type: "text/csv;charset=utf-8" }))
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function createFinanceModel(state: CrmState) {
  const records = state.records || []
  const clients = records.filter((record) => record.kind === "client")
  const invoices = records.filter((record) => record.kind === "invoice")
  const payments = records.filter((record) => record.kind === "payment")
  const expenses = records.filter((record) => record.kind === "expense")
  const banks = records.filter((record) => record.kind === "bank")
  const ledger = (state.ledger || []) as FinanceLedgerEntry[]
  const find = (id: unknown) => records.find((record) => record.id === String(id || ""))
  const clientName = (record?: CrmRecord | null) => record?.clientName || find(record?.client)?.name || "—"
  const currencyForBank = (bankId: unknown) => recordCurrencyForBank(records, bankId)
  const currencyForInvoice = (invoice: CrmRecord) => currencyLabel(dataOf(invoice).currency)
  const currencyForPayment = (payment: CrmRecord) => paymentCurrency(payment, records)
  const currencyForExpense = (expense: CrmRecord) => expenseCurrency(expense, records)
  const invoicePaid = (invoice: CrmRecord) => amountPaid(invoice, payments)
  const invoiceDue = (invoice: CrmRecord) => invoiceBalance(invoice, payments)
  const invoiceState = (invoice: CrmRecord) => invoiceStatus(invoice, payments)
  const accountBalance = (bank: CrmRecord) => bankBalance(bank, ledger)
  const ledgerCurrency = (entry: FinanceLedgerEntry) => currencyForBank(entry.bank)
  const dateFor = (record: CrmRecord) => dateForRecord(record)
  return {
    records,
    clients,
    invoices,
    payments,
    expenses,
    banks,
    ledger,
    find,
    clientName,
    currencyForBank,
    currencyForInvoice,
    currencyForPayment,
    currencyForExpense,
    invoicePaid,
    invoiceDue,
    invoiceState,
    accountBalance,
    ledgerCurrency,
    dateFor,
  }
}

export type FinanceModel = ReturnType<typeof createFinanceModel>

/** An international invoice paid into a PKR account: amount = PKR received, invoiceAmount = what it settles. */
export function isCrossCurrencyPayment(payment: CrmRecord) {
  return dataOf(payment).invoiceAmount !== undefined && dataOf(payment).invoiceAmount !== null && dataOf(payment).invoiceAmount !== ""
}

/** Receiving account for an invoice: same currency, or PKR for international remittance. */
export function bankCanReceive(bank: CrmRecord | undefined, invoiceCurrency: string) {
  const own = currencyLabel(dataOf(bank).currency)
  return own === invoiceCurrency || own === "PKR"
}
