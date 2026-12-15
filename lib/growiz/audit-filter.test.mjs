// Settings → Activity log filters: by people group and by one person, applied on the server.
import assert from 'node:assert/strict'
import test from 'node:test'
import { database } from './database.mjs'
import { api } from './api.mjs'

test('activity log filters by owner, admins, team members, clients and one person', async () => {
  const db = database(':memory:'), env = { DB: db, OWNER_EMAIL: 'owner@s.test' }
  const get = async (u, qs = '') => { const r = await api(new Request('https://s.test/api?scope=audit' + qs, { headers: { 'oai-authenticated-user-id': u, 'oai-authenticated-user-email': u + '@s.test' } }), env); return { status: r.status, data: await r.json() } }
  const ins = db.sql.prepare('INSERT INTO audit_log(id,created_at,actor,actor_name,role,action,kind,record_id,record_name,client_id) VALUES(?,?,?,?,?,?,?,?,?,?)')
  let n = 0
  for (const [actor, role, count] of [['owner@s.test', 'owner', 3], ['adm@s.test', 'admin', 2], ['tm@s.test', 'team', 2], ['dz@s.test', 'designer', 1], ['boss@s.test', 'client', 4], ['boss2@s.test', 'client', 1]])
    for (let i = 0; i < count; i++) ins.run(`a${n}`, 1000 + n++, actor, actor.split('@')[0], role, 'update', 'task', 'r', 'Rec', '')
  db.sql.prepare("INSERT INTO members(email,uid,role,client,active) VALUES('adm@s.test','adm','admin','',1),('tm@s.test','tm','team','',1)").run()
  const roles = async (qs) => (await get('owner', qs)).data.entries.map((e) => e.actor)
  assert.equal((await roles('')).length, 13)
  assert.deepEqual([...new Set(await roles('&group=owner'))], ['owner@s.test'])
  assert.deepEqual([...new Set(await roles('&group=admin'))], ['adm@s.test'])
  assert.deepEqual([...new Set(await roles('&group=team'))].sort(), ['dz@s.test', 'tm@s.test'])
  assert.deepEqual([...new Set(await roles('&group=client'))].sort(), ['boss2@s.test', 'boss@s.test'])
  assert.deepEqual([...new Set(await roles('&actor=boss@s.test'))], ['boss@s.test'])
  assert.equal((await roles('&group=team&actor=boss@s.test')).length, 0) // both filters apply together
  assert.equal((await get('owner')).data.people.length, 6)
  assert.equal((await get('tm')).status, 403) // still owners and admins only
})
