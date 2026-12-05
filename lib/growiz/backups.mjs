import { randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { csrfDenial } from './csrf.mjs'
import { authorizeFileRequest } from './file-access.mjs'

const tables = ['records','members','finance_transactions','meetings','task_messages','task_reads','notification_preferences','notification_reads','notification_email_deliveries','client_team_assignments','workspace_settings','member_appearance']
const sensitive = /password|passwd|digest|salt|token|secret|lockout|until_ms|attempts/i
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const q = (db, sql, ...args) => db.prepare(sql).bind(...args)
const result = (value, status = 200) => Response.json(value, { status, headers })

export async function backupAccess(request, getDatabase, requireOrigin = false) {
  if (requireOrigin && csrfDenial(request.headers, request.url, { navigation: request.method === 'GET' })) return { response: result({ error: 'Request denied.' }, 403) }
  const context = await authorizeFileRequest(request, getDatabase)
  if (!context) return { response: result({ error: 'Sign in to your workspace.' }, 401) }
  if (!['owner','admin'].includes(context.user.role)) return { response: result({ error: 'Owner or administrator access required.' }, 403) }
  return context
}

export async function exportWorkspace(db) {
  const data = {}
  const tx = db.client ? await db.client.transaction('read') : null
  try {
    for (const table of tables) {
      const columns = tx ? (await tx.execute(`PRAGMA table_info(${table})`)).rows : (await q(db, `PRAGMA table_info(${table})`).all()).results
      const safe = columns.map(column => String(column.name)).filter(name => !sensitive.test(name) && /^[a-z_][a-z0-9_]*$/i.test(name))
      if (!safe.length) continue
      const sql = `SELECT ${safe.map(name => `"${name}"`).join(',')} FROM "${table}"`
      data[table] = tx ? (await tx.execute(sql)).rows.map(row => ({ ...row })) : (await q(db, sql).all()).results
    }
    if (tx) await tx.commit()
    return { format: 'growiz-crm-backup', version: 1, exported_at: new Date().toISOString(), tables: data }
  } catch (error) {
    if (tx) await tx.rollback()
    throw error
  } finally { tx?.close() }
}

export async function pruneBackups(db, deleteBlob) {
  const old = (await q(db, "SELECT id,blob_pathname FROM backup_runs WHERE status='completed' ORDER BY created_at DESC,id DESC LIMIT -1 OFFSET 3").all()).results
  for (const row of old) {
    try {
      if (row.blob_pathname) await deleteBlob(row.blob_pathname)
      await q(db, "DELETE FROM backup_runs WHERE id=? AND status='completed'", row.id).run()
    } catch (error) { console.error('[Growiz CRM] Backup retention failed.', error) }
  }
  await q(db, "DELETE FROM backup_runs WHERE status='failed' AND id NOT IN (SELECT id FROM backup_runs WHERE status='failed' ORDER BY created_at DESC,id DESC LIMIT 3)").run()
}

export async function createBackup(db, { trigger, createdBy = null, putBlob, deleteBlob, now = Date.now() }) {
  if (!['auto','manual'].includes(trigger)) throw new TypeError('Invalid backup trigger')
  const day = new Date(now).toISOString().slice(0, 10)
  await q(db, "UPDATE backup_runs SET status='failed',error='Backup timed out.' WHERE status='running' AND created_at<?", now - 10 * 60 * 1000).run()
  const id = randomUUID()
  const claim = await q(db, `INSERT OR IGNORE INTO backup_runs(id,created_at,status,"trigger",created_by)
    SELECT ?,?,'running',?,? WHERE NOT EXISTS (SELECT 1 FROM backup_runs WHERE status='running')
    AND (?<>'manual' OR NOT EXISTS (SELECT 1 FROM backup_runs WHERE "trigger"='manual' AND created_at>?))
    AND (?<>'auto' OR NOT EXISTS (SELECT 1 FROM backup_daily_history WHERE day=?))`, id, now, trigger, createdBy, trigger, now - 60000, trigger, day).run()
  if (!claim.meta.changes) {
    if (trigger === 'auto' && await q(db, 'SELECT day FROM backup_daily_history WHERE day=?', day).first()) return { skipped: true }
    return { busy: true }
  }
  let blob
  try {
    const content = gzipSync(Buffer.from(JSON.stringify(await exportWorkspace(db))))
    const stamp = new Date(now).toISOString().slice(0,16).replace('T','-').replace(':','')
    blob = await putBlob(`backups/growiz-backup-${stamp}.json.gz`, content, { access: 'private', addRandomSuffix: true, contentType: 'application/gzip' })
    const writes = [q(db, "UPDATE backup_runs SET status='completed',size_bytes=?,blob_pathname=? WHERE id=? AND status='running'", content.byteLength, blob.pathname, id)]
    if (trigger === 'auto') writes.push(q(db, "INSERT OR IGNORE INTO backup_daily_history(day) SELECT ? WHERE EXISTS(SELECT 1 FROM backup_runs WHERE id=? AND status='completed')", day, id))
    await db.batch(writes)
    if (!await q(db, "SELECT id FROM backup_runs WHERE id=? AND status='completed'", id).first()) throw new Error('Backup lease expired before completion.')
  } catch (error) {
    console.error('[Growiz CRM] Backup failed.', error)
    if (blob?.pathname) try { await deleteBlob(blob.pathname) } catch (cleanupError) { console.error('[Growiz CRM] Backup cleanup failed.', cleanupError) }
    await q(db, "UPDATE backup_runs SET status='failed',error='Backup failed.' WHERE id=? AND status='running'", id).run()
    await q(db, "DELETE FROM backup_runs WHERE status='failed' AND id NOT IN (SELECT id FROM backup_runs WHERE status='failed' ORDER BY created_at DESC,id DESC LIMIT 3)").run()
    return { failed: true }
  }
  await pruneBackups(db, deleteBlob)
  return { id, completed: true }
}

export async function listBackups(db, now = Date.now()) {
  const rows = (await q(db, `SELECT id,created_at,status,size_bytes,"trigger" FROM backup_runs WHERE status IN ('completed','failed') ORDER BY created_at DESC,id DESC LIMIT 3`).all()).results
  const last = await q(db, "SELECT created_at FROM backup_runs WHERE status='completed' ORDER BY created_at DESC LIMIT 1").first()
  const next = new Date(now); next.setUTCHours(2,0,0,0); if (next.getTime() <= now) next.setUTCDate(next.getUTCDate()+1)
  return { backups: rows, lastBackup: last?.created_at ?? null, nextBackup: next.toISOString() }
}

export async function backupRequest(request, { getDatabase, putBlob, deleteBlob, getBlob }) {
  try {
    const access = await backupAccess(request, getDatabase, request.method !== 'GET' || new URL(request.url).pathname.endsWith('/download'))
    if (access.response) return access.response
    const { db, user } = access
    if (request.method === 'POST') {
      const run = await createBackup(db, { trigger: 'manual', createdBy: user.email, putBlob, deleteBlob })
      if (run.busy) return result({ error: 'A backup is running or a manual backup was started within the last 60 seconds. Try again shortly.' }, 429)
      if (run.failed) return result({ error: 'The backup could not be created.' }, 500)
      return result(run)
    }
    const match = new URL(request.url).pathname.match(/\/backups\/([^/]+)\/download$/)
    if (!match) return result(await listBackups(db))
    const row = await q(db, "SELECT id,blob_pathname FROM backup_runs WHERE id=? AND status='completed'", match[1]).first()
    if (!row?.blob_pathname) return result({ error: 'Backup unavailable.' }, 404)
    const blob = await getBlob(row.blob_pathname, { access: 'private' })
    if (!blob || blob.statusCode !== 200) return result({ error: 'Backup unavailable.' }, 404)
    await q(db, 'INSERT INTO backup_download_audit(id,backup_id,email,downloaded_at) VALUES(?,?,?,?)', randomUUID(), row.id, user.email, Date.now()).run()
    const filename = String(row.blob_pathname).split('/').pop().replace(/[^a-zA-Z0-9._-]/g, '_')
    return new Response(blob.stream, { headers: { ...headers, 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${filename}"` } })
  } catch (error) {
    console.error('[Growiz CRM] Backup request failed.', error)
    return result({ error: 'The backup request could not be completed.' }, 500)
  }
}
