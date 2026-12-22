// What each of the 26 workflows actually does. Every handler reads the CRM and returns results for the engine to save.
// None of them sends, publishes, pays, edits an ad or changes an existing record: approved work is applied separately.
import { AGENCY_CLIENT_ID, leadRange, leadStats } from './leads.mjs'
import { assigneeFor, deliverablesFor } from './agency.mjs'
import { writeSummary } from './automation-ai.mjs'
import { activeBrands, Blocked, contentFingerprint, effective, fingerprint, getState, parse, putState, rowOut } from './automation-engine.mjs'
import { APPROVE_ROLES, AREA_ROLES, DAY, pktDate, plusDays, weekdayOf, WORKFLOWS } from './automation-catalog.mjs'
import { angleFor, brandProfile, cleanAds, profileGaps, rankPages, readWatchlist, researchView, RULES, scanBrand, sourceFor } from './automation-research.mjs'

const ADMINS = ['owner', 'admin']
const CLOSED = ['won', 'lost', 'junk']
const QUALIFIED_SQL = "(stage IN ('interested','meeting','won') OR qualified_at>0)"
const money = (value, currency = 'PKR') => `${currency} ${Math.round(Number(value || 0)).toLocaleString('en')}`
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`
const dueOf = (row) => String(row.data.dueDate || row.data.date || '')
const daysInMonth = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()
const monthName = (month) => new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`))
const fact = (id, label, value) => ({ id, label, value })

async function names(q) { return new Map((await q('SELECT email,display_name FROM members').all()).results.map((row) => [row.email, row.display_name || row.email.split('@')[0]])) }
async function brandOf(ctx) {
  const client = rowOut(await ctx.q("SELECT * FROM records WHERE id=? AND kind='client'", ctx.job.scope).first())
  if (!client) throw new Blocked('The client record is unavailable.')
  return client
}
async function ownerOf(q, client) { return (await q("SELECT m.display_name,m.email FROM members m JOIN client_team_assignments a ON a.member_email=m.email AND a.client_id=? WHERE m.active=1 AND m.role='account_manager' ORDER BY m.email LIMIT 1", client).first())?.display_name || 'Owner / admin' }
/** Reuses the earlier wording when the facts have not changed, so a second run is identical and costs nothing. */
async function wording(ctx, key, purpose, facts, fallback) {
  const factsKey = fingerprint(facts), previous = parse((await ctx.q('SELECT body FROM automation_outputs WHERE dedupe_key=?', key).first())?.body, null)
  if (previous?.factsKey === factsKey) return { summary: previous.summary, wording: previous.wording, factsKey }
  const result = await writeSummary({ db: ctx.db, env: ctx.env, now: ctx.now, requestKey: `${key}:${factsKey}`, purpose, scope: ctx.job.scope, facts, fallback })
  return { summary: result.text, wording: result.wording, factsKey }
}

// ---------- Phase 1 ----------
async function accessHealth({ q, now, env }) {
  const issues = [], today = pktDate(now)
  const add = (key, title, detail, severity = 'high', route = 'settings') => issues.push({ key: `health:${key}`, title, detail, severity, route })
  const [backup, failed, call, expiring, sources, campaigns, capi] = await Promise.all([
    q("SELECT MAX(created_at) AS at FROM backup_runs WHERE status='completed'").first(), q("SELECT MAX(created_at) AS at FROM backup_runs WHERE status='failed'").first(),
    q("SELECT value FROM workspace_settings WHERE key='scheduler_last_call'").first(),
    q("SELECT email,display_name,access_until FROM members WHERE active=1 AND access_until>0 AND access_until<? AND role NOT IN ('owner','admin')", now + 7 * DAY).all(),
    q("SELECT s.client,s.last_error,r.name FROM lead_sources s LEFT JOIN records r ON r.id=s.client WHERE s.status='error'").all(),
    q("SELECT COUNT(*) AS n FROM records WHERE kind='campaign' AND COALESCE(json_extract(data,'$.metaError'),'')<>'' AND COALESCE(json_extract(data,'$.metaErrorAt'),0)>COALESCE(json_extract(data,'$.metaSyncedAt'),0)").first(),
    q("SELECT client,COUNT(*) AS n FROM capi_events WHERE status='failed' AND created_at>? GROUP BY client", now - 2 * DAY).all(),
  ])
  if (Number(failed?.at || 0) > Number(backup?.at || 0)) add('backup-failed', 'The last backup failed', 'Run a manual backup from Settings, then check tomorrow’s automatic one.')
  else if (!backup?.at || Number(backup.at) < now - 36 * 3600000) add('backup-old', 'No recent backup', backup?.at ? `The last good backup was on ${pktDate(Number(backup.at))}.` : 'No backup has finished yet.')
  if (env.META_ACCESS_TOKEN && (!call?.value || Number(call.value) < now - 3 * 3600000)) add('scheduler', 'The 10-minute sync scheduler has stopped calling', 'Check the job at cron-job.org. Ads and leads are only refreshed once a day until it is fixed.')
  for (const row of expiring.results) add(`access:${row.email}`, `${row.display_name || 'A team member'}’s access ${Number(row.access_until) < now ? 'has ended' : 'ends soon'}`, `End date ${pktDate(Number(row.access_until))}. Extend it or reassign their open tasks.`, 'normal', 'member')
  for (const row of sources.results) add(`source:${row.client}`, `Lead source failing: ${row.name || 'client'}`, 'New leads may be missing. Open Lead Quality to reconnect the sheet or form.', 'high', 'lead-quality')
  if (Number(campaigns?.n)) add('meta', `${plural(Number(campaigns.n), 'campaign')} failing to sync from Meta`, 'Open Campaigns to see Meta’s message.', 'normal', 'campaign')
  for (const row of capi.results) add(`capi:${row.client}`, 'Conversion events failing for a client', `${plural(Number(row.n), 'event')} failed in two days. The existing sync retries them; nothing is resent from here.`, 'normal', 'lead-quality')
  return { summary: issues.length ? `${plural(issues.length, 'problem')} found on ${today}` : `All checks passed on ${today}`, issues, watches: ['health:'] }
}

async function syncHealth(ctx) {
  const { q, db, job, now } = ctx, client = await brandOf(ctx), month = pktDate(now).slice(0, 7)
  const campaigns = (await q("SELECT id,name,data FROM records WHERE kind='campaign' AND client=? AND COALESCE(json_extract(data,'$.metaCampaignId'),'')<>''", client.id).all()).results.map(rowOut)
  const byName = new Map((await q("SELECT campaign,COUNT(*) AS n FROM client_leads WHERE client=? AND source IN ('sheet','meta') GROUP BY campaign", client.id).all()).results.map((row) => [row.campaign, Number(row.n)]))
  const sources = (await q('SELECT status,last_synced_at,last_count FROM lead_sources WHERE client=?', client.id).all()).results
  const capi = await q("SELECT SUM(status='sent') AS sent,SUM(status='failed') AS failed FROM capi_events WHERE client=? AND created_at>?", client.id, now - 7 * DAY).first()
  const rows = campaigns.filter((row) => Number(row.data.leads || 0) || byName.get(row.data.metaName || row.name)).map((row) => ({ campaign: row.data.metaName || row.name, meta: Number(row.data.leads || 0), crm: byName.get(row.data.metaName || row.name) || 0 }))
  const metaAt = Math.max(0, ...campaigns.map((row) => Number(row.data.metaSyncedAt || 0))), leadsAt = Math.max(0, ...sources.map((row) => Number(row.last_synced_at || 0)))
  const counts = { metaAt, leadsAt, campaigns: rows, capiSent: Number(capi?.sent || 0), capiFailed: Number(capi?.failed || 0) }
  // More than 15% (and more than 5 leads) apart is worth a look; small gaps are normal timing differences.
  const gaps = rows.filter((row) => Math.abs(row.meta - row.crm) > Math.max(5, row.meta * 0.15))
  const issues = gaps.length ? [{ key: `sync-gap:${client.id}`, title: `${client.name}: lead counts do not match Meta`, detail: gaps.slice(0, 3).map((row) => `${row.campaign}: Meta ${row.meta}, CRM ${row.crm}`).join(' · '), route: 'lead-quality', owner: await ownerOf(q, client.id) }] : []
  return { summary: `${plural(rows.length, 'campaign')} compared, ${plural(gaps.length, 'gap')}`, issues, watches: [`sync-gap:${client.id}`], writes: [
    q("INSERT INTO automation_snapshots(scope,source,receipt,counts,created_at) VALUES(?,'sync',?,?,?) ON CONFLICT(scope,source,receipt) DO NOTHING", client.id, job.ref || month, JSON.stringify(counts), now),
    putState(db, `fresh:${client.id}`, { metaAt, leadsAt }),
  ] }
}

