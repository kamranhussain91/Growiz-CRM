import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
export function database(file){
 const sql=new DatabaseSync(file);sql.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000');
 if(!sql.prepare("SELECT name FROM sqlite_master WHERE name='records'").get())sql.exec('BEGIN;'+readFileSync(new URL('drizzle/0000_workspace.sql',import.meta.url),'utf8')+'COMMIT;');
 if(!sql.prepare("SELECT name FROM sqlite_master WHERE name='task_messages'").get())sql.exec('BEGIN;'+readFileSync(new URL('drizzle/0001_collaboration.sql',import.meta.url),'utf8')+'COMMIT;');
 if(!sql.prepare("SELECT 1 FROM pragma_table_info('members') WHERE name='display_name'").get())sql.exec(readFileSync(new URL('drizzle/0002_member_names.sql',import.meta.url),'utf8'));
 if(!sql.prepare("SELECT name FROM sqlite_master WHERE name='finance_transactions'").get())sql.exec('BEGIN;'+readFileSync(new URL('drizzle/0003_finance_ledger.sql',import.meta.url),'utf8')+'COMMIT;');
 if(!sql.prepare("SELECT 1 FROM pragma_table_info('task_messages') WHERE name='visibility'").get())sql.exec('BEGIN;'+readFileSync(new URL('drizzle/0004_task_visibility.sql',import.meta.url),'utf8')+'COMMIT;');
 if(!sql.prepare("SELECT name FROM sqlite_master WHERE name='client_team_assignments'").get())sql.exec('BEGIN;'+readFileSync(new URL('drizzle/0005_client_team_assignments.sql',import.meta.url),'utf8')+'COMMIT;');
 if(!sql.prepare("SELECT 1 FROM pragma_table_info('members') WHERE name='last_active'").get())sql.exec('ALTER TABLE members ADD COLUMN last_active INTEGER NOT NULL DEFAULT 0');
 if(!sql.prepare("SELECT name FROM sqlite_master WHERE name='workspace_invites'").get())sql.exec('BEGIN;'+readFileSync(new URL('drizzle/0006_productivity.sql',import.meta.url),'utf8')+'COMMIT;');
 sql.exec("CREATE TABLE IF NOT EXISTS workspace_passwords(email TEXT PRIMARY KEY,salt TEXT NOT NULL,digest TEXT NOT NULL,iterations INTEGER NOT NULL DEFAULT 100000,attempts INTEGER NOT NULL DEFAULT 0,until_ms INTEGER NOT NULL DEFAULT 0)");
 if(!sql.prepare("SELECT 1 FROM pragma_table_info('workspace_passwords') WHERE name='iterations'").get())sql.exec(readFileSync(new URL('drizzle/0008_workspace_password_iterations.sql',import.meta.url),'utf8'));
 if(!sql.prepare("SELECT name FROM sqlite_master WHERE name='notification_email_deliveries'").get())sql.exec('BEGIN;'+readFileSync(new URL('drizzle/0007_email_notification_deliveries.sql',import.meta.url),'utf8')+'COMMIT;');
 if(!sql.prepare("SELECT name FROM sqlite_master WHERE name='workspace_settings'").get())sql.exec('BEGIN;'+readFileSync(new URL('drizzle/0009_invoice_business_profile.sql',import.meta.url),'utf8')+'COMMIT;');
 sql.exec("CREATE TABLE IF NOT EXISTS task_reads(task TEXT NOT NULL REFERENCES records(id),email TEXT NOT NULL REFERENCES members(email),visibility TEXT NOT NULL CHECK(visibility IN ('client','internal')),last_read INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(task,email,visibility))");
 sql.exec("CREATE TABLE IF NOT EXISTS workspace_sessions(token TEXT PRIMARY KEY,uid TEXT NOT NULL,email TEXT NOT NULL,expires INTEGER NOT NULL)");
 sql.exec("CREATE TABLE IF NOT EXISTS workspace_login_attempts(email TEXT NOT NULL,ip TEXT NOT NULL,attempts INTEGER NOT NULL,until_ms INTEGER NOT NULL,PRIMARY KEY(email,ip))");
 sql.exec("CREATE TABLE IF NOT EXISTS upload_authorizations(pathname TEXT PRIMARY KEY,email TEXT NOT NULL,descriptor TEXT NOT NULL,expires INTEGER NOT NULL)");

 if(!sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='member_appearance'").get())sql.exec('BEGIN;'+readFileSync(new URL('drizzle/0010_theme_and_record_indexes.sql',import.meta.url),'utf8')+'COMMIT;');

 sql.exec(readFileSync(new URL('drizzle/0011_backups.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
 sql.exec(readFileSync(new URL('drizzle/0012_security_and_audit.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
 sql.exec(readFileSync(new URL('drizzle/0013_client_leads.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
 sql.exec(readFileSync(new URL('drizzle/0014_lead_tombstones.sql',import.meta.url),'utf8'));
 sql.exec(readFileSync(new URL('drizzle/0015_capi_and_client_staff.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
 if(!sql.prepare("SELECT 1 FROM pragma_table_info('client_leads') WHERE name='assignee'").get())sql.exec("ALTER TABLE client_leads ADD COLUMN assignee TEXT NOT NULL DEFAULT ''");
 if(!sql.prepare("SELECT 1 FROM pragma_table_info('client_leads') WHERE name='deal_currency'").get())sql.exec("ALTER TABLE client_leads ADD COLUMN deal_currency TEXT NOT NULL DEFAULT 'PKR'");
 if(!sql.prepare("SELECT 1 FROM pragma_table_info('client_staff') WHERE name='role'").get())sql.exec("ALTER TABLE client_staff ADD COLUMN role TEXT NOT NULL DEFAULT 'sales'");
 if(!sql.prepare("SELECT 1 FROM pragma_table_info('members') WHERE name='access_until'").get())sql.exec(readFileSync(new URL('drizzle/0019_agency_operations.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
 if(!sql.prepare("SELECT 1 FROM pragma_table_info('capi_events') WHERE name='stage'").get())sql.exec(readFileSync(new URL('drizzle/0016_capi_outbox.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));

 sql.exec(readFileSync(new URL('drizzle/0020_automation.sql',import.meta.url),'utf8').replaceAll('--> statement-breakpoint',''));
 if(!sql.prepare("SELECT 1 FROM pragma_table_info('client_leads') WHERE name='ad_id'").get())sql.exec("ALTER TABLE client_leads ADD COLUMN ad_id TEXT NOT NULL DEFAULT ''");

 const prepare=query=>({bind:(...args)=>{const stmt=sql.prepare(query);return {first:()=>stmt.get(...args),all:()=>({results:stmt.all(...args)}),run:()=>({meta:stmt.run(...args)})}}});

 return {sql,prepare,batch:async commands=>{sql.exec('BEGIN');try{for(const c of commands)c.run();sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}}}
}
