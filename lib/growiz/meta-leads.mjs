// Meta Instant Form (lead ads) import, straight from Meta — no Google Sheet in between.
// Requires the app's `leads_retrieval` permission (approved in App Review), and the client's Page
// assigned to the Growiz system user with lead access (Page settings → Leads Access Manager).
import { graph, graphAll, MetaError } from './meta-ads.mjs'

const FIRST_IMPORT_DAYS = 90

function leadAccessError(error) {
  if (!(error instanceof MetaError)) return error
  if ([10, 200, 210, 230, 294].includes(Number(error.code)) || /leads_retrieval|permission/i.test(error.message)) {
    return new MetaError('Meta refused lead access. Check: 1) the app has leads_retrieval approved, 2) the Page is assigned to the Growiz system user, 3) Leads Access Manager on the Page allows the system user.', 403, error.code)
  }
  return error
}

/** Pages the Growiz system user can manage, with their page tokens (kept server-side only). */
export async function listLeadPages(env) {
  try {
    const pages = await graphAll(env, 'me/accounts', { fields: 'id,name,access_token,tasks' }, 300)
    return pages.map((page) => ({ id: String(page.id), name: page.name || String(page.id), token: page.access_token || '', canLeads: !Array.isArray(page.tasks) || page.tasks.some((task) => ['ADVERTISE', 'MANAGE', 'MODERATE'].includes(task)) }))
  } catch (error) { throw leadAccessError(error) }
}

async function pageEnv(env, pageId) {
  const page = (await listLeadPages(env)).find((item) => item.id === String(pageId))
  if (!page) throw new MetaError('This Page is not assigned to the Growiz system user. In Business settings → System users, add the Page.', 404)
  return { ...env, META_ACCESS_TOKEN: page.token || env.META_ACCESS_TOKEN, pageName: page.name }
}

export async function listLeadForms(env, pageId) {
  try {
    const scoped = await pageEnv(env, pageId)
    const forms = await graphAll(scoped, `${pageId}/leadgen_forms`, { fields: 'id,name,status,leads_count,created_time' }, 300)
    return { pageName: scoped.pageName, forms: forms.map((form) => ({ id: String(form.id), name: form.name || String(form.id), status: form.status || '', leadsCount: Number(form.leads_count || 0) })) }
  } catch (error) { throw leadAccessError(error) }
}

const FIELD = {
  full_name: 'name', name: 'name', first_name: 'firstName', last_name: 'lastName', phone_number: 'phone', phone: 'phone',
  email: 'email', city: 'city',
}

/** One Meta lead → the CRM's lead shape (same as a sheet row). */
export function metaLeadToLead(raw, formName, normalizePhone, now = Date.now()) {
  const values = {}
  const answers = []
  for (const field of Array.isArray(raw.field_data) ? raw.field_data : []) {
    const key = String(field.name || '').toLowerCase()
    const value = (Array.isArray(field.values) ? field.values : []).join(', ').trim()
    if (!value) continue
    if (FIELD[key] && !values[FIELD[key]]) values[FIELD[key]] = value
    else answers.push({ q: String(field.name || '').replace(/_/g, ' ').slice(0, 160), a: value.slice(0, 1000) })
  }
  const name = (values.name || [values.firstName, values.lastName].filter(Boolean).join(' ')).trim().slice(0, 160)
  const phone = normalizePhone(values.phone)
  const email = String(values.email || '').toLowerCase().slice(0, 254)
  const leadAt = Date.parse(raw.created_time || '')
  return {
    externalId: String(raw.id), legacyId: '', leadAt: Number.isFinite(leadAt) ? leadAt : now,
    name: name || phone || email || 'Meta lead', phone, email, city: String(values.city || '').slice(0, 120),
    campaign: String(raw.campaign_name || '').slice(0, 200), adset: String(raw.adset_name || '').slice(0, 200), ad: String(raw.ad_name || '').slice(0, 200), adId: /^\d{5,30}$/.test(String(raw.ad_id || '')) ? String(raw.ad_id) : '',
    form: String(formName || '').slice(0, 200), platform: String(raw.platform || '').toLowerCase().slice(0, 40), answers: answers.slice(0, 40),
  }
}

/** New leads for each selected form since the last sync (first sync: last 90 days). */
export async function fetchMetaLeads(env, config, normalizePhone, now = Date.now()) {
  try {
    const scoped = await pageEnv(env, config.pageId)
    const cursors = { ...(config.cursors || {}) }
    const leads = []
    for (const form of config.forms || []) {
      const since = Number(cursors[form.id] || Math.floor((now - FIRST_IMPORT_DAYS * 86400000) / 1000))
      const rows = await graphAll(scoped, `${form.id}/leads`, {
        fields: 'id,created_time,field_data,ad_id,ad_name,adset_name,campaign_name,form_id,platform,is_organic',
        filtering: [{ field: 'time_created', operator: 'GREATER_THAN', value: since - 60 }],
      }, 3000)
      let newest = since
      for (const raw of rows) {
        leads.push(metaLeadToLead(raw, form.name, normalizePhone, now))
        const created = Math.floor(Date.parse(raw.created_time || '') / 1000)
        if (Number.isFinite(created) && created > newest) newest = created
      }
      cursors[form.id] = newest
    }
    return { leads, cursors, pageName: scoped.pageName }
  } catch (error) { throw leadAccessError(error) }
}

export async function checkPageLeadAccess(env, pageId) {
  try {
    const scoped = await pageEnv(env, pageId)
    await graph(scoped, `${pageId}/leadgen_forms`, { fields: 'id', limit: '1' })
    return true
  } catch (error) { throw leadAccessError(error) }
}
