import test from 'node:test'
import assert from 'node:assert/strict'
import { database } from './database.mjs'
import { api } from './api.mjs'
import { isTeamRole, teamRoles } from './fields.mjs'

function createWorkspace() {
  const db = database(':memory:')
  const env = { DB: db, OWNER_EMAIL: 'owner@example.test' }
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('owner@example.test', 'owner', 'owner', '')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('client@example.test', 'client', 'client', 'client-a')
  async function call(email, body, path = '') {
    const headers = new Headers({ Origin: 'https://crm.example.test', 'oai-authenticated-user-email': email, 'oai-authenticated-user-id': email.split('@')[0] })
    const response = await api(new Request('https://crm.example.test/api' + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }), env)
    return { status: response.status, body: await response.json() }
  }
  function addRecord(id, kind, client, data = {}, assignee = '') {
    db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)').run(id, kind, id, client, assignee, JSON.stringify(data))
  }
  function activate(email) {
    db.sql.prepare('UPDATE members SET uid=? WHERE email=?').run(email.split('@')[0], email)
  }
  return { db, env, call, addRecord, activate }
}

test('team role helper covers team, marketer, designer and video editor only', () => {
  assert.deepEqual(teamRoles, ['team', 'marketer', 'designer', 'video_editor'])
  for (const role of ['team', 'marketer', 'designer', 'video_editor']) assert.equal(isTeamRole(role), true)
  for (const role of ['owner', 'admin', 'client', 'finance', '']) assert.equal(isTeamRole(role), false)
})

test('designer and video editor see only dedicated clients and never invoices or payments', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('client-b', 'client', '', { status: 'Active' })
  addRecord('task-a', 'task', 'client-a', { status: 'Pending' }, 'owner@example.test')
  addRecord('task-b', 'task', 'client-b', { status: 'Pending' }, 'owner@example.test')
  addRecord('invoice-a', 'invoice', 'client-a', { status: 'Pending', amount: 1000 })
  addRecord('payment-a', 'payment', 'client-a', { status: 'Received', invoice: 'invoice-a', amount: 500 })
  for (const [email, role] of [['designer@example.test', 'designer'], ['editor@example.test', 'video_editor']]) {
    const saved = await call('owner@example.test', { action: 'member', email, role, clients: ['client-a'] })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    activate(email)
    const state = await call(email)
    assert.equal(state.status, 200)
    assert.equal(state.body.user.role, role)
    const ids = state.body.records.map((record) => record.id).sort()
    assert.deepEqual(ids, ['client-a'], 'tasks assigned to the owner stay private to the owner')
    assert.equal(state.body.records.some((record) => ['invoice', 'payment'].includes(record.kind)), false)
  }
  // The client still sees their own invoice and payment.
  const clientState = await call('client@example.test')
  assert.deepEqual(clientState.body.records.filter((record) => ['invoice', 'payment'].includes(record.kind)).map((record) => record.id).sort(), ['invoice-a', 'payment-a'])
  db.sql.close()
})

test('designers can be assigned tasks and invited, unknown roles are rejected', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  assert.equal((await call('owner@example.test', { action: 'member', email: 'designer@example.test', role: 'designer', clients: ['client-a'] })).status, 200)
  activate('designer@example.test')
  const task = await call('owner@example.test', { kind: 'task', name: 'Banner set', client: 'client-a', assignee: 'designer@example.test', data: { status: 'Pending', priority: 'High' } })
  assert.equal(task.status, 200, JSON.stringify(task.body))
  const invite = await call('owner@example.test', { action: 'inviteMember', email: 'editor@example.test', role: 'video_editor', clients: ['client-a'] })
  assert.equal(invite.status, 200, JSON.stringify(invite.body))
  assert.ok(db.sql.prepare('SELECT 1 FROM client_team_assignments WHERE member_email=? AND client_id=?').get('editor@example.test', 'client-a'))
  assert.equal((await call('owner@example.test', { action: 'member', email: 'x@example.test', role: 'intern' })).status, 400)
  db.sql.close()
})

test('team submits for review, admin approval completes the task; only admins change priority', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  await call('owner@example.test', { action: 'member', email: 'designer@example.test', role: 'designer', clients: ['client-a'] })
  activate('designer@example.test')
  addRecord('task-a', 'task', 'client-a', { status: 'In progress', priority: 'Low' }, 'designer@example.test')
  const version = () => db.sql.prepare('SELECT version FROM records WHERE id=?').get('task-a').version
  const data = () => JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get('task-a').data)

  // Team member cannot complete directly and cannot change priority.
  const direct = await call('designer@example.test', { id: 'task-a', version: version(), name: 'task-a', data: { ...data(), status: 'Complete' } })
  assert.equal(direct.status, 403)
  const review = await call('designer@example.test', { id: 'task-a', version: version(), name: 'task-a', data: { ...data(), status: 'In review', priority: 'Urgent' } })
  assert.equal(review.status, 200, JSON.stringify(review.body))
  assert.equal(data().status, 'In review')
  assert.equal(data().priority, 'Low')

  // Admin approves the submitted work.
  const approved = await call('owner@example.test', { id: 'task-a', version: version(), name: 'task-a', assignee: 'designer@example.test', data: { ...data(), status: 'Complete' } })
  assert.equal(approved.status, 200, JSON.stringify(approved.body))
  assert.equal(data().status, 'Complete')
  assert.ok(data().approvedBy)
  assert.ok(data().activity.some((item) => item.text === 'Admin approved the submitted work'))

  // Admin can change priority after creation.
  const priority = await call('owner@example.test', { id: 'task-a', version: version(), name: 'task-a', assignee: 'designer@example.test', data: { ...data(), priority: 'Urgent' } })
  assert.equal(priority.status, 200, JSON.stringify(priority.body))
  assert.equal(data().priority, 'Urgent')
  assert.ok(data().approvedBy, 'approval is kept on later edits')
  db.sql.close()
})

test('unassigned tasks are visible only to owner and admins', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active', address: 'Private billing address' })
  addRecord('task-unassigned', 'task', 'client-a', { status: 'Pending' })
  addRecord('task-admin', 'task', 'client-a', { status: 'Pending' }, 'owner@example.test')
  await call('owner@example.test', { action: 'member', email: 'designer@example.test', role: 'designer', clients: ['client-a'] })
  activate('designer@example.test')
  const ownerIds = (await call('owner@example.test')).body.records.map((record) => record.id)
  assert.ok(ownerIds.includes('task-unassigned'))
  for (const email of ['designer@example.test', 'client@example.test']) {
    const state = await call(email)
    const ids = state.body.records.map((record) => record.id)
    assert.equal(ids.includes('task-unassigned'), false, email)
    assert.equal(ids.includes('task-admin'), email === 'client@example.test', email)
  }
  // Team roles do not receive the client's billing address.
  const designerClient = (await call('designer@example.test')).body.records.find((record) => record.id === 'client-a')
  assert.equal(designerClient.data.address, undefined)
  db.sql.close()
})

