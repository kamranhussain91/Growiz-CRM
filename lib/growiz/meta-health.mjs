// Meta health check for one client: verifies, with the Growiz system user's own token, everything the
// lead pipeline and the Conversions API need — token permissions, ad account, Page + Leads access,
// lead source, dataset ownership, other systems sending to the same dataset, delivery and scheduler.
// Every check is independent: one failure never hides the others. Never throws.
import { graph, graphAll, MetaError, metaConfigured, normalizeAccountId } from './meta-ads.mjs'
import { CAPI_EVENTS, capiSettingsOf, capiSummary, listDatasets } from './capi.mjs'
import { checkPageLeadAccess, listLeadPages } from './meta-leads.mjs'

export const REQUIRED_PERMISSIONS = ['ads_management', 'ads_read', 'business_management', 'pages_show_list', 'pages_read_engagement', 'pages_manage_ads', 'leads_retrieval']
const ACCOUNT_STATUS = { 1: 'Active', 2: 'Disabled', 3: 'Unsettled (payment due)', 7: 'Pending risk review', 8: 'Pending settlement', 9: 'In grace period', 100: 'Pending closure', 101: 'Closed', 201: 'Any active', 202: 'Any closed' }
const OUR_EVENTS = new Set(Object.values(CAPI_EVENTS))
// Event names that look like CRM lead stages (as opposed to website events such as PageView or Purchase).
const CRM_LIKE = /lead|qualif|contact|lost|bad|junk|convert|meeting|won|disqual|unreach|interested|closed|deal/i
const WEB_EVENTS = new Set(['PageView', 'ViewContent', 'AddToCart', 'InitiateCheckout', 'AddPaymentInfo', 'Purchase', 'Search', 'CompleteRegistration', 'Contact', 'Subscribe', 'StartTrial', 'SubmitApplication', 'Schedule', 'FindLocation', 'CustomizeProduct', 'Donate', 'AddToWishlist'])

const ok = (detail) => ({ status: 'ok', detail })
const warn = (detail, fix = '') => ({ status: 'warn', detail, fix })
const bad = (detail, fix = '') => ({ status: 'fail', detail, fix })
const skip = (detail) => ({ status: 'skip', detail })
const msg = (error) => error instanceof MetaError ? error.message : 'Meta could not be reached.'
const denied = (error) => error instanceof MetaError && ([10, 100, 200, 210, 230, 294, 803].includes(Number(error.code)) || error.status === 403 || error.status === 404)
const safeParse = (value, fallback) => { try { return JSON.parse(value || '') ?? fallback } catch { return fallback } }

