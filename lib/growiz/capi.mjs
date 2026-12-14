// Conversions API for CRM ("Conversion Leads"): tells Meta how each lead progressed (Lead → Contacted →
// Qualified → Meeting → Converted, or Lost / Disqualified / Unreachable), so the client's lead campaigns
// can optimise for leads that turn into customers, not just form fills.
//
// Rules followed (Meta Conversion Leads payload spec):
// - Only leads with a real Meta lead ID (from Instant Forms) are sent; walk-in / manual leads are not.
// - The raw "Lead" stage is sent for every Meta lead, and earlier funnel stages are sent before later ones.
// - action_source=system_generated, custom_data.event_source=crm, lead_event_source=Growiz CRM.
// - event_time must be within 7 days; failed sends are retried by the 10-minute cron until then.
// - Each client's events go only to that client's own dataset (validated against its ad account).
import { createHash, randomUUID } from 'node:crypto'
import { graphAll, graphPost, MetaError, normalizeAccountId } from './meta-ads.mjs'

export const CAPI_EVENTS = { new: 'Lead', contacted: 'Contacted', interested: 'Qualified', meeting: 'Meeting', won: 'Converted', lost: 'Lost', junk: 'Disqualified', unreachable: 'Unreachable' }
const FUNNEL = ['new', 'contacted', 'interested', 'meeting', 'won']
export const PARTNER_AGENT = 'growiz_crm'
const WEEK = 7 * 86400000
const MAX_ATTEMPTS = 6
const sha = (value) => createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex')

export const capiSettingsOf = (client) => ({
  datasetId: String(client?.data?.capiDatasetId || '').replace(/\D/g, ''),
  enabled: client?.data?.capiEnabled === 'true',
})

/** A Meta lead ID is all digits; manual (m:) and key-based (k:) leads have none. */
export const metaLeadIdOf = (lead) => /^\d+$/.test(String(lead?.external_id || '')) ? String(lead.external_id) : ''

/** Pixels / datasets of the client's linked ad account, to pick from. */
export async function listDatasets(env, adAccountId) {
  const account = normalizeAccountId(adAccountId)
  if (!account) return []
  const rows = await graphAll(env, `${account}/adspixels`, { fields: 'id,name,last_fired_time' }, 50)
  return rows.map((row) => ({ id: String(row.id), name: row.name || String(row.id), lastFired: row.last_fired_time || '' }))
}

/** Stages to report for a lead now at `stage`: Lead first, then every funnel step up to it. */
export function stagesFor(stage) {
  if (!CAPI_EVENTS[stage]) return []
  const index = FUNNEL.indexOf(stage)
  return index >= 0 ? FUNNEL.slice(0, index + 1) : ['new', stage]
}

export function buildEvent(lead, stage, eventTime = Date.now()) {
  const eventName = CAPI_EVENTS[stage]
  const leadId = metaLeadIdOf(lead)
  if (!eventName || !leadId) return null
  const userData = { lead_id: Number(leadId) <= Number.MAX_SAFE_INTEGER ? Number(leadId) : leadId }
  if (lead.phone) userData.ph = [sha(lead.phone)]
  if (lead.email) userData.em = [sha(lead.email)]
  // event_time must be after the lead was generated and within the last 7 days.
  const leadAt = Number(lead.lead_at || 0)
  const seconds = Math.floor(Math.max(eventTime, leadAt + 1000) / 1000)
  return {
    event_name: eventName,
    event_time: seconds,
    event_id: `growiz-${lead.id}-${stage}`,
    action_source: 'system_generated',
    user_data: userData,
    custom_data: { event_source: 'crm', lead_event_source: 'Growiz CRM', ...(stage === 'won' && Number(lead.deal_value) ? { value: Number(lead.deal_value), currency: ['PKR', 'USD', 'AED', 'SAR', 'GBP', 'EUR', 'AUD'].includes(String(lead.deal_currency || '').toUpperCase()) ? String(lead.deal_currency).toUpperCase() : 'PKR' } : {}) },
  }
}

