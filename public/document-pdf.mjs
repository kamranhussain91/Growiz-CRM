// Growiz Media branded documents (agreements, proposals, monthly reports): same look as the invoice PDF.
// A4, logo + title header, brand purple accents, clean sections, page numbers, and a signature certificate for signed documents.

const C = {
  ink: '#1B1730', body: '#3A3550', muted: '#7A7490', line: '#E4E1EB', tint: '#F5F2FD',
  brand: '#6340D3', brandDark: '#4B2FA8', white: '#FFFFFF', panel: '#FAF9FD',
  ok: '#12805C', okBg: '#E6F6EF', warn: '#B25E09', warnBg: '#FFF4E0', bad: '#C42B3B', badBg: '#FDECEE', neutralBg: '#F1F0F5',
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function fmtDate(value) {
  if (typeof value === 'number') { const d = new Date(value); return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''))
  return m ? `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : (value ? String(value) : '-')
}
export function fmtDateTime(ms) {
  const d = new Date(ms)
  return `${fmtDate(ms)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} (${Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time'})`
}
const STATUS = {
  Draft: [C.muted, C.neutralBg], 'Awaiting signature': [C.warn, C.warnBg], 'Changes requested': [C.warn, C.warnBg], 'Awaiting countersignature': [C.brandDark, C.tint],
  Signed: [C.ok, C.okBg], Accepted: [C.ok, C.okBg], Void: [C.bad, C.badBg], Sent: [C.ok, C.okBg],
}

/** Renders a branded document. spec: { title, number, meta: [[label, value]], status, blocks: [...] }. */
export function brandedDocument(jsPDF, logo, spec) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const L = 18, R = 192, W = R - L, TOP = 36, BOTTOM = 278
  const font = (size, bold = false, color = C.body) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(color) }
  const wrap = (text, width) => doc.splitTextToSize(String(text ?? ''), width)
  let y = 0

  function header(first) {
    doc.setFillColor(C.brand); doc.rect(0, 0, 210, 2.5, 'F')
    if (first) {
      if (logo) doc.addImage(logo, 'PNG', L, 11, 46, 11.05)
      font(19, true, C.ink); doc.text(String(spec.title).toUpperCase(), R, 18, { align: 'right' })
      if (spec.number) { font(10, true, C.brand); doc.text(String(spec.number), R, 24.5, { align: 'right' }) }
    } else {
      if (logo) doc.addImage(logo, 'PNG', L, 8, 29, 6.97)
      font(8, true, C.muted); doc.text(`${String(spec.title).toUpperCase()}${spec.number ? ` · ${spec.number}` : ''}`, R, 13, { align: 'right' })
      doc.setDrawColor(C.line); doc.setLineWidth(0.2); doc.line(L, 19, R, 19)
    }
  }
  function newPage() { doc.addPage(); header(false); y = 27 }
  function ensure(height) { if (y + height > BOTTOM) newPage() }

  // ---------- first page ----------
  header(true)
  y = 31
  if (spec.meta?.length) {
    doc.setDrawColor(C.line); doc.setLineWidth(0.2); doc.line(L, y, R, y); doc.line(L, y + 15, R, y + 15)
    const pillSpace = spec.status ? 46 : 0
    const cw = (W - pillSpace) / spec.meta.length
    spec.meta.forEach(([label, value], i) => {
      const x = L + i * cw
      font(7.5, true, C.muted); doc.text(String(label).toUpperCase(), x, y + 5.5)
      font(10, true, C.ink); doc.text(wrap(value, cw - 3)[0] || '-', x, y + 11.5)
    })
    if (spec.status) {
      const [color, bg] = STATUS[spec.status] || [C.brandDark, C.tint]
      const label = String(spec.status).toUpperCase()
      font(7.5, true, color)
      const pillW = Math.max(26, doc.getTextWidth(label) + 8)
      doc.setFillColor(bg); doc.roundedRect(R - pillW, y + 4, pillW, 7, 3.5, 3.5, 'F')
      doc.text(label, R - pillW / 2, y + 8.7, { align: 'center' })
    }
    y += 24
  }

  // ---------- blocks ----------
  for (const block of spec.blocks || []) {
    if (block.type === 'pagebreak') { newPage(); continue }
    if (block.type === 'parties') {
      const half = (W - 12) / 2
      const party = (x, p) => {
        let yy = y
        font(7.5, true, C.brand); doc.text(p.label, x, yy); yy += 5.5
        font(11, true, C.ink); for (const line of wrap(p.name, half)) { doc.text(line, x, yy); yy += 5 }
        font(9, false, C.body); for (const row of (p.lines || []).filter(Boolean)) for (const line of wrap(row, half)) { doc.text(line, x, yy); yy += 4.4 }
        return yy
      }
      ensure(30)
      y = Math.max(party(L, block.left), party(L + half + 12, block.right)) + 6
    } else if (block.type === 'heading') {
      ensure(16)
      y += 2
      font(8, true, C.brand); doc.text(String(block.text).toUpperCase(), L, y)
      doc.setDrawColor(C.tint); doc.setLineWidth(0.6); doc.line(L, y + 2, L + 16, y + 2)
      y += 7.5
    } else if (block.type === 'section') {
      // Numbered agreement clause: heading + body, kept readable across pages.
      ensure(18)
      font(10.5, true, C.ink)
      const head = `${block.index ? `${block.index}. ` : ''}${block.heading}`
      for (const line of wrap(head, W)) { doc.text(line, L, y); y += 5.2 }
      y += 0.8
      font(9.5, false, C.body)
      for (const para of String(block.body || '').split('\n')) {
        const lines = para.trim() ? wrap(para, W - (para.startsWith('•') ? 4 : 0)) : ['']
        for (const line of lines) { ensure(5); doc.text(line, L + (para.startsWith('•') && line !== lines[0] ? 3.2 : 0), y); y += 4.7 }
      }
      y += 4
    } else if (block.type === 'paragraph') {
      font(block.size || 9.8, Boolean(block.bold), block.color || C.body)
      for (const para of String(block.text || '').split('\n')) {
        for (const line of para.trim() ? wrap(para, W) : ['']) { ensure(5.2); doc.text(line, L, y); y += (block.size || 9.8) * 0.5 }
      }
      y += 3
    } else if (block.type === 'kpis') {
      const items = block.items.filter(Boolean)
      const perRow = Math.min(4, items.length), gap = 4, w = (W - gap * (perRow - 1)) / perRow, h = 21
      for (let i = 0; i < items.length; i += perRow) {
        ensure(h + 4)
        items.slice(i, i + perRow).forEach(([label, value, sub], j) => {
          const x = L + j * (w + gap)
          doc.setFillColor(C.panel); doc.setDrawColor(C.line); doc.setLineWidth(0.2); doc.roundedRect(x, y, w, h, 2, 2, 'FD')
          font(7, true, C.muted); doc.text(String(label).toUpperCase(), x + 4, y + 6)
          font(13, true, C.ink); doc.text(String(value), x + 4, y + 13.2)
          if (sub) { font(7.5, false, sub.startsWith('+') ? C.ok : sub.startsWith('-') ? C.bad : C.muted); doc.text(wrap(sub, w - 8)[0], x + 4, y + 18) }
        })
        y += h + 4
      }
      y += 2
    } else if (block.type === 'table') {
      const cols = block.columns, widths = block.widths || cols.map(() => W / cols.length)
      const xs = widths.reduce((acc, width, i) => [...acc, (acc[i] ?? L) + width], [L]).slice(0, cols.length)
      const head = () => { doc.setFillColor(C.tint); doc.roundedRect(L, y, W, 7.5, 1.5, 1.5, 'F'); font(7, true, C.brandDark); cols.forEach((col, i) => doc.text(String(col).toUpperCase(), i === 0 ? xs[i] + 3 : xs[i] + widths[i] - 3, y + 5, { align: i === 0 ? 'left' : 'right' })); y += 9 }
      ensure(18); head()
      for (const row of block.rows) {
        font(8.8, false, C.ink)
        const first = wrap(row[0], widths[0] - 6)
        const h = Math.max(1, first.length) * 4.3 + 2.4
        if (y + h > BOTTOM) { newPage(); head() }
        first.forEach((line, k) => doc.text(line, xs[0] + 3, y + 3.6 + k * 4.3))
        font(8.8, false, C.body)
        row.slice(1).forEach((cell, i) => doc.text(String(cell ?? ''), xs[i + 1] + widths[i + 1] - 3, y + 3.6, { align: 'right' }))
        y += h; doc.setDrawColor(C.line); doc.setLineWidth(0.15); doc.line(L, y, R, y); y += 1.4
      }
      y += 4
    } else if (block.type === 'list') {
      font(9.5, false, C.body)
      for (const item of block.items) {
        const lines = wrap(item, W - 7)
        ensure(lines.length * 4.7 + 1)
        if (block.numbered) { font(9.5, true, C.brand); doc.text(`${block.items.indexOf(item) + 1}.`, L, y); font(9.5, false, C.body) }
        else { doc.setFillColor(C.brand); doc.circle(L + 1.2, y - 1.2, 0.8, 'F') }
        lines.forEach((line, k) => doc.text(line, L + 6, y + k * 4.7))
        y += lines.length * 4.7 + 1.6
      }
      y += 3
    } else if (block.type === 'signatures') {
      ensure(48)
      y += 2
      const half = (W - 12) / 2
      block.parties.forEach((party, i) => {
        const x = L + i * (half + 12)
        font(7.5, true, C.brand); doc.text(String(party.label).toUpperCase(), x, y)
        doc.setFillColor(party.signed ? C.panel : '#FFFFFF'); doc.setDrawColor(C.line); doc.setLineWidth(0.2); doc.roundedRect(x, y + 3, half, 22, 2, 2, 'FD')
        if (party.signed) {
          doc.setFont('times', 'italic'); doc.setFontSize(17); doc.setTextColor(C.brandDark); doc.text(wrap(party.name, half - 8)[0], x + 4, y + 15)
          font(7, true, C.ok); doc.text('ELECTRONICALLY SIGNED', x + 4, y + 21.5)
        } else { font(8.5, false, C.muted); doc.text('Awaiting signature', x + 4, y + 15) }
        font(9, true, C.ink); doc.text(wrap(party.name || '-', half)[0], x, y + 31)
        font(8, false, C.body); if (party.title) doc.text(wrap(party.title, half)[0], x, y + 35.5)
        font(8, false, C.muted); doc.text(party.signed ? `Signed ${fmtDate(party.at)}` : '', x, y + (party.title ? 40 : 35.5))
      })
      y += 46
    } else if (block.type === 'certificate') {
      newPage()
      font(14, true, C.ink); doc.text('Signature certificate', L, y + 2); y += 8
      font(9, false, C.body); for (const line of wrap(block.intro, W)) { doc.text(line, L, y); y += 4.6 }
      y += 4
      for (const group of block.groups) {
        ensure(10 + group.rows.length * 6)
        doc.setFillColor(C.panel); doc.setDrawColor(C.line); doc.setLineWidth(0.2); doc.roundedRect(L, y, W, group.rows.length * 6 + 11, 2, 2, 'FD')
        font(7.5, true, C.brand); doc.text(String(group.title).toUpperCase(), L + 5, y + 6.5)
        let yy = y + 12
        for (const [label, value] of group.rows) { font(8.3, false, C.muted); doc.text(label, L + 5, yy); font(8.3, true, C.ink); doc.text(wrap(value || '-', W - 55)[0], L + 50, yy); yy += 6 }
        y += group.rows.length * 6 + 15
      }
    } else if (block.type === 'note') {
      const lines = wrap(block.text, W - 10)
      ensure(lines.length * 4.4 + 8)
      doc.setFillColor(C.tint); doc.roundedRect(L, y, W, lines.length * 4.4 + 6, 2, 2, 'F')
      font(8.5, false, C.brandDark); lines.forEach((line, k) => doc.text(line, L + 5, y + 5 + k * 4.4))
      y += lines.length * 4.4 + 10
    }
  }

  // ---------- footer ----------
  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setDrawColor(C.line); doc.setLineWidth(0.2); doc.line(L, 284, R, 284)
    font(7.5, false, C.muted)
    doc.text(spec.footer || 'Growiz Media · growizmedia.com', L, 289.5)
    doc.text(`Page ${p} of ${pages}`, R, 289.5, { align: 'right' })
  }
  return doc
}

