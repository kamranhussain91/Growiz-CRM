// Growiz Media invoice PDF: one clean A4 page (continues to a second page only for very long service lists).
// Layout: logo + INVOICE header, meta row, Bill From | Bill To in one row, services, totals, payment details, notes.

// Edit these once (or load them from Settings in the app). Empty values are simply not printed.
export const AGENCY_PROFILE = {
  name: 'Growiz Media',
  address: '',
  email: 'growizmedia@gmail.com',
  phone: '',
  website: '',
  taxId: '',
}

const C = {
  ink: '#1B1730', body: '#3A3550', muted: '#7A7490', line: '#E4E1EB', tint: '#F5F2FD',
  brand: '#6340D3', brandDark: '#4B2FA8', white: '#FFFFFF',
  ok: '#12805C', okBg: '#E6F6EF', warn: '#B25E09', warnBg: '#FFF4E0', bad: '#C42B3B', badBg: '#FDECEE', neutralBg: '#F1F0F5',
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function fmtDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''))
  return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : (value ? String(value) : '-')
}
function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function statusOf(invoice, balance, paid, total) {
  const d = invoice.data || {}
  const raw = invoice.billingStatus || d.status
  if (raw === 'Void') return ['VOID', C.muted, C.neutralBg]
  if (raw === 'Draft') return ['DRAFT', C.muted, C.neutralBg]
  if (total > 0 && balance <= 0) return ['PAID', C.ok, C.okBg]
  if (d.due && String(d.due) < todayIso()) return ['OVERDUE', C.bad, C.badBg]
  if (raw === 'Payment reported' || d.paymentReports?.some?.((report) => report?.status === 'pending')) return ['PAYMENT REPORTED', C.warn, C.warnBg]
  if (paid > 0) return ['PARTIALLY PAID', C.warn, C.warnBg]
  return ['DUE', C.brandDark, C.tint]
}

const amountFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const num = (n) => amountFormat.format(Number(n || 0))

export function paymentDetails(rem = {}) {
  const wallet = ['Payoneer', 'Wise'].includes(rem.accountType)
  return [[wallet ? rem.accountType : 'Bank', rem.name || rem.bank], ['Account title', rem.accountTitle], ['Account number', rem.accountNumber], ['IBAN', rem.iban], ['SWIFT / BIC', rem.swift], ['Routing / sort code', rem.routingNumber], ['Branch', rem.branch], ['Branch code', rem.branchCode], ['Bank address', rem.bankAddress], ['Account holder address', rem.holderAddress], ['Payment email', rem.paymentEmail]].filter(([, value]) => value)
}

export function invoicePresentation(invoice, client = {}, paid = 0, agency = AGENCY_PROFILE) {
  const d = invoice.data || {}
  const currency = d.currency || 'PKR'
  const money = (n) => `${currency} ${num(n)}`
  const items = (d.items?.length ? d.items : [{ description: invoice.name, qty: 1, rate: d.amount }])
    .map((it) => ({ description: String(it.description || ''), qty: Number(it.qty ?? 1), rate: Number(it.rate || 0) }))
  const total = Number(d.amount ?? items.reduce((s, it) => s + it.qty * it.rate, 0))
  const subtotal = Number(d.subtotal ?? total)
  const discount = Number(d.discount || 0)
  const taxAmount = Number(d.taxAmount || 0)
  const voided = (invoice.billingStatus || d.status) === 'Void'
  const balance = voided ? 0 : Math.max(0, Math.round((total - Number(paid || 0)) * 100) / 100)
  const [statusText, statusColor, statusBg] = statusOf(invoice, balance, Number(paid || 0), total)
  const number = d.number || invoice.name || 'Invoice'
  const from = d.billFrom || agency || AGENCY_PROFILE
  const to = d.billTo || client
  const bill = { name: to.name || invoice.clientName || 'Client', contact: to.contact, email: to.email, phone: to.phone, address: to.address }
  const payRows = paymentDetails(d.remittance)
  const totalsRows = [['Subtotal', money(subtotal)], ...(discount > 0 ? [['Discount', '- ' + money(discount)]] : []), ...(taxAmount > 0 ? [[`Tax${d.taxRate ? ` (${d.taxRate}%)` : ''}`, money(taxAmount)]] : []), ['Total', money(total)], ...(Number(paid) > 0 ? [['Payments received', '- ' + money(paid)]] : [])]
  const meta = [['Issue date', fmtDate(d.date)], ['Due date', fmtDate(d.due)], ['Amount due', money(balance)]]
  return { currency, money, num, items, balance, statusText, statusColor, statusBg, number, from, bill, payRows, totalsRows, meta }
}