/** Matches spend and outcomes per ad. Uses Meta's ad ID; a name is used only when exactly one ad has it. */
export function matchAds(spendRows, leadGroups) {
  const byId = new Map(spendRows.map((row) => [String(row.id), row])), byName = new Map()
  for (const row of spendRows) { const key = `${row.campaignName}\u0001${row.name}`; byName.set(key, byName.has(key) ? null : row) }
  const out = new Map(spendRows.map((row) => [String(row.id), { id: String(row.id), name: row.name, campaign: row.campaignName, spend: Number(row.spend || 0), leads: 0, qualified: 0 }]))
  let unmatched = 0, total = 0
  for (const group of leadGroups) {
    const n = Number(group.n), hit = group.ad_id ? byId.get(String(group.ad_id)) : group.ad ? byName.get(`${group.campaign}\u0001${group.ad}`) : null
    total += n
    if (!hit) { unmatched += n; continue }
    const row = out.get(String(hit.id)); row.leads += n; row.qualified += Number(group.qualified)
  }
  return { total, unmatched, coverage: total ? (total - unmatched) / total : 0, rows: [...out.values()].filter((row) => row.spend || row.leads).map((row) => ({ ...row, cost: row.qualified > 0 ? row.spend / row.qualified : null, rate: row.leads ? row.qualified / row.leads : null })) }
}
async function performance(ctx) {
  const { q, env, now, deps } = ctx, client = await brandOf(ctx), profile = await brandProfile(ctx.db, client)
  const until = plusDays(pktDate(now), -1), since = `${until.slice(0, 7)}-01`, label = profile.qualifiedLabel || 'qualified lead'
  const account = deps.normalizeAccountId?.(client.data.metaAdAccountId), owner = await ownerOf(q, client.id)
  const setup = { key: `setup:${client.id}:ad-account`, title: `${client.name}: no ad account linked`, route: 'client', owner }
  if (!account) throw new Blocked('Link this client’s Meta ad account to compare spend with qualified leads.', setup)
  if (!deps.metaConfigured?.(env)) throw new Blocked('Meta is not connected on this server.', { key: 'setup:meta', title: 'Meta is not connected', scope: '', area: 'health', route: 'settings' })
  const report = await deps.adsReport(env, account, { level: 'ad', since, until })
  const groups = (await q(`SELECT ad_id,campaign,ad,COUNT(*) AS n,SUM(CASE WHEN ${QUALIFIED_SQL} THEN 1 ELSE 0 END) AS qualified FROM client_leads WHERE client=? AND lead_at>=? AND lead_at<? AND duplicate_of='' GROUP BY ad_id,campaign,ad`, client.id, Date.parse(since + 'T00:00:00+05:00'), Date.parse(plusDays(until, 1) + 'T00:00:00+05:00')).all()).results
  const match = matchAds(report.rows || [], groups), currency = String(report.account?.currency || 'PKR').toUpperCase()
  const spend = Number(report.totals?.spend ?? match.rows.reduce((sum, row) => sum + row.spend, 0)), qualified = match.rows.reduce((sum, row) => sum + row.qualified, 0)
  const sources = (await q('SELECT status,last_synced_at FROM lead_sources WHERE client=?', client.id).all()).results
  const stale = !sources.length || sources.some((row) => row.status === 'error' || Number(row.last_synced_at) < now - 26 * 3600000)
  const missing = []
  if (stale) missing.push('Lead source is not up to date')
  if (match.total && match.coverage < 0.9) missing.push(`${match.unmatched} of ${match.total} leads have no matching ad`)
  if (!match.total) missing.push('No leads received in this period')
  // Pacing needs an approved plan in the same currency.
  const plan = Number(profile.adPlanMonthly || 0), elapsed = Number(until.slice(8)), fx = Number(client.data.metaFxRate || 0), spendPkr = currency === 'PKR' ? spend : fx ? spend * fx : null
  const expected = plan * elapsed / daysInMonth(until.slice(0, 7)), pace = plan && spendPkr !== null && expected ? spendPkr / expected : null
  if (!plan) missing.push('Approved monthly ad budget is not set')
  else if (spendPkr === null) missing.push(`Exchange rate for ${currency} is not set`)
  const complete = !stale && match.total > 0 && match.coverage >= 0.9
  const cost = complete && qualified ? spend / qualified : null
  const facts = [fact('period', 'Period', `${since} to ${until}`), fact('spend', 'Ad spend', money(spend, currency)), fact('leads', 'Distinct leads', match.total), fact('qualified', `Matched ${label}s`, qualified), fact('cost', `Cost per ${label}`, cost === null ? 'Unavailable' : money(cost, currency)), fact('pace', 'Spend against plan', pace === null ? 'Unavailable' : `${Math.round(pace * 100)}%`)]
  const fallback = !complete ? `No cost advice for ${client.name} yet: ${missing.filter((item) => !item.startsWith('Approved')).join('; ').toLowerCase() || 'the data is incomplete'}.` : cost === null ? `${client.name} spent ${money(spend, currency)} with no ${label} yet, so a cost per ${label} is not available.` : `${client.name} spent ${money(spend, currency)} for ${plural(qualified, label)}, or ${money(cost, currency)} each.`
  const key = `performance:${client.id}:${until}`, text = await wording(ctx, key, 'Daily performance summary', facts, fallback)
  const rows = match.rows.sort((a, b) => (a.cost ?? Infinity) - (b.cost ?? Infinity) || b.spend - a.spend)
  const outputs = [{ key, title: `${client.name}: performance to ${until}`, day: pktDate(now), body: { ...text, facts, missing, sample: Boolean(env.AUTOMATION_REHEARSAL), evidence: [{ label: 'Meta spend', at: until }, { label: 'Lead totals from the CRM', at: until }], table: { columns: ['Ad', 'Spend', 'Leads', 'Qualified', `Cost per ${label}`], rows: rows.slice(0, 20).map((row) => [row.name, money(row.spend, currency), row.leads, row.qualified, complete && row.cost !== null ? money(row.cost, currency) : 'Unavailable']) } } }]
  // A proposal needs two ads with real outcomes. It suggests a comparison and never a budget change.
  const ranked = rows.filter((row) => row.cost !== null && row.leads >= 5)
  if (complete && ranked.length >= 2 && ranked.at(-1).cost >= ranked[0].cost * 1.5) {
    const best = ranked[0], other = ranked.at(-1)
    outputs.push({ key: `performance-test:${client.id}:${until.slice(0, 7)}`, title: `${client.name}: test the opening of “${best.name}”`, review: true, body: { summary: `“${best.name}” reaches a ${label} for ${money(best.cost, currency)}, against ${money(other.cost, currency)} for “${other.name}”. Test the first ad’s opening on the second ad’s offer.`, wording: 'rules', facts: [fact('best', best.name, `${plural(best.qualified, label)} from ${money(best.spend, currency)}`), fact('other', other.name, `${plural(other.qualified, label)} from ${money(other.spend, currency)}`)], lists: [{ title: 'Before acting', rows: [{ text: 'Keep the audience, offer and budget the same during the test.' }, { text: `Decide only after each ad has at least 5 more ${label}s or 7 full days.` }, { text: 'Check that quotes followed: a cheap enquiry is not yet a sale.' }] }], evidence: [{ label: 'Matched spend and outcomes', at: until }] } })
  }
  const issues = []
  if (!plan) issues.push({ key: `setup:${client.id}:ad-plan`, title: `${client.name}: approved ad budget missing`, detail: 'Add it in Brand setup so pacing can be checked.', route: 'automation', owner })
  if (match.total >= 10 && match.coverage < 0.9) issues.push({ key: `attribution:${client.id}`, title: `${client.name}: leads without a matching ad`, detail: `${match.unmatched} of ${match.total} leads this month. Add the ad ID column to the lead sheet.`, route: 'lead-quality', owner })
  if (pace !== null && (pace > 1.2 || pace < 0.7) && elapsed >= 5) issues.push({ key: `pacing:${client.id}`, title: `${client.name}: spend is ${pace > 1 ? 'ahead of' : 'behind'} plan`, detail: `${Math.round(pace * 100)}% of the plan for this point in the month.`, severity: pace > 1.4 ? 'high' : 'normal', route: 'campaign', owner })
  return { summary: fallback, outputs, issues, watches: [`setup:${client.id}:ad-`, `attribution:${client.id}`, `pacing:${client.id}`, 'setup:meta'] }
}

async function deliveryCheck(ctx) {
  const { q, now } = ctx, client = await brandOf(ctx), today = pktDate(now), people = await names(q), manager = await ownerOf(q, client.id)
  const rows = (await q("SELECT * FROM records WHERE client=? AND kind IN ('task','creative','asset','post')", client.id).all()).results.map(rowOut), seen = new Set()
  // Each item appears once, in the first list that applies.
  const take = (row, text, owner) => { if (seen.has(row.id)) return null; seen.add(row.id); return { id: row.id, kind: row.kind, text: row.name, meta: text, owner } }
  const open = rows.filter((row) => row.kind === 'task' && row.data.status !== 'Complete')
  const waiting = [...rows.filter((row) => row.kind === 'post' && row.data.status === 'Waiting for approval').map((row) => take(row, 'Waiting for the client’s approval', 'Client')), ...rows.filter((row) => ['creative', 'asset'].includes(row.kind) && row.data.status === 'In review').map((row) => take(row, 'Waiting for review', manager)), ...open.filter((row) => row.data.status === 'In review').map((row) => take(row, 'Waiting for sign-off', manager))]
  const late = open.filter((row) => dueOf(row) && dueOf(row) < today).sort((a, b) => dueOf(a).localeCompare(dueOf(b))).map((row) => take(row, `Due ${dueOf(row)}`, people.get(row.assignee) || 'Not assigned'))
  const assets = rows.filter((row) => ['creative', 'asset'].includes(row.kind) && ['Draft', 'Changes requested'].includes(row.data.status) && !row.data.url && !(row.data.attachments || []).length).map((row) => take(row, 'No file added yet', people.get(row.assignee) || 'Not assigned'))
  const pkg = await deliverablesFor(q, client, today.slice(0, 7), now)
  const lists = [{ title: 'Late', rows: late }, { title: 'Waiting for approval', rows: waiting }, { title: 'Missing files', rows: assets }].map((list) => ({ ...list, rows: list.rows.filter(Boolean).slice(0, 25) })).filter((list) => list.rows.length)
  const count = lists.reduce((sum, list) => sum + list.rows.length, 0)
  const summary = count ? `${plural(count, 'item')} need attention${pkg ? `, with ${pkg.done} of ${pkg.total} deliverables done` : ''}.` : pkg ? `Nothing is blocked. ${pkg.done} of ${pkg.total} deliverables are done.` : 'Nothing is blocked.'
  return { summary, outputs: [{ key: `delivery:${client.id}:${today}`, title: `${client.name}: delivery on ${today}`, body: { summary, wording: 'rules', facts: pkg ? [fact('done', 'Delivered this month', `${pkg.done} of ${pkg.total}`), fact('expected', 'Expected by today', pkg.expected)] : [], lists, missing: pkg ? [] : ['No monthly package is set'], evidence: [{ label: 'CRM tasks and approvals', at: today }] } }] }
}

