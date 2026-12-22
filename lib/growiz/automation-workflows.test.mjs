// One acceptance test for each of the 26 workflows. The test name starts with the workflow id.
import assert from 'node:assert/strict'
import test from 'node:test'
import { world, pk, SECRET } from './automation-testkit.mjs'
import { sampleSource } from './automation-research.mjs'
import { plusDays, WORKFLOWS } from './automation-catalog.mjs'
import { ensureReportDrafts } from './portal.mjs'

const VOLTRRA = 'voltrra'
const START = pk('2027-01-06T06:00') // a Wednesday
async function voltrra(options = {}) {
  const w = await world({ now: START, ...options })
  w.client(VOLTRRA, 'Voltrra', { metaAdAccountId: 'act_1' }); w.member('am', 'account_manager', { brands: [VOLTRRA], name: 'Areeba' })
  w.profile(VOLTRRA, { qualifiedLabel: 'qualified dealer', adPlanMonthly: 120000, offer: 'Dealer price list on request' })
  return w
}

test('access-health: one incident per unresolved failure, closed when fixed', async () => {
  const w = await voltrra({ enable: ['access-health'] })
  w.member('fl', 'freelancer', { brands: [VOLTRRA], until: START + 2 * 864e5 })
  await w.step(START); await w.step(pk('2027-01-06T07:14')); assert.equal(w.jobs('access-health').filter((j) => j.state !== 'missed').length, 0)
  await w.step(pk('2027-01-06T07:15')); await w.step(pk('2027-01-07T07:15'))
  assert.deepEqual(w.issues('health:').map((i) => i.key).sort(), ['health:access:fl@sample.test', 'health:backup-old', 'health:scheduler'])
  w.run("INSERT INTO backup_runs(id,created_at,status,\"trigger\") VALUES('b',?,'completed','auto')", pk('2027-01-08T07:00')); w.run("INSERT OR REPLACE INTO workspace_settings(key,value) VALUES('scheduler_last_call',?)", String(pk('2027-01-08T07:10')))
  await w.step(pk('2027-01-08T07:15'))
  assert.deepEqual(w.issues('health:').map((i) => i.key), ['health:access:fl@sample.test'])
  assert.equal(w.get("SELECT access_until FROM members WHERE email='fl@sample.test'").access_until, START + 2 * 864e5, 'access is never changed')
})

test('sync-health: retrying a receipt leaves one snapshot and starts no sync', async () => {
  const w = await voltrra({ enable: ['sync-health'] }); await w.step(START)
  w.freshSource(VOLTRRA, START); w.record('c1', 'campaign', 'Dealers', VOLTRRA, { status: 'Active', metaCampaignId: '1', metaName: 'Dealers', leads: 40, metaSyncedAt: START })
  for (let i = 0; i < 12; i++) w.lead(VOLTRRA)
  await w.step(START + 60000); await w.step(START + 120000)
  w.run("UPDATE automation_jobs SET state='pending',attempts=0 WHERE workflow='sync-health'"); await w.step(START + 180000)
  assert.equal(w.get('SELECT COUNT(*) AS n FROM automation_snapshots').n, 1)
  assert.match(w.issues('sync-gap:')[0].detail, /Meta 40, CRM 12/); assert.equal(w.report.calls, 0)
  assert.equal(w.get('SELECT COUNT(*) AS n FROM capi_events').n, 0)
})