export function invoiceDocument(jsPDF, logo, invoice, client = {}, paid = 0, agency = AGENCY_PROFILE) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const d = invoice.data || {}
  const { currency, money, items, balance, statusText, statusColor, statusBg, number, from, bill, payRows, totalsRows, meta } = invoicePresentation(invoice, client, paid, agency)
  const L = 16, R = 194, W = R - L
  const font = (size, bold = false, color = C.body) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(color) }
  const wrap = (text, width) => doc.splitTextToSize(String(text ?? ''), width)

  // ---------- header ----------
  function header() {
    doc.setFillColor(C.brand); doc.rect(0, 0, 210, 2.5, 'F')
    if (logo) doc.addImage(logo, 'PNG', L, 11, 46, 11.05)
    font(24, true, C.ink); doc.text('INVOICE', R, 19, { align: 'right' })
    font(10, true, C.brand); doc.text(String(number), R, 25, { align: 'right' })
  }
  function metaRow(y) {
    doc.setDrawColor(C.line); doc.setLineWidth(0.2); doc.line(L, y, R, y); doc.line(L, y + 15, R, y + 15)
    const cw = (W - 44) / meta.length
    meta.forEach(([label, value], i) => {
      const x = L + i * cw
      font(7.5, true, C.muted); doc.text(label.toUpperCase(), x, y + 5.5)
      font(10.5, true, C.ink); doc.text(value, x, y + 11.5)
    })
    // status pill
    font(7.5, true, statusColor)
    const pillW = Math.max(26, doc.getTextWidth(statusText) + 8)
    doc.setFillColor(statusBg); doc.roundedRect(R - pillW, y + 4, pillW, 7, 3.5, 3.5, 'F')
    doc.text(statusText, R - pillW / 2, y + 8.7, { align: 'center' })
    return y + 15
  }
  function party(x, width, label, p, y, hideWebsite = false) {
    font(7.5, true, C.brand); doc.text(label, x, y)
    let yy = y + 5.5
    font(11.5, true, C.ink); for (const line of wrap(p.name, width)) { doc.text(line, x, yy); yy += 5.2 }
    font(9, false, C.body)
    const rows = [p.contact ? `Attn: ${p.contact}` : '', p.email, p.phone, p.address, hideWebsite ? '' : p.website, p.taxId ? `Tax ID: ${p.taxId}` : '']
    for (const r of rows) if (r) for (const line of wrap(r, width)) { doc.text(line, x, yy); yy += 4.4 }
    return yy
  }

  // ---------- layout ----------
  header()
  let y = metaRow(33)
  y += 9
  const half = (W - 12) / 2
  const yFrom = party(L, half, 'BILL FROM', from, y, true)
  const yTo = party(L + half + 12, half, 'BILL TO', bill, y)
  y = Math.max(yFrom, yTo) + 7

  // Reserve space for what sits below the services table, then decide density.
  const footerTop = 281
  const colDesc = L + 3, xQty = 128, xRate = 160, xAmt = R - 3
  const build = (size, pad) => items.map((it) => { font(size); const lines = wrap(it.description, xQty - colDesc - 16); return { it, lines, h: lines.length * (size * 0.44 + 0.6) + pad } })
  // Density levels: the layout shrinks step by step so a normal invoice stays on one page.
  const LEVELS = [
    { size: 9.5, pad: 5, gap: 6.2, tl: 6 }, { size: 8.5, pad: 3.6, gap: 5.6, tl: 5.4 },
    { size: 8, pad: 2.8, gap: 5, tl: 5 }, { size: 7.5, pad: 2.2, gap: 4.6, tl: 4.6 },
  ]
  const tableStart = y + 9
  let lv = LEVELS[0], rows = build(lv.size, lv.pad)
  const sizes = (l) => {
    const r = build(l.size, l.pad)
    const totals = totalsRows.length * l.tl + 17
    const bottom = Math.max(payRows.length ? payRows.length * l.gap + 17 : 0, d.notes ? 30 : 0)
    return { r, totals, bottom, all: r.reduce((s, x) => s + x.h, 0) + totals + bottom + 8 }
  }
  for (const l of LEVELS) { lv = l; if (tableStart + sizes(l).all <= footerTop) break }
  const sz = sizes(lv); rows = sz.r
  const size = lv.size, pad = lv.pad, totalsH = sz.totals, bottomH = sz.bottom

  function tableHead(yy) {
    doc.setFillColor(C.tint); doc.roundedRect(L, yy, W, 8, 1.5, 1.5, 'F')
    font(7.5, true, C.brandDark)
    doc.text('SERVICE', colDesc, yy + 5.3); doc.text('QTY', xQty, yy + 5.3, { align: 'right' })
    doc.text(`RATE (${currency})`, xRate, yy + 5.3, { align: 'right' }); doc.text(`AMOUNT (${currency})`, xAmt, yy + 5.3, { align: 'right' })
    return yy + 8
  }
  y = tableHead(y)
  y += 1
  for (const r of rows) {
    if (y + r.h > footerTop - totalsH - bottomH - 4 && lv === LEVELS[LEVELS.length - 1]) { // very long list: continue on a new page
      doc.addPage(); header(); y = tableHead(34) + 1
    }
    font(size, false, C.ink)
    const base = y + size * 0.44 + pad / 2 + 0.6
    r.lines.forEach((line, i) => doc.text(line, colDesc, base + i * (size * 0.44 + 0.6)))
    font(size, false, C.body)
    doc.text(String(r.it.qty), xQty, base, { align: 'right' }); doc.text(num(r.it.rate), xRate, base, { align: 'right' })
    font(size, true, C.ink); doc.text(num(Math.round(r.it.qty * r.it.rate * 100) / 100), xAmt, base, { align: 'right' })
    y += r.h; doc.setDrawColor(C.line); doc.setLineWidth(0.15); doc.line(L, y, R, y)
  }

  // ---------- totals ----------
  y += 6
  if (y + totalsH + bottomH > footerTop) { doc.addPage(); header(); y = 36 }
  const tx = 118
  for (const [label, value] of totalsRows) {
    const strong = label === 'Total'
    font(9.5, strong, strong ? C.ink : C.body); doc.text(label, tx, y); doc.text(value, R, y, { align: 'right' }); y += lv.tl
  }
  y += 1
  doc.setFillColor(C.brand); doc.roundedRect(tx - 4, y - 4.5, R - tx + 4, 10, 2, 2, 'F')
  font(9.5, true, C.white); doc.text('Balance due', tx, y + 1.8); font(11.5, true, C.white); doc.text(money(balance), R - 3, y + 2, { align: 'right' })
  y += 15

  // ---------- payment details | notes ----------
  if (y + bottomH > footerTop) { doc.addPage(); header(); y = 36 }
  const leftW = d.notes ? 100 : W
  if (payRows.length) {
    const h = payRows.length * lv.gap + 15
    doc.setFillColor('#FAF9FD'); doc.setDrawColor(C.line); doc.setLineWidth(0.2); doc.roundedRect(L, y, leftW, h, 2, 2, 'FD')
    font(7.5, true, C.brand); doc.text('PAYMENT DETAILS', L + 5, y + 6.5)
    let yy = y + 12.5
    for (const [label, value] of payRows) {
      font(8.5, false, C.muted); doc.text(label, L + 5, yy)
      font(9, true, C.ink); doc.text(wrap(value, leftW - 46)[0], L + 38, yy); yy += lv.gap
    }
    font(8, false, C.muted); doc.text(`Please use ${number} as the payment reference.`, L + 5, yy + 0.8)
  }
  if (d.notes) {
    const nx = payRows.length ? L + leftW + 10 : L, nw = R - nx
    font(7.5, true, C.brand); doc.text('NOTES', nx, y + 6.5)
    font(8.5, false, C.body); let yy = y + 12.5
    for (const line of wrap(d.notes, nw).slice(0, 8)) { doc.text(line, nx, yy); yy += 4.3 }
  }

  // ---------- footer ----------
  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setDrawColor(C.line); doc.setLineWidth(0.2); doc.line(L, 284, R, 284)
    font(8, false, C.muted)
    doc.text('growizmedia.com', 105, 289.5, { align: 'center' })
  }
  return doc
}

let loadingPdfTools

export async function downloadInvoice(invoice, client, paid, agency = AGENCY_PROFILE) {
  if (!window.jspdf) {
    loadingPdfTools ??= new Promise((ok, no) => {
      const script = document.createElement('script'); script.src = '/jspdf.js'
      script.onload = ok
      script.onerror = () => { loadingPdfTools = undefined; script.remove(); no(Error('Could not load PDF tools.')) }
      document.head.append(script)
    })
    await loadingPdfTools
  }
  const response = await fetch('/growiz-logo-dark.png')
  if (!response.ok) throw Error('Could not load the agency logo.')
  const doc = invoiceDocument(window.jspdf.jsPDF, new Uint8Array(await response.arrayBuffer()), invoice, client, paid, agency)
  const base = (invoice.data?.number || invoice.name || 'Growiz-invoice').replace(/[^\w.-]+/g, '-')
  doc.save(`${base}.pdf`)
}
