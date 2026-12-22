// The automation queue: works out what is due, runs each job once, and saves results together or not at all.
// Nothing here sends, publishes, pays or changes an ad. Handlers only read the CRM and return drafts to review.
import { createHash } from 'node:crypto'
import { AGENCY_CLIENT_ID } from './leads.mjs'
import { DAY, MINUTE, occurrence, pktDate, pktInstant, pktMonth, previousOccurrence, WORKFLOWS, workflowById } from './automation-catalog.mjs'

export const LEASE_MS = 180000
export const MAX_ATTEMPTS = 3
const RETRY_MINUTES = [5, 30]
const REPLACES = new Set(['creative-tests', 'calendar', 'weekly-report'])
export const parse = (value, fallback = {}) => { try { return JSON.parse(value) ?? fallback } catch { return fallback } }
export const rowOut = (row) => row ? { ...row, version: Number(row.version), data: parse(row.data) } : null
export const fingerprint = (value) => createHash('sha1').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, 16)
/** A missing connection or input. The job stops cleanly, is shown as blocked and is not retried in a loop. */
export class Blocked extends Error { constructor(message, issue) { super(message); this.issue = issue } }

const ACTIVE = "COALESCE(json_extract(data,'$.status'),'Active')='Active'"

// ---------- Settings and pauses ----------
// ('*','*') = global pause · ('*', workflow) = switched on · (brand,'*') = brand pause · (brand, workflow) = paused for one brand
export async function loadSettings(db) {
  const rows = (await db.prepare('SELECT * FROM automation_settings').bind().all()).results
  return new Map(rows.map((row) => [`${row.scope}|${row.workflow}`, { ...row, enabled: Number(row.enabled) === 1, revision: Number(row.revision) }]))
}
export function effective(settings, workflow, brand = '') {
  if (settings.get('*|*')?.enabled === false) return { on: false, why: 'Everything is paused' }
  if (!settings.get(`*|${workflow}`)?.enabled) return { on: false, why: 'Switched off' }
  if (brand && settings.get(`${brand}|*`)?.enabled === false) return { on: false, why: 'Brand paused' }
  if (brand && settings.get(`${brand}|${workflow}`)?.enabled === false) return { on: false, why: 'Paused for this brand' }
  return { on: true, why: '' }
}
export async function activeBrands(db) {
  return (await db.prepare(`SELECT * FROM records WHERE kind='client' AND id<>? AND ${ACTIVE} ORDER BY id`).bind(AGENCY_CLIENT_ID).all()).results.map(rowOut)
}
export async function brandActive(db, id) {
  return Boolean(await db.prepare(`SELECT 1 FROM records WHERE id=? AND kind='client' AND id<>? AND ${ACTIVE}`).bind(id, AGENCY_CLIENT_ID).first())
}

