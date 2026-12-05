"use client"

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import type { ChartConfig } from "@/components/ui/chart"
import { EmptyState, StatCard, StatusBadge } from "./design-system"
import type { FinanceCurrency, FinanceModel, FinancePeriod } from "./finance-utils"
import { cash, dataOf, dateGap, dateKey, monthKey, monthLabel, periodBounds } from "./finance-utils"
import type { CrmRecord } from "./types"

const cashFlowConfig = {
  revenue: { label: "Revenue", color: "var(--chart-1)" },
  expenses: { label: "Expenses", color: "var(--chart-2)" },
} satisfies ChartConfig

type FinanceOverviewTabProps = {
  model: FinanceModel
  currency: FinanceCurrency
  period: FinancePeriod
  onOpenInvoice: (invoice: CrmRecord) => void
  onTabChange: (tab: string) => void
  onBankEntry: (bankId?: string) => void
}

export function FinanceOverviewTab({ model, currency, period, onOpenInvoice, onTabChange, onBankEntry }: FinanceOverviewTabProps) {
  const bounds = periodBounds(period)
  const inPeriod = (date: string) => !date || (date >= bounds.from && date <= bounds.to)
  const selectedPayments = model.payments.filter((payment) => inPeriod(model.dateFor(payment)) && model.currencyForPayment(payment) === currency)
  const selectedExpenses = model.expenses.filter((expense) => inPeriod(model.dateFor(expense)) && model.currencyForExpense(expense) === currency)
  const selectedLedger = model.ledger.filter((entry) => inPeriod(entry.date) && model.ledgerCurrency(entry) === currency)
  const invoices = model.invoices.filter((invoice) => !["Draft", "Void"].includes(model.invoiceState(invoice)) && model.currencyForInvoice(invoice) === currency)
  const collected = selectedPayments.reduce((sum, payment) => sum + Number(dataOf(payment).amount || 0), 0)
  const spent = selectedExpenses.reduce((sum, expense) => sum + Number(dataOf(expense).amount || 0), 0)
  const outstanding = invoices.reduce((sum, invoice) => sum + model.invoiceDue(invoice), 0)
  const overdue = invoices.filter((invoice) => model.invoiceState(invoice) === "Overdue").reduce((sum, invoice) => sum + model.invoiceDue(invoice), 0)
  const cashFlow = selectedLedger.reduce((sum, entry) => sum + (entry.direction === "credit" ? Number(entry.amount_cents) : -Number(entry.amount_cents)), 0) / 100
  const currentBanks = model.banks.filter((bank) => model.currencyForBank(bank.id) === currency)
  const totalBankBalance = currentBanks.reduce((sum, bank) => sum + model.accountBalance(bank), 0)
  const chartsCount = period === "year" || period === "all" ? 12 : 6
  const firstMonth = new Date().getMonth() - (chartsCount - 1)
  const chartData = Array.from({ length: chartsCount }, (_, index) => {
    const date = new Date(new Date().getFullYear(), firstMonth + index, 1)
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
    return {
      label: monthLabel(key),
      revenue: model.payments.filter((payment) => model.currencyForPayment(payment) === currency && monthKey(model.dateFor(payment)) === key).reduce((sum, payment) => sum + Number(dataOf(payment).amount || 0), 0),
      expenses: model.expenses.filter((expense) => model.currencyForExpense(expense) === currency && monthKey(model.dateFor(expense)) === key).reduce((sum, expense) => sum + Number(dataOf(expense).amount || 0), 0),
    }
  })
  const hasChartData = chartData.some((item) => item.revenue || item.expenses)
  const today = dateKey()
  const aging = [
    { label: "Current", match: (invoice: CrmRecord) => !dataOf(invoice).due || String(dataOf(invoice).due) >= today },
    { label: "1–30 days", match: (invoice: CrmRecord) => { const gap = dateGap(dataOf(invoice).due); return gap !== null && gap < 0 && gap >= -30 } },
    { label: "31–60 days", match: (invoice: CrmRecord) => { const gap = dateGap(dataOf(invoice).due); return gap !== null && gap < -30 && gap >= -60 } },
    { label: "60+ days", match: (invoice: CrmRecord) => { const gap = dateGap(dataOf(invoice).due); return gap !== null && gap < -60 } },
  ].map((bucket) => ({ label: bucket.label, amount: invoices.filter((invoice) => model.invoiceDue(invoice) > 0 && bucket.match(invoice)).reduce((sum, invoice) => sum + model.invoiceDue(invoice), 0) }))
  const agingMax = Math.max(1, ...aging.map((item) => item.amount))
  const upcoming = invoices.filter((invoice) => model.invoiceDue(invoice) > 0 && String(dataOf(invoice).due || "") >= today && (dateGap(dataOf(invoice).due) ?? 999) <= 14)
    .sort((left, right) => String(dataOf(left).due).localeCompare(String(dataOf(right).due))).slice(0, 5)
  const topClients = new Map<string, number>()
  for (const payment of model.payments.filter((item) => model.currencyForPayment(item) === currency)) {
    const name = model.clientName(payment)
    topClients.set(name, (topClients.get(name) || 0) + Number(dataOf(payment).amount || 0))
  }
  const topRows = [...topClients.entries()].sort((left, right) => right[1] - left[1]).slice(0, 5)

  return <div className="finance-content finance-overview-content">
    <div className="finance-stat-grid">
      <StatCard label="Revenue collected" value={cash(collected, currency)} detail={`${selectedPayments.length} posted payments`} tone="success" />
      <StatCard label="Outstanding" value={cash(outstanding, currency)} detail={`${invoices.filter((invoice) => model.invoiceDue(invoice) > 0).length} open invoices`} />
      <StatCard label="Overdue" value={cash(overdue, currency)} detail={`${invoices.filter((invoice) => model.invoiceState(invoice) === "Overdue").length} overdue invoices`} tone="danger" />
      <StatCard label="Expenses" value={cash(spent, currency)} detail={`${selectedExpenses.length} recorded expenses`} tone="warning" />
      <StatCard label="Net cash flow" value={cash(cashFlow, currency)} detail="Credits less debits" />
      <StatCard label="Total bank balance" value={cash(totalBankBalance, currency)} detail={`${currentBanks.length} accounts`} />
    </div>
    <div className="finance-overview-grid">
      <section className="finance-panel finance-chart-panel">
        <div className="finance-panel-heading"><div><h2>Cash flow</h2><p>Collected revenue and recorded expenses by month · {currency}</p></div><div className="finance-legend"><span><i />Revenue</span><span><i className="expenses" />Expenses</span></div></div>
        {hasChartData ? <ChartContainer config={cashFlowConfig} className="h-64 w-full" aria-label="Cash flow by month">
          <BarChart data={chartData} accessibilityLayer>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} />
            <YAxis tickLine={false} axisLine={false} tickFormatter={(value: number) => value.toLocaleString()} />
            <ChartTooltip cursor={false} content={<ChartTooltipContent formatter={(value) => cash(value, currency)} />} />
            <Bar dataKey="revenue" fill="var(--color-revenue)" radius={[4, 4, 0, 0]} />
            <Bar dataKey="expenses" fill="var(--color-expenses)" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ChartContainer> : <p className="finance-empty">No cash-flow activity in this period.</p>}
      </section>
      <section className="finance-panel">
        <div className="finance-panel-heading"><div><h2>Invoice aging</h2><p>Outstanding balance by days past due</p></div></div>
        <div className="finance-aging-list">{aging.map((item) => <div className="finance-aging-row" key={item.label}><div><span>{item.label}</span><strong>{cash(item.amount, currency)}</strong></div><div className="finance-aging-track" role="meter" aria-label={`${item.label} balance`} aria-valuemin={0} aria-valuemax={agingMax} aria-valuenow={item.amount}><i style={{ width: `${Math.round(item.amount / agingMax * 100)}%` }} /></div></div>)}</div>
      </section>
      <section className="finance-panel">
        <div className="finance-panel-heading"><div><h2>Upcoming dues</h2><p>Invoices due in the next 14 days</p></div><button className="finance-link-button" type="button" onClick={() => onTabChange("invoice")}>All invoices</button></div>
        {upcoming.length ? <div className="finance-upcoming-list">{upcoming.map((invoice) => { const days = dateGap(dataOf(invoice).due); return <button className="finance-upcoming-row" key={invoice.id} type="button" onClick={() => onOpenInvoice(invoice)}><span><strong>{invoice.name}</strong><small>{model.clientName(invoice)} · {String(dataOf(invoice).number || invoice.id)}</small></span><span>{days === 0 ? "Due today" : `Due in ${days} ${days === 1 ? "day" : "days"}`}<strong>{cash(model.invoiceDue(invoice), model.currencyForInvoice(invoice))}</strong></span></button> })}</div> : <EmptyState title="No upcoming invoices" description={`No ${currency} invoices are due in the next 14 days.`} />}
      </section>
      <section className="finance-panel">
        <div className="finance-panel-heading"><div><h2>Top clients</h2><p>Collected revenue · {currency}</p></div></div>
        {topRows.length ? <div className="finance-top-clients">{topRows.map(([name, value], index) => <div key={name}><span className="finance-rank">{index + 1}</span><strong>{name}</strong><b>{cash(value, currency)}</b></div>)}</div> : <EmptyState title="No client revenue yet" description="Client totals appear after a payment is posted." />}
      </section>
      <section className="finance-panel finance-bank-panel">
        <div className="finance-panel-heading"><div><h2>Bank accounts</h2><p>Available balance by account</p></div><button className="finance-link-button" type="button" onClick={() => onTabChange("bank")}>Manage accounts</button></div>
        <div className="finance-account-grid">{currentBanks.length ? currentBanks.map((bank) => <article className="finance-account-card" key={bank.id}><div><strong>{bank.name}</strong><StatusBadge status={String(dataOf(bank).status || "Active")} /></div><small>{String(dataOf(bank).accountTitle || dataOf(bank).accountNumber || "Bank account")} · {model.currencyForBank(bank.id)}</small><b>{cash(model.accountBalance(bank), model.currencyForBank(bank.id))}</b><button className="finance-link-button" type="button" onClick={() => onBankEntry(bank.id)}>Record bank entry</button></article>) : <EmptyState title={`No ${currency} bank accounts`} description="Add a bank account from the Bank accounts tab." />}</div>
      </section>
    </div>
  </div>
}