export async function agencyPeople(q, now) {
  const members = (await q("SELECT email,display_name,role,access_until FROM members WHERE active=1 AND role<>'client'").all()).results.filter((row) => ADMINS.includes(row.role) || !Number(row.access_until) || Number(row.access_until) > now)
  const assigned = new Map()
  for (const row of (await q('SELECT member_email,client_id FROM client_team_assignments').all()).results) assigned.set(row.member_email, [...(assigned.get(row.member_email) || []), row.client_id])
  return members.map((row) => ({ email: row.email, name: row.display_name || row.email.split('@')[0], role: row.role, admin: ADMINS.includes(row.role), brands: new Set(assigned.get(row.email) || []) }))
}
export const canRead = (person, item) => (AREA_ROLES[item.area] || []).includes(person.role) && (person.admin || (Boolean(item.scope) && person.brands.has(item.scope)) || (Boolean(item.viewer) && item.viewer === person.email)) && (!item.viewer || item.viewer === person.email)
async function dailyBrief(ctx) {
  const { q, now, settings } = ctx, today = pktDate(now), people = await agencyPeople(q, now), nameOf = await names(q)
  const [issues, pending, tasks, runs, clients] = await Promise.all([
    q("SELECT * FROM automation_issues WHERE status='open'").all(), q("SELECT id,workflow,scope,area,viewer,title FROM automation_outputs WHERE status='pending' ORDER BY created_at").all(),
    q("SELECT * FROM records WHERE kind='task' AND COALESCE(json_extract(data,'$.status'),'')<>'Complete'").all(), q("SELECT workflow,scope,state FROM automation_jobs WHERE scheduled_for>=? AND state IN ('failed','blocked','missed')", now - DAY).all(),
    q("SELECT id,name FROM records WHERE kind='client'").all(),
  ])
  const clientName = new Map(clients.results.map((row) => [row.id, row.name])), taskRows = tasks.results.map(rowOut).filter((row) => dueOf(row) && dueOf(row) <= today)
  const outputs = people.filter((person) => AREA_ROLES.brief.includes(person.role)).map((person) => {
    const mine = issues.results.filter((row) => canRead(person, row)), decisions = pending.results.filter((row) => canRead(person, row) && (APPROVE_ROLES[row.area] || []).includes(person.role))
    const work = taskRows.filter((row) => person.admin || row.assignee === person.email || (row.data.coAssignees || []).includes(person.email)).sort((a, b) => dueOf(a).localeCompare(dueOf(b)))
    const urgent = mine.filter((row) => row.severity === 'high').map((row) => ({ rank: 0, text: row.title, meta: row.detail, owner: row.owner, due: 'Today', why: 'Other results may be wrong until this is fixed.', route: row.route, issue: row.key }))
    const late = work.filter((row) => dueOf(row) < today).map((row) => ({ rank: 1, id: row.id, text: row.name, meta: clientName.get(row.client) || '', owner: nameOf.get(row.assignee) || 'Not assigned', due: dueOf(row), why: 'Already late for the client.', route: 'task' }))
    const due = work.filter((row) => dueOf(row) === today).map((row) => ({ rank: 2, id: row.id, text: row.name, meta: clientName.get(row.client) || '', owner: nameOf.get(row.assignee) || 'Not assigned', due: today, why: 'Late from tomorrow.', route: 'task' }))
    const decide = decisions.map((row) => ({ rank: 3, output: row.id, text: row.title, meta: clientName.get(row.scope) || 'Growiz Media', owner: person.name, due: 'When ready', why: 'The work waits for your decision.', route: 'automation' }))
    const other = mine.filter((row) => row.severity !== 'high').map((row) => ({ rank: 4, text: row.title, meta: row.detail, owner: row.owner, due: 'This week', why: 'Results stay incomplete until this is filled in.', route: row.route, issue: row.key }))
    const all = [...urgent, ...late, ...due, ...decide, ...other], strip = ({ rank, ...item }) => item
    const stale = person.admin ? [...new Set(runs.results.map((row) => WORKFLOWS.find((item) => item.id === row.workflow)?.title).filter(Boolean))] : []
    const off = person.admin ? ['performance', 'delivery-check', 'access-health'].filter((id) => !effective(settings, id).on).map((id) => WORKFLOWS.find((item) => item.id === id).title) : []
    const summary = all.length ? `${plural(urgent.length, 'urgent problem')}, ${plural(late.length, 'late task')} and ${plural(decide.length, 'decision')} today.` : 'Nothing needs you this morning.'
    return { key: `brief:${today}:${person.email}`, viewer: person.email, scope: '', title: `Daily brief for ${today}`, body: { summary, wording: 'rules', next: all.slice(0, 3).map(strip), lists: [{ title: 'Urgent problems', rows: urgent.map(strip) }, { title: 'Late and due today', rows: [...late, ...due].map(strip).slice(0, 30) }, { title: 'Waiting for your decision', rows: decide.map(strip).slice(0, 30) }, { title: 'Setup gaps and lower priority', rows: other.map(strip).slice(0, 30) }].filter((list) => list.rows.length), missing: [...stale.map((title) => `${title}: no good result in the last day`), ...off.map((title) => `${title}: switched off`)], evidence: [{ label: 'CRM records', at: today }] } }
  })
  return { summary: `${plural(outputs.length, 'brief')} prepared`, outputs }
}
async function closeDay({ q, now }) {
  const today = pktDate(now), nameOf = await names(q), rows = (await q("SELECT r.*,c.name AS clientName FROM records r LEFT JOIN records c ON c.id=r.client WHERE r.kind='task'").all()).results.map(rowOut)
  const item = (row) => ({ id: row.id, kind: 'task', text: row.name, meta: row.clientName || '', owner: nameOf.get(row.assignee) || 'Not assigned', due: dueOf(row), route: 'task' })
  const done = rows.filter((row) => row.data.status === 'Complete' && row.data.completedOn === today), review = rows.filter((row) => row.data.status === 'In review'), carried = rows.filter((row) => !['Complete', 'In review'].includes(row.data.status) && dueOf(row) && dueOf(row) <= today)
  const failed = (await q("SELECT workflow,state,COUNT(*) AS n FROM automation_jobs WHERE created_at>=? AND state IN ('failed','blocked') GROUP BY workflow,state", now - DAY).all()).results
  const summary = `${plural(done.length, 'task')} completed, ${review.length} waiting for review and ${carried.length} carried to tomorrow.`
  return { summary, outputs: [{ key: `close:${today}`, title: `Day close for ${today}`, body: { summary, wording: 'rules', lists: [{ title: 'Completed', rows: done.map(item).slice(0, 40) }, { title: 'Waiting for review', rows: review.map(item).slice(0, 40) }, { title: 'Carried to tomorrow', rows: carried.map(item).slice(0, 60) }, { title: 'Automation problems', rows: failed.map((row) => ({ text: WORKFLOWS.find((entry) => entry.id === row.workflow)?.title || row.workflow, meta: `${row.state}, ${plural(Number(row.n), 'run')}` })) }].filter((list) => list.rows.length), evidence: [{ label: 'CRM tasks', at: today }] } }] }
}