const money = (value, currency = 'PKR') => `${currency} ${Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 0 })}`

/** Agreement or proposal, with both signatures and a certificate page once signed. */
export function agreementSpec(document, agency) {
  const d = document
  const snap = d.clientSnapshot || {}
  const agreement = d.docType === 'agreement'
  const signed = Boolean(d.clientSignature)
  const blocks = [
    { type: 'parties', left: { label: 'AGENCY', name: agency.name || 'Growiz Media', lines: [agency.email, agency.phone, agency.address, agency.website] }, right: { label: 'CLIENT', name: snap.name || d.clientName, lines: [snap.contact ? `Attn: ${snap.contact}` : '', snap.email, snap.address] } },
    ...d.sections.map((section, index) => ({ type: 'section', index: index + 1, heading: section.heading, body: section.body })),
  ]
  if (d.fee) blocks.push({ type: 'note', text: `Fee: ${money(d.fee.amount, d.fee.currency)} ${String(d.fee.period || 'Monthly').toLowerCase()}${d.startDate ? ` · starting ${fmtDate(d.startDate)}` : ''}. Advertising spend is billed separately by the platforms.` })
  blocks.push({ type: 'signatures', parties: agreement ? [
    { label: 'For the client', signed, name: d.clientSignature?.name || snap.contact || snap.name || '', title: snap.name, at: d.clientSignature?.at },
    { label: 'For Growiz Media', signed: Boolean(d.agencySignature), name: d.agencySignature?.name || '', title: d.agencySignature?.title || 'Owner, Growiz Media', at: d.agencySignature?.at },
  ] : [{ label: 'Accepted by the client', signed, name: d.clientSignature?.name || snap.contact || '', title: snap.name, at: d.clientSignature?.at }] })
  if (signed) {
    const groups = [{ title: 'Document', rows: [['Title', d.name], ['Number', d.number], ['Sent for signature', d.sentAt ? fmtDateTime(d.sentAt) : '-'], ['Content fingerprint', `SHA-256 ${String(d.contentHash || '').slice(0, 32)}…`]] }]
    const sig = (title, s) => s && groups.push({ title, rows: [['Signed by', s.name], ...(s.title ? [['Role', s.title]] : []), ...(s.email ? [['Email', s.email]] : []), ['Signed at', fmtDateTime(s.at)], ...(s.ip ? [['IP address', s.ip]] : []), ['Method', 'Typed name and "I agree" confirmation in the Growiz client portal']] })
    sig(agreement ? 'Client signature' : 'Client acceptance', d.clientSignature)
    sig('Agency countersignature', d.agencySignature)
    blocks.push({ type: 'certificate', intro: `This page records how ${d.number} was signed electronically in the Growiz Media client portal. The content fingerprint identifies the exact wording that was signed; the signed copy is stored in the CRM and cannot be edited.`, groups })
  }
  return { title: agreement ? 'Service agreement' : 'Proposal', number: d.number, status: d.status, meta: [['Client', snap.name || d.clientName], ['Date', fmtDate(d.sentAt || d.createdAt || Date.now())], ['Start date', fmtDate(d.startDate)]], blocks }
}