test('performance: zero qualified outcomes give an unavailable cost, and gaps suppress advice', async () => {
  const w = await voltrra({ enable: ['performance'] }); w.freshSource(VOLTRRA)
  w.report.rows = [{ id: '111111', name: 'Handover', campaignName: 'Dealers', spend: 12000 }, { id: '222222', name: 'Unboxing', campaignName: 'Dealers', spend: 12000 }]
  const at = pk('2027-01-04T12:00')
  for (let i = 0; i < 8; i++) w.lead(VOLTRRA, { adId: '111111', at }); for (let i = 0; i < 12; i++) w.lead(VOLTRRA, { adId: '222222', at })
  await w.step(START); await w.step(pk('2027-01-06T08:10'))
  let body = w.output(`performance:${VOLTRRA}:2027-01-05`).body
  assert.equal(body.facts.find((f) => f.id === 'cost').value, 'Unavailable'); assert.deepEqual(body.table.rows.map((r) => r[4]), ['Unavailable', 'Unavailable'])
  // The guide's worked example: 3 and 9 qualified from PKR 12,000 each.
  w.run("UPDATE client_leads SET stage='interested' WHERE id IN (SELECT id FROM client_leads WHERE ad_id='111111' LIMIT 3)"); w.run("UPDATE client_leads SET stage='interested' WHERE id IN (SELECT id FROM client_leads WHERE ad_id='222222' LIMIT 9)")
  w.freshSource(VOLTRRA, pk('2027-01-07T08:00')); await w.step(pk('2027-01-07T08:10'))
  body = w.output(`performance:${VOLTRRA}:2027-01-06`).body
  assert.deepEqual(body.table.rows.map((r) => [r[0], r[4]]), [['Unboxing', 'PKR 1,333'], ['Handover', 'PKR 4,000']])
  const proposal = w.outputs('performance').find((o) => o.status === 'pending'); assert.match(proposal.title, /Unboxing/)
  // Leads without an ad break the match: the cost disappears instead of being wrong.
  for (let i = 0; i < 6; i++) w.lead(VOLTRRA, { at })
  w.freshSource(VOLTRRA, pk('2027-01-08T08:00')); await w.step(pk('2027-01-08T08:10'))
  body = w.output(`performance:${VOLTRRA}:2027-01-07`).body
  assert.ok(body.table.rows.every((r) => r[4] === 'Unavailable')); assert.match(body.missing.join(), /6 of 26 leads/); assert.equal(w.issues('attribution:').length, 1)
  assert.ok(!JSON.stringify(w.all('SELECT * FROM automation_outputs')).includes(SECRET.name))
})

test('delivery-check: the same blocked item appears only once, and nothing is reassigned', async () => {
  const w = await voltrra({ enable: ['delivery-check'] })
  w.record('t1', 'task', 'Edit reel', VOLTRRA, { status: 'In review', dueDate: '2027-01-02' }, 'am@sample.test'); w.record('t2', 'task', 'Shoot', VOLTRRA, { status: 'Pending', dueDate: '2027-01-03' }); w.record('c1', 'creative', 'Banner', VOLTRRA, { status: 'Draft' })
  const before = JSON.stringify(w.all('SELECT * FROM records')); await w.step(START); await w.step(pk('2027-01-06T08:30')); await w.step(pk('2027-01-06T08:40'))
  const [out] = w.outputs('delivery-check'), ids = out.body.lists.flatMap((l) => l.rows.map((r) => r.id))
  assert.deepEqual(ids.sort(), ['c1', 't1', 't2']); assert.equal(w.outputs('delivery-check').length, 1); assert.equal(JSON.stringify(w.all('SELECT * FROM records')), before)
})

test('daily-brief: one dated brief per person, filtered to what they may see', async () => {
  const w = await voltrra({ enable: ['daily-brief', 'access-health'] }); w.client('other', 'Other Brand')
  w.member('ds', 'designer', { brands: ['other'] })
  w.record('t1', 'task', 'Voltrra reel', VOLTRRA, { status: 'Pending', dueDate: '2027-01-05' }, 'am@sample.test'); w.record('t2', 'task', 'Other banner', 'other', { status: 'Pending', dueDate: '2027-01-06' }, 'ds@sample.test')
  await w.step(START); await w.step(pk('2027-01-06T09:00')); await w.step(pk('2027-01-06T09:10'))
  const briefs = w.outputs('daily-brief'); assert.equal(briefs.length, 3); assert.ok(briefs.every((b) => b.revision === 1))
  const mine = (user) => JSON.stringify(briefs.find((b) => b.viewer === `${user}@sample.test`).body)
  assert.ok(mine('am').includes('Voltrra reel') && !mine('am').includes('Other banner')); assert.ok(mine('ds').includes('Other banner') && !mine('ds').includes('Voltrra')); assert.ok(!mine('ds').includes('backup'))
  assert.equal(briefs.find((b) => b.viewer === 'am@sample.test').body.next[0].id, 't1')
  assert.equal((await w.ok('am', { action: 'automationToday' })).brief.day, '2027-01-06')
})

test('close-day: carried work keeps its original task id', async () => {
  const w = await voltrra({ enable: ['close-day'] })
  w.record('t1', 'task', 'Unfinished', VOLTRRA, { status: 'In progress', dueDate: '2027-01-06' }, 'am@sample.test'); w.record('t2', 'task', 'Finished', VOLTRRA, { status: 'Complete', completedOn: '2027-01-06' })
  await w.step(START); await w.step(pk('2027-01-06T17:30'))
  const lists = w.output('close:2027-01-06').body.lists
  assert.equal(lists.find((l) => l.title === 'Carried to tomorrow').rows[0].id, 't1'); assert.equal(lists.find((l) => l.title === 'Completed').rows[0].id, 't2'); assert.equal(w.get("SELECT COUNT(*) AS n FROM records WHERE kind='task'").n, 2)
})

