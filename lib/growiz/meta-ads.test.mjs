import test from 'node:test'
import assert from 'node:assert/strict'
import { database } from './database.mjs'
import { api } from './api.mjs'
import { readInsightRow, normalizeAccountId } from './meta-ads.mjs'
import { mergeMetaResult, syncAllMetaCampaigns } from './meta-sync.mjs'

// Fake Graph API: records every URL and answers like Meta does.
function fakeMeta({ currency = 'PKR', fail = null } = {}) {
  const calls = []
  const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
  const fetcher = async (url) => {
    const u = new URL(url); calls.push(u.pathname + u.search)
    if (fail) return reply({ error: fail }, 400)
    const path = u.pathname.replace(/^\/v[\d.]+\//, '')
    if (path === 'me/adaccounts') return reply({ data: [{ account_id: '111', name: 'Voltrra Ads', currency, account_status: 1 }, { account_id: '222', name: 'Other', currency: 'USD', account_status: 2 }] })
    if (path === 'act_111/campaigns') return reply({ data: [{ id: '9001', name: 'Leads – December', effective_status: 'ACTIVE', objective: 'OUTCOME_LEADS' }, { id: '9002', name: 'Old', effective_status: 'PAUSED' }] })
    if (path === 'act_222/campaigns') return reply({ data: [{ id: '7777', name: 'Not theirs', effective_status: 'ACTIVE' }] })
    if (path === '9001/insights' && u.searchParams.get('date_preset') === 'maximum') return reply({ data: [{ spend: '15000.50', impressions: '120000', reach: '45000', clicks: '3100', inline_link_clicks: '2400', actions: [{ action_type: 'lead', value: '60' }, { action_type: 'link_click', value: '2400' }] }] })
    if (path === '9001/insights') return reply({ data: [{ date_start: '2026-12-01', spend: '9000', impressions: '70000', reach: '30000', inline_link_clicks: '1400', actions: [{ action_type: 'lead', value: '35' }] }, { date_start: '2026-12-08', spend: '6000.5', impressions: '50000', reach: '20000', inline_link_clicks: '1000', actions: [{ action_type: 'onsite_conversion.lead_grouped', value: '25' }] }] })
    if (path === '9001') return reply({ id: '9001', name: 'Leads – December', effective_status: 'ACTIVE', account_id: '111' })
    if (path === 'act_111') return reply({ id: 'act_111', currency })
    return reply({ error: { code: 100, message: 'Unknown path ' + path } }, 400)
  }
  return { fetcher, calls }
}

function workspace(meta) {
  const db = database(':memory:')
  const env = { DB: db, OWNER_EMAIL: 'owner@example.test', META_ACCESS_TOKEN: 'test-token', metaFetch: meta.fetcher }
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('owner@example.test', 'owner', 'owner', '')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('client@example.test', 'client', 'client', 'client-a')
  const call = async (email, body) => {
    const headers = new Headers({ Origin: 'https://crm.example.test', 'oai-authenticated-user-email': email, 'oai-authenticated-user-id': email.split('@')[0] })
    const response = await api(new Request('https://crm.example.test/api', { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }), env)
    return { status: response.status, body: await response.json() }
  }
  const add = (id, kind, client, data) => db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)').run(id, kind, id, client, '', JSON.stringify(data))
  const rec = (id) => { const row = db.sql.prepare('SELECT * FROM records WHERE id=?').get(id); return { ...row, data: JSON.parse(row.data) } }
  return { db, env, call, add, rec }
}

test('results follow the campaign goal, like Ads Manager', () => {
  const row = { spend: '35000', impressions: '90000', reach: '40000', inline_link_clicks: '900', actions: [{ action_type: 'lead', value: '1' }, { action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '210' }, { action_type: 'post_engagement', value: '5000' }, { action_type: 'landing_page_view', value: '600' }] }
  const messaging = readInsightRow(row, { objective: 'OUTCOME_ENGAGEMENT', optimizationGoal: 'CONVERSATIONS' })
  assert.equal(messaging.resultType, 'Messaging conversations'); assert.equal(messaging.results, 210)
  assert.equal(readInsightRow(row, { objective: 'OUTCOME_LEADS' }).results, 1)
  assert.equal(readInsightRow(row, { objective: 'OUTCOME_TRAFFIC' }).resultType, 'Link clicks')
  assert.equal(readInsightRow(row, { objective: 'OUTCOME_TRAFFIC', optimizationGoal: 'LANDING_PAGE_VIEWS' }).results, 600)
  assert.equal(readInsightRow(row, { objective: 'OUTCOME_AWARENESS' }).results, 40000)
  assert.equal(readInsightRow(row, { objective: 'OUTCOME_ENGAGEMENT' }).resultType, 'Messaging conversations', 'engagement campaigns with chats count chats')
  assert.equal(readInsightRow({ ...row, actions: [{ action_type: 'post_engagement', value: '5000' }] }, { objective: 'OUTCOME_ENGAGEMENT' }).resultType, 'Post engagement')
})

