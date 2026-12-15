// Agency operations: workflow templates, client packages and deliverables, team workload, real client
// profitability, client health score, and Growiz Media's own sales pipeline (deals on top of the lead engine).
import { AGENCY_CLIENT_ID, leadAction, leadRange, leadStats, LeadError, serviceAccountEmail, sheetsConfigured } from './leads.mjs'
import { portalAction, PortalError } from './portal.mjs'
import { adminNotificationEmails, sendGrowizNotification } from './email-notifications.mjs'

export class AgencyError extends Error { constructor(status, message) { super(message); this.status = status } }
const fail = (status, message) => { throw new AgencyError(status, message) }

const ADMIN = ['owner', 'admin']
const TEAM = ['team', 'marketer', 'designer', 'video_editor', 'account_manager', 'content_manager', 'freelancer']
export const WORKFLOW_ROLES = ['account_manager', 'marketer', 'content_manager', 'designer', 'video_editor', 'team', 'admin']
export const WORKFLOW_TRIGGERS = ['manual', 'onboarding', 'monthly', 'trial']
export const DELIVERABLE_TYPES = {
  posts: 'Social posts', reels: 'Reels / videos', stories: 'Stories', creatives: 'Ad creatives', campaigns: 'Ad campaigns', reports: 'Monthly report', meetings: 'Meetings', custom: 'Other',
}
const PKT = 5 * 3600000
const DAY = 86400000
const parse = (value, fallback) => { try { return typeof value === 'string' ? JSON.parse(value) : value ?? fallback } catch { return fallback } }
const text = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max)
const pktDate = (ms) => new Date(ms + PKT).toISOString().slice(0, 10)
const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && !Number.isNaN(Date.parse(value + 'T00:00:00Z'))
const validMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || ''))
const plusDays = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10)
const daysInMonth = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()
const rowOut = (row) => row ? { ...row, version: Number(row.version), data: parse(row.data, {}) } : null
const actorOf = (u) => u.display_name || u.email
const isAdmin = (u) => ADMIN.includes(u.role)

// ---------- Agency record ----------
/** The internal record that holds the agency's own pipeline settings (Meta ad account, dataset, lead sources). Never shown as a client. */
export async function ensureAgencyRecord(db) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const row = await q("SELECT id FROM records WHERE id=?", AGENCY_CLIENT_ID).first()
  if (!row) await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'client','Growiz Media (agency pipeline)','','',?,1) ON CONFLICT(id) DO NOTHING", AGENCY_CLIENT_ID, JSON.stringify({ status: 'Internal', internal: true, leadMeetingLabel: 'Free trial' })).run()
}

// ---------- Working hours (request response target) ----------
const pktDay = (ms) => new Date(ms + PKT).getUTCDay()
const pktMidnight = (ms) => { const d = new Date(ms + PKT); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - PKT }
export function addWorkingHours(start, hours) {
  let at = start
  while ([0, 6].includes(pktDay(at))) at = pktMidnight(at) + DAY
  let left = hours * 3600000
  while (left > 0) {
    const end = pktMidnight(at) + DAY, step = Math.min(left, end - at)
    at += step; left -= step
    if (left > 0) { at = end; while ([0, 6].includes(pktDay(at))) at += DAY }
  }
  return at
}

