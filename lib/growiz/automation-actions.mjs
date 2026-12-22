// API actions for the Automation area and for the client's own sales queue. Every action checks the live role,
// brand assignment and revision itself; nothing trusts a flag, a role or a price sent by the browser.
import { AGENTS, APPROVE_ROLES, AREA_ROLES, DAY, nextRun, pktDate, triggerLabel, WORKFLOWS, workflowById } from './automation-catalog.mjs'
import { activeBrands, Blocked, brandActive, contentFingerprint, effective, getState, loadSettings, parse, rowOut, runNow } from './automation-engine.mjs'
import { assigneeFor } from './agency.mjs'
import { costSummary } from './automation-budget.mjs'
import { connections, rehearsal } from './automation-connections.mjs'
import { brandProfile, profileGaps, researchView, angleFor } from './automation-research.mjs'
import { canRead, closeStaleQueue, HANDLERS } from './automation-workflows.mjs'

export class AutomationError extends Error { constructor(status, message) { super(message); this.status = status } }
const fail = (status, message) => { throw new AutomationError(status, message) }
const text = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max)
const list = (value, max = 20) => (Array.isArray(value) ? value : String(value || '').split(/[,\n]/)).map((item) => text(item, 120)).filter(Boolean).slice(0, max)

export const READ_ACTIONS = ['automationToday', 'automationAgents', 'automationReviews', 'automationActivity', 'automationCoverage', 'automationBrand', 'automationPreview', 'salesQueueList']
export const AUTOMATION_ACTIONS = new Set([...READ_ACTIONS, 'automationToggle', 'automationRun', 'automationDecide', 'automationEdit', 'automationBrandSave', 'automationWatchlist', 'automationSuppress', 'salesQueueDone'])

async function personOf(q, u) {
  const admin = ['owner', 'admin'].includes(u.role)
  const brands = admin ? [] : (await q('SELECT client_id FROM client_team_assignments WHERE member_email=?', u.email).all()).results.map((row) => row.client_id)
  return { email: u.email, name: u.display_name || u.email.split('@')[0], role: u.role, admin, brands: new Set(brands) }
}
/** What the browser gets: no emails and no internal instructions about what an approval will change. */
function outputOut(row, clientNames, people) {
  const { apply, factsKey, source, ...body } = parse(row.body)
  return { id: row.id, workflow: row.workflow, workflowTitle: workflowById.get(row.workflow)?.title || row.workflow, agent: AGENTS[workflowById.get(row.workflow)?.agent]?.name || '', area: row.area, brand: row.scope, brandName: clientNames.get(row.scope) || (row.scope ? 'Client' : 'Growiz Media'), day: row.day, title: row.title, revision: Number(row.revision), status: row.status, reason: row.reason, decidedBy: row.decided_by ? people.get(row.decided_by) || 'A team member' : '', decidedAt: Number(row.decided_at), updatedAt: Number(row.updated_at), creates: { tasks: 'Creates the tasks', posts: 'Adds the drafts to the Content Calendar', assign: 'Assigns the task', meetingTask: 'Creates the task' }[apply?.kind] || '', body }
}
async function lookups(q) {
  const [clients, members] = await Promise.all([q("SELECT id,name FROM records WHERE kind='client'").all(), q('SELECT email,display_name FROM members').all()])
  return [new Map(clients.results.map((row) => [row.id, row.name])), new Map(members.results.map((row) => [row.email, row.display_name || row.email.split('@')[0]]))]
}