test('tasks can be assigned to admins and owners', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('admin@example.test', 'admin', 'admin', '')
  for (const assignee of ['admin@example.test', 'owner@example.test']) {
    const saved = await call('owner@example.test', { kind: 'task', name: 'Admin task', client: 'client-a', assignee, data: { status: 'Pending' } })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
  }
  assert.equal((await call('owner@example.test', { kind: 'task', name: 'Client task', client: 'client-a', assignee: 'client@example.test', data: { status: 'Pending' } })).status, 400)
  db.sql.close()
})

test('clients can request tasks; the request is visible to them and admins but not to team until assigned', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('client-b', 'client', '', { status: 'Active' })
  await call('owner@example.test', { action: 'member', email: 'designer@example.test', role: 'designer', clients: ['client-a'] })
  activate('designer@example.test')

  assert.equal((await call('designer@example.test', { action: 'createClientTask', name: 'Nope' })).status, 403)
  assert.equal((await call('client@example.test', { action: 'createClientTask', name: '' })).status, 400)
  assert.equal((await call('client@example.test', { action: 'createClientTask', name: 'Bad date', dueDate: '2026-02-30' })).status, 400)
  const created = await call('client@example.test', { action: 'createClientTask', name: 'New menu design', notes: 'See attached brief', dueDate: '2026-12-20', client: 'client-b' })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const row = db.sql.prepare('SELECT client,assignee,data FROM records WHERE id=?').get(created.body.id)
  assert.equal(row.client, 'client-a', 'a client cannot file a task for another client')
  assert.equal(row.assignee, '')
  assert.equal(JSON.parse(row.data).requestedByRole, 'client')

  const visibleTo = async (email) => (await call(email)).body.records.some((record) => record.id === created.body.id)
  assert.equal(await visibleTo('client@example.test'), true)
  assert.equal(await visibleTo('owner@example.test'), true)
  assert.equal(await visibleTo('designer@example.test'), false)

  // Once an admin assigns it, the designer on that client can see it.
  const version = db.sql.prepare('SELECT version FROM records WHERE id=?').get(created.body.id).version
  const assigned = await call('owner@example.test', { id: created.body.id, version, name: 'New menu design', assignee: 'designer@example.test', data: { ...JSON.parse(row.data), status: 'Pending' } })
  assert.equal(assigned.status, 200, JSON.stringify(assigned.body))
  assert.equal(await visibleTo('designer@example.test'), true)
  db.sql.close()
})

test('tasks can only be assigned to team members who are on that client', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('client-b', 'client', '', { status: 'Active' })
  await call('owner@example.test', { action: 'member', email: 'editor@example.test', role: 'video_editor', clients: ['client-a'] })
  const offClient = await call('owner@example.test', { kind: 'task', name: 'Reel', client: 'client-b', assignee: 'editor@example.test', data: { status: 'Pending' } })
  assert.equal(offClient.status, 400)
  assert.match(offClient.body.error, /not assigned to the client/)
  assert.equal((await call('owner@example.test', { kind: 'task', name: 'Reel', client: 'client-a', assignee: 'editor@example.test', data: { status: 'Pending' } })).status, 200)
  db.sql.close()
})

test('task file access follows task visibility', async () => {
  const { recordForUser } = await import('./file-access.mjs')
  const db = database(':memory:')
  const add = (id, assignee, data = {}) => db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)').run(id, 'task', id, 'client-a', assignee, JSON.stringify({ status: 'Pending', ...data }))
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('designer@example.test', 'designer', 'designer', '')
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)').run('client-a', 'client', 'client-a', '', '', '{}')
  db.sql.prepare('INSERT INTO client_team_assignments(client_id,member_email) VALUES(?,?)').run('client-a', 'designer@example.test')
  add('internal-backlog', '')
  add('client-request', '', { requestedByRole: 'client' })
  add('assigned', 'designer@example.test')
  const owner = { email: 'owner@example.test', role: 'owner' }
  const designer = { email: 'designer@example.test', role: 'designer' }
  const client = { email: 'client@example.test', role: 'client', client: 'client-a' }
  const otherClient = { email: 'other@example.test', role: 'client', client: 'client-b' }
  const can = async (user, id) => Boolean(await recordForUser(db, user, id, 'task'))
  assert.equal(await can(owner, 'internal-backlog'), true)
  assert.equal(await can(designer, 'internal-backlog'), false)
  assert.equal(await can(client, 'internal-backlog'), false)
  assert.equal(await can(client, 'client-request'), true)
  assert.equal(await can(designer, 'client-request'), false)
  assert.equal(await can(designer, 'assigned'), true)
  assert.equal(await can(client, 'assigned'), true)
  assert.equal(await can(otherClient, 'assigned'), false)
  db.sql.close()
})

test('task files are shared only with the assignee, admins and the task client', async () => {
  const { recordForUser, normalizeUploadDescriptor } = await import('./file-access.mjs')
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  for (const email of ['designer@example.test', 'editor@example.test']) {
    await call('owner@example.test', { action: 'member', email, role: email.startsWith('designer') ? 'designer' : 'video_editor', clients: ['client-a'] })
    activate(email)
  }
  const files = [{ id: 'file-1', name: 'brief.pdf', type: 'application/pdf', size: 10, visibility: 'client', pathname: 'growiz/tasks/task-a/file-1-brief.pdf' }]
  addRecord('task-a', 'task', 'client-a', { status: 'Pending', attachments: files }, 'designer@example.test')

  const attachmentsFor = async (email) => (await call(email)).body.records.find((record) => record.id === 'task-a')?.data.attachments
  assert.equal((await attachmentsFor('designer@example.test'))?.length, 1)
  assert.equal((await attachmentsFor('owner@example.test'))?.length, 1)
  assert.equal((await attachmentsFor('client@example.test'))?.length, 1)
  // The other team member on the same client sees the task but not its files.
  assert.equal(await attachmentsFor('editor@example.test'), undefined)

  const user = (email, role, client = '') => ({ email, role, client })
  const can = async (u) => Boolean(await recordForUser(db, u, 'task-a', 'task'))
  assert.equal(await can(user('designer@example.test', 'designer')), true)
  assert.equal(await can(user('editor@example.test', 'video_editor')), false)
  assert.equal(await can(user('owner@example.test', 'owner')), true)
  assert.equal(await can(user('client@example.test', 'client', 'client-a')), true)

  // There is no visibility choice for task files.
  const descriptor = normalizeUploadDescriptor({ target: 'task', kind: 'task', recordId: 'task-a', id: 'abcdef12-3456', name: 'x.pdf', type: 'application/pdf', size: 5, visibility: 'internal' })
  assert.equal(descriptor.visibility, 'client')
  db.sql.close()
})