// ---------- Workflow templates ----------
const step = (day, role, title, type = 'Strategy', notes = '', priority = 'Medium') => ({ id: crypto.randomUUID(), day, role, title, type, notes, priority })
export const DEFAULT_WORKFLOWS = [
  { name: 'Client onboarding', trigger: 'onboarding', description: 'From signed agreement to live campaigns in 4 days (Part 2).', steps: [
    step(0, 'account_manager', 'Send welcome message and agreement', 'Strategy', 'Welcome message, service agreement and start date confirmed.', 'High'),
    step(1, 'account_manager', 'Collect brand assets and page access', 'Client approval', 'Logo, colours, images, Business Manager and Page access, WhatsApp number.'),
    step(1, 'marketer', 'Install Meta Pixel and Conversions API', 'Campaign', 'Pixel firing on all pages\nCAPI active, deduplication ≥90%\nDomain verified\nStandard events live', 'High'),
    step(2, 'account_manager', 'Complete the client discovery form', 'Strategy', 'Audience, goal, budget, competitors, USP, current offer, WhatsApp number.'),
    step(2, 'marketer', 'Competitor research and campaign naming', 'Campaign', 'Meta Ad Library for 3–5 competitors, find the gap. Naming: META_[Objective]_[Audience]_[Offer]_[Date].'),
    step(3, 'designer', 'Build the first creative batch (min. 3 ads)', 'Creative'),
    step(3, 'account_manager', 'Present strategy for client approval', 'Client approval'),
    step(4, 'marketer', 'Launch campaigns (pre-launch checklist)', 'Campaign', 'Creative approved in writing\nBudget confirmed\nCBO on, 3–5 ads per ad set', 'High'),
    step(4, 'account_manager', 'Send launch confirmation to the client', 'Strategy'),
    step(7, 'account_manager', 'Day-3 early metrics update', 'Reporting'),
  ] },
  { name: 'Monthly delivery cycle', trigger: 'monthly', description: 'Runs on the 1st for every active client.', steps: [
    step(1, 'content_manager', "Plan this month's content calendar", 'Creative', 'Send posts for client approval in the Content Calendar.'),
    step(3, 'designer', "Produce this month's creative batch", 'Creative'),
    step(7, 'marketer', 'Weekly optimisation: week 1', 'Campaign', 'Pause CPL >3× target, scale winners +20%, check frequency.'),
    step(14, 'marketer', 'Weekly optimisation: week 2', 'Campaign'),
    step(15, 'marketer', 'Monthly A/B test: launch or review', 'Campaign', 'One variable. IF … THEN … BECAUSE …'),
    step(21, 'marketer', 'Weekly optimisation: week 3', 'Campaign'),
    step(28, 'marketer', 'Weekly optimisation: week 4', 'Campaign'),
    step(27, 'account_manager', "Draft next month's plan with the client", 'Strategy'),
  ] },
  { name: 'Monthly reporting', trigger: 'monthly', description: 'Report and client review each month.', steps: [
    step(1, 'account_manager', "Review and send last month's report", 'Reporting', 'The CRM drafts it on the 1st: edit, add next month plan, send.', 'High'),
    step(3, 'account_manager', 'Monthly review call with the client', 'Strategy'),
  ] },
  { name: 'Campaign launch', trigger: 'manual', description: 'For a new campaign or offer.', steps: [
    step(0, 'marketer', 'Brand DNA and competitor gap', 'Campaign'),
    step(1, 'designer', 'Creatives: 3–5 genuinely different concepts', 'Creative'),
    step(1, 'marketer', 'Pre-launch checklist', 'Campaign', 'Pixel + CAPI\nNaming convention\nBudget per ad set ≥5× target CPL'),
    step(2, 'account_manager', 'Written client approval of creatives and budget', 'Client approval'),
    step(2, 'marketer', 'Launch', 'Campaign', '', 'High'),
    step(5, 'marketer', 'Day-3 review (no edits during learning)', 'Campaign'),
    step(9, 'marketer', 'Week-2 optimisation: pause bottom 30%, scale top +20%', 'Campaign'),
  ] },
  { name: '7-day free trial', trigger: 'trial', description: 'Starts when a prospect begins the free trial.', steps: [
    step(0, 'account_manager', 'Trial kickoff: access, goal and offer', 'Strategy', '5 qualification questions answered.', 'High'),
    step(1, 'designer', 'Trial content: 3 posts and 2 stories', 'Creative'),
    step(1, 'marketer', 'Trial: launch 2 Meta ad campaigns', 'Campaign', '', 'High'),
    step(3, 'account_manager', 'Day-3 trial update to the prospect', 'Reporting'),
    step(6, 'account_manager', 'Trial results and proposal', 'Strategy', 'Show leads, CPL and revenue potential. Send the proposal from the Pipeline.', 'High'),
    step(7, 'account_manager', 'Closing call: paid plan decision', 'Strategy', '', 'High'),
  ] },
]
function workflowOut(row) { return { id: row.id, version: row.version, name: row.name, trigger: row.data.trigger, description: row.data.description || '', active: row.data.active !== false, clientIds: row.data.clientIds || [], steps: row.data.steps || [], lastRuns: row.data.lastRuns || {} } }
async function seedWorkflows(q) {
  if (await q("SELECT 1 FROM records WHERE kind='workflow' LIMIT 1").first()) return
  for (const template of DEFAULT_WORKFLOWS) await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'workflow',?,'','',?,1)", crypto.randomUUID(), template.name, JSON.stringify({ trigger: template.trigger, description: template.description, active: true, steps: template.steps })).run()
}
async function workflowsByTrigger(q, trigger) {
  await seedWorkflows(q)
  return (await q("SELECT * FROM records WHERE kind='workflow' AND json_extract(data,'$.trigger')=?", trigger).all()).results.map(rowOut).map(workflowOut).filter((item) => item.active)
}
/** The person on the client's team with this role and the fewest open tasks; else the account manager; else the admin backlog. */
async function assigneeFor(q, clientId, role, cache) {
  const key = `${clientId}:${role}`
  if (cache.has(key)) return cache.get(key)
  if (role === 'admin') { cache.set(key, ''); return '' }
  const pick = async (roles) => (await q(`SELECT m.email,(SELECT COUNT(*) FROM records t WHERE t.kind='task' AND t.assignee=m.email AND COALESCE(json_extract(t.data,'$.status'),'')<>'Complete') AS open FROM members m JOIN client_team_assignments a ON a.member_email=m.email AND a.client_id=? WHERE m.active=1 AND m.role IN (${roles.map(() => '?').join(',')}) AND (m.access_until=0 OR m.access_until>?) ORDER BY open,m.email LIMIT 1`, clientId, ...roles, Date.now()).first())?.email
  const email = await pick([role]) || (role === 'designer' ? await pick(['video_editor', 'content_manager']) : role === 'content_manager' ? await pick(['designer']) : role === 'marketer' ? await pick(['team']) : null) || await pick(['account_manager']) || ''
  cache.set(key, email)
  return email
}
/** Creates the template's tasks for one client. Day offsets count from the start date. */
export async function runWorkflow(db, workflow, client, startDate, actor = 'Workflow') {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const cache = new Map(), now = Date.now(), runId = crypto.randomUUID(), writes = [], ids = []
  for (const item of workflow.steps) {
    const id = crypto.randomUUID(), due = plusDays(startDate, Math.max(0, Number(item.day || 0)))
    const assignee = await assigneeFor(q, client.id, item.role, cache)
    const data = { status: 'Pending', type: item.type || 'Strategy', priority: item.priority || 'Medium', notes: item.notes || '', startDate, dueDate: due, date: due, workflow: { id: workflow.id, name: workflow.name, run: runId }, ...(assignee ? {} : { unassignedReason: `No ${String(item.role).replace('_', ' ')} assigned to this client yet` }), activity: [{ id: crypto.randomUUID(), text: `Created by the "${workflow.name}" workflow`, actor, role: 'system', created: now }] }
    ids.push(id)
    writes.push(q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'task',?,?,?,?,1)", id, item.title, client.id, assignee, JSON.stringify(data)))
  }
  if (writes.length) await db.batch(writes)
  return { runId, ids }
}
/** On the 1st–3rd of each month, starts every active monthly workflow for each active client (once per month). */
export async function runMonthlyWorkflows(db, now = Date.now(), { force = false } = {}) {
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const today = pktDate(now), month = today.slice(0, 7)
  if (!force && Number(today.slice(8)) > 3) return { month, created: 0 }
  const workflows = await workflowsByTrigger(q, 'monthly')
  const clients = (await q("SELECT * FROM records WHERE kind='client' AND id<>? AND COALESCE(json_extract(data,'$.status'),'Active')='Active'", AGENCY_CLIENT_ID).all()).results.map(rowOut)
  let created = 0
  for (const workflow of workflows) for (const client of clients) {
    if (workflow.clientIds.length && !workflow.clientIds.includes(client.id)) continue
    const key = `wfrun:${workflow.id}:${client.id}:${month}`
    const claimed = await q('INSERT INTO workspace_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING', key, String(now)).run()
    if (!Number(claimed.meta?.changes ?? 1)) continue
    const result = await runWorkflow(db, workflow, client, `${month}-01`, 'Monthly workflow')
    created += result.ids.length
  }
  return { month, created }
}

