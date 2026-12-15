// Security regressions: sign-in throttling, password checks, report and file access between clients.
import test from 'node:test'
import assert from 'node:assert/strict'
import { database } from './database.mjs'
import { api } from './api.mjs'
import { checkWorkspacePassword, passwordWrites, verifyWorkspacePassword } from './passwords.mjs'
import { recordForUser } from './file-access.mjs'

const signIn = (q, db, email, password, ip) => checkWorkspacePassword(new Request('https://s.test/login', { headers: { 'x-forwarded-for': ip } }), q, db, { email }, 'vercel:' + email, { action: 'unlock', password })

test('password check: right password passes, wrong or different-length digests fail', async () => {
  const db = database(':memory:'); const q = (sql, ...a) => db.prepare(sql).bind(...a)
  db.sql.prepare("INSERT INTO members(email,uid,role,client,active) VALUES('a@s.test','a','team','',1)").run()
  await db.batch(await passwordWrites(q, 'a@s.test', 'Right2026pass'))
  const row = db.sql.prepare('SELECT salt,digest,iterations FROM workspace_passwords').get()
  assert.equal(await verifyWorkspacePassword('Right2026pass', row.salt, row.digest, row.iterations), true)
  assert.equal(await verifyWorkspacePassword('Wrong2026pass', row.salt, row.digest, row.iterations), false)
  assert.equal(await verifyWorkspacePassword('Right2026pass', row.salt, row.digest.slice(2), row.iterations), false)
})

test('one connection cannot spray passwords across many accounts, but normal sign-ins still work', async () => {
  const db = database(':memory:'); const q = (sql, ...a) => db.prepare(sql).bind(...a)
  for (let i = 0; i < 70; i++) {
    db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run(`u${i}@s.test`, `u${i}`, 'team', '')
    await db.batch(await passwordWrites(q, `u${i}@s.test`, 'Real2026pass' + i))
  }
  // A real person signs in normally from the office connection.
  assert.ok((await signIn(q, db, 'u0@s.test', 'Real2026pass0', '198.51.100.7')).headers.get('Set-Cookie'))
  // An attacker on another connection tries one password against every account.
  let blocked = 0
  for (let i = 1; i < 70; i++) if ((await signIn(q, db, `u${i}@s.test`, 'Guess2026pass', '203.0.113.66')).status === 429) blocked++
  assert.ok(blocked >= 8, `spraying must be stopped (blocked ${blocked})`)
  // The office connection is unaffected.
  assert.ok((await signIn(q, db, 'u1@s.test', 'Real2026pass1', '198.51.100.7')).headers.get('Set-Cookie'))
})

async function twoClients() {
  const db = database(':memory:'); const env = { DB: db, OWNER_EMAIL: 'owner@s.test' }
  const call = async (u, b) => { const r = await api(new Request('https://s.test/api', { method: 'POST', headers: { Origin: 'https://s.test', 'oai-authenticated-user-id': u, 'oai-authenticated-user-email': u + '@s.test' }, body: JSON.stringify(b) }), env); return { status: r.status, text: await r.text() } }
  const a = JSON.parse((await call('owner', { kind: 'client', name: 'Alpha', data: { status: 'Active' } })).text).id
  const z = JSON.parse((await call('owner', { kind: 'client', name: 'Zeta', data: { status: 'Active' } })).text).id
  await call('owner', { action: 'member', email: 'alice@s.test', role: 'client', client: a })
  return { db, call, a, z }
}

test('a client cannot open another client\'s monthly report by its id', async () => {
  const { db, call, z } = await twoClients()
  db.sql.prepare('INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,?,?,?,?,?,1)').run('z-report', 'report', 'Zeta report', z, '', JSON.stringify({ status: 'Sent', month: '2026-11', sentAt: Date.now(), metrics: {}, overrides: {} }))
  const r = await call('alice', { action: 'reportGet', id: 'z-report' })
  assert.equal(r.status, 404)
  assert.ok(!r.text.includes('Zeta'))
})

test('client viewers can open their files but never upload; other clients get nothing', async () => {
  const { db, a, z } = await twoClients()
  db.sql.prepare("INSERT INTO members(email,uid,role,client,active) VALUES('view@s.test','view','client',?,1)").run(a)
  db.sql.prepare("INSERT INTO client_staff(email,client,added_by,created_at,role) VALUES('view@s.test',?,'alice@s.test',0,'viewer')").run(a)
  for (const [id, client] of [['a-task', a], ['z-task', z]]) db.sql.prepare("INSERT INTO records(id,kind,name,client,assignee,data,version) VALUES(?,'task','t',?,'x@s.test','{}',1)").run(id, client)
  const viewer = { email: 'view@s.test', role: 'client', client: a }
  assert.ok(await recordForUser(db, viewer, 'a-task', 'task'))
  assert.equal(await recordForUser(db, viewer, 'a-task', 'task', { write: true }), null)
  assert.equal(await recordForUser(db, { email: 'alice@s.test', role: 'client', client: a }, 'z-task', 'task'), null)
  assert.ok(await recordForUser(db, { email: 'alice@s.test', role: 'client', client: a }, 'a-task', 'task', { write: true }))
})