test('insight rows: leads first, then messages, purchases; link clicks preferred', () => {
  assert.deepEqual(readInsightRow({ spend: '10.5', impressions: '100', reach: '80', clicks: '9', inline_link_clicks: '7', actions: [{ action_type: 'lead', value: '3' }] }), { spend: 10.5, impressions: 100, reach: 80, clicks: 7, results: 3, resultType: 'Leads', resultKey: 'leads', leads: 3, messages: 0, purchases: 0 })
  assert.equal(readInsightRow({ actions: [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '12' }] }).resultType, 'Messaging conversations')
  assert.equal(readInsightRow({}).results, 0)
  assert.equal(normalizeAccountId(' act_123 '), 'act_123'); assert.equal(normalizeAccountId('456'), 'act_456'); assert.equal(normalizeAccountId('abc'), '')
})

test('USD accounts convert to PKR with the client rate; manual snapshots are kept', () => {
  const result = { currency: 'USD', name: 'C', status: 'ACTIVE', totals: { spend: 100, impressions: 1, clicks: 1, results: 1, reach: 1, resultType: 'Leads', leads: 1, messages: 0, purchases: 0 }, weeks: [{ week: '2026-12-07', spend: 10, impressions: 1, clicks: 1, results: 1, reach: 1 }] }
  const merged = mergeMetaResult({ snapshots: [{ week: '2026-11-02', spend: 5, impressions: 1, clicks: 1, results: 1 }], metaError: 'old' }, result, 280)
  assert.equal(merged.spend, 28000); assert.equal(merged.spendCurrency, 'PKR'); assert.equal(merged.metaError, undefined)
  assert.deepEqual(merged.snapshots.map((s) => [s.week, s.source || 'manual', s.spend]), [['2026-11-02', 'manual', 5], ['2026-12-07', 'meta', 2800]])
  assert.equal(mergeMetaResult({}, result, 0).spendCurrency, 'USD', 'no rate: stays in account currency')
})

