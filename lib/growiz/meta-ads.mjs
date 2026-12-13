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

export async function graph(env, path, params = {}) {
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

// POST to the Graph API (JSON body). Used by the Conversions API.
export async function graphPost(env, path, payload = {}) {
  const token = String(env?.META_ACCESS_TOKEN || '').trim()
  if (!token) throw new MetaError('Meta is not connected yet. Add META_ACCESS_TOKEN in Vercel → Settings → Environment Variables.', 400)
  const base = process.env.NODE_ENV !== 'production' && env.META_GRAPH_BASE ? env.META_GRAPH_BASE : GRAPH
  const fetcher = env.metaFetch || fetch
  let response
  try {
    response = await fetcher(`${base}/${META_API_VERSION}/${path.replace(/^\//, '')}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(20000) })
  } catch {
    throw new MetaError('Meta could not be reached. Try again shortly.', 503)
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body?.error) throw friendlyError(body?.error, response.status)
  return body
}

export async function graphAll(env, path, params, max = 500) {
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

/**
 * The result a campaign is optimised for, like the "Results" column in Ads Manager:
 * taken from the ad set's optimisation goal, else the campaign objective, else the actions it got.
 */
export function goalOf({ objective = '', optimizationGoal = '' } = {}, counts = {}) {
  const goal = String(optimizationGoal || '').toUpperCase(), obj = String(objective || '').toUpperCase()
  if (['CONVERSATIONS', 'MESSAGING_PURCHASE_CONVERSION', 'MESSAGING_APPOINTMENT_CONVERSION'].includes(goal)) return 'messages'
  if (['LEAD_GENERATION', 'QUALITY_LEAD', 'QUALITY_CALL'].includes(goal)) return 'leads'
  if (goal === 'LANDING_PAGE_VIEWS') return 'landingPageViews'
  if (goal === 'LINK_CLICKS') return 'linkClicks'
  if (['REACH', 'AD_RECALL_LIFT', 'IMPRESSIONS'].includes(goal)) return 'reach'
  if (['THRUPLAY', 'TWO_SECOND_CONTINUOUS_VIDEO_VIEWS', 'VIDEO_VIEWS'].includes(goal)) return 'videoViews'
  if (['POST_ENGAGEMENT', 'PAGE_LIKES', 'EVENT_RESPONSES'].includes(goal)) return 'postEngagement'
  if (goal === 'OFFSITE_CONVERSIONS' || goal === 'VALUE') return counts.purchases ? 'purchases' : counts.leads ? 'leads' : 'purchases'
  if (['OUTCOME_LEADS', 'LEAD_GENERATION'].includes(obj)) return counts.leads || !counts.messages ? 'leads' : 'messages'
  if (obj === 'MESSAGES') return 'messages'
  if (['OUTCOME_SALES', 'CONVERSIONS', 'PRODUCT_CATALOG_SALES'].includes(obj)) return counts.purchases || !counts.leads ? 'purchases' : 'leads'
  if (['OUTCOME_TRAFFIC', 'LINK_CLICKS'].includes(obj)) return 'linkClicks'
  if (['OUTCOME_AWARENESS', 'REACH', 'BRAND_AWARENESS'].includes(obj)) return 'reach'
  if (obj === 'VIDEO_VIEWS') return 'videoViews'
  if (['OUTCOME_ENGAGEMENT', 'POST_ENGAGEMENT', 'PAGE_LIKES', 'EVENT_RESPONSES'].includes(obj)) return counts.messages ? 'messages' : 'postEngagement'
  return counts.leads ? 'leads' : counts.messages ? 'messages' : counts.purchases ? 'purchases' : ''
}

export const RESULT_LABELS = { leads: 'Leads', messages: 'Messaging conversations', purchases: 'Purchases', linkClicks: 'Link clicks', landingPageViews: 'Landing page views', reach: 'Reach', videoViews: 'Video plays', postEngagement: 'Post engagement' }

export function readInsightRow(row = {}, context = {}) {
  const actionCount = (type) => Math.round(Number((Array.isArray(row.actions) ? row.actions : []).find((item) => item?.action_type === type)?.value) || 0)
  const counts = {
    leads: sumActions(row.actions, LEAD_TYPES), messages: sumActions(row.actions, MESSAGE_TYPES), purchases: sumActions(row.actions, PURCHASE_TYPES),
    linkClicks: Math.round(Number(row.inline_link_clicks) || 0), landingPageViews: actionCount('landing_page_view'),
    reach: Math.round(Number(row.reach) || 0), videoViews: actionCount('video_view'), postEngagement: actionCount('post_engagement'),
  }
  const goal = context.goal || goalOf(context, counts)
  const results = goal ? counts[goal] || 0 : 0
  return {
    spend: Math.round((Number(row.spend) || 0) * 100) / 100,
    impressions: Math.round(Number(row.impressions) || 0),
    reach: counts.reach,
    clicks: counts.linkClicks || Math.round(Number(row.clicks) || 0),
    results, resultType: goal ? RESULT_LABELS[goal] : '', resultKey: goal,
    leads: counts.leads, messages: counts.messages, purchases: counts.purchases,
  }
}

const INSIGHT_FIELDS = 'spend,impressions,reach,clicks,inline_link_clicks,actions'

function mostCommon(values) {
  const counts = new Map()
  for (const value of values.filter(Boolean)) counts.set(value, (counts.get(value) || 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || ''
}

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
    graph(env, id, { fields: 'name,effective_status,account_id,objective' }),
  ])
  const since = new Date(`${mondayOf(today)}T00:00:00Z`)
  since.setUTCDate(since.getUTCDate() - 7 * 11)
  const weekly = await graphAll(env, `${id}/insights`, { fields: INSIGHT_FIELDS, time_range: { since: since.toISOString().slice(0, 10), until: today }, time_increment: '7' }, 20)
  const account = info.account_id ? await graph(env, `act_${info.account_id}`, { fields: 'currency' }).catch(() => ({})) : {}
  // The ad sets' optimisation goal decides what a "result" is (e.g. CONVERSATIONS → messaging conversations).
  const adsetGoals = await graphAll(env, `${id}/adsets`, { fields: 'optimization_goal' }, 50).catch(() => [])
  const optimizationGoal = mostCommon(adsetGoals.map((item) => item.optimization_goal))
  const totals = readInsightRow(lifetime?.data?.[0], { objective: info.objective, optimizationGoal })
  return {
    name: info.name || '',
    status: info.effective_status || '',
    currency: account.currency || '',
    totals,
    weeks: weekly.filter((row) => row?.date_start).map((row) => ({ week: mondayOf(row.date_start), ...readInsightRow(row, { goal: totals.resultKey }) })),
  }
}

// ---------------------------------------------------------------------------
// Ads Manager-style reporting: campaigns / ad sets / ads with metrics for a date range.
// ---------------------------------------------------------------------------
export const DATE_PRESETS = ['today', 'yesterday', 'last_7d', 'last_14d', 'last_30d', 'last_90d', 'this_month', 'last_month', 'maximum']
const LEVELS = { campaign: 'campaigns', adset: 'adsets', ad: 'ads' }
const REPORT_FIELDS = 'campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,reach,frequency,clicks,inline_link_clicks,cpm,actions,date_start,date_stop'
const ENTITY_FIELDS = {
  campaign: 'name,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time',
  adset: 'name,effective_status,campaign_id,daily_budget,lifetime_budget,optimization_goal,start_time,end_time',
  ad: 'name,effective_status,campaign_id,adset_id,creative{thumbnail_url}',
}
const reportCache = new Map()
const CACHE_MS = 5 * 60 * 1000

const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))

export function reportRange({ preset, since, until } = {}) {
  if (since || until) {
    if (!isDate(since) || !isDate(until) || since > until) throw new MetaError('Choose a valid date range.', 400)
    if ((Date.parse(until) - Date.parse(since)) / 86400000 > 37 * 31) throw new MetaError('Choose a range of 37 months or less.', 400)
    return { time_range: { since, until } }
  }
  const value = DATE_PRESETS.includes(preset) ? preset : 'last_30d'
  return { date_preset: value }
}

const num = (value) => Number(value) || 0
const round2 = (value) => Math.round(value * 100) / 100

/** Metrics for one insights row, with Ads Manager-style derived columns. */
export function reportMetrics(row = {}, context = {}) {
  const base = readInsightRow(row, context)
  const spend = base.spend, impressions = base.impressions, reach = base.reach
  const linkClicks = Math.round(num(row.inline_link_clicks)), allClicks = Math.round(num(row.clicks))
  const actions = Array.isArray(row.actions) ? row.actions : []
  const action = (type) => Math.round(num(actions.find((item) => item?.action_type === type)?.value))
  const metrics = {
    spend, impressions, reach,
    frequency: reach ? round2(impressions / reach) : round2(num(row.frequency)),
    linkClicks, clicks: allClicks,
    ctr: impressions ? round2(linkClicks / impressions * 100) : 0,
    ctrAll: impressions ? round2(allClicks / impressions * 100) : 0,
    cpc: linkClicks ? round2(spend / linkClicks) : 0,
    cpm: impressions ? round2(spend / impressions * 1000) : 0,
    results: base.results, resultType: base.resultType, resultKey: base.resultKey,
    // Reach is priced per 1,000 people, like Ads Manager.
    costPerResult: base.results ? round2(base.resultKey === 'reach' ? spend / base.results * 1000 : spend / base.results) : 0,
    leads: base.leads, costPerLead: base.leads ? round2(spend / base.leads) : 0,
    messages: base.messages, costPerMessage: base.messages ? round2(spend / base.messages) : 0,
    purchases: base.purchases, costPerPurchase: base.purchases ? round2(spend / base.purchases) : 0,
    landingPageViews: action('landing_page_view'),
    videoViews: action('video_view'),
    postEngagement: action('post_engagement'),
    pageLikes: action('like'),
  }
  return metrics
}

/** Daily trend: one goal when every row shares it, otherwise conversions (leads + conversations + purchases). */
function dailyResults(row, rows) {
  const keys = [...new Set(rows.filter((item) => item.results).map((item) => item.resultKey))]
  if (keys.length === 1) return readInsightRow(row, { goal: keys[0] })
  const base = readInsightRow(row)
  return { ...base, results: base.leads + base.messages + base.purchases, resultType: 'Conversions', resultKey: 'conversions' }
}

/** Ads Manager adds up each row's own result type (leads, conversations, purchases) for the total. */
function mixResults(totals, rows) {
  const results = rows.reduce((sum, row) => sum + Number(row.results || 0), 0)
  const types = [...new Set(rows.filter((row) => row.results).map((row) => row.resultType))]
  if (!results) return totals
  return { ...totals, results, resultType: types.length === 1 ? types[0] : 'Mixed', costPerResult: results ? round2(totals.spend / results) : 0 }
}

const budgetOf = (entity) => {
  const daily = num(entity.daily_budget), lifetime = num(entity.lifetime_budget)
  // Meta returns budgets in the account's minor unit (paisa / cents).
  return daily ? { budget: daily / 100, budgetType: 'Daily' } : lifetime ? { budget: lifetime / 100, budgetType: 'Lifetime' } : { budget: 0, budgetType: '' }
}

/**
 * One report: entity rows for the level (all non-deleted entities, with zeroed metrics when they had no delivery),
 * totals for the same filter, and a daily trend. Parent filters narrow rows like ticking boxes in Ads Manager.
 */
export async function adsReport(env, accountId, { level = 'campaign', preset, since, until, campaignIds = [], adsetIds = [], freshAfter = 0 } = {}, now = Date.now()) {
  const account = normalizeAccountId(accountId)
  if (!account) throw new MetaError('This client has no Meta ad account linked.', 400)
  if (!LEVELS[level]) throw new MetaError('Choose campaigns, ad sets or ads.', 400)
  const range = reportRange({ preset, since, until })
  const clean = (list) => [...new Set((Array.isArray(list) ? list : []).map((id) => String(id).replace(/\D/g, '')).filter(Boolean))].slice(0, 50)
  const campaigns = clean(campaignIds), adsets = clean(adsetIds)
  const key = JSON.stringify([account, level, range, campaigns, adsets])
  const cached = reportCache.get(key)
  // Cached for 5 minutes, but never older than the last auto-sync, so every view shows the newest numbers.
  if (cached && now - cached.at < CACHE_MS && cached.at >= Number(freshAfter || 0) && !env.metaFetch) return { ...cached.value, cached: true }

  const filtering = []
  if (adsets.length && level === 'ad') filtering.push({ field: 'adset.id', operator: 'IN', value: adsets })
  else if (campaigns.length && level !== 'campaign') filtering.push({ field: 'campaign.id', operator: 'IN', value: campaigns })
  const entityFilter = [{ field: 'effective_status', operator: 'IN', value: ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES', 'PENDING_REVIEW', 'DISAPPROVED', 'PREAPPROVED', 'PENDING_BILLING_INFO', 'ARCHIVED'] }, ...filtering]
  const filterParam = filtering.length ? { filtering } : {}

  const [entities, rows, totalsRows, daily, info, campaignGoals, adsetGoals] = await Promise.all([
    graphAll(env, `${account}/${LEVELS[level]}`, { fields: ENTITY_FIELDS[level], filtering: entityFilter }, 500),
    graphAll(env, `${account}/insights`, { level, fields: REPORT_FIELDS, ...range, ...filterParam }, 500),
    graph(env, `${account}/insights`, { level: 'account', fields: REPORT_FIELDS, ...range, ...filterParam }),
    graphAll(env, `${account}/insights`, { level: 'account', fields: 'spend,impressions,inline_link_clicks,actions,date_start', ...range, ...filterParam, time_increment: '1' }, 400),
    graph(env, account, { fields: 'name,currency,account_status,timezone_name' }),
    level === 'campaign' ? Promise.resolve([]) : graphAll(env, `${account}/campaigns`, { fields: 'objective' }, 500).catch(() => []),
    graphAll(env, `${account}/adsets`, { fields: 'campaign_id,optimization_goal' }, 500).catch(() => []),
  ])
  const objectiveOf = new Map([...(level === 'campaign' ? entities : campaignGoals)].map((item) => [String(item.id), item.objective || '']))
  const adsetGoalOf = new Map(adsetGoals.map((item) => [String(item.id), item.optimization_goal || '']))
  const campaignGoalOf = new Map()
  for (const item of adsetGoals) { const list = campaignGoalOf.get(String(item.campaign_id)) || []; list.push(item.optimization_goal); campaignGoalOf.set(String(item.campaign_id), list) }
  const contextFor = (campaignId, adsetId, ownGoal = '') => ({ objective: objectiveOf.get(String(campaignId)) || '', optimizationGoal: ownGoal || adsetGoalOf.get(String(adsetId)) || mostCommon(campaignGoalOf.get(String(campaignId)) || []) })
  const idKey = `${level}_id`
  const entityById = new Map(entities.map((entity) => [String(entity.id), entity]))
  const rowContext = (row) => {
    const entity = entityById.get(String(row[idKey])) || {}
    const campaignId = level === 'campaign' ? row.campaign_id || entity.id : row.campaign_id || entity.campaign_id
    const adsetId = level === 'adset' ? row.adset_id || entity.id : row.adset_id || entity.adset_id
    return contextFor(campaignId, adsetId, level === 'adset' ? entity.optimization_goal : '')
  }
  const metricsById = new Map(rows.map((row) => [String(row[idKey]), { row, metrics: reportMetrics(row, rowContext(row)) }]))
  const entityRows = entities.map((entity) => {
    const hit = metricsById.get(String(entity.id))
    return {
      id: String(entity.id),
      name: entity.name || hit?.row?.[`${level}_name`] || entity.id,
      status: entity.effective_status || '',
      objective: entity.objective || entity.optimization_goal || '',
      campaignId: String(entity.campaign_id || hit?.row?.campaign_id || (level === 'campaign' ? entity.id : '')),
      adsetId: String(entity.adset_id || hit?.row?.adset_id || (level === 'adset' ? entity.id : '')),
      campaignName: hit?.row?.campaign_name || '',
      thumbnail: entity.creative?.thumbnail_url || '',
      ...budgetOf(entity),
      ...(hit ? hit.metrics : reportMetrics({}, rowContext({ [idKey]: entity.id, campaign_id: entity.campaign_id, adset_id: entity.adset_id }))),
    }
  })
  // Rows with delivery whose entity was not listed (e.g. deleted) still count, like Ads Manager.
  for (const [id, hit] of metricsById) if (!entityRows.some((row) => row.id === id)) entityRows.push({ id, name: hit.row[`${level}_name`] || id, campaignName: hit.row.campaign_name || '', status: 'DELETED', objective: '', campaignId: String(hit.row.campaign_id || ''), adsetId: String(hit.row.adset_id || ''), thumbnail: '', budget: 0, budgetType: '', ...hit.metrics })
  const scoped = entityRows.filter((row) => (level === 'ad' && adsets.length ? adsets.includes(row.adsetId) : true) && (level !== 'campaign' && campaigns.length && !(level === 'ad' && adsets.length) ? campaigns.includes(row.campaignId) : true))
  const value = {
    account: { id: account, name: info.name || account, currency: info.currency || 'PKR', status: info.account_status, timezone: info.timezone_name || '' },
    level, range, rows: scoped,
    totals: mixResults(reportMetrics(totalsRows?.data?.[0]), entityRows),
    daily: daily.filter((row) => row.date_start).map((row) => ({ date: row.date_start, ...dailyResults(row, entityRows) })).sort((a, b) => a.date.localeCompare(b.date)),
    fetchedAt: now,
  }
  if (reportCache.size > 200) reportCache.clear()
  reportCache.set(key, { at: now, value })
  return value
}