test('forgot password: one-time reset link, no account enumeration, sessions revoked', async () => {
  const { db, env, call } = createWorkspace()
  let token = ''
  env.onPasswordResetToken = (value) => { token = value }
  const unknown = await call('nobody@example.test', { action: 'requestPasswordReset', email: 'nobody@example.test' })
  assert.equal(unknown.status, 200)
  assert.equal(token, '', 'no token for unknown emails, same answer')
  const known = await call('client@example.test', { action: 'requestPasswordReset', email: 'Client@Example.test' })
  assert.deepEqual(known.body, { ok: true })
  assert.match(token, /^[a-f0-9]{64}$/)
  const first = token; token = ''
  await call('client@example.test', { action: 'requestPasswordReset', email: 'client@example.test' })
  assert.equal(token, '', 'rate limited for 5 minutes')
  db.sql.prepare("INSERT INTO workspace_sessions(token,uid,email,expires) VALUES('s1','client','client@example.test',?)").run(Date.now() + 1e6)
  assert.equal((await call('client@example.test', { action: 'resetPassword', token: first, password: 'short' })).status, 400)
  const reset = await call('client@example.test', { action: 'resetPassword', token: first, password: 'NewPassword2026' })
  assert.equal(reset.status, 200, JSON.stringify(reset.body))
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM workspace_sessions WHERE email=?').get('client@example.test').n, 0)
  assert.equal((await call('client@example.test', { action: 'resetPassword', token: first, password: 'NewPassword2026' })).status, 410, 'single use')
  db.sql.close()
})

test('activity log records changes and is visible to admins only', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  const created = await call('owner@example.test', { kind: 'task', name: 'Logged task', client: 'client-a', data: { status: 'Pending' } })
  assert.equal(created.status, 200)
  await call('owner@example.test', { action: 'member', email: 'marketer@example.test', role: 'marketer', clients: ['client-a'] })
  activate('marketer@example.test')
  const log = await call('owner@example.test', null, '?scope=audit')
  assert.equal(log.status, 200)
  const actions = log.body.entries.map((entry) => `${entry.action}:${entry.record_name}`)
  assert.ok(actions.includes('create:Logged task'), actions.join(','))
  assert.ok(actions.includes('member:marketer@example.test'), actions.join(','))
  assert.equal((await call('marketer@example.test', null, '?scope=audit')).status, 403)
  assert.equal((await call('client@example.test', null, '?scope=audit')).status, 403)
  db.sql.close()
})

test('marketers manage campaigns; designers and video editors never see campaigns, budgets or client contacts', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active', contact: 'Ali', email: 'ali@client.test', phone: '0300', address: 'Lahore' })
  addRecord('camp-a', 'campaign', 'client-a', { status: 'Active', platform: 'Meta Ads', budget: '70000', spend: '20000' })
  addRecord('creative-a', 'creative', 'client-a', { status: 'Draft', campaign: 'camp-a', folder: 'Campaign Creatives' })
  for (const [email, role] of [['marketer@example.test', 'marketer'], ['designer@example.test', 'designer'], ['editor@example.test', 'video_editor']]) {
    await call('owner@example.test', { action: 'member', email, role, clients: ['client-a'] })
    activate(email)
  }
  // Marketer: sees and manages campaigns with budgets.
  const marketer = (await call('marketer@example.test')).body.records
  assert.equal(marketer.find((record) => record.id === 'camp-a').data.budget, '70000')
  const created = await call('marketer@example.test', { kind: 'campaign', name: 'New launch', client: 'client-a', data: { status: 'Draft', platform: 'Meta Ads', budget: '30000' } })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  // Designer / video editor: no campaigns at all, no campaign link on creatives, no client contact details.
  for (const email of ['designer@example.test', 'editor@example.test']) {
    const records = (await call(email)).body.records
    assert.equal(records.some((record) => record.kind === 'campaign'), false, email)
    assert.equal(records.find((record) => record.id === 'creative-a').data.campaign, undefined)
    const client = records.find((record) => record.id === 'client-a').data
    assert.equal(client.email, undefined); assert.equal(client.phone, undefined); assert.equal(client.address, undefined)
    assert.equal(client.contact, 'Ali')
    assert.equal((await call(email, { kind: 'campaign', name: 'x', client: 'client-a', data: { status: 'Draft' } })).status, 403)
    assert.equal((await call(email, { id: 'camp-a', version: 1, data: { status: 'Paused' } })).status, 404)
  }
  // A designer editing a creative keeps its hidden campaign link.
  const version = db.sql.prepare('SELECT version FROM records WHERE id=?').get('creative-a').version
  const saved = await call('designer@example.test', { id: 'creative-a', version, name: 'Creative A v2', client: 'client-a', data: { status: 'In review', folder: 'Campaign Creatives' } })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  assert.equal(JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get('creative-a').data).campaign, 'camp-a')
  db.sql.close()
})