test('link, sync and privacy: admin links a campaign, clients see results, never the token or Meta internals', async () => {
  const meta = fakeMeta()
  const { db, env, call, add, rec } = workspace(meta)
  add('client-a', 'client', '', { status: 'Active' })
  add('camp-a', 'campaign', 'client-a', { status: 'Active', snapshots: [{ week: '2026-11-02', impressions: 5, clicks: 1, results: 1, spend: 100 }] })

  assert.equal((await call('owner@example.test')).body.meta.connected, true)
  assert.equal((await call('client@example.test')).body.meta.connected, true, 'clients get live results too')
  assert.equal((await call('client@example.test')).body.meta.sync.lastResult, undefined, 'sync details stay admin-only')
  const accounts = await call('owner@example.test', { action: 'metaAdAccounts' })
  assert.deepEqual(accounts.body.accounts.map((a) => [a.id, a.status]).sort(), [['act_111', 'Active'], ['act_222', 'Disabled']])
  assert.equal(accounts.body.accounts.length, 2)
  assert.equal((await call('client@example.test', { action: 'metaAdAccounts' })).status, 403)

  // Picking campaigns needs the client's ad account.
  assert.equal((await call('owner@example.test', { action: 'metaCampaigns', client: 'client-a' })).status, 400)
  const c = rec('client-a')
  assert.equal((await call('owner@example.test', { id: 'client-a', version: c.version, kind: 'client', name: 'client-a', data: { ...c.data, metaAdAccountId: '111' } })).status, 200)
  assert.equal(rec('client-a').data.metaAdAccountId, 'act_111')
  const list = await call('owner@example.test', { action: 'metaCampaigns', client: 'client-a' })
  assert.deepEqual(list.body.campaigns.map((x) => x.id), ['9001', '9002'])

  // A campaign from another ad account is refused.
  let camp = rec('camp-a')
  assert.equal((await call('owner@example.test', { action: 'linkMetaCampaign', id: 'camp-a', version: camp.version, metaCampaignId: '7777' })).status, 400)
  const linked = await call('owner@example.test', { action: 'linkMetaCampaign', id: 'camp-a', version: camp.version, metaCampaignId: '9001' })
  assert.equal(linked.status, 200, JSON.stringify(linked.body))
  camp = rec('camp-a')
  assert.equal(camp.data.spend, 15000.5); assert.equal(camp.data.results, 60); assert.equal(camp.data.clicks, 2400); assert.equal(camp.data.reach, 45000)
  assert.equal(camp.data.resultType, 'Leads'); assert.equal(camp.data.metaCampaignId, '9001')
  assert.deepEqual(camp.data.snapshots.map((s) => s.week), ['2026-11-02', '2026-11-30', '2026-12-07'])
  assert.ok(meta.calls.every((url) => !url.includes('test-token')), 'token sent as a header, never in the URL')

  // Immediate re-sync is throttled.
  assert.equal((await call('owner@example.test', { action: 'syncMetaCampaign', id: 'camp-a' })).status, 429)

  // Editing the campaign by hand keeps the Meta link.
  camp = rec('camp-a')
  assert.equal((await call('owner@example.test', { id: 'camp-a', version: camp.version, kind: 'campaign', name: 'Renamed', client: 'client-a', data: { status: 'Active', spend: '15000.5' } })).status, 200)
  assert.equal(rec('camp-a').data.metaCampaignId, '9001')

  // Client sees results and reach, but not spend (budget not shared) or Meta IDs.
  const clientCamp = (await call('client@example.test')).body.records.find((r) => r.id === 'camp-a')
  assert.equal(clientCamp.data.results, 60); assert.equal(clientCamp.data.reach, 45000)
  assert.equal(clientCamp.data.spend, undefined); assert.equal(clientCamp.data.metaCampaignId, '9001', 'clients may load their own campaign breakdown')
  assert.equal(JSON.stringify((await call('client@example.test')).body).includes('test-token'), false)

  // Unlinking removes imported weeks and keeps manual ones.
  camp = rec('camp-a')
  assert.equal((await call('owner@example.test', { action: 'linkMetaCampaign', id: 'camp-a', version: camp.version, metaCampaignId: '' })).status, 200)
  assert.equal(rec('camp-a').data.metaCampaignId, undefined)
  assert.deepEqual(rec('camp-a').data.snapshots.map((s) => s.week), ['2026-11-02'])
  db.sql.close()
})

test('daily sync refreshes stale linked campaigns and records friendly errors', async () => {
  const meta = fakeMeta()
  const { db, env, add, rec } = workspace(meta)
  add('client-a', 'client', '', { status: 'Active', metaAdAccountId: 'act_111' })
  add('camp-a', 'campaign', 'client-a', { status: 'Active', metaCampaignId: '9001' })
  add('camp-draft', 'campaign', 'client-a', { status: 'Draft', metaCampaignId: '9001' })
  add('camp-fresh', 'campaign', 'client-a', { status: 'Active', metaCampaignId: '9001', metaSyncedAt: Date.now() })
  const result = await syncAllMetaCampaigns(db, env)
  assert.deepEqual(result, { synced: 1, failed: 0, pending: 0 })
  assert.equal(rec('camp-a').data.results, 60)
  assert.deepEqual(await syncAllMetaCampaigns(db, { ...env, META_ACCESS_TOKEN: '' }), { skipped: 'not-configured', synced: 0, failed: 0 })

  const broken = workspace(fakeMeta({ fail: { code: 190, message: 'Invalid OAuth access token' } }))
  broken.add('camp-b', 'campaign', '', { status: 'Active', metaCampaignId: '9001' })
  const failed = await syncAllMetaCampaigns(broken.db, broken.env)
  assert.equal(failed.failed, 1)
  assert.match(broken.rec('camp-b').data.metaError, /access token is invalid/)
  db.sql.close(); broken.db.sql.close()
})

