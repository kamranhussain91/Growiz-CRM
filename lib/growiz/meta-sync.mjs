// Writes Meta Ads results into a CRM campaign record (manual "Sync now" and the daily cron).
import { campaignInsights, metaConfigured, MetaError } from './meta-ads.mjs'

/** Data keys owned by the Meta import; preserved when a campaign is edited by hand. */
export const META_CAMPAIGN_KEYS = ['metaCampaignId', 'metaName', 'metaStatus', 'metaCurrency', 'spendCurrency', 'metaSyncedAt', 'metaError', 'metaErrorAt', 'reach', 'resultType', 'leads', 'messages', 'purchases']

const parse = (value) => { try { return JSON.parse(value || '{}') } catch { return {} } }

/**
 * Merge a Meta result into the campaign. Spend is kept in PKR: PKR accounts as-is, other currencies
 * converted with the client's "PKR per 1 unit" rate when one is set, otherwise left in the account currency.
 */
export function mergeMetaResult(data, result, fxRate = 0, now = Date.now()) {
  const currency = String(result.currency || '').toUpperCase()
  const convert = currency && currency !== 'PKR' && fxRate > 0
  const money = (value) => Math.round((convert ? value * fxRate : value) * 100) / 100
  const spendCurrency = !currency || currency === 'PKR' || convert ? 'PKR' : currency
  const metaWeeks = new Map(result.weeks.map((week) => [week.week, week]))
  const kept = (Array.isArray(data.snapshots) ? data.snapshots : []).filter((item) => item?.source !== 'meta' && !metaWeeks.has(item?.week))
  const imported = [...metaWeeks.values()].map((week) => ({ week: week.week, impressions: week.impressions, clicks: week.clicks, results: week.results, reach: week.reach, spend: money(week.spend), source: 'meta' }))
  const snapshots = [...kept, ...imported].sort((a, b) => String(a.week).localeCompare(String(b.week))).slice(-520)
  const { metaError, metaErrorAt, ...rest } = data
  return {
    ...rest,
    snapshots,
    spend: money(result.totals.spend),
    impressions: result.totals.impressions,
    clicks: result.totals.clicks,
    results: result.totals.results,
    reach: result.totals.reach,
    resultType: result.totals.resultType,
    leads: result.totals.leads,
    messages: result.totals.messages,
    purchases: result.totals.purchases,
    metaName: result.name || data.metaName || '',
    metaStatus: result.status || '',
    metaCurrency: currency,
    spendCurrency,
    metaSyncedAt: now,
    updatedAt: now,
  }
}

export async function applyMetaSync(db, record, result, fxRate = 0) {
  const data = mergeMetaResult(record.data || {}, result, fxRate)
  const res = await db.prepare('UPDATE records SET data=?,version=version+1 WHERE id=? AND version=?').bind(JSON.stringify(data), record.id, record.version).run()
  return Boolean(res.meta?.changes)
}

export async function recordMetaError(db, record, message) {
  await db.prepare("UPDATE records SET data=json_set(json_set(data,'$.metaError',?),'$.metaErrorAt',?),version=version+1 WHERE id=?").bind(String(message).slice(0, 300), Date.now(), record.id).run()
}

/** Daily cron: refresh every linked campaign that has not synced in the last 20 hours. */
export async function syncAllMetaCampaigns(db, env, { limit = 80, now = new Date(), staleMs = 20 * 3600 * 1000 } = {}) {
  if (!metaConfigured(env)) return { skipped: 'not-configured', synced: 0, failed: 0 }
  const cutoff = now.getTime() - staleMs
  const rows = (await db.prepare(`SELECT r.id,r.client,r.data,r.version,c.data AS clientData FROM records r LEFT JOIN records c ON c.id=r.client
    WHERE r.kind='campaign' AND COALESCE(json_extract(r.data,'$.metaCampaignId'),'')<>'' AND COALESCE(json_extract(r.data,'$.status'),'')<>'Draft'
    AND COALESCE(json_extract(r.data,'$.metaSyncedAt'),0)<? ORDER BY COALESCE(json_extract(r.data,'$.metaSyncedAt'),0) LIMIT ?`).bind(cutoff, limit).all()).results || []
  let synced = 0, failed = 0
  const today = now.toISOString().slice(0, 10)
  for (const row of rows) {
    const record = { id: row.id, version: Number(row.version), data: parse(row.data) }
    try {
      const result = await campaignInsights(env, record.data.metaCampaignId, today)
      if (await applyMetaSync(db, record, result, Number(parse(row.clientData).metaFxRate) || 0)) synced++
    } catch (error) {
      failed++
      await recordMetaError(db, record, error instanceof MetaError ? error.message : 'Meta sync failed.')
      if (error instanceof MetaError && (error.status === 401 || error.status === 429)) break
    }
  }
  return { synced, failed, pending: rows.length - synced - failed }
}