test('team members create tasks for their own clients and log time; lost leads need a reason; admins own leads', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('client-b', 'client', '', { status: 'Active' })
  await call('owner@example.test', { action: 'member', email: 'designer@example.test', role: 'designer', clients: ['client-a'] })
  activate('designer@example.test')
  const own = await call('designer@example.test', { kind: 'task', name: 'Story set', client: 'client-a', data: { status: 'Complete', priority: 'Urgent' } })
  assert.equal(own.status, 200, JSON.stringify(own.body))
  const row = db.sql.prepare('SELECT assignee,data FROM records WHERE id=?').get(own.body.id)
  assert.equal(row.assignee, 'designer@example.test', 'defaults to themselves')
  assert.equal(JSON.parse(row.data).status, 'Pending', 'cannot create completed work')
  assert.equal(JSON.parse(row.data).priority, '', 'priority stays with admins')
  assert.equal((await call('designer@example.test', { kind: 'task', name: 'Other client', client: 'client-b', data: { status: 'Pending' } })).status, 403)

  const version = () => db.sql.prepare('SELECT version FROM records WHERE id=?').get(own.body.id).version
  assert.equal((await call('designer@example.test', { action: 'logTime', id: own.body.id, version: version(), minutes: 90, note: 'First drafts' })).status, 200)
  assert.equal((await call('designer@example.test', { action: 'logTime', id: own.body.id, version: version(), minutes: 0 })).status, 400)
  assert.equal((await call('client@example.test', { action: 'logTime', id: own.body.id, version: version(), minutes: 30 })).status, 403)
  const clientView = (await call('client@example.test')).body.records.find((record) => record.id === own.body.id)
  assert.equal(clientView.data.timeLogs[0].minutes, 90)
  assert.equal(clientView.data.timeLogs[0].email, undefined, 'team emails are not exposed')

  const lead = await call('owner@example.test', { kind: 'lead', name: 'Solar Co', assignee: 'owner@example.test', data: { status: 'Proposal' } })
  assert.equal(lead.status, 200, JSON.stringify(lead.body))
  assert.equal((await call('owner@example.test', { kind: 'lead', name: 'Bad owner', assignee: 'designer@example.test', data: { status: 'New' } })).status, 400)
  const lv = () => db.sql.prepare('SELECT version FROM records WHERE id=?').get(lead.body.id).version
  assert.equal((await call('owner@example.test', { id: lead.body.id, version: lv(), name: 'Solar Co', assignee: 'owner@example.test', data: { status: 'Lost' } })).status, 400)
  assert.equal((await call('owner@example.test', { id: lead.body.id, version: lv(), name: 'Solar Co', assignee: 'owner@example.test', data: { status: 'Lost', lostReason: 'Price too high' } })).status, 200)
  db.sql.close()
})

test('admin marks an invoice paid into its bank, then back to pending with a reason: payment and bank credit are reversed', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active', monthlyFee: '75000' })
  addRecord('bank-1', 'bank', '', { status: 'Active', currency: 'PKR', amount: '10000' })
  addRecord('inv-1', 'invoice', 'client-a', { status: 'Pending', bank: 'bank-1', amount: 75000, currency: 'PKR', date: '2026-12-01', due: '2026-12-15', timeline: [] })
  const version = () => db.sql.prepare('SELECT version FROM records WHERE id=?').get('inv-1').version
  const bankBalance = () => 10000 + (db.sql.prepare("SELECT COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents ELSE -amount_cents END),0) AS c FROM finance_transactions WHERE bank='bank-1'").get().c / 100)

  const settled = await call('owner@example.test', { action: 'settleInvoice', id: 'inv-1', version: version() })
  assert.equal(settled.status, 200, JSON.stringify(settled.body))
  assert.equal(bankBalance(), 85000, 'paid into the invoice bank')
  assert.equal(db.sql.prepare("SELECT COUNT(*) AS n FROM records WHERE kind='payment'").get().n, 1)

  await call('owner@example.test', { action: 'member', email: 'marketer@example.test', role: 'marketer', clients: ['client-a'] })
  activate('marketer@example.test')
  assert.ok([403, 404].includes((await call('marketer@example.test', { action: 'reopenInvoice', id: 'inv-1', version: version(), reason: 'Bounced' })).status), 'non-admins cannot reverse payments')
  assert.equal((await call('owner@example.test', { action: 'reopenInvoice', id: 'inv-1', version: version(), reason: '' })).status, 400, 'reason required')
  assert.equal((await call('owner@example.test', { action: 'reopenInvoice', id: 'inv-1', version: version() - 1, reason: 'Cheque bounced' })).status, 409)
  assert.equal(db.sql.prepare("SELECT COUNT(*) AS n FROM records WHERE kind='payment'").get().n, 1, 'a stale request changes nothing')

  const reopened = await call('owner@example.test', { action: 'reopenInvoice', id: 'inv-1', version: version(), reason: 'Cheque bounced' })
  assert.equal(reopened.status, 200, JSON.stringify(reopened.body))
  assert.equal(reopened.body.reversed, 75000)
  assert.equal(bankBalance(), 10000, 'bank balance back to before')
  assert.equal(db.sql.prepare("SELECT COUNT(*) AS n FROM records WHERE kind='payment'").get().n, 0)
  const data = JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get('inv-1').data)
  assert.equal(data.status, 'Pending')
  assert.equal(data.reversals[0].reason, 'Cheque bounced')
  assert.match(data.timeline.at(-1).label, /PKR 75,000 reversed.*Cheque bounced/)

  // Monthly fee is admin-only.
  assert.equal((await call('owner@example.test')).body.records.find((record) => record.id === 'client-a').data.monthlyFee, '75000')
  assert.equal((await call('client@example.test')).body.records.find((record) => record.id === 'client-a').data.monthlyFee, undefined)
  assert.equal((await call('marketer@example.test')).body.records.find((record) => record.id === 'client-a').data.monthlyFee, undefined)
  const cv = db.sql.prepare('SELECT version FROM records WHERE id=?').get('client-a').version
  assert.equal((await call('owner@example.test', { id: 'client-a', version: cv, name: 'client-a', data: { status: 'Active', monthlyFee: '-5' } })).status, 400)
  db.sql.close()
})

test('client profile fields are all optional and links work without https://', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active', contact: 'Ali', email: 'ali@client.test', phone: '0300' })
  const version = () => db.sql.prepare('SELECT version FROM records WHERE id=?').get('client-a').version
  // Clear contact details and change only the website.
  const saved = await call('owner@example.test', { id: 'client-a', version: version(), name: 'Client A', data: { status: 'Active', contact: '', email: '', phone: '', address: '', monthlyFee: '', website: 'growizmedia.com', instagram: 'instagram.com/growiz' } })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  const data = JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get('client-a').data)
  assert.equal(data.website, 'https://growizmedia.com')
  assert.equal(data.instagram, 'https://instagram.com/growiz')
  assert.equal(data.contact, '')
  // A brand-new client with only a name.
  assert.equal((await call('owner@example.test', { kind: 'client', name: 'Name only', data: { status: 'Onboarding' } })).status, 200)
  db.sql.close()
})

