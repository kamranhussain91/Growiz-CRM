// Queue, permissions, budget, AI and backup rules shared by every workflow.
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { world, pk, SECRET } from './automation-testkit.mjs'
import { BUDGET, costSummary, liveLimit, markUnknown, priceFor, reserve, settle, USD } from './automation-budget.mjs'
import { checkReply, safeFacts, writeSummary } from './automation-ai.mjs'
import { nextRun, occurrence, workflowById, WORKFLOWS } from './automation-catalog.mjs'
import { connections } from './automation-connections.mjs'
import { cleanSpend, researchView } from './automation-research.mjs'
import { exportWorkspace, restoreWorkspace } from './backups.mjs'
import { rowToLead, storeLeads } from './leads.mjs'

const START = pk('2027-01-06T06:00')

test('everything is off by default: a tick runs nothing', async () => {
  const w = await world({ now: START, enable: [] }); w.client('a', 'A'); const r = await w.step(pk('2027-01-06T18:00')); assert.equal(r.ran, 0); assert.equal(w.get('SELECT COUNT(*) AS n FROM automation_jobs').n, 0)
})
test('schedule: due once per Pakistan day, and missed periods are marked instead of run late', async () => {
  const w = await world({ now: START, enable: ['close-day'] }); await w.step(START); await w.step(pk('2027-01-06T17:29')); assert.equal(w.outputs('close-day').length, 0); await w.step(pk('2027-01-06T17:30')); await w.step(pk('2027-01-06T23:59')); assert.equal(w.outputs('close-day').length, 1)
  await w.step(pk('2027-01-09T08:00')); assert.equal(w.jobs('close-day').at(-1).state, 'missed'); assert.equal(w.outputs('close-day').length, 1)
  assert.equal(occurrence({ kind: 'monthly', day: 1, at: '10:00' }, pk('2027-02-01T09:59')), null); assert.equal(occurrence({ kind: 'monthly', day: 1, at: '10:00' }, pk('2027-02-01T10:00')).key, '2027-02'); assert.equal(occurrence({ kind: 'monthly', day: 1, at: '10:00' }, pk('2027-02-04T10:00')), null)
  assert.equal(nextRun(workflowById.get('weekly-report').trigger, START), pk('2027-01-08T16:00'))
})
test('retries: 5 then 30 minutes, three attempts in total, and errors never store contact details', async () => {
  const w = await world({ now: START, enable: ['delivery-check'] }); w.client('a', 'A'); await w.step(START); w.runtime.handlers = { 'delivery-check': async () => { throw new Error(`Bad row for ${SECRET.email} ${SECRET.phone} token abc123`) } }
  const at = pk('2027-01-06T08:30'), job = () => w.jobs('delivery-check').at(-1); await w.step(at); assert.equal(job().state, 'retry_due'); assert.equal(job().next_try, at + 5 * 60000); await w.step(at + 4 * 60000); assert.equal(job().attempts, 1); await w.step(at + 5 * 60000); assert.equal(job().next_try, at + 35 * 60000); await w.step(at + 35 * 60000); assert.equal(job().state, 'failed'); assert.equal(job().attempts, 3); await w.step(at + 90 * 60000); assert.equal(job().attempts, 3)
  assert.equal(w.issues('failed:').length, 1); assert.ok(!JSON.stringify([w.jobs('delivery-check'), w.issues()]).match(/zainab|0321|abc123/i))
})
test('crash: an expired lease is taken over, and the first worker can no longer save', async () => {
  const w = await world({ now: START, enable: ['delivery-check'] }); w.client('a', 'A'); await w.step(START); const at = pk('2027-01-06T08:30'); let first = true
  w.runtime.beforeSave = async (job) => { if (first) { first = false; w.run("UPDATE automation_jobs SET lease='another-worker' WHERE id=?", job.id) } }
  await w.step(at); assert.equal(w.outputs('delivery-check').length, 0); await w.step(at + 4 * 60000); assert.equal(w.outputs('delivery-check').length, 1); assert.equal(w.jobs('delivery-check').at(-1).attempts, 2)
})
test('pause: global, brand and single-workflow pauses stop queued and running work; history stays readable', async () => {
  const w = await world({ now: START, enable: ['delivery-check'] }); w.client('a', 'A'); w.client('b', 'B'); await w.step(START)
  await w.ok('owner', { action: 'automationToggle', workflow: '*', brand: 'a', enabled: false, reason: 'holiday' }); await w.step(pk('2027-01-06T08:30')); assert.deepEqual(w.outputs('delivery-check').map((o) => o.scope), ['b'])
  w.runtime.beforeSave = async () => { await w.ok('owner', { action: 'automationToggle', workflow: '*', enabled: false }) }; await w.step(pk('2027-01-07T08:30')); assert.equal(w.outputs('delivery-check').length, 1); assert.equal(w.jobs('delivery-check').at(-1).state, 'cancelled')
  w.runtime.beforeSave = null; await w.step(pk('2027-01-08T08:30')); assert.equal(w.outputs('delivery-check').length, 1); assert.ok((await w.ok('owner', { action: 'automationActivity' })).jobs.length)
  assert.equal((await w.call('owner', { action: 'automationRun', workflow: 'delivery-check', brand: 'b' })).status, 409); await w.ok('owner', { action: 'automationToggle', workflow: '*', enabled: true }); assert.equal((await w.ok('owner', { action: 'automationRun', workflow: 'delivery-check', brand: 'b' })).state, 'succeeded')
})
test('permissions: wrong brand, wrong role, expired freelancer and clients are refused', async () => {
  const w = await world({ now: Date.now(), enable: ['delivery-check'] }); w.client('a', 'Alpha'); w.client('z', 'Zeta'); w.member('am', 'account_manager', { brands: ['a'] }); w.member('ds', 'designer', { brands: ['a'] }); w.member('boss', 'client', { client: 'a' }); w.member('view', 'client', { client: 'a' }); w.run("INSERT INTO client_staff(email,client,role,created_at) VALUES('view@sample.test','a','viewer',1)"); w.member('gone', 'freelancer', { brands: ['a'], until: Date.now() - 1000 })
  const add = (id, scope, area, status = 'pending') => w.run("INSERT INTO automation_outputs(id,dedupe_key,workflow,scope,area,day,title,body,status,created_at,updated_at) VALUES(?,?,'delivery-check',?,?,'2099-01-01',?,'{\"summary\":\"s\"}',?,1,1)", id, id, scope, area, `item ${id}`, status)
  add('a-ops', 'a', 'ops'); add('z-ops', 'z', 'ops'); add('a-media', 'a', 'media'); add('a-content', 'a', 'content'); add('fin', '', 'finance')
  const seen = async (user) => (await w.ok(user, { action: 'automationReviews' })).items.map((i) => i.id).sort(); assert.deepEqual(await seen('owner'), ['a-content', 'a-media', 'a-ops', 'fin', 'z-ops']); assert.deepEqual(await seen('am'), ['a-content', 'a-media', 'a-ops']); assert.deepEqual(await seen('ds'), ['a-content'])
  const decide = async (user, id) => (await w.call(user, { action: 'automationDecide', id, revision: 1, decision: 'reject', reason: 'x' })).status; assert.equal(await decide('am', 'z-ops'), 404); assert.equal(await decide('am', 'a-media'), 403); assert.equal(await decide('ds', 'a-content'), 403); assert.equal(await decide('boss', 'a-ops'), 403); assert.equal(await decide('am', 'a-ops'), 200)
  for (const action of ['automationAgents', 'automationActivity', 'automationToggle', 'automationRun', 'automationPreview', 'automationBrand', 'automationBrandSave', 'automationWatchlist', 'automationSuppress']) for (const user of ['am', 'ds', 'boss', 'view', 'gone']) assert.equal((await w.call(user, { action, workflow: 'delivery-check', brand: 'a', enabled: true })).status, 403, `${user} ${action}`)
  for (const user of ['boss', 'view', 'gone']) assert.equal((await w.call(user, { action: 'automationToday' })).status, 403); assert.equal((await w.call('view', { action: 'salesQueueList' })).status, 403); assert.equal((await w.call('ds', { action: 'automationCoverage' })).status, 403)
  assert.ok(!JSON.stringify(await w.ok('am', { action: 'automationCoverage' })).match(/Zeta|costs|connections/))
})
test('approvals bind to the exact revision; a reply never exposes emails or instructions', async () => {
  const w = await world({ now: START, enable: ['intake'] }); w.client('a', 'A'); w.member('am', 'account_manager', { brands: ['a'], name: 'Areeba' }); w.record('r', 'task', 'New banner', 'a', { status: 'Pending', requestedByRole: 'client', requestType: 'Question or report', notes: 'Please send last month numbers' }); await w.step(START)
  const text = JSON.stringify(await w.ok('owner', { action: 'automationReviews' })); assert.ok(text.includes('Areeba') && !text.includes('@sample.test') && !text.includes('"apply"')); const [item] = JSON.parse(text).items
  await w.ok('owner', { action: 'automationEdit', id: item.id, revision: 1, summary: 'Edited' }); assert.equal((await w.call('owner', { action: 'automationDecide', id: item.id, revision: 1, decision: 'approve' })).status, 409); assert.equal((await w.call('owner', { action: 'automationDecide', id: item.id, revision: 2, decision: 'reject' })).status, 400); await w.ok('owner', { action: 'automationDecide', id: item.id, revision: 2, decision: 'approve' }); assert.equal(w.get("SELECT assignee FROM records WHERE id='r'").assignee, 'am@sample.test')
})
test('preview calculates without saving anything', async () => {
  const w = await world({ now: START, enable: [] }); w.client('a', 'A'); w.record('t', 'task', 'Late', 'a', { status: 'Pending', dueDate: '2027-01-01' }); const tables = ['automation_jobs', 'automation_outputs', 'automation_issues', 'automation_charges', 'records'], snap = () => JSON.stringify(tables.map((t) => w.all(`SELECT * FROM ${t}`))), before = snap()
  for (const item of WORKFLOWS) { const r = await w.call('owner', { action: 'automationPreview', workflow: item.id, brand: 'a' }); assert.ok([200, 400].includes(r.status), `${item.id} ${r.status} ${JSON.stringify(r.data)}`) } assert.equal(snap(), before)
})