// ---------- Phase 2 ----------
const enrol = (q, brand, stage, gaps, now) => q("INSERT INTO research_discovery(brand_id,stage,due,gaps,enrolled_at) VALUES(?,?,0,?,?) ON CONFLICT(brand_id) DO NOTHING", brand, stage, JSON.stringify(gaps), now)
export async function setupCheck(q, db, client) {
  const profile = await brandProfile(db, client), gaps = profileGaps(profile), owner = await ownerOf(q, client.id), issues = []
  const [team, source, kit] = await Promise.all([q('SELECT 1 FROM client_team_assignments WHERE client_id=?', client.id).first(), q('SELECT 1 FROM lead_sources WHERE client=?', client.id).first(), q("SELECT 1 FROM records WHERE kind='brandkit' AND client=?", client.id).first()])
  if (gaps.length) issues.push({ key: `setup:${client.id}:profile`, title: `${client.name}: brand setup is incomplete`, detail: `Missing: ${gaps.join(', ')}.`, route: 'automation', owner })
  if (!team) issues.push({ key: `setup:${client.id}:team`, title: `${client.name}: no team assigned`, detail: 'Assign at least an account manager in People & Access.', route: 'member' })
  const checks = [['Brand setup form', !gaps.length], ['Team assigned', Boolean(team)], ['Monthly package', Boolean(client.data.package?.items?.length)], ['Ad account linked', Boolean(client.data.metaAdAccountId)], ['Lead source connected', Boolean(source)], ['Brand kit', Boolean(kit)]]
  return { profile, gaps, issues, checks }
}
async function activateBrand(ctx) {
  const { q, db, now } = ctx, client = await brandOf(ctx), check = await setupCheck(q, db, client), watch = await readWatchlist(db, client.id)
  const left = check.checks.filter(([, ok]) => !ok).map(([label]) => label)
  return { summary: left.length ? `${plural(left.length, 'setup step')} left` : 'Setup complete', issues: check.issues, watches: [`setup:${client.id}:profile`, `setup:${client.id}:team`], writes: [enrol(q, client.id, watch ? 'watching' : check.gaps.length ? 'needs_profile' : 'queued', check.gaps, now)],
    outputs: [{ key: `setup:${client.id}`, title: `${client.name}: setup`, body: { summary: left.length ? `Still needed: ${left.join(', ').toLowerCase()}.` : 'Everything the workflows need is in place.', wording: 'rules', lists: [{ title: 'Checklist', rows: check.checks.map(([label, ok]) => ({ text: label, meta: ok ? 'Done' : 'Missing' })) }], missing: check.gaps, evidence: [{ label: 'Client record', at: pktDate(now) }] } }] }
}
async function roster({ q, db, now }) {
  const state = await getState(db, 'roster') || { cursor: '', done: false }, brands = await activeBrands(db), writes = []
  const known = new Map((await q('SELECT brand_id,stage FROM research_discovery').all()).results.map((row) => [row.brand_id, row.stage]))
  // First pass: 20 brands per run, resuming from the saved position. Afterwards only new or changed brands are touched.
  const page = state.done ? brands.filter((brand) => !known.has(brand.id)).slice(0, RULES.rosterBatch) : brands.filter((brand) => brand.id > state.cursor).slice(0, RULES.rosterBatch)
  for (const brand of page) { const gaps = profileGaps(await brandProfile(db, brand)); if (!known.has(brand.id)) writes.push(enrol(q, brand.id, await readWatchlist(db, brand.id) ? 'watching' : gaps.length ? 'needs_profile' : 'queued', gaps, now)) }
  if (!state.done) writes.push(putState(db, 'roster', page.length < RULES.rosterBatch ? { cursor: '', done: true, brands: brands.length } : { cursor: page.at(-1).id, done: false }))
  let ready = 0
  for (const brand of brands.filter((item) => known.get(item.id) === 'needs_profile')) if (!profileGaps(await brandProfile(db, brand)).length) { ready++; writes.push(q("UPDATE research_discovery SET stage='queued',due=?,gaps='[]' WHERE brand_id=? AND stage='needs_profile'", now, brand.id)) }
  return { summary: page.length || ready ? `${plural(page.length, 'brand')} checked, ${ready} ready for research` : 'No changes', writes }
}
const blockedIssue = (profile, message) => ({ key: `research-blocked:${profile.country || 'unknown'}`, scope: '', area: 'research', title: `Competitor ads are blocked for ${profile.country || 'this country'}`, detail: message, route: 'automation' })
async function discover(ctx) {
  const { q, db, env, now } = ctx, client = await brandOf(ctx), profile = await brandProfile(db, client), gaps = profileGaps(profile)
  const stage = (name, due, extra = '') => q(`UPDATE research_discovery SET stage=?,due=?,attempts=attempts+1,checked=?${extra} WHERE brand_id=?`, name, due, pktDate(now), client.id)
  // A list a person made, edited or paused always wins.
  if (await readWatchlist(db, client.id)) return { summary: 'The existing watchlist was kept', writes: [stage('watching', 0)] }
  if (gaps.length) return { summary: `Brand setup is missing ${gaps.join(', ')}`, writes: [q("UPDATE research_discovery SET stage='needs_profile',due=?,gaps=? WHERE brand_id=?", now + DAY, JSON.stringify(gaps), client.id)], issues: [{ key: `setup:${client.id}:profile`, title: `${client.name}: brand setup is incomplete`, detail: `Missing: ${gaps.join(', ')}.`, route: 'automation', owner: await ownerOf(q, client.id) }] }
  let reply
  try { reply = await sourceFor(profile.country, env).searchPages({ country: profile.country, terms: profile.products.slice(0, 3), locations: profile.locations }) }
  catch (error) { if (!(error instanceof Blocked)) throw error; return { state: 'blocked', summary: error.message, writes: [stage('blocked', now + 7 * DAY)], issues: [blockedIssue(profile, error.message)] } }
  const { ads } = cleanAds(reply.ads, { country: profile.country, today: pktDate(now), exclude: [...profile.ownPageIds, ...profile.excludedPageIds] }), pages = rankPages(ads, profile)
  if (!pages.length) return { summary: 'No competitor had two relevant ads', writes: [stage('no_match', now + 7 * DAY)] }
  const config = { country: profile.country, targets: pages.map(({ name, pageId }) => ({ name, pageId })) }
  return { summary: `${plural(pages.length, 'competitor Page')} verified`, watches: [`setup:${client.id}:profile`, `research-blocked:${profile.country}`], events: [{ name: 'research.watchlist_ready', subject: client.id, key: '1' }], writes: [
    q("INSERT INTO research_targets(brand_id,enabled,version,config_json,actor,updated_at) VALUES(?,1,1,?,'automation',?) ON CONFLICT(brand_id) DO NOTHING", client.id, JSON.stringify(config), new Date(now).toISOString()),
    q("UPDATE research_discovery SET stage='watching',due=0,attempts=attempts+1,checked=?,evidence=? WHERE brand_id=?", pktDate(now), JSON.stringify(pages), client.id),
  ] }
}
const scanResult = (client, scan, profile, now) => ({ summary: { 'no-watchlist': 'No watchlist yet', paused: 'Tracking is paused', 'already-checked': 'Already checked today' }[scan.state] || `${client.name}: ${scan.state}${scan.ads === undefined ? '' : `, ${plural(scan.ads, 'ad')}`}`, writes: scan.writes, state: scan.state === 'blocked' ? 'blocked' : undefined, issues: scan.state === 'blocked' ? [blockedIssue(profile, scan.note)] : [], watches: ['checked', 'partial'].includes(scan.state) ? [`research-blocked:${profile.country}`] : [], events: ['checked', 'partial'].includes(scan.state) ? [{ name: 'research.scan_saved', subject: client.id, key: pktDate(now) }] : [] })
async function firstScan(ctx) {
  const client = await brandOf(ctx)
  if (await ctx.q('SELECT 1 FROM research_scans WHERE brand_id=?', client.id).first()) return { summary: 'This brand already has a scan' }
  return scanResult(client, await scanBrand(ctx.db, ctx.env, client, ctx.now), await brandProfile(ctx.db, client), ctx.now)
}
async function weeklyScan(ctx) {
  const { q, db, env, now, settings } = ctx, today = pktDate(now)
  const last = new Map((await q('SELECT t.brand_id,MAX(s.checked) AS at FROM research_targets t LEFT JOIN research_scans s ON s.brand_id=t.brand_id WHERE t.enabled=1 GROUP BY t.brand_id').all()).results.map((row) => [row.brand_id, row.at || '']))
  // Fair turn-taking: the brand that has waited longest goes first, one per 10-minute slot (18 slots each Monday).
  const next = (await activeBrands(db)).filter((brand) => last.has(brand.id) && last.get(brand.id) !== today && effective(settings, 'weekly-scan', brand.id).on).sort((a, b) => last.get(a.id).localeCompare(last.get(b.id)) || a.id.localeCompare(b.id))[0]
  if (!next) return { summary: 'Every watchlist is checked for today' }
  return scanResult(next, await scanBrand(db, env, next, now), await brandProfile(db, next), now)
}
async function rankResearch(ctx) {
  const { q, db, env, now } = ctx, client = await brandOf(ctx), profile = await brandProfile(db, client), view = await researchView(db, client.id, now)
  const card = (ad) => ({ id: ad.libraryId, text: ad.hook || 'No text', meta: `${ad.name} · running ${plural(ad.age, 'day')} when last seen · seen active ${ad.sightings.join(', ')}`, href: ad.url, angle: angleFor(ad, profile) })
  const summary = view.top.length ? `${plural(view.top.length, 'current ad')} ranked and ${plural(view.repeats.length, 'repeat')} confirmed.` : 'No competitor ad could be confirmed as active.'
  return { summary, writes: view.repeats.map((ad) => q('INSERT INTO research_shortlist(brand_id,library_id,first_qualified,last_qualified) VALUES(?,?,?,?) ON CONFLICT(brand_id,library_id) DO UPDATE SET last_qualified=MAX(last_qualified,excluded.last_qualified)', client.id, ad.libraryId, ad.lastActive, ad.lastActive)),
    outputs: [{ key: `research:${client.id}:${view.latest?.checked || pktDate(now)}`, title: `${client.name}: competitor ads`, body: { summary, wording: 'rules', sample: Boolean(env.AUTOMATION_REHEARSAL), lists: [{ title: 'Longest-running active ads', rows: view.top.map(card) }, { title: 'Repeats (two sightings, six or more days apart)', rows: view.repeats.map(card) }, { title: 'Spend published by Meta', rows: view.spend.map((ad) => ({ text: ad.name, meta: `${ad.spend.currency} ${ad.spend.low.toLocaleString('en')}${ad.spend.high === null ? '+' : `–${ad.spend.high.toLocaleString('en')}`} on ${ad.spend.date}`, href: ad.spend.source })) }].filter((list) => list.rows.length), missing: [view.spend.length ? '' : 'Spend not disclosed', view.latest?.coverage === 'partial' ? `Partial scan. ${view.latest.note}` : ''].filter(Boolean), notice: 'A long-running ad is only a sign worth testing. It does not prove sales or profit.', evidence: [{ label: 'Last check', at: view.latest?.checked || '' }] } }] }
}
async function researchRecap({ q, db, now }) {
  const today = pktDate(now), brands = await activeBrands(db), rows = []
  for (const brand of brands) {
    const watch = await readWatchlist(db, brand.id), scan = await q('SELECT * FROM research_scans WHERE brand_id=? ORDER BY checked DESC LIMIT 1', brand.id).first(), stage = (await q('SELECT stage FROM research_discovery WHERE brand_id=?', brand.id).first())?.stage
    // An unreachable Page is never reported as "no ads".
    const status = watch && !watch.enabled ? 'Paused' : !watch ? { needs_profile: 'Brand setup missing', no_match: 'No match found', blocked: 'Blocked', queued: 'Waiting for its first search' }[stage] || 'Not enrolled yet' : !scan ? 'Waiting for its first scan' : scan.checked !== today ? `Missed today, last checked ${scan.checked}` : { checked: 'Checked', partial: 'Partly checked', blocked: 'Blocked, earlier evidence kept' }[scan.coverage]
    rows.push({ id: brand.id, text: brand.name, meta: status })
  }
  const good = rows.filter((row) => ['Checked', 'Partly checked'].includes(row.meta)).length, summary = `${good} of ${plural(rows.length, 'brand')} checked today.`
  return { summary, outputs: [{ key: `research-recap:${today}`, title: `Research recap for ${today}`, body: { summary, wording: 'rules', lists: [{ title: 'Every active brand', rows }], evidence: [{ label: 'Scan history', at: today }] } }] }
}

