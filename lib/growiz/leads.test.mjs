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

test('Meta lead forms: owner connects a Page form; leads import once even if the same lead is also in a sheet', async () => {
  const w = workspace()
  let formLeads = [{ id: '1001', created_time: '2026-12-12T10:00:00+0000', ad_name: 'Video A', adset_name: 'Broad', campaign_name: 'Bahria Leads', platform: 'fb', field_data: [{ name: 'full_name', values: ['Meta Ali'] }, { name: 'phone_number', values: ['+923001112233'] }, { name: 'plot_size', values: ['10 marla'] }] }]
  w.env.META_ACCESS_TOKEN = 'test-token'
  w.env.metaFetch = async (url) => {
    const path = new URL(url).pathname
    const body = path.endsWith('/me/accounts') ? { data: [{ id: '555', name: 'Client Page', access_token: 'page-token', tasks: ['ADVERTISE'] }] }
      : path.endsWith('/555/leadgen_forms') ? { data: [{ id: '777', name: 'Plot form', status: 'ACTIVE', leads_count: 1 }] }
        : path.endsWith('/777/leads') ? { data: formLeads } : { data: [] }
    return new Response(JSON.stringify(body), { status: 200 })
  }
  assert.equal((await w.call('mark@example.test', { action: 'metaLeadPages', client: 'client-a' })).status, 403)
  const pages = await w.call('owner@example.test', { action: 'metaLeadPages', client: 'client-a' })
  assert.deepEqual(pages.body.pages.map((page) => page.id), ['555'])
  assert.equal(JSON.stringify(pages.body).includes('page-token'), false) // page tokens never leave the server
  const saved = await w.call('owner@example.test', { action: 'metaLeadSourceSave', client: 'client-a', pageId: '555', formIds: ['777'] })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  assert.equal(saved.body.added, 1)
  const lead = (await w.call('client@example.test', { action: 'leadsList' })).body.leads[0]
  assert.equal(lead.name, 'Meta Ali'); assert.equal(lead.phone, '923001112233'); assert.equal(lead.form, 'Plot form')
  assert.deepEqual(lead.answers, [{ q: 'plot size', a: '10 marla' }])
  // The same lead in a Meta-format sheet (id l:1001) is not imported a second time.
  w.setRows([SHEET_HEADERS, ['l:1001', '2026-12-12T15:00:00+05:00', '', 'Video A', 'Broad', 'Bahria Leads', 'Form 1', 'false', 'fb', '', 'Meta Ali', '03001112233', '', 'Lahore']])
  await w.call('owner@example.test', { action: 'leadSourceSave', client: 'client-a', url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit' })
  assert.equal((await w.call('client@example.test', { action: 'leadsList' })).body.leads.length, 1)
  // New Meta leads arrive on the next sync.
  formLeads = [...formLeads, { id: '1002', created_time: '2026-12-13T10:00:00+0000', field_data: [{ name: 'full_name', values: ['Second'] }, { name: 'phone_number', values: ['03004445566'] }] }]
  const synced = await w.call('owner@example.test', { action: 'leadSourceSync', client: 'client-a', id: saved.body.source.id })
  assert.equal(synced.body.added, 1)
})

test('client staff: the business owner adds sales staff and assigns leads; staff see only their leads and nothing else', async () => {
  const w = workspace()
  w.env.localPasswordWrites = async (q, email, password) => [q('INSERT OR REPLACE INTO workspace_passwords(email,salt,digest,iterations) VALUES(?,?,?,1)', email, 's', password)]
  await w.call('owner@example.test', { action: 'leadSourceSave', client: 'client-a', url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit' })
  const added = await w.call('client@example.test', { action: 'clientStaffSave', email: 'sales@example.test', name: 'Sales Rep', password: 'Sales2026pass' })
  assert.equal(added.status, 200, JSON.stringify(added.body))
  assert.equal(added.body.staff[0].email, 'sales@example.test')
  w.db.sql.prepare('UPDATE members SET uid=? WHERE email=?').run('sales', 'sales@example.test')
  const leads = (await w.call('client@example.test', { action: 'leadsList' })).body
  assert.ok(leads.people.some((person) => person.email === 'sales@example.test'))
  const ali = leads.leads.find((lead) => lead.name === 'Ali Khan')
  assert.equal((await w.call('client@example.test', { action: 'leadsBulkAssign', ids: [ali.id], assignee: 'sales@example.test' })).status, 200)
  const mine = (await w.call('sales@example.test', { action: 'leadsList' })).body
  assert.deepEqual(mine.leads.map((lead) => lead.name), ['Ali Khan'])
  assert.equal(mine.isStaff, true)
  const other = leads.leads.find((lead) => lead.name === 'Sara Ahmed')
  assert.equal((await w.call('sales@example.test', { action: 'leadSave', id: other.id, lead: { stage: 'contacted' } })).status, 404)
  assert.equal((await w.call('sales@example.test', { action: 'leadSave', id: ali.id, lead: { stage: 'contacted' } })).status, 200)
  // Staff can't manage the team, delete, import, or touch tasks and invoices.
  for (const body of [{ action: 'clientStaffSave', email: 'x@example.test', password: 'Pass2026x' }, { action: 'leadDelete', id: ali.id }, { action: 'leadsImport', headers: ['Name'], rows: [['A']] }, { kind: 'task', name: 'x', client: 'client-a', data: {} }, { action: 'leadsBulkAssign', ids: [ali.id], assignee: '' }]) {
    assert.equal((await w.call('sales@example.test', body)).status, 403, JSON.stringify(body))
  }
  const staffState = (await w.call('sales@example.test')).body
  assert.deepEqual(staffState.records.map((record) => record.kind), ['client'])
  // Staff never receive client billing emails; removing staff unassigns their leads.
  const { clientNotificationEmails } = await import('./email-notifications.mjs')
  assert.deepEqual(await clientNotificationEmails(w.db, 'client-a'), ['client@example.test'])
  await w.call('client@example.test', { action: 'clientStaffRemove', email: 'sales@example.test' })
  assert.equal((await w.call('client@example.test', { action: 'leadsList' })).body.leads.find((lead) => lead.id === ali.id).assignee, '')
})

test('Conversions API: Lead + funnel stages in order, only Meta lead IDs, own dataset only, retries', async () => {
  const w = workspace()
  const posted = []
  let failNext = false
  w.env.META_ACCESS_TOKEN = 'test-token'
  w.env.metaFetch = async (url, init) => {
    if (init?.method === 'POST') {
      if (failNext) { failNext = false; return new Response(JSON.stringify({ error: { message: 'Temporary error', code: 2 } }), { status: 500 }) }
      posted.push({ url, body: JSON.parse(init.body) }); return new Response(JSON.stringify({ events_received: 1 }), { status: 200 })
    }
    return new Response(JSON.stringify({ data: [{ id: '4242', name: 'Client pixel' }] }), { status: 200 })
  }
  w.db.sql.prepare("UPDATE records SET data=json_set(data,'$.metaAdAccountId','act_123') WHERE id='client-a'").run()
  await w.call('owner@example.test', { action: 'leadSourceSave', client: 'client-a', url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit' })
  assert.equal((await w.call('mark@example.test', { action: 'capiSave', client: 'client-a', datasetId: '4242', enabled: true })).status, 403)
  // A dataset that is not on this client's ad account is refused.
  assert.equal((await w.call('owner@example.test', { action: 'capiSave', client: 'client-a', datasetId: '9999', enabled: true })).status, 400)
  const settings = await w.call('owner@example.test', { action: 'capiSave', client: 'client-a', datasetId: '4242', enabled: true })
  assert.equal(settings.status, 200, JSON.stringify(settings.body))
  // Switching on reports the raw "Lead" stage for recent Meta leads; manual/no-ID leads are never sent.
  const first = posted.flatMap((call) => call.body.data)
  assert.ok(first.length >= 1 && first.every((event) => event.event_name === 'Lead' && event.user_data.lead_id))
  assert.equal(posted[0].body.partner_agent, 'growiz_crm')
  assert.equal(first[0].action_source, 'system_generated')
  assert.equal(first[0].custom_data.event_source, 'crm')
  posted.length = 0
  const ali = (await w.call('client@example.test', { action: 'leadsList' })).body.leads.find((lead) => lead.name === 'Ali Khan')
  await w.call('client@example.test', { action: 'leadSave', id: ali.id, lead: { stage: 'interested' } })
  assert.equal(posted.length, 1)
  assert.match(posted[0].url, /\/4242\/events$/)
  assert.deepEqual(posted[0].body.data.map((event) => event.event_name), ['Contacted', 'Qualified'])
  const event = posted[0].body.data[1]
  assert.equal(event.user_data.lead_id, 1001)
  assert.equal(event.user_data.ph[0].length, 64)
  assert.ok(event.event_time <= Math.floor(Date.now() / 1000))
  assert.equal(JSON.stringify(posted[0].body).includes('923001234567'), false)
  // A Meta outage is retried by the cron catch-up instead of being lost.
  failNext = true
  await w.call('client@example.test', { action: 'leadSave', id: ali.id, lead: { stage: 'meeting' } })
  assert.equal(posted.length, 1)
  const { capiCatchUp } = await import('./capi.mjs')
  await capiCatchUp(w.db, w.env)
  assert.deepEqual(posted[1].body.data.map((item) => item.event_name), ['Meeting'])
  // Moving back and forth does not resend stages Meta already has.
  await w.call('client@example.test', { action: 'leadSave', id: ali.id, lead: { stage: 'contacted' } })
  assert.equal(posted.length, 2)
  const summary = (await w.call('owner@example.test', { action: 'capiSettings', client: 'client-a' })).body.summary
  assert.ok(summary.sent7d >= 4)
  assert.ok(summary.coverage > 0)
  // Manual leads never go to Meta.
  const manual = (await w.call('client@example.test', { action: 'leadSave', lead: { name: 'Walk in', phone: '03001112223' } })).body.lead
  await w.call('client@example.test', { action: 'leadSave', id: manual.id, lead: { stage: 'won', dealValue: 5000 } })
  assert.equal(posted.length, 2)
  // Another client cannot use the same dataset.
  w.db.sql.prepare("UPDATE records SET data=json_set(data,'$.metaAdAccountId','act_456') WHERE id='client-b'").run()
  const clash = await w.call('owner@example.test', { action: 'capiSave', client: 'client-b', datasetId: '4242', enabled: true })
  assert.equal(clash.status, 409)
  // Switched off: nothing is sent.
  await w.call('owner@example.test', { action: 'capiSave', client: 'client-a', datasetId: '4242', enabled: false })
  await w.call('client@example.test', { action: 'leadSave', id: ali.id, lead: { stage: 'won', dealValue: 100000 } })
  assert.equal(posted.length, 2)
})

test('Meta health check: reports each problem with its fix, using the system user token; owner/admin only', async () => {
  const w = workspace()
  w.env.META_ACCESS_TOKEN = 'test-token'
  let pageAssigned = false
  w.env.metaFetch = async (url) => {
    const path = new URL(url).pathname.replace(/^\/v[\d.]+\//, '')
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status })
    if (path === 'me') return reply({ id: '1', name: 'Growiz CRM' })
    if (path === 'me/permissions') return reply({ data: ['ads_management', 'ads_read', 'business_management', 'pages_show_list', 'pages_read_engagement', 'pages_manage_ads'].map((permission) => ({ permission, status: 'granted' })) })
    if (path === 'act_123') return reply({ name: 'Client A', account_status: 1, business: { id: '9', name: 'Client A BM' } })
    if (path === 'act_123/promote_pages') return reply({ data: [{ id: '555', name: 'Client A Page' }] })
    if (path === 'me/accounts') return reply({ data: pageAssigned ? [{ id: '555', name: 'Client A Page', access_token: 'pt', tasks: ['ADVERTISE'] }] : [] })
    if (path === '555') return reply({ leadgen_tos_accepted: true })
    if (path === '555/leadgen_forms') return reply({ data: [] })
    if (path === 'act_123/adspixels') return reply({ data: [{ id: '4242', name: 'Client pixel' }] })
    if (path === '4242') return reply({ id: '4242', name: 'Client pixel' })
    if (path === '4242/stats') return reply({ data: [{ data: [{ value: 'PageView', count: 40 }, { value: 'initial_lead', count: 9 }, { value: 'BAD', count: 3 }] }] })
    return reply({ error: { message: 'unknown', code: 100 } }, 400)
  }
  w.db.sql.prepare("UPDATE records SET data=json_set(data,'$.metaAdAccountId','act_123') WHERE id='client-a'").run()
  assert.equal((await w.call('client@example.test', { action: 'metaHealthCheck', client: 'client-a' })).status, 403)
  assert.equal((await w.call('mark@example.test', { action: 'metaHealthCheck', client: 'client-a' })).status, 403)
  const first = (await w.call('owner@example.test', { action: 'metaHealthCheck', client: 'client-a' })).body
  const by = (result, key) => result.checks.find((check) => check.key === key || check.key.startsWith(key))
  assert.equal(first.overall, 'fail')
  assert.equal(by(first, 'token').status, 'fail')
  assert.match(by(first, 'token').detail, /leads_retrieval/)
  assert.equal(by(first, 'adAccount').status, 'ok')
  assert.equal(by(first, 'page-555').status, 'fail')
  assert.match(by(first, 'page-555').fix, /Assign people/)
  assert.equal(by(first, 'source').status, 'fail')
  assert.equal(by(first, 'dataset').status, 'warn')
  assert.equal(by(first, 'scheduler').status, 'fail')
  // Fixed setup: Page assigned, dataset chosen; other senders on the dataset are flagged.
  pageAssigned = true
  await w.call('owner@example.test', { action: 'capiSave', client: 'client-a', datasetId: '4242', enabled: false })
  const second = (await w.call('owner@example.test', { action: 'metaHealthCheck', client: 'client-a' })).body
  assert.equal(by(second, 'page-555').status, 'ok')
  assert.equal(by(second, 'dataset').status, 'ok')
  assert.equal(by(second, 'senders').status, 'warn')
  assert.match(by(second, 'senders').detail, /initial_lead \(9\)/)
  assert.doesNotMatch(by(second, 'senders').detail, /PageView/)
  const last = (await w.call('owner@example.test', { action: 'metaHealthLast', client: 'client-a' })).body.last
  assert.equal(last.checkedAt, second.checkedAt)
})

test('Won deals: value and currency saved, totals per currency, Meta gets the deal currency', async () => {
  const w = workspace()
  await w.call('owner@example.test', { action: 'leadSourceSave', client: 'client-a', url: 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit' })
  const leads = (await w.call('client@example.test', { action: 'leadsList' })).body.leads
  const [a, b2] = leads
  const won = await w.call('client@example.test', { action: 'leadSave', id: a.id, lead: { stage: 'won', dealValue: 250000, dealCurrency: 'PKR' } })
  assert.equal(won.body.lead.dealValue, 250000)
  assert.equal(won.body.lead.dealCurrency, 'PKR')
  await w.call('client@example.test', { action: 'leadSave', id: b2.id, lead: { stage: 'won', dealValue: 5000, dealCurrency: 'usd' } })
  assert.equal((await w.call('client@example.test', { action: 'leadsList' })).body.leads.find((lead) => lead.id === b2.id).dealCurrency, 'USD')
  // Edit after won, and reject unknown currencies.
  assert.equal((await w.call('client@example.test', { action: 'leadSave', id: b2.id, lead: { dealValue: 6000, dealCurrency: 'AED' } })).body.lead.dealCurrency, 'AED')
  assert.equal((await w.call('client@example.test', { action: 'leadSave', id: b2.id, lead: { dealCurrency: 'XYZ' } })).status, 400)
  assert.equal((await w.call('client@example.test', { action: 'leadSave', id: b2.id, lead: { dealCurrency: 'AUD' } })).body.lead.dealCurrency, 'AUD')
  await w.call('client@example.test', { action: 'leadSave', id: b2.id, lead: { dealCurrency: 'AED' } })
  const stats = (await w.call('owner@example.test', { action: 'leadStats', client: 'client-a' })).body
  const counts = stats.counts || stats.totals || stats
  assert.deepEqual(counts.wonByCurrency, { PKR: 250000, AED: 6000 })
  const { buildEvent } = await import('./capi.mjs')
  assert.deepEqual(buildEvent({ id: 'x', external_id: '123', stage: 'won', deal_value: 6000, deal_currency: 'AED' }, 'won').custom_data.currency, 'AED')
})