export async function runMetaHealthCheck(db, env, client, { now = Date.now() } = {}) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const checks = []
  const add = (key, label, result) => checks.push({ key, label, fix: '', ...result })
  const account = normalizeAccountId(client.data?.metaAdAccountId)
  const settings = capiSettingsOf(client)

  // 1. Token + permissions
  let tokenOk = false
  if (!metaConfigured(env)) add('token', 'System user token', bad('META_ACCESS_TOKEN is not set.', 'Vercel → growiz-crm → Settings → Environment Variables → add META_ACCESS_TOKEN, then Redeploy.'))
  else {
    try {
      const me = await graph(env, 'me', { fields: 'id,name' })
      tokenOk = true
      let missing = []
      try {
        const perms = await graph(env, 'me/permissions')
        const granted = new Set((perms.data || []).filter((row) => row.status === 'granted').map((row) => row.permission))
        missing = REQUIRED_PERMISSIONS.filter((perm) => !granted.has(perm))
      } catch { missing = null }
      if (missing === null) add('token', 'System user token', warn(`Valid (${me.name || me.id}), but its permissions could not be read.`, 'Check the token at developers.facebook.com/tools/debug/accesstoken.'))
      else if (missing.length) add('token', 'System user token', bad(`Valid (${me.name || me.id}) but missing: ${missing.join(', ')}.`, 'Business Settings → System users → Growiz CRM → Generate new token with all 7 permissions → update META_ACCESS_TOKEN in Vercel → Redeploy.'))
      else add('token', 'System user token', ok(`Valid (${me.name || me.id}), all ${REQUIRED_PERMISSIONS.length} permissions granted.`))
    } catch (error) {
      add('token', 'System user token', bad(msg(error), 'Generate a new system user token and update META_ACCESS_TOKEN in Vercel, then Redeploy.'))
    }
  }

  // 2. Ad account
  let accountOk = false
  if (!account) add('adAccount', 'Ad account', bad('No ad account is linked to this client in the CRM.', 'Clients → open this client → Meta Ads → select their ad account.'))
  else if (!tokenOk) add('adAccount', 'Ad account', skip('Skipped until the token works.'))
  else {
    try {
      const row = await graph(env, account, { fields: 'name,account_status,currency,business{id,name}' })
      accountOk = true
      const status = Number(row.account_status)
      const owner = row.business?.name ? ` · owned by ${row.business.name}` : ''
      if (status === 1) add('adAccount', 'Ad account', ok(`${row.name || account} (${account})${owner} · Active.`))
      else add('adAccount', 'Ad account', warn(`${row.name || account} (${account})${owner} · ${ACCOUNT_STATUS[status] || `status ${status}`}.`, 'Fix billing or review in the client\'s Ads Manager → Account overview.'))
    } catch (error) {
      add('adAccount', 'Ad account', bad(denied(error) ? `The system user cannot open ${account}.` : msg(error), 'Client BM: share the ad account with Growiz (Partners). Growiz BM: Accounts → Ad accounts → this account → Assign people → Growiz CRM → Full control.'))
    }
  }

  // 3. Page + Leads access
  const sources = (await q('SELECT * FROM lead_sources WHERE client=? ORDER BY created_at', client.id).all()).results
  const metaSources = sources.filter((source) => source.kind === 'meta')
  let pageIds = [...new Set(metaSources.map((source) => String(safeParse(source.config, {}).pageId || '')).filter(Boolean))]
  let pageHint = ''
  if (!pageIds.length && accountOk) {
    try {
      const promoted = await graphAll(env, `${account}/promote_pages`, { fields: 'id,name' }, 10)
      pageIds = promoted.map((page) => String(page.id)).slice(0, 3)
      pageHint = ' (found from the ad account; connect its Meta forms to make it the lead source)'
    } catch { /* fall through to "no Page" */ }
  }
  if (!tokenOk) add('page', 'Facebook Page & Leads access', skip('Skipped until the token works.'))
  else if (!pageIds.length) add('page', 'Facebook Page & Leads access', warn('No Page found for this client.', 'Lead Connectivity → Connect Meta forms, or check the ad account has run ads from the client\'s Page.'))
  else {
    let pages = []
    try { pages = await listLeadPages(env) } catch (error) { add('page', 'Facebook Page & Leads access', bad(msg(error), 'Regenerate the token with pages_show_list and pages_read_engagement.')) }
    if (pages.length || !checks.some((check) => check.key === 'page')) {
      for (const pageId of pageIds) {
        const page = pages.find((item) => item.id === pageId)
        const label = `Page: ${page?.name || pageId}`
        if (!page) { add(`page-${pageId}`, label, bad(`The system user has no access to this Page${pageHint}.`, 'Client BM: share the Page with Growiz (Partners, full control). Growiz BM: Accounts → Pages → this Page → Assign people → Growiz CRM → Full control.')); continue }
        let tos = true
        try { const info = await graph({ ...env, META_ACCESS_TOKEN: page.token || env.META_ACCESS_TOKEN }, pageId, { fields: 'leadgen_tos_accepted' }); tos = info.leadgen_tos_accepted !== false } catch { /* not readable: don't block on it */ }
        try {
          await checkPageLeadAccess(env, pageId)
          if (!tos) add(`page-${pageId}`, label, warn(`Leads access works, but the Page has not accepted the Lead Ads terms${pageHint}.`, 'Page admin: accept facebook.com/legal/leadgen/tos before running Instant Forms.'))
          else add(`page-${pageId}`, label, ok(`Page assigned and leads readable${pageHint}.`))
        } catch (error) {
          add(`page-${pageId}`, label, bad(`Page assigned, but Meta refused its leads: ${msg(error)}`, 'Client BM: Integrations → Leads access → this Page → Partners → assign Growiz Media (and CRMs → assign the Growiz app). Also check leads_retrieval is on the token.'))
        }
      }
    }
  }

  // 4. Lead source + Meta lead IDs
  const metaLeadCount = Number((await q("SELECT COUNT(*) AS n FROM client_leads WHERE client=? AND created_at>? AND external_id GLOB '[0-9]*'", client.id, now - 28 * 86400000).first())?.n || 0)
  const allLeadCount = Number((await q('SELECT COUNT(*) AS n FROM client_leads WHERE client=? AND created_at>?', client.id, now - 28 * 86400000).first())?.n || 0)
  if (!sources.length) add('source', 'Lead source', bad('No lead source connected.', 'Lead Connectivity → Connect Meta forms (recommended) or Connect sheet.'))
  else {
    const broken = sources.filter((source) => source.status === 'error' || source.last_error)
    const sheetsWithoutId = sources.filter((source) => { const id = (safeParse(source.config, {}).mapping || {}).externalId; return source.kind === 'sheet' && !(Number.isInteger(Number(id)) && id !== null && id !== '' && Number(id) >= 0) })
    const names = `${metaSources.length} Meta form connection${metaSources.length === 1 ? '' : 's'}, ${sources.length - metaSources.length} sheet${sources.length - metaSources.length === 1 ? '' : 's'}`
    if (broken.length) add('source', 'Lead source', bad(`${names}; ${broken.length} failing: ${String(broken[0].last_error || 'sync error').slice(0, 160)}`, 'Open the source below → Sync now, and fix the error it shows.'))
    else if (allLeadCount && !metaLeadCount) add('source', 'Lead source', bad(`${names}; ${allLeadCount} leads in 28 days but none has a Meta lead ID, so none can be sent to Meta.`, sheetsWithoutId.length ? 'Map the sheet\'s id column (values like l:123…) to Lead ID, or connect Meta forms instead.' : 'Connect Meta forms for this client.'))
    else if (sheetsWithoutId.length && !metaSources.length) add('source', 'Lead source', warn(`${names}; the sheet has no Lead ID column mapped.`, 'Columns → map the id column to Lead ID, or connect Meta forms instead.'))
    else add('source', 'Lead source', ok(`${names}; ${metaLeadCount} of ${allLeadCount} leads in 28 days carry a Meta lead ID.`))
  }

  // 5. Dataset ownership + access
  let datasetOk = false
  if (!settings.datasetId) add('dataset', 'Dataset (pixel)', warn('No dataset chosen yet.', 'Conversions API card below → choose the client\'s dataset → Switch on.'))
  else if (!tokenOk) add('dataset', 'Dataset (pixel)', skip('Skipped until the token works.'))
  else {
    const clash = await q("SELECT name FROM records WHERE kind='client' AND id<>? AND json_extract(data,'$.capiDatasetId')=?", client.id, settings.datasetId).first()
    let own = null
    if (accountOk) { try { own = await listDatasets(env, account) } catch { own = null } }
    try {
      const info = await graph(env, settings.datasetId, { fields: 'id,name,last_fired_time' })
      datasetOk = true
      if (clash) add('dataset', 'Dataset (pixel)', bad(`${info.name || settings.datasetId} is also saved on ${clash.name}.`, 'Give each client their own dataset.'))
      else if (own && !own.some((dataset) => dataset.id === settings.datasetId)) add('dataset', 'Dataset (pixel)', bad(`${info.name || settings.datasetId} is not connected to this client's ad account.`, 'Client BM: Data sources → Datasets → this dataset → Connected assets → add the ad account. Or choose the right dataset.'))
      else add('dataset', 'Dataset (pixel)', ok(`${info.name || settings.datasetId} (${settings.datasetId}) · readable by the system user${own ? ' · on this client\'s ad account' : ''}.`))
    } catch (error) {
      add('dataset', 'Dataset (pixel)', bad(denied(error) ? `The system user cannot open dataset ${settings.datasetId}.` : msg(error), 'Client BM: share the dataset with Growiz (Partners, Manage). Growiz BM: Data sources → Datasets → this dataset → Assign people → Growiz CRM → Full control.'))
    }
  }

  // 6. Other systems sending lead stages to the same dataset
  if (datasetOk) {
    try {
      const stats = await graph(env, `${settings.datasetId}/stats`, { aggregation: 'event', start_time: String(Math.floor((now - 7 * 86400000) / 1000)) })
      const counts = new Map()
      for (const bucket of stats.data || []) for (const row of bucket.data || []) counts.set(row.value, (counts.get(row.value) || 0) + Number(row.count || 0))
      const foreign = [...counts.entries()].filter(([name]) => !OUR_EVENTS.has(name) && !WEB_EVENTS.has(name) && CRM_LIKE.test(name)).sort((a, b) => b[1] - a[1])
      if (foreign.length) add('senders', 'Other systems on this dataset', warn(`Lead-stage events not sent by Growiz CRM in the last 7 days: ${foreign.slice(0, 6).map(([name, count]) => `${name} (${count})`).join(', ')}.`, 'Another CRM or integration reports stages to this dataset. Keep one source only, or Meta sees each lead several times under different names.'))
      else add('senders', 'Other systems on this dataset', ok(counts.size ? 'Only Growiz CRM and website events in the last 7 days.' : 'No events in the last 7 days.'))
    } catch {
      add('senders', 'Other systems on this dataset', skip('Event stats could not be read for this dataset.'))
    }
  } else add('senders', 'Other systems on this dataset', skip('Needs a readable dataset.'))

  // 7. Conversions API delivery
  const summary = await capiSummary(db, client.id, now)
  if (!settings.enabled) add('capi', 'Conversions API delivery', warn('Switched off: no lead stages are sent to Meta.', settings.datasetId ? 'Conversions API card → Switch on.' : 'Choose a dataset, then Switch on.'))
  else if (summary.failed7d) add('capi', 'Conversions API delivery', bad(`${summary.failed7d} events failed in 7 days (retried every 10 minutes). Latest: ${summary.recent.find((row) => row.status === 'failed')?.message || 'see the log below'}`, 'Fix the failing check above; failed events resend automatically.'))
  else if (summary.metaLeads28d && summary.coverage < 60) add('capi', 'Conversions API delivery', warn(`On · ${summary.sent7d} sent in 7 days · coverage ${summary.coverage}% (Meta needs 60%+).`, 'Make sure every Meta lead is imported and the client updates stages.'))
  else add('capi', 'Conversions API delivery', ok(`On · ${summary.sent7d} sent in 7 days${summary.metaLeads28d ? ` · coverage ${summary.coverage}%` : ''}${summary.pending ? ` · ${summary.pending} waiting` : ''}.`))

  // 8. Scheduler
  const last = Number((await q("SELECT value FROM workspace_settings WHERE key='scheduler_last_call'").first())?.value || 0)
  if (!last) add('scheduler', 'Scheduler (every 10 min)', bad('Never called.', 'cron-job.org → GET /api/growiz/meta/sync every 10 minutes with Authorization: Bearer CRON_SECRET.'))
  else if (now - last > 20 * 60000) add('scheduler', 'Scheduler (every 10 min)', bad(`Last call ${Math.round((now - last) / 60000)} minutes ago.`, 'Check the cron-job.org job is enabled and its last runs succeed.'))
  else add('scheduler', 'Scheduler (every 10 min)', ok(`Last call ${Math.max(0, Math.round((now - last) / 60000))} min ago.`))

  const tally = { ok: 0, warn: 0, fail: 0, skip: 0 }
  for (const check of checks) tally[check.status]++
  return { checkedAt: now, overall: tally.fail ? 'fail' : tally.warn ? 'warn' : 'ok', tally, checks }
}
