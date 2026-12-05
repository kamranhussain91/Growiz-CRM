import test from 'node:test'
import assert from 'node:assert/strict'
import { database } from './database.mjs'
import { ensureInvoiceNumberIndex, invoiceNumberExpression } from './invoice-number.mjs'

test('invoice allocation is part of each insert and the unique index prevents duplicates', async t => {
  const db = database(':memory:')
  t.after(() => db.sql.close())
  assert.equal(await ensureInvoiceNumberIndex(db), true)
  const insert = db.sql.prepare(`INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'invoice','Invoice','','',json_set(?,'$.number',${invoiceNumberExpression}),1)`)
  insert.run('a', '{}')
  insert.run('b', '{}')
  assert.deepEqual(db.sql.prepare("SELECT json_extract(data,'$.number') AS n FROM records ORDER BY id").all().map(row => row.n), ['INV-0001','INV-0002'])
  assert.throws(() => db.sql.prepare("INSERT INTO records VALUES('c','invoice','Invoice','','',?,1)").run('{"number":"INV-0001"}'), /UNIQUE/)
})

test('duplicate legacy invoice numbers are preserved and the index is skipped', async t => {
  const db = database(':memory:')
  t.after(() => db.sql.close())
  t.mock.method(console, 'warn', () => {})
  const insert = db.sql.prepare("INSERT INTO records VALUES(?,'invoice','Invoice','','',?,1)")
  insert.run('a', '{"number":"INV-0001"}')
  insert.run('b', '{"number":"INV-0001"}')
  assert.equal(await ensureInvoiceNumberIndex(db), false)
  assert.equal(db.sql.prepare("SELECT COUNT(*) AS n FROM records WHERE kind='invoice'").get().n, 2)
  assert.equal(db.sql.prepare("SELECT 1 FROM sqlite_master WHERE name='records_invoice_number_unique'").get(), undefined)
})