export async function automationAction(b, input) {
  const { db, env = {}, u } = input, now = input.now || Date.now(), q = (sql, ...args) => db.prepare(sql).bind(...args)
  if (b.action.startsWith('salesQueue')) return salesQueue(b, { q, db, u, now })
  if (u.role === 'client' || !AREA_ROLES.brief.includes(u.role)) fail(403, 'Automation is for the agency team.')
  const person = await personOf(q, u), adminOnly = () => { if (!person.admin) fail(403, 'Owner or administrator access required.') }
  const engine = { db, env, now, handlers: HANDLERS, deps: { adsReport: input.adsReport, metaConfigured: input.metaConfigured, normalizeAccountId: input.normalizeAccountId } }
  const brandFor = async (id, { active = true } = {}) => {
    const row = rowOut(await q("SELECT * FROM records WHERE id=? AND kind='client'", String(id || '')).first())
    if (!row || (!person.admin && !person.brands.has(row.id)) || (active && !await brandActive(db, row.id))) fail(404, 'Brand unavailable.')
    return row
  }
  switch (b.action) {
    case 'automationToday': {
      const [clientNames, people] = await lookups(q), settings = await loadSettings(db), today = pktDate(now), brand = String(b.brand || '')
      if (brand) await brandFor(brand, { active: false })
      const rows = (await q("SELECT * FROM automation_outputs WHERE (day>=? OR status='pending') AND status<>'cancelled' ORDER BY updated_at DESC LIMIT 400", pktDate(now - 7 * DAY)).all()).results.filter((row) => canRead(person, row))
      const briefs = rows.filter((row) => row.workflow === 'daily-brief' && row.viewer === u.email)
      const issues = (await q("SELECT * FROM automation_issues WHERE status='open' ORDER BY CASE severity WHEN 'high' THEN 0 ELSE 1 END,first_seen").all()).results.filter((row) => canRead(person, row) && (!brand || row.scope === brand))
      const brands = (await activeBrands(db)).filter((row) => person.admin || person.brands.has(row.id)).map((row) => ({ id: row.id, name: row.name, paused: settings.get(`${row.id}|*`)?.enabled === false }))
      return { rehearsal: rehearsal(env), today, admin: person.admin, paused: settings.get('*|*')?.enabled === false, brands, brief: briefs[0] ? outputOut(briefs[0], clientNames, people) : null, briefIsToday: briefs[0]?.day === today, issues: issues.slice(0, 60).map((row) => ({ key: row.key, brand: row.scope, brandName: clientNames.get(row.scope) || 'Growiz Media', title: row.title, detail: row.detail, owner: row.owner, severity: row.severity, route: row.route, since: Number(row.first_seen), lastSeen: Number(row.last_seen) })), pending: rows.filter((row) => row.status === 'pending' && (APPROVE_ROLES[row.area] || []).includes(person.role)).length, results: rows.filter((row) => row.workflow !== 'daily-brief' && row.status === 'info' && (!brand || row.scope === brand)).filter((row, index, all) => all.findIndex((other) => other.workflow === row.workflow && other.scope === row.scope) === index).slice(0, 40).map((row) => outputOut(row, clientNames, people)) }
    }
    case 'automationAgents': {
      adminOnly()
      const settings = await loadSettings(db), lastTick = Number(await getState(db, 'last_tick') || 0)
      const latest = new Map((await q('SELECT workflow,state,summary,MAX(created_at) AS at FROM automation_jobs GROUP BY workflow').all()).results.map((row) => [row.workflow, row]))
      const brands = (await activeBrands(db)).map((row) => ({ id: row.id, name: row.name, paused: settings.get(`${row.id}|*`)?.enabled === false, off: WORKFLOWS.filter((item) => settings.get(`${row.id}|${item.id}`)?.enabled === false).map((item) => item.id) }))
      return { rehearsal: rehearsal(env), scheduler: env.AUTOMATION_SCHEDULER === 'on', lastTick, paused: settings.get('*|*')?.enabled === false, pauseReason: settings.get('*|*')?.reason || '', brands, agents: Object.entries(AGENTS).map(([id, agent]) => ({ id, ...agent, workflows: WORKFLOWS.filter((item) => item.agent === id).map((item) => { const last = latest.get(item.id), on = effective(settings, item.id).on || Boolean(settings.get(`*|${item.id}`)?.enabled); return { id: item.id, title: item.title, output: item.output, phase: item.phase, scope: item.scope, when: triggerLabel(item.trigger), enabled: on, next: on ? nextRun(item.trigger, now) : 0, last: last ? { state: last.state, summary: last.summary, at: Number(last.at) } : null } }) })) }
    }
    case 'automationToggle': {
      adminOnly()
      const workflow = b.workflow === '*' ? '*' : workflowById.has(b.workflow) ? b.workflow : fail(400, 'Unknown workflow.')
      if (typeof b.enabled !== 'boolean') fail(400, 'Choose on or off.')
      const scope = b.brand ? (await brandFor(b.brand, { active: false })).id : '*'
      await q('INSERT INTO automation_settings(scope,workflow,enabled,reason,updated_by,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(scope,workflow) DO UPDATE SET enabled=excluded.enabled,reason=excluded.reason,updated_by=excluded.updated_by,updated_at=excluded.updated_at,revision=automation_settings.revision+1', scope, workflow, b.enabled ? 1 : 0, text(b.reason, 200), u.email, now).run()
      let stopped = 0
      if (!b.enabled) {
        // Pausing also stops work that is already queued. A job in progress checks again before it saves.
        const where = [], args = []
        if (workflow !== '*') { where.push('workflow=?'); args.push(workflow) }
        if (scope !== '*') { where.push('scope=?'); args.push(scope) }
        stopped = Number((await q(`UPDATE automation_jobs SET state='cancelled',summary='Paused',ended_at=? WHERE state IN ('pending','retry_due')${where.map((item) => ' AND ' + item).join('')}`, now, ...args).run()).meta?.changes || 0)
      }
      return { ok: true, stopped }
    }
    case 'automationRun':
    case 'automationPreview': {
      adminOnly()
      const workflow = workflowById.get(b.workflow) || fail(400, 'Unknown workflow.'), perBrand = ['brand', 'client'].includes(workflow.scope), brand = perBrand ? (await brandFor(b.brand)).id : ''
      if (workflow.trigger.kind === 'event' && ['intake', 'review-loop', 'inbound', 'handover'].includes(workflow.id)) fail(400, 'This workflow starts by itself when something happens in the CRM.')
      if (b.action === 'automationRun') {
        const state = effective(await loadSettings(db), workflow.id, brand)
        if (!state.on) fail(409, `${state.why}. Switch it on before running it.`)
        return runNow(engine, workflow.id, brand, u.email)
      }
      // Preview: the same calculation with AI and outside sources off, and nothing saved.
      const [clientNames, people] = await lookups(q), blocked = { id: 'off', searchPages: () => { throw new Blocked('Outside sources are off in a preview.') }, listActiveAds: () => { throw new Blocked('Outside sources are off in a preview.') } }
      try {
        const result = await HANDLERS[workflow.id]({ ...engine, env: { ...env, AUTOMATION_AI: 'off', OPENAI_API_KEY: '', researchSource: blocked }, job: { id: 'preview', workflow: workflow.id, scope: brand, ref: '', run_key: 'preview' }, workflow, settings: await loadSettings(db), q })
        return { summary: result.summary, outputs: (result.outputs || []).filter((item) => !item.viewer || item.viewer === u.email).slice(0, 10).map((item) => outputOut({ id: '', workflow: workflow.id, scope: brand, area: item.area || workflow.area, day: pktDate(now), title: item.title, body: JSON.stringify(item.body), revision: 1, status: 'preview' }, clientNames, people)), issues: (result.issues || []).map((item) => ({ title: item.title, detail: item.detail || '' })), estimatedUsd: 0 }
      } catch (error) { if (error instanceof Blocked) return { summary: error.message, outputs: [], issues: [], blocked: true, estimatedUsd: 0 }; throw error }
    }
    case 'automationReviews': {
      const [clientNames, people] = await lookups(q), done = b.view === 'done'
      const rows = (await q(`SELECT * FROM automation_outputs WHERE status IN (${done ? "'approved','rejected','cancelled'" : "'pending','changes'"}) ORDER BY ${done ? 'updated_at DESC' : 'created_at'} LIMIT 200`).all()).results.filter((row) => canRead(person, row) && (!b.brand || row.scope === b.brand))
      return { rehearsal: rehearsal(env), items: rows.map((row) => ({ ...outputOut(row, clientNames, people), canDecide: (APPROVE_ROLES[row.area] || []).includes(person.role) })) }
    }
    case 'automationEdit':
    case 'automationDecide': {
      const row = await q('SELECT * FROM automation_outputs WHERE id=?', String(b.id || '')).first()
      if (!row || !canRead(person, row)) fail(404, 'This item is unavailable.')
      if (!(APPROVE_ROLES[row.area] || []).includes(person.role)) fail(403, 'You can read this, but not decide it.')
      if (Number(b.revision) !== Number(row.revision)) fail(409, 'This changed since you opened it. Read the new version first.')
      const body = parse(row.body)
      if (b.action === 'automationEdit') {
        if (!['pending', 'changes', 'approved'].includes(row.status)) fail(409, 'This item can no longer be edited.')
        if (row.status === 'approved' && body.apply) fail(409, 'This was already applied. Edit the task or post itself.')
        const summary = text(b.summary, 2000); if (!summary) fail(400, 'The text cannot be empty.')
        const saved = await q("UPDATE automation_outputs SET body=?,revision=revision+1,status='pending',decided_by='',decided_at=0,decided_revision=0,reason='',updated_at=? WHERE id=? AND revision=?", JSON.stringify({ ...body, summary, wording: 'edited' }), now, row.id, row.revision).run()
        if (!saved.meta?.changes) fail(409, 'This changed since you opened it. Read the new version first.')
        return { ok: true, revision: Number(row.revision) + 1, status: 'pending' }
      }
      const status = { approve: 'approved', reject: 'rejected', changes: 'changes' }[b.decision] || fail(400, 'Choose approve, request changes or reject.')
      if (row.status !== 'pending' && !(row.status === 'changes' && status !== 'changes')) fail(409, 'This item is already decided.')
      if (status !== 'approved' && !text(b.reason, 1000)) fail(400, 'Add a short reason.')
      let result = { writes: [], message: status === 'approved' ? 'Approved.' : 'Saved.' }
      if (status === 'approved') {
        if (row.scope && !['handover'].includes(row.workflow) && !await brandActive(db, row.scope)) fail(409, 'This client is no longer active.')
        if (body.source) {
          const live = rowOut(await q('SELECT * FROM records WHERE id=?', body.source.record).first())
          if (!live || contentFingerprint(live) !== body.source.version) fail(409, 'A newer version of this creative exists. Review that one.')
        }
        result = await applyApproved(body.apply, { q, row, person, now })
      }
      try {
        // The NOT NULL rule rejects the whole batch if someone decided or edited this item a moment earlier.
        await db.batch([q("UPDATE automation_outputs SET status=CASE WHEN revision=? AND status IN ('pending','changes') THEN ? ELSE NULL END,decided_by=?,decided_at=?,decided_revision=?,reason=?,updated_at=? WHERE id=?", Number(row.revision), status, u.email, now, Number(row.revision), text(b.reason, 1000), now, row.id), ...result.writes])
      } catch (error) { if (/NOT NULL|constraint/i.test(String(error?.message))) fail(409, 'This changed since you opened it. Read the new version first.'); throw error }
      return { ok: true, status, message: result.message }
    }
    case 'automationActivity': {
      adminOnly()
      const [clientNames, people] = await lookups(q), where = ["NOT (workflow='roster' AND state='succeeded' AND summary='No changes' AND source='schedule')"], args = []
      if (workflowById.has(b.workflow)) { where.push('workflow=?'); args.push(b.workflow) }
      if (b.brand) { where.push('scope=?'); args.push(String(b.brand)) }
      if (['succeeded', 'waiting_review', 'blocked', 'failed', 'cancelled', 'missed', 'retry_due'].includes(b.state)) { where.push('state=?'); args.push(b.state) }
      const jobs = (await q(`SELECT * FROM automation_jobs${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC,scheduled_for DESC LIMIT 200`, ...args).all()).results
      const decisions = (await q("SELECT id,workflow,scope,title,status,decided_by,decided_at,decided_revision,reason FROM automation_outputs WHERE decided_at>0 ORDER BY decided_at DESC LIMIT 60").all()).results
      return { jobs: jobs.map((row) => ({ id: row.id, workflow: row.workflow, title: workflowById.get(row.workflow)?.title || row.workflow, brandName: clientNames.get(row.scope) || (row.scope ? 'Former client' : 'Growiz Media'), state: row.state, attempts: Number(row.attempts), summary: row.summary, error: row.error, source: row.source.startsWith('manual:') ? `Run by ${people.get(row.source.slice(7)) || 'an admin'}` : row.source === 'event' ? 'CRM event' : 'Schedule', at: Number(row.started_at || row.ended_at || row.created_at) })), decisions: decisions.map((row) => ({ id: row.id, title: row.title, status: row.status, by: people.get(row.decided_by) || '', at: Number(row.decided_at), revision: Number(row.decided_revision), reason: row.reason })) }
    }
    case 'automationCoverage': {
      if (!AREA_ROLES.research.includes(person.role)) fail(403, 'Research is not available for your role.')
      const settings = await loadSettings(db), out = []
      for (const brand of await activeBrands(db)) {
        if (!person.admin && !person.brands.has(brand.id)) continue
        const profile = await brandProfile(db, brand), view = await researchView(db, brand.id, now), cards = (ads) => ads.map((ad) => ({ ...ad, angle: angleFor(ad, profile) }))
        const status = settings.get(`${brand.id}|*`)?.enabled === false || (view.watch && !view.watch.enabled) ? 'Paused' : !view.watch ? { needs_profile: 'Brand setup missing', no_match: 'No match found', blocked: 'Blocked', queued: 'Waiting for its first search' }[view.discovery?.stage] || 'Not enrolled yet' : !view.latest ? 'Waiting for its first scan' : { checked: 'Checked', partial: 'Partly checked', blocked: 'Blocked' }[view.latest.coverage]
        out.push({ id: brand.id, name: brand.name, country: profile.country, status, gaps: profileGaps(profile), watch: view.watch ? { enabled: view.watch.enabled, version: view.watch.version, targets: view.watch.targets } : null, latest: view.latest, lastVerified: view.lastVerified, top: cards(view.top), repeats: cards(view.repeats), history: cards(view.history), spend: view.spend })
      }
      return { rehearsal: rehearsal(env), brands: out, ...(person.admin ? { connections: await connections(db, env, now), costs: await costSummary(db, env, now) } : {}) }
    }
    case 'automationBrand': { adminOnly(); const brand = await brandFor(b.brand, { active: false }), row = await q('SELECT version FROM automation_profiles WHERE brand=?', brand.id).first(), profile = await brandProfile(db, brand); return { profile, version: Number(row?.version || 0), gaps: profileGaps(profile) } }
    case 'automationBrandSave': {
      adminOnly()
      const brand = await brandFor(b.brand, { active: false }), input2 = b.profile && typeof b.profile === 'object' ? b.profile : fail(400, 'Fill in the form.'), current = await q('SELECT version FROM automation_profiles WHERE brand=?', brand.id).first()
      if (Number(b.version || 0) !== Number(current?.version || 0)) fail(409, 'Someone else changed this form. Reload it first.')
      const plan = Number(input2.adPlanMonthly || 0), expiry = String(input2.offerExpiry || ''), country = String(input2.country || '').toUpperCase()
      if (!Number.isFinite(plan) || plan < 0 || plan > 1e10) fail(400, 'Enter a valid monthly ad budget.')
      if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) fail(400, 'Enter a valid offer end date.')
      if (country && !/^[A-Z]{2}$/.test(country)) fail(400, 'Use a two-letter country code, such as PK.')
      const data = { country, products: list(input2.products), audience: text(input2.audience, 240), marketScope: ['local', 'national'].includes(input2.marketScope) ? input2.marketScope : '', locations: list(input2.locations), objective: text(input2.objective, 160), qualifiedLabel: text(input2.qualifiedLabel, 60).toLowerCase(), qualifiedRule: text(input2.qualifiedRule, 500), adPlanMonthly: plan || '', offer: text(input2.offer, 300), offerExpiry: expiry, claims: list(input2.claims, 40), cta: text(input2.cta, 120), contactLine: text(input2.contactLine, 60), language: text(input2.language, 60), ownPageIds: list(input2.ownPageIds).filter((id) => /^\d{5,30}$/.test(id)), excludedPageIds: list(input2.excludedPageIds, 40).filter((id) => /^\d{5,30}$/.test(id)) }
      const saved = await q('INSERT INTO automation_profiles(brand,data,version,updated_by,updated_at) VALUES(?,?,1,?,?) ON CONFLICT(brand) DO UPDATE SET data=excluded.data,version=automation_profiles.version+1,updated_by=excluded.updated_by,updated_at=excluded.updated_at WHERE automation_profiles.version=?', brand.id, JSON.stringify(data), u.email, now, Number(b.version || 0)).run()
      if (!saved.meta?.changes) fail(409, 'Someone else changed this form. Reload it first.')
      const gaps = profileGaps(await brandProfile(db, brand))
      if (!gaps.length) await db.batch([q("UPDATE automation_issues SET status='resolved',resolved_at=? WHERE key=? AND status='open'", now, `setup:${brand.id}:profile`), q("UPDATE research_discovery SET stage='queued',due=?,gaps='[]' WHERE brand_id=? AND stage='needs_profile'", now, brand.id)])
      return { ok: true, version: Number(b.version || 0) + 1, gaps }
    }
    case 'automationWatchlist': {
      adminOnly()
      const brand = await brandFor(b.brand, { active: false }), targets = (Array.isArray(b.targets) ? b.targets : []).slice(0, 10).map((item) => ({ name: text(item?.name, 120), pageId: String(item?.pageId || '').trim() })).filter((item) => item.name)
      if (typeof b.enabled !== 'boolean') fail(400, 'Choose whether tracking is on.')
      if (!targets.length) fail(400, 'Add at least one competitor.')
      if (targets.some((item) => !/^[1-9]\d{4,29}$/.test(item.pageId)) || new Set(targets.map((item) => item.pageId)).size !== targets.length) fail(400, 'Each competitor needs its own numeric Meta Page ID.')
      const country = (await brandProfile(db, brand)).country, stamp = new Date(now).toISOString(), version = Number(b.version || 0)
      const saved = await q('INSERT INTO research_targets(brand_id,enabled,version,config_json,actor,updated_at) SELECT ?,?,1,?,?,? WHERE ?=0 OR EXISTS(SELECT 1 FROM research_targets WHERE brand_id=?) ON CONFLICT(brand_id) DO UPDATE SET enabled=excluded.enabled,version=research_targets.version+1,config_json=excluded.config_json,actor=excluded.actor,updated_at=excluded.updated_at WHERE research_targets.version=?', brand.id, b.enabled ? 1 : 0, JSON.stringify({ country, targets }), u.email, stamp, version, brand.id, version).run()
      if (!saved.meta?.changes) fail(409, 'The watchlist changed. Reload it first.')
      return { ok: true, version: version + 1 }
    }
    case 'automationSuppress': {
      adminOnly()
      const raw = text(b.contact, 200).toLowerCase(), contact = raw.includes('@') ? raw : raw.replace(/\D/g, '').slice(-10)
      if (contact.length < 6) fail(400, 'Enter a phone number or email.')
      await q('INSERT INTO automation_suppression(contact,reason,added_by,created_at) VALUES(?,?,?,?) ON CONFLICT(contact) DO NOTHING', contact, text(b.reason, 200), u.email, now).run()
      return { ok: true }
    }
  }
  fail(400, 'Unknown action.')
}