/** Monthly performance report in the agency's Part 5 structure. */
export function reportSpec(report) {
  const k = report.kpis, m = report.metrics, cur = m.spend?.currency || 'PKR'
  const change = (now, before) => before ? `${now >= before ? '+' : '-'}${Math.abs(Math.round((now - before) / before * 100))}% vs last month` : ''
  const kpis = [
    ['Leads', Number(k.leads || 0).toLocaleString('en'), change(k.leads, m.prevLeads?.total)],
    ['Qualified', `${Number(k.qualified || 0).toLocaleString('en')} (${k.leads ? Math.round(k.qualified / k.leads * 100) : 0}%)`, ''],
    ['Deals won', Number(k.won || 0).toLocaleString('en'), ''],
    k.spend !== null && k.spend !== undefined ? ['Ad spend', money(k.spend, cur), m.prevSpend ? change(k.spend, m.prevSpend.total) : ''] : null,
    k.cpl ? ['Cost per lead', money(k.cpl, cur), ''] : null,
    k.cpql ? ['Cost per qualified lead', money(k.cpql, cur), ''] : null,
    ['Posts published', String(k.postsPublished || 0), ''],
    ['Tasks completed', String(k.tasksCompleted || 0), ''],
  ]
  const s = report.sections || {}
  const blocks = [
    { type: 'heading', text: 'Executive summary' }, { type: 'paragraph', text: s.summary, size: 11, color: C.ink },
    { type: 'heading', text: 'Key results' }, { type: 'kpis', items: kpis },
  ]
  if (s.explanation) blocks.push({ type: 'heading', text: 'What these numbers mean' }, { type: 'list', items: String(s.explanation).split('\n').filter((line) => line.trim()) })
  if (m.campaigns?.length) blocks.push({ type: 'heading', text: 'Campaigns' }, { type: 'table', columns: ['Campaign', 'Impressions', 'Clicks', 'Results', ...(k.spend !== null && k.spend !== undefined ? ['Spend'] : [])], widths: k.spend !== null && k.spend !== undefined ? [74, 26, 22, 22, 30] : [90, 30, 26, 28], rows: m.campaigns.map((row) => [row.name, Number(row.impressions || 0).toLocaleString('en'), Number(row.clicks || 0).toLocaleString('en'), Number(row.results || 0).toLocaleString('en'), ...(k.spend !== null && k.spend !== undefined && row.spend !== undefined ? [money(row.spend, cur)] : [])]) })
  if (s.insights) blocks.push({ type: 'heading', text: 'Strategic insights' }, { type: 'paragraph', text: s.insights })
  if (s.impact) blocks.push({ type: 'heading', text: 'Business impact' }, { type: 'paragraph', text: s.impact })
  if (m.tasksCompleted?.length || m.posts?.length) blocks.push({ type: 'heading', text: 'Work delivered' }, { type: 'list', items: [...m.posts.map((post) => `${post.platform} post published: ${post.name} (${fmtDate(post.date)})`), ...m.tasksCompleted.map((task) => `${task.name} (${fmtDate(task.date)})`), ...m.creatives.map((item) => `Creative ${String(item.status).toLowerCase()}: ${item.name}`)].slice(0, 30) })
  const plan = (s.nextPlan || []).filter((line) => String(line || '').trim())
  if (plan.length) blocks.push({ type: 'heading', text: 'Next month plan' }, { type: 'list', numbered: true, items: plan })
  return { title: 'Monthly report', number: report.label, status: report.status === 'Draft' ? 'Draft' : null, meta: [['Client', report.clientName], ['Period', report.label], ['Prepared by', 'Growiz Media'], ['Date', fmtDate(report.sentAt || Date.now())]], blocks }
}

