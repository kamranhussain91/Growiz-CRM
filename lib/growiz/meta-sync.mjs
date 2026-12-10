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
  const imported = result.weeks.map((week) => ({ week: week.week, impressions: week.impressions, clicks: week.clicks, results: week.results, reach: week.reach, spend: money(week.spend), source: 'meta' }))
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
export async function syncAllMetaCampaigns(db, env, { limit = 80, now = new Date() } = {}) {
  if (!metaConfigured(env)) return { skipped: 'not-configured', synced: 0, failed: 0 }
  const cutoff = now.getTime() - 20 * 3600 * 1000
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