/** Puts the stages a lead has reached (and not yet reported) in the client's outbox. */
export async function queueStageEvents(db, client, items, { now = Date.now() } = {}) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const leads = items.filter(({ lead }) => metaLeadIdOf(lead))
  if (!leads.length) return 0
  const ids = [...new Set(leads.map(({ lead }) => lead.id))]
  const known = new Set()
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const rows = (await q(`SELECT lead_id,stage FROM capi_events WHERE client=? AND stage<>'' AND stage<>'test' AND lead_id IN (${chunk.map(() => '?').join(',')})`, client.id, ...chunk).all()).results
    for (const row of rows) known.add(`${row.lead_id}|${row.stage}`)
  }
  const writes = []
  for (const { lead, stage } of leads) {
    const steps = stagesFor(stage)
    steps.forEach((step, index) => {
      const key = `${lead.id}|${step}`
      if (known.has(key)) return
      known.add(key)
      // Keep Meta's order: earlier steps a second before later ones (never in the future).
      writes.push(q("INSERT INTO capi_events(id,client,lead_id,event_name,status,message,created_at,stage,event_time,attempts) VALUES(?,?,?,?,'pending','',?,?,?,0)", randomUUID(), client.id, lead.id, CAPI_EVENTS[step], now, step, now - (steps.length - 1 - index) * 1000))
    })
  }
  if (writes.length) await db.batch(writes)
  return writes.length
}

/** Sends the client's pending and retryable events. Never throws. */
export async function flushOutbox(db, env, client, { now = Date.now() } = {}) {
  const settings = capiSettingsOf(client)
  if (!settings.enabled || !settings.datasetId || !String(env?.META_ACCESS_TOKEN || '').trim()) return { sent: 0, failed: 0 }
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  try {
    // Meta discards events older than 7 days: stop retrying those.
    await q("UPDATE capi_events SET status='expired',message='Older than 7 days, Meta no longer accepts it.' WHERE client=? AND status IN ('pending','failed') AND event_time<?", client.id, now - WEEK + 3600000).run()
    const rows = (await q(`SELECT l.*,e.id AS event_row,e.stage AS ev_stage,e.event_time AS ev_time FROM capi_events e JOIN client_leads l ON l.id=e.lead_id AND l.client=e.client
      WHERE e.client=? AND (e.status='pending' OR (e.status='failed' AND e.attempts<?)) ORDER BY e.event_time LIMIT 500`, client.id, MAX_ATTEMPTS).all()).results
    if (!rows.length) return { sent: 0, failed: 0 }
    const events = rows.map((row) => ({ row, event: buildEvent(row, row.ev_stage, Number(row.ev_time)) }))
    const valid = events.filter((item) => item.event)
    const dropped = events.filter((item) => !item.event)
    if (dropped.length) await db.batch(dropped.map(({ row }) => q("UPDATE capi_events SET status='skipped',message='No Meta lead ID' WHERE id=?", row.event_row)))
    if (!valid.length) return { sent: 0, failed: 0 }
    let status = 'sent', message = ''
    try {
      const result = await graphPost(env, `${settings.datasetId}/events`, { data: valid.map((item) => item.event), partner_agent: PARTNER_AGENT })
      message = `Meta received ${Number(result.events_received || 0)}`
    } catch (error) {
      status = 'failed'
      message = error instanceof MetaError ? error.message : 'Meta could not be reached.'
      if (!(error instanceof MetaError)) console.error('[Growiz CRM] Conversions API send failed.', error)
    }
    await db.batch(valid.map(({ row }) => q('UPDATE capi_events SET status=?,message=?,attempts=attempts+1,created_at=? WHERE id=?', status, message.slice(0, 300), now, row.event_row)))
    return { sent: status === 'sent' ? valid.length : 0, failed: status === 'failed' ? valid.length : 0, message }
  } catch (error) {
    console.error('[Growiz CRM] Conversions API outbox failed.', error)
    return { sent: 0, failed: 0 }
  }
}

/** Called when a client changes lead stages: queue the steps, then send right away. Never throws. */
export async function sendStageEvents(db, env, client, items, { now = Date.now() } = {}) {
  const settings = capiSettingsOf(client)
  if (!settings.enabled || !settings.datasetId) return { sent: 0, skipped: items.length }
  try { await queueStageEvents(db, client, items, { now }) } catch (error) { console.error('[Growiz CRM] Conversions API queue failed.', error); return { sent: 0, failed: 0 } }
  return flushOutbox(db, env, client, { now })
}