// ---------- Packages and deliverables ----------
function packageOf(client) { const pkg = client.data.package; return pkg && Array.isArray(pkg.items) ? pkg : { items: [] } }
async function countDeliverables(q, clientId, month) {
  const rows = (await q("SELECT kind,data FROM records WHERE client=? AND kind IN ('post','creative','campaign','report')", clientId).all()).results.map((row) => ({ kind: row.kind, data: parse(row.data, {}) }))
  const inMonth = (value) => String(value || '').startsWith(month)
  const msInMonth = (ms) => Number(ms) && pktDate(Number(ms)).startsWith(month)
  const published = rows.filter((row) => row.kind === 'post' && row.data.status === 'Published' && inMonth(row.data.publishedOn))
  const approvedIn = (data) => (Array.isArray(data.activity) ? data.activity : []).some((item) => msInMonth(item?.created) && /approv/i.test(String(item?.text || '')))
  const meetings = Number((await q("SELECT COUNT(*) AS n FROM meetings WHERE client_id=? AND substr(starts_at,1,7)=?", clientId, month).first())?.n || 0)
  return {
    posts: published.filter((row) => ['Image', 'Carousel', 'Text'].includes(row.data.format)).length,
    reels: published.filter((row) => ['Reel', 'Video'].includes(row.data.format)).length,
    stories: published.filter((row) => row.data.format === 'Story').length,
    creatives: rows.filter((row) => row.kind === 'creative' && ['Approved', 'Active'].includes(String(row.data.status)) && (approvedIn(row.data) || msInMonth(row.data.updatedAt))).length,
    campaigns: rows.filter((row) => row.kind === 'campaign' && !['Draft'].includes(String(row.data.status)) && inMonth(row.data.startDate || row.data.date)).length,
    reports: rows.filter((row) => row.kind === 'report' && ['Sent', 'Replaced'].includes(row.data.status) && msInMonth(row.data.sentAt)).length ? 1 : 0,
    meetings,
  }
}
export async function deliverablesFor(q, client, month, now = Date.now()) {
  const pkg = packageOf(client)
  if (!pkg.items.length) return null
  const counts = await countDeliverables(q, client.id, month)
  const manual = client.data.packageManual?.[month] || {}
  const items = pkg.items.map((item) => ({ ...item, done: item.type === 'custom' ? Number(manual[item.id] || 0) : Number(counts[item.type] || 0) + Number(manual[item.id] || 0) }))
  const total = items.reduce((sum, item) => sum + item.qty, 0), done = items.reduce((sum, item) => sum + Math.min(item.qty, item.done), 0)
  const today = pktDate(now), current = today.slice(0, 7) === month
  const elapsed = month < today.slice(0, 7) ? 1 : current ? Number(today.slice(8)) / daysInMonth(month) : 0
  return { client: client.id, clientName: client.name, month, name: pkg.name || 'Monthly package', items, total, done, progress: total ? Math.round(done / total * 100) : 0, expected: Math.round(total * elapsed), behind: total > 0 && done < Math.round(total * elapsed * 0.8) }
}
async function packageAction(ctx, b) {
  const { q, u, now } = ctx
  if (b.action === 'packageSave') {
    if (!isAdmin(u)) fail(403, 'Only the owner and admins set client packages.')
    const client = rowOut(await q("SELECT * FROM records WHERE id=? AND kind='client'", String(b.client || '')).first())
    if (!client || client.id === AGENCY_CLIENT_ID) fail(404, 'Client unavailable.')
    const items = (Array.isArray(b.items) ? b.items : []).slice(0, 20).map((item) => ({ id: /^[\w-]{1,60}$/.test(String(item?.id || '')) ? String(item.id) : crypto.randomUUID(), type: Object.hasOwn(DELIVERABLE_TYPES, item?.type) ? item.type : 'custom', label: text(item?.label, 80) || DELIVERABLE_TYPES[item?.type] || 'Deliverable', qty: Math.max(0, Math.min(500, Math.round(Number(item?.qty || 0)))) })).filter((item) => item.qty > 0)
    const data = { ...client.data, package: { name: text(b.name, 80) || 'Monthly package', items, updatedAt: now } }
    const result = await q("UPDATE records SET data=?,version=version+1 WHERE id=? AND version=?", JSON.stringify(data), client.id, Number(b.version ?? client.version)).run()
    if (!result.meta.changes) fail(409, 'This client changed. Refresh and try again.')
    return { ok: true, package: data.package, version: client.version + 1, deliverables: await deliverablesFor(q, { ...client, data }, pktDate(now).slice(0, 7), now) }
  }
  if (b.action === 'deliverableCount') {
    if (!(isAdmin(u) || TEAM.includes(u.role))) fail(403, 'Only the agency team can update deliverables.')
    const client = rowOut(await q("SELECT * FROM records WHERE id=? AND kind='client'", String(b.client || '')).first())
    if (!client) fail(404, 'Client unavailable.')
    if (!isAdmin(u) && !await q('SELECT 1 FROM client_team_assignments WHERE client_id=? AND member_email=?', client.id, u.email).first()) fail(404, 'Client unavailable.')
    const month = validMonth(b.month) ? b.month : pktDate(now).slice(0, 7)
    const item = packageOf(client).items.find((entry) => entry.id === b.itemId)
    if (!item) fail(404, 'Deliverable not found.')
    const manual = { ...(client.data.packageManual || {}) }, monthCounts = { ...(manual[month] || {}) }
    monthCounts[item.id] = Math.max(0, Math.min(500, Number(monthCounts[item.id] || 0) + (Number(b.delta) < 0 ? -1 : 1)))
    manual[month] = monthCounts
    const data = { ...client.data, packageManual: manual }
    await q("UPDATE records SET data=?,version=version+1 WHERE id=?", JSON.stringify(data), client.id).run()
    return { deliverables: await deliverablesFor(q, { ...client, data }, month, now) }
  }
  // deliverablesSummary: admins all clients, team their assigned clients, client logins (not accountants or sales) their own.
  const month = validMonth(b.month) ? b.month : pktDate(now).slice(0, 7)
  let clients
  if (isAdmin(u)) clients = (await q("SELECT * FROM records WHERE kind='client' AND id<>? ORDER BY name", AGENCY_CLIENT_ID).all()).results
  else if (TEAM.includes(u.role)) clients = (await q("SELECT r.* FROM records r JOIN client_team_assignments a ON a.client_id=r.id AND a.member_email=? WHERE r.kind='client' ORDER BY r.name", u.email).all()).results
  else if (u.role === 'client' && ['owner', 'manager', 'viewer'].includes(u.clientRole || 'owner') && !u.clientStaff) clients = (await q("SELECT * FROM records WHERE kind='client' AND id=?", u.client).all()).results
  else fail(403, 'Deliverables are not available for your account.')
  if (b.client) clients = clients.filter((row) => row.id === b.client)
  const out = []
  for (const row of clients) { const item = await deliverablesFor(q, rowOut(row), month, now); if (item) out.push(item) }
  return { month, deliverables: out, types: DELIVERABLE_TYPES }
}

