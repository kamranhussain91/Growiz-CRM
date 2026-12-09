"use client"

import { useMemo, useState } from "react"
import { Plus } from "lucide-react"
import type { CrmRecord, CrmState } from "./types"
import { EmptyState } from "./design-system"
import { localDateKey } from "./productivity-data"

const PKR = (value: number) => `PKR ${Math.round(value).toLocaleString("en")}`
const monthKey = (date: string) => String(date || "").slice(0, 7)
const monthLabel = (key: string) => {
  const [year, month] = key.split("-").map(Number)
  return new Intl.DateTimeFormat("en", { month: "short", year: "numeric" }).format(new Date(year, month - 1, 1))
}
const amount = (record: CrmRecord) => Number(record.data.amount || 0)
const isPkr = (record: CrmRecord, invoices: CrmRecord[]) => {
  const own = String(record.data.currency || "").toUpperCase()
  if (own) return own === "PKR"
  const invoice = invoices.find((item) => item.id === record.data.invoice)
  return String(invoice?.data.currency || "PKR").toUpperCase() === "PKR"
}

export type ClientMonth = { month: string; fee: number; invoiced: number; received: number; expenses: number; profit: number }

/** Monthly profit for one client: money received minus expenses linked to the client (PKR records only). */
export function clientMonths(client: CrmRecord, records: CrmRecord[], months = 12): ClientMonth[] {
  const fee = Number(client.data.monthlyFee || 0)
  const invoices = records.filter((record) => record.kind === "invoice" && record.client === client.id && !["Draft", "Void"].includes(String(record.data.status)))
  const payments = records.filter((record) => record.kind === "payment" && record.client === client.id && isPkr(record, invoices))
  const expenses = records.filter((record) => record.kind === "expense" && record.client === client.id && isPkr(record, invoices))
  const today = new Date(`${localDateKey()}T00:00:00`)
  return Array.from({ length: months }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth() - index, 1)
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
    const received = payments.filter((record) => monthKey(String(record.data.date)) === key).reduce((sum, record) => sum + amount(record), 0)
    const spent = expenses.filter((record) => monthKey(String(record.data.date)) === key).reduce((sum, record) => sum + amount(record), 0)
    const invoiced = invoices.filter((record) => monthKey(String(record.data.date)) === key && String(record.data.currency || "PKR").toUpperCase() === "PKR").reduce((sum, record) => sum + amount(record), 0)
    return { month: key, fee, invoiced, received, expenses: spent, profit: received - spent }
  })
}

export function ClientProfitability({ client, state, onRecordExpense }: { client: CrmRecord; state: CrmState; onRecordExpense: () => void }) {
  const rows = useMemo(() => clientMonths(client, state.records), [client, state.records])
  const [selected, setSelected] = useState(rows[0]?.month || "")
  const current = rows.find((row) => row.month === selected) || rows[0]
  const fee = Number(client.data.monthlyFee || 0)
  const expenses = state.records.filter((record) => record.kind === "expense" && record.client === client.id && monthKey(String(record.data.date)) === current?.month)
    .sort((left, right) => String(right.data.date).localeCompare(String(left.data.date)))
  const totals = rows.reduce((sum, row) => ({ received: sum.received + row.received, expenses: sum.expenses + row.expenses }), { received: 0, expenses: 0 })
  const margin = (row: { received: number; profit: number }) => row.received ? `${Math.round(row.profit / row.received * 100)}%` : "—"

  return <>
    <div className="hub-section-heading"><div><h2>Profitability</h2><p>Money received from {client.name} minus the expenses you linked to this client. Admins only. PKR amounts.</p></div><div className="hub-file-actions"><label className="profit-month-select"><span className="sr-only">Month</span><select value={current?.month} onChange={(event) => setSelected(event.target.value)}>{rows.map((row) => <option key={row.month} value={row.month}>{monthLabel(row.month)}</option>)}</select></label><button className="button-primary" type="button" onClick={onRecordExpense}><Plus aria-hidden="true" /> Record expense</button></div></div>
    {!fee ? <p className="profit-hint">Add this client&apos;s <strong>monthly fee</strong> in Profile → Edit profile to compare it against what you actually received.</p> : null}
    {current ? <div className="profit-cards">
      <div><span>Monthly fee</span><strong>{fee ? PKR(fee) : "Not set"}</strong></div>
      <div><span>Received</span><strong>{PKR(current.received)}</strong><small>{fee ? `${Math.round(current.received / fee * 100)}% of fee` : `Invoiced ${PKR(current.invoiced)}`}</small></div>
      <div><span>Expenses</span><strong>{PKR(current.expenses)}</strong><small>{expenses.length} recorded</small></div>
      <div className={current.profit < 0 ? "is-loss" : "is-profit"}><span>Net profit</span><strong>{PKR(current.profit)}</strong><small>Margin {margin(current)}</small></div>
      <div><span>Expected profit</span><strong>{fee ? PKR(fee - current.expenses) : "—"}</strong><small>Fee minus expenses</small></div>
    </div> : null}
    <section className="profit-section"><h3>Expenses in {current ? monthLabel(current.month) : "this month"}</h3>
      {expenses.length ? <ul className="profit-expenses">{expenses.map((expense) => <li key={expense.id}><span><strong>{expense.name}</strong><small>{String(expense.data.category || "Other")} · {String(expense.data.date || "")}</small></span><b>{PKR(amount(expense))}</b></li>)}</ul> : <EmptyState title="No expenses for this client this month" description="Record expenses (ad spend you paid, freelancers, software) against this client to see the real profit." />}
    </section>
    <section className="profit-section"><h3>Last 12 months</h3>
      <div className="profit-table-wrap"><table className="profit-table"><thead><tr><th scope="col">Month</th><th scope="col">Invoiced</th><th scope="col">Received</th><th scope="col">Expenses</th><th scope="col">Net profit</th><th scope="col">Margin</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.month} className={row.month === current?.month ? "is-selected" : ""}><th scope="row">{monthLabel(row.month)}</th><td>{PKR(row.invoiced)}</td><td>{PKR(row.received)}</td><td>{PKR(row.expenses)}</td><td className={row.profit < 0 ? "is-loss" : ""}>{PKR(row.profit)}</td><td>{margin(row)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">12 months</th><td /><td>{PKR(totals.received)}</td><td>{PKR(totals.expenses)}</td><td className={totals.received - totals.expenses < 0 ? "is-loss" : ""}>{PKR(totals.received - totals.expenses)}</td><td>{margin({ received: totals.received, profit: totals.received - totals.expenses })}</td></tr></tfoot>
      </table></div>
    </section>
  </>
}
