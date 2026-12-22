import test from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@libsql/client'
import { initializeSchema } from './schema-init.mjs'

test('schema initialization upgrades a fresh database and skips migrations once versioned', async t => {
  const client = createClient({url:'file::memory:'})
  t.after(() => client.close())
  await initializeSchema(client)
  const version = await client.execute('SELECT version FROM growiz_schema_version WHERE id=1')
  assert.equal(version.rows[0].version, 11)
  const tables = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('members','workspace_login_attempts','upload_authorizations')")
  assert.equal(tables.rows.length, 3)
  await initializeSchema(client)
  assert.equal((await client.execute('SELECT version FROM growiz_schema_version WHERE id=1')).rows[0].version, 11)
  const added = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('password_resets','audit_log','client_leads','lead_sources')")
  assert.equal(added.rows.length, 4)
})
