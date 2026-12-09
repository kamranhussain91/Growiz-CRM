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
