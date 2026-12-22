import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { internalReport } from '../../public/document-pdf.mjs'
const { jsPDF } = createRequire(import.meta.url)('../../public/jspdf.js')
test('internal monthly draft is always exactly two pages, even with long content', () => {
  const long = Array.from({ length: 30 }, (_, i) => `Line ${i} with enough words to look like a real sentence in the monthly report`), report = (n) => ({ clientName: 'Voltrra', label: 'January 2027', status: 'Draft', kpis: { leads: 180, qualified: 40, won: 5, spend: 120000, cpl: 667, cpql: 3000, postsPublished: 25, tasksCompleted: 33 }, metrics: { prevLeads: { total: 150 }, prevSpend: { total: 100000 }, spend: { currency: 'PKR' }, campaigns: long.slice(0, n).map((name) => ({ name, impressions: 1000, clicks: 10, results: 2, spend: 500 })), posts: long.slice(0, n).map((name) => ({ platform: 'Instagram', name, date: '2027-01-05' })), tasksCompleted: [], creatives: [] }, sections: { summary: long.slice(0, 4).join('. '), explanation: long.slice(0, 6).join('\n'), insights: long[0], impact: long[1], nextPlan: ['', '', ''] } })
  const extra = { checked: { columns: ['Total', 'In the draft', 'In the CRM now', 'Difference'], rows: [['Leads', 180, 180, 0]] }, missing: long.slice(0, 3), deliverables: [{ label: 'Posts', done: 25, qty: 25 }], tests: ['Hook test'] }
  for (const n of [0, 3, 30]) { const doc = internalReport(jsPDF, null, report(n), extra); assert.equal(doc.getNumberOfPages(), 2, String(n)); if (process.env.PDF_OUT && n === 3) writeFileSync(process.env.PDF_OUT, Buffer.from(doc.output('arraybuffer'))) }
})