/** Turns an approved draft into CRM work. Fixed record ids mean the same approval can never create something twice. */
async function applyApproved(apply, { q, row, person, now }) {
  const note = (label) => [{ id: crypto.randomUUID(), text: label, actor: person.name, role: person.role, created: now }]
  if (!apply || apply.kind === 'check') return { writes: [], message: 'Approved. Nothing was sent or published.' }
  if (apply.kind === 'tasks') {
    const cache = new Map(), writes = []
    for (const item of apply.items) {
      const assignee = await assigneeFor(q, row.scope, item.role, cache), data = { status: 'Pending', type: 'Creative', priority: 'Medium', notes: `Part of the monthly package (${item.name}).`, startDate: '', dueDate: item.due, date: item.due, slot: item.id, ...(assignee ? {} : { unassignedReason: 'No matching person is assigned to this client yet' }), activity: note('Created from an approved monthly plan') }
      writes.push(q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'task',?,?,?,?,1) ON CONFLICT(id) DO NOTHING", item.id, item.name, row.scope, assignee, JSON.stringify(data)))
    }
    return { writes, message: `${apply.items.length} tasks created.` }
  }
  if (apply.kind === 'posts') {
    const writes = apply.items.map((item) => q("INSERT INTO records(id,kind,name,client,assignee,data,version) SELECT ?,'post',?,?,'',?,1 WHERE NOT EXISTS(SELECT 1 FROM records WHERE kind='post' AND client=? AND json_extract(data,'$.slot')=?) ON CONFLICT(id) DO NOTHING", `post:${item.slot}`, item.name, row.scope, JSON.stringify({ platform: 'Instagram', format: item.format, publishDate: item.date, publishTime: '', caption: item.caption, hashtags: '', notes: [`Visual: ${item.visual}`, `Language: ${item.language}`, item.script].filter(Boolean).join('\n'), status: 'Draft', slot: item.slot, createdBy: person.email, createdAt: now, updatedAt: now, comments: [], activity: note('Draft added from the approved content plan') }), row.scope, item.slot))
    return { writes, message: `${apply.items.length} drafts added to the Content Calendar.` }
  }
  const allowed = apply.person && await q("SELECT 1 FROM members m WHERE m.email=? AND m.active=1 AND (m.access_until=0 OR m.access_until>?) AND (m.role IN ('owner','admin') OR EXISTS(SELECT 1 FROM client_team_assignments a WHERE a.client_id=? AND a.member_email=m.email))", apply.person, now, row.scope).first()
  if (!allowed) fail(409, 'The suggested person can no longer take this. Assign it from Tasks.')
  if (apply.kind === 'assign') {
    const task = rowOut(await q("SELECT * FROM records WHERE id=? AND kind='task' AND client=?", apply.task, row.scope).first())
    if (!task || task.assignee) fail(409, 'This task was already assigned.')
    const { unassignedReason, unassignedAt, ...rest } = task.data, data = { ...rest, dueDate: apply.due, date: apply.due, activity: [...(rest.activity || []), ...note('Assigned from an approved suggestion')].slice(-100) }
    return { writes: [q("UPDATE records SET assignee=CASE WHEN version=? AND assignee='' THEN ? ELSE NULL END,data=?,version=version+1 WHERE id=?", task.version, apply.person, JSON.stringify(data), task.id)], message: 'Task assigned.' }
  }
  if (apply.kind === 'meetingTask') {
    const meeting = await q('SELECT * FROM meetings WHERE id=? AND client_id=?', apply.meeting, row.scope).first(), items = parse(meeting?.action_items, []), item = items.find((entry) => entry.id === apply.item)
    if (!item || item.taskId) fail(409, 'This meeting action is already a task.')
    const id = `meeting-task:${apply.meeting}:${apply.item}`; item.taskId = id
    return { writes: [q("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'task',?,?,?,?,1) ON CONFLICT(id) DO NOTHING", id, item.title, row.scope, apply.person, JSON.stringify({ status: 'Pending', type: 'Meeting action', priority: 'Medium', date: apply.due, dueDate: apply.due, notes: `Created from meeting: ${meeting.title}`, meetingId: meeting.id, activity: note('Created from an approved suggestion') })), q('UPDATE meetings SET action_items=?,updated_at=? WHERE id=?', JSON.stringify(items), now, meeting.id)], message: 'Task created.' }
  }
  fail(400, 'This item cannot be applied.')
}