test('activate-brand: a duplicate activation makes one onboarding job; prospects are skipped', async () => {
  const w = await world({ now: START, enable: ['activate-brand'] }); await w.step(START)
  w.client('lead', 'Prospect', { status: 'Onboarding' }); w.client('new', 'New Brand'); await w.step(START + 60000); await w.step(START + 120000)
  w.patch('new', { notes: 'saved again' }); await w.step(START + 180000)
  assert.deepEqual(w.jobs('activate-brand').map((j) => j.scope), ['new']); assert.equal(w.get('SELECT stage FROM research_discovery').stage, 'needs_profile'); assert.match(w.issues('setup:new:profile')[0].detail, /products/)
  w.patch('new', { status: 'Paused' }); await w.step(START + 240000); w.patch('new', { status: 'Active' }); await w.step(START + 300000)
  assert.equal(w.jobs('activate-brand').length, 2, 'a real second activation is a new job'); assert.equal(w.get('SELECT COUNT(*) AS n FROM research_discovery').n, 1)
})

test('roster: resumes from its saved position; same names stay separate; pauses are kept', async () => {
  const w = await world({ now: START, enable: ['roster'] })
  for (let i = 0; i < 25; i++) w.client(`b${String(i).padStart(2, '0')}`, i < 2 ? 'Same Name' : `Brand ${i}`)
  w.run("INSERT INTO research_targets VALUES('b03',0,4,'{\"targets\":[]}','a person','x')")
  await w.step(START); assert.equal(w.get('SELECT COUNT(*) AS n FROM research_discovery').n, 20); assert.equal(JSON.parse(w.get("SELECT value FROM automation_state WHERE key='roster'").value).cursor, 'b19')
  await w.step(START + 600000); assert.equal(w.get('SELECT COUNT(*) AS n FROM research_discovery').n, 25); assert.equal(JSON.parse(w.get("SELECT value FROM automation_state WHERE key='roster'").value).done, true)
  assert.deepEqual({ ...w.get("SELECT enabled,version,actor FROM research_targets WHERE brand_id='b03'") }, { enabled: 0, version: 4, actor: 'a person' })
  w.profile('b00', {}); await w.step(START + 1200000); assert.equal(w.get("SELECT stage FROM research_discovery WHERE brand_id='b00'").stage, 'queued')
})

const ad = (libraryId, pageId, extra = {}) => ({ libraryId, pageId, name: `Page ${pageId}`, country: 'PK', status: 'active', start: '2026-10-01', hook: 'Solar inverter for dealers', copy: '', ...extra })
const source = (ads, complete = true) => ({ id: 'test', searchPages: async () => ({ complete, ads }), listActiveAds: async ({ pageIds }) => ({ complete, ads: ads.filter((item) => pageIds.includes(item.pageId)) }) })

test('discover: two relevant ads from the same verified Page qualify; weak evidence does not', async () => {
  const ads = [ad('900001', '100001'), ad('900002', '100001'), ad('900003', '100002'), ad('900004', '100003', { hook: 'We are hiring solar inverter staff' }), ad('900005', '100003', { hook: 'hiring solar inverter staff' }), ad('900006', '100004', { country: 'IN' }), ad('900007', '100004', { country: 'IN' }), ad('900008', '100005', { name: 'Voltrra Official' }), ad('900009', '100005', { name: 'Voltrra Official' })]
  const w = await voltrra({ enable: ['roster', 'discover'], env: { researchSource: source(ads) } }); await w.step(START); await w.step(START + 600000)
  assert.deepEqual(JSON.parse(w.get('SELECT config_json FROM research_targets').config_json).targets, [{ name: 'Page 100001', pageId: '100001' }])
  // Pakistan has no authorised source: blocked, one issue, no guess.
  const b = await voltrra({ enable: ['roster', 'discover'] }); await b.step(START); await b.step(START + 600000)
  assert.equal(b.jobs('discover')[0].state, 'blocked'); assert.equal(b.issues('research-blocked:PK').length, 1); assert.equal(b.get('SELECT COUNT(*) AS n FROM research_targets').n, 0)
})