test('client profitability data (fee, expenses, other payments) reaches only owner and admins', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active', monthlyFee: '75000' })
  addRecord('exp-1', 'expense', 'client-a', { status: 'Recorded', amount: 12000, client: 'client-a', date: '2026-12-09' })
  addRecord('pay-1', 'payment', 'client-a', { status: 'Received', amount: 3100, date: '2026-12-09' })
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('admin@example.test', 'admin', 'admin', '')
  for (const [email, role] of [['team@example.test', 'team'], ['marketer@example.test', 'marketer'], ['designer@example.test', 'designer'], ['editor@example.test', 'video_editor']]) {
    await call('owner@example.test', { action: 'member', email, role, clients: ['client-a'] })
    activate(email)
  }
  for (const email of ['owner@example.test', 'admin@example.test']) {
    const records = (await call(email)).body.records
    assert.equal(records.find((record) => record.id === 'client-a').data.monthlyFee, '75000', email)
    assert.ok(records.some((record) => record.id === 'exp-1'), email)
  }
  for (const email of ['team@example.test', 'marketer@example.test', 'designer@example.test', 'editor@example.test', 'client@example.test']) {
    const records = (await call(email)).body.records
    assert.equal(records.find((record) => record.id === 'client-a')?.data.monthlyFee, undefined, email)
    assert.equal(records.some((record) => record.kind === 'expense'), false, email)
    if (email !== 'client@example.test') assert.equal(records.some((record) => record.kind === 'payment'), false, email)
  }
  db.sql.close()
})

test('batch: clean lead conversion, onboarding checklist, clear expense errors, orphan release, access requests', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  // Lead conversion copies only client details; expected value becomes the monthly fee.
  const lead = await call('owner@example.test', { kind: 'lead', name: 'Solar Co', data: { status: 'Proposal', email: 'ceo@solar.test', value: '90000', source: 'Referral', followUp: '2026-12-20' } })
  const converted = await call('owner@example.test', { action: 'convert', id: lead.body.id })
  const client = JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get(converted.body.id).data)
  assert.equal(client.email, 'ceo@solar.test'); assert.equal(client.monthlyFee, '90000')
  assert.equal(client.followUp, undefined); assert.equal(client.source, undefined); assert.equal(client.status, 'Onboarding')
  const onboarding = await call('owner@example.test', { action: 'createOnboardingTasks', client: converted.body.id, assignee: 'owner@example.test', startDate: '2026-12-10' })
  assert.equal(onboarding.status, 200, JSON.stringify(onboarding.body)); assert.equal(onboarding.body.ids.length, 9)
  assert.equal(db.sql.prepare("SELECT COUNT(*) AS n FROM records WHERE kind='task' AND client=?").get(converted.body.id).n, 9)

  // Expense larger than the bank balance gets a clear message.
  addRecord('bank-1', 'bank', '', { status: 'Active', currency: 'PKR', amount: '1000' })
  const expense = await call('owner@example.test', { kind: 'expense', name: 'Laptop', data: { status: 'Recorded', bank: 'bank-1', date: '2026-12-09', amount: '5000', currency: 'PKR', category: 'Operations' } })
  assert.equal(expense.status, 400); assert.match(expense.body.error, /Not enough balance in bank-1\. Available: PKR 1,000/)

  // Removing a designer from a client releases their open tasks to admins.
  addRecord('client-a', 'client', '', { status: 'Active' })
  await call('owner@example.test', { action: 'member', email: 'designer@example.test', role: 'designer', clients: ['client-a'] })
  activate('designer@example.test')
  const task = await call('owner@example.test', { kind: 'task', name: 'Reel cover', client: 'client-a', assignee: 'designer@example.test', data: { status: 'In progress' } })
  const removed = await call('owner@example.test', { action: 'member', email: 'designer@example.test', role: 'designer', clients: [] })
  assert.equal(removed.body.releasedTasks, 1)
  const row = db.sql.prepare('SELECT assignee,data FROM records WHERE id=?').get(task.body.id)
  assert.equal(row.assignee, ''); assert.match(JSON.parse(row.data).unassignedReason, /no longer has access/)

  // Access request from a team member reaches admins only.
  assert.equal((await call('designer@example.test', { action: 'requestClientAccess', clientName: 'Client A', note: 'Need to finish the reel' })).status, 200)
  assert.equal((await call('designer@example.test', { action: 'requestClientAccess', clientName: 'Client A' })).status, 429)
  assert.equal((await call('client@example.test', { action: 'requestClientAccess', clientName: 'X' })).status, 403)
  assert.match((await call('owner@example.test')).body.accessRequests[0].record_name, /Client A/)
  assert.deepEqual((await call('designer@example.test')).body.accessRequests, [])
  db.sql.close()
})

test('admin delete: tasks, expenses restore the bank, clients with billing are protected, others cascade', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' }); addRecord('client-b', 'client', '', { status: 'Active' })
  addRecord('bank-1', 'bank', '', { status: 'Active', currency: 'PKR', amount: '10000' })
  addRecord('task-a', 'task', 'client-a', { status: 'Pending' }, 'owner@example.test')
  db.sql.prepare('INSERT INTO task_messages(id,task,author,role,body,created,visibility) VALUES(?,?,?,?,?,?,?)').run('m1', 'task-a', 'owner@example.test', 'owner', 'hi', 1, 'client')
  const v = (id) => db.sql.prepare('SELECT version FROM records WHERE id=?').get(id)?.version
  await call('owner@example.test', { action: 'member', email: 'marketer@example.test', role: 'marketer', clients: ['client-a'] })
  activate('marketer@example.test')
  assert.ok([403, 404].includes((await call('marketer@example.test', { action: 'deleteRecord', id: 'task-a', version: v('task-a') })).status))
  assert.equal((await call('owner@example.test', { action: 'deleteRecord', id: 'task-a', version: v('task-a') })).status, 200)
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM task_messages').get().n, 0)

  const expense = await call('owner@example.test', { kind: 'expense', name: 'Software', data: { status: 'Recorded', bank: 'bank-1', date: '2026-12-09', amount: '2500', currency: 'PKR', category: 'Software' } })
  const balance = () => db.sql.prepare("SELECT COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents ELSE -amount_cents END),0) AS c FROM finance_transactions WHERE bank='bank-1'").get().c
  assert.equal(balance(), -250000)
  assert.equal((await call('owner@example.test', { action: 'deleteRecord', id: expense.body.id, version: v(expense.body.id) })).status, 200)
  assert.equal(balance(), 0, 'bank balance restored')

  addRecord('inv-b', 'invoice', 'client-b', { status: 'Pending', amount: 100 })
  const protectedClient = await call('owner@example.test', { action: 'deleteRecord', id: 'client-b', version: v('client-b') })
  assert.equal(protectedClient.status, 409); assert.match(protectedClient.body.error, /Closed/)
  assert.equal((await call('owner@example.test', { action: 'deleteRecord', id: 'inv-b', version: v('inv-b') })).status, 400)

  addRecord('task-c', 'task', 'client-a', { status: 'Pending' }, 'marketer@example.test'); addRecord('camp-a', 'campaign', 'client-a', { status: 'Active' })
  assert.equal((await call('owner@example.test', { action: 'deleteRecord', id: 'client-a', version: v('client-a') })).status, 200)
  assert.equal(db.sql.prepare("SELECT COUNT(*) AS n FROM records WHERE client='client-a'").get().n, 0)
  assert.equal(db.sql.prepare("SELECT active FROM members WHERE email='client@example.test'").get().active, 0, 'deleted client login disabled')
  assert.equal(db.sql.prepare("SELECT COUNT(*) AS n FROM records WHERE id='client-b'").get().n, 1, 'other clients untouched')
  const log = (await call('owner@example.test', null, '?scope=audit')).body.entries.map((entry) => `${entry.action}:${entry.kind}`)
  assert.ok(log.includes('delete:client') && log.includes('delete:expense') && log.includes('delete:task'))
  db.sql.close()
})

