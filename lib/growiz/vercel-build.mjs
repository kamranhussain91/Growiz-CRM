import {mkdirSync,copyFileSync,readFileSync} from 'node:fs';
import {tursoDatabase} from './turso.mjs';
import {passwordWrites} from './passwords.mjs';
export async function initialize(db){
 const sql=db.client;
 await sql.execute('CREATE TABLE IF NOT EXISTS growiz_migrations(tag TEXT PRIMARY KEY)');
 await sql.execute('CREATE TABLE IF NOT EXISTS workspace_passwords(email TEXT PRIMARY KEY,salt TEXT NOT NULL,digest TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,until_ms INTEGER NOT NULL DEFAULT 0)');
 const journal=JSON.parse(readFileSync(new URL('drizzle/meta/_journal.json',import.meta.url),'utf8'));
 for(const {tag} of journal.entries){
  if((await sql.execute({sql:'SELECT tag FROM growiz_migrations WHERE tag=?',args:[tag]})).rows.length)continue;
  const steps=readFileSync(new URL('drizzle/'+tag+'.sql',import.meta.url),'utf8').split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean);
  await sql.batch([...steps,{sql:'INSERT INTO growiz_migrations VALUES(?)',args:[tag]}],'write');
 }
 const passwordColumns=await sql.execute('PRAGMA table_info(workspace_passwords)');
 if(!passwordColumns.rows.some(column=>column.name==='iterations'))await sql.execute(readFileSync(new URL('drizzle/0008_workspace_password_iterations.sql',import.meta.url),'utf8'));
 const email=(process.env.OWNER_EMAIL||'').trim().toLowerCase(),pw=process.env.INITIAL_OWNER_PASSWORD||'';
 if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))throw Error('Configure OWNER_EMAIL in Vercel.');
 const q=(s,...a)=>db.prepare(s).bind(...a);
 if(!await q("SELECT 1 FROM members WHERE role='owner'").first()){
  if(pw.length<8||pw.length>256||!/[0-9]/.test(pw))throw Error('Set INITIAL_OWNER_PASSWORD to 8-256 characters with a digit for first deployment.');
  await db.batch([q("INSERT INTO members(email,uid,role) VALUES(?,?,'owner')",email,'vercel:'+email),...await passwordWrites(q,email,pw)]);
 }
}
if(!process.env.TURSO_DATABASE_URL||(!process.env.TURSO_AUTH_TOKEN&&process.env.VERCEL))throw Error('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in the deployment environment.');
const db=tursoDatabase(process.env.TURSO_DATABASE_URL,process.env.TURSO_AUTH_TOKEN);try{await initialize(db)}finally{db.client.close()}
mkdirSync('public',{recursive:true});
for(const file of ['ui.mjs','fields.mjs','style.css','growiz-logo.png','invoice-pdf.mjs','jspdf.js'])copyFileSync(file,'public/'+file);

