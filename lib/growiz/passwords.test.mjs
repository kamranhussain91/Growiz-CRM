import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, webcrypto } from 'node:crypto'
import { database } from './database.mjs'
import { checkWorkspacePassword, CURRENT_PASSWORD_ITERATIONS, LEGACY_PASSWORD_ITERATIONS, passwordWrites, verifyWorkspacePassword } from './passwords.mjs'

const encoder = new TextEncoder()
const hex = (bytes) => Array.from(new Uint8Array(bytes), (value) => value.toString(16).padStart(2, '0')).join('')

async function digestAtIterations(password, salt, iterations) {
  const key = await webcrypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  return hex(await webcrypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations }, key, 256))
}

test('new workspace passwords use 600000 PBKDF2 iterations', async () => {
  const db = database(':memory:')
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run('member@example.test', 'member', 'team', '')
  const query = (sql, ...args) => db.prepare(sql).bind(...args)
  await db.batch(await passwordWrites(query, 'member@example.test', 'GrowizPassword2026!'))
  const stored = db.sql.prepare('SELECT salt,digest,iterations FROM workspace_passwords WHERE email=?').get('member@example.test')
  assert.equal(stored.iterations, CURRENT_PASSWORD_ITERATIONS)
  assert.equal(await verifyWorkspacePassword('GrowizPassword2026!', stored.salt, stored.digest), true)
  db.sql.close()
})

test('successful login rehashes a legacy digest without revoking existing sessions', async () => {
  const db = database(':memory:')
  const email = 'legacy@example.test'
  const password = 'LegacyPassword2026!'
  const salt = 'legacy-salt-value'
  const digest = await digestAtIterations(password, salt, LEGACY_PASSWORD_ITERATIONS)
  db.sql.prepare('INSERT INTO members(email,uid,role,client,active) VALUES(?,?,?,?,1)').run(email, 'legacy-user', 'team', '')
  db.sql.prepare('INSERT INTO workspace_passwords(email,salt,digest,iterations) VALUES(?,?,?,?)').run(email, salt, digest, LEGACY_PASSWORD_ITERATIONS)
  db.sql.prepare('INSERT INTO workspace_sessions(token,uid,email,expires) VALUES(?,?,?,?)')
    .run(createHash('sha256').update('existing-session-token').digest('hex'), 'legacy-user', email, Date.now() + 60_000)
  const query = (sql, ...args) => db.prepare(sql).bind(...args)

  const response = await checkWorkspacePassword(
    new Request('https://crm.test/api?route=crm', { method: 'POST' }),
    query,
    db,
    { email },
    'legacy-user',
    { action: 'unlock', password },
  )

  assert.equal(response.status, 200)
  const upgraded = db.sql.prepare('SELECT salt,digest,iterations FROM workspace_passwords WHERE email=?').get(email)
  assert.equal(upgraded.iterations, CURRENT_PASSWORD_ITERATIONS)
  assert.notEqual(upgraded.salt, salt)
  assert.equal(await verifyWorkspacePassword(password, upgraded.salt, upgraded.digest, upgraded.iterations), true)
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS count FROM workspace_sessions WHERE email=?').get(email).count, 2)
  assert.match(response.headers.get('Set-Cookie'), /HttpOnly/)
  db.sql.close()
})
