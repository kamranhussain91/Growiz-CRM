// Fills a throwaway local database with invented data and plays two weeks of ticks through the real engine and driver.
// Usage: node lib/growiz/automation-rehearsal.mjs <new-file.sqlite>   It refuses remote databases and existing files.
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { tursoDatabase } from './turso.mjs'
import { initializeSchema } from './schema-init.mjs'
import { passwordWrites } from './passwords.mjs'
import { tick } from './automation-engine.mjs'
import { HANDLERS } from './automation-workflows.mjs'
import { automationAction } from './automation-actions.mjs'
import { WORKFLOWS, DAY, MINUTE, pktDate, pktInstant, plusDays } from './automation-catalog.mjs'

const file = resolve(process.argv[2] || '')
if (!process.argv[2] || /^[a-z]+:\/\//i.test(process.argv[2]) || existsSync(file)) { console.error('Give the path of a new local file.'); process.exit(1) }
globalThis.fetch = async () => { throw new Error('Network is disabled in the rehearsal.') }
const db = tursoDatabase(`file:${file}`)
await initializeSchema(db.client)
const run = (sql, ...args) => db.prepare(sql).bind(...args).run(), end = Date.now(), start = pktInstant(plusDays(pktDate(end), -10), '06:00')
const password = 'Rehearsal2026', day = (offset) => plusDays(pktDate(end), offset)
const member = async (email, name, role, client = '', brands = []) => { await run("INSERT INTO members(email,uid,role,client,active,display_name) VALUES(?,?,?,?,1,?)", email, 'vercel:' + email, role, client, name); await db.batch(await passwordWrites((sql, ...args) => db.prepare(sql).bind(...args), email, password)); for (const brand of brands) await run('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)', brand, email) }
const record = (id, kind, name, client, data, assignee = '') => run('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)', id, kind, name, client, assignee, JSON.stringify(data))
const items = [{ id: 'p', type: 'posts', label: 'Social posts', qty: 12 }, { id: 'r', type: 'reels', label: 'Reels', qty: 4 }]
await record('voltrra', 'client', 'Voltrra', '', { status: 'Active', country: 'PK', metaAdAccountId: 'act_1', package: { name: 'Growth', items, updatedAt: 1 } })
await record('sample-homes', 'client', 'Sample Homes', '', { status: 'Active', country: 'PK', package: { name: 'Starter', items: [items[0]], updatedAt: 1 } })
await record('sample-clinic', 'client', 'Sample Clinic', '', { status: 'Active', country: 'GB' })
await member('owner@rehearsal.test', 'Rehearsal Owner', 'owner'); await member('manager@rehearsal.test', 'Areeba (sample)', 'account_manager', '', ['voltrra', 'sample-homes']); await member('designer@rehearsal.test', 'Talha (sample)', 'designer', '', ['voltrra'])
await member('client@rehearsal.test', 'Voltrra Sales (sample)', 'client', 'voltrra')
await run("INSERT INTO workspace_settings(key,value) VALUES('terms_accepted:client@rehearsal.test',?)", JSON.stringify({ version: '2026-12-14', at: 1 }))
const profile = (brand, data) => run('INSERT INTO automation_profiles(brand,data,version,updated_at) VALUES(?,?,1,?)', brand, JSON.stringify(data), start)
await profile('voltrra', { products: ['solar inverter', 'lithium battery'], audience: 'solar dealers and installers', marketScope: 'national', qualifiedLabel: 'qualified dealer', qualifiedRule: 'Gives a city, a product or size in kW, and asks for wholesale prices.', adPlanMonthly: 50000, offer: 'Ask for this month’s dealer price list', offerExpiry: day(30), cta: 'Send your city and required kW on WhatsApp', language: 'Urdu and English', objective: 'qualified dealer enquiries', claims: ['5-year warranty'] })
await profile('sample-clinic', { products: ['dental implants'], audience: 'adults', marketScope: 'national', offer: 'Free first check-up', offerExpiry: day(-3) })
const LEADS = [['120001', 'Installer handover', 20, 4], ['120002', 'Unboxing video', 20, 12], ['120003', 'Dealer price question', 14, 7]]
let n = 0
for (const [adId, ad, total, good] of LEADS) for (let i = 0; i < total; i++) { n++; const at = start - DAY * (1 + i % 8) + i * MINUTE; await run("INSERT INTO client_leads(id,client,source,source_id,external_id,name,phone,city,campaign,ad,ad_id,answers,stage,qualified_at,follow_up,lead_at,created_at,updated_at,first_contact_at) VALUES(?,'voltrra','sheet','src-v',?,?,?,?,'Dealer enquiries',?,?,?,?,?,?,?,?,?,?)", `lead-${n}`, `x${n}`, `Sample Lead ${n}`, `92300000${String(n).padStart(4, '0')}`, i % 3 ? 'Lahore' : '', ad, adId, JSON.stringify(i % 2 ? [{ q: 'Which size in kW?', a: 'sample' }] : []), i < good ? 'interested' : 'contacted', i < good ? at : 0, i === total - 1 ? pktDate(end) : '', at, at, at, at) }
await run("INSERT INTO lead_sources(id,client,kind,config,status,last_synced_at,created_at) VALUES('src-v','voltrra','sheet','{}','ok',?,?)", start, start)
await record('camp', 'campaign', 'Dealer enquiries', 'voltrra', { status: 'Active', metaCampaignId: '500', metaName: 'Dealer enquiries', leads: 54, metaSyncedAt: start })
await record('bank', 'bank', 'Sample bank', '', { status: 'Active', currency: 'PKR' })
await record('inv-1', 'invoice', 'December retainer', 'voltrra', { status: 'Pending', number: 'SAMPLE-001', amount: 60000, currency: 'PKR', date: day(-20), due: day(-6), bank: 'bank' }); await record('inv-2', 'invoice', 'Website', 'sample-clinic', { status: 'Pending', number: 'SAMPLE-002', amount: 450, currency: 'USD', date: day(-30), due: day(-12), bank: 'bank' })
await record('t-late', 'task', 'Collect installation footage', 'voltrra', { status: 'Pending', type: 'Creative', priority: 'High', dueDate: day(-2), date: day(-2) }, 'designer@rehearsal.test'); await record('t-today', 'task', 'Update dealer price list', 'voltrra', { status: 'In progress', type: 'Strategy', dueDate: day(0), date: day(0) }, 'manager@rehearsal.test')
await record('post-1', 'post', 'Battery offer post', 'voltrra', { status: 'Waiting for approval', platform: 'Instagram', format: 'Image', publishDate: day(3), caption: 'The best lithium battery in Pakistan, 20% off this week!\nCall 0300 1234567', comments: [] })
await record('growiz-agency', 'client', 'Growiz Media (agency pipeline)', '', { status: 'Internal', internal: true })
for (const [id, name, stage] of [['g1', 'Sample Builders', 'contacted'], ['g2', 'Sample Solar Shop', 'new'], ['g3', 'Sample Store', 'meeting']]) await run("INSERT INTO client_leads(id,client,source,source_id,external_id,name,phone,city,campaign,stage,lead_at,created_at,updated_at) VALUES(?,'growiz-agency','sheet','g',?,?,?,'Lahore','Agency audit offer',?,?,?,?)", id, id, name, '9231100000' + id.slice(1), stage, start, start, start)
await run('INSERT INTO agency_deals(lead_id,trial_start,trial_end,created_at,updated_at) VALUES(?,?,?,?,?)', 'g1', day(-9), day(-2), start, start)
for (const item of WORKFLOWS) await run("INSERT INTO automation_settings(scope,workflow,enabled,updated_by,updated_at) VALUES('*',?,1,'owner@rehearsal.test',?)", item.id, start)

const rows = LEADS.map(([id, name], index) => ({ id, name, campaignName: 'Dealer enquiries', spend: [12000, 12000, 9000][index] }))
const env = { AUTOMATION_REHEARSAL: 'true', AUTOMATION_AI: 'simulated', AUTOMATION_SCHEDULER: 'on', META_ACCESS_TOKEN: 'rehearsal' }
const deps = { metaConfigured: () => true, normalizeAccountId: (value) => value || '', adsReport: async () => ({ account: { currency: 'PKR' }, rows, totals: { spend: 33000 } }) }
const totals = {}, owner = { email: 'owner@rehearsal.test', role: 'owner', display_name: 'Rehearsal Owner' }
let ticks = 0, planned = false, newLead = false
for (let at = start; at <= end; at += 10 * MINUTE) {
  // The existing sync and backup jobs would leave these receipts.
  if (Math.floor(at / MINUTE) % 60 === 0) await db.batch([db.prepare("UPDATE lead_sources SET last_synced_at=? WHERE id='src-v'").bind(at), db.prepare("UPDATE records SET data=json_set(data,'$.metaSyncedAt',?) WHERE id='camp'").bind(at), db.prepare("INSERT INTO workspace_settings(key,value) VALUES('scheduler_last_call',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(String(at)), db.prepare("INSERT INTO workspace_settings(key,value) VALUES('meta_sync',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify({ intervalMinutes: 60, lastRunAt: at, lastResult: { synced: 1, failed: 0 } }))])
  if (at > end - 2 * DAY && !newLead) { newLead = true; await run("INSERT INTO client_leads(id,client,source,source_id,external_id,name,phone,campaign,ad,ad_id,stage,lead_at,created_at,updated_at) VALUES('fresh','voltrra','sheet','src-v','fresh','Sample New Dealer','923009999999','Dealer enquiries','Unboxing video','120002','new',?,?,?)", at, at, at); await record('req-1', 'task', 'Change the headline on the dealer ad', 'voltrra', { status: 'Pending', requestedByRole: 'client', requestType: 'Ad change or pause', notes: 'Please mention delivery to Lahore and Multan.', activity: [] }) }
  const result = await tick({ db, env, now: at, handlers: HANDLERS, deps }, { limit: 200, budgetMs: 120000 }); ticks++
  for (const [key, value] of Object.entries(result)) totals[key] = (totals[key] || 0) + value
  if (!planned) { const plan = await db.prepare("SELECT id,revision FROM automation_outputs WHERE workflow='monthly-plan' AND scope='voltrra' AND status='pending'").bind().first(); if (plan) { planned = true; await automationAction({ action: 'automationDecide', id: plan.id, revision: Number(plan.revision), decision: 'approve' }, { db, env, u: owner, now: at, ...deps }) } }
}
const by = (await db.prepare('SELECT workflow,state,COUNT(*) AS n FROM automation_jobs GROUP BY workflow,state ORDER BY workflow').bind().all()).results.map((row) => `${row.workflow} ${row.state} ${row.n}`)
console.log(JSON.stringify({ ticks, totals, by }, null, 1))
