// Meta Marketing API (read-only) — imports campaign results into CRM campaigns.
// Auth: a Growiz Media system user token with ads_read, stored in the META_ACCESS_TOKEN env var.
const GRAPH = 'https://graph.facebook.com'
export const META_API_VERSION = 'v27.0'

// Action types counted as a "result", in priority order (first one with a value wins).
const LEAD_TYPES = ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'leadgen_grouped']
const MESSAGE_TYPES = ['onsite_conversion.messaging_conversation_started_7d']
const PURCHASE_TYPES = ['purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase']

export class MetaError extends Error {
  constructor(message, status = 502, code = 0) { super(message); this.status = status; this.code = code }
}

export function metaConfigured(env) { return Boolean(String(env?.META_ACCESS_TOKEN || '').trim()) }

export function normalizeAccountId(value) {
  const digits = String(value || '').trim().replace(/^act_/i, '').replace(/\D/g, '')
  return digits ? `act_${digits}` : ''
}

function friendlyError(error, status) {
  const code = Number(error?.code || 0), sub = Number(error?.error_subcode || 0)
  if (code === 190) return new MetaError('The Meta access token is invalid or was revoked. Generate a new system user token and update META_ACCESS_TOKEN in Vercel.', 401, code)
  if (code === 4 || code === 17 || code === 32 || code === 613 || code === 80004) return new MetaError('Meta rate limit reached. Try again in a few minutes.', 429, code)
  if (code === 10 || code === 200 || code === 294 || sub === 1487472) return new MetaError('The Growiz CRM system user has no access to this ad account. In Business settings → System users → Growiz CRM, assign the ad account with View performance.', 403, code)
  if (code === 2635) return new MetaError('Meta retired this API version. The CRM needs a version update.', 502, code)
  if (code === 100) return new MetaError('Meta could not find that ad account or campaign. Check the ID and that it is shared with Growiz Media.', 404, code)
  return new MetaError(error?.message ? `Meta: ${error.message}` : `Meta request failed (${status}).`, 502, code)
}

async function graph(env, path, params = {}) {
  const token = String(env?.META_ACCESS_TOKEN || '').trim()
  if (!token) throw new MetaError('Meta is not connected yet. Add META_ACCESS_TOKEN in Vercel → Settings → Environment Variables.', 400)
  // META_GRAPH_BASE is a local-testing override only; it is ignored in production.
  const base = process.env.NODE_ENV !== 'production' && env.META_GRAPH_BASE ? env.META_GRAPH_BASE : GRAPH
  const url = new URL(`${base}/${META_API_VERSION}/${path.replace(/^\//, '')}`)
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') url.searchParams.set(key, typeof value === 'string' ? value : JSON.stringify(value))
  const fetcher = env.metaFetch || fetch
  let response
  try {
    response = await fetcher(url.toString(), { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) })
  } catch {
    throw new MetaError('Meta could not be reached. Try again shortly.', 503)
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body?.error) throw friendlyError(body?.error, response.status)
  return body
}

async function graphAll(env, path, params, max = 500) {
  const rows = []
  let after = ''
  for (let page = 0; page < 10 && rows.length < max; page++) {
    const body = await graph(env, path, { ...params, limit: '100', after })
    rows.push(...(Array.isArray(body.data) ? body.data : []))
    after = body?.paging?.cursors?.after || ''
    if (!body?.paging?.next || !after) break
  }
  return rows.slice(0, max)
}

const ACCOUNT_STATUS = { 1: 'Active', 2: 'Disabled', 3: 'Unsettled', 7: 'Pending review', 8: 'Pending closure', 9: 'In grace period', 100: 'Pending closure', 101: 'Closed' }

export async function listAdAccounts(env) {
  const rows = await graphAll(env, 'me/adaccounts', { fields: 'name,account_id,currency,account_status,business_name' })
  return rows.map((row) => ({ id: `act_${row.account_id}`, name: row.name || `Ad account ${row.account_id}`, currency: row.currency || 'USD', status: ACCOUNT_STATUS[row.account_status] || 'Unknown', business: row.business_name || '' }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export async function listCampaigns(env, accountId) {
  const account = normalizeAccountId(accountId)
  if (!account) throw new MetaError('Add the client’s Meta ad account first.', 400)
  const rows = await graphAll(env, `${account}/campaigns`, { fields: 'name,status,effective_status,objective,start_time,stop_time' })
  return rows.map((row) => ({ id: String(row.id), name: row.name || row.id, status: row.effective_status || row.status || '', objective: row.objective || '', start: String(row.start_time || '').slice(0, 10), stop: String(row.stop_time || '').slice(0, 10) }))
    .sort((a, b) => (a.status === 'ACTIVE' ? 0 : 1) - (b.status === 'ACTIVE' ? 0 : 1) || a.name.localeCompare(b.name))
}

const sumActions = (list, types) => {
  if (!Array.isArray(list)) return 0
  for (const type of types) {
    const hit = list.find((item) => item?.action_type === type)
    if (hit) return Math.round(Number(hit.value) || 0)
  }
  return 0
}

export function readInsightRow(row = {}) {
  const leads = sumActions(row.actions, LEAD_TYPES), messages = sumActions(row.actions, MESSAGE_TYPES), purchases = sumActions(row.actions, PURCHASE_TYPES)
  const linkClicks = Math.round(Number(row.inline_link_clicks) || 0)
  const results = leads || messages || purchases
  const resultType = leads ? 'Leads' : messages ? 'Messaging conversations' : purchases ? 'Purchases' : ''
  return {
    spend: Math.round((Number(row.spend) || 0) * 100) / 100,
    impressions: Math.round(Number(row.impressions) || 0),
    reach: Math.round(Number(row.reach) || 0),
    clicks: linkClicks || Math.round(Number(row.clicks) || 0),
    results, resultType, leads, messages, purchases,
  }
}

const INSIGHT_FIELDS = 'spend,impressions,reach,clicks,inline_link_clicks,actions'

function mondayOf(date) {
  const day = new Date(`${date}T00:00:00Z`), shift = (day.getUTCDay() + 6) % 7
  day.setUTCDate(day.getUTCDate() - shift)
  return day.toISOString().slice(0, 10)
}

/** Lifetime totals plus up to 12 weekly (Monday-start) rows for one campaign. */
export async function campaignInsights(env, campaignId, today = new Date().toISOString().slice(0, 10)) {
  const id = String(campaignId || '').replace(/\D/g, '')
  if (!id) throw new MetaError('Choose a Meta campaign first.', 400)
  const [lifetime, info] = await Promise.all([
    graph(env, `${id}/insights`, { fields: INSIGHT_FIELDS, date_preset: 'maximum' }),
    graph(env, id, { fields: 'name,effective_status,account_id' }),
  ])
  const since = new Date(`${mondayOf(today)}T00:00:00Z`)
  since.setUTCDate(since.getUTCDate() - 7 * 11)
  const weekly = await graphAll(env, `${id}/insights`, { fields: INSIGHT_FIELDS, time_range: { since: since.toISOString().slice(0, 10), until: today }, time_increment: '7' }, 20)
  const account = info.account_id ? await graph(env, `act_${info.account_id}`, { fields: 'currency' }).catch(() => ({})) : {}
  return {
    name: info.name || '',
    status: info.effective_status || '',
    currency: account.currency || '',
    totals: readInsightRow(lifetime?.data?.[0]),
    weeks: weekly.filter((row) => row?.date_start).map((row) => ({ week: mondayOf(row.date_start), ...readInsightRow(row) })),
  }
}