test('clients never see internal payment-reversal details; designers never see CPL targets', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active', cplTarget: '400' })
  addRecord('inv-1', 'invoice', 'client-a', { status: 'Pending', amount: 100, reversals: [{ reason: 'Cheque bounced', bankName: 'Meezan' }], timeline: [{ id: 't1', event: 'payment-reversed', label: 'Changed to pending: PKR 100 reversed from Meezan. Reason: Cheque bounced', actor: 'Sana' }] })
  const invoice = (await call('client@example.test')).body.records.find((record) => record.id === 'inv-1')
  assert.equal(invoice.data.reversals, undefined)
  assert.equal(JSON.stringify(invoice).includes('Cheque bounced'), false)
  assert.equal(JSON.stringify(invoice).includes('Meezan'), false)
  await call('owner@example.test', { action: 'member', email: 'designer@example.test', role: 'designer', clients: ['client-a'] })
  activate('designer@example.test')
  assert.equal((await call('designer@example.test')).body.records.find((record) => record.id === 'client-a').data.cplTarget, undefined)
  db.sql.close()
})

test('finance edits: expenses, payments, bank entries and invoice banks keep every balance in sync', async () => {
  const { db, call, addRecord } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('bank-1', 'bank', '', { status: 'Active', currency: 'PKR', amount: '10000' })
  addRecord('bank-2', 'bank', '', { status: 'Active', currency: 'PKR', amount: '0' })
  addRecord('client-b', 'client', '', { status: 'Active' })
  const balance = (bank) => db.sql.prepare("SELECT COALESCE(SUM(CASE WHEN direction='credit' THEN amount_cents ELSE -amount_cents END),0) AS c FROM finance_transactions WHERE bank=?").get(bank).c / 100
  const rec = (id) => { const row = db.sql.prepare('SELECT * FROM records WHERE id=?').get(id); return { ...row, data: JSON.parse(row.data) } }
  const owner = (body) => call('owner@example.test', body)

  // Expense edit: amount and bank change move the money; own amount counts as available.
  const exp = await owner({ kind: 'expense', name: 'Canva', data: { status: 'Recorded', bank: 'bank-1', date: '2026-12-01', amount: '9000', currency: 'PKR', category: 'Software' } })
  assert.equal(balance('bank-1'), -9000)
  let r = rec(exp.body.id)
  const edited = await owner({ id: r.id, version: r.version, kind: 'expense', name: 'Canva Pro', data: { ...r.data, amount: '9500' } })
  assert.equal(edited.status, 200, JSON.stringify(edited.body))
  assert.equal(balance('bank-1'), -9500)
  r = rec(r.id); assert.match(r.data.edits[0].changes.join(), /Amount 9000 → 9500/)
  const tooMuch = await owner({ id: r.id, version: r.version, kind: 'expense', name: 'Canva Pro', data: { ...r.data, amount: '10500' } })
  assert.equal(tooMuch.status, 400); assert.match(tooMuch.body.error, /Available for this expense: PKR 10,000/)

  // Payment on an invoice: edit amount, invoice history notes it; delete restores everything.
  const inv = await owner({ kind: 'invoice', name: 'Retainer', client: 'client-a', data: { status: 'Pending', bank: 'bank-1', currency: 'PKR', amount: '20000', date: '2026-12-01', due: '2026-12-10', items: [{ description: 'Retainer', qty: 1, rate: 20000 }] } })
  assert.equal(inv.status, 200, JSON.stringify(inv.body))
  const pay = await owner({ kind: 'payment', name: 'Payment', data: { status: 'Received', invoice: inv.body.id, bank: 'bank-1', date: '2026-12-05', amount: '15000', currency: 'PKR', method: 'Bank transfer' } })
  assert.equal(pay.status, 200, JSON.stringify(pay.body))
  assert.equal(balance('bank-1'), 5500)
  let p = rec(pay.body.id)
  const payEdit = await owner({ id: p.id, version: p.version, kind: 'payment', name: 'Payment', data: { ...p.data, amount: '12000', reference: 'TX-9' } })
  assert.equal(payEdit.status, 200, JSON.stringify(payEdit.body))
  assert.equal(balance('bank-1'), 2500)
  assert.match(JSON.stringify(rec(inv.body.id).data.timeline), /Payment edited: Amount 15000 → 12000/)
  p = rec(p.id)
  assert.equal((await owner({ id: p.id, version: p.version, kind: 'payment', name: 'Payment', data: { ...p.data, invoice: '' } })).status, 400, 'invoice link stays')

  // Moving the invoice to another bank moves its payments with it (bank-1 keeps PKR 500 incl. its PKR 10,000 opening balance).
  let i = rec(inv.body.id)
  assert.equal((await owner({ id: i.id, version: i.version, kind: 'invoice', name: i.name, client: 'client-a', data: { ...i.data, bank: 'bank-2' } })).status, 200)
  assert.equal(balance('bank-2'), 12000); assert.equal(balance('bank-1'), -9500)
  assert.equal(rec(p.id).data.bank, 'bank-2')
  i = rec(inv.body.id)
  assert.match(String((await owner({ id: i.id, version: i.version, kind: 'invoice', name: i.name, client: 'client-b', data: { ...i.data } })).body.error), /cannot change/)

  // Manual bank entry: edit and delete; entries from expenses are edited from the expense.
  const deposit = await owner({ action: 'bankEntry', bank: 'bank-1', direction: 'credit', amount: 20000, date: '2026-12-06', reason: 'Owner deposit' })
  const entryEdit = await owner({ action: 'editBankEntry', entry: deposit.body.id, bank: 'bank-1', direction: 'credit', amount: 25000, date: '2026-12-06', reason: 'Owner deposit (corrected)' })
  assert.equal(entryEdit.status, 200, JSON.stringify(entryEdit.body)); assert.equal(balance('bank-1'), 15500)
  const expenseEntry = db.sql.prepare("SELECT id FROM finance_transactions WHERE source_kind='expense'").get().id
  assert.equal((await owner({ action: 'editBankEntry', entry: expenseEntry, amount: 1, date: '2026-12-06', reason: 'x' })).status, 400)
  const debit = await owner({ action: 'bankEntry', bank: 'bank-1', direction: 'debit', amount: 20000, date: '2026-12-07', reason: 'Transfer out' })
  assert.equal(debit.status, 200, JSON.stringify(debit.body))
  assert.equal((await owner({ action: 'deleteBankEntry', entry: deposit.body.id })).status, 400, 'would leave bank-1 negative')
  assert.equal((await owner({ action: 'deleteBankEntry', entry: debit.body.id })).status, 200); assert.equal(balance('bank-1'), 15500)

  p = rec(p.id)
  assert.equal((await owner({ action: 'deleteRecord', id: p.id, version: p.version })).status, 200)
  assert.equal(balance('bank-2'), 0)
  assert.match(JSON.stringify(rec(inv.body.id).data.timeline), /deleted/)
  db.sql.close()
})

