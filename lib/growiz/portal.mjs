// Client portal: home dashboard numbers, content calendar, monthly reports, documents (agreements with
// e-signature, proposals, brand kit) and the notices these add to the bell.
// Every record here lives in `records` under its own kind and is served only through these actions,
// each with its own access check (they are not part of the main workspace state).
import { createHash } from 'node:crypto'
import { leadRange, leadStats } from './leads.mjs'
import { sendGrowizNotification, adminNotificationEmails, clientNotificationEmails, teamNotificationEmails } from './email-notifications.mjs'

export class PortalError extends Error { constructor(status, message) { super(message); this.status = status } }
const fail = (status, message) => { throw new PortalError(status, message) }

const ADMIN = ['owner', 'admin']
const TEAM = ['team', 'marketer', 'designer', 'video_editor', 'account_manager', 'content_manager', 'freelancer']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const POST_PLATFORMS = ['Facebook', 'Instagram', 'LinkedIn', 'TikTok', 'YouTube', 'X', 'Google Business']
export const POST_FORMATS = ['Image', 'Carousel', 'Video', 'Reel', 'Story', 'Text']
export const POST_STATUSES = ['Draft', 'Waiting for approval', 'Changes requested', 'Approved', 'Published']
export const DOC_TYPES = ['agreement', 'proposal']
const FEE_CURRENCIES = ['PKR', 'USD', 'AED', 'SAR', 'GBP', 'EUR', 'AUD', 'CAD']
const REPORT_KPIS = ['leads', 'qualified', 'won', 'spend', 'cpl', 'cpql', 'postsPublished', 'tasksCompleted']

const text = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max)
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(Date.parse(value + 'T00:00:00Z'))
const validMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || ''))
export const monthLabel = (month) => validMonth(month) ? `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}` : String(month || '')
const parse = (value, fallback) => { try { return JSON.parse(value) } catch { return fallback } }
const PKT = 5 * 3600000
const pktDate = (ms) => new Date(ms + PKT).toISOString().slice(0, 10)
export function previousMonth(now = Date.now()) {
  const d = new Date(now + PKT)
  const prev = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1))
  return `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`
}
function monthBefore(month) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 2, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
function monthBounds(month) {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { since: `${month}-01`, until: `${month}-${String(last).padStart(2, '0')}` }
}
const longDate = (value) => validDate(value) ? `${Number(value.slice(8))} ${MONTHS[Number(value.slice(5, 7)) - 1]} ${value.slice(0, 4)}` : String(value || '')
const hashOf = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

function recordOut(row) { return row ? { ...row, version: Number(row.version), data: typeof row.data === 'string' ? parse(row.data, {}) : row.data } : null }
function attachmentsOut(data, forClient) {
  return (Array.isArray(data.attachments) ? data.attachments : []).filter((file) => !forClient || file.visibility !== 'internal').map(({ pathname, ...file }) => file)
}

// ---------- Access ----------
function roleOf(u) { return u.role === 'client' ? (u.clientRole || (u.clientStaff ? 'sales' : 'owner')) : u.role }
async function teamAssigned(q, u, clientId) {
  return Boolean(await q('SELECT 1 FROM client_team_assignments WHERE client_id=? AND member_email=?', clientId, u.email).first())
}
/** The client record a person may open for this feature, or a 404. */
async function clientFor(ctx, clientId, { team = false, clientRoles = [] } = {}) {
  const { u, q } = ctx
  // A client user only ever reaches their own business: a record that belongs to another client is "not found".
  if (u.role === 'client' && clientId && String(clientId) !== String(u.client)) fail(404, 'Client unavailable.')
  const id = u.role === 'client' ? u.client : String(clientId || '')
  const row = recordOut(await q("SELECT * FROM records WHERE id=? AND kind='client'", id).first())
  if (!row) fail(404, 'Client unavailable.')
  if (ADMIN.includes(u.role)) return row
  if (TEAM.includes(u.role) && team && await teamAssigned(q, u, row.id)) return row
  if (u.role === 'client' && clientRoles.includes(roleOf(u))) return row
  fail(404, 'Client unavailable.')
}
async function loadKind(q, id, kind) {
  const row = recordOut(await q("SELECT r.*,COALESCE(c.name,'') AS clientName FROM records r LEFT JOIN records c ON c.id=r.client AND c.kind='client' WHERE r.id=? AND r.kind=?", String(id || ''), kind).first())
  if (!row) fail(404, kind === 'post' ? 'Post unavailable.' : kind === 'report' ? 'Report unavailable.' : 'Document unavailable.')
  return row
}
async function saveData(q, row, data, version, extra = {}) {
  const sets = ['data=?', 'version=version+1', ...Object.keys(extra).map((key) => `${key}=?`)]
  const result = await q(`UPDATE records SET ${sets.join(',')} WHERE id=? AND version=?`, JSON.stringify(data), ...Object.values(extra), row.id, Number(version ?? row.version)).run()
  if (!result.meta.changes) fail(409, 'This changed while you were editing. Refresh and try again.')
  return { ...row, ...extra, data, version: Number(version ?? row.version) + 1 }
}
const activity = (data, actor, line, now) => [...(Array.isArray(data.activity) ? data.activity : []), { id: crypto.randomUUID(), text: line, actor, created: now }].slice(-100)
const actorName = (u) => u.display_name || u.email.split('@')[0]

async function notify(ctx, { emails, preference, subject, summary, href, id }) {
  try { await sendGrowizNotification(ctx.db, ctx.env, { id, emails: [...new Set(emails)], preference, subject, summary, href }) } catch (error) { console.error('[Growiz CRM] Portal notification failed.', error) }
}
async function clientOwners(q, clientId) {
  return (await q("SELECT email FROM members WHERE active=1 AND role='client' AND client=? AND email NOT IN (SELECT email FROM client_staff)", clientId).all()).results.map((row) => row.email)
}

// ---------- Home dashboard ----------
async function monthSpend(ctx, client, month) {
  const { env } = ctx
  const account = ctx.normalizeAccountId?.(client.data.metaAdAccountId)
  if (!account || !ctx.metaConfigured?.(env) || !ctx.adsReport) return null
  try {
    const report = await ctx.adsReport(env, account, { level: 'campaign', ...monthBounds(month) })
    return {
      currency: report.account?.currency || 'PKR',
      total: Number(report.totals?.spend || 0),
      impressions: Number(report.totals?.impressions || 0),
      reach: Number(report.totals?.reach || 0),
      clicks: Number(report.totals?.linkClicks ?? report.totals?.clicks ?? 0),
      campaigns: (report.rows || []).filter((row) => Number(row.spend || 0) > 0 || Number(row.impressions || 0) > 0).map((row) => ({ name: row.name, spend: Number(row.spend || 0), impressions: Number(row.impressions || 0), clicks: Number(row.linkClicks ?? row.clicks ?? 0), results: Number(row.results || 0), resultType: row.resultType || '' })).slice(0, 12),
    }
  } catch (error) { return { error: error?.message || 'Ad spend unavailable.' } }
}
function leadSummary(stats) {
  const t = stats.totals
  return { total: t.total, contacted: t.contacted, qualified: t.qualified, won: t.won, junk: t.junk, wonValue: t.wonValue, wonByCurrency: t.wonByCurrency }
}
async function dashboard(ctx) {
  const { q, u, now } = ctx
  const role = roleOf(u)
  const client = await clientFor(ctx, u.client, { clientRoles: ['owner', 'manager', 'viewer', 'accountant'] })
  const thisMonth = pktDate(now).slice(0, 7), lastMonth = monthBefore(thisMonth)
  const out = { month: thisMonth, lastMonth, role, leads: null, spend: null, posts: null, documentsAwaiting: 0, latestReport: null, spendShared: client.data.metaShareSpend === 'true' }
  if (role !== 'accountant') {
    const [cur, prev] = await Promise.all([
      leadStats(ctx.db, client.id, leadRange({ preset: 'this_month' }, now), now),
      leadStats(ctx.db, client.id, leadRange({ preset: 'last_month' }, now), now),
    ])
    out.leads = { thisMonth: leadSummary(cur), lastMonth: leadSummary(prev), overdueFollowUps: cur.totals.overdueFollowUps }
    // Ad spend, cost per lead and cost per qualified lead only when the agency shares spend with this client.
    if (out.spendShared) {
      const [a, b] = await Promise.all([monthSpend(ctx, client, thisMonth), monthSpend(ctx, client, lastMonth)])
      if (a && !a.error) out.spend = { currency: a.currency, thisMonth: a.total, lastMonth: b && !b.error ? b.total : null }
    }
    const posts = (await q("SELECT data FROM records WHERE kind='post' AND client=?", client.id).all()).results.map((row) => parse(row.data, {}))
    out.posts = {
      published: posts.filter((p) => p.status === 'Published' && String(p.publishedOn || '').startsWith(thisMonth)).length,
      publishedLast: posts.filter((p) => p.status === 'Published' && String(p.publishedOn || '').startsWith(lastMonth)).length,
      awaiting: posts.filter((p) => p.status === 'Waiting for approval').length,
      scheduled: posts.filter((p) => p.status === 'Approved').length,
    }
    const report = await q("SELECT id,data FROM records WHERE kind='report' AND client=? AND json_extract(data,'$.status')='Sent' ORDER BY json_extract(data,'$.month') DESC, json_extract(data,'$.sentAt') DESC LIMIT 1", client.id).first()
    if (report) { const data = parse(report.data, {}); out.latestReport = { id: report.id, month: data.month, label: monthLabel(data.month), sentAt: data.sentAt } }
  }
  if (role === 'owner') out.documentsAwaiting = Number((await q("SELECT COUNT(*) AS n FROM records WHERE kind='document' AND client=? AND json_extract(data,'$.status')='Awaiting signature'", client.id).first())?.n || 0)
  return out
}

