// Client lead pipeline.
//
// Privacy model (enforced here, on the server):
// - A client sees and manages every detail of their own leads, and nobody else's.
// - Owners, admins and the team members assigned to the client (team / marketer) only ever receive
//   counts and percentages from `leadStats`. No names, phone numbers, emails, answers or notes leave
//   the server for them.
// - Designers, video editors and other clients get nothing.
import { createHash, createSign, randomUUID } from 'node:crypto'
import { clientNotificationEmails, sendGrowizNotification } from './email-notifications.mjs'
import { fetchMetaLeads, listLeadForms, listLeadPages } from './meta-leads.mjs'
import { metaConfigured, MetaError } from './meta-ads.mjs'
import { runMetaHealthCheck } from './meta-health.mjs'
import { capiCatchUp, capiSettingsOf, capiSummary, listDatasets, sendStageEvents, sendTestEvent } from './capi.mjs'

export const LEAD_STAGES = ['new', 'contacted', 'interested', 'meeting', 'won', 'lost', 'unreachable', 'junk']
const QUALIFIED = new Set(['interested', 'meeting', 'won'])
const CONTACTED = new Set(['contacted', 'interested', 'meeting', 'won', 'lost', 'unreachable', 'junk'])
export const LOST_REASONS = ['Price too high', 'Not interested', 'Bought elsewhere', 'Wrong location', 'Just browsing', 'No budget', 'Other']
export const MEETING_LABELS = ['Meeting', 'Site visit', 'Appointment', 'Demo', 'Free trial']
/** Growiz Media's own sales pipeline uses the lead engine under this internal record (owner and admins only). */
export const AGENCY_CLIENT_ID = 'growiz-agency'
const DUPLICATE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000
export const LEAD_SYNC_MINUTES = 10
const MAX_SHEET_ROWS = 5000
const MONTH_FIRST_LOCALES = new Set(['en_US', 'en_PH', 'es_US', 'fil_PH', 'en'])
export const isMonthFirstLocale = (locale) => MONTH_FIRST_LOCALES.has(String(locale || ''))
const MAX_IMPORT_ROWS = 2000
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000

export class LeadError extends Error { constructor(status, message) { super(message); this.status = status } }
const fail = (status, message) => { throw new LeadError(status, message) }
const text = (value, max = 300) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

// ---------- Phone numbers (Pakistan first) ----------
export function normalizePhone(raw) {
  let value = String(raw ?? '').trim().replace(/^p:/i, '')
  if (!value) return ''
  let digits = value.replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.length === 11 && digits.startsWith('03')) digits = '92' + digits.slice(1)
  else if (digits.length === 10 && digits.startsWith('3')) digits = '92' + digits
  return digits.length >= 7 ? digits : ''
}
export function displayPhone(digits) {
  if (!digits) return ''
  if (digits.startsWith('92') && digits.length === 12) return `+92 ${digits.slice(2, 5)} ${digits.slice(5)}`
  // Local or incomplete numbers are shown as typed, without a misleading country code.
  return digits.startsWith('0') ? digits : '+' + digits
}

// ---------- Dates ----------
// monthFirst: the sheet's locale writes dates month-first (e.g. en_US: 12/10/2026 = 10 December).
export function parseLeadDate(raw, fallback = Date.now(), { monthFirst = false } = {}) {
  const value = String(raw ?? '').trim()
  if (!value) return fallback
  const iso = Date.parse(value)
  if (Number.isFinite(iso) && /\d{4}-\d{2}-\d{2}/.test(value)) return iso
  // Pakistan sheets usually write day first: 13/12/2026 14:05
  const match = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/i)
  if (match) {
    let [, a, b, y, h = '0', m = '0', s = '0', ampm] = match
    let day = Number(a), month = Number(b)
    if (monthFirst) [day, month] = [month, day]
    if (month > 12 && day <= 12) [day, month] = [month, day]
    let year = Number(y); if (year < 100) year += 2000
    let hour = Number(h); if (ampm) { hour = hour % 12 + (ampm.toLowerCase() === 'pm' ? 12 : 0) }
    const ms = Date.UTC(year, month - 1, day, hour, Number(m), Number(s)) - PKT_OFFSET_MS
    if (Number.isFinite(ms)) return ms
  }
  return Number.isFinite(iso) ? iso : fallback
}

// Date range for stats, in Pakistan time. Same presets as Ads Manager.
export function leadRange({ preset, since, until } = {}, now = Date.now()) {
  const dayStart = (ms) => { const d = new Date(ms + PKT_OFFSET_MS); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - PKT_OFFSET_MS }
  const DAY = 86400000
  const today = dayStart(now)
  const valid = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
  if (preset === 'custom' || (!preset && valid(since) && valid(until))) {
    if (!valid(since) || !valid(until)) fail(400, 'Choose a start and end date.')
    const from = Date.parse(since + 'T00:00:00Z') - PKT_OFFSET_MS, to = Date.parse(until + 'T00:00:00Z') - PKT_OFFSET_MS + DAY
    if (to <= from) fail(400, 'The end date must be after the start date.')
    return { from, to, preset: 'custom', since, until }
  }
  const d = new Date(today + PKT_OFFSET_MS)
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - PKT_OFFSET_MS
  const lastMonthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) - PKT_OFFSET_MS
  const ranges = {
    today: [today, today + DAY], yesterday: [today - DAY, today], last_7d: [today - 7 * DAY, today], last_14d: [today - 14 * DAY, today],
    last_30d: [today - 30 * DAY, today], last_90d: [today - 90 * DAY, today], this_month: [monthStart, today + DAY], last_month: [lastMonthStart, monthStart], maximum: [0, now + DAY],
  }
  const key = ranges[preset] ? preset : 'maximum'
  return { from: ranges[key][0], to: ranges[key][1], preset: key }
}

// ---------- Column mapping ----------
export const LEAD_FIELDS = ['externalId', 'leadDate', 'name', 'firstName', 'lastName', 'phone', 'email', 'city', 'campaign', 'adset', 'ad', 'form', 'platform']
const GUESSES = [
  ['externalId', /^(id|lead_?id|leadgen_?id|lead id)$/],
  ['leadDate', /^(created_?time|created|date|timestamp|submitted(_?at)?|time|lead date|date created)$/],
  ['firstName', /^first_?name$/],
  ['lastName', /^last_?name$/],
  ['name', /^(full_?name|name|customer_?name|full name|client name|your name)$/],
  ['phone', /(phone|mobile|whatsapp|contact_?number|cell|number)/],
  ['email', /e-?mail/],
  ['city', /^(city|location|your city|area)$/],
  ['campaign', /^campaign(_?name)?$/],
  ['adset', /^ad_?set(_?name)?$/],
  ['ad', /^ad(_?name)?$/],
  ['form', /^form(_?name)?$/],
  ['platform', /^platform$/],
]
// Meta's own export columns that are bookkeeping, not answers.
const IGNORED = /^(ad_?id|adset_?id|ad_?set_?id|campaign_?id|form_?id|is_?organic|lead_?status|inbox_?url|retailer_?item_?id|vehicle|home_listing)$/
const cleanHeader = (header) => String(header ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

export function guessMapping(headers) {
  const mapping = {}
  headers.forEach((header, index) => {
    const h = cleanHeader(header)
    if (!h) return
    for (const [field, pattern] of GUESSES) {
      if (mapping[field] === undefined && pattern.test(h)) { mapping[field] = index; return }
    }
  })
  return mapping
}

function cleanMapping(mapping, headerCount) {
  const out = {}
  for (const field of LEAD_FIELDS) {
    const index = mapping?.[field]
    if (index === undefined || index === null || index === '') continue
    const n = Number(index)
    if (Number.isInteger(n) && n >= 0 && n < headerCount) out[field] = n
  }
  if (out.name === undefined && out.firstName === undefined && out.phone === undefined && out.email === undefined) fail(400, 'Match at least the name, phone or email column.')
  return out
}

export const cleanAdId = (value) => (String(value ?? '').trim().match(/^(?:ag:)?(\d{5,30})$/) || [])[1] || ''
// Turns one sheet / CSV row into a lead, using the column mapping.
export function rowToLead(row, headers, mapping, now = Date.now(), { monthFirst = false } = {}) {
  const cell = (field) => mapping[field] === undefined ? '' : String(row[mapping[field]] ?? '').trim()
  const name = text(cell('name') || [cell('firstName'), cell('lastName')].filter(Boolean).join(' '), 160)
  const phoneKey = normalizePhone(cell('phone'))
  const email = text(cell('email'), 254).toLowerCase()
  const used = new Set(Object.values(mapping))
  const answers = []
  headers.forEach((header, index) => {
    if (used.has(index)) return
    const label = String(header ?? '').trim()
    const value = String(row[index] ?? '').trim()
    if (!label || !value || IGNORED.test(cleanHeader(label))) return
    answers.push({ q: label.replace(/_/g, ' ').slice(0, 160), a: value.slice(0, 1000) })
  })
  if (!name && !phoneKey && !email) return null
  // Meta exports carry the ad ID as "ag:123"; kept so results match the exact ad.
  const adIdColumn = headers.findIndex((header) => /^ad_?id$/.test(cleanHeader(header).replace(/ /g, '_')))
  const adId = adIdColumn < 0 ? '' : cleanAdId(row[adIdColumn])
  const leadAt = parseLeadDate(cell('leadDate'), now, { monthFirst })
  const ext = text(cell('externalId'), 120).replace(/^l:/i, '')
  // Without a Lead ID column, a row is recognised by its phone/email and date, so fixing a name never creates a second lead.
  const hash = (parts) => createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 24)
  const externalId = ext || 'k:' + hash([phoneKey, email, cell('leadDate')])
  const legacyId = ext ? '' : 'h:' + hash([phoneKey, email, name.toLowerCase(), cell('leadDate')])
  return {
    externalId, legacyId, leadAt, name: name || displayPhone(phoneKey) || email, phone: phoneKey, email,
    city: text(cell('city'), 120), campaign: text(cell('campaign'), 200), adset: text(cell('adset'), 200), ad: text(cell('ad'), 200),
    form: text(cell('form'), 200), platform: text(cell('platform'), 40).toLowerCase(), adId, answers: answers.slice(0, 40),
  }
}