// ---------- Workload and profitability ----------
function weekStart(now) { const today = pktMidnight(now); const day = (pktDay(now) + 6) % 7; return today - day * DAY }
async function workload(ctx) {
  const { q, now } = ctx
  const members = (await q(`SELECT email,role,display_name,weekly_hours,hourly_cost,access_until FROM members WHERE active=1 AND role IN ('owner','admin',${TEAM.map(() => '?').join(',')}) ORDER BY display_name,email`, ...TEAM).all()).results
  const tasks = (await q("SELECT id,name,client,assignee,data FROM records WHERE kind='task'").all()).results.map(rowOut)
  const assignments = (await q('SELECT member_email,COUNT(*) AS n FROM client_team_assignments GROUP BY member_email').all()).results
  const start = weekStart(now), today = pktDate(now), weekEnd = plusDays(today, 7)
  const startKey = pktDate(start), fourWeeks = pktDate(start - 21 * DAY)
  return { weekStart: startKey, people: members.map((member) => {
    const mine = tasks.filter((task) => task.assignee === member.email || (Array.isArray(task.data.coAssignees) && task.data.coAssignees.includes(member.email)))
    const open = mine.filter((task) => task.data.status !== 'Complete')
    const due = (task) => String(task.data.dueDate || task.data.date || '')
    const logs = tasks.flatMap((task) => (Array.isArray(task.data.timeLogs) ? task.data.timeLogs : []).filter((log) => log.email === member.email))
    const minutes = (from, to = '9999') => logs.filter((log) => log.date >= from && log.date < to).reduce((sum, log) => sum + Number(log.minutes || 0), 0)
    const weekly = Number(member.weekly_hours || 40), hoursWeek = minutes(startKey) / 60
    const overdue = open.filter((task) => due(task) && due(task) < today).length
    const utilisation = weekly ? Math.round(hoursWeek / weekly * 100) : 0
    const load = open.length
    return {
      email: member.email, name: member.display_name || member.email.split('@')[0], role: member.role, weeklyHours: weekly, hourlyCost: Number(member.hourly_cost || 0), accessUntil: Number(member.access_until || 0),
      clients: Number(assignments.find((row) => row.member_email === member.email)?.n || 0), open: load, overdue, dueThisWeek: open.filter((task) => due(task) && due(task) >= today && due(task) < weekEnd).length,
      hoursThisWeek: Math.round(hoursWeek * 10) / 10, avgWeeklyHours: Math.round(minutes(fourWeeks) / 60 / 4 * 10) / 10, utilisation,
      status: utilisation > 100 || load > 20 || overdue > 5 ? 'Overloaded' : utilisation < 40 && load < 5 ? 'Has capacity' : 'Balanced',
    }
  }) }
}
async function profitability(ctx, month) {
  const { q } = ctx
  const clients = (await q("SELECT * FROM records WHERE kind='client' AND id<>? ORDER BY name", AGENCY_CLIENT_ID).all()).results.map(rowOut)
  const rows = (await q("SELECT kind,client,data FROM records WHERE kind IN ('invoice','payment','expense','task') AND client<>''").all()).results.map((row) => ({ kind: row.kind, client: row.client, data: parse(row.data, {}) }))
  const costs = new Map((await q('SELECT email,hourly_cost,display_name FROM members').all()).results.map((row) => [row.email, { cost: Number(row.hourly_cost || 0), name: row.display_name || row.email }]))
  const missingCost = new Set()
  const out = clients.map((client) => {
    const mine = rows.filter((row) => row.client === client.id)
    const pkr = (row) => String(row.data.currency || 'PKR').toUpperCase() === 'PKR'
    const inMonth = (row) => String(row.data.date || '').startsWith(month)
    const received = mine.filter((row) => row.kind === 'payment' && pkr(row) && inMonth(row)).reduce((sum, row) => sum + Number(row.data.amount || 0), 0)
    const invoiced = mine.filter((row) => row.kind === 'invoice' && !['Draft', 'Void'].includes(String(row.data.status)) && inMonth(row) && pkr(row)).reduce((sum, row) => sum + Number(row.data.amount || 0), 0)
    const expenses = mine.filter((row) => row.kind === 'expense' && pkr(row) && inMonth(row)).reduce((sum, row) => sum + Number(row.data.amount || 0), 0)
    let minutes = 0, labour = 0
    for (const task of mine.filter((row) => row.kind === 'task')) for (const log of Array.isArray(task.data.timeLogs) ? task.data.timeLogs : []) {
      if (!String(log.date || '').startsWith(month)) continue
      minutes += Number(log.minutes || 0)
      const cost = costs.get(log.email)?.cost || 0
      if (!cost) missingCost.add(costs.get(log.email)?.name || log.name || log.email)
      labour += Number(log.minutes || 0) / 60 * cost
    }
    const profit = received - expenses - labour, hours = minutes / 60
    return { client: client.id, name: client.name, status: client.data.status || 'Active', fee: Number(client.data.monthlyFee || 0), invoiced, received, expenses, hours: Math.round(hours * 10) / 10, labour: Math.round(labour), profit: Math.round(profit), margin: received ? Math.round(profit / received * 100) : null, perHour: hours ? Math.round(received / hours) : null }
  }).filter((row) => row.received || row.expenses || row.hours || row.fee)
  return { month, clients: out, missingCost: [...missingCost], totals: out.reduce((sum, row) => ({ received: sum.received + row.received, expenses: sum.expenses + row.expenses, labour: sum.labour + row.labour, profit: sum.profit + row.profit, hours: sum.hours + row.hours }), { received: 0, expenses: 0, labour: 0, profit: 0, hours: 0 }) }
}