const watch = (w, brand = VOLTRRA, enabled = 1, pages = ['100001']) => w.run('INSERT INTO research_targets VALUES(?,?,1,?,?,?)', brand, enabled, JSON.stringify({ targets: pages.map((pageId) => ({ name: `Page ${pageId}`, pageId })) }), 'person', 'x')
test('first-scan: a simultaneous Monday tick gives one scan for the brand and date; paused lists are skipped', async () => {
  const monday = pk('2027-01-11T09:00'), w = await voltrra({ enable: ['first-scan', 'weekly-scan'], env: { researchSource: source([ad('900001', '100001')]) } }); await w.step(START); watch(w); w.client('paused', 'Paused'); watch(w, 'paused', 0)
  w.run("INSERT INTO automation_events VALUES('research.watchlist_ready:voltrra:1','research.watchlist_ready','voltrra','',?,0)", monday); w.run("INSERT INTO automation_events VALUES('research.watchlist_ready:paused:1','research.watchlist_ready','paused','',?,0)", monday)
  await Promise.all([w.step(monday), w.step(monday)]); await w.step(monday + 600000)
  assert.deepEqual(w.all('SELECT brand_id,checked FROM research_scans').map((r) => ({ ...r })), [{ brand_id: VOLTRRA, checked: '2027-01-11' }])
})

test('weekly-scan: runs 09:00 to 11:50 only, takes turns, and a blocked source keeps earlier evidence', async () => {
  const w = await voltrra({ enable: ['weekly-scan'], env: { researchSource: source([ad('900001', '100001')]) } }); watch(w); w.client('second', 'Second'); watch(w, 'second'); await w.step(START)
  const slots = () => w.jobs('weekly-scan').filter((j) => j.state !== 'missed').length
  await w.step(pk('2027-01-11T08:59')); assert.equal(slots(), 0); await w.step(pk('2027-01-11T09:00')); assert.equal(slots(), 1); assert.equal(w.get('SELECT COUNT(*) AS n FROM research_scans').n, 1)
  await w.step(pk('2027-01-11T11:50')); assert.equal(slots(), 2); assert.equal(w.get('SELECT COUNT(*) AS n FROM research_scans').n, 2); await w.step(pk('2027-01-11T12:00')); assert.equal(slots(), 2)
  delete w.env.researchSource; await w.step(pk('2027-01-18T09:00'))
  const latest = w.get("SELECT coverage,returned FROM research_scans WHERE checked='2027-01-18'"); assert.deepEqual({ ...latest }, { coverage: 'blocked', returned: 0 }); assert.equal(w.get('SELECT COUNT(*) AS n FROM research_sightings').n, 2)
  const view = (await w.ok('owner', { action: 'automationCoverage' })).brands.find((x) => x.latest?.coverage === 'blocked'); assert.equal(view.top.length, 0, 'old ads are not shown as current'); assert.equal(view.history.length, 1); assert.equal(view.lastVerified, '2027-01-11')
})

test('rank-research: day five fails and day six passes; at most five; spend never guessed', async () => {
  const ads = Array.from({ length: 7 }, (_, i) => ad(`90000${i}`, '100001', { start: `2026-0${i + 1}-01` })); ads[6].spend = { basis: 'lifetime-disclosed', currency: 'USD', low: 100, high: 200, source: 'https://www.facebook.com/ads/library/?id=1' }; ads[5].spend = { basis: 'estimate', currency: 'USD', low: 5, high: 9, source: 'https://x.test' }
  const check = async (gap) => {
    const w = await voltrra({ enable: ['rank-research'], env: { researchSource: source(ads) } }); await w.step(START); watch(w)
    const { scanBrand } = await import('./automation-research.mjs'), brand = { id: VOLTRRA, name: 'Voltrra', data: { country: 'PK' } }
    for (const at of [START, START + gap * 864e5]) await w.db.batch((await scanBrand(w.db, w.env, brand, at)).writes)
    w.run("INSERT INTO automation_events VALUES('research.scan_saved:voltrra:x','research.scan_saved','voltrra','',1,0)"); await w.step(START + gap * 864e5 + 60000); return { w, body: w.outputs('rank-research')[0].body }
  }
  const five = await check(5), six = await check(6), rows = (body, title) => body.lists.find((l) => l.title.startsWith(title))?.rows || []
  assert.equal(rows(five.body, 'Repeats').length, 0); assert.equal(rows(six.body, 'Repeats').length, 7); assert.equal(six.w.get('SELECT COUNT(*) AS n FROM research_shortlist').n, 7)
  assert.deepEqual(rows(six.body, 'Longest').map((r) => r.id), ['900000', '900001', '900002', '900003', '900004']); assert.equal(rows(six.body, 'Spend').length, 1); assert.match(six.body.notice, /does not prove/)
})

test('research-recap: every brand has a status even when the source is down', async () => {
  const w = await voltrra({ enable: ['research-recap', 'weekly-scan'] }); w.client('x', 'No setup'); watch(w); await w.step(START); await w.step(pk('2027-01-11T09:00')); await w.step(pk('2027-01-11T12:10'))
  const rows = w.output('research-recap:2027-01-11').body.lists[0].rows; assert.deepEqual(rows.map((r) => [r.text, r.meta]), [['Voltrra', 'Blocked, earlier evidence kept'], ['No setup', 'Not enrolled yet']])
})

