import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { invoiceDocument, invoicePresentation } from '../../public/invoice-pdf.mjs';

const { jsPDF } = createRequire(import.meta.url)('../../public/jspdf.js');
const logo = readFileSync(new URL('../../public/growiz-logo-dark.png', import.meta.url));
const agency = { name: 'Growiz Media', address: 'Business Avenue, Lahore', email: 'billing@example.test', phone: '+92 300 555 0100', website: 'growiz.example.test', taxId: 'NTN-1234' };
const client = { name: 'Northstar Wellness', contact: 'Elena Rivera', email: 'elena@example.test', phone: '+1 415 555 0101', address: '12 Market Street, San Francisco' };
const remittance = { name: 'Sample bank', accountTitle: 'Growiz Media', accountNumber: '000123456789', iban: 'PK00TEST000123456789', swift: 'TSTBPK00', branch: 'Main branch' };

function example(count, currency, extras = {}) {
  return { name: 'Media services', data: { number: 'INV-0142', status: 'Pending', date: '2026-12-01', due: '2099-12-31', currency, items: Array.from({ length: count }, (_, index) => ({ description: `Service ${index + 1}`, qty: 1, rate: 1500 })), notes: 'Thank you for partnering with us.', remittance, ...extras } };
}

for (const [count, expected] of [[3, 1], [10, 1], [24, 2]]) test(`A4 invoice with ${count} services uses ${expected} page(s)`, () => {
  const extra = count === 10 ? { subtotal: 15000, discount: 150, taxRate: 10, taxAmount: 1485, amount: 16335 } : {};
  const doc = invoiceDocument(jsPDF, logo, example(count, 'PKR', extra), client, 200, agency);
  assert.equal(doc.getNumberOfPages(), expected);
  assert.ok(Math.abs(doc.internal.pageSize.getWidth() - 210) < 0.1);
  assert.ok(Math.abs(doc.internal.pageSize.getHeight() - 297) < 0.1);
  assert.ok(doc.output('arraybuffer').byteLength > 1000);
});

for (const currency of ['USD', 'GBP', 'AUD']) test(`${currency} PDF writes untruncated rates and amounts`, () => {
  const written = [];
  class RecordingPdf extends jsPDF {
    constructor(options) {
      super(options);
      const text = this.text;
      this.text = (content, ...args) => { written.push(content); return text.call(this, content, ...args); };
    }
  }
  const invoice = example(3, currency, { billFrom: agency, billTo: client });
  invoiceDocument(RecordingPdf, logo, invoice, { name: 'Changed client' }, 0, { ...agency, name: 'Changed agency' });
  assert.equal(written.filter(text => text === '1,500.00').length, 6);
  assert.equal(written.filter(text => text === `${currency} 4,500.00`).length, 4);
  assert.ok(written.includes('Attn: Elena Rivera'));
  assert.ok(!written.includes('Changed client') && !written.includes('Changed agency'));
});

test('invoice paper status is computed, never the raw internal state', () => {
  const status = (data, paid = 0) => invoicePresentation(example(1, 'USD', data), undefined, paid).statusText;
  assert.equal(status({}), 'DUE');
  assert.equal(status({ due: '2000-01-01' }), 'OVERDUE');
  assert.equal(status({}, 500), 'PARTIALLY PAID');
  assert.equal(status({ paymentReports: [{ status: 'pending' }] }), 'PAYMENT REPORTED');
  assert.equal(status({}, 1500), 'PAID');
  assert.equal(status({ status: 'Draft' }), 'DRAFT');
  assert.equal(status({ status: 'Void' }), 'VOID');
});