// ---------- Client health score ----------
export async function computeHealth(ctx, client) {
  const { q, now, env } = ctx
  const parts = []
  const add = (key, label, score, max, detail, reason) => parts.push({ key, label, score: Math.round(score * 10) / 10, max, detail, ...(reason ? { reason } : {}) })
  // 1. Lead quality (last 30 days).
  const stats = await leadStats(ctx.db, client.id, leadRange({ preset: 'last_30d' }, now), now)
  const total = stats.totals.total, qualified = stats.totals.qualified
  if (total >= 5) { const rate = qualified / total; add('quality', 'Lead quality', Math.min(1, rate / 0.3) * 25, 25, `${Math.round(rate * 100)}% qualified (${qualified} of ${total})`, rate < 0.15 ? `Only ${Math.round(rate * 100)}% of leads qualified` : '') }
  // 2. Cost per lead against the client's target.
  const target = Number(client.data.cplTarget || 0), account = ctx.normalizeAccountId?.(client.data.metaAdAccountId)
  if (target && account && ctx.metaConfigured?.(env) && ctx.adsReport && total) {
    try {
      const report = await ctx.adsReport(env, account, { level: 'campaign', preset: 'last_30d' })
      const currency = String(report.account?.currency || 'PKR').toUpperCase(), fx = Number(client.data.metaFxRate || 0)
      const spend = Number(report.totals?.spend || 0) * (currency === 'PKR' ? 1 : fx || 0)
      if (spend) { const cpl = spend / total, ratio = cpl / target; add('cpl', 'Cost per lead vs target', ratio <= 1 ? 20 : ratio <= 1.5 ? 12 : ratio <= 2 ? 6 : 0, 20, `PKR ${Math.round(cpl).toLocaleString('en')} vs target PKR ${Math.round(target).toLocaleString('en')}`, ratio > 1.2 ? `CPL ${Math.round((ratio - 1) * 100)}% above target` : '') }
    } catch { /* Meta unavailable: this part is skipped */ }
  }
  // 3. Payments.
  const records = (await q("SELECT id,kind,name,assignee,data FROM records WHERE client=? AND kind IN ('invoice','payment','task')", client.id).all()).results.map(rowOut)
  const paid = new Map()
  for (const row of records.filter((item) => item.kind === 'payment')) paid.set(row.data.invoice, (paid.get(row.data.invoice) || 0) + Number(row.data.invoiceAmount ?? row.data.amount ?? 0))
  const today = pktDate(now)
  const late = records.filter((row) => row.kind === 'invoice' && !['Draft', 'Void', 'Paid'].includes(String(row.data.status)) && Number(row.data.amount || 0) - (paid.get(row.id) || 0) > 0.5 && row.data.due && row.data.due < today).map((row) => Math.round((Date.parse(today) - Date.parse(row.data.due)) / DAY))
  const worst = late.length ? Math.max(...late) : 0
  add('payments', 'Payments', !worst ? 20 : worst <= 7 ? 12 : worst <= 30 ? 5 : 0, 20, worst ? `${late.length} overdue invoice${late.length === 1 ? '' : 's'}, oldest ${worst} days` : 'No overdue invoices', worst > 7 ? `Invoice ${worst} days overdue` : '')
  // 4. Requests waiting past the 24 working-hour target.
  const tasks = records.filter((row) => row.kind === 'task')
  const created = (task) => Number(task.data.activity?.[0]?.created || 0)
  const waiting = tasks.filter((task) => task.data.requestedByRole === 'client' && String(task.data.status || 'Pending') === 'Pending' && !String(task.assignee || '').trim() && created(task) && addWorkingHours(created(task), 24) < now).length
  add('requests', 'Client requests', !waiting ? 15 : waiting === 1 ? 8 : 0, 15, waiting ? `${waiting} request${waiting === 1 ? '' : 's'} past the response time` : 'All requests answered on time', waiting ? `${waiting} unanswered request${waiting === 1 ? '' : 's'}` : '')
  // 5. Last contact: meeting or a client-visible message.
  const meeting = Number(Date.parse((await q("SELECT MAX(starts_at) AS at FROM meetings WHERE client_id=? AND starts_at<=?", client.id, new Date(now).toISOString()).first())?.at || '') || 0)
  const message = Number((await q("SELECT MAX(m.created) AS at FROM task_messages m JOIN records t ON t.id=m.task WHERE t.client=? AND m.visibility='client'", client.id).first())?.at || 0)
  const last = Math.max(meeting, message)
  const since = last ? Math.floor((now - last) / DAY) : null
  add('contact', 'Last contact', since !== null && since <= 14 ? 10 : since !== null && since <= 30 ? 5 : 0, 10, since === null ? 'No meeting or message yet' : `${since} day${since === 1 ? '' : 's'} ago`, since === null || since > 21 ? (since === null ? 'No recorded contact' : `No contact for ${since} days`) : '')
  // 6. Delivery: package progress, or overdue tasks when there is no package.
  const deliverables = await deliverablesFor(q, client, today.slice(0, 7), now)
  if (deliverables && deliverables.expected) { const ratio = deliverables.done / deliverables.expected; add('delivery', 'Delivery', ratio >= 0.8 ? 10 : ratio >= 0.5 ? 5 : 0, 10, `${deliverables.done} of ${deliverables.total} delivered (${deliverables.expected} expected by now)`, ratio < 0.5 ? 'Behind on monthly deliverables' : '') }
  else { const overdue = tasks.filter((task) => task.data.status !== 'Complete' && String(task.data.dueDate || task.data.date || '') && String(task.data.dueDate || task.data.date) < today && task.data.visibility !== 'internal').length; add('delivery', 'Delivery', !overdue ? 10 : overdue <= 2 ? 5 : 0, 10, overdue ? `${overdue} overdue task${overdue === 1 ? '' : 's'}` : 'No overdue tasks', overdue > 2 ? `${overdue} overdue tasks` : '') }
  const max = parts.reduce((sum, part) => sum + part.max, 0), got = parts.reduce((sum, part) => sum + part.score, 0)
  const score = max ? Math.round(got / max * 100) : 100
  return { client: client.id, name: client.name, score, grade: score >= 75 ? 'Healthy' : score >= 50 ? 'Watch' : 'At risk', parts, reasons: parts.map((part) => part.reason).filter(Boolean), at: now }
}
/** Saves the score; a client that turns "At risk" gets a task for its account manager (one open task at a time). */
async function storeHealth(ctx, client, health) {
  const { q, now } = ctx
  const key = 'health:' + client.id
  const previous = parse((await q('SELECT value FROM workspace_settings WHERE key=?', key).first())?.value, null)
  await q('INSERT INTO workspace_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify({ ...health, previousScore: previous?.score ?? null })).run()
  if (health.grade !== 'At risk' || previous?.grade === 'At risk') return health
  const open = previous?.taskId && await q("SELECT 1 FROM records WHERE id=? AND kind='task' AND COALESCE(json_extract(data,'$.status'),'')<>'Complete'", previous.taskId).first()
  if (open) return health
  const assignee = (await q("SELECT m.email FROM members m JOIN client_team_assignments a ON a.member_email=m.email AND a.client_id=? WHERE m.active=1 AND m.role='account_manager' ORDER BY m.email LIMIT 1", client.id).first())?.email || ''
  const id = crypto.randomUUID(), due = plusDays(pktDate(now), 2)
  const data = { status: 'Pending', type: 'Strategy', priority: 'High', visibility: 'internal', dueDate: due, date: due, notes: `Client health dropped to ${health.score}/100.\n${health.reasons.map((reason) => `• ${reason}`).join('\n')}\n\nCall the client, fix the causes and note what was agreed.`, healthAlert: true, activity: [{ id: crypto.randomUUID(), text: 'Created by the client health score', actor: 'Client health', role: 'system', created: now }] }
  await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'task',?,?,?,?,1)", id, `Client at risk: ${client.name}`, client.id, assignee, JSON.stringify(data)).run()
  await q('UPDATE workspace_settings SET value=? WHERE key=?', JSON.stringify({ ...health, previousScore: previous?.score ?? null, taskId: id }), key).run()
  try { await sendGrowizNotification(ctx.db, ctx.env, { id: `health-risk:${client.id}:${pktDate(now)}`, emails: [...new Set([...(await adminNotificationEmails(ctx.db)), ...(assignee ? [assignee] : [])])], preference: 'taskAssigned', subject: `Client at risk: ${client.name}`, summary: `${client.name} health score is ${health.score}/100. ${health.reasons.join('. ')}.`, href: '/#task' }) } catch (error) { console.error('[Growiz CRM] Health alert email failed.', error) }
  return { ...health, taskId: id }
}
export async function refreshAllHealth(db, env, deps = {}, now = Date.now()) {
  const ctx = { db, env, now, q: (sql, ...args) => db.prepare(sql).bind(...args), ...deps }
  const clients = (await ctx.q("SELECT * FROM records WHERE kind='client' AND id<>? AND COALESCE(json_extract(data,'$.status'),'Active') IN ('Active','Onboarding')", AGENCY_CLIENT_ID).all()).results.map(rowOut)
  let atRisk = 0
  for (const client of clients) { try { const health = await storeHealth(ctx, client, await computeHealth(ctx, client)); if (health.grade === 'At risk') atRisk++ } catch (error) { console.error('[Growiz CRM] Health score failed.', client.id, error) } }
  return { clients: clients.length, atRisk }
}

