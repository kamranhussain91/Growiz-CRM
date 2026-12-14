"use client"

import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react"
import useSWR from "swr"
import { PageHeader } from "./design-system"
import { GrowizLoading } from "./loading"

const BusinessProfileCard = lazy(() => import("./business-profile-card").then((mod) => ({ default: mod.BusinessProfileCard })))
const FinanceBankEntryDialog = lazy(() => import("./finance-bank-entry-dialog").then((mod) => ({ default: mod.FinanceBankEntryDialog })))
const FinanceInvoiceDialog = lazy(() => import("./finance-invoice-dialog").then((mod) => ({ default: mod.FinanceInvoiceDialog })))
const FinanceRecordDialog = lazy(() => import("./finance-record-dialog").then((mod) => ({ default: mod.FinanceRecordDialog })))
const FinanceOverviewTab = lazy(() => import("./finance-overview-tab").then((mod) => ({ default: mod.FinanceOverviewTab })))
const FinanceRecordTabs = lazy(() => import("./finance-record-tabs").then((mod) => ({ default: mod.FinanceRecordTabs })))
import { downloadCsv, createFinanceModel, dataOf, dateGap, financeCurrencies, invoiceNumber } from "./finance-utils"
import type { FinanceCurrency, FinancePeriod } from "./finance-utils"
import { fetchFinanceLedger, financeLedgerKey, refreshCrm } from "./client-api"
import type { CrmRecord, CrmState } from "./types"

type FinanceTab = "finance-overview" | "invoice" | "payment" | "expense" | "bank" | "reports" | "profile"
type RecordDialogKind = "payment" | "expense"
type InvoiceDialogTarget = {
  key: string
  invoice: CrmRecord | null
  initialClientId?: string
  initialData?: Record<string, unknown>
  initialName?: string
}

declare global {
  interface Window {
    GROWIZ_FINANCE_NEW_INVOICE?: (clientId?: string) => void
    GROWIZ_FINANCE_OPEN_INVOICE?: (invoiceId: string) => void
    GROWIZ_FINANCE_EXPORT_AGING?: () => void
    GROWIZ_FINANCE_TAB?: FinanceTab
    GROWIZ_FINANCE_PENDING_CLIENT?: string
  }
}

const tabs: Array<[FinanceTab, string]> = [
  ["finance-overview", "Overview"],
  ["invoice", "Invoices"],
  ["payment", "Payments"],
  ["expense", "Expenses"],
  ["bank", "Bank accounts"],
  ["reports", "Reports"],
  ["profile", "Business profile"],
]