// ---------- Content calendar ----------
function postOut(row, u) {
  const forClient = u.role === 'client'
  const { attachments, activity: log, createdBy, ...data } = row.data
  return { id: row.id, version: row.version, client: row.client, clientName: row.clientName || '', name: row.name, data: { ...data, attachments: attachmentsOut(row.data, forClient), ...(forClient ? {} : { activity: log || [] }) } }
}
async function listPosts(ctx, b) {
  const { q, u } = ctx
  let rows
  if (u.role === 'client') {
    const client = await clientFor(ctx, u.client, { clientRoles: ['owner', 'manager', 'viewer'] })
    // Drafts stay with the agency until they are sent for approval.
    rows = (await q("SELECT r.*,c.name AS clientName FROM records r JOIN records c ON c.id=r.client WHERE r.kind='post' AND r.client=? AND json_extract(r.data,'$.status')<>'Draft'", client.id).all()).results
  } else if (ADMIN.includes(u.role)) {
    rows = b.client ? (await q("SELECT r.*,c.name AS clientName FROM records r JOIN records c ON c.id=r.client WHERE r.kind='post' AND r.client=?", String(b.client)).all()).results
      : (await q("SELECT r.*,c.name AS clientName FROM records r JOIN records c ON c.id=r.client WHERE r.kind='post' ORDER BY json_extract(r.data,'$.publishDate') DESC LIMIT 3000").all()).results
  } else if (TEAM.includes(u.role)) {
    rows = (await q("SELECT r.*,c.name AS clientName FROM records r JOIN records c ON c.id=r.client JOIN client_team_assignments a ON a.client_id=r.client AND a.member_email=? WHERE r.kind='post'", u.email).all()).results
    if (b.client) rows = rows.filter((row) => row.client === b.client)
  } else fail(403, 'Content calendar access required.')
  return { posts: rows.map((row) => postOut(recordOut(row), u)), platforms: POST_PLATFORMS, formats: POST_FORMATS }
}
async function postForStaff(ctx, id) {
  const { q, u } = ctx
  const row = await loadKind(q, id, 'post')
  await clientFor(ctx, row.client, { team: true })
  if (u.role === 'client') fail(404, 'Post unavailable.')
  return row
}
async function postAction(ctx, b) {
  const { q, u, now } = ctx
  const actor = actorName(u)
  switch (b.action) {
    case 'postSave': {
      if (!(ADMIN.includes(u.role) || TEAM.includes(u.role))) fail(403, 'Only the agency team can plan posts.')
      const name = text(b.name, 180), caption = text(b.caption, 5000), platform = String(b.platform || ''), format = String(b.format || 'Image')
      const publishDate = String(b.publishDate || ''), publishTime = String(b.publishTime || '')
      if (!name) fail(400, 'Give the post a short title.')
      if (!POST_PLATFORMS.includes(platform)) fail(400, 'Choose a platform.')
      if (!POST_FORMATS.includes(format)) fail(400, 'Choose a format.')
      if (!validDate(publishDate)) fail(400, 'Choose a publish date.')
      if (publishTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(publishTime)) fail(400, 'Enter the time as HH:MM.')
      const fields = { platform, format, publishDate, publishTime, caption, hashtags: text(b.hashtags, 600), notes: text(b.notes, 2000) }
      if (b.id) {
        const row = await postForStaff(ctx, b.id)
        if (row.data.status === 'Published') fail(409, 'This post is already published.')
        // Editing an approved or waiting post sends it back to draft so the client approves the final version.
        const status = ['Approved', 'Waiting for approval'].includes(row.data.status) && (row.data.caption !== caption || row.data.publishDate !== publishDate || row.data.platform !== platform) ? 'Draft' : row.data.status
        const data = { ...row.data, ...fields, status, updatedAt: now, activity: activity(row.data, actor, status !== row.data.status ? 'Edited: back to draft for approval' : 'Edited', now) }
        const saved = await saveData(q, row, data, b.version, { name })
        return { post: postOut(saved, u) }
      }
      const client = await clientFor(ctx, b.client, { team: true })
      const id = crypto.randomUUID()
      const data = { ...fields, status: 'Draft', createdBy: u.email, createdAt: now, updatedAt: now, comments: [], activity: activity({}, actor, 'Post planned', now) }
      await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'post',?,?,?,?,1)", id, name, client.id, '', JSON.stringify(data)).run()
      return { post: postOut({ id, version: 1, client: client.id, clientName: client.name, name, data }, u) }
    }
    case 'postSubmit': {
      const row = await postForStaff(ctx, b.id)
      if (!['Draft', 'Changes requested'].includes(row.data.status)) fail(409, 'Only drafts can be sent for approval.')
      const data = { ...row.data, status: 'Waiting for approval', submittedAt: now, updatedAt: now, activity: activity(row.data, actor, 'Sent to the client for approval', now) }
      const saved = await saveData(q, row, data, b.version)
      const client = await clientFor(ctx, row.client, { team: true })
      const managers = (await q("SELECT s.email FROM client_staff s JOIN members m ON m.email=s.email AND m.active=1 WHERE s.client=? AND s.role='manager'", row.client).all()).results.map((r) => r.email)
      await notify(ctx, { emails: [...await clientOwners(q, row.client), ...managers], preference: 'creativeReview', subject: `Post ready for approval: ${row.name}`, summary: `${client.name}: a ${row.data.platform} post planned for ${row.data.publishDate} is ready for your approval.`, href: '/#content', id: `post-review:${row.id}:${saved.version}` })
      return { post: postOut(saved, u) }
    }
    case 'postReview': {
      if (u.role !== 'client' || !['owner', 'manager'].includes(roleOf(u))) fail(403, 'Only the business owner or a manager can approve posts.')
      const row = await loadKind(q, b.id, 'post')
      if (row.client !== u.client) fail(404, 'Post unavailable.')
      if (row.data.status !== 'Waiting for approval') fail(409, 'This post is not waiting for approval.')
      const approve = b.decision === 'approve', comment = text(b.comment, 2000)
      if (!approve && !comment) fail(400, 'Tell the team what to change.')
      const comments = [...(Array.isArray(row.data.comments) ? row.data.comments : []), ...(comment ? [{ id: crypto.randomUUID(), author: actor, side: 'client', text: comment, created: now }] : [])].slice(-200)
      const data = { ...row.data, comments, status: approve ? 'Approved' : 'Changes requested', ...(approve ? { approvedBy: actor, approvedAt: now } : {}), updatedAt: now, activity: activity(row.data, actor, approve ? 'Approved by the client' : 'Client asked for changes', now) }
      const saved = await saveData(q, row, data, b.version)
      const team = await teamNotificationEmails(ctx.db, row.client)
      await notify(ctx, { emails: [...await adminNotificationEmails(ctx.db), ...team], preference: approve ? 'creativeReview' : 'changeRequested', subject: approve ? `Post approved: ${row.name}` : `Changes requested: ${row.name}`, summary: approve ? `${actor} approved the ${row.data.platform} post for ${row.data.publishDate}.` : `${actor} asked for changes: ${comment}`, href: '/#content', id: `post-decision:${row.id}:${saved.version}` })
      return { post: postOut(saved, u) }
    }
    case 'postComment': {
      const row = await loadKind(q, b.id, 'post')
      if (u.role === 'client') { if (row.client !== u.client || !['owner', 'manager'].includes(roleOf(u)) || row.data.status === 'Draft') fail(404, 'Post unavailable.') }
      else await clientFor(ctx, row.client, { team: true })
      const body = text(b.text, 2000)
      if (!body) fail(400, 'Write a comment.')
      const comments = [...(Array.isArray(row.data.comments) ? row.data.comments : []), { id: crypto.randomUUID(), author: u.role === 'client' ? actor : `${actor} · Growiz Media`, side: u.role === 'client' ? 'client' : 'agency', text: body, created: now }].slice(-200)
      const saved = await saveData(q, row, { ...row.data, comments, updatedAt: now }, b.version)
      return { post: postOut(saved, u) }
    }
    case 'postPublish': {
      const row = await postForStaff(ctx, b.id)
      if (row.data.status !== 'Approved' && !(ADMIN.includes(u.role) && b.override === true)) fail(409, 'The client has to approve this post before it is published.')
      const link = text(b.link, 600)
      if (link && !/^https?:\/\/\S+$/i.test(link)) fail(400, 'Paste the full post link (https://…).')
      const publishedOn = validDate(b.publishedOn) ? b.publishedOn : pktDate(now)
      const data = { ...row.data, status: 'Published', link, publishedOn, publishedAt: now, publishedBy: actor, updatedAt: now, activity: activity(row.data, actor, 'Marked as published', now) }
      return { post: postOut(await saveData(q, row, data, b.version), u) }
    }
    case 'postUnpublish': {
      const row = await postForStaff(ctx, b.id)
      if (row.data.status !== 'Published') fail(409, 'This post is not published.')
      const { link, publishedOn, publishedAt, publishedBy, ...rest } = row.data
      return { post: postOut(await saveData(q, row, { ...rest, status: 'Approved', updatedAt: now, activity: activity(row.data, actor, 'Moved back to approved', now) }, b.version), u) }
    }
    case 'postDelete': {
      const row = await postForStaff(ctx, b.id)
      if (row.data.status === 'Published' && !ADMIN.includes(u.role)) fail(403, 'Only admins can delete a published post.')
      await q("DELETE FROM records WHERE id=? AND kind='post'", row.id).run()
      return { ok: true }
    }
  }
}