let loadingPdfTools
async function pdfTools() {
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
  return { jsPDF: window.jspdf.jsPDF, logo: new Uint8Array(await response.arrayBuffer()) }
}
const safeName = (value) => String(value || 'Growiz-document').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-')

export async function downloadAgreement(document, agency) {
  const { jsPDF, logo } = await pdfTools()
  brandedDocument(jsPDF, logo, agreementSpec(document, agency)).save(`${safeName(`${document.number} ${document.clientName}`)}${document.status === 'Signed' || document.status === 'Accepted' ? '-signed' : ''}.pdf`)
}
/** Two-page internal report: page 1 results, page 2 source checks, gaps, delivery and next tests. */
export function internalReportSpec(report, extra, cap = 6) {
  const full = reportSpec(report), end = full.blocks.findIndex((block) => block.text === 'Work delivered'), clip = (value, max) => String(value || '').length > max ? `${String(value).slice(0, max).replace(/\s+\S*$/, '')}…` : value
  const results = (end < 0 ? full.blocks : full.blocks.slice(0, end)).map((block) => block.type === 'table' ? { ...block, rows: block.rows.slice(0, cap).map((row) => [clip(row[0], 60), ...row.slice(1)]) } : block.type === 'list' ? { ...block, items: block.items.slice(0, cap).map((item) => clip(item, 160)) } : block.type === 'paragraph' ? { ...block, text: clip(block.text, cap * 110) } : block)
  const list = (items, empty) => ({ type: 'list', items: items.length ? items.slice(0, cap + 2).map((item) => clip(item, 160)) : [empty] })
  const blocks = [...results, ...(cap < 6 ? [{ type: 'note', text: 'Shortened to fit two pages. Full details are in Reports.' }] : []), { type: 'pagebreak' }, { type: 'heading', text: 'Totals checked against the CRM' }, { type: 'table', columns: extra.checked.columns, widths: [66, 36, 40, 32], rows: extra.checked.rows.map((row) => row.map(String)) }, { type: 'heading', text: 'Source gaps' }, list(extra.missing, 'No gaps found.'), { type: 'heading', text: 'Delivery' }, list(extra.deliverables.map((item) => `${item.label}: ${item.done} of ${item.qty}`), 'No monthly package is set.'), { type: 'heading', text: 'Proposed tests' }, list(extra.tests, 'No approved test yet.')]
  return { ...full, title: 'Report draft', status: 'Draft', blocks }
}
/** Tries the full detail first and shortens step by step until it fits on two pages. */
export function internalReport(jsPDF, logo, report, extra) {
  let doc
  for (const cap of [6, 5, 4, 3, 2]) { doc = brandedDocument(jsPDF, logo, internalReportSpec(report, extra, cap)); if (doc.getNumberOfPages() <= 2) break }
  return doc
}
export async function downloadInternalReport(report, extra) {
  const { jsPDF, logo } = await pdfTools()
  internalReport(jsPDF, logo, report, extra).save(`${safeName(`${report.clientName} ${report.label} internal draft`)}.pdf`)
}
export async function downloadReport(report) {
  const { jsPDF, logo } = await pdfTools()
  brandedDocument(jsPDF, logo, reportSpec(report)).save(`${safeName(`${report.clientName} ${report.label} report`)}.pdf`)
}