export function FinancePage({ state, onCreate, onEdit, requestedInvoiceId, onRequestHandled }: { state: CrmState; onCreate: (kind: string) => void; onEdit: (record: CrmRecord) => void; requestedInvoiceId?: string; onRequestHandled?: () => void }) {
  const { data: finance, error: financeError, mutate } = useSWR(financeLedgerKey, fetchFinanceLedger)
  const readyState = useMemo(() => ({ ...state, ledger: finance?.ledger }), [state, finance])
  const model = useMemo(() => createFinanceModel(readyState), [readyState])
  const [tab, setTab] = useState<FinanceTab>(() => typeof window !== "undefined" && tabs.some(([key]) => key === window.GROWIZ_FINANCE_TAB) ? window.GROWIZ_FINANCE_TAB as FinanceTab : "finance-overview")
  const [period, setPeriod] = useState<FinancePeriod>("year")
  const [currency, setCurrency] = useState<FinanceCurrency>("PKR")
  const [invoiceTarget, setInvoiceTarget] = useState<InvoiceDialogTarget | null>(null)
  const [recordKind, setRecordKind] = useState<RecordDialogKind | null>(null)
  const [recordInvoice, setRecordInvoice] = useState<CrmRecord | null>(null)
  const [bankEntryId, setBankEntryId] = useState<string | null>(null)
  const [editRecord, setEditRecord] = useState<CrmRecord | null>(null)
  const [editEntryId, setEditEntryId] = useState<string | null>(null)

  function changeTab(next: FinanceTab) {
    setTab(next)
    window.GROWIZ_FINANCE_TAB = next
  }

  const openNewInvoice = useCallback((clientId = "") => {
    setInvoiceTarget({ key: `new-${Date.now()}`, invoice: null, initialClientId: clientId })
  }, [])

  const openInvoice = useCallback((invoiceId: string) => {
    const invoice = model.invoices.find((record) => record.id === invoiceId)
    if (invoice) setInvoiceTarget({ key: invoice.id, invoice })
  }, [model.invoices])

  useEffect(() => {
    if (!requestedInvoiceId) return
    setTab("invoice")
    window.GROWIZ_FINANCE_TAB = "invoice"
    openInvoice(requestedInvoiceId)
    onRequestHandled?.()
  }, [requestedInvoiceId, openInvoice, onRequestHandled])

  const openRecord = useCallback((kind: RecordDialogKind, invoice: CrmRecord | null = null) => {
    setRecordInvoice(invoice)
    setRecordKind(kind)
  }, [])

  const exportAging = useCallback(() => {
    const open = model.invoices.filter((invoice) => model.invoiceDue(invoice) > 0 && !["Draft", "Void"].includes(model.invoiceState(invoice)))
    downloadCsv("growiz-invoice-aging.csv", ["Invoice", "Client", "Due date", "Currency", "Balance", "Days overdue", "Status"], open.map((invoice) => [
      invoiceNumber(invoice, model.invoices),
      model.clientName(invoice),
      dataOf(invoice).due,
      model.currencyForInvoice(invoice),
      model.invoiceDue(invoice),
      Math.max(0, -(dateGap(dataOf(invoice).due) || 0)),
      model.invoiceState(invoice),
    ]))
  }, [model])

  useEffect(() => {
    const previousNew = window.GROWIZ_FINANCE_NEW_INVOICE
    const previousOpen = window.GROWIZ_FINANCE_OPEN_INVOICE
    const previousAging = window.GROWIZ_FINANCE_EXPORT_AGING
    window.GROWIZ_FINANCE_NEW_INVOICE = openNewInvoice
    if (window.GROWIZ_FINANCE_PENDING_CLIENT !== undefined) {
      const clientId = window.GROWIZ_FINANCE_PENDING_CLIENT
      delete window.GROWIZ_FINANCE_PENDING_CLIENT
      openNewInvoice(clientId)
    }
    window.GROWIZ_FINANCE_OPEN_INVOICE = openInvoice
    window.GROWIZ_FINANCE_EXPORT_AGING = exportAging
    return () => {
      if (window.GROWIZ_FINANCE_NEW_INVOICE === openNewInvoice) window.GROWIZ_FINANCE_NEW_INVOICE = previousNew
      if (window.GROWIZ_FINANCE_OPEN_INVOICE === openInvoice) window.GROWIZ_FINANCE_OPEN_INVOICE = previousOpen
      if (window.GROWIZ_FINANCE_EXPORT_AGING === exportAging) window.GROWIZ_FINANCE_EXPORT_AGING = previousAging
    }
  }, [exportAging, openInvoice, openNewInvoice])

  async function savedInvoice() {
    await refreshCrm()
  }

  function duplicateInvoice(invoice: CrmRecord) {
    const clone = { ...invoice.data, number: "", status: "Draft", billFrom: undefined, remittance: undefined, timeline: [], paymentReports: [] }
    setInvoiceTarget({ key: `copy-${Date.now()}`, invoice: null, initialClientId: invoice.client || "", initialData: clone, initialName: `${invoice.name} · copy` })
  }

  return <div className="finance-page">
    <PageHeader eyebrow="GROWIZ MEDIA / FINANCE" title="Finance" description="Invoices, collections, operating costs, and business cash flow." actions={<div className="finance-global-filters"><label>Period<select value={period} onChange={(event) => setPeriod(event.target.value as FinancePeriod)}><option value="month">This month</option><option value="quarter">This quarter</option><option value="year">This year</option><option value="all">All time</option></select></label><label>Summary currency<select value={currency} onChange={(event) => setCurrency(event.target.value as FinanceCurrency)}>{[...new Set([...financeCurrencies, ...model.invoices.map((invoice) => model.currencyForInvoice(invoice))])].map((code) => <option key={code} value={code}>{code}</option>)}</select></label></div>} />
    <div className="finance-tabs" role="tablist" aria-label="Finance sections" onKeyDown={(event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
      event.preventDefault()
      const currentIndex = tabs.findIndex(([key]) => key === tab)
      const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length
      changeTab(tabs[nextIndex][0])
      requestAnimationFrame(() => document.getElementById(`finance-tab-${tabs[nextIndex][0]}`)?.focus())
    }}>
      {tabs.map(([key, label]) => <button key={key} type="button" role="tab" id={`finance-tab-${key}`} aria-controls="finance-content" aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} onClick={() => changeTab(key)}>{label}</button>)}
    </div>
    <section id="finance-content" className="finance-tab-panel" role="tabpanel" aria-labelledby={`finance-tab-${tab}`}>
      <Suspense fallback={<GrowizLoading layout={tab === "finance-overview" ? "cards" : "rows"} />}>
      {!finance && ["finance-overview", "bank", "reports"].includes(tab) ? (financeError ? <div role="alert" className="inline-error">{financeError instanceof Error ? financeError.message : "Bank activity could not be loaded."} <button type="button" className="button-secondary" onClick={() => void mutate()}>Retry</button></div> : <GrowizLoading layout={tab === "finance-overview" ? "cards" : "rows"} />) : tab === "finance-overview" ? <FinanceOverviewTab model={model} currency={currency} period={period} onOpenInvoice={(invoice) => openInvoice(invoice.id)} onTabChange={(next) => changeTab(next as FinanceTab)} onBankEntry={(id) => setBankEntryId(id || "")} /> : tab === "profile" ? (["owner", "admin"].includes(state.user.role) ? <BusinessProfileCard profile={state.businessProfile} /> : null) : <FinanceRecordTabs
        tab={tab}
        model={model}
        businessProfile={state.businessProfile}
        currency={currency}
        onOpenInvoice={(invoice) => openInvoice(invoice.id)}
        onNewInvoice={() => openNewInvoice()}
        onNewRecord={(kind) => kind === "bank" ? onCreate("bank") : openRecord(kind)}
        onEditBank={onEdit}
        onBankEntry={(id) => setBankEntryId(id || "")}
        onEditRecord={(record) => record.kind === "invoice" ? openInvoice(record.id) : setEditRecord(record)}
        onEditBankEntry={(id) => setEditEntryId(id)}
      />}
      </Suspense>
    </section>
    <Suspense fallback={<div className="growiz-dialog-loading"><GrowizLoading kind="dialog" /></div>}>
    {invoiceTarget ? <FinanceInvoiceDialog
      key={invoiceTarget.key}
      state={state}
      invoice={invoiceTarget.invoice}
      initialClientId={invoiceTarget.initialClientId}
      initialData={invoiceTarget.initialData}
      initialName={invoiceTarget.initialName}
      paid={invoiceTarget.invoice ? model.invoicePaid(invoiceTarget.invoice) : 0}
      balance={invoiceTarget.invoice ? model.invoiceDue(invoiceTarget.invoice) : 0}
      status={invoiceTarget.invoice ? model.invoiceState(invoiceTarget.invoice) : "Draft"}
      onClose={() => setInvoiceTarget(null)}
      onSaved={savedInvoice}
      onRecordPayment={(invoice) => { setInvoiceTarget(null); openRecord("payment", invoice) }}
      onDuplicate={duplicateInvoice}
    /> : null}
    {recordKind ? <FinanceRecordDialog state={state} kind={recordKind} initialInvoice={recordInvoice} onClose={() => { setRecordKind(null); setRecordInvoice(null); void mutate() }} /> : null}
    {editRecord && (editRecord.kind === "payment" || editRecord.kind === "expense") ? <FinanceRecordDialog key={editRecord.id} state={state} kind={editRecord.kind} record={editRecord} onClose={() => { setEditRecord(null); void mutate() }} /> : null}
    {bankEntryId !== null ? <FinanceBankEntryDialog state={readyState} initialBankId={bankEntryId} onClose={() => setBankEntryId(null)} /> : null}
    {editEntryId !== null ? <FinanceBankEntryDialog key={editEntryId} state={readyState} entry={model.ledger.find((item) => item.id === editEntryId) || null} onClose={() => { setEditEntryId(null); void mutate() }} /> : null}
    </Suspense>
  </div>
}