// ---------- Monthly reports ----------
async function buildReportMetrics(ctx, client, month) {
  const { q, db } = ctx
  const bounds = monthBounds(month), prevMonth = monthBefore(month)
  const [cur, prev] = await Promise.all([
    leadStats(db, client.id, leadRange({ preset: 'custom', ...bounds })),
    leadStats(db, client.id, leadRange({ preset: 'custom', ...monthBounds(prevMonth) })),
  ])
  const [spend, prevSpend] = await Promise.all([monthSpend(ctx, client, month), monthSpend(ctx, client, prevMonth)])
  const rows = (await q("SELECT kind,name,data FROM records WHERE client=? AND kind IN ('task','creative','asset','post')", client.id).all()).results.map((row) => ({ ...row, data: parse(row.data, {}) }))
  const inMonth = (value) => String(value || '').startsWith(month)
  const touched = (data) => (Array.isArray(data.activity) ? data.activity : []).some((item) => item?.created && pktDate(Number(item.created)).startsWith(month))
  const tasksCompleted = rows.filter((row) => row.kind === 'task' && row.data.visibility !== 'internal' && inMonth(row.data.completedOn)).map((row) => ({ name: row.name, date: String(row.data.completedOn) }))
  const creatives = rows.filter((row) => ['creative', 'asset'].includes(row.kind) && touched(row.data) && ['Approved', 'Active', 'Published'].includes(String(row.data.status))).map((row) => ({ name: row.name, status: String(row.data.status) }))
  const posts = rows.filter((row) => row.kind === 'post' && row.data.status === 'Published' && inMonth(row.data.publishedOn)).map((row) => ({ name: row.name, platform: row.data.platform, date: row.data.publishedOn, link: row.data.link || '' }))
  const leads = leadSummary(cur), prevLeads = leadSummary(prev)
  const okSpend = spend && !spend.error ? spend : null, okPrev = prevSpend && !prevSpend.error ? prevSpend : null
  return {
    month, prevMonth, leads, prevLeads,
    spend: okSpend ? { currency: okSpend.currency, total: okSpend.total, impressions: okSpend.impressions, reach: okSpend.reach, clicks: okSpend.clicks } : null,
    prevSpend: okPrev ? { currency: okPrev.currency, total: okPrev.total } : null,
    campaigns: okSpend ? okSpend.campaigns : [],
    tasksCompleted, creatives, posts,
    topCampaigns: (cur.campaigns || []).slice(0, 5).map((row) => ({ name: row.name, total: row.total, qualified: row.qualified, won: row.won })),
    generatedAt: Date.now(),
  }
}
const pct = (a, b) => b ? Math.round((a - b) / b * 100) : null
const money = (value, currency = 'PKR') => `${currency} ${Math.round(Number(value || 0)).toLocaleString('en')}`
export function reportKpis(metrics, overrides = {}) {
  const spend = metrics.spend?.total ?? null
  const auto = {
    leads: metrics.leads.total, qualified: metrics.leads.qualified, won: metrics.leads.won,
    spend, cpl: spend !== null && metrics.leads.total ? Math.round(spend / metrics.leads.total) : null,
    cpql: spend !== null && metrics.leads.qualified ? Math.round(spend / metrics.leads.qualified) : null,
    postsPublished: metrics.posts.length, tasksCompleted: metrics.tasksCompleted.length,
  }
  const out = {}
  for (const key of REPORT_KPIS) out[key] = overrides[key] !== undefined && overrides[key] !== null && overrides[key] !== '' ? Number(overrides[key]) : auto[key]
  return out
}
export function defaultReportSections(clientName, metrics) {
  const k = reportKpis(metrics), cur = metrics.spend?.currency || 'PKR'
  const leadChange = pct(metrics.leads.total, metrics.prevLeads.total)
  const qualRate = metrics.leads.total ? Math.round(metrics.leads.qualified / metrics.leads.total * 100) : 0
  const prevQualRate = metrics.prevLeads.total ? Math.round(metrics.prevLeads.qualified / metrics.prevLeads.total * 100) : 0
  const summary = [
    metrics.leads.total ? `In ${monthLabel(metrics.month)}, your campaigns generated ${k.leads} leads${leadChange === null ? '' : ` (${leadChange >= 0 ? 'up' : 'down'} ${Math.abs(leadChange)}% on ${monthLabel(metrics.prevMonth)})`}, and ${k.qualified} of them (${qualRate}%) were qualified.` : `In ${monthLabel(metrics.month)}, we focused on building and improving ${clientName}'s campaigns and content.`,
    k.won ? `${k.won} deal${k.won === 1 ? ' was' : 's were'} won from these leads.` : '',
    k.spend !== null && k.cpl ? `Each lead cost ${money(k.cpl, cur)} on average${k.cpql ? `, and each qualified lead ${money(k.cpql, cur)}` : ''}.` : '',
  ].filter(Boolean).join(' ')
  const explanation = [
    metrics.spend?.reach ? `Reach ${metrics.spend.reach.toLocaleString('en')}: your brand was seen by ${metrics.spend.reach.toLocaleString('en')} people.` : '',
    metrics.spend?.impressions ? `Impressions ${metrics.spend.impressions.toLocaleString('en')}: your ads were shown ${metrics.spend.impressions.toLocaleString('en')} times in the month.` : '',
    k.leads ? `Leads ${k.leads}: people who sent their details or messaged your business.` : '',
    k.leads ? `Qualified ${k.qualified} (${qualRate}%): leads your team confirmed as genuine prospects${metrics.prevLeads.total ? `, compared with ${prevQualRate}% last month` : ''}.` : '',
    k.cpl ? `Cost per lead ${money(k.cpl, cur)}: what one enquiry cost in ad spend.` : '',
    k.cpql ? `Cost per qualified lead ${money(k.cpql, cur)}: what one genuine prospect cost.` : '',
  ].filter(Boolean).join('\n')
  const top = metrics.topCampaigns[0]
  const insights = top && top.total ? `${top.name} brought the most leads this month (${top.total}${top.qualified ? `, ${top.qualified} qualified` : ''}).` : ''
  const wonValues = Object.entries(metrics.leads.wonByCurrency || {}).map(([code, value]) => money(value, code)).join(' + ')
  const impact = [
    k.won && wonValues ? `Deals won this month are worth ${wonValues}.` : '',
    k.qualified ? `${k.qualified} qualified leads are now in your pipeline to follow up and convert.` : '',
  ].filter(Boolean).join(' ')
  return { summary, explanation, insights, impact, nextPlan: ['', '', ''] }
}
/** What the client sees: spend figures only when the agency shares spend with this client. */
function reportOut(row, u, shareSpend) {
  const forClient = u.role === 'client'
  const d = row.data
  let metrics = d.metrics
  let overrides = d.overrides || {}
  if (forClient && !shareSpend) {
    metrics = { ...metrics, spend: null, prevSpend: null, campaigns: (metrics.campaigns || []).map(({ spend, ...rest }) => rest) }
    overrides = Object.fromEntries(Object.entries(overrides).filter(([key]) => !['spend', 'cpl', 'cpql'].includes(key)))
  }
  const kpis = reportKpis(metrics, overrides)
  if (forClient && !shareSpend) { kpis.spend = null; kpis.cpl = null; kpis.cpql = null }
  const base = { id: row.id, version: row.version, client: row.client, clientName: row.clientName || '', name: row.name, month: d.month, label: monthLabel(d.month), reportVersion: d.reportVersion || 1, status: d.status, sentAt: d.sentAt || 0, sentByName: forClient ? 'Growiz Media' : d.sentByName || '', updatedAt: d.updatedAt || 0, sections: d.sections, metrics, kpis, spendShared: shareSpend }
  return forClient ? base : { ...base, overrides: d.overrides || {}, editedKeys: Object.keys(d.overrides || {}).filter((key) => d.overrides[key] !== '' && d.overrides[key] !== null && d.overrides[key] !== undefined) }
}
async function createReport(ctx, client, month, { reportVersion = 1, from = null } = {}) {
  const { q, now } = ctx
  const metrics = from?.data.metrics || await buildReportMetrics(ctx, client, month)
  const data = { month, reportVersion, status: 'Draft', metrics, overrides: from?.data.overrides || {}, sections: from?.data.sections || defaultReportSections(client.name, metrics), createdAt: now, updatedAt: now }
  const id = crypto.randomUUID(), name = `${client.name} · ${monthLabel(month)}${reportVersion > 1 ? ` (v${reportVersion})` : ''}`
  await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'report',?,?,?,?,1)", id, name, client.id, '', JSON.stringify(data)).run()
  return { id, kind: 'report', name, client: client.id, clientName: client.name, data, version: 1 }
}
/** Drafts last month's report for every active client that does not have one yet (idempotent). */
export async function ensureReportDrafts(db, env, deps = {}, now = Date.now(), { limit = 40 } = {}) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const month = previousMonth(now)
  const clients = (await q("SELECT * FROM records c WHERE c.kind='client' AND COALESCE(json_extract(c.data,'$.status'),'Active')='Active' AND NOT EXISTS(SELECT 1 FROM records r WHERE r.kind='report' AND r.client=c.id AND json_extract(r.data,'$.month')=?) LIMIT ?", month, limit).all()).results.map(recordOut)
  const ctx = { db, env, q, now, ...deps }
  let created = 0
  for (const client of clients) { try { await createReport(ctx, client, month); created++ } catch (error) { console.error('[Growiz CRM] Report draft failed.', client.id, error) } }
  if (created) {
    const key = `report-drafts:${month}`
    const seen = await q('SELECT 1 FROM workspace_settings WHERE key=?', key).first()
    if (!seen) {
      await q('INSERT INTO workspace_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING', key, String(now)).run()
      try { await sendGrowizNotification(db, env, { id: key, emails: await adminNotificationEmails(db), preference: 'taskAssigned', subject: `${monthLabel(month)} client reports are ready to review`, summary: `${created} monthly report draft${created === 1 ? ' is' : 's are'} ready. Review, edit and send each one from Reports.`, href: '/#monthly-reports' }) } catch (error) { console.error('[Growiz CRM] Report draft notice failed.', error) }
    }
  }
  return { month, created }
}
async function reportAction(ctx, b) {
  const { q, u, now } = ctx
  const admin = ADMIN.includes(u.role)
  switch (b.action) {
    case 'reportsList': {
      if (u.role === 'client') {
        const client = await clientFor(ctx, u.client, { clientRoles: ['owner', 'manager', 'viewer'] })
        const rows = (await q("SELECT r.*,c.name AS clientName FROM records r JOIN records c ON c.id=r.client WHERE r.kind='report' AND r.client=? AND json_extract(r.data,'$.status')='Sent' ORDER BY json_extract(r.data,'$.month') DESC", client.id).all()).results.map(recordOut)
        // Only the latest sent version of each month.
        const latest = new Map()
        for (const row of rows) { const prev = latest.get(row.data.month); if (!prev || Number(row.data.reportVersion || 1) > Number(prev.data.reportVersion || 1)) latest.set(row.data.month, row) }
        return { reports: [...latest.values()].map((row) => reportOut(row, u, client.data.metaShareSpend === 'true')) }
      }
      if (!admin) fail(403, 'Reports are prepared by the owner and admins.')
      if (b.ensure !== false) await ensureReportDrafts(ctx.db, ctx.env, { adsReport: ctx.adsReport, metaConfigured: ctx.metaConfigured, normalizeAccountId: ctx.normalizeAccountId }, now, { limit: 15 })
      const rows = (await q("SELECT r.*,c.name AS clientName,json_extract(c.data,'$.metaShareSpend') AS share FROM records r JOIN records c ON c.id=r.client WHERE r.kind='report' ORDER BY json_extract(r.data,'$.month') DESC, c.name LIMIT 1000").all()).results
      return { reports: rows.map((row) => reportOut(recordOut(row), u, row.share === 'true')), clients: (await q("SELECT id,name FROM records WHERE kind='client' AND id<>'growiz-agency' ORDER BY name").all()).results }
    }
    case 'reportGet': {
      const row = await loadKind(q, b.id, 'report')
      const client = await clientFor(ctx, row.client, { clientRoles: ['owner', 'manager', 'viewer'] })
      if (u.role === 'client' && row.data.status !== 'Sent') fail(404, 'Report unavailable.')
      if (!admin && u.role !== 'client') fail(403, 'Reports are prepared by the owner and admins.')
      return { report: reportOut({ ...row, clientName: client.name }, u, client.data.metaShareSpend === 'true'), client: { id: client.id, name: client.name } }
    }
  }
  if (!admin) fail(403, 'Reports are prepared by the owner and admins.')
  switch (b.action) {
    case 'reportCreate': {
      const client = await clientFor(ctx, b.client)
      const month = String(b.month || '')
      if (!validMonth(month)) fail(400, 'Choose a month.')
      const existing = await q("SELECT id FROM records WHERE kind='report' AND client=? AND json_extract(data,'$.month')=? LIMIT 1", client.id, month).first()
      if (existing) fail(409, 'This client already has a report for that month. Open it from the list.')
      const row = await createReport(ctx, client, month)
      return { report: reportOut(row, u, client.data.metaShareSpend === 'true') }
    }
    case 'reportSave':
    case 'reportRefresh': {
      const row = await loadKind(q, b.id, 'report')
      const client = await clientFor(ctx, row.client)
      if (row.data.status !== 'Draft') fail(409, 'This report was already sent. Create a corrected version to change it.')
      let data
      if (b.action === 'reportRefresh') {
        const metrics = await buildReportMetrics(ctx, client, row.data.month)
        data = { ...row.data, metrics, ...(b.resetText === true ? { sections: defaultReportSections(client.name, metrics) } : {}), updatedAt: now }
      } else {
        const input = b.sections && typeof b.sections === 'object' ? b.sections : {}
        const plan = (Array.isArray(input.nextPlan) ? input.nextPlan : []).map((line) => text(line, 400)).slice(0, 8)
        const sections = { summary: text(input.summary, 4000), explanation: text(input.explanation, 4000), insights: text(input.insights, 4000), impact: text(input.impact, 3000), nextPlan: plan }
        const overrides = {}
        for (const key of REPORT_KPIS) {
          const value = b.overrides?.[key]
          if (value === undefined || value === null || value === '') continue
          const number = Number(value)
          if (!Number.isFinite(number) || number < 0 || number > 1e12) fail(400, 'Enter a valid number.')
          overrides[key] = number
        }
        data = { ...row.data, sections, overrides, updatedAt: now, editedBy: actorName(u) }
      }
      const saved = await saveData(q, row, data, b.version)
      return { report: reportOut({ ...saved, clientName: client.name }, u, client.data.metaShareSpend === 'true') }
    }
    case 'reportSend': {
      const row = await loadKind(q, b.id, 'report')
      const client = await clientFor(ctx, row.client)
      if (row.data.status !== 'Draft') fail(409, 'This report was already sent.')
      if (!String(row.data.sections?.summary || '').trim()) fail(400, 'Write the executive summary before sending.')
      if (!(row.data.sections?.nextPlan || []).some((line) => String(line || '').trim())) fail(400, 'Add at least one action to next month\'s plan before sending.')
      // An earlier sent version of the same month is replaced: the client always sees the latest.
      const saved = await saveData(q, row, { ...row.data, status: 'Sent', sentAt: now, sentBy: u.email, sentByName: actorName(u), updatedAt: now }, b.version)
      await q("UPDATE records SET data=json_set(data,'$.status','Replaced'),version=version+1 WHERE kind='report' AND client=? AND id<>? AND json_extract(data,'$.month')=? AND json_extract(data,'$.status')='Sent'", client.id, row.id, row.data.month).run()
      const viewers = (await q("SELECT s.email FROM client_staff s JOIN members m ON m.email=s.email AND m.active=1 WHERE s.client=? AND s.role IN ('manager','viewer')", client.id).all()).results.map((r) => r.email)
      await notify(ctx, { emails: [...await clientOwners(q, client.id), ...viewers], preference: 'clientReports', subject: `Your ${monthLabel(row.data.month)} report from Growiz Media`, summary: `Your monthly performance report for ${monthLabel(row.data.month)} is ready. Open it in your portal to see results, insights and next month's plan.`, href: `/#monthly-reports`, id: `report-sent:${row.id}` })
      return { report: reportOut({ ...saved, clientName: client.name }, u, client.data.metaShareSpend === 'true') }
    }
    case 'reportRevise': {
      const row = await loadKind(q, b.id, 'report')
      const client = await clientFor(ctx, row.client)
      if (row.data.status !== 'Sent') fail(409, 'Only a sent report can be revised.')
      const draft = await q("SELECT id FROM records WHERE kind='report' AND client=? AND json_extract(data,'$.month')=? AND json_extract(data,'$.status')='Draft' LIMIT 1", client.id, row.data.month).first()
      if (draft) fail(409, 'A corrected draft for this month already exists.')
      const max = await q("SELECT MAX(COALESCE(json_extract(data,'$.reportVersion'),1)) AS v FROM records WHERE kind='report' AND client=? AND json_extract(data,'$.month')=?", client.id, row.data.month).first()
      const next = await createReport(ctx, client, row.data.month, { reportVersion: Number(max?.v || 1) + 1, from: row })
      return { report: reportOut(next, u, client.data.metaShareSpend === 'true') }
    }
    case 'reportDelete': {
      const row = await loadKind(q, b.id, 'report')
      if (row.data.status !== 'Draft') fail(409, 'Sent reports are kept as a record.')
      await q("DELETE FROM records WHERE id=? AND kind='report'", row.id).run()
      return { ok: true }
    }
  }
}

