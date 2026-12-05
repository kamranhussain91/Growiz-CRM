import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { database } from './database.mjs';
import { api } from './api.mjs';

test('legacy backfill preserves saved snapshots and numbers, excludes private bank data, and skips draft parties', () => {
  const db = database(':memory:');
  try {
    const add = (id, kind, name, client, data) => db.sql.prepare("INSERT INTO records VALUES(?,?,?,?,'',?,1)").run(id, kind, name, client, JSON.stringify(data));
    add('client', 'client', 'Legacy client', '', { contact: 'Alex' });
    add('bank', 'bank', 'Legacy bank', '', { accountNumber: '0012', notes: 'private', amount: 2000 });
    add('issued', 'invoice', 'Already issued', 'client', { status: 'Pending', bank: 'bank', number: 'INV-0007', billTo: { name: 'Already snapshotted' } });
    add('unnumbered', 'invoice', 'Unnumbered', 'client', { status: 'Pending', bank: 'bank' });
    add('draft', 'invoice', 'Saved draft', 'client', { status: 'Draft', bank: 'bank' });
    const migration = readFileSync(new URL('./drizzle/0009_invoice_business_profile.sql', import.meta.url), 'utf8');
    db.sql.exec(migration);
    db.sql.exec(migration);
    const data = id => JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get(id).data);
    assert.equal(data('issued').number, 'INV-0007');
    assert.equal(data('issued').billTo.name, 'Already snapshotted');
    assert.equal(data('unnumbered').number, 'INV-0008');
    assert.equal(data('unnumbered').billTo.contact, 'Alex');
    assert.equal(data('unnumbered').billFrom.name, 'Growiz Media');
    assert.equal(data('unnumbered').remittance.accountNumber, '0012');
    assert.equal(data('unnumbered').remittance.notes, undefined);
    assert.equal(data('unnumbered').remittance.amount, undefined);
    assert.equal(data('draft').billFrom, undefined);
    assert.equal(data('draft').billTo, undefined);
  } finally {
    db.sql.close();
  }
});

test('reading a legacy issued invoice persists its original fallback profile once', async () => {
 const db=database(':memory:');
 try {
  db.sql.prepare("INSERT INTO members(email,uid,role) VALUES('owner@sample.test','owner','owner')").run();
  db.sql.prepare("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES('legacy','invoice','Legacy','','',?,1)").run(JSON.stringify({status:'Pending'}));
  const request=()=>new Request('https://sample.test/api',{headers:{'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@sample.test'}});
  const first=await api(request(),{DB:db});
  assert.equal(first.status,200);
  const stored=()=>db.sql.prepare("SELECT data,version FROM records WHERE id='legacy'").get();
  const frozen=JSON.parse(stored().data).billFrom;
  assert.equal(frozen.name,'Growiz Media');
  assert.equal(stored().version,2);
  await api(request(),{DB:db});
  assert.deepEqual(JSON.parse(stored().data).billFrom,frozen);
  assert.equal(stored().version,2);
 } finally { db.sql.close() }
});

test('issuing freezes billing and remittance snapshots while profile updates remain private', async () => {
  const db = database(':memory:');
  try {
    const origin = 'https://sample.test';
    const env = { DB: db, OWNER_EMAIL: 'owner@sample.test' };
    const call = async (body, user = 'owner') => {
      const response = await api(new Request(`${origin}/api`, { method: body ? 'POST' : 'GET', headers: { Origin: origin, 'oai-authenticated-user-id': user, 'oai-authenticated-user-email': `${user}@sample.test` }, body: body && JSON.stringify(body) }), env);
      return { status: response.status, result: await response.json() };
    };
    const save = async (body) => {
      const { status, result } = await call(body);
      assert.equal(status, 200, JSON.stringify(result));
      return result;
    };
    const invoiceData = id => JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get(id).data);
    const profile = { name: 'Growiz Billing', address: 'Lahore', email: 'billing@sample.test', phone: '+92 300 555 0100', website: 'growiz.sample.test', taxId: 'NTN-1234' };
    const { id: client } = await save({ kind: 'client', name: 'Client business', data: { status: 'Active', contact: 'Original Contact', email: 'client@sample.test', phone: '555-0101', address: 'Old studio' } });
    await save({ action: 'member', email: 'client@sample.test', role: 'client', client });
    await save({ action: 'businessProfile', data: { ...profile, name: 'Before issue' } });
    assert.equal((await call({ action: 'businessProfile', data: profile }, 'client')).status, 403);
    assert.equal((await call({}, 'owner')).status, 400);
    const { id: bank } = await save({ kind: 'bank', name: 'Receiving bank', data: { status: 'Active', amount: 100000, iban: 'QA-001', notes: 'Internal bank notes' } });
    const draft = { kind: 'invoice', name: 'Monthly services', client, data: { date: '2026-12-01', due: '2026-12-15', items: [{ description: 'Campaign strategy', qty: 1, rate: 1500 }], status: 'Draft' } };
    const { id } = await save(draft);
    assert.equal(invoiceData(id).billFrom, undefined);
    assert.equal(invoiceData(id).billTo.contact, 'Original Contact');
    const issuing = { ...draft, id, version: 1, data: { ...draft.data, status: 'Pending' } };
    assert.equal((await call(issuing)).status, 400);
    await save({ action: 'businessProfile', data: profile });
    await save({ ...issuing, data: { ...issuing.data, bank, billTo: { name: 'Invoice-specific client name', address: 'Invoice address' }, billFrom: { name: 'Cannot override profile' }, remittance: { name: 'Cannot override the bank' } } });
    const snapshot = invoiceData(id);
    assert.deepEqual(snapshot.billFrom, profile);
    assert.deepEqual(snapshot.billTo, { name: 'Invoice-specific client name', address: 'Invoice address', contact: 'Original Contact', email: 'client@sample.test', phone: '555-0101' });
    assert.equal(snapshot.remittance.iban, 'QA-001');
    assert.equal(snapshot.remittance.name, 'Receiving bank');

    await save({ action: 'businessProfile', data: { ...profile, name: 'New business profile' } });
    await save({ id: client, version: 1, name: 'New client name', data: { status: 'Active', contact: 'New contact', address: 'New studio' } });
    await save({ id: bank, version: 1, kind: 'bank', name: 'Renamed receiving bank', data: { status: 'Active', amount: 100000, iban: 'QA-002', notes: 'Still private' } });
    await save({ ...issuing, version: 2, data: { ...issuing.data, bank, notes: 'Saved again' } });
    const updated = invoiceData(id);
    for (const key of ['billFrom', 'billTo', 'remittance']) assert.deepEqual(updated[key], snapshot[key]);
    const { result: portal } = await call(undefined, 'client');
    assert.equal(portal.businessProfile, undefined);
    assert.deepEqual(portal.ledger, []);
    assert.ok(!portal.records.some(record => record.kind === 'bank'));
    const portalInvoice = portal.records.find(record => record.id === id);
    assert.equal(portalInvoice.data.bank, undefined);
    assert.equal(portalInvoice.data.remittance.notes, undefined);
    assert.equal(portalInvoice.data.remittance.amount, undefined);
    assert.deepEqual(portalInvoice.data.billFrom, profile);
    assert.equal((await call({ action: 'invoiceEvent', id, version: 3, event: 'sent' })).status, 200);
    db.sql.prepare("UPDATE records SET data=json_remove(data,'$.bank') WHERE id=?").run(id);
    assert.equal((await call({ action: 'invoiceEvent', id, version: 4, event: 'sent' })).status, 400);
  } finally {
    db.sql.close();
  }
});