/** The client's own reminders. Only that business can open them: the agency, including its owner, cannot. */
async function salesQueue(b, { q, db, u, now }) {
  if (u.role !== 'client' || !u.client || !['owner', 'manager', 'sales'].includes(u.clientRole || 'owner')) fail(403, 'This list belongs to the client’s sales team.')
  const own = u.clientRole === 'sales'
  await closeStaleQueue(q, u.client, now).run()
  if (b.action === 'salesQueueList') {
    const rows = (await q(`SELECT s.id,s.lead_id,s.kind,s.due,s.prompt,s.suggested,l.name,l.stage FROM client_sales_queue s JOIN client_leads l ON l.id=s.lead_id AND l.client=s.client WHERE s.client=? AND s.status='open'${own ? ' AND l.assignee=?' : ''} ORDER BY s.due,s.created_at LIMIT 100`, u.client, ...(own ? [u.email] : [])).all()).results
    const people = new Map((await q('SELECT m.email,m.display_name FROM members m WHERE m.client=?', u.client).all()).results.map((row) => [row.email, row.display_name || row.email]))
    return { today: pktDate(now), items: rows.map((row) => ({ id: row.id, lead: row.lead_id, kind: row.kind, due: row.due, prompt: row.prompt, name: row.name || 'Lead', stage: row.stage, suggested: people.get(row.suggested) || '' })) }
  }
  const item = await q(`SELECT s.* FROM client_sales_queue s JOIN client_leads l ON l.id=s.lead_id AND l.client=s.client WHERE s.id=? AND s.client=?${own ? ' AND l.assignee=?' : ''}`, String(b.id || ''), u.client, ...(own ? [u.email] : [])).first()
  if (!item) fail(404, 'Reminder unavailable.')
  const writes = [q("UPDATE client_sales_queue SET status='done',done_by=?,updated_at=? WHERE id=? AND status='open'", u.email, now, item.id)]
  if (b.optOut === true) writes.push(q('INSERT INTO client_lead_optouts(client,lead_id,added_by,created_at) VALUES(?,?,?,?) ON CONFLICT(client,lead_id) DO NOTHING', u.client, item.lead_id, u.email, now), q("UPDATE client_sales_queue SET status='cancelled',updated_at=? WHERE client=? AND lead_id=? AND status='open'", now, u.client, item.lead_id))
  await db.batch(writes)
  return { ok: true }
}
