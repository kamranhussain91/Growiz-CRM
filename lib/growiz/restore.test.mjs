import test from 'node:test'
import assert from 'node:assert/strict'
import { database } from './database.mjs'
import { exportWorkspace, restoreWorkspace } from './backups.mjs'

test('restore puts business data back and never touches logins or passwords', async () => {
  const db = database(':memory:')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('owner@example.test', 'owner', 'owner', '')
  db.sql.prepare('INSERT INTO workspace_passwords(email,salt,digest) VALUES(?,?,?)').run('owner@example.test', 'new-salt', 'new-digest')
  const add = (id, kind, client = '') => db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)').run(id, kind, id, client, '', '{"status":"Active"}')
  add('client-a', 'client'); add('task-a', 'task', 'client-a')
  db.sql.prepare('INSERT INTO task_messages(id,task,author,role,body,created,visibility) VALUES(?,?,?,?,?,?,?)').run('m1', 'task-a', 'owner@example.test', 'owner', 'hello', 1, 'client')
  const backup = JSON.parse(JSON.stringify(await exportWorkspace(db)))
  assert.equal(JSON.stringify(backup).includes('new-digest'), false, 'backups never contain passwords')

  // Mistakes after the backup: a task deleted, junk added.
  db.sql.prepare('DELETE FROM task_messages').run(); db.sql.prepare("DELETE FROM records WHERE id='task-a'").run(); add('junk', 'lead')
  let safety = 0
  await assert.rejects(restoreWorkspace(db, { format: 'other' }), /not a Growiz CRM backup/)
  await assert.rejects(restoreWorkspace(db, backup, { safetyBackup: async () => ({ busy: true }) }), /safety backup/)
  assert.ok(db.sql.prepare("SELECT 1 FROM records WHERE id='junk'").get(), 'nothing changes when the safety backup fails')
  const counts = await restoreWorkspace(db, backup, { safetyBackup: async () => { safety++; return { completed: true } } })
  assert.equal(safety, 1)
  assert.equal(counts.records, 2)
  assert.deepEqual(db.sql.prepare('SELECT id FROM records ORDER BY id').all().map((row) => row.id), ['client-a', 'task-a'])
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM task_messages').get().n, 1)
  assert.equal(db.sql.prepare('SELECT digest FROM workspace_passwords WHERE email=?').get('owner@example.test').digest, 'new-digest', 'current password kept')
  db.sql.close()
})
