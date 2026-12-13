import test from 'node:test'
import assert from 'node:assert/strict'
import { database } from './database.mjs'
import { api } from './api.mjs'
import { normalizePhone, displayPhone, guessMapping, rowToLead, parseLeadDate, leadRange, parseSheetUrl } from './leads.mjs'

const SHEET_HEADERS = ['id', 'created_time', 'ad_id', 'ad_name', 'adset_name', 'campaign_name', 'form_name', 'is_organic', 'platform', 'what_is_your_budget?', 'full_name', 'phone_number', 'email', 'city']
const SHEET_ROWS = [
  ['l:1001', '2026-12-10T10:00:00+05:00', '991', 'Video A', 'Broad', 'Bahria Leads', 'Form 1', 'false', 'fb', '50 lakh', 'Ali Khan', 'p:+923001234567', 'ali@example.test', 'Lahore'],
  ['l:1002', '2026-12-11T12:30:00+05:00', '992', 'Static B', 'Broad', 'Bahria Leads', 'Form 1', 'false', 'ig', '1 crore', 'Sara Ahmed', '03211234567', '', 'Karachi'],
  ['l:1003', '2026-12-12T09:15:00+05:00', '992', 'Static B', 'Broad', 'Bahria Leads', 'Form 1', 'false', 'ig', '', 'Ali K', '0300-1234567', '', 'Lahore'],
]

function workspace() {
  const db = database(':memory:')
  let sheetRows = [SHEET_HEADERS, ...SHEET_ROWS]
  let calls = 0
  const env = {
    DB: db, OWNER_EMAIL: 'owner@example.test',
    sheetsFetch: async (path) => {
      calls++
      if (path.includes('?fields=')) return { properties: { title: 'Leads export' }, sheets: [{ properties: { title: 'Sheet1', sheetId: 0 } }] }
      return { values: sheetRows }
    },
  }
  const add = (email, role, client = '') => db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run(email, email.split('@')[0], role, client)
  add('owner@example.test', 'owner'); add('admin@example.test', 'admin'); add('client@example.test', 'client', 'client-a'); add('other@example.test', 'client', 'client-b')
  add('mark@example.test', 'marketer'); add('dana@example.test', 'designer'); add('maya@example.test', 'team')
  for (const id of ['client-a', 'client-b']) db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)').run(id, 'client', id, '', '', '{}')
  db.sql.prepare('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)').run('client-a', 'mark@example.test')
  db.sql.prepare('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)').run('client-a', 'dana@example.test')
  db.sql.prepare('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)').run('client-b', 'maya@example.test')
  async function call(email, body) {
    const headers = new Headers({ Origin: 'https://crm.example.test', 'oai-authenticated-user-email': email, 'oai-authenticated-user-id': email.split('@')[0] })
    const response = await api(new Request('https://crm.example.test/api', { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }), env)
    return { status: response.status, body: await response.json() }
  }
  return { db, env, call, setRows: (rows) => { sheetRows = rows }, calls: () => calls }
}

test('Pakistani phone numbers are normalised for WhatsApp', () => {
  assert.equal(normalizePhone('p:+923001234567'), '923001234567')
  assert.equal(normalizePhone('0300-1234567'), '923001234567')
  assert.equal(normalizePhone('3001234567'), '923001234567')
  assert.equal(normalizePhone('0092 300 1234567'), '923001234567')
  assert.equal(normalizePhone('abc'), '')
  assert.equal(displayPhone('923001234567'), '+92 300 1234567')
})