// ---------- Documents: agreements, proposals, templates ----------
export const DEFAULT_TEMPLATES = [
  {
    name: 'Service Agreement', docType: 'agreement', description: 'Monthly marketing retainer between Growiz Media and the client.',
    sections: [
      ['Parties', 'This Service Agreement ("Agreement") is made on {{date}} between Growiz Media ("the Agency") and {{client_name}}{{client_address_line}} ("the Client").'],
      ['Scope of services', 'The Agency will provide the following services:\n{{services}}\n\nAny work outside this scope will be agreed in writing before it starts.'],
      ['Term', 'This Agreement starts on {{start_date}} and continues month to month until either party ends it under the Termination section.'],
      ['Fees and payment', 'The Client will pay a management fee of {{fee}} per month, invoiced in advance. Invoices are due within 7 days of issue. Advertising spend is paid separately by the Client directly to the platforms and is not part of the management fee.'],
      ['Client responsibilities', 'The Client will provide access to the required pages, ad accounts and brand assets, give feedback and approvals within 2 working days, and make sure all offers and claims supplied to the Agency are accurate.'],
      ['Reporting and communication', 'The Agency will share updates through the client portal and a monthly performance report. Results from advertising depend on many factors outside the Agency\'s control, so no specific number of leads or sales is guaranteed.'],
      ['Confidentiality', 'Both parties will keep confidential any non-public information they receive from the other and use it only for this Agreement.'],
      ['Ownership', 'Once paid for, creative work produced for the Client belongs to the Client. The Agency may show non-confidential work in its portfolio unless the Client asks it not to.'],
      ['Termination', 'Either party may end this Agreement with 30 days\' written notice. Fees for work done up to the end date remain payable.'],
      ['Acceptance', 'By signing below, both parties agree to the terms of this Agreement.'],
    ],
  },
  {
    name: 'Marketing Proposal', docType: 'proposal', description: 'Proposal with goals, strategy, budget and next steps.',
    sections: [
      ['Executive summary', '{{client_name}} wants to grow with more qualified leads and a stronger brand. Growiz Media will deliver this with performance-driven Meta Ads, content and monthly optimisation, reported every month.'],
      ['Our understanding', 'Describe the client\'s business, goals and current challenges.'],
      ['Strategy', 'Awareness (top of funnel): reach new people with video and UGC.\nTrust (middle of funnel): carousels and testimonials for people who engaged.\nConversion (bottom of funnel): lead forms and WhatsApp ads for warm audiences.'],
      ['Services included', '{{services}}'],
      ['Investment', 'Management fee: {{fee}} per month.\nRecommended ad budget: to be agreed (paid directly to the platforms).'],
      ['Expected results', 'Add the lead and revenue estimate for this client.'],
      ['First month plan', 'Week 1: setup, tracking and creatives.\nWeek 2: launch campaigns.\nWeek 3: optimise based on data.\nWeek 4: scale winners and report.'],
      ['Next steps', 'Accept this proposal below and we will start onboarding within 2 working days.'],
    ],
  },
]
function templateOut(row) { return { id: row.id, version: row.version, name: row.name, docType: row.data.docType, description: row.data.description || '', sections: row.data.sections || [], updatedAt: row.data.updatedAt || 0 } }
function cleanSections(input) {
  const list = Array.isArray(input) ? input : []
  if (list.length > 40) fail(400, 'Use up to 40 sections.')
  const sections = list.map((section) => ({ id: /^[\w-]{1,60}$/.test(String(section?.id || '')) ? String(section.id) : crypto.randomUUID(), heading: text(section?.heading, 160), body: text(section?.body, 8000) })).filter((section) => section.heading || section.body)
  if (!sections.length) fail(400, 'Add at least one section.')
  if (sections.some((section) => !section.heading)) fail(400, 'Every section needs a heading.')
  return sections
}
async function seedTemplates(q, now) {
  const has = await q("SELECT 1 FROM records WHERE kind='doctemplate' LIMIT 1").first()
  if (has) return
  for (const template of DEFAULT_TEMPLATES) {
    const data = { docType: template.docType, description: template.description, sections: template.sections.map(([heading, body]) => ({ id: crypto.randomUUID(), heading, body })), updatedAt: now }
    await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'doctemplate',?,'','',?,1)", crypto.randomUUID(), template.name, JSON.stringify(data)).run()
  }
}
function fillVariables(body, vars) { return String(body || '').replace(/\{\{(\w+)\}\}/g, (match, key) => vars[key] ?? match) }
/** What the document says (and what both signatures cover). */
function signedContent(row) { const d = row.data; return { title: row.name, docType: d.docType, number: d.number, client: d.clientSnapshot, sections: d.sections, fee: d.fee || null, startDate: d.startDate || '' } }
function documentOut(row, u) {
  const d = row.data
  const forClient = u.role === 'client'
  const strip = (signature) => signature ? { name: signature.name, at: signature.at, ...(forClient ? {} : { email: signature.email, ip: signature.ip }), ...(signature.title ? { title: signature.title } : {}) } : null
  return {
    id: row.id, version: row.version, client: row.client, clientName: row.clientName || d.clientSnapshot?.name || '', name: row.name,
    docType: d.docType, number: d.number, status: d.status, sections: d.sections, fee: d.fee || null, startDate: d.startDate || '',
    clientSnapshot: d.clientSnapshot || {}, contentHash: d.contentHash || '', sentAt: d.sentAt || 0, signedAt: d.signedAt || 0, createdAt: d.createdAt || 0, updatedAt: d.updatedAt || 0,
    clientSignature: strip(d.clientSignature), agencySignature: strip(d.agencySignature),
    changeRequests: Array.isArray(d.changeRequests) ? d.changeRequests : [],
    activity: (Array.isArray(d.activity) ? d.activity : []).map((item) => forClient ? { ...item, actor: item.side === 'client' ? item.actor : 'Growiz Media' } : item),
  }
}
async function nextNumber(q, docType, now) {
  const year = pktDate(now).slice(0, 4), prefix = `GM-${docType === 'agreement' ? 'AGR' : 'PRO'}-${year}-`
  const row = await q("SELECT MAX(CAST(substr(json_extract(data,'$.number'),?) AS INTEGER)) AS n FROM records WHERE kind='document' AND json_extract(data,'$.number') LIKE ?", prefix.length + 1, prefix + '%').first()
  return prefix + String(Number(row?.n || 0) + 1).padStart(3, '0')
}
async function documentForAgency(ctx, id) {
  const { q, u } = ctx
  if (!ADMIN.includes(u.role)) fail(403, 'Only the owner and admins can manage agreements.')
  const row = await loadKind(q, id, 'document')
  const client = await clientFor(ctx, row.client)
  return { row: { ...row, clientName: client.name }, client }
}
function signatureInput(b, u) {
  const name = text(b.fullName, 120)
  if (name.length < 3) fail(400, 'Type your full name to sign.')
  if (b.agree !== true) fail(400, 'Tick the box to confirm you agree.')
  return name
}
async function documentAction(ctx, b) {
  const { q, u, now } = ctx
  const admin = ADMIN.includes(u.role)
  const actor = actorName(u)
  switch (b.action) {
    case 'docTemplatesList': {
      if (!admin) fail(403, 'Only the owner and admins can manage templates.')
      await seedTemplates(q, now)
      return { templates: (await q("SELECT * FROM records WHERE kind='doctemplate' ORDER BY name").all()).results.map((row) => templateOut(recordOut(row))) }
    }
    case 'docTemplateSave': {
      if (!admin) fail(403, 'Only the owner and admins can manage templates.')
      const name = text(b.name, 160), docType = String(b.docType || '')
      if (!name) fail(400, 'Name the template.')
      if (!DOC_TYPES.includes(docType)) fail(400, 'Choose agreement or proposal.')
      const data = { docType, description: text(b.description, 400), sections: cleanSections(b.sections), updatedAt: now }
      if (b.id) {
        const row = await loadKind(q, b.id, 'doctemplate')
        return { template: templateOut(await saveData(q, row, data, b.version, { name })) }
      }
      const id = crypto.randomUUID()
      await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'doctemplate',?,'','',?,1)", id, name, JSON.stringify(data)).run()
      return { template: templateOut({ id, name, data, version: 1 }) }
    }
    case 'docTemplateDelete': {
      if (!admin) fail(403, 'Only the owner and admins can manage templates.')
      await q("DELETE FROM records WHERE id=? AND kind='doctemplate'", String(b.id || '')).run()
      return { ok: true }
    }
    case 'documentsList': {
      if (u.role === 'client') {
        if (roleOf(u) !== 'owner') fail(403, 'Only the business owner can see agreements.')
        const rows = (await q("SELECT r.*,c.name AS clientName FROM records r JOIN records c ON c.id=r.client WHERE r.kind='document' AND r.client=? AND json_extract(r.data,'$.status') NOT IN ('Draft') ORDER BY json_extract(r.data,'$.createdAt') DESC", u.client).all()).results
        return { documents: rows.map((row) => documentOut(recordOut(row), u)) }
      }
      if (!admin) fail(403, 'Only the owner and admins can see agreements.')
      const rows = (await q(`SELECT r.*,c.name AS clientName FROM records r JOIN records c ON c.id=r.client WHERE r.kind='document' ${b.client ? 'AND r.client=?' : ''} ORDER BY json_extract(r.data,'$.createdAt') DESC LIMIT 1000`, ...(b.client ? [String(b.client)] : [])).all()).results
      return { documents: rows.map((row) => documentOut(recordOut(row), u)), clients: (await q("SELECT id,name FROM records WHERE kind='client' AND id<>'growiz-agency' ORDER BY name").all()).results }
    }
    case 'documentGet': {
      const row = await loadKind(q, b.id, 'document')
      if (u.role === 'client') { if (row.client !== u.client || roleOf(u) !== 'owner' || row.data.status === 'Draft') fail(404, 'Document unavailable.') }
      else if (!admin) fail(404, 'Document unavailable.')
      const client = recordOut(await q("SELECT * FROM records WHERE id=? AND kind='client'", row.client).first())
      return { document: documentOut({ ...row, clientName: client?.name || '' }, u) }
    }
    case 'documentCreate': {
      if (!admin) fail(403, 'Only the owner and admins can create agreements.')
      const client = await clientFor(ctx, b.client)
      let template = null
      if (b.templateId) template = templateOut(await loadKind(q, b.templateId, 'doctemplate'))
      const docType = template?.docType || (DOC_TYPES.includes(b.docType) ? b.docType : 'agreement')
      const fee = Number(client.data.monthlyFee || 0)
      const currency = FEE_CURRENCIES.includes(String(client.data.billingCurrency || '')) ? client.data.billingCurrency : 'PKR'
      // A structured monthly package becomes plain service lines ("12 Social posts"); the agency edits the draft before sending.
      const PACKAGE_LABELS = { posts: 'Social posts', reels: 'Reels / videos', stories: 'Stories', creatives: 'Ad creatives', campaigns: 'Ad campaigns', reports: 'Monthly report', meetings: 'Meetings' }
      const pkg = client.data.package && typeof client.data.package === 'object' ? client.data.package : null
      const packageLines = pkg && Array.isArray(pkg.items) ? pkg.items.filter((item) => Number(item.qty) > 0).map((item) => `${Number(item.qty)} ${item.type === 'custom' ? text(item.label, 80) : PACKAGE_LABELS[item.type] || text(item.label, 80)}`).join(', ') : ''
      const services = text(client.data.services || packageLines || (typeof client.data.package === 'string' ? client.data.package : ''), 2000)
      const vars = {
        date: longDate(pktDate(now)), start_date: longDate(pktDate(now)), client_name: client.name, client_address_line: client.data.address ? `, ${client.data.address}` : '',
        fee: fee ? money(fee, currency) : '[fee]', services: services ? services.split(/[,\n]/).map((item) => item.trim()).filter(Boolean).map((item) => `• ${item}`).join('\n') : '• Meta Ads management (Facebook and Instagram)\n• Creative production\n• Monthly performance reporting',
        agency_name: 'Growiz Media',
      }
      const sections = (template?.sections?.length ? template.sections : DEFAULT_TEMPLATES.find((item) => item.docType === docType).sections.map(([heading, body]) => ({ heading, body }))).map((section) => ({ id: crypto.randomUUID(), heading: section.heading, body: fillVariables(section.body, vars) }))
      const id = crypto.randomUUID(), number = await nextNumber(q, docType, now)
      const name = text(b.title, 180) || `${template?.name || (docType === 'agreement' ? 'Service Agreement' : 'Marketing Proposal')} · ${client.name}`
      const data = { docType, number, status: 'Draft', sections, fee: fee ? { amount: fee, currency, period: 'Monthly' } : null, startDate: pktDate(now), clientSnapshot: { name: client.name, address: client.data.address || '', email: client.data.email || '', contact: client.data.contact || '' }, createdAt: now, updatedAt: now, changeRequests: [], activity: activity({}, actor, 'Draft created', now) }
      await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'document',?,?,?,?,1)", id, name, client.id, '', JSON.stringify(data)).run()
      return { document: documentOut({ id, version: 1, client: client.id, clientName: client.name, name, data }, u) }
    }
    case 'documentSave': {
      const { row } = await documentForAgency(ctx, b.id)
      if (!['Draft', 'Changes requested'].includes(row.data.status)) fail(409, 'Recall the document to edit it. Signed documents cannot be changed.')
      const name = text(b.title, 180) || row.name
      let fee = null
      if (b.fee && b.fee.amount !== '' && b.fee.amount !== null && b.fee.amount !== undefined) {
        const amount = Number(b.fee.amount), currency = String(b.fee.currency || 'PKR')
        if (!Number.isFinite(amount) || amount < 0 || amount > 1e10) fail(400, 'Enter a valid fee.')
        if (!FEE_CURRENCIES.includes(currency)) fail(400, 'Choose a currency.')
        fee = { amount, currency, period: ['Monthly', 'One-time', 'Quarterly', 'Yearly'].includes(b.fee.period) ? b.fee.period : 'Monthly' }
      }
      if (b.startDate && !validDate(b.startDate)) fail(400, 'Choose a valid start date.')
      const snapshot = b.clientSnapshot && typeof b.clientSnapshot === 'object' ? { name: text(b.clientSnapshot.name, 180) || row.data.clientSnapshot?.name, address: text(b.clientSnapshot.address, 400), email: text(b.clientSnapshot.email, 254), contact: text(b.clientSnapshot.contact, 120) } : row.data.clientSnapshot
      const data = { ...row.data, sections: cleanSections(b.sections), fee, startDate: b.startDate || row.data.startDate, clientSnapshot: snapshot, updatedAt: now, activity: activity(row.data, actor, 'Edited', now) }
      return { document: documentOut({ ...await saveData(q, row, data, b.version, { name }), clientName: row.clientName }, u) }
    }
    case 'documentSend': {
      const { row, client } = await documentForAgency(ctx, b.id)
      if (!['Draft', 'Changes requested'].includes(row.data.status)) fail(409, 'This document was already sent.')
      const owners = await clientOwners(q, client.id)
      if (!owners.length) fail(400, 'This client has no portal login yet. Invite the business owner from People & Access first.')
      const data = { ...row.data, status: 'Awaiting signature', sentAt: now, contentHash: hashOf(signedContent(row)), updatedAt: now, activity: activity(row.data, actor, 'Sent for signature', now) }
      const saved = await saveData(q, row, data, b.version)
      await notify(ctx, { emails: owners, preference: 'clientReports', subject: `${row.data.docType === 'agreement' ? 'Agreement' : 'Proposal'} ready to sign: ${row.name}`, summary: `Growiz Media sent you "${row.name}" (${row.data.number}). Please review and sign it in your portal under Documents.`, href: '/#documents', id: `doc-sent:${row.id}:${saved.version}` })
      return { document: documentOut({ ...saved, clientName: row.clientName }, u) }
    }
    case 'documentRecall': {
      const { row } = await documentForAgency(ctx, b.id)
      if (row.data.status !== 'Awaiting signature') fail(409, 'Only a document waiting for the client\'s signature can be recalled.')
      const { contentHash, sentAt, ...rest } = row.data
      return { document: documentOut({ ...await saveData(q, row, { ...rest, status: 'Draft', updatedAt: now, activity: activity(row.data, actor, 'Recalled for editing', now) }, b.version), clientName: row.clientName }, u) }
    }
    case 'documentVoid': {
      const { row } = await documentForAgency(ctx, b.id)
      if (['Void', 'Draft'].includes(row.data.status)) fail(409, row.data.status === 'Draft' ? 'Delete the draft instead.' : 'This document is already void.')
      const reason = text(b.reason, 400)
      return { document: documentOut({ ...await saveData(q, row, { ...row.data, status: 'Void', voidedAt: now, voidReason: reason, updatedAt: now, activity: activity(row.data, actor, `Voided${reason ? `: ${reason}` : ''}`, now) }, b.version), clientName: row.clientName }, u) }
    }
    case 'documentDelete': {
      const { row } = await documentForAgency(ctx, b.id)
      if (row.data.status !== 'Draft') fail(409, 'Only drafts can be deleted. Sent and signed documents are kept as a record; void them instead.')
      await q("DELETE FROM records WHERE id=? AND kind='document'", row.id).run()
      return { ok: true }
    }
    case 'documentSign':
    case 'documentRequestChanges': {
      if (u.role !== 'client' || roleOf(u) !== 'owner') fail(403, 'Only the business owner can sign.')
      const row = await loadKind(q, b.id, 'document')
      if (row.client !== u.client) fail(404, 'Document unavailable.')
      if (row.data.status !== 'Awaiting signature') fail(409, 'This document is not waiting for your signature.')
      if (row.data.contentHash !== hashOf(signedContent(row))) fail(409, 'This document changed. Refresh and review it again.')
      if (b.action === 'documentRequestChanges') {
        const note = text(b.note, 2000)
        if (!note) fail(400, 'Tell us what you would like changed.')
        const data = { ...row.data, status: 'Changes requested', changeRequests: [...(row.data.changeRequests || []), { id: crypto.randomUUID(), by: actor, text: note, at: now }].slice(-50), updatedAt: now, activity: [...(row.data.activity || []), { id: crypto.randomUUID(), text: 'Client asked for changes', actor, side: 'client', created: now }].slice(-100) }
        const saved = await saveData(q, row, data, b.version)
        await notify(ctx, { emails: await adminNotificationEmails(ctx.db), preference: 'changeRequested', subject: `Changes requested: ${row.name}`, summary: `${actor} asked for changes to ${row.data.number}: ${note}`, href: '/#documents', id: `doc-changes:${row.id}:${saved.version}` })
        return { document: documentOut(saved, u) }
      }
      const name = signatureInput(b, u)
      const signature = { name, email: u.email, at: now, ip: ctx.ip || '', userAgent: text(ctx.userAgent, 300), contentHash: row.data.contentHash }
      const agreement = row.data.docType === 'agreement'
      const data = { ...row.data, clientSignature: signature, status: agreement ? 'Awaiting countersignature' : 'Accepted', ...(agreement ? {} : { signedAt: now }), updatedAt: now, activity: [...(row.data.activity || []), { id: crypto.randomUUID(), text: agreement ? 'Signed by the client' : 'Accepted and signed by the client', actor: name, side: 'client', created: now }].slice(-100) }
      const saved = await saveData(q, row, data, b.version)
      await notify(ctx, { emails: await adminNotificationEmails(ctx.db), preference: 'taskAssigned', subject: `${agreement ? 'Signed' : 'Accepted'}: ${row.name}`, summary: agreement ? `${name} signed ${row.data.number}. The owner can now countersign it in Documents.` : `${name} accepted proposal ${row.data.number}.`, href: '/#documents', id: `doc-signed:${row.id}` })
      return { document: documentOut(saved, u) }
    }
    case 'documentCountersign': {
      if (u.role !== 'owner') fail(403, 'Only the agency owner countersigns agreements.')
      const { row } = await documentForAgency(ctx, b.id)
      if (row.data.status !== 'Awaiting countersignature') fail(409, 'This agreement is not waiting for your signature.')
      if (row.data.contentHash !== hashOf(signedContent(row))) fail(409, 'This document changed after it was sent and cannot be signed.')
      const name = signatureInput(b, u)
      const signature = { name, title: text(b.signerTitle, 80) || 'Owner, Growiz Media', email: u.email, at: now, ip: ctx.ip || '', userAgent: text(ctx.userAgent, 300), contentHash: row.data.contentHash }
      const data = { ...row.data, agencySignature: signature, status: 'Signed', signedAt: now, updatedAt: now, activity: activity(row.data, actor, 'Countersigned by Growiz Media', now) }
      const saved = await saveData(q, row, data, b.version)
      await notify(ctx, { emails: await clientOwners(q, row.client), preference: 'clientReports', subject: `Agreement signed: ${row.name}`, summary: `${row.data.number} is now signed by both parties. You can download the signed copy from Documents in your portal.`, href: '/#documents', id: `doc-complete:${row.id}` })
      return { document: documentOut({ ...saved, clientName: row.clientName }, u) }
    }
  }
}

