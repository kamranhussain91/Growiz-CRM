import { invoicePresentation } from "@/public/invoice-pdf.mjs"
import type { BillingParty, CrmRecord } from "./types"

function Party({ title, party }: { title: string; party: Partial<BillingParty> }) {
  const rows = [party.contact ? `Attn: ${party.contact}` : "", party.email, party.phone, party.address, party.website, party.taxId ? `Tax ID: ${party.taxId}` : ""].filter(Boolean)
  return <section className="invoice-party">
    <h3>{title}</h3>
    <strong>{party.name}</strong>
    {rows.map((row, index) => <p key={index}>{row}</p>)}
  </section>
}

export function InvoicePaper({ invoice, paid, agency, draft = false }: { invoice: CrmRecord; paid: number; agency?: BillingParty; draft?: boolean }) {
  const view = invoicePresentation(invoice, undefined, paid, agency)
  return <article className="invoice-paper" data-density={view.items.length >= 10 ? "compact" : "normal"} aria-label={`Invoice ${view.number}`}>
    <header className="invoice-paper-header">
      <img src="/growiz-logo-dark.png" alt="Growiz Media" width={160} height={39} />
      <div><h3>INVOICE</h3><strong>{view.number}</strong></div>
    </header>
    <div className="invoice-paper-meta">
      <dl>{view.meta.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <span className="invoice-paper-status" data-status={view.statusText}>{view.statusText}</span>
    </div>
    <div className="invoice-party-row"><Party title="Bill from" party={view.from} /><Party title="Bill to" party={view.bill} /></div>
    <table className="invoice-paper-table">
      <caption className="sr-only">Invoice services</caption>
      <thead><tr><th scope="col">Service</th><th scope="col">Qty</th><th scope="col">Rate ({view.currency})</th><th scope="col">Amount ({view.currency})</th></tr></thead>
      <tbody>{view.items.map((line, index) => <tr key={index}><td>{line.description || "Service"}</td><td>{line.qty}</td><td>{view.num(line.rate)}</td><td>{view.num(Math.round(line.rate * line.qty * 100) / 100)}</td></tr>)}</tbody>
    </table>
    <dl className="invoice-paper-totals">
      {view.totalsRows.map(([label, value]) => <div key={label} data-total={label === "Total"}><dt>{label}</dt><dd>{value}</dd></div>)}
      <div className="invoice-paper-balance"><dt>Balance due</dt><dd>{view.money(view.balance)}</dd></div>
    </dl>
    {(view.payRows.length > 0 || draft || invoice.data.notes) ? <div className="invoice-paper-bottom" data-has-notes={Boolean(invoice.data.notes)}>
      {view.payRows.length || draft ? <section className="invoice-paper-payment"><h3>Payment details</h3>
        {view.payRows.length ? <>
          <dl>{view.payRows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}</dl>
          <p>Please use {view.number} as the payment reference.</p>
        </> : <p>Choose a receiving account to show payment details.</p>}
      </section> : null}
      {invoice.data.notes ? <section className="invoice-paper-notes"><h3>Notes</h3><p>{String(invoice.data.notes)}</p></section> : null}
    </div> : null}
    <footer className="invoice-paper-footer"><span>Thank you for your business.</span>{[view.from.email, view.from.website, view.from.phone].some(Boolean) ? <span>{[view.from.email, view.from.website, view.from.phone].filter(Boolean).join(" · ")}</span> : null}<span>{view.from.name}</span></footer>
  </article>
}