// ---------- Agency sales deals ----------
function agencyLeadCtx(ctx) {
  const u = { ...ctx.u, role: 'client', client: AGENCY_CLIENT_ID, clientRole: 'owner', clientStaff: false }
  const read = async (id) => { const row = await ctx.q('SELECT * FROM records WHERE id=?', id).first(); return row && row.id === AGENCY_CLIENT_ID ? { ...row, data: parse(row.data, {}) } : null }
  return { db: ctx.db, env: ctx.env, u, admin: true, read, visible: (r) => r?.id === AGENCY_CLIENT_ID, canManageCampaigns: () => true, adsReport: ctx.adsReport, metaConfigured: ctx.metaConfigured, normalizeAccountId: ctx.normalizeAccountId, readMetaSyncSettings: async () => ({ lastRunAt: 0 }) }
}
async function moveLead(ctx, lead, patch, note = '') {
  try { return (await leadAction({ action: 'leadSave', id: lead.id, lead: patch, ...(note ? { note } : {}) }, agencyLeadCtx(ctx))).lead }
  catch (error) { if (error instanceof LeadError) fail(error.status, error.message); throw error }
}
async function dealFor(ctx, leadId) {
  const lead = await ctx.q('SELECT * FROM client_leads WHERE id=? AND client=?', String(leadId || ''), AGENCY_CLIENT_ID).first()
  if (!lead) fail(404, 'Lead not found in the agency pipeline.')
  const deal = await ctx.q('SELECT * FROM agency_deals WHERE lead_id=?', lead.id).first()
  return { lead, deal: deal || { lead_id: lead.id, client_id: '', trial_start: '', trial_end: '', proposal_id: '', contract_id: '', monthly_fee: 0, package: '', converted_at: 0 } }
}
async function saveDeal(ctx, deal) {
  const { q, now } = ctx
  await q(`INSERT INTO agency_deals(lead_id,client_id,trial_start,trial_end,proposal_id,contract_id,monthly_fee,package,converted_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(lead_id) DO UPDATE SET client_id=excluded.client_id,trial_start=excluded.trial_start,trial_end=excluded.trial_end,proposal_id=excluded.proposal_id,contract_id=excluded.contract_id,monthly_fee=excluded.monthly_fee,package=excluded.package,converted_at=excluded.converted_at,updated_at=excluded.updated_at`,
  deal.lead_id, deal.client_id || '', deal.trial_start || '', deal.trial_end || '', deal.proposal_id || '', deal.contract_id || '', Number(deal.monthly_fee || 0), deal.package || '', Number(deal.converted_at || 0), Number(deal.created_at || now), now).run()
}
/** The prospect becomes a client record (status Onboarding) the first time the team needs one: trial, proposal or conversion. */
async function ensureDealClient(ctx, lead, deal, b) {
  const { q, now } = ctx
  if (deal.client_id && await q("SELECT 1 FROM records WHERE id=? AND kind='client'", deal.client_id).first()) return rowOut(await q('SELECT * FROM records WHERE id=?', deal.client_id).first())
  const name = text(b.clientName, 180) || lead.name || 'New client'
  const fee = Number(b.monthlyFee ?? deal.monthly_fee ?? 0)
  const id = crypto.randomUUID()
  const data = { status: 'Onboarding', contact: lead.name || '', email: lead.email || '', phone: lead.phone || '', address: lead.city || '', ...(fee ? { monthlyFee: fee } : {}), source: 'Agency pipeline', agencyLeadId: lead.id, notes: `From the agency pipeline (${lead.campaign || lead.source || 'lead'}).` }
  await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'client',?,'','',?,1)", id, name, JSON.stringify(data)).run()
  deal.client_id = id
  return { id, kind: 'client', name, data, version: 1 }
}
async function dealOut(ctx, row) {
  const { q, now } = ctx
  const client = row.client_id ? rowOut(await q("SELECT id,name,data,version FROM records WHERE id=? AND kind='client'", row.client_id).first()) : null
  const doc = async (id) => { if (!id) return null; const r = rowOut(await q("SELECT id,name,data FROM records WHERE id=? AND kind='document'", id).first()); return r ? { id: r.id, name: r.name, number: r.data.number, status: r.data.status } : null }
  const trialDay = row.trial_start ? Math.min(8, Math.max(0, Math.floor((Date.parse(pktDate(now)) - Date.parse(row.trial_start)) / DAY) + 1)) : 0
  return { leadId: row.lead_id, client: client ? { id: client.id, name: client.name, status: client.data.status } : null, trialStart: row.trial_start, trialEnd: row.trial_end, trialDay, trialOver: Boolean(row.trial_end && row.trial_end < pktDate(now)), proposal: await doc(row.proposal_id), contract: await doc(row.contract_id), monthlyFee: Number(row.monthly_fee || 0), package: row.package, convertedAt: Number(row.converted_at || 0) }
}
async function dealAction(ctx, b) {
  const { q, now, u } = ctx
  if (!isAdmin(u)) fail(403, 'The agency pipeline is for the owner and admins.')
  await ensureAgencyRecord(ctx.db)
  if (b.action === 'agencyProfile') {
    const row = rowOut(await q('SELECT * FROM records WHERE id=?', AGENCY_CLIENT_ID).first())
    const { monthlyFee, metaFxRate, ...data } = row.data
    return { record: { id: row.id, kind: 'client', name: 'Growiz Media', client: '', data: { ...data, metaFxRate }, version: row.version }, serviceAccount: serviceAccountEmail(ctx.env), sheetsReady: sheetsConfigured(ctx.env) }
  }
  if (b.action === 'agencyDealsList') {
    const rows = (await q('SELECT d.* FROM agency_deals d JOIN client_leads l ON l.id=d.lead_id AND l.client=?', AGENCY_CLIENT_ID).all()).results
    const out = {}
    for (const row of rows) out[row.lead_id] = await dealOut(ctx, row)
    return { deals: out }
  }
  const { lead, deal } = await dealFor(ctx, b.leadId)
  switch (b.action) {
    case 'agencyDealSave': {
      if (b.monthlyFee !== undefined) { const fee = Number(b.monthlyFee || 0); if (!Number.isFinite(fee) || fee < 0 || fee > 1e9) fail(400, 'Enter a valid monthly fee.'); deal.monthly_fee = fee }
      if (b.package !== undefined) deal.package = text(b.package, 80)
      await saveDeal(ctx, deal)
      break
    }
    case 'agencyStartTrial': {
      if (deal.trial_start) fail(409, 'The free trial already started for this lead.')
      const start = validDate(b.startDate) ? b.startDate : pktDate(now)
      const client = await ensureDealClient(ctx, lead, deal, b)
      deal.trial_start = start; deal.trial_end = plusDays(start, 6)
      if (b.monthlyFee !== undefined) deal.monthly_fee = Number(b.monthlyFee || 0)
      const merged = { ...client.data, trial: { start, end: deal.trial_end, leadId: lead.id } }
      await q("UPDATE records SET data=?,version=version+1 WHERE id=?", JSON.stringify(merged), client.id).run()
      await saveDeal(ctx, deal)
      for (const workflow of await workflowsByTrigger(q, 'trial')) await runWorkflow(ctx.db, workflow, client, start, actorOf(u))
      if (!['meeting', 'won'].includes(lead.stage)) await moveLead(ctx, lead, { stage: 'meeting' }, `Free trial started (${start} to ${deal.trial_end})`)
      break
    }
    case 'agencyCreateDocument': {
      const docType = b.docType === 'agreement' ? 'agreement' : 'proposal'
      const existing = docType === 'agreement' ? deal.contract_id : deal.proposal_id
      if (existing && await q("SELECT 1 FROM records WHERE id=? AND kind='document' AND json_extract(data,'$.status')<>'Void'", existing).first()) fail(409, `This lead already has a ${docType}. Open it from Documents.`)
      const client = await ensureDealClient(ctx, lead, deal, b)
      if (b.monthlyFee !== undefined && Number(b.monthlyFee) > 0) { deal.monthly_fee = Number(b.monthlyFee); await q("UPDATE records SET data=json_set(data,'$.monthlyFee',?),version=version+1 WHERE id=?", deal.monthly_fee, client.id).run() }
      const templates = (await portalAction({ action: 'docTemplatesList' }, { db: ctx.db, env: ctx.env, u })).templates
      const template = templates.find((item) => item.docType === docType)
      try {
        const result = await portalAction({ action: 'documentCreate', client: client.id, templateId: template?.id, docType }, { db: ctx.db, env: ctx.env, u })
        if (docType === 'agreement') deal.contract_id = result.document.id; else deal.proposal_id = result.document.id
      } catch (error) { if (error instanceof PortalError) fail(error.status, error.message); throw error }
      await saveDeal(ctx, deal)
      await moveLead(ctx, { ...lead, ...(await q('SELECT * FROM client_leads WHERE id=?', lead.id).first()) }, {}, `${docType === 'agreement' ? 'Contract' : 'Proposal'} drafted in Documents`)
      break
    }
    case 'agencyConvert': {
      if (deal.converted_at) fail(409, 'This lead is already a client.')
      const client = await ensureDealClient(ctx, lead, deal, b)
      const fee = Number(b.monthlyFee ?? deal.monthly_fee ?? client.data.monthlyFee ?? 0)
      if (!Number.isFinite(fee) || fee < 0) fail(400, 'Enter a valid monthly fee.')
      const data = { ...client.data, status: 'Active', ...(fee ? { monthlyFee: fee } : {}), wonAt: now }
      delete data.trial
      await q("UPDATE records SET data=?,version=version+1 WHERE id=?", JSON.stringify(data), client.id).run()
      deal.monthly_fee = fee; deal.converted_at = now
      await saveDeal(ctx, deal)
      if (b.startOnboarding !== false) for (const workflow of await workflowsByTrigger(q, 'onboarding')) await runWorkflow(ctx.db, workflow, { ...client, data }, pktDate(now), actorOf(u))
      const fresh = await q('SELECT * FROM client_leads WHERE id=?', lead.id).first()
      await moveLead(ctx, fresh, { stage: 'won', dealValue: fee, dealCurrency: 'PKR' }, `Converted to client: ${client.name}`)
      break
    }
    case 'agencyMarkLost': {
      const reason = text(b.reason, 120) || 'Not interested'
      if (deal.client_id && !deal.converted_at) await q("UPDATE records SET data=json_set(data,'$.status','Closed'),version=version+1 WHERE id=? AND kind='client' AND json_extract(data,'$.status')<>'Active'", deal.client_id).run()
      await saveDeal(ctx, deal)
      await moveLead(ctx, lead, { stage: 'lost', lostReason: reason })
      break
    }
    default: fail(400, 'Unknown action.')
  }
  const saved = await q('SELECT * FROM agency_deals WHERE lead_id=?', lead.id).first()
  const freshLead = await q('SELECT id,stage,version FROM client_leads WHERE id=?', lead.id).first()
  return { deal: saved ? await dealOut(ctx, saved) : null, lead: freshLead }
}