test("team members see only their own tasks, never a colleague's or an admin's", async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  for (const email of ['areeb@example.test', 'kamran@example.test']) {
    await call('owner@example.test', { action: 'member', email, role: email.startsWith('areeb') ? 'team' : 'designer', clients: ['client-a'] })
    activate(email)
  }
  addRecord('task-areeb', 'task', 'client-a', { status: 'Pending' }, 'areeb@example.test')
  addRecord('task-kamran', 'task', 'client-a', { status: 'Pending' }, 'kamran@example.test')
  addRecord('task-owner', 'task', 'client-a', { status: 'Pending' }, 'owner@example.test')
  const tasks = async (email) => (await call(email)).body.records.filter((record) => record.kind === 'task').map((record) => record.id).sort()
  assert.deepEqual(await tasks('areeb@example.test'), ['task-areeb'])
  assert.deepEqual(await tasks('kamran@example.test'), ['task-kamran'])
  assert.deepEqual(await tasks('owner@example.test'), ['task-areeb', 'task-kamran', 'task-owner'])
  assert.deepEqual(await tasks('client@example.test'), ['task-areeb', 'task-kamran', 'task-owner'], 'client still sees all work on their account')
  // A colleague's task can't be opened, edited or messaged by id either.
  const version = db.sql.prepare('SELECT version FROM records WHERE id=?').get('task-kamran').version
  assert.equal((await call('areeb@example.test', { id: 'task-kamran', version, kind: 'task', name: 'x', client: 'client-a', data: { status: 'Done' } })).status, 404)
  assert.equal((await call('areeb@example.test', null, '?task=task-kamran')).status, 404)
  db.sql.close()
})

test('co-assignees: shared tasks, privacy, files, time logs, access loss and lead promotion', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  for (const [email, role] of [['areeb@example.test', 'team'], ['kamran@example.test', 'designer'], ['sara@example.test', 'video_editor']]) {
    await call('owner@example.test', { action: 'member', email, role, clients: email.startsWith('sara') ? [] : ['client-a'] })
    activate(email)
  }
  // Sara is not on the client, so she cannot be added.
  const refused = await call('owner@example.test', { kind: 'task', name: 'Reel', client: 'client-a', assignee: 'areeb@example.test', coAssignees: ['sara@example.test'], data: { status: 'Pending' } })
  assert.equal(refused.status, 400); assert.match(refused.body.error, /not assigned to this client/)
  const created = await call('owner@example.test', { kind: 'task', name: 'Reel', client: 'client-a', assignee: 'areeb@example.test', coAssignees: ['kamran@example.test', 'areeb@example.test', 'KAMRAN@example.test'], data: { status: 'Pending' } })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const row = () => { const r = db.sql.prepare('SELECT * FROM records WHERE id=?').get(created.body.id); return { ...r, data: JSON.parse(r.data) } }
  assert.deepEqual(row().data.coAssignees, ['kamran@example.test'], 'lead and duplicates removed')

  // Both people see it; Kamran sees Areeb only by name, never his email.
  const view = async (email) => (await call(email)).body.records.find((r) => r.id === created.body.id)
  const forKamran = await view('kamran@example.test')
  assert.ok(forKamran); assert.equal(forKamran.assignee, ''); assert.equal(forKamran.workerName, 'Areeb')
  assert.deepEqual(forKamran.data.coAssignees, ['kamran@example.test']); assert.deepEqual(forKamran.data.coAssigneeNames, ['Kamran'])
  assert.ok(await view('areeb@example.test'))
  const forClient = await view('client@example.test')
  assert.deepEqual(forClient.data.coAssignees, []); assert.deepEqual(forClient.data.coAssigneeNames, ['Kamran'])

  // A co-assignee can log time and move the task forward.
  assert.equal((await call('kamran@example.test', { action: 'logTime', id: created.body.id, minutes: 30, note: 'Edit' })).status, 200)
  let task = row()
  assert.equal((await call('kamran@example.test', { id: task.id, version: task.version, kind: 'task', name: 'ignored', data: { ...task.data, status: 'In progress', coAssignees: [] } })).status, 200)
  assert.equal(row().data.status, 'In progress'); assert.deepEqual(row().data.coAssignees, ['kamran@example.test'], 'team edits cannot change the team')

  // Admin reassigning the lead keeps co-assignees; a save without coAssignees keeps them.
  task = row()
  assert.equal((await call('owner@example.test', { id: task.id, version: task.version, kind: 'task', name: 'Reel', client: 'client-a', assignee: 'owner@example.test', data: task.data })).status, 200)
  assert.equal(row().assignee, 'owner@example.test'); assert.deepEqual(row().data.coAssignees, ['kamran@example.test'])
  assert.equal(await view('areeb@example.test'), undefined, 'Areeb is no longer on it')
  task = row()
  assert.equal((await call('owner@example.test', { id: task.id, version: task.version, kind: 'task', name: 'Reel', client: 'client-a', assignee: 'areeb@example.test', coAssignees: ['kamran@example.test'], data: task.data })).status, 200)

  // Removing the lead from the client promotes the co-assignee instead of unassigning.
  const removed = await call('owner@example.test', { action: 'member', email: 'areeb@example.test', role: 'team', clients: [] })
  assert.equal(removed.status, 200)
  assert.equal(row().assignee, 'kamran@example.test'); assert.equal(row().data.coAssignees.length, 0); assert.equal(row().data.unassignedReason, undefined)

  // Removing a co-assignee drops just them.
  await call('owner@example.test', { action: 'member', email: 'areeb@example.test', role: 'team', clients: ['client-a'] })
  task = row()
  await call('owner@example.test', { id: task.id, version: task.version, kind: 'task', name: 'Reel', client: 'client-a', assignee: 'kamran@example.test', coAssignees: ['areeb@example.test'], data: task.data })
  await call('owner@example.test', { action: 'member', email: 'areeb@example.test', role: 'team', clients: [] })
  assert.equal(row().assignee, 'kamran@example.test'); assert.deepEqual(row().data.coAssignees, [])
  db.sql.close()
})