function fakeAdsManager() {
  const calls = []
  const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
  const insight = (extra, spend, imp, reach, link, actions) => ({ ...extra, spend: String(spend), impressions: String(imp), reach: String(reach), clicks: String(link + 10), inline_link_clicks: String(link), actions })
  const fetcher = async (url) => {
    const u = new URL(url); calls.push(decodeURIComponent(u.pathname + u.search))
    const path = u.pathname.replace(/^\/v[\d.]+\//, ''), level = u.searchParams.get('level')
    if (path === 'act_111') return reply({ name: 'Voltrra', currency: 'PKR', account_status: 1, timezone_name: 'Asia/Karachi' })
    if (path === 'act_111/campaigns') return reply({ data: [{ id: '1', name: 'Leads – Solar', effective_status: 'ACTIVE', objective: 'OUTCOME_LEADS', daily_budget: '300000' }, { id: '2', name: 'Messages – Lahore', effective_status: 'PAUSED', objective: 'OUTCOME_ENGAGEMENT', lifetime_budget: '5000000' }, { id: '3', name: 'Idle', effective_status: 'ACTIVE' }] })
    if (path === 'act_111/adsets') return reply({ data: [{ id: '11', name: 'Lahore 25-45', effective_status: 'ACTIVE', campaign_id: '1' }, { id: '21', name: 'Karachi', effective_status: 'PAUSED', campaign_id: '2' }] })
    if (path === 'act_111/insights' && u.searchParams.get('time_increment')) return reply({ data: [{ date_start: '2026-12-01', spend: '1000', impressions: '5000', inline_link_clicks: '50', actions: [{ action_type: 'lead', value: '4' }] }, { date_start: '2026-12-02', spend: '2000', impressions: '9000', inline_link_clicks: '90', actions: [{ action_type: 'lead', value: '6' }] }] })
    if (path === 'act_111/insights' && level === 'account') return reply({ data: [insight({}, 3000, 14000, 7000, 140, [{ action_type: 'lead', value: '10' }, { action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '5' }])] })
    if (path === 'act_111/insights' && level === 'campaign') return reply({ data: [insight({ campaign_id: '1', campaign_name: 'Leads – Solar' }, 2000, 10000, 5000, 100, [{ action_type: 'lead', value: '10' }]), insight({ campaign_id: '2', campaign_name: 'Messages – Lahore' }, 1000, 4000, 2000, 40, [{ action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '5' }]), insight({ campaign_id: '9', campaign_name: 'Deleted one' }, 0, 10, 10, 0, [])] })
    if (path === 'act_111/insights' && level === 'adset') return reply({ data: [insight({ campaign_id: '1', adset_id: '11', adset_name: 'Lahore 25-45' }, 2000, 10000, 5000, 100, [{ action_type: 'lead', value: '10' }])] })
    return reply({ error: { code: 100, message: 'unknown ' + path } }, 400)
  }
  return { fetcher, calls }
}

test('Ads Manager report: rows per level with derived metrics, totals, daily trend, drill-down and privacy', async () => {
  const meta = fakeAdsManager()
  const { db, call, add } = workspace(meta)
  add('client-a', 'client', '', { status: 'Active', metaAdAccountId: 'act_111', cplTarget: '250' })
  add('client-b', 'client', '', { status: 'Active' })

  const report = await call('owner@example.test', { action: 'metaReport', client: 'client-a', level: 'campaign', preset: 'last_7d' })
  assert.equal(report.status, 200, JSON.stringify(report.body))
  const rows = Object.fromEntries(report.body.rows.map((row) => [row.id, row]))
  assert.deepEqual(Object.keys(rows).sort(), ['1', '2', '3', '9'], 'idle campaigns listed with zeros; deleted-with-delivery kept')
  assert.equal(rows['1'].costPerResult, 200); assert.equal(rows['1'].cpc, 20); assert.equal(rows['1'].ctr, 1); assert.equal(rows['1'].cpm, 200); assert.equal(rows['1'].frequency, 2)
  assert.equal(rows['1'].budget, 3000); assert.equal(rows['1'].budgetType, 'Daily'); assert.equal(rows['2'].budgetType, 'Lifetime')
  assert.equal(rows['2'].resultType, 'Messaging conversations'); assert.equal(rows['2'].costPerMessage, 200)
  assert.equal(rows['3'].spend, 0); assert.equal(rows['9'].status, 'DELETED')
  assert.equal(report.body.totals.spend, 3000); assert.equal(report.body.totals.leads, 10); assert.equal(report.body.totals.messages, 5)
  assert.equal(report.body.totals.results, 15, '10 leads + 5 conversations'); assert.equal(report.body.totals.resultType, 'Mixed'); assert.equal(report.body.totals.costPerResult, 200)
  assert.deepEqual(report.body.daily.map((d) => d.spend), [1000, 2000])
  assert.equal(report.body.account.name, 'Voltrra'); assert.equal(report.body.showMoney, true); assert.equal(report.body.cplTarget, 250)
  assert.ok(meta.calls.some((c) => c.includes('date_preset=last_7d')))

  // Drill-down: ad sets of ticked campaigns; custom date range.
  const adsets = await call('owner@example.test', { action: 'metaReport', client: 'client-a', level: 'adset', since: '2026-12-01', until: '2026-12-07', campaignIds: ['1'] })
  assert.equal(adsets.status, 200, JSON.stringify(adsets.body))
  assert.deepEqual(adsets.body.rows.map((r) => r.id), ['11'])
  assert.ok(meta.calls.some((c) => c.includes('"since":"2026-12-01"') && c.includes('campaign.id')))
  assert.equal((await call('owner@example.test', { action: 'metaReport', client: 'client-a', since: '2026-12-09', until: '2026-12-01' })).status, 400)
  assert.equal((await call('owner@example.test', { action: 'metaReport', client: 'client-b' })).status, 400)

  // Client: own account only, no money unless shared.
  const asClient = await call('client@example.test', { action: 'metaReport', client: 'client-b' })
  assert.equal(asClient.status, 200)
  assert.equal(asClient.body.client.id, 'client-a', 'clients are always scoped to their own business')
  assert.equal(asClient.body.showMoney, false); assert.equal(asClient.body.totals.spend, undefined); assert.equal(asClient.body.rows[0].cpc, undefined); assert.equal(asClient.body.rows[0].budget, undefined)
  assert.equal(asClient.body.totals.leads, 10); assert.equal(asClient.body.cplTarget, undefined)
  const c = db.sql.prepare("SELECT version FROM records WHERE id='client-a'").get()
  assert.equal((await call('owner@example.test', { action: 'setClientMetaAccount', id: 'client-a', version: c.version, account: 'act_111', shareSpend: true })).status, 200)
  const shared = await call('client@example.test', { action: 'metaReport' })
  assert.equal(shared.body.showMoney, true); assert.equal(shared.body.totals.spend, 3000)
  db.sql.close()
})

test('auto-sync timer: runs only when due, never twice at once, admins control the interval', async () => {
  const meta = fakeMeta()
  const { db, env, call, add, rec } = workspace(meta)
  add('client-a', 'client', '', { status: 'Active', metaAdAccountId: 'act_111' })
  add('camp-a', 'campaign', 'client-a', { status: 'Active', metaCampaignId: '9001' })
  const { runDueMetaSync, readMetaSyncSettings } = await import('./meta-sync.mjs')

  // Default: every 60 minutes; the first tick runs straight away.
  const first = await call('owner@example.test', { action: 'metaSyncTick' })
  assert.equal(first.status, 200); assert.equal(first.body.ran, true); assert.equal(first.body.result.synced, 1)
  assert.equal(rec('camp-a').data.results, 60)
  const second = await call('owner@example.test', { action: 'metaSyncTick' })
  assert.equal(second.body.ran, false); assert.equal(second.body.reason, 'not-due')
  assert.equal((await call('owner@example.test')).body.meta.sync.intervalMinutes, 60)

  // Two triggers at the same moment: only one claims the run.
  const later = Date.now() + 61 * 60000
  const [a, b] = await Promise.all([runDueMetaSync(db, env, { now: later }), runDueMetaSync(db, env, { now: later })])
  assert.equal([a.ran, b.ran].filter(Boolean).length, 1)

  // Interval changes: admins only, valid values only; Off stops ticks; Sync now still works.
  assert.equal((await call('client@example.test', { action: 'metaSyncSettings', intervalMinutes: 30 })).status, 403)
  assert.equal((await call('owner@example.test', { action: 'metaSyncSettings', intervalMinutes: 7 })).status, 400)
  assert.equal((await call('owner@example.test', { action: 'metaSyncSettings', intervalMinutes: 0 })).status, 200)
  assert.equal((await runDueMetaSync(db, env, { now: later + 10 * 3600000 })).reason, 'off')
  const forced = await call('owner@example.test', { action: 'metaSyncNow' })
  assert.equal(forced.status, 200); assert.equal(forced.body.ran, true)
  assert.equal((await readMetaSyncSettings(db)).lastSource, 'manual')
  const clientTick = await call('client@example.test', { action: 'metaSyncTick' })
  assert.equal(clientTick.status, 200, 'an open client portal keeps results fresh too')
  assert.equal(clientTick.body.result, undefined); assert.equal(clientTick.body.status.lastResult, undefined)
  db.sql.close()
})