// ---------- Google Sheets (service account, read-only) ----------
let tokenCache = { token: '', expires: 0, key: '' }
function serviceAccount(env) {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_SERVICE_ACCOUNT_JSON || ''
  if (!raw.trim()) return null
  try {
    const parsed = JSON.parse(raw)
    if (!parsed.client_email || !parsed.private_key) return null
    return { email: parsed.client_email, key: String(parsed.private_key).replace(/\\n/g, '\n'), tokenUri: parsed.token_uri || 'https://oauth2.googleapis.com/token' }
  } catch { return null }
}
// GOOGLE_SHEETS_BASE: local testing against a fake Sheets server only (ignored in production).
const fakeBase = (env) => process.env.VERCEL_ENV === 'production' ? '' : String(env.GOOGLE_SHEETS_BASE || '')
export const sheetsConfigured = (env) => Boolean(env.sheetsFetch || fakeBase(env) || serviceAccount(env))
export const serviceAccountEmail = (env) => serviceAccount(env)?.email || (fakeBase(env) ? 'growiz-leads@test.iam.gserviceaccount.com' : '')

async function googleToken(env, now = Date.now()) {
  const account = serviceAccount(env)
  if (!account) fail(400, 'Google Sheets is not connected yet. Add GOOGLE_SERVICE_ACCOUNT_JSON in Vercel.')
  if (tokenCache.token && tokenCache.key === account.email && tokenCache.expires > now + 60000) return tokenCache.token
  const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')
  const iat = Math.floor(now / 1000)
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: account.email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', aud: account.tokenUri, iat, exp: iat + 3600 })}`
  let signature
  try { signature = createSign('RSA-SHA256').update(unsigned).sign(account.key).toString('base64url') }
  catch { fail(500, 'The Google key in Vercel could not be read. Paste the whole JSON file again.') }
  const response = await fetch(account.tokenUri, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }) })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || !body.access_token) fail(502, 'Google refused the CRM key. Check GOOGLE_SERVICE_ACCOUNT_JSON in Vercel.')
  tokenCache = { token: body.access_token, expires: now + Number(body.expires_in || 3600) * 1000, key: account.email }
  return body.access_token
}

async function sheetsGet(env, path) {
  if (env.sheetsFetch) return env.sheetsFetch(path)
  const base = fakeBase(env)
  const token = base ? 'local' : await googleToken(env)
  let response
  try { response = await fetch(`${base || 'https://sheets.googleapis.com/v4'}/${path}`, { headers: { authorization: `Bearer ${token}` } }) }
  catch { fail(502, 'Google Sheets could not be reached. Try again in a minute.') }
  const body = await response.json().catch(() => ({}))
  if (response.status === 403) fail(403, `The CRM can't open this sheet. Share it with ${serviceAccountEmail(env)} as Viewer.`)
  if (response.status === 404) fail(404, 'Sheet not found. Check the link.')
  if (!response.ok) fail(502, body?.error?.message ? `Google Sheets: ${String(body.error.message).slice(0, 160)}` : 'Google Sheets could not be read right now.')
  return body
}