// ---------- Phase 3 ----------
const SLOT_TYPES = { posts: { label: 'Post', role: 'content_manager', formats: ['Image', 'Carousel', 'Text'], format: 'Image' }, reels: { label: 'Reel', role: 'video_editor', formats: ['Reel', 'Video'], format: 'Reel' }, stories: { label: 'Story', role: 'content_manager', formats: ['Story'], format: 'Story' }, creatives: { label: 'Ad creative', role: 'designer', formats: [] } }
export const slotId = (brand, month, type, n) => `slot:${brand}:${month}:${type}:${n}`
/** Which contracted pieces have no task or post yet. Existing work always counts first. */
export function missingSlots(items, existing, brand, month) {
  const out = [], held = []
  for (const item of items) {
    const type = SLOT_TYPES[item.type]
    if (!type) { if (item.type === 'custom') held.push(`${item.label}: ${item.qty}`); continue }
    const prefix = `slot:${brand}:${month}:${item.type}:`
    const taken = new Set(existing.filter((row) => (row.data.slot || row.id).startsWith(prefix)).map((row) => Number((row.data.slot || row.id).slice(prefix.length))))
    const unlinked = existing.filter((row) => !row.data.slot && !row.id.startsWith('slot:') && (item.type === 'creatives' ? row.kind === 'creative' && String(row.data.date || row.data.month || '').startsWith(month) : row.kind === 'post' && type.formats.includes(row.data.format) && String(row.data.publishDate || '').startsWith(month))).length
    const free = Array.from({ length: Number(item.qty) }, (_, index) => index + 1).filter((n) => !taken.has(n)).slice(unlinked)
    for (const n of free) out.push({ id: slotId(brand, month, item.type, n), type: item.type, n, of: Number(item.qty), name: `${type.label} ${n} of ${item.qty}`, role: type.role })
  }
  return { slots: out, held }
}
async function monthlyPlan(ctx) {
  const { q, job, now } = ctx, client = await brandOf(ctx), month = /^\d{4}-\d{2}$/.test(job.ref) ? job.ref : pktDate(now).slice(0, 7), items = client.data.package?.items || []
  if (!items.length) throw new Blocked('No monthly package is set for this client.', { key: `setup:${client.id}:package`, title: `${client.name}: monthly package missing`, route: 'client' })
  const existing = (await q("SELECT * FROM records WHERE client=? AND kind IN ('task','post','creative')", client.id).all()).results.map(rowOut), { slots, held } = missingSlots(items, existing, client.id, month)
  if (!slots.length) return { summary: held.length ? 'Every fixed slot is planned. Custom items need a person.' : 'Every deliverable is already planned', issues: held.length ? [{ key: `plan-held:${client.id}`, title: `${client.name}: custom deliverables need planning`, detail: held.join(', '), route: 'operations' }] : [], watches: [`plan-held:${client.id}`] }
  // Spread the work evenly over what is left of the month, finishing two days before it ends.
  const today = pktDate(now), first = today > `${month}-01` ? today : `${month}-01`, last = `${month}-${String(Math.max(Number(first.slice(8)), daysInMonth(month) - 2)).padStart(2, '0')}`, span = Math.max(0, Math.round((Date.parse(last) - Date.parse(first)) / DAY))
  const planned = slots.map((slot, index) => ({ ...slot, due: plusDays(first, slots.length > 1 ? Math.round(span * index / (slots.length - 1)) : span) })), counts = Object.entries(Object.groupBy(planned, (slot) => slot.type)).map(([type, group]) => plural(group.length, SLOT_TYPES[type].label.toLowerCase()))
  const summary = `${plural(planned.length, 'missing task')} for ${monthName(month)}: ${counts.join(', ')}.`
  return { summary, issues: held.length ? [{ key: `plan-held:${client.id}`, title: `${client.name}: custom deliverables need planning`, detail: held.join(', '), route: 'operations' }] : [], watches: [`plan-held:${client.id}`, `setup:${client.id}:package`], outputs: [{ key: `plan:${client.id}:${month}`, title: `${client.name}: plan for ${monthName(month)}`, review: true, reopen: true, body: { summary, wording: 'rules', lists: [{ title: 'Tasks to create', rows: planned.map((slot) => ({ id: slot.id, text: slot.name, due: slot.due })) }], missing: held.map((item) => `Needs a person: ${item}`), evidence: [{ label: 'Package and existing work', at: today }], apply: { kind: 'tasks', month, items: planned } } }] }
}
const REQUEST_ROLES = { 'New creative': ['designer', 3], 'Ad change or pause': ['marketer', 1], 'Budget change': ['account_manager', 1], 'Question or report': ['account_manager', 2], 'Website or other': ['team', 3] }
const workingDays = (date, days) => { let out = date; while (days > 0) { out = plusDays(out, 1); if (!['sat', 'sun'].includes(weekdayOf(out))) days-- } return out }
async function intake(ctx) {
  const { q, job, now } = ctx, client = await brandOf(ctx), [kind, id, itemId] = job.ref.split(':'), today = pktDate(now), people = await names(q)
  let title, notes = '', type = '', due = '', person = '', files = 0, apply
  if (kind === 'task') {
    const task = rowOut(await q("SELECT * FROM records WHERE id=? AND kind='task' AND client=?", id, client.id).first())
    if (!task || task.assignee || task.data.status === 'Complete') return { summary: 'The request is already handled' }
    title = task.name; notes = String(task.data.notes || ''); type = task.data.requestType || ''; due = dueOf(task); files = (task.data.attachments || []).length; apply = { kind: 'assign', task: id }
  } else {
    const meeting = await q('SELECT * FROM meetings WHERE id=? AND client_id=?', id, client.id).first(), item = parse(meeting?.action_items, []).find((entry) => entry.id === itemId)
    if (!item || item.taskId) return { summary: 'The meeting action is already a task' }
    title = item.title; due = item.dueDate || ''; person = item.assignee || ''; notes = `From the meeting “${meeting.title}”`; apply = { kind: 'meetingTask', meeting: id, item: itemId }
  }
  const [role, days] = REQUEST_ROLES[type] || ['account_manager', 3], proposed = due && due >= today ? due : workingDays(today, days)
  // Only people who are assigned to this client, and whose access lasts until the work is due.
  if (person && !await q("SELECT 1 FROM members m WHERE m.email=? AND m.active=1 AND (m.role IN ('owner','admin') OR EXISTS(SELECT 1 FROM client_team_assignments a WHERE a.client_id=? AND a.member_email=m.email))", person, client.id).first()) person = ''
  if (!person) person = await assigneeFor(q, client.id, role, new Map())
  const until = person ? Number((await q('SELECT access_until FROM members WHERE email=?', person).first())?.access_until || 0) : 0
  if (until && pktDate(until) < proposed) person = ''
  const missing = [!due && 'The client gave no due date', kind === 'task' && notes.trim().length < 20 && 'The request has very little detail', type === 'New creative' && !files && 'No reference file is attached', !person && 'No assigned person is available for this role'].filter(Boolean), escalate = type === 'Budget change' || /\b(package|extra posts?|more (?:posts|reels|videos)|upgrade|increase)\b/i.test(`${title} ${notes}`)
  const summary = `Suggested: ${person ? people.get(person) : 'choose a person'}, due ${proposed}.`
  return { summary: 'One suggestion prepared', outputs: [{ key: `intake:${kind}:${id}${itemId ? `:${itemId}` : ''}`, title: `${client.name}: ${title}`, review: true, reopen: true, body: { summary, wording: 'rules', facts: [fact('person', 'Suggested person', person ? people.get(person) : 'Not found'), fact('due', 'Suggested due date', proposed), ...(type ? [fact('type', 'Request type', type)] : [])], missing, notice: escalate ? 'This may change the package or budget. Agree it with the client before approving.' : '', evidence: [{ label: kind === 'task' ? 'Client request' : 'Meeting action', at: today }], apply: { ...apply, person, due: proposed } } }] }
}
const offerState = (profile, date) => !profile.offer ? 'missing' : profile.offerExpiry && profile.offerExpiry < date ? 'expired' : 'ok'
async function creativeTests(ctx) {
  const { q, db, now } = ctx, client = await brandOf(ctx), profile = await brandProfile(db, client), today = pktDate(now), owner = await ownerOf(q, client.id), state = offerState(profile, today), offerIssue = { key: `setup:${client.id}:offer`, title: `${client.name}: approved offer ${state === 'expired' ? 'has expired' : 'is missing'}`, detail: 'Add the current offer in Brand setup. Briefs wait until then.', route: 'automation', owner }
  if (state !== 'ok') throw new Blocked(`The approved offer ${state === 'expired' ? 'has expired' : 'is missing'}.`, offerIssue)
  const view = await researchView(db, client.id, now), ad = view.top[0], audience = profile.audience || 'the current audience', cta = profile.cta || 'Send a WhatsApp message', product = profile.products[0] || 'the main product', metric = profile.qualifiedLabel ? `Cost per ${profile.qualifiedLabel}` : 'Cost per qualified lead'
  const hooks = [['A', 'Question opening', `Ask the one question ${audience} should answer before choosing ${product}.`, 'A person speaks to camera on site; the question is on screen in the first two seconds.'], ['B', 'Proof opening', `Open on a real, finished ${product} job, then explain the one step that matters most.`, 'Real footage of the finished work first, then a close-up of the step.']]
  const summary = 'Two briefs that change only the opening. Audience, offer and call to action stay the same.'
  return { summary, watches: [`setup:${client.id}:offer`], outputs: [{ key: `tests:${client.id}:${today}`, title: `${client.name}: hook test for the week of ${today}`, review: true, body: { summary, wording: 'rules', briefs: hooks.map(([id, name, hook, visual]) => ({ id, variable: name, hook, visual, audience, offer: profile.offer, cta, metric })), lists: [{ title: 'Hold or stop', rows: [{ text: 'Do not edit either ad for the first 3 days.' }, { text: 'Stop an ad early only if its cost passes three times the target.' }, { text: 'Revisit after 7 full days, or once each version has 10 qualified leads.' }] }], evidence: [ad ? { label: `Competitor ad running since ${ad.start}`, at: ad.lastActive, href: ad.url } : { label: 'Hypothesis: no competitor evidence yet', at: today }], missing: ad ? [] : ['These ideas are hypotheses, not findings'] } }] }
}
/** Flags anything a person must check. It never decides that a claim is true. */
export function reviewCopy(record, profile, today) {
  const copy = `${record.name}\n${record.data.caption || record.data.notes || ''}`, approved = [profile.offer, ...(Array.isArray(profile.claims) ? profile.claims : [])].filter(Boolean).join('\n').toLowerCase(), flags = [], state = offerState(profile, record.data.publishDate || today)
  const unapproved = (list) => [...new Set(list.map((item) => item.trim()))].filter((item) => !approved.includes(item.toLowerCase()))
  if (record.kind === 'post' && !String(record.data.caption || '').trim()) flags.push('The caption is empty.')
  const numbers = unapproved(copy.match(/(?:PKR|Rs\.?|₨|USD|\$)\s?[\d,.]+(?:\s?(?:k|lakh|lac|crore|million))?|\b\d+(?:\.\d+)?\s?%/gi) || []), promises = unapproved(copy.match(/\b(guaranteed?|warranty|lifetime|free|best|cheapest|no\.?\s?1|number one|100%|approved by|certified|risk[- ]free|results in \d+ days)\b/gi) || [])
  if (numbers.length) flags.push(`Prices or percentages without approval: ${numbers.join(', ')}.`)
  if (promises.length) flags.push(`Claims without approval: ${promises.join(', ')}.`)
  if (state === 'expired' && profile.offer && copy.toLowerCase().includes(profile.offer.toLowerCase().slice(0, 24))) flags.push(`The offer ends on ${profile.offerExpiry}, before this is published.`)
  const contacts = copy.match(/(?:\+92|0)3\d{2}[\s-]?\d{7}|https?:\/\/\S+/g) || [], line = String(profile.contactLine || '').replace(/\D/g, '')
  if (contacts.some((item) => item.startsWith('http') ? !String(profile.website || '').includes(item.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]) : !line || !line.endsWith(item.replace(/\D/g, '').slice(-10)))) flags.push('A phone number or link is not the approved contact.')
  if ((record.data.attachments || record.data.media || []).length && record.data.rightsConfirmed !== true) flags.push('Confirm the rights for the photos, video and music.')
  return flags
}
async function reviewLoop(ctx) {
  const { q, db, job, now } = ctx, client = await brandOf(ctx), record = rowOut(await q("SELECT * FROM records WHERE id=? AND client=? AND kind IN ('creative','asset','post')", job.ref, client.id).first())
  if (!record || !['In review', 'Waiting for approval'].includes(record.data.status)) return { summary: 'The item is no longer waiting for review' }
  const flags = reviewCopy(record, await brandProfile(db, client), pktDate(now)), version = contentFingerprint(record), summary = flags.length ? `${plural(flags.length, 'point')} to check before approval.` : 'No problems found in the copy. Check the visuals yourself.'
  return { summary, outputs: [{ key: `review:${record.id}`, title: `${client.name}: ${record.name}`, review: true, reopen: true, body: { summary, wording: 'rules', facts: [fact('kind', 'Type', record.kind === 'post' ? `${record.data.platform || ''} ${record.data.format || 'post'}`.trim() : 'Creative'), ...(record.data.publishDate ? [fact('date', 'Planned date', record.data.publishDate)] : [])], lists: flags.length ? [{ title: 'Check these', rows: flags.map((text) => ({ text })) }] : [], excerpt: String(record.data.caption || '').slice(0, 600), notice: 'Approving here records an internal check only. Sharing and publishing stay separate.', evidence: [{ label: 'This exact version', at: pktDate(now) }], source: { record: record.id, version }, apply: { kind: 'check' } } }] }
}
async function contentCalendar(ctx) {
  const { q, db, now } = ctx, client = await brandOf(ctx), profile = await brandProfile(db, client), today = pktDate(now), end = plusDays(today, 7), rows = (await q("SELECT * FROM records WHERE client=? AND kind IN ('task','post')", client.id).all()).results.map(rowOut), used = new Set(rows.filter((row) => row.kind === 'post').map((row) => row.data.slot).filter(Boolean))
  const open = rows.filter((row) => row.kind === 'task' && /^slot:/.test(row.id) && !/:creatives:\d+$/.test(row.id) && row.data.status !== 'Complete' && !used.has(row.id) && dueOf(row) >= today && dueOf(row) < end).sort((a, b) => dueOf(a).localeCompare(dueOf(b)))
  if (!open.length) return { summary: 'No open content slots in the next seven days' }
  const approved = parse((await q("SELECT body FROM automation_outputs WHERE workflow='creative-tests' AND scope=? AND status='approved' ORDER BY decided_at DESC LIMIT 1", client.id).first())?.body, null), ideas = ['Answer one common buyer question', 'Show a real job from start to finish', 'Explain one feature in plain words', 'Introduce a team member and what they check', 'Show what to prepare before you order'], product = profile.products[0] || client.name
  const items = open.map((task, index) => { const type = task.id.split(':').at(-2), date = dueOf(task), brief = approved?.briefs?.[index % 2], offer = offerState(profile, date) === 'ok' ? profile.offer : ''
    return { slot: task.id, date, format: SLOT_TYPES[type].format, name: `${brief ? brief.variable : ideas[index % ideas.length]}: ${product}`.slice(0, 160), caption: [brief ? brief.hook : `${ideas[index % ideas.length]} about ${product}.`, offer, profile.cta || 'Send us a message to ask.'].filter(Boolean).join('\n\n'), visual: brief?.visual || 'Use approved brand photos or real footage.', language: profile.language || 'English and Urdu', script: type === 'reels' ? ['0–3 s: say the opening line on screen.', '3–20 s: show the real job or product.', '20–30 s: one clear call to action.'].join('\n') : '' } })
  const missing = [offerState(profile, today) !== 'ok' && 'No current approved offer, so drafts contain no offer', !approved && 'No approved creative brief yet, so general ideas were used'].filter(Boolean), summary = `${plural(items.length, 'draft')} for ${today} to ${plusDays(end, -1)}.`
  return { summary, outputs: [{ key: `calendar:${client.id}:${today}`, title: `${client.name}: content for the week of ${today}`, review: true, body: { summary, wording: 'rules', posts: items, missing, notice: 'Approving adds these to the Content Calendar as drafts. Nothing goes to the client or gets published.', evidence: [{ label: 'Open deliverable slots', at: today }], apply: { kind: 'posts', items } } }] }
}
async function weeklyReport(ctx) {
  const { q, db, env, now, deps } = ctx, client = await brandOf(ctx), today = pktDate(now), until = plusDays(today, -1), since = plusDays(today, -7), before = { since: plusDays(today, -14), until: plusDays(today, -8) }
  const [cur, prev, pkg, tasks] = await Promise.all([leadStats(db, client.id, leadRange({ preset: 'custom', since, until }, now), now), leadStats(db, client.id, leadRange({ preset: 'custom', ...before }, now), now), deliverablesFor(q, client, until.slice(0, 7), now), q("SELECT * FROM records WHERE client=? AND kind='task' AND COALESCE(json_extract(data,'$.visibility'),'')<>'internal'", client.id).all()])
  const account = deps.normalizeAccountId?.(client.data.metaAdAccountId); let spend = null
  if (account && deps.metaConfigured?.(env)) { try { const report = await deps.adsReport(env, account, { level: 'campaign', since, until }); spend = { total: Number(report.totals?.spend || 0), currency: report.account?.currency || 'PKR' } } catch { spend = null } }
  const rows = tasks.results.map(rowOut), done = rows.filter((row) => row.data.status === 'Complete' && row.data.completedOn >= since && row.data.completedOn <= until), late = rows.filter((row) => row.data.status !== 'Complete' && dueOf(row) && dueOf(row) < today), t = cur.totals, p = prev.totals
  const facts = [fact('period', 'Complete days', `${since} to ${until}`), fact('leads', 'Leads', t.total), fact('previous', 'Leads in the 7 days before', p.total), fact('qualified', 'Qualified leads', t.qualified), fact('spend', 'Ad spend', spend ? money(spend.total, spend.currency) : 'Unavailable'), fact('done', 'Tasks completed', done.length), ...(pkg ? [fact('delivered', 'Delivered this month', `${pkg.done} of ${pkg.total}`)] : [])]
  const fallback = `${client.name} received ${plural(t.total, 'lead')}, against ${p.total} the week before, and ${t.qualified} qualified. ${plural(done.length, 'task')} completed.`, key = `weekly:${client.id}:${today}`, text = await wording(ctx, key, 'Weekly client summary', facts, fallback)
  const wins = [t.total > p.total && `Leads rose from ${p.total} to ${t.total}.`, t.qualified > p.qualified && `Qualified leads rose from ${p.qualified} to ${t.qualified}.`, ...done.slice(0, 5).map((row) => `Completed: ${row.name}`)].filter(Boolean), gaps = [t.total < p.total && `Leads fell from ${p.total} to ${t.total}.`, t.waiting24h && `${plural(t.waiting24h, 'lead')} waited more than 24 hours for a first reply.`, ...late.slice(0, 5).map((row) => `Late: ${row.name}`)].filter(Boolean), actions = [late.length && `Finish ${plural(late.length, 'late task')}.`, t.waiting24h && 'Ask the client’s sales team to call new leads the same day.', pkg?.behind && 'Catch up on this month’s deliverables.', 'Review the next creative test.'].filter(Boolean)
  return { summary: fallback, outputs: [{ key, title: `${client.name}: week ending ${until}`, review: true, body: { ...text, facts, lists: [{ title: 'Wins', rows: wins.map((item) => ({ text: item })) }, { title: 'Gaps', rows: gaps.map((item) => ({ text: item })) }, { title: 'Next actions', rows: actions.map((item) => ({ text: item })) }].filter((list) => list.rows.length), missing: spend ? [] : ['Ad spend is unavailable for this week'], notice: 'Internal draft. Approving does not send it to the client.', evidence: [{ label: 'Lead totals', at: until }, ...(spend ? [{ label: 'Meta spend', at: until }] : [])] } }] }
}
async function monthlyReport(ctx) {
  const { q, db, now } = ctx, client = await brandOf(ctx), first = `${pktDate(now).slice(0, 7)}-01`, month = plusDays(first, -1).slice(0, 7), owner = await ownerOf(q, client.id)
  const report = rowOut(await q("SELECT * FROM records WHERE kind='report' AND client=? AND json_extract(data,'$.month')=? ORDER BY json_extract(data,'$.reportVersion') DESC LIMIT 1", client.id, month).first())
  if (!report) throw new Blocked(`The CRM has not prepared the ${monthName(month)} report draft yet.`, { key: `report-missing:${client.id}`, title: `${client.name}: monthly report draft missing`, route: 'monthly-reports', owner })
  const live = (await leadStats(db, client.id, leadRange({ preset: 'custom', since: `${month}-01`, until: plusDays(first, -1) }, now), now)).totals, saved = report.data.metrics || {}, compare = [['Leads', saved.leads?.total, live.total], ['Qualified leads', saved.leads?.qualified, live.qualified], ['Deals won', saved.leads?.won, live.won]].map(([label, draft, current]) => ({ label, draft: Number(draft || 0), current: Number(current || 0) })), wrong = compare.filter((row) => row.draft !== row.current)
  const key = `monthly:${client.id}:${month}`, tests = (await q("SELECT title FROM automation_outputs WHERE workflow='creative-tests' AND scope=? AND status='approved' ORDER BY decided_at DESC LIMIT 3", client.id).all()).results.map((row) => row.title), table = { columns: ['Total', 'In the draft', 'In the CRM now', 'Difference'], rows: compare.map((row) => [row.label, row.draft, row.current, row.current - row.draft]) }
  if (wrong.length) return { state: 'blocked', summary: `Held: ${wrong.map((row) => `${row.label.toLowerCase()} ${row.draft} in the draft, ${row.current} in the CRM`).join('; ')}`, issues: [{ key: `report-variance:${client.id}`, title: `${client.name}: monthly report totals do not match`, detail: wrong.map((row) => `${row.label}: draft ${row.draft}, CRM ${row.current}`).join(' · '), route: 'monthly-reports', owner, severity: 'high' }], outputs: [{ key, title: `${client.name}: ${monthName(month)} report on hold`, body: { summary: 'The draft’s totals no longer match the CRM. Refresh the report, then run this again.', wording: 'rules', table, evidence: [{ label: 'Saved report draft', at: month }], held: true } }] }
  const pkg = await deliverablesFor(q, client, month, now)
  return { summary: `${monthName(month)} report is ready to review`, watches: [`report-variance:${client.id}`, `report-missing:${client.id}`], outputs: [{ key, title: `${client.name}: ${monthName(month)} report`, review: true, reopen: true, body: { summary: String(report.data.sections?.summary || '').slice(0, 900) || 'The monthly draft is ready.', wording: 'rules', table, missing: [!saved.spend && 'Ad spend is not in this report', !pkg && 'No monthly package is set'].filter(Boolean), pdf: { report: report.id, month, deliverables: pkg ? pkg.items.map((item) => ({ label: item.label, done: item.done, qty: item.qty })) : [], tests }, notice: 'Send it to the client from Reports after you approve it here.', evidence: [{ label: 'Totals checked against the CRM', at: month }] } }] }
}