// ---------------------------------------------------------------------------
// Auto-sync timer. The interval lives in workspace_settings('meta_sync'); any trigger (the open CRM,
// an external scheduler, the daily cron) calls runDueMetaSync, which only runs when the timer is due.
// ---------------------------------------------------------------------------
export const SYNC_INTERVALS = [0, 30, 60, 180, 360, 720]
const DEFAULT_SYNC = { intervalMinutes: 60, lastRunAt: 0, lastResult: null, lastSource: '' }

export async function readMetaSyncSettings(db) {
  let row = null
  try { row = await db.prepare("SELECT value FROM workspace_settings WHERE key='meta_sync'").bind().first() } catch { row = null }
  let value = {}
  try { value = row?.value ? JSON.parse(row.value) : {} } catch { value = {} }
  const settings = { ...DEFAULT_SYNC, ...value }
  if (!SYNC_INTERVALS.includes(Number(settings.intervalMinutes))) settings.intervalMinutes = DEFAULT_SYNC.intervalMinutes
  return { ...settings, raw: row?.value ?? null }
}

export async function saveMetaSyncInterval(db, intervalMinutes) {
  const minutes = Number(intervalMinutes)
  if (!SYNC_INTERVALS.includes(minutes)) throw new Error('Choose a valid sync interval.')
  const { raw, ...current } = await readMetaSyncSettings(db)
  await db.prepare("INSERT INTO workspace_settings(key,value) VALUES('meta_sync',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").bind(JSON.stringify({ ...current, intervalMinutes: minutes })).run()
  return { ...current, intervalMinutes: minutes }
}

export function syncStatus(settings, now = Date.now()) {
  const interval = Number(settings.intervalMinutes || 0)
  return {
    intervalMinutes: interval,
    lastRunAt: Number(settings.lastRunAt || 0),
    lastResult: settings.lastResult || null,
    lastSource: settings.lastSource || '',
    nextRunAt: interval ? Math.max(now, Number(settings.lastRunAt || 0) + interval * 60000) : 0,
  }
}

/**
 * Run the Meta sync if the timer is due (or `force`). The run is claimed with a compare-and-set on the
 * settings row, so two triggers at the same moment never sync twice.
 */
export async function runDueMetaSync(db, env, { force = false, source = 'timer', now = Date.now(), limit = 40 } = {}) {
  if (!metaConfigured(env)) return { ran: false, reason: 'not-configured' }
  const settings = await readMetaSyncSettings(db)
  const interval = Number(settings.intervalMinutes || 0)
  if (!force && !interval) return { ran: false, reason: 'off', status: syncStatus(settings, now) }
  if (!force && now - Number(settings.lastRunAt || 0) < interval * 60000) return { ran: false, reason: 'not-due', status: syncStatus(settings, now) }
  const { raw, ...current } = settings
  const claimed = { ...current, lastRunAt: now, lastSource: source }
  const claim = raw === null
    ? await db.prepare("INSERT OR IGNORE INTO workspace_settings(key,value) VALUES('meta_sync',?)").bind(JSON.stringify(claimed)).run()
    : await db.prepare("UPDATE workspace_settings SET value=? WHERE key='meta_sync' AND value=?").bind(JSON.stringify(claimed), raw).run()
  if (!claim.meta?.changes) return { ran: false, reason: 'already-running' }
  // Campaigns synced within the last interval are skipped; a forced run refreshes everything.
  const staleMs = force ? 0 : Math.max(5, interval - 5) * 60000
  let result
  try { result = await syncAllMetaCampaigns(db, env, { limit, now: new Date(now), staleMs }) }
  catch (error) { result = { synced: 0, failed: 0, error: error instanceof MetaError ? error.message : 'Meta sync failed.' } }
  const finished = { ...claimed, lastResult: { ...result, at: Date.now() } }
  await db.prepare("UPDATE workspace_settings SET value=? WHERE key='meta_sync'").bind(JSON.stringify(finished)).run()
  return { ran: true, result, status: syncStatus(finished, now) }
}