// ---------- Brand kit ----------
const brandKitId = (clientId) => `brandkit-${clientId}`
function brandKitOut(row, client, u) {
  const d = row?.data || {}
  return { id: row?.id || brandKitId(client.id), version: Number(row?.version || 0), client: client.id, clientName: client.name, colors: d.colors || [], fonts: d.fonts || [], guidelines: d.guidelines || '', links: d.links || [], files: attachmentsOut(d, u.role === 'client'), updatedAt: d.updatedAt || 0, updatedBy: u.role === 'client' && d.updatedBySide !== 'client' ? 'Growiz Media' : d.updatedBy || '' }
}
async function brandKitRow(q, client, create) {
  let row = recordOut(await q("SELECT * FROM records WHERE id=? AND kind='brandkit'", brandKitId(client.id)).first())
  if (!row && create) {
    const data = { colors: [], fonts: [], guidelines: '', links: [], updatedAt: 0 }
    await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'brandkit',?,?,?,?,1) ON CONFLICT(id) DO NOTHING", brandKitId(client.id), `${client.name} brand kit`, client.id, '', JSON.stringify(data)).run()
    row = recordOut(await q("SELECT * FROM records WHERE id=? AND kind='brandkit'", brandKitId(client.id)).first())
  }
  return row
}
async function brandKitAction(ctx, b) {
  const { q, u, now } = ctx
  // The brand kit is managed by the agency owner and admins only; clients and the agency team do not see it.
  if (!ADMIN.includes(u.role)) fail(403, 'Only the owner and admins can open the brand kit.')
  const canEdit = true
  const client = await clientFor(ctx, b.client)
  if (b.action === 'brandKitGet') return { brandKit: brandKitOut(await brandKitRow(q, client, canEdit), client, u), canEdit }
  if (!canEdit) fail(403, 'You can view the brand kit but not change it.')
  const row = await brandKitRow(q, client, true)
  if (b.action === 'brandKitRemoveFile') {
    const files = (Array.isArray(row.data.attachments) ? row.data.attachments : []).filter((file) => file.id !== b.fileId)
    return { brandKit: brandKitOut(await saveData(q, row, { ...row.data, attachments: files, updatedAt: now }, b.version), client, u), canEdit }
  }
  const colors = (Array.isArray(b.colors) ? b.colors : []).slice(0, 16).map((color) => ({ name: text(color?.name, 60), hex: String(color?.hex || '').trim().toUpperCase() })).filter((color) => color.name || color.hex)
  if (colors.some((color) => !/^#[0-9A-F]{6}$/.test(color.hex))) fail(400, 'Enter colours as hex codes like #6340D3.')
  const fonts = (Array.isArray(b.fonts) ? b.fonts : []).slice(0, 8).map((font) => ({ name: text(font?.name, 80), usage: text(font?.usage, 120) })).filter((font) => font.name)
  const links = (Array.isArray(b.links) ? b.links : []).slice(0, 12).map((link) => ({ label: text(link?.label, 80), url: text(link?.url, 600) })).filter((link) => link.url)
  if (links.some((link) => !/^https?:\/\/\S+$/i.test(link.url))) fail(400, 'Links must start with https://')
  const data = { ...row.data, colors, fonts, links, guidelines: text(b.guidelines, 8000), updatedAt: now, updatedBy: actorName(u), updatedBySide: u.role === 'client' ? 'client' : 'agency' }
  return { brandKit: brandKitOut(await saveData(q, row, data, b.version), client, u), canEdit }
}

// ---------- Bell notices ----------
export async function portalNotices(db, u, now = Date.now()) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const out = []
  const since = now - 45 * 86400000
  try {
    if (u.role === 'client' && u.client) {
      const role = roleOf(u)
      if (['owner', 'manager', 'viewer'].includes(role)) {
        for (const row of (await q("SELECT id,data FROM records WHERE kind='report' AND client=? AND json_extract(data,'$.status')='Sent' AND json_extract(data,'$.sentAt')>?", u.client, since).all()).results) {
          const d = parse(row.data, {}); out.push({ id: `report:${row.id}`, label: 'Monthly report ready', detail: `${monthLabel(d.month)} performance report`, createdAt: Number(d.sentAt || now), route: 'monthly-reports' })
        }
      }
      if (['owner', 'manager'].includes(role)) {
        for (const row of (await q("SELECT id,name,data FROM records WHERE kind='post' AND client=? AND json_extract(data,'$.status')='Waiting for approval'", u.client).all()).results) {
          const d = parse(row.data, {}); out.push({ id: `post-review:${row.id}:${d.submittedAt || 0}`, label: 'Post waiting for approval', detail: `${row.name} · ${d.platform} · ${d.publishDate}`, createdAt: Number(d.submittedAt || now), route: 'content' })
        }
      }
      if (role === 'owner') {
        for (const row of (await q("SELECT id,name,data FROM records WHERE kind='document' AND client=? AND json_extract(data,'$.status') IN ('Awaiting signature','Signed')", u.client).all()).results) {
          const d = parse(row.data, {})
          if (d.status === 'Awaiting signature') out.push({ id: `doc-sign:${row.id}:${d.sentAt || 0}`, label: 'Document ready to sign', detail: `${row.name} · ${d.number}`, createdAt: Number(d.sentAt || now), route: 'documents' })
          else if (Number(d.signedAt || 0) > since) out.push({ id: `doc-signed:${row.id}`, label: 'Agreement fully signed', detail: `${row.name} · ${d.number}`, createdAt: Number(d.signedAt), route: 'documents' })
        }
      }
    } else if (ADMIN.includes(u.role)) {
      for (const row of (await q("SELECT r.id,r.name,r.data,c.name AS clientName FROM records r JOIN records c ON c.id=r.client WHERE r.kind='document' AND json_extract(r.data,'$.status') IN ('Awaiting countersignature','Changes requested','Accepted')").all()).results) {
        const d = parse(row.data, {})
        if (d.status === 'Accepted' && !(Number(d.signedAt || 0) > since)) continue
        out.push({ id: `doc:${row.id}:${d.status}:${d.updatedAt || 0}`, label: d.status === 'Awaiting countersignature' ? (u.role === 'owner' ? 'Agreement ready to countersign' : 'Client signed an agreement') : d.status === 'Accepted' ? 'Proposal accepted' : 'Client asked for document changes', detail: `${row.clientName} · ${row.name}`, createdAt: Number(d.updatedAt || now), route: 'documents' })
      }
      for (const row of (await q("SELECT r.id,r.name,r.data,c.name AS clientName FROM records r JOIN records c ON c.id=r.client WHERE r.kind='post' AND json_extract(r.data,'$.status') IN ('Changes requested','Approved') AND json_extract(r.data,'$.updatedAt')>?", since).all()).results) {
        const d = parse(row.data, {}); out.push({ id: `post:${row.id}:${d.status}:${d.updatedAt || 0}`, label: d.status === 'Approved' ? 'Post approved: ready to publish' : 'Client asked for post changes', detail: `${row.clientName} · ${row.name}`, createdAt: Number(d.updatedAt || now), route: 'content' })
      }
      const drafts = await q("SELECT COUNT(*) AS n FROM records WHERE kind='report' AND json_extract(data,'$.status')='Draft'").first()
      if (Number(drafts?.n || 0)) out.push({ id: `report-drafts:${previousMonth(now)}:${drafts.n}`, label: 'Reports waiting for review', detail: `${drafts.n} monthly report draft${Number(drafts.n) === 1 ? '' : 's'} to review and send`, createdAt: Number((await q("SELECT MAX(json_extract(data,'$.createdAt')) AS at FROM records WHERE kind='report' AND json_extract(data,'$.status')='Draft'").first())?.at || now), route: 'monthly-reports' })
    } else if (TEAM.includes(u.role)) {
      for (const row of (await q("SELECT r.id,r.name,r.data,c.name AS clientName FROM records r JOIN records c ON c.id=r.client JOIN client_team_assignments a ON a.client_id=r.client AND a.member_email=? WHERE r.kind='post' AND json_extract(r.data,'$.status') IN ('Changes requested','Approved') AND json_extract(r.data,'$.updatedAt')>?", u.email, since).all()).results) {
        const d = parse(row.data, {}); out.push({ id: `post:${row.id}:${d.status}:${d.updatedAt || 0}`, label: d.status === 'Approved' ? 'Post approved: ready to publish' : 'Client asked for post changes', detail: `${row.clientName} · ${row.name}`, createdAt: Number(d.updatedAt || now), route: 'content' })
      }
    }
  } catch (error) { console.error('[Growiz CRM] Portal notices failed.', error) }
  return out.sort((a, b) => b.createdAt - a.createdAt).slice(0, 30)
}

// ---------- Dispatch ----------
export const PORTAL_ACTIONS = new Set([
  'portalDashboard',
  'postsList', 'postSave', 'postSubmit', 'postReview', 'postComment', 'postPublish', 'postUnpublish', 'postDelete',
  'reportsList', 'reportGet', 'reportCreate', 'reportSave', 'reportRefresh', 'reportSend', 'reportRevise', 'reportDelete',
  'docTemplatesList', 'docTemplateSave', 'docTemplateDelete', 'documentsList', 'documentGet', 'documentCreate', 'documentSave', 'documentSend', 'documentRecall', 'documentVoid', 'documentDelete', 'documentSign', 'documentRequestChanges', 'documentCountersign',
  'brandKitGet', 'brandKitSave', 'brandKitRemoveFile',
])
// ctx: { db, env, u, ip, userAgent, adsReport, metaConfigured, normalizeAccountId }
export async function portalAction(b, input) {
  const ctx = { ...input, q: (sql, ...args) => input.db.prepare(sql).bind(...args), now: input.now || Date.now() }
  if (ctx.u.clientStaff) fail(403, 'Your account only has access to Leads.')
  if (b.action === 'portalDashboard') { if (ctx.u.role !== 'client') fail(403, 'The dashboard is for client accounts.'); return dashboard(ctx) }
  if (b.action === 'postsList') return listPosts(ctx, b)
  if (b.action.startsWith('post')) return postAction(ctx, b)
  if (b.action.startsWith('report')) return reportAction(ctx, b)
  if (b.action.startsWith('doc')) return documentAction(ctx, b)
  if (b.action.startsWith('brandKit')) return brandKitAction(ctx, b)
  fail(400, 'Unknown action.')
}
