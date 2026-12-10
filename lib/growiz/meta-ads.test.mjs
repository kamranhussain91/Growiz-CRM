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

test('insight rows: leads first, then messages, purchases; link clicks preferred', () => {
  assert.deepEqual(readInsightRow({ spend: '10.5', impressions: '100', reach: '80', clicks: '9', inline_link_clicks: '7', actions: [{ action_type: 'lead', value: '3' }] }), { spend: 10.5, impressions: 100, reach: 80, clicks: 7, results: 3, resultType: 'Leads', leads: 3, messages: 0, purchases: 0 })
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
  assert.equal((await call('client@example.test')).body.meta.connected, false)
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
  assert.equal(clientCamp.data.spend, undefined); assert.equal(clientCamp.data.metaCampaignId, undefined)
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