export function parseSheetUrl(url) {
  const value = String(url || '').trim()
  const id = value.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{20,})/)?.[1] || (/^[a-zA-Z0-9-_]{30,}$/.test(value) ? value : '')
  if (!id) fail(400, 'Paste the full Google Sheet link (it contains /spreadsheets/d/…).')
  const gid = value.match(/[#&?]gid=(\d+)/)?.[1] || ''
  return { spreadsheetId: id, gid }
}

async function readSheet(env, spreadsheetId, tab) {
  const range = encodeURIComponent(`'${String(tab).replace(/'/g, "''")}'`)
  const body = await sheetsGet(env, `spreadsheets/${spreadsheetId}/values/${range}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`)
  return Array.isArray(body.values) ? body.values : []
}

const headerRowOf = (rows) => Math.max(0, rows.findIndex((row) => Array.isArray(row) && row.filter((cell) => String(cell ?? '').trim()).length >= 2))

// Looks at a sheet without reading any lead: tab names, the header row and a suggested mapping.
export async function inspectSheet(env, url, tab) {
  const { spreadsheetId, gid } = parseSheetUrl(url)
  const meta = await sheetsGet(env, `spreadsheets/${spreadsheetId}?fields=properties(title,locale),sheets.properties(title,sheetId)`)
  const tabs = (meta.sheets || []).map((sheet) => ({ title: sheet.properties.title, id: String(sheet.properties.sheetId) }))
  if (!tabs.length) fail(404, 'This spreadsheet has no tabs.')
  const chosen = tabs.find((item) => item.title === tab) || tabs.find((item) => gid && item.id === gid) || tabs[0]
  const rows = await readSheet(env, spreadsheetId, chosen.title)
  const headerIndex = headerRowOf(rows)
  const headers = (rows[headerIndex] || []).map((cell) => String(cell ?? '').trim()).slice(0, 80)
  const dataRows = rows.slice(headerIndex + 1).filter((row) => row.some((cell) => String(cell ?? '').trim())).length
  return { spreadsheetId, locale: meta.properties?.locale || '', title: meta.properties?.title || 'Spreadsheet', tabs: tabs.map((item) => item.title), tab: chosen.title, headers, rowCount: dataRows, mapping: guessMapping(headers) }
}

// ---------- Storing leads ----------
const leadJson = (row) => ({
  id: row.id, source: row.source, sourceId: row.source_id || '', name: row.name || '', phone: row.phone || '', phoneDisplay: displayPhone(row.phone || ''), email: row.email || '',
  city: row.city || '', campaign: row.campaign || '', adset: row.adset || '', ad: row.ad || '', form: row.form || '', platform: row.platform || '',
  answers: safeParse(row.answers, []), stage: row.stage, lostReason: row.lost_reason || '', dealValue: Number(row.deal_value || 0), dealCurrency: dealCurrency(row.deal_currency), followUp: row.follow_up || '',
  firstContactAt: Number(row.first_contact_at || 0), qualifiedAt: Number(row.qualified_at || 0), leadAt: Number(row.lead_at), createdAt: Number(row.created_at),
  updatedAt: Number(row.updated_at), duplicateOf: row.duplicate_of || '', assignee: row.assignee || '', activity: safeParse(row.activity, []), version: Number(row.version || 1),
})
function safeParse(value, fallback) { try { const parsed = JSON.parse(value || ''); return parsed ?? fallback } catch { return fallback } }

// Inserts new leads and refreshes the source fields of leads seen before. Pipeline work (stage, notes) is never overwritten.
export async function storeLeads(db, client, source, sourceId, leads, now = Date.now()) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  if (!leads.length) return { added: 0, updated: 0, duplicates: 0 }
  const existing = new Map((await q('SELECT id,external_id,name,phone,email,city,campaign,adset,ad,ad_id,form,answers FROM client_leads WHERE client=? AND source_id=?', client, sourceId).all()).results.map((row) => [row.external_id, row]))
  const removed = new Set((await q('SELECT external_id FROM lead_tombstones WHERE client=? AND source_id=?', client, sourceId).all()).results.map((row) => row.external_id))
  // The same Meta lead can arrive from a sheet and straight from Meta: its lead ID is imported only once per client.
  const realIds = [...new Set(leads.map((lead) => lead.externalId).filter((id) => /^\d+$/.test(id)))]
  const elsewhere = new Set()
  for (let i = 0; i < realIds.length; i += 300) {
    const chunk = realIds.slice(i, i + 300)
    const rows = (await q(`SELECT external_id FROM client_leads WHERE client=? AND source_id<>? AND external_id IN (${chunk.map(() => '?').join(',')}) UNION SELECT external_id FROM lead_tombstones WHERE client=? AND external_id IN (${chunk.map(() => '?').join(',')})`, client, sourceId, ...chunk, client, ...chunk).all()).results
    for (const row of rows) elsewhere.add(row.external_id)
  }
  const recentPhones = new Map((await q('SELECT id,phone FROM client_leads WHERE client=? AND phone<>\'\' AND lead_at>? ORDER BY lead_at ASC', client, now - DUPLICATE_WINDOW_MS * 2).all()).results.map((row) => [row.phone, row.id]))
  const writes = []
  let added = 0, updated = 0, duplicates = 0
  const seen = new Set()
  // Oldest first, so a repeat enquiry (not the original) is the one flagged as a duplicate.
  for (const lead of [...leads].sort((a, b) => a.leadAt - b.leadAt)) {
    if (seen.has(lead.externalId)) continue
    seen.add(lead.externalId)
    // Leads the client deleted stay deleted, even though the row is still in the sheet.
    if (removed.has(lead.externalId) || (lead.legacyId && removed.has(lead.legacyId)) || elsewhere.has(lead.externalId)) continue
    const answers = JSON.stringify(lead.answers || [])
    const old = existing.get(lead.externalId) || (lead.legacyId ? existing.get(lead.legacyId) : undefined)
    if (old) {
      if (old.name !== lead.name || old.phone !== lead.phone || old.email !== lead.email || old.city !== lead.city || old.campaign !== lead.campaign || old.adset !== lead.adset || old.ad !== lead.ad || (lead.adId && old.ad_id !== lead.adId) || old.form !== lead.form || old.answers !== answers) {
        writes.push(q('UPDATE client_leads SET name=?,phone=?,email=?,city=?,campaign=?,adset=?,ad=?,ad_id=?,form=?,answers=?,updated_at=? WHERE id=?', lead.name, lead.phone, lead.email, lead.city, lead.campaign, lead.adset, lead.ad, lead.adId || old.ad_id || '', lead.form, answers, now, old.id))
        updated++
      }
      continue
    }
    const duplicateOf = lead.phone && recentPhones.get(lead.phone) || ''
    if (duplicateOf) duplicates++
    const id = randomUUID()
    if (lead.phone && !duplicateOf) recentPhones.set(lead.phone, id)
    const activity = JSON.stringify([{ at: now, type: 'created', text: source === 'sheet' || source === 'meta' ? 'Received from ad lead form' : source === 'csv' ? 'Imported from CSV' : source === 'meta' ? 'Received from Meta lead form' : 'Added manually' }])
    writes.push(q(`INSERT INTO client_leads(id,client,source,source_id,external_id,name,phone,email,city,campaign,adset,ad,ad_id,form,platform,answers,stage,lead_at,created_at,updated_at,duplicate_of,activity,version)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'new',?,?,?,?,?,1) ON CONFLICT(client,source_id,external_id) DO NOTHING`,
    id, client, source, sourceId, lead.externalId, lead.name, lead.phone, lead.email, lead.city, lead.campaign, lead.adset, lead.ad, lead.adId || '', lead.form, lead.platform || '', answers, Math.min(lead.leadAt, now), now, now, duplicateOf, activity))
    added++
  }
  for (let i = 0; i < writes.length; i += 200) await db.batch(writes.slice(i, i + 200))
  return { added, updated, duplicates }
}

// Tells the client's logins about new leads (email preference "New leads"). Never includes lead details.
export async function notifyNewLeads(db, env, client, added, now = Date.now()) {
  if (!env.RESEND_API_KEY && !env.sendEmail) return 0
  try {
    // New leads in the agency's own pipeline go to the owner and admins.
    const emails = client === AGENCY_CLIENT_ID ? (await db.prepare("SELECT email FROM members WHERE active=1 AND role IN ('owner','admin')").bind().all()).results.map((row) => row.email) : await clientNotificationEmails(db, client)
    if (!emails.length) return 0
    return await sendGrowizNotification(db, env, { id: `new-leads:${client}:${Math.floor(now / 60000)}`, emails, preference: 'newLeads', subject: `${added} new lead${added === 1 ? '' : 's'} in your Growiz portal`, summary: `You have ${added} new lead${added === 1 ? '' : 's'} waiting. Call or WhatsApp them quickly: leads contacted within an hour convert far better.`, href: '/#leads' }, env.sendEmail)
  } catch (error) { console.error('[Growiz CRM] New-lead email failed.', error); return 0 }
}

// ---------- Google Sheet sources ----------
const sourceJson = (row, includeConfig) => {
  const config = safeParse(row.config, {})
  return {
    id: row.id, client: row.client, kind: row.kind, status: row.status || 'ok', lastSyncedAt: Number(row.last_synced_at || 0), lastError: row.last_error || '', lastCount: Number(row.last_count || 0),
    title: row.kind === 'meta' ? (config.pageName || 'Facebook Page') : config.title || '', tab: row.kind === 'meta' ? (config.forms || []).map((form) => form.name).join(', ') : config.tab || '',
    ...(row.kind === 'meta' ? { pageId: config.pageId || '', formIds: (config.forms || []).map((form) => form.id) } : {}),
    ...(includeConfig ? { url: config.url || '', spreadsheetId: config.spreadsheetId || '', mapping: config.mapping || {}, headers: config.headers || [] } : {}),
  }
}

export async function syncSource(db, env, source, now = Date.now()) {
  if (source.kind === 'meta') return syncMetaSource(db, env, source, now)
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const config = safeParse(source.config, {})
  // Claim the source so two syncs never run at once.
  const claim = await q("UPDATE lead_sources SET status='syncing',sync_started=? WHERE id=? AND (status<>'syncing' OR sync_started<?)", now, source.id, now - 5 * 60000).run()
  if (!Number(claim?.meta?.changes ?? 1)) return { skipped: true }
  try {
    const [rows, meta] = await Promise.all([
      readSheet(env, config.spreadsheetId, config.tab),
      sheetsGet(env, `spreadsheets/${config.spreadsheetId}?fields=properties.locale`).catch(() => ({})),
    ])
    const headerIndex = headerRowOf(rows)
    const headers = (rows[headerIndex] || []).map((cell) => String(cell ?? '').trim())
    const mapping = config.mapping || {}
    const monthFirst = isMonthFirstLocale(meta?.properties?.locale || config.locale)
    // New leads are appended at the bottom, so a very long sheet is read from its newest rows.
    const dataRows = rows.slice(headerIndex + 1)
    const leads = dataRows.slice(Math.max(0, dataRows.length - MAX_SHEET_ROWS)).map((row) => rowToLead(row, headers, mapping, now, { monthFirst })).filter(Boolean)
    const result = await storeLeads(db, source.client, 'sheet', source.id, leads, now)
    await q("UPDATE lead_sources SET status='ok',last_synced_at=?,last_error='',last_count=? WHERE id=?", now, leads.length, source.id).run()
    // The first import of a sheet is history, not news: only later syncs alert the client.
    if (result.added && Number(source.last_synced_at || 0) > 0) await notifyNewLeads(db, env, source.client, result.added, now)
    return { ...result, rows: leads.length }
  } catch (error) {
    const message = error instanceof LeadError ? error.message : 'The sheet could not be synced. Try again in a minute.'
    if (!(error instanceof LeadError)) console.error('[Growiz CRM] Lead sheet sync failed.', error)
    await q("UPDATE lead_sources SET status='error',last_synced_at=?,last_error=? WHERE id=?", now, message, source.id).run()
    return { error: message }
  }
}