const PACKAGE = { name: 'Growth', updatedAt: 1, items: [{ id: 'p', type: 'posts', label: 'Posts', qty: 25 }, { id: 'r', type: 'reels', label: 'Reels', qty: 8 }, { id: 'c', type: 'custom', label: 'Blog', qty: 2 }] }
async function planned(options) {
  const w = await voltrra(options); w.patch(VOLTRRA, { package: PACKAGE }); await w.step(START); const plan = w.output(`plan:${VOLTRRA}:2027-01`); return { w, plan }
}
test('monthly-plan: replaying the period creates no extra posts or videos', async () => {
  const { w, plan } = await planned({ enable: ['monthly-plan'] }); assert.equal(plan.status, 'pending'); assert.equal(plan.body.apply.items.length, 33); assert.equal(w.get("SELECT COUNT(*) AS n FROM records WHERE kind='task'").n, 0, 'nothing exists before approval'); assert.equal(w.issues('plan-held:').length, 1)
  await w.ok('owner', { action: 'automationDecide', id: plan.id, revision: plan.revision, decision: 'approve' }); assert.equal(w.get("SELECT COUNT(*) AS n FROM records WHERE kind='task'").n, 33)
  w.patch(VOLTRRA, { package: { ...PACKAGE, updatedAt: 2 } }); await w.step(START + 600000); assert.match(w.jobs('monthly-plan').at(-1).summary, /Every fixed slot is planned/); assert.equal(w.get("SELECT COUNT(*) AS n FROM records WHERE kind='task'").n, 33)
  assert.equal((await w.call('owner', { action: 'automationDecide', id: plan.id, revision: plan.revision, decision: 'approve' })).status, 409)
})

test('intake: meeting edits update the same draft, and approval creates one task', async () => {
  const w = await voltrra({ enable: ['intake'] }); await w.step(START)
  const meeting = (title) => w.run("INSERT OR REPLACE INTO meetings(id,client_id,title,starts_at,action_items,created_by,created_at,updated_at) VALUES('m1',?,'Weekly call','2027-01-06T10:00',?,'owner@sample.test',1,?)", VOLTRRA, JSON.stringify([{ id: 'a1', title, assignee: 'am@sample.test', dueDate: '2027-01-09' }]), w.clock.now)
  meeting('Send price list'); await w.step(START + 60000); meeting('Send the new price list'); await w.step(START + 120000)
  const drafts = w.outputs('intake'); assert.equal(drafts.length, 1); assert.equal(drafts[0].revision, 2); assert.match(drafts[0].title, /new price list/)
  await w.ok('am', { action: 'automationDecide', id: drafts[0].id, revision: 2, decision: 'approve' }); await w.step(START + 180000)
  const task = w.get("SELECT * FROM records WHERE kind='task'"); assert.equal(task.assignee, 'am@sample.test'); assert.equal(w.get("SELECT COUNT(*) AS n FROM records WHERE kind='task'").n, 1); assert.equal(JSON.parse(w.get('SELECT action_items FROM meetings').action_items)[0].taskId, task.id)
  w.record('r1', 'task', 'Increase budget', VOLTRRA, { status: 'Pending', requestedByRole: 'client', requestType: 'Budget change', notes: 'Please raise it' }); await w.step(START + 240000)
  assert.match(w.output('intake:task:r1').body.notice, /budget/)
})

test('creative-tests: both briefs share audience, offer and call to action; an expired offer is held', async () => {
  const w = await voltrra({ enable: ['creative-tests'] }); await w.step(START); await w.step(pk('2027-01-11T13:00'))
  const [a, b] = w.outputs('creative-tests')[0].body.briefs; for (const key of ['audience', 'offer', 'cta', 'metric']) assert.equal(a[key], b[key]); assert.notEqual(a.hook, b.hook); assert.match(w.outputs('creative-tests')[0].body.missing[0], /hypotheses/)
  await w.step(pk('2027-01-11T13:10')); await w.ok('owner', { action: 'automationToday' });
  w.profile(VOLTRRA, { offer: 'Old', offerExpiry: '2027-01-12' }); await w.step(pk('2027-01-18T13:00')); assert.equal(w.jobs('creative-tests').at(-1).state, 'blocked'); assert.equal(w.outputs('creative-tests').length, 1)
})