const request = (key, worstCase, extra = {}) => ({ requestKey: key, mode: 'simulated', model: 'gpt-6-luna', purpose: 't', worstCase, limit: BUDGET.ai, now: START, ...extra })
test('budget: 10 = 5 + 4 + 1, and 50 requests at once can never pass the limit', async () => {
  const w = await world({ now: START, enable: [] }); assert.equal(BUDGET.hosting + BUDGET.ai + BUDGET.reserve, BUDGET.total); const made = await Promise.all(Array.from({ length: 50 }, (_, i) => reserve(w.db, request(`k${i}`, 0.1 * USD)))); assert.equal(made.filter((r) => r.ok).length, 40); assert.equal(made.find((r) => !r.ok).reason, 'limit')
  assert.equal(w.get('SELECT SUM(amount) AS n FROM automation_charges').n, 4 * USD); assert.equal((await reserve(w.db, request('k0', 1))).reason, 'duplicate')
})
test('budget: a receipt settles one request, unknown results stay counted, unknown prices are refused', async () => {
  const w = await world({ now: START, enable: [] }), price = priceFor('gpt-6-luna', 'simulated'), a = await reserve(w.db, request('a', 1000)), b = await reserve(w.db, request('b', 1000)); assert.equal((await settle(w.db, { id: a.id, receipt: 'r1', inputTokens: 3000, outputTokens: 600, price, now: START })).amount, 600)
  assert.equal((await settle(w.db, { id: a.id, receipt: 'r2', inputTokens: 1, outputTokens: 1, price, now: START })).settled, false); assert.equal((await settle(w.db, { id: b.id, receipt: 'r1', inputTokens: 1, outputTokens: 1, price, now: START })).settled, false); await markUnknown(w.db, b.id); assert.equal((await costSummary(w.db, {}, START)).simulated.held, 1000)
  assert.equal(priceFor('gpt-9', 'simulated'), null); assert.equal(priceFor('gpt-6-luna', 'live', {}), null); assert.equal((await reserve(w.db, request('c', NaN))).reason, 'unknown-price')
})
test('budget: the month turns over at midnight in Pakistan', async () => {
  const w = await world({ now: START, enable: [] }), last = pk('2027-01-31T23:59'), first = pk('2027-02-01T00:00'); assert.equal((await reserve(w.db, request('jan', 4 * USD, { now: last }))).ok, true); assert.equal((await reserve(w.db, request('jan2', 1, { now: last }))).ok, false); const feb = await reserve(w.db, request('feb', 4 * USD, { now: first })); assert.equal(feb.ok, true); assert.equal(feb.month, '2027-02'); assert.equal(new Date(first).toISOString().slice(0, 7), '2027-01', 'still January in UTC')
})
test('live spending is zero by default, outside production, and never above USD 4', () => {
  assert.equal(liveLimit({}), 0); assert.equal(liveLimit({ AUTOMATION_AI_LIMIT_USD: '4', VERCEL_ENV: 'preview' }), 0); assert.equal(liveLimit({ AUTOMATION_AI_LIMIT_USD: '50', VERCEL_ENV: 'production' }), 4 * USD); assert.equal(liveLimit({ AUTOMATION_AI_LIMIT_USD: 'lots', VERCEL_ENV: 'production' }), 0)
})
const facts = [{ id: 'leads', label: 'Leads', value: 12 }, { id: 'spend', label: 'Spend', value: 'PKR 12,000' }]
test('AI: contact details are refused, invented numbers and evidence are rejected, and work continues without AI', async () => {
  const w = await world({ now: START, enable: [] }), base = { db: w.db, now: START, purpose: 't', facts, fallback: 'Rules text' }; for (const value of [SECRET.phone, '+92 321 987 6543', SECRET.email]) assert.throws(() => safeFacts([{ id: 'x', label: 'x', value }])); assert.throws(() => safeFacts([{ id: 'x', label: 'x', value: 1, phone: 1 }])); assert.equal(safeFacts([{ id: 'p', label: 'Period', value: '2027-01-01 to 2027-01-05' }]).length, 1)
  assert.equal(checkReply({ summary: '12 leads for PKR 12,000', evidence: ['leads'], missing: [] }, facts), ''); assert.equal(checkReply({ summary: '13 leads', evidence: ['leads'], missing: [] }, facts), 'unsupported-number'); assert.equal(checkReply({ summary: 'ok', evidence: ['other'], missing: [] }, facts), 'invalid-evidence'); assert.equal(checkReply({ summary: 'ok', evidence: ['leads'], missing: [], run: 'x' }, facts), 'unexpected-shape')
  let calls = 0; const fetcher = async () => { calls++; throw new Error('must not be called') }; assert.equal((await writeSummary({ ...base, env: { OPENAI_API_KEY: 'k' }, requestKey: '1', request: fetcher })).text, 'Rules text'); assert.equal(calls, 0)
  assert.equal((await writeSummary({ ...base, env: { AUTOMATION_AI: 'simulated' }, requestKey: '2', request: fetcher })).wording, 'simulated'); assert.equal(calls, 0); assert.equal((await writeSummary({ ...base, env: { AUTOMATION_AI: 'simulated', aiReply: () => ({ id: 'z', usage: { input_tokens: 5, output_tokens: 5 }, output: [{ content: [{ type: 'output_text', text: '{"summary":"999 leads","evidence":["leads"],"missing":[]}' }] }] }) }, requestKey: '3' })).note, 'unsupported-number')
  await reserve(w.db, request('fill', 4 * USD - 250)); assert.deepEqual(await writeSummary({ ...base, env: { AUTOMATION_AI: 'simulated' }, requestKey: '4' }), { text: 'Rules text', wording: 'rules', note: 'limit' })
})
test('AI live path: strict request, receipt settled, and a timeout is counted but not retried', async () => {
  const w = await world({ now: START, enable: [] }), env = { OPENAI_API_KEY: 'k', VERCEL_ENV: 'production', AUTOMATION_AI_LIMIT_USD: '4', OPENAI_PRICES: '{"gpt-6-luna":{"input":0.1,"output":0.5}}' }, base = { db: w.db, env, now: START, purpose: 't', facts, fallback: 'Rules text' }; let sent
  const good = async (url, options) => { sent = { url, body: JSON.parse(options.body) }; return Response.json({ id: 'resp_1', usage: { input_tokens: 300, output_tokens: 40 }, output: [{ content: [{ type: 'output_text', text: '{"summary":"12 leads","evidence":["leads"],"missing":[]}' }] }] }) }
  const r = await writeSummary({ ...base, requestKey: 'a', request: good }); assert.equal(r.wording, 'ai'); assert.equal(sent.url, 'https://api.openai.com/v1/responses'); assert.equal(sent.body.store, false); assert.equal(sent.body.text.format.strict, true); assert.equal(w.get("SELECT amount FROM automation_charges WHERE request_key='a'").amount, 50)
  let calls = 0; const dead = async () => { calls++; throw new Error('timeout') }; assert.equal((await writeSummary({ ...base, requestKey: 'b', request: dead })).note, 'no-reply'); assert.equal((await writeSummary({ ...base, requestKey: 'b', request: dead })).note, 'duplicate'); assert.equal(calls, 1); assert.equal(w.get("SELECT state FROM automation_charges WHERE request_key='b'").state, 'unknown')
})
test('connections: nothing is called verified without recent proof, and rehearsals are labelled', async () => {
  const w = await world({ now: START, enable: [] }), state = async (env) => Object.fromEntries((await connections(w.db, env, START)).map((c) => [c.id, c.state])); let s = await state({}); assert.equal(s['meta-ads'], 'pending'); assert.equal(s.openai, 'pending'); assert.equal(s['ad-library-other'], 'blocked'); assert.equal(s.whatsapp, 'blocked'); s = await state({ META_ACCESS_TOKEN: 'x' }); assert.equal(s['meta-ads'], 'unavailable'); assert.equal((await state({ AUTOMATION_REHEARSAL: 'true' })).openai, 'pending'); assert.equal((await state({ AUTOMATION_REHEARSAL: 'true', VERCEL_ENV: 'production' }))['ad-library-other'], 'blocked')
  assert.equal(cleanSpend({ basis: 'estimate', currency: 'PKR', low: 1, high: 2, source: 'https://x.test' }), null)
})
test('ad ids: read from sheets, kept on updates, never shown as an answer', async () => {
  const w = await world({ now: START, enable: [] }), headers = ['id', 'ad_id', 'ad_name', 'phone_number', 'City'], mapping = { externalId: 0, ad: 2, phone: 3 }, make = (cell) => rowToLead(['l:55', cell, 'Handover', '03001234567', 'Lahore'], headers, mapping, START); assert.equal(make('ag:120211').adId, '120211'); assert.equal(make('#N/A').adId, ''); assert.ok(!JSON.stringify(make('ag:120211').answers).includes('120211'))
  await storeLeads(w.db, 'a', 'sheet', 's', [make('')], START); await storeLeads(w.db, 'a', 'sheet', 's', [make('ag:120211')], START); await storeLeads(w.db, 'a', 'sheet', 's', [make('')], START); assert.equal(w.get('SELECT ad_id FROM client_leads').ad_id, '120211')
})
test('backup and restore now include leads, deals, staff and automation; older files never empty them', async () => {
  const w = await world({ now: START, enable: ['roster'] }); w.client('a', 'A'); w.member('boss', 'client', { client: 'a' }); w.run("INSERT INTO client_staff(email,client,role,created_at) VALUES('boss@sample.test','a','manager',1)"); w.lead('a', { adId: '777777' }); w.run("INSERT INTO agency_deals(lead_id) VALUES('x')"); w.run("INSERT INTO capi_events(id,client,lead_id,event_name,status,created_at,attempts) VALUES('e','a','lead-1','Lead','sent',1,2)"); await w.step(START)
  const file = JSON.parse(JSON.stringify(await exportWorkspace(w.db))), old = JSON.parse(JSON.stringify(file)); assert.equal(file.tables.capi_events[0].attempts, 2); for (const key of ['client_leads', 'agency_deals', 'client_staff', 'capi_events', 'automation_settings']) { w.run(`DELETE FROM ${key}`); delete old.tables[key] }
  await restoreWorkspace(w.db, file); for (const key of ['client_leads', 'agency_deals', 'client_staff', 'capi_events', 'automation_settings', 'research_discovery']) assert.equal(w.get(`SELECT COUNT(*) AS n FROM ${key}`).n, 1, key); assert.equal(w.get('SELECT ad_id FROM client_leads').ad_id, '777777'); await restoreWorkspace(w.db, old); assert.equal(w.get('SELECT COUNT(*) AS n FROM client_leads').n, 1)
})
test('private fixture replay: 31 past ads, 31 blocked rechecks, none current, no repeats', { skip: !process.env.AUTOMATION_PRIVATE_CONFIG || !existsSync(process.env.AUTOMATION_PRIVATE_CONFIG) }, async () => {
  const config = JSON.parse(readFileSync(process.env.AUTOMATION_PRIVATE_CONFIG, 'utf8')), w = await world({ now: pk('2026-12-22T10:00'), enable: [] }); assert.deepEqual(config.workflows.map((i) => i.id), WORKFLOWS.map((i) => i.id)); for (const item of config.workflows) { const mine = workflowById.get(item.id); assert.equal(mine.phase, item.phase); assert.equal(mine.agent, item.agent); assert.deepEqual({ ...mine.trigger }, { ...item.trigger }, item.id) }
  let total = 0; for (const brand of config.history) { for (const batch of brand.batches) { w.run('INSERT INTO research_scans(brand_id,checked,coverage,note,imported_at) VALUES(?,?,?,?,?)', brand.alias, batch.checked, batch.coverage, '', ''); if (batch.coverage !== 'blocked') for (const row of batch.rows) { total++; w.run('INSERT INTO research_sightings VALUES(?,?,?,?,?)', brand.alias, row.libraryId, row.checked, row.status, JSON.stringify(row)) } } const view = await researchView(w.db, brand.alias, pk('2026-12-22T10:00')); assert.equal(view.latest.coverage, 'blocked'); assert.equal(view.lastVerified, '2026-12-20'); assert.equal(view.top.length + view.repeats.length + view.spend.length, 0) } assert.equal(total, 31)
})
test('a new weekly draft replaces last week’s undecided one, but never a decided one', async () => {
  const w = await world({ now: START, enable: ['creative-tests'] }); w.client('a', 'A'); w.profile('a', { offer: 'Offer' }); await w.step(START); await w.step(pk('2027-01-11T13:00')); const [first] = w.outputs('creative-tests'); await w.ok('owner', { action: 'automationDecide', id: first.id, revision: 1, decision: 'approve' })
  await w.step(pk('2027-01-18T13:00')); await w.step(pk('2027-01-25T13:00')); assert.deepEqual(w.outputs('creative-tests').map((o) => o.status), ['approved', 'cancelled', 'pending'])
})
test('activity leaves out roster runs that found nothing', async () => {
  const w = await world({ now: START, enable: ['roster'] }); w.client('a', 'A'); await w.step(START); await w.step(START + 10 * 60000)
  const { jobs } = await w.ok('owner', { action: 'automationActivity' }); assert.equal(jobs.some((job) => job.summary === 'No changes'), false)
})