test('Meta sheet columns are matched automatically; extra columns become answers', () => {
  const mapping = guessMapping(SHEET_HEADERS)
  assert.equal(mapping.externalId, 0); assert.equal(mapping.leadDate, 1); assert.equal(mapping.ad, 3); assert.equal(mapping.adset, 4)
  assert.equal(mapping.campaign, 5); assert.equal(mapping.form, 6); assert.equal(mapping.name, 10); assert.equal(mapping.phone, 11); assert.equal(mapping.email, 12); assert.equal(mapping.city, 13)
  const lead = rowToLead(SHEET_ROWS[0], SHEET_HEADERS, mapping)
  assert.equal(lead.externalId, '1001'); assert.equal(lead.phone, '923001234567'); assert.equal(lead.campaign, 'Bahria Leads')
  assert.deepEqual(lead.answers, [{ q: 'what is your budget?', a: '50 lakh' }])
})

test('dates: ISO and day-first Pakistani formats; ranges and sheet links', () => {
  assert.equal(new Date(parseLeadDate('13/12/2026 14:05')).toISOString(), '2026-12-13T09:05:00.000Z')
  assert.equal(new Date(parseLeadDate('2026-12-10T10:00:00+05:00')).toISOString(), '2026-12-10T05:00:00.000Z')
  const range = leadRange({ preset: 'custom', since: '2026-12-01', until: '2026-12-01' })
  assert.equal(range.to - range.from, 86400000)
  assert.deepEqual(parseSheetUrl('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=42'), { spreadsheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789', gid: '42' })
})

test('only the owner and admins can connect a sheet; it syncs without duplicates', async () => {
  const w = workspace()
  const body = { action: 'leadSourceSave', client: 'client-a', url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit' }
  assert.equal((await w.call('client@example.test', body)).status, 403)
  assert.equal((await w.call('dana@example.test', body)).status, 403)
  assert.equal((await w.call('maya@example.test', body)).status, 403)
  assert.equal((await w.call('mark@example.test', body)).status, 403) // even the assigned marketer
  const saved = await w.call('admin@example.test', body)
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  assert.equal(saved.body.added, 3)
  // The admin saw column names only.
  assert.equal(JSON.stringify(saved.body).includes('Ali Khan'), false)
  // Syncing again adds nothing; a new row adds one lead.
  const sync = await w.call('owner@example.test', { action: 'leadSourceSync', client: 'client-a', id: saved.body.source.id })
  assert.equal(sync.body.added, 0)
  w.setRows([SHEET_HEADERS, ...SHEET_ROWS, ['l:1004', '2026-12-13T09:00:00+05:00', '991', 'Video A', 'Broad', 'Bahria Leads', 'Form 1', 'false', 'fb', '', 'Bilal', '03331234567', '', 'Multan']])
  const again = await w.call('owner@example.test', { action: 'leadSourceSync', client: 'client-a', id: saved.body.source.id })
  assert.equal(again.body.added, 1)
  const list = await w.call('client@example.test', { action: 'leadsList' })
  assert.equal(list.body.leads.length, 4)
  // Same phone within 30 days is flagged as a duplicate.
  const dup = list.body.leads.find((lead) => lead.name === 'Ali K')
  assert.ok(dup.duplicateOf)
})

test('leads are visible to their client only; everyone else gets counts and percentages', async () => {
  const w = workspace()
  await w.call('owner@example.test', { action: 'leadSourceSave', client: 'client-a', url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit' })
  for (const email of ['owner@example.test', 'admin@example.test', 'mark@example.test', 'dana@example.test', 'maya@example.test']) {
    const list = await w.call(email, { action: 'leadsList' })
    assert.equal(list.status, 403, email)
  }
  // The other client only sees their own (empty) pipeline.
  const other = await w.call('other@example.test', { action: 'leadsList' })
  assert.equal(other.status, 200)
  assert.equal(other.body.leads.length, 0)
  // Client works the pipeline.
  const client = await w.call('client@example.test', { action: 'leadsList' })
  const ali = client.body.leads.find((lead) => lead.name === 'Ali Khan')
  const sara = client.body.leads.find((lead) => lead.name === 'Sara Ahmed')
  let r = await w.call('client@example.test', { action: 'leadSave', id: ali.id, version: ali.version, lead: { stage: 'interested' }, note: 'Wants a 5 marla plot' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(r.body.lead.firstContactAt && r.body.lead.qualifiedAt)
  r = await w.call('client@example.test', { action: 'leadSave', id: ali.id, lead: { stage: 'won', dealValue: 2500000 } })
  assert.equal(r.body.lead.stage, 'won')
  assert.equal((await w.call('client@example.test', { action: 'leadSave', id: sara.id, lead: { stage: 'lost' } })).status, 400) // reason required
  await w.call('client@example.test', { action: 'leadSave', id: sara.id, lead: { stage: 'junk' } })

  const stats = await w.call('mark@example.test', { action: 'leadStats', client: 'client-a', preset: 'maximum' })
  assert.equal(stats.status, 200, JSON.stringify(stats.body))
  assert.deepEqual(stats.body.sources, []) // connection details are owner/admin only
  assert.equal(stats.body.totals.total, 3)
  assert.equal(stats.body.totals.won, 1)
  assert.equal(stats.body.totals.qualified, 1)
  assert.equal(stats.body.totals.junk, 1)
  assert.equal(stats.body.totals.duplicates, 1)
  assert.equal(stats.body.campaigns[0].name, 'Bahria Leads')
  const text = JSON.stringify(stats.body)
  for (const secret of ['Ali Khan', 'Sara', '923001234567', 'ali@example.test', '5 marla', 'Lahore', '50 lakh']) assert.equal(text.includes(secret), false, secret)
  const overview = await w.call('owner@example.test', { action: 'leadOverview', clients: ['client-a', 'client-b'], preset: 'maximum' })
  assert.equal(overview.body.clients.find((row) => row.client === 'client-a').total, 3)
  assert.equal(JSON.stringify(overview.body).includes('Ali'), false)
  // Designers and unassigned team members get nothing.
  assert.equal((await w.call('dana@example.test', { action: 'leadStats', client: 'client-a' })).status, 403)
  assert.equal((await w.call('maya@example.test', { action: 'leadStats', client: 'client-a' })).status, 404)
  // A marketer's overview only lists their own clients.
  const mark = await w.call('mark@example.test', { action: 'leadOverview', clients: ['client-a', 'client-b'] })
  assert.deepEqual(mark.body.clients.map((row) => row.client), ['client-a'])
  // Another client can't touch these leads by id.
  assert.equal((await w.call('other@example.test', { action: 'leadSave', id: ali.id, lead: { stage: 'new' } })).status, 404)
  assert.equal((await w.call('other@example.test', { action: 'leadDelete', id: ali.id })).status, 200)
  assert.equal((await w.call('client@example.test', { action: 'leadsList' })).body.leads.length, 3) // nothing deleted
  // The audit log never stores lead details.
  const audit = JSON.stringify(w.db.sql.prepare('SELECT * FROM audit_log').all())
  assert.equal(audit.includes('Ali'), false)
})

test('clients can add leads by hand and import a CSV', async () => {
  const w = workspace()
  const created = await w.call('client@example.test', { action: 'leadSave', lead: { name: 'Walk-in', phone: '0301 7654321', city: 'Lahore' } })
  assert.equal(created.status, 200)
  assert.equal(created.body.lead.phone, '923017654321')
  const imported = await w.call('client@example.test', { action: 'leadsImport', headers: ['Name', 'Mobile', 'Email'], rows: [['A', '03001111111', ''], ['B', '03002222222', 'b@x.test'], ['', '', '']] })
  assert.equal(imported.body.added, 2)
  const listed = (await w.call('client@example.test', { action: 'leadsList' })).body.leads
  assert.equal(listed.length, 3, JSON.stringify(listed.map((lead) => lead.name)))
  const bulk = await w.call('client@example.test', { action: 'leadsBulkStage', ids: (await w.call('client@example.test', { action: 'leadsList' })).body.leads.map((lead) => lead.id), stage: 'contacted' })
  assert.equal(bulk.body.updated, 3)
  const stats = await w.call('client@example.test', { action: 'leadStats', preset: 'maximum' })
  assert.equal(stats.body.totals.contacted, 3)
})

test('deleted leads stay deleted; very long sheets read their newest rows; fixing a name never duplicates', async () => {
  const w = workspace()
  const saved = await w.call('owner@example.test', { action: 'leadSourceSave', client: 'client-a', url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit' })
  const list = (await w.call('client@example.test', { action: 'leadsList' })).body.leads
  const ali = list.find((lead) => lead.name === 'Ali Khan')
  assert.equal((await w.call('client@example.test', { action: 'leadDelete', id: ali.id })).status, 200)
  await w.call('owner@example.test', { action: 'leadSourceSync', client: 'client-a', id: saved.body.source.id })
  assert.equal((await w.call('client@example.test', { action: 'leadsList' })).body.leads.some((lead) => lead.name === 'Ali Khan'), false)

  // 5,200 rows: the newest rows (at the bottom) are the ones imported.
  const many = Array.from({ length: 5200 }, (_, i) => [`l:${9000 + i}`, '2026-12-01T10:00:00+05:00', '', 'Ad', 'Set', 'Camp', 'Form', 'false', 'fb', '', `Lead ${i}`, `0300${String(1000000 + i)}`, '', 'Lahore'])
  w.setRows([SHEET_HEADERS, ...many])
  await w.call('owner@example.test', { action: 'leadSourceSync', client: 'client-a', id: saved.body.source.id })
  const names = new Set(w.db.sql.prepare("SELECT name FROM client_leads WHERE client='client-a'").all().map((row) => row.name))
  assert.equal(names.has('Lead 5199'), true)
  assert.equal(names.has('Lead 0'), false)
})

test('sheets without a Lead ID column: editing a name updates the same lead; US-locale dates read month-first', () => {
  const headers = ['Name', 'Phone', 'Date']
  const mapping = guessMapping(headers)
  const a = rowToLead(['Ali', '03001234567', '12/10/2026 10:00'], headers, mapping)
  const b = rowToLead(['Ali Khan', '03001234567', '12/10/2026 10:00'], headers, mapping)
  assert.equal(a.externalId, b.externalId)
  assert.equal(new Date(parseLeadDate('12/10/2026 10:00')).getUTCDate(), 12)
  assert.equal(new Date(parseLeadDate('12/10/2026 10:00', Date.now(), { monthFirst: true })).getUTCDate(), 10)
})

test('new leads: the client gets a bell count and an email (never lead details); opening Leads clears the count', async () => {
  const w = workspace()
  const sent = []
  w.env.RESEND_EMAIL_DOMAIN = 'growiz.example'; w.env.RESEND_API_KEY = 'test'
  w.env.sendEmail = async (message) => { sent.push(message); return { data: { id: 'email-1' }, error: null } }
  const saved = await w.call('owner@example.test', { action: 'leadSourceSave', client: 'client-a', url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit' })
  assert.equal(sent.length, 0) // first import is history, not news
  await w.call('client@example.test', { action: 'leadsSeen' })
  await new Promise((resolve) => setTimeout(resolve, 5))
  w.setRows([SHEET_HEADERS, ...SHEET_ROWS, ['l:2001', '2026-12-13T09:00:00+05:00', '', 'Video A', 'Broad', 'Bahria Leads', 'Form 1', 'false', 'fb', '', 'Bilal', '03331234567', '', 'Multan']])
  await w.call('owner@example.test', { action: 'leadSourceSync', client: 'client-a', id: saved.body.source.id })
  assert.equal(sent.length, 1)
  assert.match(sent[0].subject, /1 new lead/)
  assert.equal(JSON.stringify(sent[0]).includes('Bilal'), false)
  const state = (await w.call('client@example.test')).body
  assert.equal(state.leadInbox.unseen, 1)
  await w.call('client@example.test', { action: 'leadsSeen' })
  assert.equal((await w.call('client@example.test')).body.leadInbox.unseen, 0)
})