test('task delete: admins any task; creators their own unfinished task; others never', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  await call('owner@example.test', { action: 'member', email: 'areeb@example.test', role: 'team', clients: ['client-a'] })
  activate('areeb@example.test')
  const v = (id) => db.sql.prepare('SELECT version FROM records WHERE id=?').get(id)?.version
  const mine = await call('areeb@example.test', { kind: 'task', name: 'My mistake', client: 'client-a', data: { status: 'Pending' } })
  assert.equal(mine.status, 200, JSON.stringify(mine.body))
  const fromAdmin = await call('owner@example.test', { kind: 'task', name: 'Admin task', client: 'client-a', assignee: 'areeb@example.test', data: { status: 'Pending' } })
  assert.equal((await call('areeb@example.test', { action: 'deleteRecord', id: fromAdmin.body.id, version: v(fromAdmin.body.id) })).status, 403)
  assert.equal((await call('areeb@example.test', { action: 'deleteRecord', id: mine.body.id, version: v(mine.body.id) })).status, 200)
  assert.equal(v(mine.body.id), undefined)
  assert.equal((await call('owner@example.test', { action: 'deleteRecord', id: fromAdmin.body.id, version: v(fromAdmin.body.id) })).status, 200)
  db.sql.close()
})

test('internal-only tasks stay hidden from the client; clients never receive team emails on tasks', async () => {
  const { db, call, addRecord, activate } = createWorkspace()
  addRecord('client-a', 'client', '', { status: 'Active' })
  activate('client@example.test')
  await call('owner@example.test', { action: 'member', email: 'staff@example.test', role: 'team', clients: ['client-a'] })
  activate('staff@example.test')
  const created = await call('owner@example.test', { kind: 'task', name: 'Internal QA', client: 'client-a', assignee: 'staff@example.test', data: { status: 'Pending', visibility: 'internal' } })
  assert.equal(created.status, 200)
  const shared = await call('staff@example.test', { kind: 'task', name: 'Shared work', client: 'client-a', assignee: 'staff@example.test', data: { status: 'Pending' } })
  assert.equal(shared.status, 200)
  const client = await call('client@example.test')
  const names = client.body.records.filter((r) => r.kind === 'task').map((r) => r.name)
  assert.deepEqual(names, ['Shared work'])
  const sharedTask = client.body.records.find((r) => r.name === 'Shared work')
  assert.equal(JSON.stringify(sharedTask).includes('staff@example.test'), false)
  assert.equal(sharedTask.data.createdBy, undefined)
  const staff = await call('staff@example.test')
  const internal = staff.body.records.find((r) => r.name === 'Internal QA')
  assert.equal(internal.data.visibility, 'internal')
  // Editing the task without sending visibility keeps it internal; the admin can share it again.
  const row = db.sql.prepare('SELECT version,data FROM records WHERE id=?').get(created.body.id)
  const saved = await call('owner@example.test', { id: created.body.id, version: row.version, kind: 'task', name: 'Internal QA', client: 'client-a', assignee: 'staff@example.test', data: { status: 'In progress' } })
  assert.equal(saved.status, 200)
  assert.equal(JSON.parse(db.sql.prepare('SELECT data FROM records WHERE id=?').get(created.body.id).data).visibility, 'internal')
  const again = db.sql.prepare('SELECT version FROM records WHERE id=?').get(created.body.id)
  await call('owner@example.test', { id: created.body.id, version: again.version, kind: 'task', name: 'Internal QA', client: 'client-a', assignee: 'staff@example.test', data: { status: 'In progress', visibility: '' } })
  assert.equal((await call('client@example.test')).body.records.filter((r) => r.kind === 'task').length, 2)
})

test('members list flags accounts without a password; linked campaigns refuse manual snapshots', async () => {
  const { db, call, addRecord } = createWorkspace()
  await call('owner@example.test', { action: 'member', email: 'nopass@example.test', role: 'team' })
  await call('owner@example.test', { action: 'member', email: 'withpass@example.test', role: 'team', password: 'Growiz2026pass' })
  const members = (await call('owner@example.test')).body.members
  assert.equal(Number(members.find((m) => m.email === 'nopass@example.test').hasPassword), 0)
  assert.equal(Number(members.find((m) => m.email === 'withpass@example.test').hasPassword), 1)
  addRecord('client-a', 'client', '', { status: 'Active' })
  addRecord('camp-linked', 'campaign', 'client-a', { status: 'Active', metaCampaignId: '123' })
  addRecord('camp-manual', 'campaign', 'client-a', { status: 'Active' })
  const body = { action: 'saveCampaignSnapshot', version: 1, week: '2026-12-07', impressions: 10, clicks: 1, results: 1, spend: 5 }
  assert.equal((await call('owner@example.test', { ...body, id: 'camp-linked' })).status, 409)
  assert.equal((await call('owner@example.test', { ...body, id: 'camp-manual' })).status, 200)
  void db
})