test('calendar: every draft links to its own slot and needs a reviewer', async () => {
  const { w, plan } = await planned({ enable: ['monthly-plan', 'calendar'] }); await w.ok('owner', { action: 'automationDecide', id: plan.id, revision: plan.revision, decision: 'approve' }); await w.step(pk('2027-01-12T10:00'))
  const [draft] = w.outputs('calendar'), slots = draft.body.posts.map((p) => p.slot); assert.ok(slots.length > 3); assert.equal(new Set(slots).size, slots.length); assert.equal(draft.status, 'pending'); assert.ok(draft.body.posts.every((p) => p.date >= '2027-01-12' && p.date < '2027-01-19'))
  await w.ok('owner', { action: 'automationDecide', id: draft.id, revision: draft.revision, decision: 'approve' }); const posts = w.all("SELECT data FROM records WHERE kind='post'").map((r) => JSON.parse(r.data)); assert.equal(posts.length, slots.length); assert.ok(posts.every((p) => p.status === 'Draft'))
  assert.equal((await w.ok('owner', { action: 'automationRun', workflow: 'calendar', brand: VOLTRRA })).state === 'failed', false); assert.equal(w.get("SELECT COUNT(*) AS n FROM records WHERE kind='post'").n, slots.length)
})

test('review-loop: approving an outdated version fails', async () => {
  const w = await voltrra({ enable: ['review-loop'] }); await w.step(START)
  w.record('p1', 'post', 'Launch', VOLTRRA, { status: 'Waiting for approval', platform: 'Instagram', format: 'Image', caption: 'Best inverter, 50% off! Call 03001234567', publishDate: '2027-01-10' }); await w.step(START + 60000)
  const first = w.output('review:p1'); assert.equal(first.body.lists[0].rows.length, 3, JSON.stringify(first.body.lists))
  w.patch('p1', { comments: [{ text: 'hi' }] }); await w.step(START + 90000); assert.equal(w.output('review:p1').revision, 1, 'a comment is not a new version')
  await w.ok('am', { action: 'automationDecide', id: first.id, revision: 1, decision: 'approve' })
  w.patch('p1', { caption: 'Ask us about dealer prices' })
  assert.equal((await w.call('am', { action: 'automationDecide', id: first.id, revision: 1, decision: 'approve' })).status, 409)
  await w.step(START + 120000); const second = w.output('review:p1'); assert.equal(second.status, 'pending'); assert.equal(second.revision, 2)
  w.patch('p1', { caption: 'Changed again' }); const stale = await w.call('am', { action: 'automationDecide', id: second.id, revision: 2, decision: 'approve' }); assert.equal(stale.status, 409); assert.match(stale.data.error, /newer version/)
  assert.equal(JSON.parse(w.get("SELECT data FROM records WHERE id='p1'").data).status, 'Waiting for approval', 'nothing is published')
})

test('weekly-report: dated sources and totals that match the CRM', async () => {
  const w = await voltrra({ enable: ['weekly-report'] }); for (let i = 0; i < 9; i++) w.lead(VOLTRRA, { at: pk('2027-01-05T12:00'), stage: i < 4 ? 'interested' : 'new' }); w.lead(VOLTRRA, { at: pk('2027-01-08T15:00') })
  w.report.rows = [{ id: '1', name: 'A', campaignName: 'Dealers', spend: 9000 }]; w.report.currency = 'PKR'; await w.step(START); await w.step(pk('2027-01-08T16:00'))
  const { body, status } = w.outputs('weekly-report')[0], value = (id) => body.facts.find((f) => f.id === id).value; assert.equal(value('period'), '2027-01-01 to 2027-01-07'); assert.equal(value('leads'), 9, 'today is not a complete day'); assert.equal(value('qualified'), 4); assert.equal(value('spend'), 'PKR 9,000'); assert.ok(body.evidence.every((e) => e.at === '2027-01-07')); assert.equal(status, 'pending'); assert.ok(!/margin|profit/i.test(JSON.stringify(body)))
})

test('monthly-report: mismatched totals hold the draft and show the difference', async () => {
  const w = await voltrra({ enable: ['monthly-report'], now: pk('2027-01-31T12:00') }); for (let i = 0; i < 5; i++) w.lead(VOLTRRA, { at: pk('2027-01-15T12:00') }); await w.step(pk('2027-01-31T12:00'))
  const at = pk('2027-02-01T10:00'); await ensureReportDrafts(w.db, w.env, {}, at - 3600000); w.lead(VOLTRRA, { at: pk('2027-01-20T12:00') }); await w.step(at)
  let out = w.output(`monthly:${VOLTRRA}:2027-01`); assert.equal(out.body.held, true); assert.deepEqual(out.body.table.rows[0], ['Leads', 5, 6, 1]); assert.equal(out.status, 'info'); assert.equal(w.issues('report-variance:').length, 1)
  w.run("DELETE FROM records WHERE kind='report'"); await ensureReportDrafts(w.db, w.env, {}, at); await w.ok('owner', { action: 'automationRun', workflow: 'monthly-report', brand: VOLTRRA })
  out = w.output(`monthly:${VOLTRRA}:2027-01`); assert.equal(out.status, 'pending'); assert.equal(w.issues('report-variance:').length, 0); assert.equal(w.get("SELECT COUNT(*) AS n FROM records WHERE kind='report' AND json_extract(data,'$.status')='Sent'").n, 0)
})