/** Bell notices for the owner and admins: agency leads waiting, follow-ups due, trials ending, clients at risk. */
export async function agencyNotices(db, u, now = Date.now()) {
  if (!isAdmin(u)) return []
  const q = (sql, ...args) => db.prepare(sql).bind(...args)
  const out = []
  try {
    const today = pktDate(now)
    // All four look-ups are independent, so they run together to keep the dashboard fast.
    const [waiting, follow, trials, healthRows] = await Promise.all([q("SELECT COUNT(*) AS n,MAX(created_at) AS at FROM client_leads WHERE client=? AND stage='new' AND created_at>?", AGENCY_CLIENT_ID, now - 7 * DAY).first(), q("SELECT COUNT(*) AS n FROM client_leads WHERE client=? AND follow_up<>'' AND follow_up<=? AND stage NOT IN ('won','lost','junk')", AGENCY_CLIENT_ID, today).first(), q("SELECT d.trial_end,l.name,l.id FROM agency_deals d JOIN client_leads l ON l.id=d.lead_id WHERE d.trial_end<>'' AND d.converted_at=0 AND d.trial_end<=? AND l.stage NOT IN ('won','lost')", plusDays(today, 1)).all(), q("SELECT key,value FROM workspace_settings WHERE key LIKE 'health:%'").all()])
    if (Number(waiting?.n)) out.push({ id: `agency-leads:${waiting.at}`, label: 'New agency leads', detail: `${waiting.n} new lead${Number(waiting.n) === 1 ? '' : 's'} in your sales pipeline`, createdAt: Number(waiting.at), route: 'lead' })
    if (Number(follow?.n)) out.push({ id: `agency-follow:${today}:${follow.n}`, label: 'Sales follow-ups due', detail: `${follow.n} prospect${Number(follow.n) === 1 ? '' : 's'} to follow up today`, createdAt: pktMidnight(now), route: 'lead' })
    for (const row of trials.results) out.push({ id: `trial-end:${row.id}:${row.trial_end}`, label: row.trial_end < today ? 'Free trial ended: decide next step' : 'Free trial ends soon', detail: `${row.name} · trial ends ${row.trial_end}`, createdAt: pktMidnight(now), route: 'lead' })
    for (const row of healthRows.results) { const health = parse(row.value, null); if (health?.grade === 'At risk') out.push({ id: `health:${health.client}:${pktDate(Number(health.at || now))}`, label: 'Client at risk', detail: `${health.name} · health ${health.score}/100`, createdAt: Number(health.at || now), route: 'operations' }) }
  } catch (error) { console.error('[Growiz CRM] Agency notices failed.', error) }
  return out
}