// ---------- Phase 4 ----------
const phoneKey = (value) => String(value || '').replace(/\D/g, '').slice(-10)
async function prospectReview({ q, now }) {
  const today = pktDate(now), leads = (await q("SELECT id,name,phone,email,city,campaign,form,source,stage,lead_at,duplicate_of FROM client_leads WHERE client=? AND stage IN ('new','contacted') AND lead_at>? ORDER BY lead_at DESC LIMIT 300", AGENCY_CLIENT_ID, now - 60 * DAY).all()).results
  const old = (await q("SELECT id,name,data FROM records WHERE kind='lead' AND json_extract(data,'$.status') IN ('New','Contacted')").all()).results.map((row) => ({ ...row, data: parse(row.data) })).map((row) => ({ id: row.id, name: row.name, phone: row.data.phone || '', email: row.data.email || '', city: '', campaign: '', form: row.data.source || '', duplicate_of: '' }))
  const blocked = new Set((await q('SELECT contact FROM automation_suppression').all()).results.map((row) => row.contact)), optOut = new Set((await q('SELECT lead_id FROM client_lead_optouts WHERE client=?', AGENCY_CLIENT_ID).all()).results.map((row) => row.lead_id)), clients = new Set((await q("SELECT data FROM records WHERE kind='client' AND id<>?", AGENCY_CLIENT_ID).all()).results.map((row) => parse(row.data)).flatMap((data) => [phoneKey(data.phone), String(data.email || '').toLowerCase()]).filter(Boolean))
  const seen = new Set(), rows = []; let skipped = 0
  for (const lead of [...leads, ...old]) {
    const contacts = [phoneKey(lead.phone), String(lead.email || '').toLowerCase()].filter(Boolean)
    if (lead.duplicate_of || optOut.has(lead.id) || !contacts.length || contacts.some((item) => seen.has(item) || blocked.has(item) || clients.has(item))) { skipped++; continue }
    contacts.forEach((item) => seen.add(item))
    const reason = lead.campaign ? `They replied to “${lead.campaign}”.` : lead.form ? `They came from ${lead.form}.` : 'They are in the Growiz pipeline.'
    rows.push({ id: lead.id, text: lead.name || 'Unnamed prospect', meta: [lead.city, reason].filter(Boolean).join(' · '), draft: `Assalam o alaikum ${String(lead.name || '').split(' ')[0]}, this is Growiz Media. Thank you for your enquiry. We can review your current ads and lead follow-up on a short call and show you what we would test first. Would tomorrow suit you?` })
  }
  if (!rows.length) return { summary: `No new prospects to review, ${skipped} excluded` }
  return { summary: `${plural(rows.length, 'prospect')} to review, ${skipped} excluded`, outputs: [{ key: 'prospects', title: `Prospects to review on ${today}`, review: true, reopen: true, body: { summary: `${plural(rows.length, 'prospect')} with a draft invitation. ${skipped} duplicates, opted-out or existing contacts were left out.`, wording: 'rules', lists: [{ title: 'Draft invitations', rows: rows.slice(0, 40) }], notice: 'Nothing is sent. Copy a message and send it yourself after checking it.', evidence: [{ label: 'Growiz pipeline only', at: today }] } }] }
}
const CLIENT_QUESTIONS = [['role', /dealer|installer|buyer|type of (?:buyer|business)|are you/i, 'Are you buying for your own use, or as a dealer or installer?'], ['city', /city|location|area|where/i, 'Which city or area are you in?'], ['product', /product|size|kw|kilowatt|unit|model|service|interested in|requirement/i, 'Which product or size do you need?'], ['when', /when|timeline|start|visit|viewing|appointment/i, 'When would you like to go ahead or visit?']]
/** Chooses the next question from what is still unknown. The lead's own words are never copied into the queue. */
export function nextQuestion(lead, profile = {}) {
  const answers = parse(lead.answers, []), known = (pattern) => answers.some((item) => pattern.test(String(item?.q || '')) && String(item?.a || '').trim())
  const wanted = CLIENT_QUESTIONS.filter(([key]) => key !== 'role' || /dealer|installer/i.test(profile.qualifiedLabel || ''))
  return wanted.find(([key, pattern]) => !(key === 'city' && lead.city) && !known(pattern))?.[2] || 'Their details look complete. Offer a call or a visit.'
}
async function sellerFor(q, client, lead) {
  if (lead.assignee) return lead.assignee
  return (await q("SELECT s.email FROM client_staff s JOIN members m ON m.email=s.email AND m.active=1 WHERE s.client=? AND s.role='sales' ORDER BY (SELECT COUNT(*) FROM client_leads l WHERE l.client=s.client AND l.assignee=s.email AND l.stage NOT IN ('won','lost','junk')),s.email LIMIT 1", client).first())?.email || ''
}
const queueWrite = (q, item, now) => q("INSERT INTO client_sales_queue(id,client,lead_id,kind,due,prompt,suggested,lead_stage,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING", item.id, item.client, item.lead, item.kind, item.due, item.prompt, item.suggested, item.stage, now, now)
async function inbound({ q, db, job, now }) {
  const lead = await q('SELECT id,city,answers,stage,assignee,duplicate_of,phone FROM client_leads WHERE id=? AND client=?', job.ref, job.scope).first()
  if (!lead || lead.duplicate_of || CLOSED.includes(lead.stage) || await q('SELECT 1 FROM client_lead_optouts WHERE client=? AND lead_id=?', job.scope, job.ref).first()) return { summary: 'No reminder needed' }
  const client = rowOut(await q('SELECT * FROM records WHERE id=?', job.scope).first()), profile = await brandProfile(db, client)
  return { summary: 'One item added to the client’s own queue', writes: [queueWrite(q, { id: `new:${lead.id}`, client: job.scope, lead: lead.id, kind: 'new', due: pktDate(now), prompt: lead.phone ? nextQuestion(lead, profile) : 'There is no phone number. Reply by email or check the form.', suggested: await sellerFor(q, job.scope, lead), stage: lead.stage }, now)] }
}
async function followUps({ q, job, now }) {
  const client = job.scope, today = pktDate(now)
  const due = (await q("SELECT l.id,l.stage,l.assignee,l.follow_up,l.phone FROM client_leads l WHERE l.client=? AND l.follow_up<>'' AND l.follow_up<=? AND l.duplicate_of='' AND l.stage NOT IN ('won','lost','junk') AND NOT EXISTS(SELECT 1 FROM client_lead_optouts o WHERE o.client=l.client AND o.lead_id=l.id) LIMIT 300", client, today).all()).results
  const writes = [closeStaleQueue(q, client, now)]
  for (const lead of due) writes.push(queueWrite(q, { id: `follow:${lead.id}:${lead.follow_up}`, client, lead: lead.id, kind: 'follow-up', due: lead.follow_up, prompt: lead.phone ? 'Follow-up is due. Ask if they have any questions and agree the next step.' : 'Follow-up is due, but there is no phone number. Decide how to contact them.', suggested: await sellerFor(q, client, lead), stage: lead.stage }, now))
  return { summary: `${plural(due.length, 'reminder')} ready in the client’s portal` , writes }
}
/** A reply, a stage change, an opt-out, a new follow-up date or a closed lead ends the reminder. */
export const closeStaleQueue = (q, client, now) => q(`UPDATE client_sales_queue SET status='cancelled',updated_at=? WHERE client=? AND status='open' AND (
  NOT EXISTS(SELECT 1 FROM client_leads l WHERE l.id=client_sales_queue.lead_id AND l.client=client_sales_queue.client AND l.stage NOT IN ('won','lost','junk') AND l.stage=client_sales_queue.lead_stage AND (client_sales_queue.kind<>'follow-up' OR l.follow_up=client_sales_queue.due))
  OR EXISTS(SELECT 1 FROM client_lead_optouts o WHERE o.client=client_sales_queue.client AND o.lead_id=client_sales_queue.lead_id))`, now, client)