test('prospect-review: opted-out, duplicate and existing contacts are left out', async () => {
  const w = await voltrra({ enable: ['prospect-review'] }); w.client('growiz-agency', 'Growiz Media', { status: 'Internal' }); w.patch(VOLTRRA, { phone: '0300 1111111' }); const g = (name, phone, extra = {}) => w.lead('growiz-agency', { name, phone, email: '', ...extra })
  g('Good One', '923005550001'); g('Same Phone', '03005550001'); const out = g('Opted Out', '923005550002'); g('Suppressed', '923005550003'); g('Existing Client', '923001111111'); g('Closed', '923005550004', { stage: 'lost' }); w.lead(VOLTRRA, { name: 'Client Lead', phone: '923005550009' })
  w.run("INSERT INTO client_lead_optouts VALUES('growiz-agency',?,'',1)", out); await w.ok('owner', { action: 'automationSuppress', contact: '+92 300 5550003' }); await w.step(START); await w.step(pk('2027-01-06T10:00'))
  const names = w.output('prospects').body.lists[0].rows.map((r) => r.text); assert.equal(names.length, 1); assert.ok(['Good One', 'Same Phone'].includes(names[0]))
})

test('inbound: the agency owner cannot retrieve the contact or answers', async () => {
  const w = await voltrra({ enable: ['inbound'] }); w.member('boss', 'client', { client: VOLTRRA }); w.run("INSERT INTO workspace_settings(key,value) VALUES('terms_accepted:boss@sample.test','{}')"); await w.step(START)
  const id = w.lead(VOLTRRA, { created: START + 30000, at: START + 30000 }); await w.step(START + 60000)
  const mine = await w.ok('boss', { action: 'salesQueueList' }); assert.equal(mine.items[0].lead, id); assert.equal(mine.items[0].name, SECRET.name); assert.match(mine.items[0].prompt, /dealer or installer/)
  for (const user of ['owner', 'am']) assert.equal((await w.call(user, { action: 'salesQueueList' })).status, 403)
  const seen = []; for (const action of ['automationToday', 'automationAgents', 'automationReviews', 'automationActivity', 'automationCoverage']) seen.push(JSON.stringify(await w.ok('owner', { action })))
  const stored = JSON.stringify(['automation_jobs', 'automation_events', 'automation_outputs', 'automation_issues', 'automation_state', 'automation_charges'].map((table) => w.all(`SELECT * FROM ${table}`)))
  for (const value of Object.values(SECRET)) assert.ok(!seen.join().includes(value) && !stored.includes(value), value)
})

test('follow-ups: reminders stop on opt-out, a stage change or a closed lead, and nothing is sent', async () => {
  const w = await voltrra({ enable: ['follow-ups'] }); w.member('boss', 'client', { client: VOLTRRA }); const ids = ['a', 'b', 'c', 'd'].map((id) => w.lead(VOLTRRA, { id, followUp: '2027-01-06', stage: 'contacted' })); w.lead(VOLTRRA, { id: 'later', followUp: '2027-01-20' }); w.lead(VOLTRRA, { id: 'closed', followUp: '2027-01-02', stage: 'lost' })
  const sent = []; w.env.sendEmail = async (m) => { sent.push(m) }; await w.step(START); await w.step(pk('2027-01-06T11:00')); await w.step(pk('2027-01-06T11:10'))
  let items = (await w.ok('boss', { action: 'salesQueueList' })).items; assert.deepEqual(items.map((i) => i.lead).sort(), ids)
  await w.ok('boss', { action: 'salesQueueDone', id: items.find((i) => i.lead === 'a').id, optOut: true }); w.run("UPDATE client_leads SET stage='interested' WHERE id='b'"); w.run("UPDATE client_leads SET stage='junk' WHERE id='c'")
  assert.deepEqual((await w.ok('boss', { action: 'salesQueueList' })).items.map((i) => i.lead), ['d']); await w.step(pk('2027-01-07T11:00')); assert.ok(!(await w.ok('boss', { action: 'salesQueueList' })).items.some((i) => ['a', 'c'].includes(i.lead))); assert.equal(sent.length, 0)
})

