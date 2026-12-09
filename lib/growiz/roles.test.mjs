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
  async function call(email, body) {
    const headers = new Headers({ Origin: 'https://crm.example.test', 'oai-authenticated-user-email': email, 'oai-authenticated-user-id': email.split('@')[0] })
    const response = await api(new Request('https://crm.example.test/api', { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }), env)
    return { status: response.status, body: await response.json() }
  }
  function addRecord(id, kind, client, data = {}, assignee = '') {
    db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)').run(id, kind, id, client, assignee, JSON.stringify(data))
  }
  function activate(email) {
    db.sql.prepare('UPDATE members SET uid=? WHERE email=?').run(email.split('@')[0], email)
  }
  return { db, call, addRecord, activate }
}

test('team role helper covers team, designer and video editor only', () => {
  assert.deepEqual(teamRoles, ['team', 'designer', 'video_editor'])
  for (const role of ['team', 'designer', 'video_editor']) assert.equal(isTeamRole(role), true)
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
    assert.deepEqual(ids, ['client-a', 'task-a'])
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
    assert.equal(ids.includes('task-admin'), true, email)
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
