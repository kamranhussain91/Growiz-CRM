import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SCHEMA_VERSION = 11

async function applyMigration(client, file) {
  const contents = readFileSync(join(process.cwd(), 'lib/growiz/drizzle', file), 'utf8')
  const statements = contents.split(/-->\s*statement-breakpoint/g).map(part => part.trim()).filter(Boolean)
  await client.batch(statements, 'write')
}

export async function initializeSchema(client) {
  await client.execute('CREATE TABLE IF NOT EXISTS growiz_schema_version(id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL)')
  const snapshot = await client.execute("SELECT 'table' AS category,name AS value FROM sqlite_master WHERE type='table' UNION ALL SELECT 'members',name FROM pragma_table_info('members') UNION ALL SELECT 'task_messages',name FROM pragma_table_info('task_messages') UNION ALL SELECT 'workspace_passwords',name FROM pragma_table_info('workspace_passwords') UNION ALL SELECT 'version',CAST(version AS TEXT) FROM growiz_schema_version WHERE id=1")
  const has = (category, value) => snapshot.rows.some(row => row.category === category && row.value === value)
  const version = Number(snapshot.rows.find(row => row.category === 'version')?.value || 0)
  if (version >= SCHEMA_VERSION) return

  if (!has('table', 'members')) await applyMigration(client, '0000_workspace.sql')
  if (!has('table', 'task_messages')) await applyMigration(client, '0001_collaboration.sql')
  if (!has('members', 'display_name')) await applyMigration(client, '0002_member_names.sql')
  if (!has('table', 'finance_transactions')) await applyMigration(client, '0003_finance_ledger.sql')
  if (!has('task_messages', 'visibility')) await applyMigration(client, '0004_task_visibility.sql')
  if (!has('table', 'client_team_assignments')) await applyMigration(client, '0005_client_team_assignments.sql')
  if (!has('members', 'last_active')) await client.execute('ALTER TABLE members ADD COLUMN last_active INTEGER NOT NULL DEFAULT 0')
  if (!has('table', 'workspace_invites')) await applyMigration(client, '0006_productivity.sql')
  await client.execute("CREATE TABLE IF NOT EXISTS task_reads(task TEXT NOT NULL REFERENCES records(id),email TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE,visibility TEXT NOT NULL CHECK(visibility IN ('client','internal')),last_read INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(task,email,visibility))")
  await client.execute('CREATE TABLE IF NOT EXISTS workspace_passwords(email TEXT PRIMARY KEY,salt TEXT NOT NULL,digest TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,until_ms INTEGER NOT NULL DEFAULT 0)')
  if (has('table', 'task_messages') && !has('workspace_passwords', 'iterations')) await applyMigration(client, '0008_workspace_password_iterations.sql')
  if (!has('table', 'notification_email_deliveries')) await applyMigration(client, '0007_email_notification_deliveries.sql')
  if (!has('table', 'workspace_settings')) await applyMigration(client, '0009_invoice_business_profile.sql')
  await client.execute('CREATE TABLE IF NOT EXISTS workspace_sessions(token TEXT PRIMARY KEY,uid TEXT NOT NULL,email TEXT NOT NULL,expires INTEGER NOT NULL)')
  await client.execute('CREATE TABLE IF NOT EXISTS workspace_login_attempts(email TEXT NOT NULL,ip TEXT NOT NULL,attempts INTEGER NOT NULL,until_ms INTEGER NOT NULL,PRIMARY KEY(email,ip))')
  await client.execute('CREATE TABLE IF NOT EXISTS upload_authorizations(pathname TEXT PRIMARY KEY,email TEXT NOT NULL,descriptor TEXT NOT NULL,expires INTEGER NOT NULL)')
  if (!has('table', 'member_appearance')) await applyMigration(client, '0010_theme_and_record_indexes.sql')
  await applyMigration(client, '0011_backups.sql')
  await applyMigration(client, '0012_security_and_audit.sql')
  await applyMigration(client, '0013_client_leads.sql')
  await applyMigration(client, '0014_lead_tombstones.sql')
  await applyMigration(client, '0015_capi_and_client_staff.sql')
  const leadColumns = await client.execute("SELECT name FROM pragma_table_info('client_leads')")
  if (!leadColumns.rows.some((row) => row.name === 'assignee')) await client.execute("ALTER TABLE client_leads ADD COLUMN assignee TEXT NOT NULL DEFAULT ''")
  const capiColumns = await client.execute("SELECT name FROM pragma_table_info('capi_events')")
  if (!capiColumns.rows.some((row) => row.name === 'stage')) await applyMigration(client, '0016_capi_outbox.sql')
  const leadColumnsNow = await client.execute("SELECT name FROM pragma_table_info('client_leads')")
  if (!leadColumnsNow.rows.some((row) => row.name === 'deal_currency')) await applyMigration(client, '0017_deal_currency.sql')
  const staffColumns = await client.execute("SELECT name FROM pragma_table_info('client_staff')")
  if (!staffColumns.rows.some((row) => row.name === 'role')) await applyMigration(client, '0018_client_roles.sql')
  const memberColumns = await client.execute("SELECT name FROM pragma_table_info('members')")
  if (!memberColumns.rows.some((row) => row.name === 'access_until')) await applyMigration(client, '0019_agency_operations.sql')
  await applyMigration(client, '0020_automation.sql')
  // Meta's ad ID on each lead, so results are matched to ads exactly (names can repeat).
  if (!leadColumnsNow.rows.some((row) => row.name === 'ad_id')) await client.execute("ALTER TABLE client_leads ADD COLUMN ad_id TEXT NOT NULL DEFAULT ''")
  await client.execute('INSERT INTO growiz_schema_version(id,version) VALUES(1,11) ON CONFLICT(id) DO UPDATE SET version=excluded.version')
}