// ---------- Dispatch ----------
export const AGENCY_ACTIONS = new Set([
  'workflowsList', 'workflowSave', 'workflowDelete', 'workflowRun',
  'packageSave', 'deliverableCount', 'deliverablesSummary',
  'workloadSummary', 'profitSummary', 'healthList', 'healthRefresh',
  'agencyProfile', 'agencyDealsList', 'agencyDealSave', 'agencyStartTrial', 'agencyCreateDocument', 'agencyConvert', 'agencyMarkLost',
])
// ctx: { db, env, u, adsReport, metaConfigured, normalizeAccountId }
export async function agencyAction(b, input) {
  const ctx = { ...input, q: (sql, ...args) => input.db.prepare(sql).bind(...args), now: input.now || Date.now() }
  const { q, u, now } = ctx
  if (['packageSave', 'deliverableCount', 'deliverablesSummary'].includes(b.action)) return packageAction(ctx, b)
  if (b.action.startsWith('agency')) return dealAction(ctx, b)
  if (!isAdmin(u)) fail(403, 'Only the owner and admins can open agency operations.')
  switch (b.action) {
    case 'workflowsList':
      await seedWorkflows(q)
      return { workflows: (await q("SELECT * FROM records WHERE kind='workflow' ORDER BY name").all()).results.map(rowOut).map(workflowOut), roles: WORKFLOW_ROLES, triggers: WORKFLOW_TRIGGERS }
    case 'workflowSave': {
      const name = text(b.name, 120)
      if (!name) fail(400, 'Name the workflow.')
      if (!WORKFLOW_TRIGGERS.includes(b.trigger)) fail(400, 'Choose when it runs.')
      const steps = (Array.isArray(b.steps) ? b.steps : []).slice(0, 60).map((item) => ({ id: /^[\w-]{1,60}$/.test(String(item?.id || '')) ? String(item.id) : crypto.randomUUID(), day: Math.max(0, Math.min(90, Math.round(Number(item?.day || 0)))), role: WORKFLOW_ROLES.includes(item?.role) ? item.role : 'account_manager', title: text(item?.title, 180), type: text(item?.type, 40) || 'Strategy', notes: text(item?.notes, 2000), priority: ['Low', 'Medium', 'High', 'Urgent'].includes(item?.priority) ? item.priority : 'Medium' })).filter((item) => item.title)
      if (!steps.length) fail(400, 'Add at least one task.')
      const clientIds = (Array.isArray(b.clientIds) ? b.clientIds : []).map(String).slice(0, 300)
      const data = { trigger: b.trigger, description: text(b.description, 300), active: b.active !== false, clientIds, steps, updatedAt: now }
      if (b.id) {
        const row = rowOut(await q("SELECT * FROM records WHERE id=? AND kind='workflow'", String(b.id)).first())
        if (!row) fail(404, 'Workflow not found.')
        const result = await q("UPDATE records SET name=?,data=?,version=version+1 WHERE id=? AND version=?", name, JSON.stringify({ ...row.data, ...data }), row.id, Number(b.version ?? row.version)).run()
        if (!result.meta.changes) fail(409, 'This workflow changed. Refresh and try again.')
        return { workflow: workflowOut({ ...row, name, data: { ...row.data, ...data }, version: row.version + 1 }) }
      }
      const id = crypto.randomUUID()
      await q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'workflow',?,'','',?,1)", id, name, JSON.stringify(data)).run()
      return { workflow: workflowOut({ id, name, data, version: 1 }) }
    }
    case 'workflowDelete':
      await q("DELETE FROM records WHERE id=? AND kind='workflow'", String(b.id || '')).run()
      return { ok: true }
    case 'workflowRun': {
      const row = rowOut(await q("SELECT * FROM records WHERE id=? AND kind='workflow'", String(b.id || '')).first())
      if (!row) fail(404, 'Workflow not found.')
      const client = rowOut(await q("SELECT * FROM records WHERE id=? AND kind='client'", String(b.client || '')).first())
      if (!client || client.id === AGENCY_CLIENT_ID) fail(404, 'Choose a client.')
      const start = validDate(b.startDate) ? b.startDate : pktDate(now)
      const result = await runWorkflow(ctx.db, workflowOut(row), client, start, actorOf(u))
      return { ok: true, created: result.ids.length }
    }
    case 'workloadSummary': return workload(ctx)
    case 'profitSummary': return profitability(ctx, validMonth(b.month) ? b.month : pktDate(now).slice(0, 7))
    case 'healthList':
    case 'healthRefresh': {
      const clients = (await q("SELECT * FROM records WHERE kind='client' AND id<>? AND COALESCE(json_extract(data,'$.status'),'Active') IN ('Active','Onboarding') ORDER BY name", AGENCY_CLIENT_ID).all()).results.map(rowOut)
      const out = []
      for (const client of clients) {
        let stored = parse((await q('SELECT value FROM workspace_settings WHERE key=?', 'health:' + client.id).first())?.value, null)
        const due = b.action === 'healthRefresh' && (!b.client || b.client === client.id)
        if (due || !stored || now - Number(stored.at || 0) > DAY) stored = await storeHealth(ctx, client, await computeHealth(ctx, client))
        out.push(stored)
      }
      return { clients: out.sort((a, b2) => a.score - b2.score) }
    }
  }
  fail(400, 'Unknown action.')
}
