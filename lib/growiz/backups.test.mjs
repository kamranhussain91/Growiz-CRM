import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { database } from './database.mjs'
import { backupRequest, createBackup, exportWorkspace } from './backups.mjs'
import { authorizedCronRequest } from './cron-auth.mjs'
import { api } from './api.mjs'

function setup() {
 const db = database(':memory:')
 const blobs = new Map(), deleted = []
 const putBlob = async (name, content) => { const pathname = name + '-' + blobs.size; blobs.set(pathname, content); return { pathname } }
 const deleteBlob = async pathname => { deleted.push(pathname); blobs.delete(pathname) }
 return { db, blobs, deleted, putBlob, deleteBlob }
}
function member(db, role) {
 const email = role+'@example.test', token = createHash('sha256').update(role).digest('hex')
 db.sql.prepare('INSERT INTO members(email,uid,role,active) VALUES(?,?,?,1)').run(email,role,role)
 db.sql.prepare('INSERT INTO workspace_sessions(token,uid,email,expires) VALUES(?,?,?,?)').run(createHash('sha256').update(token).digest('hex'),role,email,Date.now()+100000)
 return { email, cookie:`__Host-growiz_unlock=${token}` }
}
const now = Date.parse('2026-03-01T02:00:00Z')

test('backup endpoints and settings reject team and client roles', async () => {
 const ctx=setup()
 for (const role of ['team','client']) {
  const user=member(ctx.db,role)
  for(const [method,path] of [['GET','/api/growiz/backups'],['POST','/api/growiz/backups'],['GET','/api/growiz/backups/any/download']]) {
   const response=await backupRequest(new Request('https://crm.example.test'+path,{method,headers:{cookie:user.cookie,origin:'https://crm.example.test'}}),{getDatabase:async()=>ctx.db,...ctx})
   assert.equal(response.status,403)
  }
  for(const method of ['GET','POST']) {
   const response=await api(new Request('https://crm.example.test/api?scope=settings',{method,headers:{origin:'https://crm.example.test','oai-authenticated-user-id':role,'oai-authenticated-user-email':user.email},body:method==='POST'?JSON.stringify({action:'settings',data:{}}):undefined}),{DB:ctx.db,localPasswordWrites:true})
   assert.equal(response.status,403)
  }
 }
 ctx.db.sql.close()
})

test('manual rate limit and automatic runs share retention; cron stays idempotent after pruning', async () => {
 const ctx=setup()
 const run=(trigger,time)=>createBackup(ctx.db,{trigger,createdBy:'owner@example.test',putBlob:ctx.putBlob,deleteBlob:ctx.deleteBlob,now:time})
 assert.equal((await run('manual',now)).completed,true)
 assert.equal((await run('manual',now+1000)).busy,true)
 assert.equal((await run('auto',now+2000)).completed,true)
 assert.equal((await run('auto',now+3000)).skipped,true)
 for(let i=1;i<=4;i++) assert.equal((await run('manual',now+i*61000)).completed,true)
 assert.equal(ctx.db.sql.prepare("SELECT count(*) AS n FROM backup_runs WHERE status='completed'").get().n,3)
 assert.equal(ctx.blobs.size,3)
 assert.equal(ctx.deleted.length,3)
 assert.equal((await run('auto',now+6*61000)).skipped,true)
 ctx.db.sql.close()
})

test('failures do not remove completed backups and failed runs are capped', async () => {
 const ctx=setup()
 await createBackup(ctx.db,{trigger:'auto',putBlob:ctx.putBlob,deleteBlob:ctx.deleteBlob,now})
 const fail=async()=>{ throw new Error('test failure') }
 for(let i=1;i<=4;i++) assert.equal((await createBackup(ctx.db,{trigger:'manual',putBlob:fail,deleteBlob:ctx.deleteBlob,now:now+i*61000})).failed,true)
 assert.equal(ctx.db.sql.prepare("SELECT count(*) AS n FROM backup_runs WHERE status='completed'").get().n,1)
 assert.equal(ctx.db.sql.prepare("SELECT count(*) AS n FROM backup_runs WHERE status='failed'").get().n,3)
 assert.equal(ctx.blobs.size,1)
 ctx.db.sql.close()
})

test('export excludes sessions, invites, credentials and lockout information', async () => {
 const ctx=setup(); member(ctx.db,'owner')
 ctx.db.sql.prepare('INSERT INTO workspace_passwords(email,salt,digest,iterations,attempts,until_ms) VALUES(?,?,?,?,?,?)').run('owner@example.test','saltsecret','digestsecret',1,1,1)
 const output=await exportWorkspace(ctx.db)
 assert.ok(output.tables.members)
 for(const table of ['workspace_sessions','workspace_invites','workspace_passwords','workspace_login_attempts','upload_authorizations']) assert.equal(output.tables[table],undefined)
 const run=await createBackup(ctx.db,{trigger:'auto',putBlob:ctx.putBlob,deleteBlob:ctx.deleteBlob,now})
 assert.equal(run.completed,true)
 const serialized=gunzipSync([...ctx.blobs.values()][0]).toString()
 assert.equal(serialized.includes('digestsecret'),false)
 assert.equal(serialized.includes('saltsecret'),false)
 assert.equal(serialized.includes('workspace_sessions'),false)
 ctx.db.sql.close()
})

test('backup cron secret fails closed and uses matching bearer', () => {
 const request=new Request('https://crm.example.test/api/growiz/backups/daily',{headers:{authorization:'Bearer example'}})
 assert.equal(authorizedCronRequest(request,undefined),false)
 assert.equal(authorizedCronRequest(request,''),false)
 assert.equal(authorizedCronRequest(request,'wrong'),false)
 assert.equal(authorizedCronRequest(request,'example'),true)
})

test('settings version conflicts and business-profile edits preserve defaults', async () => {
 const ctx=setup(); const user=member(ctx.db,'owner')
 const call=body=>api(new Request('https://crm.example.test/api?scope=settings',{method:body?'POST':'GET',headers:{origin:'https://crm.example.test','oai-authenticated-user-id':'owner','oai-authenticated-user-email':user.email},body:body?JSON.stringify(body):undefined}),{DB:ctx.db,localPasswordWrites:true})
 const initial=(await (await call()).json()).settings
 const data={...initial,name:'Agency',email:'support@example.test',timezone:'UTC',currency:'USD'}
 assert.equal((await call({action:'settings',data})).status,200)
 assert.equal((await call({action:'settings',data})).status,409)
 assert.equal((await call({action:'businessProfile',data:{name:'Updated',email:'billing@example.test'}})).status,200)
 const current=(await (await call()).json()).settings
 assert.equal(current.currency,'USD'); assert.equal(current.name,'Updated'); assert.equal(current.version,2)
 ctx.db.sql.close()
})