// ---------- State and events ----------
export async function getState(db, key) { return parse((await db.prepare('SELECT value FROM automation_state WHERE key=?').bind(key).first())?.value, null) }
export const putState = (db, key, value) => db.prepare('INSERT INTO automation_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, JSON.stringify(value))
export const eventWrite = (db, { name, subject, key, ref = '' }, now) => db.prepare('INSERT INTO automation_events(id,name,subject,ref,occurred_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(`${name}:${subject}:${key}`, name, subject, String(ref), now)

/** What a reviewer would see in a creative or post. A comment does not change it; new copy, files or dates do. */
export const contentFingerprint = (record) => fingerprint([record.name, record.data.caption || record.data.notes || '', record.data.hashtags || '', record.data.url || '', record.data.publishDate || '', record.data.format || '', (record.data.attachments || record.data.media || []).map((file) => file.id || file.name || file.pathname)])

/**
 * Finds changes since the last tick by comparing the CRM with a saved snapshot. Because it reads committed records,
 * a crash or a restore can delay an event but never lose or double it, and no existing save path had to change.
 * Only record ids are stored: never names, phone numbers or lead text.
 */
export async function detectEvents(db, now) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const first = !await getState(db, 'initialised')
  // While a workflow is off or a brand is paused, its triggers are left alone, so they are picked up when it is switched back on.
  const settings = await loadSettings(db)
  const wants = (name, brand) => WORKFLOWS.some((workflow) => workflow.trigger.name === name && effective(settings, workflow.id, brand).on)
  const states = new Map((await q("SELECT key,value FROM automation_state WHERE key LIKE 'brand:%' OR key LIKE 'sync:%' OR key LIKE 'period:%'").all()).results.map((row) => [row.key, parse(row.value, null)]))
  const events = [], writes = []
  const emit = (name, subject, key, ref) => events.push({ name, subject, key, ref })
  const clients = (await q("SELECT id,data FROM records WHERE kind='client' AND id<>?", AGENCY_CLIENT_ID).all()).results.map((row) => ({ id: row.id, data: parse(row.data) }))
  const alive = new Set(clients.map((client) => client.id)), active = new Set()
  for (const client of clients) {
    const on = (client.data.status || 'Active') === 'Active', before = states.get(`brand:${client.id}`)
    if (on) active.add(client.id)
    if (before?.on === on || (on && !first && !wants('client.activated', client.id))) continue
    const n = Number(before?.n || 0) + 1
    writes.push(putState(db, `brand:${client.id}`, { on, n }))
    // Brands already in the CRM on the first tick are enrolled by the roster, so they are not announced as new.
    if (on && !first) emit('client.activated', client.id, n)
    if (!on && before?.on) emit('client.deactivated', client.id, n)
  }
  for (const [key, value] of states) if (key.startsWith('brand:') && value?.on && !alive.has(key.slice(6))) { writes.push(putState(db, key, { on: false, n: value.n + 1 })); emit('client.deactivated', key.slice(6), value.n + 1) }
  // Package month: once per brand and month, and again if the package itself is edited.
  const month = pktMonth(now)
  for (const client of clients) {
    if (!active.has(client.id) || !client.data.package?.items?.length || !wants('package.period_opened', client.id)) continue
    const key = `${month}:${client.data.package.updatedAt || 0}`
    if (states.get(`period:${client.id}`) !== key) { writes.push(putState(db, `period:${client.id}`, key)); emit('package.period_opened', client.id, key, month) }
  }
  // Sync receipts from the existing 10-minute job: at most one check per brand and hour.
  const receipts = (await q("SELECT client,MAX(at) AS at FROM (SELECT client,COALESCE(json_extract(data,'$.metaSyncedAt'),0) AS at FROM records WHERE kind='campaign' UNION ALL SELECT client,last_synced_at FROM lead_sources) GROUP BY client").all()).results
  for (const row of receipts) {
    const hour = Math.floor(Number(row.at) / 3600000)
    if (!hour || !active.has(row.client) || !wants('sync.completed', row.client) || states.get(`sync:${row.client}`) === hour) continue
    writes.push(putState(db, `sync:${row.client}`, hour)); emit('sync.completed', row.client, hour, String(row.at))
  }
  // Client requests waiting for a person, and meeting actions that are not tasks yet.
  const cursor = Number(await getState(db, 'cursor') ?? now)
  const requests = (await q("SELECT id,client,data FROM records WHERE kind='task' AND assignee='' AND json_extract(data,'$.requestedByRole')='client' AND COALESCE(json_extract(data,'$.status'),'Pending')='Pending' LIMIT 300").all()).results
  for (const row of requests) { const data = parse(row.data); if (active.has(row.client) && wants('work.requested', row.client)) emit('work.requested', row.client, `task:${row.id}:${fingerprint([data.notes, data.dueDate, data.requestType])}`, `task:${row.id}`) }
  const meetings = first ? [] : (await q('SELECT id,client_id,action_items,updated_at FROM meetings WHERE updated_at>=? LIMIT 200', cursor - MINUTE).all()).results
  for (const row of meetings) for (const item of parse(row.action_items, [])) if (item?.id && !item.taskId && active.has(row.client_id) && wants('work.requested', row.client_id)) emit('work.requested', row.client_id, `meeting:${row.id}:${item.id}:${fingerprint([item.title, item.assignee, item.dueDate])}`, `meeting:${row.id}:${item.id}`)
  // Creatives and posts waiting for review.
  const creatives = (await q("SELECT id,kind,name,client,data FROM records WHERE (kind IN ('creative','asset') AND json_extract(data,'$.status')='In review') OR (kind='post' AND json_extract(data,'$.status')='Waiting for approval') LIMIT 500").all()).results.map(rowOut)
  for (const row of creatives) if (active.has(row.client) && wants('creative.revised', row.client)) emit('creative.revised', row.client, `${row.id}:${contentFingerprint(row)}`, row.id)
  // New leads in a client's own pipeline: the id only.
  if (!first) for (const row of (await q('SELECT id,client FROM client_leads WHERE client<>? AND created_at>=? LIMIT 500', AGENCY_CLIENT_ID, cursor - MINUTE).all()).results) if (active.has(row.client)) emit('client.lead_received', row.client, row.id, row.id)
  // Brands whose competitor search is due.
  for (const row of (await q("SELECT brand_id,due,attempts FROM research_discovery WHERE stage IN ('queued','retry','needs_profile','no_match','blocked') AND due<=? LIMIT 50", now).all()).results) if (active.has(row.brand_id) && wants('research.discovery_due', row.brand_id)) emit('research.discovery_due', row.brand_id, `${row.due}:${row.attempts}`)

  // Skip events that already exist, so a quiet tick writes nothing.
  const ids = events.map((event) => `${event.name}:${event.subject}:${event.key}`), known = new Set()
  for (let i = 0; i < ids.length; i += 200) { const chunk = ids.slice(i, i + 200); for (const row of (await q(`SELECT id FROM automation_events WHERE id IN (${chunk.map(() => '?').join(',')})`, ...chunk).all()).results) known.add(row.id) }
  const fresh = events.filter((_, index) => !known.has(ids[index]))
  writes.push(...fresh.map((event) => eventWrite(db, event, now)), putState(db, 'cursor', now))
  if (first) writes.push(putState(db, 'initialised', now))
  for (let i = 0; i < writes.length; i += 200) await db.batch(writes.slice(i, i + 200))
  return fresh.length
}

// ---------- Queue ----------
export const jobWrite = (db, { workflow, scope = '', key, ref = '', at, source = 'schedule', state = 'pending', summary = '' }, now) => db.prepare(`INSERT INTO automation_jobs(id,run_key,workflow,scope,ref,scheduled_for,state,next_try,summary,source,created_at,ended_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(run_key) DO NOTHING`)
  .bind(crypto.randomUUID(), `${workflow}:${scope}:${key}`, workflow, scope, String(ref), at, state, at, summary, source, now, state === 'pending' ? 0 : now)
const fansOut = (workflow) => ['brand', 'client'].includes(workflow.scope)

export async function enqueueDue(db, now) {
  const settings = await loadSettings(db), brands = await activeBrands(db), wanted = []
  for (const workflow of WORKFLOWS) {
    if (workflow.trigger.kind === 'event') continue
    const setting = settings.get(`*|${workflow.id}`)
    if (!setting?.enabled || settings.get('*|*')?.enabled === false) continue
    const due = occurrence(workflow.trigger, now), missed = previousOccurrence(workflow.trigger, now)
    for (const scope of fansOut(workflow) ? brands.map((brand) => brand.id) : ['']) {
      if (!effective(settings, workflow.id, scope).on) continue
      if (due) wanted.push({ workflow: workflow.id, scope, key: due.key, at: due.at })
      // A period the scheduler slept through is recorded as missed. It is never run late with today's numbers.
      if (missed && Number(setting.updated_at) < missed.at) wanted.push({ workflow: workflow.id, scope, key: missed.key, at: missed.at, state: 'missed', summary: 'The scheduler did not run in this period.' })
    }
  }
  const keys = wanted.map((job) => `${job.workflow}:${job.scope}:${job.key}`), known = new Set()
  for (let i = 0; i < keys.length; i += 200) { const chunk = keys.slice(i, i + 200); for (const row of (await db.prepare(`SELECT run_key FROM automation_jobs WHERE run_key IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all()).results) known.add(row.run_key) }
  const writes = wanted.filter((_, index) => !known.has(keys[index])).map((job) => jobWrite(db, job, now))
  for (let i = 0; i < writes.length; i += 200) await db.batch(writes.slice(i, i + 200))
  return writes.length
}
export async function enqueueEvents(db, now) {
  const settings = await loadSettings(db)
  const rows = (await db.prepare('SELECT * FROM automation_events WHERE processed_at=0 ORDER BY occurred_at,id LIMIT 300').bind().all()).results
  const writes = []
  for (const event of rows) {
    for (const workflow of WORKFLOWS) if (workflow.trigger.name === event.name && effective(settings, workflow.id, event.subject).on) writes.push(jobWrite(db, { workflow: workflow.id, scope: event.subject, key: `event:${event.id}`, ref: event.ref, at: Number(event.occurred_at), source: 'event' }, now))
    // Leaving clients stop at once, whether or not the handover workflow is switched on.
    if (event.name === 'client.deactivated') writes.push(...stopBrandWrites(db, event.subject, now))
    writes.push(db.prepare('UPDATE automation_events SET processed_at=? WHERE id=?').bind(now, event.id))
  }
  for (let i = 0; i < writes.length; i += 200) await db.batch(writes.slice(i, i + 200))
  return rows.length
}
export const stopBrandWrites = (db, brand, now) => [
  db.prepare("UPDATE automation_jobs SET state='cancelled',summary='The client is no longer active.',ended_at=? WHERE scope=? AND workflow<>'handover' AND state IN ('pending','retry_due')").bind(now, brand),
  db.prepare("UPDATE automation_outputs SET status='cancelled',reason='The client is no longer active.',updated_at=? WHERE scope=? AND workflow<>'handover' AND status IN ('pending','changes')").bind(now, brand),
  db.prepare("UPDATE client_sales_queue SET status='cancelled',updated_at=? WHERE client=? AND status='open'").bind(now, brand),
]

async function claim(db, now) {
  await db.prepare("UPDATE automation_jobs SET state='failed',error='The job stopped three times without finishing.',ended_at=?,lease='' WHERE state='leased' AND lease_until<? AND attempts>=?").bind(now, now, MAX_ATTEMPTS).run()
  const lease = crypto.randomUUID()
  const next = await db.prepare("SELECT id FROM automation_jobs WHERE attempts<? AND ((state IN ('pending','retry_due') AND next_try<=?) OR (state='leased' AND lease_until<?)) ORDER BY scheduled_for,created_at LIMIT 1").bind(MAX_ATTEMPTS, now, now).first()
  if (!next) return null
  const taken = await db.prepare("UPDATE automation_jobs SET state='leased',lease=?,lease_until=?,attempts=attempts+1,started_at=? WHERE id=? AND attempts<? AND ((state IN ('pending','retry_due') AND next_try<=?) OR (state='leased' AND lease_until<?))").bind(lease, now + LEASE_MS, now, next.id, MAX_ATTEMPTS, now, now).run()
  if (!taken.meta?.changes) return { retry: true }
  return { ...await db.prepare('SELECT * FROM automation_jobs WHERE id=?').bind(next.id).first(), lease }
}
const finish = (db, job, state, { summary = '', error = '', nextTry = 0 }, now) => db.prepare("UPDATE automation_jobs SET state=?,summary=?,error=?,next_try=?,ended_at=?,lease='' WHERE id=? AND lease=? AND state='leased'").bind(state, String(summary).slice(0, 400), String(error).slice(0, 300), nextTry, state === 'retry_due' ? 0 : now, job.id, job.lease)

/** Keeps the message useful but never lets contact details into the run history. */
export const cleanError = (error) => String(error?.message || 'Unexpected problem').replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]').replace(/\+?\d[\d\s().-]{8,}\d/g, '[number]').replace(/(token|key|secret|bearer)\S*\s*\S+/gi, '[removed]').slice(0, 240)

export function outputWrite(db, job, output, now) {
  const body = JSON.stringify(output.body), review = output.review === true
  // Same content = nothing changes. New content while waiting = a new revision. A decided item only reopens when the source itself changed.
  return db.prepare(`INSERT INTO automation_outputs(id,dedupe_key,workflow,job,scope,area,viewer,day,title,body,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(dedupe_key) DO UPDATE SET title=excluded.title,body=excluded.body,job=excluded.job,revision=automation_outputs.revision+1,status=excluded.status,decided_by='',decided_at=0,decided_revision=0,reason='',updated_at=excluded.updated_at
    WHERE (automation_outputs.body<>excluded.body OR automation_outputs.title<>excluded.title) AND (automation_outputs.status IN ('info','pending','changes') OR ?=1)`)
    .bind(crypto.randomUUID(), output.key, job.workflow, job.id, output.scope ?? job.scope, output.area || workflowById.get(job.workflow).area, output.viewer || '', output.day || pktDate(now), String(output.title).slice(0, 200), body, review ? 'pending' : 'info', now, now, output.reopen ? 1 : 0)
}
export function issueWrite(db, job, issue, now) {
  return db.prepare(`INSERT INTO automation_issues(key,workflow,scope,area,title,detail,owner,severity,route,status,first_seen,last_seen) VALUES(?,?,?,?,?,?,?,?,?,'open',?,?)
    ON CONFLICT(key) DO UPDATE SET title=excluded.title,detail=excluded.detail,owner=excluded.owner,severity=excluded.severity,route=excluded.route,last_seen=excluded.last_seen,resolved_at=0,first_seen=CASE WHEN automation_issues.status='resolved' THEN excluded.first_seen ELSE automation_issues.first_seen END,status='open'`)
    .bind(issue.key, job.workflow, issue.scope ?? job.scope, issue.area || workflowById.get(job.workflow).area, String(issue.title).slice(0, 200), String(issue.detail || '').slice(0, 500), issue.owner || 'Owner / admin', issue.severity || 'normal', issue.route || '', now, now)
}

export async function runJob(ctx, job) {
  const { db, now, handlers } = ctx, workflow = workflowById.get(job.workflow)
  const settings = await loadSettings(db), state = effective(settings, job.workflow, job.scope)
  if (!workflow || !state.on) { await finish(db, job, 'cancelled', { summary: state.why || 'Unknown workflow' }, now).run(); return 'cancelled' }
  const needsActive = Boolean(job.scope) && job.workflow !== 'handover'
  if (needsActive && !await brandActive(db, job.scope)) { await finish(db, job, 'cancelled', { summary: 'The client is no longer active.' }, now).run(); return 'cancelled' }
  try {
    const result = await handlers[job.workflow]({ ...ctx, job, workflow, settings, q: (sql, ...args) => db.prepare(sql).bind(...args) })
    if (ctx.beforeSave) await ctx.beforeSave(job) // test hook: something changes while the job is running
    const again = effective(await loadSettings(db), job.workflow, job.scope)
    if (!again.on) { await finish(db, job, 'cancelled', { summary: again.why }, now).run(); return 'cancelled' }
    const issues = result.issues || [], outputs = result.outputs || []
    const writes = [
      // Guard: if this lease was lost or the client was deactivated meanwhile, the NOT NULL rule rejects the whole batch.
      db.prepare(`UPDATE automation_jobs SET state=CASE WHEN lease=? AND state='leased' AND (?=0 OR EXISTS(SELECT 1 FROM records WHERE id=automation_jobs.scope AND kind='client' AND ${ACTIVE})) THEN state ELSE NULL END WHERE id=?`).bind(job.lease, needsActive ? 1 : 0, job.id),
      ...(result.writes || []),
      // This week's draft replaces last week's undecided one, so old suggestions never pile up.
      ...(REPLACES.has(job.workflow) ? outputs.filter((output) => output.review).map((output) => db.prepare("UPDATE automation_outputs SET status='cancelled',reason='Replaced by a newer draft.',updated_at=? WHERE workflow=? AND scope=? AND dedupe_key<>? AND status IN ('pending','changes')").bind(now, job.workflow, job.scope, output.key)) : []),
      ...outputs.map((output) => outputWrite(db, job, output, now)),
      ...issues.map((issue) => issueWrite(db, job, issue, now)),
      ...(result.events || []).map((event) => eventWrite(db, event, now)),
    ]
    // Problems this workflow watches that are no longer present are closed automatically.
    const recovered = result.state === 'blocked' ? [] : [`failed:${job.workflow}:${job.scope}`, `blocked:${job.workflow}:${job.scope}`]
    for (const prefix of [...(result.watches || []), ...recovered]) {
      const keep = issues.map((issue) => issue.key).filter((key) => key.startsWith(prefix))
      writes.push(db.prepare(`UPDATE automation_issues SET status='resolved',resolved_at=? WHERE status='open' AND substr(key,1,?)=?${keep.length ? ` AND key NOT IN (${keep.map(() => '?').join(',')})` : ''}`).bind(now, prefix.length, prefix, ...keep))
    }
    const ending = result.state || (outputs.some((output) => output.review) ? 'waiting_review' : 'succeeded')
    writes.push(finish(db, job, ending, { summary: result.summary }, now))
    await db.batch(writes)
    return ending
  } catch (error) {
    if (needsActive && !await brandActive(db, job.scope)) { await finish(db, job, 'cancelled', { summary: 'The client is no longer active.' }, now).run(); return 'cancelled' }
    if (error instanceof Blocked) {
      await db.batch([issueWrite(db, job, { key: `blocked:${job.workflow}:${job.scope}`, title: `${workflow.title} is blocked`, detail: error.message, ...error.issue }, now), finish(db, job, 'blocked', { summary: error.message }, now)])
      return 'blocked'
    }
    const attempt = Number(job.attempts), last = attempt >= MAX_ATTEMPTS
    const jitter = ctx.jitter ?? Math.floor(Math.random() * 60000)
    await finish(db, job, last ? 'failed' : 'retry_due', { error: cleanError(error), nextTry: last ? 0 : now + RETRY_MINUTES[attempt - 1] * MINUTE + jitter }, now).run()
    if (last) await issueWrite(db, job, { key: `failed:${job.workflow}:${job.scope}`, title: `${workflow.title} failed three times`, detail: cleanError(error), severity: 'high' }, now).run()
    return last ? 'failed' : 'retry_due'
  }
}

/** One scheduler tick. Safe to call twice at the same moment, and safe to stop at any point. */
export async function tick(ctx, { limit = 40, budgetMs = 45000 } = {}) {
  const { db, now } = ctx, started = Date.now(), counts = {}
  const events = await detectEvents(db, now)
  const queued = await enqueueDue(db, now)
  await enqueueEvents(db, now)
  let ran = 0
  while (ran < limit && Date.now() - started < budgetMs) {
    const job = await claim(db, now)
    if (job?.retry) continue
    if (!job) {
      // Jobs can create follow-on events (watchlist ready → first scan → ranking). Pick those up in the same tick.
      if (await enqueueEvents(db, now)) continue
      break
    }
    const state = await runJob(ctx, job)
    counts[state] = (counts[state] || 0) + 1; ran++
  }
  await prune(db, now)
  await putState(db, 'last_tick', now).run()
  return { events, queued, ran, ...counts }
}
async function prune(db, now) {
  if (await getState(db, 'pruned') === pktDate(now)) return
  await db.batch([
    db.prepare("DELETE FROM automation_events WHERE processed_at>0 AND processed_at<? AND name IN ('sync.completed','research.discovery_due')").bind(now - 30 * DAY),
    db.prepare("DELETE FROM automation_jobs WHERE created_at<? AND workflow IN ('roster','sync-health','weekly-scan') AND state IN ('succeeded','cancelled','missed')").bind(now - 14 * DAY),
    db.prepare('DELETE FROM automation_jobs WHERE created_at<? AND state NOT IN (\'pending\',\'leased\',\'retry_due\')').bind(now - 180 * DAY),
    db.prepare("DELETE FROM automation_outputs WHERE status='info' AND updated_at<? AND workflow IN ('daily-brief','close-day','delivery-check','sync-health')").bind(now - 90 * DAY),
    putState(db, 'pruned', pktDate(now)),
  ])
}
/** Runs one workflow now for one brand, using the same queue, guards and history. */
export async function runNow(ctx, workflowId, scope, actor) {
  const { db, now } = ctx
  await jobWrite(db, { workflow: workflowId, scope, key: `manual:${now}`, at: now, source: `manual:${actor}` }, now).run()
  const job = await db.prepare('SELECT * FROM automation_jobs WHERE run_key=?').bind(`${workflowId}:${scope}:manual:${now}`).first(), lease = crypto.randomUUID()
  const taken = await db.prepare("UPDATE automation_jobs SET state='leased',lease=?,lease_until=?,attempts=attempts+1,started_at=? WHERE id=? AND state='pending'").bind(lease, now + LEASE_MS, now, job.id).run()
  if (!taken.meta?.changes) return { state: job.state }
  const state = await runJob(ctx, { ...job, lease, attempts: 1 })
  await enqueueEvents(db, now)
  const done = await db.prepare('SELECT summary,error FROM automation_jobs WHERE id=?').bind(job.id).first()
  return { state, summary: done?.summary || '', error: done?.error || '' }
}
export const startOfDay = (now) => pktInstant(pktDate(now), '00:00')
