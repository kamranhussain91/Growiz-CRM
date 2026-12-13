// Conversions API for CRM: tells Meta how each lead progressed (contacted, qualified, meeting, won …),
// so the client's lead campaigns can optimise for leads that turn into customers, not just form fills.
// Events go to the client's dataset (pixel) with the Meta lead ID; phone/email are SHA-256 hashed.
import { createHash, randomUUID } from 'node:crypto'
import { graphAll, graphPost, MetaError, normalizeAccountId } from './meta-ads.mjs'

export const CAPI_EVENTS = { contacted: 'Contacted', interested: 'Qualified', meeting: 'Meeting', won: 'Converted', lost: 'Lost', junk: 'Disqualified', unreachable: 'Unreachable' }
const sha = (value) => createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex')

export const capiSettingsOf = (client) => ({
  datasetId: String(client?.data?.capiDatasetId || '').replace(/\D/g, ''),
  enabled: client?.data?.capiEnabled === 'true',
})

/** Pixels / datasets of the client's linked ad account, to pick from. */
export async function listDatasets(env, adAccountId) {
  const account = normalizeAccountId(adAccountId)
  if (!account) return []
  const rows = await graphAll(env, `${account}/adspixels`, { fields: 'id,name,last_fired_time' }, 50)
  return rows.map((row) => ({ id: String(row.id), name: row.name || String(row.id), lastFired: row.last_fired_time || '' }))
}

export function buildEvent(lead, stage, now = Date.now()) {
  const eventName = CAPI_EVENTS[stage]
  if (!eventName) return null
  const userData = {}
  if (/^\d+$/.test(String(lead.external_id || ''))) userData.lead_id = Number(lead.external_id) <= Number.MAX_SAFE_INTEGER ? Number(lead.external_id) : String(lead.external_id)
  if (lead.phone) userData.ph = [sha(lead.phone)]
  if (lead.email) userData.em = [sha(lead.email)]
  if (!userData.lead_id && !userData.ph && !userData.em) return null
  return {
    event_name: eventName,
    event_time: Math.floor(now / 1000),
    event_id: `growiz-${lead.id}-${stage}`,
    action_source: 'system_generated',
    user_data: userData,
    custom_data: { event_source: 'crm', lead_event_source: 'Growiz CRM', ...(stage === 'won' && Number(lead.deal_value) ? { value: Number(lead.deal_value), currency: 'PKR' } : {}) },
  }
}

/** Sends stage events for leads; never throws (lead updates must not fail because Meta is down). */
export async function sendStageEvents(db, env, client, items, { testCode = '', now = Date.now() } = {}) {
  const settings = capiSettingsOf(client)
  if (!settings.enabled || !settings.datasetId || !String(env?.META_ACCESS_TOKEN || '').trim()) return { sent: 0, skipped: items.length }
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const events = items.map(({ lead, stage }) => ({ lead, stage, event: buildEvent(lead, stage, now) })).filter((item) => item.event)
  if (!events.length) return { sent: 0, skipped: items.length }
  let status = 'sent', message = ''
  try {
    const result = await graphPost(env, `${settings.datasetId}/events`, { data: events.map((item) => item.event), ...(testCode ? { test_event_code: testCode } : {}) })
    message = `Meta received ${Number(result.events_received || 0)}`
  } catch (error) {
    status = 'failed'
    message = error instanceof MetaError ? error.message : 'Meta could not be reached.'
    if (!(error instanceof MetaError)) console.error('[Growiz CRM] Conversions API send failed.', error)
  }
  try {
    await db.batch(events.map((item) => q('INSERT INTO capi_events(id,client,lead_id,event_name,status,message,created_at) VALUES(?,?,?,?,?,?,?)', randomUUID(), client.id, item.lead.id, item.event.event_name + (testCode ? ' (test)' : ''), status, message.slice(0, 300), now)))
  } catch (error) { console.error('[Growiz CRM] Conversions API log failed.', error) }
  return { sent: status === 'sent' ? events.length : 0, failed: status === 'failed' ? events.length : 0, message }
}

export async function capiSummary(db, clientId, now = Date.now()) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const counts = await q("SELECT SUM(status='sent') AS sent, SUM(status='failed') AS failed, MAX(created_at) AS last FROM capi_events WHERE client=? AND created_at>?", clientId, now - 7 * 86400000).first()
  const recent = (await q('SELECT event_name,status,message,created_at FROM capi_events WHERE client=? ORDER BY created_at DESC LIMIT 8', clientId).all()).results
  return { sent7d: Number(counts?.sent || 0), failed7d: Number(counts?.failed || 0), lastAt: Number(counts?.last || 0), recent: recent.map((row) => ({ event: row.event_name, status: row.status, message: row.message, at: Number(row.created_at) })) }
}
