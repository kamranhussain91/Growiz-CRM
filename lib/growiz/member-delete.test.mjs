// Deleting a person from People & Access: access ends, open work returns to admins, history stays.
import assert from 'node:assert/strict'
import test from 'node:test'
import { database } from './database.mjs'
import { api } from './api.mjs'

function setup() {
  const db = database(':memory:'), env = { DB: db, OWNER_EMAIL: 'owner@s.test', localPasswordWrites: async (q, e, p) => [q('INSERT OR REPLACE INTO workspace_passwords(email,salt,digest,iterations) VALUES(?,?,?,1)', e, 's', p)] }
  const call = async (u, b) => { const r = await api(new Request('https://s.test/api', { method: b ? 'POST' : 'GET', headers: { Origin: 'https://s.test', 'oai-authenticated-user-id': u, 'oai-authenticated-user-email': u + '@s.test' }, body: b && JSON.stringify(b) }), env); return { status: r.status, data: await r.json() } }
  return { db, call, ok: async (u, b) => { const r = await call(u, b); assert.equal(r.status, 200, JSON.stringify(b) + ' → ' + JSON.stringify(r.data)); return r.data } }
}

test('owner deletes a team member: access ends, open tasks return to admins, history and email reuse work', async () => {
  const w = setup()
  const client = (await w.ok('owner', { kind: 'client', name: 'Alpha', data: { status: 'Active' } })).id
  for (const [u, role] of [['tm', 'team'], ['dz', 'designer'], ['adm', 'admin']]) await w.ok('owner', { action: 'member', email: `${u}@s.test`, display_name: u, role, password: 'Temp2026pass', ...(role !== 'admin' ? { clients: [client] } : {}) })
  const lead = (await w.ok('owner', { kind: 'task', name: 'Lead task', client, assignee: 'tm@s.test', data: { status: 'In progress', priority: 'Medium', type: 'Task' } })).id
  const shared = (await w.ok('owner', { kind: 'task', name: 'Shared task', client, assignee: 'dz@s.test', coAssignees: ['tm@s.test'], data: { status: 'Pending', priority: 'Medium', type: 'Task' } })).id
  await w.ok('owner', { kind: 'task', name: 'Done task', client, assignee: 'tm@s.test', data: { status: 'Complete', priority: 'Medium', type: 'Task' } })
  await w.ok('tm', { action: 'message', id: lead, messageId: crypto.randomUUID(), text: 'my update', visibility: 'internal' })
  assert.equal((await w.call('tm')).status, 200)

  // Nobody but owner/admin may delete; admins cannot delete admins; nobody deletes the owner or themselves.
  assert.equal((await w.call('tm', { action: 'memberDelete', email: 'dz@s.test' })).status, 403)
  assert.equal((await w.call('adm', { action: 'memberDelete', email: 'owner@s.test' })).status, 403)
  assert.equal((await w.call('owner', { action: 'memberDelete', email: 'owner@s.test' })).status, 400)

  const result = await w.ok('owner', { action: 'memberDelete', email: 'tm@s.test' })
  assert.ok(result.releasedTasks >= 1)
  assert.ok([401, 403].includes((await w.call('tm')).status))
  const state = await w.ok('owner')
  assert.ok(!state.members.some((m) => m.email === 'tm@s.test'))
  const tasks = Object.fromEntries(state.records.filter((r) => r.kind === 'task').map((r) => [r.name, r]))
  assert.equal(tasks['Lead task'].assignee, '')
  assert.deepEqual(tasks['Shared task'].data.coAssignees || [], [])
  assert.equal(tasks['Shared task'].assignee, 'dz@s.test')
  assert.equal(tasks['Done task'].assignee, 'tm@s.test') // completed work keeps who did it
  assert.equal(w.db.sql.prepare("SELECT COUNT(*) n FROM task_messages WHERE author='tm@s.test'").get().n, 1)
  // The email can be added again later.
  await w.ok('owner', { action: 'member', isNew: true, email: 'tm@s.test', role: 'team', password: 'Temp2026pass', clients: [client] })
})

test('admin can delete a client login but not another admin; the owner can', async () => {
  const w = setup()
  const client = (await w.ok('owner', { kind: 'client', name: 'Alpha', data: { status: 'Active' } })).id
  await w.ok('owner', { action: 'member', email: 'adm@s.test', role: 'admin', password: 'Temp2026pass' })
  await w.ok('owner', { action: 'member', email: 'adm2@s.test', role: 'admin', password: 'Temp2026pass' })
  await w.ok('owner', { action: 'member', email: 'boss@s.test', role: 'client', client, password: 'Temp2026pass' })
  await w.ok('boss', { action: 'clientStaffSave', email: 'staff@s.test', name: 'Staff', password: 'Temp2026pass', role: 'viewer' })
  assert.equal((await w.call('adm', { action: 'memberDelete', email: 'adm2@s.test' })).status, 403)
  await w.ok('adm', { action: 'memberDelete', email: 'staff@s.test' })
  assert.equal(w.db.sql.prepare("SELECT COUNT(*) n FROM client_staff WHERE email='staff@s.test'").get().n, 0)
  await w.ok('adm', { action: 'memberDelete', email: 'boss@s.test' })
  assert.ok((await w.ok('owner')).records.some((r) => r.id === client)) // the business itself stays
  await w.ok('owner', { action: 'memberDelete', email: 'adm2@s.test' })
})