async function pipeline({ q, now }) {
  const today = pktDate(now), rows = (await q("SELECT l.id,l.name,l.stage,l.follow_up,l.lead_at,d.trial_start,d.trial_end,d.proposal_id,d.contract_id,d.converted_at,p.data AS proposal,c.data AS contract FROM client_leads l LEFT JOIN agency_deals d ON d.lead_id=l.id LEFT JOIN records p ON p.id=d.proposal_id LEFT JOIN records c ON c.id=d.contract_id WHERE l.client=? AND l.stage NOT IN ('won','lost','junk') AND l.duplicate_of='' ORDER BY l.lead_at DESC LIMIT 300", AGENCY_CLIENT_ID).all()).results
  const action = (row) => {
    const contract = parse(row.contract, null)?.status, proposal = parse(row.proposal, null)?.status
    if (contract && !['Signed', 'Void'].includes(contract)) return [0, 'Follow up on the unsigned agreement', contract]
    if (row.trial_end && row.trial_end < today && !row.proposal_id) return [1, 'The 7-day trial has ended. Review results and prepare a proposal', `Ended ${row.trial_end}`]
    if (row.trial_end && row.trial_end <= plusDays(today, 1)) return [2, 'The trial ends soon. Prepare the results review', `Ends ${row.trial_end}`]
    if (proposal && !['Accepted', 'Void'].includes(proposal)) return [3, 'Follow up on the proposal', proposal]
    if (row.follow_up && row.follow_up <= today) return [4, 'Follow-up is due', row.follow_up]
    if (row.trial_start && row.trial_end >= today) return [6, 'Trial is running. Send the mid-trial update', `Ends ${row.trial_end}`]
    if (row.stage === 'new') return [5, 'Make first contact', `Received ${pktDate(Number(row.lead_at))}`]
    if (row.stage === 'meeting') return [7, 'Hold the discovery call, then agree the next step', 'Meeting stage']
    return [8, 'Set a follow-up date', 'No date set']
  }
  const list = rows.map((row) => ({ row, next: action(row) })).sort((a, b) => a.next[0] - b.next[0]).slice(0, 40).map(({ row, next }) => ({ id: row.id, text: row.name || 'Unnamed prospect', meta: `${next[1]} · ${next[2]}`, route: 'lead' }))
  const summary = list.length ? `${plural(list.length, 'open deal')} with a next action.` : 'No open deals.'
  return { summary, outputs: [{ key: `pipeline:${today}`, title: `Growiz pipeline on ${today}`, body: { summary, wording: 'rules', lists: list.length ? [{ title: 'Next actions', rows: list }] : [], notice: 'Trials, prices and agreements change only when you do it in the Sales pipeline.', evidence: [{ label: 'Growiz pipeline', at: today }] } }] }
}
export async function openInvoices(q, today, client = '') {
  const paid = new Map((await q("SELECT json_extract(data,'$.invoice') AS invoice,SUM(COALESCE(json_extract(data,'$.invoiceAmount'),json_extract(data,'$.amount'))) AS amount FROM records WHERE kind='payment' GROUP BY json_extract(data,'$.invoice')").all()).results.map((row) => [row.invoice, Number(row.amount || 0)]))
  return (await q(`SELECT i.*,c.name AS clientName FROM records i LEFT JOIN records c ON c.id=i.client WHERE i.kind='invoice'${client ? ' AND i.client=?' : ''}`, ...(client ? [client] : [])).all()).results.map(rowOut).filter((row) => !['Draft', 'Void', 'Paid'].includes(row.data.status)).map((row) => ({ id: row.id, name: row.name, client: row.client, clientName: row.clientName || 'Client', number: row.data.number || '', due: row.data.due || '', currency: String(row.data.currency || 'PKR').toUpperCase(), balance: Math.round((Number(row.data.amount || 0) - (paid.get(row.id) || 0)) * 100) / 100, reported: row.data.status === 'Payment reported', days: row.data.due ? Math.round((Date.parse(today) - Date.parse(row.data.due)) / DAY) : 0 })).filter((row) => row.balance > 0)
}
async function financeReview({ q, now }) {
  const today = pktDate(now), rows = (await openInvoices(q, today)).filter((row) => row.days > 0 || row.reported).sort((a, b) => b.days - a.days), totals = new Map()
  for (const row of rows) totals.set(row.currency, (totals.get(row.currency) || 0) + row.balance)
  // Currencies are listed separately and never added together.
  const sums = [...totals].map(([currency, amount]) => money(amount, currency)), late = rows.filter((row) => !row.reported), reported = rows.filter((row) => row.reported), summary = rows.length ? `${plural(late.length, 'overdue invoice')}: ${sums.join(' and ')}.` : 'No overdue invoices.'
  return { summary: `${plural(rows.length, 'invoice')} to review`, outputs: [{ key: 'finance', title: 'Overdue invoices', review: rows.length > 0, reopen: true, body: { summary, wording: 'rules', facts: [...totals].map(([currency, amount]) => fact(currency, `Outstanding in ${currency}`, money(amount, currency))), lists: [{ title: 'Overdue, with a draft reminder', rows: late.map((row) => ({ id: row.id, text: `${row.clientName} · ${row.number || row.name}`, meta: `${money(row.balance, row.currency)} · ${plural(row.days, 'day')} late`, draft: `Assalam o alaikum, a reminder that invoice ${row.number || row.name} for ${money(row.balance, row.currency)} was due on ${row.due}. Please share the expected payment date so your campaigns continue without a break. If you have already paid, please send the receipt.`, route: 'finance' })) }, { title: 'Client says it is paid: confirm first', rows: reported.map((row) => ({ id: row.id, text: `${row.clientName} · ${row.number || row.name}`, meta: money(row.balance, row.currency), route: 'finance' })) }].filter((list) => list.rows.length), notice: 'The CRM already emails clients 1, 3, 7, 14 and 30 days after the due date. These drafts are for a personal message and are not sent.', evidence: [{ label: 'Invoices and payments', at: today }] } }] }
}
async function handover(ctx) {
  const { q, job, now } = ctx, client = rowOut(await q("SELECT * FROM records WHERE id=? AND kind='client'", job.scope).first()), name = client?.name || 'Deleted client', today = pktDate(now)
  if (client && (client.data.status || 'Active') === 'Active') return { summary: 'The client is active again' }
  const rows = (await q("SELECT * FROM records WHERE client=? AND kind IN ('task','campaign','creative','asset','document')", job.scope).all()).results.map(rowOut), tasks = rows.filter((row) => row.kind === 'task' && row.data.status !== 'Complete'), running = rows.filter((row) => row.kind === 'campaign' && row.data.status === 'Active'), files = rows.filter((row) => ['creative', 'asset'].includes(row.kind)).length, access = Number((await q('SELECT COUNT(*) AS n FROM members WHERE client=? AND active=1', job.scope).first())?.n || 0), owed = client ? await openInvoices(q, today, client.id) : [], id = fingerprint(job.run_key)
  const outputs = [{ key: `handover:${job.scope}:${id}`, title: `${name}: handover checklist`, review: true, body: { summary: `${plural(tasks.length, 'open task')}, ${plural(running.length, 'active campaign')} and ${plural(files, 'file')} to hand over.`, wording: 'rules', lists: [{ title: 'Checklist', rows: [{ text: 'Agree the last working day with the client in writing.' }, { text: `Decide what happens to ${plural(running.length, 'active campaign')}.` }, { text: `Share the ${plural(files, 'creative and asset file')} the client owns.` }, { text: 'Remove Growiz from the client’s Page and ad account when they ask.' }, { text: `Decide when to switch off ${plural(access, 'portal login')}.` }] }, { title: 'Open tasks', rows: tasks.map((row) => ({ id: row.id, text: row.name, meta: dueOf(row) ? `Due ${dueOf(row)}` : '', route: 'task' })).slice(0, 40) }].filter((list) => list.rows.length), notice: 'Automated jobs for this client were stopped. No record, access or campaign was changed.', evidence: [{ label: 'CRM records', at: today }] } }]
  if (owed.length) outputs.push({ key: `handover-finance:${job.scope}:${id}`, area: 'finance', title: `${name}: outstanding balance`, review: true, body: { summary: `${plural(owed.length, 'unpaid invoice')} at handover.`, wording: 'rules', lists: [{ title: 'Unpaid', rows: owed.map((row) => ({ id: row.id, text: row.number || row.name, meta: money(row.balance, row.currency), route: 'finance' })) }], evidence: [{ label: 'Invoices and payments', at: today }] } })
  return { summary: 'Handover checklist prepared', outputs }
}

export const HANDLERS = { 'access-health': accessHealth, 'sync-health': syncHealth, performance, 'delivery-check': deliveryCheck, 'daily-brief': dailyBrief, 'close-day': closeDay, 'activate-brand': activateBrand, roster, discover, 'first-scan': firstScan, 'weekly-scan': weeklyScan, 'rank-research': rankResearch, 'research-recap': researchRecap, 'monthly-plan': monthlyPlan, intake, 'creative-tests': creativeTests, calendar: contentCalendar, 'review-loop': reviewLoop, 'weekly-report': weeklyReport, 'monthly-report': monthlyReport, 'prospect-review': prospectReview, inbound, 'follow-ups': followUps, pipeline, 'finance-review': financeReview, handover }