// Meta lead forms: new leads since the last sync, straight from Meta.
async function syncMetaSource(db, env, source, now = Date.now()) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const config = safeParse(source.config, {})
  const claim = await q("UPDATE lead_sources SET status='syncing',sync_started=? WHERE id=? AND (status<>'syncing' OR sync_started<?)", now, source.id, now - 5 * 60000).run()
  if (!Number(claim?.meta?.changes ?? 1)) return { skipped: true }
  try {
    const { leads, cursors, pageName } = await fetchMetaLeads(env, config, normalizePhone, now)
    const result = await storeLeads(db, source.client, 'meta', source.id, leads, now)
    await q("UPDATE lead_sources SET status='ok',last_synced_at=?,last_error='',last_count=last_count+?,config=? WHERE id=?", now, result.added, JSON.stringify({ ...config, cursors, pageName: pageName || config.pageName }), source.id).run()
    if (result.added && Number(source.last_synced_at || 0) > 0) await notifyNewLeads(db, env, source.client, result.added, now)
    return { ...result, rows: leads.length }
  } catch (error) {
    const message = error instanceof MetaError || error instanceof LeadError ? error.message : 'Meta leads could not be synced. Try again in a minute.'
    if (!(error instanceof MetaError || error instanceof LeadError)) console.error('[Growiz CRM] Meta lead sync failed.', error)
    await q("UPDATE lead_sources SET status='error',last_synced_at=?,last_error=? WHERE id=?", now, message, source.id).run()
    return { error: message }
  }
}

// Syncs every sheet / Meta form source that is due (every 10 minutes), optionally only for one client.
export async function syncDueLeadSources(db, env, { client = '', force = false, limit = 20, now = Date.now() } = {}) {
  const kinds = [sheetsConfigured(env) ? 'sheet' : '', metaConfigured(env) ? 'meta' : ''].filter(Boolean)
  if (!kinds.length) return { synced: 0 }
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const due = force ? 0 : now - LEAD_SYNC_MINUTES * 60000
  const rows = (await q(`SELECT * FROM lead_sources WHERE kind IN (${kinds.map(() => '?').join(',')}) ${client ? 'AND client=?' : ''} AND last_synced_at<=? ORDER BY last_synced_at ASC LIMIT ?`, ...kinds, ...(client ? [client] : []), due, limit).all()).results
  let synced = 0, added = 0
  for (const row of rows) { const result = await syncSource(db, env, row, now); if (!result.skipped) { synced++; added += result.added || 0 } }
  return { synced, added }
}

// ---------- Stats (counts only) ----------
export const DEAL_CURRENCIES = ['PKR', 'USD', 'AED', 'SAR', 'GBP', 'EUR', 'AUD']
const dealCurrency = (value, fallback = 'PKR') => { const code = String(value || '').toUpperCase(); return DEAL_CURRENCIES.includes(code) ? code : fallback }

function emptyCounts() { return { total: 0, byStage: Object.fromEntries(LEAD_STAGES.map((stage) => [stage, 0])), contacted: 0, qualified: 0, duplicates: 0, wonValue: 0, wonByCurrency: {}, responseMinutesTotal: 0, responded: 0, overdueFollowUps: 0, waiting24h: 0 } }
function addLead(counts, row, now) {
  counts.total++
  if (counts.byStage[row.stage] !== undefined) counts.byStage[row.stage]++
  if (CONTACTED.has(row.stage) || Number(row.first_contact_at)) counts.contacted++
  if (QUALIFIED.has(row.stage) || Number(row.qualified_at)) counts.qualified++
  if (row.duplicate_of) counts.duplicates++
  if (row.stage === 'won') { const value = Number(row.deal_value || 0), code = dealCurrency(row.deal_currency); if (code === 'PKR') counts.wonValue += value; if (value) counts.wonByCurrency[code] = (counts.wonByCurrency[code] || 0) + value }
  const firstContact = Number(row.first_contact_at || 0)
  if (firstContact) { counts.responseMinutesTotal += Math.max(0, (firstContact - Math.max(Number(row.lead_at), Number(row.created_at))) / 60000); counts.responded++ }
  if (row.stage === 'new' && now - Math.max(Number(row.lead_at), Number(row.created_at)) > 24 * 3600000) counts.waiting24h++
  if (row.follow_up && !['won', 'lost', 'junk'].includes(row.stage) && row.follow_up < new Date(now + PKT_OFFSET_MS).toISOString().slice(0, 10)) counts.overdueFollowUps++
}
function finish(counts) {
  const { responseMinutesTotal, responded, byStage, ...rest } = counts
  // Top-level shortcuts for the outcome stages; `contacted` / `qualified` are "reached at least" counts.
  return { ...rest, byStage, new: byStage.new, won: byStage.won, lost: byStage.lost, junk: byStage.junk, unreachable: byStage.unreachable, avgResponseMinutes: responded ? Math.round(responseMinutesTotal / responded) : null }
}

export async function leadStats(db, client, range, now = Date.now()) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const rows = (await q('SELECT stage,campaign,adset,ad,form,source,deal_value,deal_currency,first_contact_at,qualified_at,lead_at,created_at,duplicate_of,follow_up FROM client_leads WHERE client=? AND lead_at>=? AND lead_at<?', client, range.from, range.to).all()).results
  const totals = emptyCounts()
  const groups = { campaign: new Map(), ad: new Map(), source: new Map() }
  const daily = new Map()
  for (const row of rows) {
    addLead(totals, row, now)
    const keys = { campaign: row.campaign || '(no campaign)', ad: [row.campaign || '', row.ad || '(no ad)'].join('\u0001'), source: row.source }
    for (const [name, key] of Object.entries(keys)) { if (!groups[name].has(key)) groups[name].set(key, emptyCounts()); addLead(groups[name].get(key), row, now) }
    const day = new Date(Number(row.lead_at) + PKT_OFFSET_MS).toISOString().slice(0, 10)
    const bucket = daily.get(day) || { date: day, total: 0, qualified: 0, junk: 0, won: 0 }
    bucket.total++; if (QUALIFIED.has(row.stage) || Number(row.qualified_at)) bucket.qualified++; if (row.stage === 'junk') bucket.junk++; if (row.stage === 'won') bucket.won++
    daily.set(day, bucket)
  }
  const list = (map, split) => [...map.entries()].map(([key, counts]) => ({ ...(split ? { campaign: key.split('\u0001')[0], ad: key.split('\u0001')[1] } : { name: key }), ...finish(counts) })).sort((a, b) => b.total - a.total)
  return { totals: finish(totals), campaigns: list(groups.campaign), ads: list(groups.ad, true), sources: list(groups.source), daily: [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)) }
}

