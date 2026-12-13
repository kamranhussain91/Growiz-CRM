CREATE TABLE IF NOT EXISTS client_leads (
 id TEXT PRIMARY KEY, client TEXT NOT NULL, source TEXT NOT NULL, source_id TEXT NOT NULL DEFAULT '', external_id TEXT NOT NULL,
 name TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '',
 campaign TEXT NOT NULL DEFAULT '', adset TEXT NOT NULL DEFAULT '', ad TEXT NOT NULL DEFAULT '', form TEXT NOT NULL DEFAULT '', platform TEXT NOT NULL DEFAULT '',
 answers TEXT NOT NULL DEFAULT '[]', stage TEXT NOT NULL DEFAULT 'new', lost_reason TEXT NOT NULL DEFAULT '', deal_value REAL NOT NULL DEFAULT 0,
 follow_up TEXT NOT NULL DEFAULT '', first_contact_at INTEGER NOT NULL DEFAULT 0, qualified_at INTEGER NOT NULL DEFAULT 0,
 lead_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, duplicate_of TEXT NOT NULL DEFAULT '',
 activity TEXT NOT NULL DEFAULT '[]', version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS client_leads_external ON client_leads(client, source_id, external_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS client_leads_client_date ON client_leads(client, lead_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS client_leads_client_phone ON client_leads(client, phone);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS lead_sources (
 id TEXT PRIMARY KEY, client TEXT NOT NULL, kind TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'ok',
 last_synced_at INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT '', last_count INTEGER NOT NULL DEFAULT 0, sync_started INTEGER NOT NULL DEFAULT 0,
 created_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS lead_sources_client ON lead_sources(client);