/** One test event to Events Manager → Test events. Not part of the outbox. */
export async function sendTestEvent(db, env, client, lead, stage, testCode, now = Date.now()) {
  const settings = capiSettingsOf(client)
  const event = buildEvent(lead, stage, now)
  if (!event) return { failed: 1, message: 'This client has no lead with a Meta lead ID yet. Connect their Meta forms (or a sheet with the id column) first.' }
  let status = 'sent', message = ''
  try {
    const result = await graphPost(env, `${settings.datasetId}/events`, { data: [event], partner_agent: PARTNER_AGENT, ...(testCode ? { test_event_code: testCode } : {}) })
    message = `Meta received ${Number(result.events_received || 0)}`
  } catch (error) {
    status = 'failed'
    message = error instanceof MetaError ? error.message : 'Meta could not be reached.'
  }
  await db.prepare("INSERT INTO capi_events(id,client,lead_id,event_name,status,message,created_at,stage,event_time,attempts) VALUES(?,?,?,?,?,?,?,'test',?,1)").bind(randomUUID(), client.id, lead.id, `${event.event_name} (test)`, status, message.slice(0, 300), now, now).run()
  return status === 'sent' ? { sent: 1, message } : { failed: 1, message }
}

/**
 * Cron catch-up for every client with the Conversions API on: report new Meta leads ("Lead") and any
 * stage change from the last 7 days that is not reported yet, then retry failed sends.
 */
export async function capiCatchUp(db, env, { now = Date.now(), client: only = '' } = {}) {
  if (!String(env?.META_ACCESS_TOKEN || '').trim()) return { clients: 0, sent: 0, failed: 0 }
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const clients = (await q(`SELECT id,data FROM records WHERE kind='client' AND json_extract(data,'$.capiEnabled')='true' ${only ? 'AND id=?' : ''}`, ...(only ? [only] : [])).all()).results
  let sent = 0, failed = 0
  for (const row of clients) {
    const client = { id: row.id, data: typeof row.data === 'string' ? JSON.parse(row.data || '{}') : row.data || {} }
    try {
      const leads = (await q("SELECT * FROM client_leads WHERE client=? AND updated_at>? AND external_id GLOB '[0-9]*' LIMIT 3000", client.id, now - WEEK + 3600000).all()).results
      await queueStageEvents(db, client, leads.map((lead) => ({ lead, stage: lead.stage })), { now })
    } catch (error) { console.error('[Growiz CRM] Conversions API catch-up failed.', error) }
    const result = await flushOutbox(db, env, client, { now })
    sent += result.sent; failed += result.failed
  }
  return { clients: clients.length, sent, failed }
}

export async function capiSummary(db, clientId, now = Date.now()) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const counts = await q("SELECT SUM(status='sent') AS sent, SUM(status='failed') AS failed, SUM(status='pending') AS pending, MAX(CASE WHEN status='sent' THEN created_at END) AS last FROM capi_events WHERE client=? AND stage<>'test' AND created_at>?", clientId, now - WEEK).first()
  const recent = (await q('SELECT event_name,status,message,created_at FROM capi_events WHERE client=? ORDER BY created_at DESC LIMIT 8', clientId).all()).results
  // Lead coverage (Meta needs ≥60%): Meta leads from the last 28 days with at least one event Meta received.
  const coverage = await q("SELECT COUNT(*) AS total, SUM(EXISTS(SELECT 1 FROM capi_events e WHERE e.lead_id=l.id AND e.status='sent' AND e.stage<>'test')) AS covered FROM client_leads l WHERE l.client=? AND l.created_at>? AND l.external_id GLOB '[0-9]*'", clientId, now - 28 * 86400000).first()
  const metaLeads = Number(coverage?.total || 0)
  return {
    sent7d: Number(counts?.sent || 0), failed7d: Number(counts?.failed || 0), pending: Number(counts?.pending || 0), lastAt: Number(counts?.last || 0),
    metaLeads28d: metaLeads, coverage: metaLeads ? Math.round((Number(coverage?.covered || 0) / metaLeads) * 100) : 0,
    recent: recent.map((row) => ({ event: row.event_name, status: row.status, message: row.message, at: Number(row.created_at) })),
  }
}