test('pipeline: a converted deal leaves the list and stays linked to one client', async () => {
  const w = await voltrra({ enable: ['pipeline'] }); await w.ok('owner', { action: 'leadsList', pipeline: 'agency' }); const id = w.lead('growiz-agency', { name: 'Trial Co', stage: 'contacted' }); w.lead('growiz-agency', { name: 'Fresh Co' }); w.run("INSERT INTO agency_deals(lead_id,trial_start,trial_end) VALUES(?,'2026-12-28','2027-01-04')", id)
  await w.step(START); await w.step(pk('2027-01-06T11:15')); let rows = w.output('pipeline:2027-01-06').body.lists[0].rows; assert.match(rows[0].meta, /trial has ended/); assert.equal(rows.length, 2); assert.equal(w.get('SELECT trial_end FROM agency_deals').trial_end, '2027-01-04')
  await w.ok('owner', { action: 'agencyConvert', id, lead: id, leadId: id, monthlyFee: 50000 }); await w.step(pk('2027-01-07T11:15')); rows = w.output('pipeline:2027-01-07').body.lists[0].rows; assert.deepEqual(rows.map((r) => r.text), ['Fresh Co']); assert.equal(w.get("SELECT COUNT(*) AS n FROM records WHERE kind='client' AND json_extract(data,'$.agencyLeadId')=?", id).n, 1)
})

test('finance-review: paid invoices disappear and currencies stay separate', async () => {
  const w = await voltrra({ enable: ['finance-review'] }); const inv = (id, amount, currency) => w.record(id, 'invoice', id, VOLTRRA, { status: 'Pending', number: id, amount, currency, due: '2027-01-01' }); inv('INV-1', 60000, 'PKR'); inv('INV-2', 300, 'USD'); inv('INV-3', 40000, 'PKR'); w.record('pay', 'payment', 'p', VOLTRRA, { invoice: 'INV-3', amount: 15000 })
  await w.step(START); await w.step(pk('2027-01-06T15:00')); let out = w.output('finance'); assert.deepEqual(out.body.facts.map((f) => f.value).sort(), ['PKR 85,000', 'USD 300']); assert.equal((await w.call('am', { action: 'automationReviews' })).data.items.length, 0, 'finance is for owner and admins')
  w.record('pay2', 'payment', 'p2', VOLTRRA, { invoice: 'INV-1', amount: 60000 }); const ledger = w.get('SELECT COUNT(*) AS n FROM finance_transactions').n; await w.step(pk('2027-01-07T15:00')); out = w.output('finance'); assert.ok(!JSON.stringify(out.body).includes('INV-1')); assert.equal(w.get('SELECT COUNT(*) AS n FROM finance_transactions').n, ledger)
})

test('handover: a job already running checks the client again before saving', async () => {
  const w = await voltrra({ enable: ['delivery-check', 'handover', 'monthly-plan'] }); w.patch(VOLTRRA, { package: PACKAGE }); w.record('t1', 'task', 'Open work', VOLTRRA, { status: 'Pending', dueDate: '2027-01-01' }); w.record('i1', 'invoice', 'Jan', VOLTRRA, { status: 'Pending', amount: 100, due: '2027-01-01' }); await w.step(START)
  let hit = false; w.runtime.beforeSave = async (job) => { if (job.workflow === 'delivery-check' && !hit) { hit = true; w.patch(VOLTRRA, { status: 'Closed' }) } }
  await w.step(pk('2027-01-06T08:30')); assert.equal(hit, true); assert.equal(w.outputs('delivery-check').length, 0); assert.equal(w.jobs('delivery-check').at(-1).state, 'cancelled')
  const members = JSON.stringify(w.all('SELECT * FROM members')); await w.step(pk('2027-01-06T08:40')); const [a, b] = w.outputs('handover').sort((x) => (x.area === 'ops' ? -1 : 1)); assert.match(a.body.summary, /1 open task/); assert.equal(b.area, 'finance'); assert.equal(w.output(`plan:${VOLTRRA}:2027-01`).status, 'cancelled'); assert.equal(JSON.stringify(w.all('SELECT * FROM members')), members); assert.ok(w.get("SELECT 1 FROM records WHERE id='t1'"))
})

test('coverage: every workflow in the catalogue has an acceptance test above', async () => {
  const { readFileSync } = await import('node:fs'), source2 = readFileSync(new URL(import.meta.url), 'utf8')
  assert.deepEqual(WORKFLOWS.map((item) => item.id).filter((id) => !source2.includes(`test('${id}:`)), []); assert.equal(WORKFLOWS.length, 26); assert.ok(sampleSource().simulated); assert.equal(plusDays('2027-02-28', 1), '2027-03-01')
})