// ---------- Actions ----------
// ctx: { db, env, u, admin, read, visible, canManageCampaigns, adsReport, metaConfigured, normalizeAccountId, readMetaSyncSettings }
export async function leadAction(b, ctx) {
  const { db, env, u, admin } = ctx
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const now = Date.now()
  const isClient = u.role === 'client'
  const clientOnly = () => { if (!isClient || !u.client) fail(403, 'Only the client can open their leads.') }
  // Owner/admin, or a team member / marketer assigned to this client (counts only).
  const statsClient = async (id) => {
    const clientId = isClient ? u.client : String(id || '')
    if (!isClient && !(admin || ctx.canManageCampaigns(u.role))) fail(403, 'Lead quality is available to the owner, admins and the client team.')
    const record = await ctx.read(clientId)
    if (record?.kind !== 'client' || !ctx.visible(record, u)) fail(404, 'Client unavailable.')
    return record
  }
  const isStaff = Boolean(u.clientStaff)
  const loadLead = async (id) => {
    const row = await q('SELECT * FROM client_leads WHERE id=? AND client=?', String(id || ''), u.client).first()
    // Staff only open leads assigned to them.
    if (!row || (isStaff && row.assignee !== u.email)) fail(404, 'Lead not found.')
    return row
  }
  // People a client admin can assign leads to: their staff and the client's own logins.
  // Accountants and viewers never work leads, so they are not offered as assignees.
  const assignablePeople = async () => u.client === AGENCY_CLIENT_ID ? (await q("SELECT email,display_name FROM members WHERE role IN ('owner','admin') AND active=1 ORDER BY display_name,email").all()).results.map((row) => ({ email: row.email, name: row.display_name || row.email.split('@')[0], staff: false })) : (await q("SELECT m.email,m.display_name,EXISTS(SELECT 1 FROM client_staff s WHERE s.email=m.email) AS staff FROM members m WHERE m.role='client' AND m.client=? AND m.active=1 AND m.email NOT IN (SELECT email FROM client_staff WHERE role IN ('accountant','viewer')) ORDER BY m.display_name,m.email", u.client).all()).results.map((row) => ({ email: row.email, name: row.display_name || row.email.split('@')[0], staff: Boolean(Number(row.staff)) }))
  const clientRecordOf = async () => ctx.read(u.client)
  const pushStages = async (items) => {
    if (!items.length) return
    const client = await clientRecordOf()
    if (client) await sendStageEvents(db, env, client, items, { now })
  }
  const activityWith = (row, entry) => JSON.stringify([...safeParse(row.activity, []), { at: now, by: u.display_name || 'You', ...entry }].slice(-200))

  switch (b.action) {
    case 'leadsList': {
      clientOnly()
      const rows = (await q(`SELECT * FROM client_leads WHERE client=? ${isStaff ? 'AND assignee=?' : ''} ORDER BY lead_at DESC, created_at DESC LIMIT 5000`, u.client, ...(isStaff ? [u.email] : [])).all()).results
      const record = await ctx.read(u.client)
      // Clients never see which sheet or account feeds their pipeline.
      return { isStaff, people: isStaff ? [] : await assignablePeople(), leads: rows.map(leadJson), sources: [], meetingLabel: MEETING_LABELS.includes(record?.data?.leadMeetingLabel) ? record.data.leadMeetingLabel : 'Meeting', lostReasons: LOST_REASONS }
    }
    case 'leadsSeen': {
      clientOnly()
      await q("INSERT INTO workspace_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", 'leads_seen:' + u.email, String(now)).run()
      return { ok: true }
    }
    case 'leadsSyncTick': {
      // The open Leads page (client) or Lead quality page (team) asks for a refresh; sheets only sync when due.
      const record = await statsClient(b.client)
      const result = await syncDueLeadSources(db, env, { client: record.id, limit: 5 })
      return { synced: result.synced || 0, added: result.added || 0 }
    }
    case 'leadSave': {
      clientOnly()
      const input = b.lead && typeof b.lead === 'object' ? b.lead : {}
      if (!b.id) {
        const name = text(input.name, 160), phone = normalizePhone(input.phone), email = text(input.email, 254).toLowerCase()
        if (!name && !phone && !email) fail(400, 'Enter a name, phone number or email.')
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Enter a valid email.')
        const lead = { externalId: 'm:' + randomUUID(), leadAt: now, name: name || displayPhone(phone) || email, phone, email, city: text(input.city, 120), campaign: text(input.campaign, 200), adset: '', ad: '', form: text(input.form || 'Manual entry', 200), answers: input.notes ? [{ q: 'Notes', a: text(input.notes, 1000) }] : [] }
        await storeLeads(db, u.client, 'manual', 'manual', [lead], now)
        const assignee = isStaff ? u.email : String(input.assignee || '').toLowerCase()
        if (assignee) {
          if (!isStaff && !(await assignablePeople()).some((person) => person.email === assignee)) fail(400, 'Choose someone from your team.')
          await q('UPDATE client_leads SET assignee=? WHERE client=? AND source_id=? AND external_id=?', assignee, u.client, 'manual', lead.externalId).run()
        }
        const created = await q('SELECT * FROM client_leads WHERE client=? AND source_id=? AND external_id=?', u.client, 'manual', lead.externalId).first()
        return { ok: true, lead: leadJson(created) }
      }
      const row = await loadLead(b.id)
      if (b.version !== undefined && Number(b.version) !== Number(row.version)) fail(409, 'This lead changed in another window. Refresh and try again.')
      const sets = [], args = [], log = []
      const set = (column, value) => { sets.push(`${column}=?`); args.push(value) }
      if (input.stage !== undefined && input.stage !== row.stage) {
        const stage = String(input.stage)
        if (!LEAD_STAGES.includes(stage)) fail(400, 'Choose a valid stage.')
        set('stage', stage)
        if (stage !== 'new' && !Number(row.first_contact_at)) { set('first_contact_at', now); row.first_contact_at = now }
        if (QUALIFIED.has(stage) && !Number(row.qualified_at)) set('qualified_at', now)
        if (stage === 'lost') { const reason = text(input.lostReason, 120); if (!reason) fail(400, 'Pick a reason for losing this lead.'); set('lost_reason', reason) }
        if (stage === 'won') { const value = Number(input.dealValue ?? row.deal_value ?? 0); if (!Number.isFinite(value) || value < 0 || value > 1e12) fail(400, 'Enter a valid deal value.'); set('deal_value', value); set('deal_currency', dealCurrency(input.dealCurrency, dealCurrency(row.deal_currency))) }
        log.push({ type: 'stage', from: row.stage, to: stage, text: `Stage: ${row.stage} → ${stage}${stage === 'lost' ? ` (${text(input.lostReason, 120)})` : ''}` })
      } else {
        if (input.lostReason !== undefined && row.stage === 'lost') set('lost_reason', text(input.lostReason, 120))
        if (input.dealValue !== undefined) { const value = Number(input.dealValue || 0); if (!Number.isFinite(value) || value < 0 || value > 1e12) fail(400, 'Enter a valid deal value.'); set('deal_value', value) }
        if (input.dealCurrency !== undefined) { if (!DEAL_CURRENCIES.includes(String(input.dealCurrency).toUpperCase())) fail(400, 'Choose a supported currency.'); set('deal_currency', dealCurrency(input.dealCurrency)) }
      }
      if (input.followUp !== undefined) {
        const date = String(input.followUp || '')
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) fail(400, 'Pick a valid follow-up date.')
        if (date !== (row.follow_up || '')) { set('follow_up', date); log.push({ type: 'followUp', text: date ? `Follow-up set for ${date}` : 'Follow-up cleared' }) }
      }
      for (const [key, max] of [['name', 160], ['city', 120]]) if (input[key] !== undefined && text(input[key], max) !== (row[key] || '')) set(key, text(input[key], max))
      if (input.email !== undefined) { const email = text(input.email, 254).toLowerCase(); if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Enter a valid email.'); if (email !== (row.email || '')) set('email', email) }
      if (input.phone !== undefined) { const phone = normalizePhone(input.phone); if (input.phone && !phone) fail(400, 'Enter a valid phone number.'); if (phone !== (row.phone || '')) set('phone', phone) }
      if (b.contact) {
        const channel = ['call', 'whatsapp', 'email'].includes(b.contact) ? b.contact : 'call'
        if (!Number(row.first_contact_at)) set('first_contact_at', now)
        log.push({ type: 'contact', text: channel === 'whatsapp' ? 'Opened WhatsApp' : channel === 'email' ? 'Opened email' : 'Called' })
      }
      if (input.assignee !== undefined && !isStaff) {
        const assignee = String(input.assignee || '').toLowerCase()
        const people = await assignablePeople()
        if (assignee && !people.some((person) => person.email === assignee)) fail(400, 'Choose someone from your team.')
        if (assignee !== (row.assignee || '')) { set('assignee', assignee); log.push({ type: 'assign', text: assignee ? `Assigned to ${people.find((person) => person.email === assignee)?.name || assignee}` : 'Unassigned' }) }
      }
      const note = text(b.note, 2000)
      if (note) log.push({ type: 'note', text: note })
      if (!sets.length && !log.length) return { ok: true, lead: leadJson(row) }
      let activity = row.activity
      for (const entry of log) activity = activityWith({ activity }, entry)
      set('activity', activity); set('updated_at', now)
      await q(`UPDATE client_leads SET ${sets.join(',')},version=version+1 WHERE id=? AND client=?`, ...args, row.id, u.client).run()
      const updated = await q('SELECT * FROM client_leads WHERE id=?', row.id).first()
      // Tell Meta how the lead progressed (Conversions API), when the client has it switched on.
      if (input.stage !== undefined && input.stage !== row.stage) await pushStages([{ lead: updated, stage: updated.stage }])
      return { ok: true, lead: leadJson(updated) }
    }
    case 'leadsBulkStage': {
      clientOnly()
      const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))].slice(0, 500) : []
      const stage = String(b.stage || '')
      if (!ids.length) fail(400, 'Select leads first.')
      if (!LEAD_STAGES.includes(stage) || stage === 'lost' || stage === 'won') fail(400, 'Choose a stage. Won and Lost are set one lead at a time.')
      const rows = (await q(`SELECT * FROM client_leads WHERE client=? ${isStaff ? 'AND assignee=?' : ''} AND id IN (${ids.map(() => '?').join(',')})`, u.client, ...(isStaff ? [u.email] : []), ...ids).all()).results
      const moving = rows.filter((row) => row.stage !== stage)
      await db.batch(moving.map((row) => q(`UPDATE client_leads SET stage=?,first_contact_at=CASE WHEN ?<>'new' AND first_contact_at=0 THEN ? ELSE first_contact_at END,qualified_at=CASE WHEN ? IN ('interested','meeting') AND qualified_at=0 THEN ? ELSE qualified_at END,activity=?,updated_at=?,version=version+1 WHERE id=? AND client=?`,
        stage, stage, now, stage, now, activityWith(row, { type: 'stage', from: row.stage, to: stage, text: `Stage: ${row.stage} → ${stage}` }), now, row.id, u.client)))
      await pushStages(moving.map((row) => ({ lead: { ...row, stage }, stage })))
      return { ok: true, updated: rows.length }
    }
    case 'leadsBulkAssign': {
      clientOnly()
      if (isStaff) fail(403, 'Only your business owner can assign leads.')
      const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))].slice(0, 500) : []
      const assignee = String(b.assignee || '').toLowerCase()
      const people = await assignablePeople()
      if (!ids.length) fail(400, 'Select leads first.')
      if (assignee && !people.some((person) => person.email === assignee)) fail(400, 'Choose someone from your team.')
      const name = people.find((person) => person.email === assignee)?.name || assignee
      const rows = (await q(`SELECT * FROM client_leads WHERE client=? AND id IN (${ids.map(() => '?').join(',')})`, u.client, ...ids).all()).results
      await db.batch(rows.filter((row) => (row.assignee || '') !== assignee).map((row) => q('UPDATE client_leads SET assignee=?,activity=?,updated_at=?,version=version+1 WHERE id=? AND client=?', assignee, activityWith(row, { type: 'assign', text: assignee ? `Assigned to ${name}` : 'Unassigned' }), now, row.id, u.client)))
      return { ok: true, updated: rows.length }
    }
    case 'clientStaffList':
    case 'clientStaffSave':
    case 'clientStaffRole':
    case 'clientStaffRemove': {
      clientOnly()
      if (isStaff || (u.clientRole && u.clientRole !== 'owner')) fail(403, 'Only your business owner can manage the team.')
      const staffRole = String(b.role || 'sales')
      if (['clientStaffSave', 'clientStaffRole'].includes(b.action) && !CLIENT_TEAM_ROLES.includes(staffRole)) fail(400, 'Choose a role.')
      if (b.action === 'clientStaffRole') {
        const email = String(b.email || '').toLowerCase()
        const staffRow = await q('SELECT client FROM client_staff WHERE email=? AND client=?', email, u.client).first()
        if (!staffRow) fail(404, 'Team member not found.')
        const writes = [q('UPDATE client_staff SET role=? WHERE email=?', staffRole, email), q('DELETE FROM workspace_sessions WHERE email=?', email)]
        // Accountants and viewers do not work leads: their open leads go back to the owner to reassign.
        if (['accountant', 'viewer'].includes(staffRole)) writes.push(q("UPDATE client_leads SET assignee='' WHERE client=? AND assignee=?", u.client, email))
        await db.batch(writes)
      }
      if (b.action === 'clientStaffSave') {
        const email = text(b.email, 254).toLowerCase(), name = text(b.name, 80), password = String(b.password || '')
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Enter a valid email.')
        if (password.length < 8 || !/[0-9]/.test(password)) fail(400, 'Use a temporary password of 8+ characters with a number.')
        const existing = await q('SELECT email FROM members WHERE email=?', email).first()
        const staffRow = await q('SELECT client FROM client_staff WHERE email=?', email).first()
        const ownerEmail = String(ctx.env?.OWNER_EMAIL || '').trim().toLowerCase()
        // One email = one login in the whole CRM, so a person can never be added twice or under two businesses.
        if (existing || staffRow || email === ownerEmail || email === u.email) fail(409, 'This email is already added. Use a different email.')
        const writes = [
          existing ? q('UPDATE members SET active=1,display_name=? WHERE email=?', name || null, email) : q("INSERT INTO members(email,uid,role,client,active,display_name) VALUES(?,NULL,'client',?,1,?)", email, u.client, name || null),
          q('INSERT INTO client_staff(email,client,added_by,created_at,role) VALUES(?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET role=excluded.role', email, u.client, u.email, now, staffRole),
          ...await ctx.passwordWrites(q, email, password),
        ]
        await db.batch(writes)
      }
      if (b.action === 'clientStaffRemove') {
        const email = String(b.email || '').toLowerCase()
        const staffRow = await q('SELECT client FROM client_staff WHERE email=? AND client=?', email, u.client).first()
        if (!staffRow) fail(404, 'Team member not found.')
        await db.batch([
          q('UPDATE members SET active=0 WHERE email=?', email),
          q('DELETE FROM workspace_sessions WHERE email=?', email),
          q('DELETE FROM client_staff WHERE email=?', email),
          q("UPDATE client_leads SET assignee='' WHERE client=? AND assignee=?", u.client, email),
        ])
      }
      const staff = (await q("SELECT s.email,s.created_at,s.role,m.display_name,m.active,m.last_active,(SELECT COUNT(*) FROM client_leads l WHERE l.client=s.client AND l.assignee=s.email) AS leads FROM client_staff s JOIN members m ON m.email=s.email WHERE s.client=? ORDER BY s.created_at", u.client).all()).results
      return { ok: true, staff: staff.map((row) => ({ email: row.email, name: row.display_name || row.email.split('@')[0], role: CLIENT_TEAM_ROLES.includes(row.role) ? row.role : 'sales', active: Boolean(Number(row.active)), lastActive: Number(row.last_active || 0), leads: Number(row.leads || 0), addedAt: Number(row.created_at) })) }
    }
    case 'metaHealthCheck': {
      // Owner/admin only: verifies this client's Meta setup with the system user's own access.
      if (!admin) fail(403, 'Only the owner and admins can run the Meta health check.')
      const record = await ctx.read(String(b.client || ''))
      if (record?.kind !== 'client' || !ctx.visible(record, u)) fail(404, 'Client unavailable.')
      const result = await runMetaHealthCheck(db, env, record, { now })
      await q('INSERT INTO workspace_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', 'meta_health:' + record.id, JSON.stringify(result)).run()
      return { ok: true, ...result }
    }
    case 'metaHealthLast': {
      if (!admin) fail(403, 'Only the owner and admins can see the Meta health check.')
      const record = await ctx.read(String(b.client || ''))
      if (record?.kind !== 'client' || !ctx.visible(record, u)) fail(404, 'Client unavailable.')
      const row = await q('SELECT value FROM workspace_settings WHERE key=?', 'meta_health:' + record.id).first()
      return { ok: true, last: row ? JSON.parse(row.value) : null }
    }
    case 'capiSettings':
    case 'capiSave':
    case 'capiTest': {
      // Conversions API settings: owner/admin only.
      if (!admin) fail(403, 'Only the owner and admins can manage the Conversions API.')
      const record = await ctx.read(String(b.client || ''))
      if (record?.kind !== 'client' || !ctx.visible(record, u)) fail(404, 'Client unavailable.')
      let datasets = null
      let datasetError = ''
      const loadDatasets = async () => {
        if (datasets) return datasets
        datasets = []
        if (metaConfigured(env) && record.data.metaAdAccountId) {
          try { datasets = await listDatasets(env, record.data.metaAdAccountId) } catch (error) { datasetError = error instanceof MetaError ? error.message : 'Datasets could not be loaded.' }
        }
        return datasets
      }
      if (b.action === 'capiSave') {
        const datasetId = String(b.datasetId || '').replace(/\D/g, '')
        const enabled = b.enabled === true
        if (enabled && !datasetId) fail(400, 'Choose the client\'s dataset (pixel) first.')
        if (datasetId) {
          // Isolation: the dataset must belong to THIS client's ad account and to no other client.
          if (!record.data.metaAdAccountId) fail(400, 'Link this client\'s Meta ad account first.')
          const own = await loadDatasets()
          if (datasetError) fail(400, datasetError)
          if (!own.some((dataset) => dataset.id === datasetId)) fail(400, 'That dataset is not on this client\'s ad account. Choose one from the list.')
          const taken = await q("SELECT name FROM records WHERE kind='client' AND id<>? AND json_extract(data,'$.capiDatasetId')=?", record.id, datasetId).first()
          if (taken) fail(409, `That dataset is already used by ${taken.name}. Each client needs their own dataset.`)
        }
        const wasEnabled = capiSettingsOf(record).enabled
        await q("UPDATE records SET data=json_set(data,'$.capiDatasetId',?,'$.capiEnabled',?),version=version+1 WHERE id=? AND kind='client'", datasetId, enabled ? 'true' : 'false', record.id).run()
        // Switching on: report the last 7 days of Meta leads (Lead + stages reached) right away.
        if (enabled && !wasEnabled) await capiCatchUp(db, env, { now, client: record.id })
      }
      const fresh = await ctx.read(record.id)
      if (b.action === 'capiTest') {
        const settings = capiSettingsOf(fresh)
        if (!settings.datasetId) fail(400, 'Choose the client\'s dataset (pixel) first.')
        const lead = await q("SELECT * FROM client_leads WHERE client=? AND external_id GLOB '[0-9]*' ORDER BY updated_at DESC LIMIT 1", record.id).first()
        if (!lead) fail(400, 'This client has no lead with a Meta lead ID yet. Connect their Meta forms (or a sheet with the id column) first.')
        const result = await sendTestEvent(db, env, fresh, lead, lead.stage, String(b.testCode || '').trim().slice(0, 40), now)
        if (result.failed) fail(400, result.message)
      }
      return { ok: true, ...capiSettingsOf(fresh), adAccount: fresh.data.metaAdAccountId || '', datasets: await loadDatasets(), datasetError, summary: await capiSummary(db, record.id, now) }
    }
    case 'leadDelete': {
      clientOnly()
      const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(String).filter(Boolean).slice(0, 500)
      if (!ids.length) fail(400, 'Select leads first.')
      const doomed = (await q(`SELECT source,source_id,external_id FROM client_leads WHERE client=? AND id IN (${ids.map(() => '?').join(',')})`, u.client, ...ids).all()).results
      await db.batch([
        ...doomed.filter((row) => row.source !== 'manual').map((row) => q('INSERT OR IGNORE INTO lead_tombstones(client,source_id,external_id,deleted_at) VALUES(?,?,?,?)', u.client, row.source_id, row.external_id, now)),
        q(`DELETE FROM client_leads WHERE client=? AND id IN (${ids.map(() => '?').join(',')})`, u.client, ...ids),
      ])
      return { ok: true, deleted: ids.length }
    }
    case 'leadsImport': {
      clientOnly()
      const headers = Array.isArray(b.headers) ? b.headers.map((h) => String(h ?? '')).slice(0, 80) : []
      const rows = Array.isArray(b.rows) ? b.rows.slice(0, MAX_IMPORT_ROWS) : []
      if (!headers.length || !rows.length) fail(400, 'The file has no rows to import.')
      const mapping = cleanMapping(b.mapping && typeof b.mapping === 'object' ? b.mapping : guessMapping(headers), headers.length)
      const leads = rows.filter(Array.isArray).map((row) => rowToLead(row.map((cell) => String(cell ?? '')), headers, mapping, now)).filter(Boolean)
      const result = await storeLeads(db, u.client, 'csv', 'csv', leads, now)
      return { ok: true, ...result }
    }
    case 'leadStats': {
      const record = await statsClient(b.client)
      const range = leadRange({ preset: b.preset, since: b.since, until: b.until }, now)
      const stats = await leadStats(db, record.id, range, now)
      // Connection details are for the owner and admins only.
      const sources = admin ? (await q('SELECT * FROM lead_sources WHERE client=? ORDER BY created_at', record.id).all()).results.map((row) => sourceJson(row, false)) : []
      // Ad spend per campaign / ad, so the team sees cost per qualified lead (not shown to clients who don't see spend).
      let spend = null
      const account = ctx.normalizeAccountId(record.data.metaAdAccountId)
      const showMoney = !isClient || record.data.metaShareSpend === 'true'
      if (account && showMoney && ctx.metaConfigured(env) && b.withSpend !== false) {
        try {
          const syncedAt = Number((await ctx.readMetaSyncSettings(db)).lastRunAt || 0)
          const rangeArgs = range.preset === 'custom' ? { since: range.since, until: range.until } : { preset: range.preset }
          // One ad-level report (cached 5 minutes) gives both campaign and ad spend: half the Meta calls.
          const report = await ctx.adsReport(env, account, { level: 'ad', freshAfter: syncedAt, ...rangeArgs })
          const campaignSpend = {}, adSpend = {}
          for (const row of report.rows) {
            const campaignName = row.campaignName || ''
            campaignSpend[campaignName] = (campaignSpend[campaignName] || 0) + Number(row.spend || 0)
            const key = `${campaignName}\u0001${row.name}`
            adSpend[key] = (adSpend[key] || 0) + Number(row.spend || 0)
          }
          spend = { currency: report.account.currency, total: Number(report.totals?.spend || 0), campaigns: campaignSpend, ads: adSpend, metaLeads: Number(report.totals?.leads || 0) }
        } catch (error) { spend = { error: error?.message || 'Ad spend unavailable.' } }
      }
      return { client: { id: record.id, name: record.name }, range: { preset: range.preset, since: range.since, until: range.until }, ...stats, sources, spend, sheetsReady: sheetsConfigured(env) }
    }
    case 'leadOverview': {
      // One row of counts per client the person may see (owner/admin: all; team: assigned clients).
      if (isClient || !(admin || ctx.canManageCampaigns(u.role))) fail(403, 'Lead quality is available to the owner, admins and the client team.')
      const range = leadRange({ preset: b.preset, since: b.since, until: b.until }, now)
      const clients = (Array.isArray(b.clients) ? b.clients : []).map(String).slice(0, 200)
      const out = []
      for (const id of clients) {
        const record = await ctx.read(id)
        if (record?.kind !== 'client' || !ctx.visible(record, u)) continue
        const rows = (await q('SELECT stage,first_contact_at,qualified_at,lead_at,created_at,duplicate_of,follow_up,deal_value,deal_currency FROM client_leads WHERE client=? AND lead_at>=? AND lead_at<?', id, range.from, range.to).all()).results
        const counts = emptyCounts(); for (const row of rows) addLead(counts, row, now)
        const source = await q('SELECT COUNT(*) AS n,MAX(last_synced_at) AS synced,SUM(status=\'error\') AS errors FROM lead_sources WHERE client=?', id).first()
        out.push({ client: id, name: record.name, ...finish(counts), ...(admin ? { sources: Number(source?.n || 0), lastSyncedAt: Number(source?.synced || 0), sourceErrors: Number(source?.errors || 0) } : { sources: 0, lastSyncedAt: 0, sourceErrors: 0 }) })
      }
      return { clients: out, range: { preset: range.preset, since: range.since, until: range.until }, sheetsReady: sheetsConfigured(env), serviceAccount: admin ? serviceAccountEmail(env) : '' }
    }
    case 'leadSourceInspect':
    case 'leadSourceSave':
    case 'leadSourceSync':
    case 'leadSourceDelete':
    case 'leadSources': {
      // Lead connectivity is owner/admin only. They see column names, never lead rows.
      if (!admin) fail(403, 'Only the owner and admins can manage lead connectivity.')
      const record = await ctx.read(String(b.client || ''))
      if (record?.kind !== 'client' || !ctx.visible(record, u)) fail(404, 'Client unavailable.')
      if (b.action === 'leadSources') {
        const rows = (await q('SELECT * FROM lead_sources WHERE client=? ORDER BY created_at', record.id).all()).results
        return { sources: rows.map((row) => sourceJson(row, true)), metaReady: metaConfigured(env), sheetsReady: sheetsConfigured(env), serviceAccount: serviceAccountEmail(env), meetingLabel: MEETING_LABELS.includes(record.data.leadMeetingLabel) ? record.data.leadMeetingLabel : 'Meeting', meetingLabels: MEETING_LABELS, fields: LEAD_FIELDS }
      }
      const source = b.id ? await q('SELECT * FROM lead_sources WHERE id=? AND client=?', String(b.id), record.id).first() : null
      if (b.id && !source) fail(404, 'Lead source not found.')
      if (!(source?.kind === 'meta' && ['leadSourceSync', 'leadSourceDelete'].includes(b.action)) && !sheetsConfigured(env)) fail(400, 'Google Sheets is not connected yet. Add GOOGLE_SERVICE_ACCOUNT_JSON in Vercel.')
      if (b.action === 'leadSourceInspect') return await inspectSheet(env, b.url, b.tab)
      if (b.action === 'leadSourceDelete') {
        await q('DELETE FROM lead_sources WHERE id=? AND client=?', source.id, record.id).run()
        return { ok: true }
      }
      if (b.action === 'leadSourceSync') {
        const result = await syncSource(db, env, source, now)
        if (result.error) fail(400, result.error)
        return { ok: true, added: result.added || 0, updated: result.updated || 0, duplicates: result.duplicates || 0, rows: result.rows || 0 }
      }
      // leadSourceSave
      const sheet = await inspectSheet(env, b.url, b.tab)
      const mapping = cleanMapping(b.mapping && typeof b.mapping === 'object' ? b.mapping : sheet.mapping, sheet.headers.length)
      const duplicate = await q("SELECT id FROM lead_sources WHERE client=? AND id<>? AND json_extract(config,'$.spreadsheetId')=? AND json_extract(config,'$.tab')=?", record.id, source?.id || '', sheet.spreadsheetId, sheet.tab).first()
      if (duplicate) fail(409, 'This sheet tab is already connected to this client.')
      const config = JSON.stringify({ url: String(b.url).trim().slice(0, 600), spreadsheetId: sheet.spreadsheetId, tab: sheet.tab, title: sheet.title, locale: sheet.locale, mapping, headers: sheet.headers })
      const id = source?.id || randomUUID()
      if (source) await q("UPDATE lead_sources SET config=?,last_synced_at=0,status='ok',last_error='' WHERE id=?", config, id).run()
      else await q("INSERT INTO lead_sources(id,client,kind,config,status,last_synced_at,last_error,last_count,sync_started,created_by,created_at) VALUES(?,?,'sheet',?,'ok',0,'',0,0,?,?)", id, record.id, config, u.email, now).run()
      if (b.meetingLabel !== undefined && MEETING_LABELS.includes(b.meetingLabel) && b.meetingLabel !== record.data.leadMeetingLabel) {
        await q("UPDATE records SET data=json_set(data,'$.leadMeetingLabel',?),version=version+1 WHERE id=? AND kind='client'", b.meetingLabel, record.id).run()
      }
      const saved = await q('SELECT * FROM lead_sources WHERE id=?', id).first()
      const result = await syncSource(db, env, saved, now)
      return { ok: true, source: sourceJson(await q('SELECT * FROM lead_sources WHERE id=?', id).first(), true), added: result.added || 0, rows: result.rows || 0, error: result.error || '' }
    }
    case 'metaLeadPages':
    case 'metaLeadForms':
    case 'metaLeadSourceSave': {
      // Meta lead forms: owner/admin only.
      if (!admin) fail(403, 'Only the owner and admins can manage lead connectivity.')
      if (!metaConfigured(env)) fail(400, 'Meta is not connected yet. Add META_ACCESS_TOKEN in Vercel.')
      const record = await ctx.read(String(b.client || ''))
      if (record?.kind !== 'client' || !ctx.visible(record, u)) fail(404, 'Client unavailable.')
      const metaCall = async (fn) => { try { return await fn() } catch (error) { if (error instanceof MetaError) fail(error.status, error.message); throw error } }
      if (b.action === 'metaLeadPages') return { pages: (await metaCall(() => listLeadPages(env))).map(({ id, name, canLeads }) => ({ id, name, canLeads })) }
      if (b.action === 'metaLeadForms') return await metaCall(() => listLeadForms(env, String(b.pageId || '')))
      const pageId = String(b.pageId || '').replace(/\D/g, '')
      const formIds = (Array.isArray(b.formIds) ? b.formIds : []).map((id) => String(id).replace(/\D/g, '')).filter(Boolean).slice(0, 50)
      if (!pageId || !formIds.length) fail(400, 'Pick a Page and at least one lead form.')
      const { pageName, forms } = await metaCall(() => listLeadForms(env, pageId))
      const chosen = forms.filter((form) => formIds.includes(form.id)).map((form) => ({ id: form.id, name: form.name }))
      if (!chosen.length) fail(400, 'Those forms were not found on this Page.')
      const existing = b.id ? await q("SELECT * FROM lead_sources WHERE id=? AND client=? AND kind='meta'", String(b.id), record.id).first() : await q("SELECT * FROM lead_sources WHERE client=? AND kind='meta' AND json_extract(config,'$.pageId')=?", record.id, pageId).first()
      const taken = await q("SELECT client FROM lead_sources WHERE kind='meta' AND client<>? AND json_extract(config,'$.pageId')=?", record.id, pageId).first()
      if (taken) fail(409, 'This Facebook Page is already connected to another client.')
      const previous = existing ? safeParse(existing.config, {}) : {}
      const config = JSON.stringify({ pageId, pageName, forms: chosen, cursors: previous.cursors || {} })
      const id = existing?.id || randomUUID()
      if (existing) await q("UPDATE lead_sources SET config=?,status='ok',last_error='' WHERE id=?", config, id).run()
      else await q("INSERT INTO lead_sources(id,client,kind,config,status,last_synced_at,last_error,last_count,sync_started,created_by,created_at) VALUES(?,?,'meta',?,'ok',0,'',0,0,?,?)", id, record.id, config, u.email, now).run()
      const result = await syncSource(db, env, await q('SELECT * FROM lead_sources WHERE id=?', id).first(), now)
      return { ok: true, source: sourceJson(await q('SELECT * FROM lead_sources WHERE id=?', id).first(), true), added: result.added || 0, rows: result.rows || 0, error: result.error || '' }
    }
    case 'leadMeetingLabel': {
      if (!admin) fail(403, 'Only the owner and admins can change this.')
      const record = await ctx.read(String(b.client || ''))
      if (record?.kind !== 'client' || !ctx.visible(record, u)) fail(404, 'Client unavailable.')
      if (!MEETING_LABELS.includes(b.meetingLabel)) fail(400, 'Choose a stage name.')
      await q("UPDATE records SET data=json_set(data,'$.leadMeetingLabel',?),version=version+1 WHERE id=? AND kind='client'", b.meetingLabel, record.id).run()
      return { ok: true }
    }
    default:
      return undefined
  }
}

/** Roles a business owner can give the people they add (the owner is the client login itself). */
export const CLIENT_TEAM_ROLES = ['manager', 'sales', 'accountant', 'viewer']
export const LEAD_ACTIONS = new Set(['metaHealthCheck', 'metaHealthLast', 'leadsBulkAssign', 'clientStaffList', 'clientStaffSave', 'clientStaffRole', 'clientStaffRemove', 'capiSettings', 'capiSave', 'capiTest', 'metaLeadPages', 'metaLeadForms', 'metaLeadSourceSave', 'leadsSeen', 'leadsList', 'leadsSyncTick', 'leadSave', 'leadsBulkStage', 'leadDelete', 'leadsImport', 'leadStats', 'leadOverview', 'leadSourceInspect', 'leadSourceSave', 'leadSourceSync', 'leadSourceDelete', 'leadSources', 'leadMeetingLabel'])
