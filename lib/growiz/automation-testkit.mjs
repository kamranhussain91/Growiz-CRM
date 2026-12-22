// Shared set-up for the automation tests: an in-memory database, invented clients and a fake Meta report. No network.
import assert from 'node:assert/strict'
import { database } from './database.mjs'
import { api } from './api.mjs'
import { tick } from './automation-engine.mjs'
import { HANDLERS } from './automation-workflows.mjs'
import { WORKFLOWS } from './automation-catalog.mjs'

globalThis.fetch = async () => { throw new Error('Network is disabled in tests.') }
export const pk = (value) => Date.parse(value + ':00+05:00')
export const SECRET = { name: 'Zainab Privatelead', phone: '03219876543', email: 'zainab.private@lead.test', answer: 'PRIVATE-ANSWER-77' }

export async function world({ now = pk('2027-01-06T09:30'), enable = WORKFLOWS.map((item) => item.id), env: extra = {} } = {}) {
  const db = database(':memory:'), origin = 'https://sample.test', run = (sql, ...args) => db.sql.prepare(sql).run(...args), all = (sql, ...args) => db.sql.prepare(sql).all(...args), get = (sql, ...args) => db.sql.prepare(sql).get(...args)
  const env = { DB: db, testClock: () => clock.now, OWNER_EMAIL: 'owner@sample.test', META_ACCESS_TOKEN: 'test-only', localPasswordWrites: async (q, email, password) => [q('INSERT OR REPLACE INTO workspace_passwords(email,salt,digest,iterations) VALUES(?,?,?,1)', email, 's', password)], ...extra }
  const call = async (user, body) => { const res = await api(new Request(origin + '/api', { method: body ? 'POST' : 'GET', headers: { Origin: origin, 'oai-authenticated-user-id': user, 'oai-authenticated-user-email': user + '@sample.test' }, body: body && JSON.stringify(body) }), env); return { status: res.status, data: await res.json() } }
  const ok = async (user, body) => { const res = await call(user, body); assert.equal(res.status, 200, JSON.stringify(body) + ' → ' + JSON.stringify(res.data)); return res.data }
  await ok('owner')
  const client = (id, name, data = {}) => run("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'client',?,'','',?,1)", id, name, JSON.stringify({ status: 'Active', country: 'PK', ...data }))
  const record = (id, kind, name, brand, data = {}, assignee = '') => run('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)', id, kind, name, brand, assignee, JSON.stringify(data))
  const patch = (id, data) => run('UPDATE records SET data=json_patch(data,?),version=version+1 WHERE id=?', JSON.stringify(data), id)
  const member = (user, role, extra2 = {}) => { run('INSERT INTO members(email,uid,role,client,active,display_name,access_until) VALUES(?,?,?,?,1,?,?)', `${user}@sample.test`, user, role, extra2.client || '', extra2.name || user.toUpperCase(), extra2.until || 0); for (const brand of extra2.brands || []) run('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)', brand, `${user}@sample.test`) }
  let n = 0
  const lead = (brand, data = {}) => { const id = data.id || `lead-${++n}`; run("INSERT INTO client_leads(id,client,source,source_id,external_id,name,phone,email,city,campaign,ad,ad_id,answers,stage,qualified_at,follow_up,lead_at,created_at,updated_at,duplicate_of,assignee) VALUES(?,?,'sheet','src',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", id, brand, id, data.name || SECRET.name, data.phone ?? SECRET.phone, data.email ?? SECRET.email, data.city || '', data.campaign || 'Dealers', data.ad || '', data.adId || '', JSON.stringify(data.answers || [{ q: 'note', a: SECRET.answer }]), data.stage || 'new', data.qualified ? 1 : 0, data.followUp || '', data.at || clock.now - 3600000, data.created || data.at || clock.now - 3600000, clock.now, data.duplicateOf || '', data.assignee || ''); return id }
  const profile = (brand, data) => run('INSERT OR REPLACE INTO automation_profiles(brand,data,version,updated_at) VALUES(?,?,1,1)', brand, JSON.stringify({ products: ['solar inverter'], audience: 'solar dealers', marketScope: 'national', ...data }))
  const clock = { now }
  const report = { rows: [], currency: 'PKR', fail: null, calls: 0 }
  const deps = { metaConfigured: () => true, normalizeAccountId: (value) => value || '', adsReport: async () => { report.calls++; if (report.fail) throw report.fail; return { account: { currency: report.currency }, rows: report.rows, totals: { spend: report.rows.reduce((sum, row) => sum + row.spend, 0) } } } }
  const set = (workflow, enabled, brand = '*') => run('INSERT INTO automation_settings(scope,workflow,enabled,updated_at) VALUES(?,?,?,1) ON CONFLICT(scope,workflow) DO UPDATE SET enabled=excluded.enabled', brand, workflow, enabled ? 1 : 0)
  for (const id of enable) set(id, true)
  const runtime = { db, env, handlers: HANDLERS, deps, jitter: 0 }
  // Starts on a quiet moment so the snapshot of existing brands exists, as it would after the first tick.
  const step = async (at = clock.now, options) => { clock.now = at; return tick({ ...runtime, now: at }, { limit: 500, ...options }) }
  const output = (key) => { const row = get('SELECT * FROM automation_outputs WHERE dedupe_key=?', key); return row && { ...row, body: JSON.parse(row.body) } }
  const outputs = (workflow) => all('SELECT * FROM automation_outputs WHERE workflow=? ORDER BY dedupe_key', workflow).map((row) => ({ ...row, body: JSON.parse(row.body) }))
  const jobs = (workflow) => all('SELECT * FROM automation_jobs WHERE workflow=? ORDER BY scheduled_for', workflow)
  const issues = (prefix = '') => all("SELECT * FROM automation_issues WHERE status='open' AND key LIKE ?", prefix + '%')
  const freshSource = (brand, at = clock.now) => run("INSERT OR REPLACE INTO lead_sources(id,client,kind,config,status,last_synced_at,created_at) VALUES(?,?,'sheet','{}','ok',?,1)", 'src-' + brand, brand, at)
  return { db, env, call, ok, run, all, get, client, record, patch, member, lead, profile, clock, report, set, runtime, step, output, outputs, jobs, issues, freshSource }
}
