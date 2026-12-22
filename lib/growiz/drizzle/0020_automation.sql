CREATE TABLE IF NOT EXISTS automation_settings (
 scope TEXT NOT NULL, workflow TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0, reviewer TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
 revision INTEGER NOT NULL DEFAULT 1, updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(scope, workflow)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS automation_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS automation_events (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, subject TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', occurred_at INTEGER NOT NULL, processed_at INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS automation_events_open ON automation_events(processed_at, occurred_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS automation_jobs (
 id TEXT PRIMARY KEY, run_key TEXT NOT NULL UNIQUE, workflow TEXT NOT NULL, scope TEXT NOT NULL DEFAULT '', ref TEXT NOT NULL DEFAULT '',
 scheduled_for INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending', lease TEXT NOT NULL DEFAULT '', lease_until INTEGER NOT NULL DEFAULT 0,
 attempts INTEGER NOT NULL DEFAULT 0, next_try INTEGER NOT NULL DEFAULT 0, started_at INTEGER NOT NULL DEFAULT 0, ended_at INTEGER NOT NULL DEFAULT 0,
 summary TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'schedule', created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS automation_jobs_due ON automation_jobs(state, next_try);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS automation_jobs_recent ON automation_jobs(created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS automation_outputs (
 id TEXT PRIMARY KEY, dedupe_key TEXT NOT NULL UNIQUE, workflow TEXT NOT NULL, job TEXT NOT NULL DEFAULT '', scope TEXT NOT NULL DEFAULT '', area TEXT NOT NULL,
 viewer TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'info',
 decided_by TEXT NOT NULL DEFAULT '', decided_at INTEGER NOT NULL DEFAULT 0, decided_revision INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '',
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS automation_outputs_status ON automation_outputs(status, updated_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS automation_outputs_day ON automation_outputs(day, workflow);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS automation_issues (
 key TEXT PRIMARY KEY, workflow TEXT NOT NULL, scope TEXT NOT NULL DEFAULT '', area TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '',
 owner TEXT NOT NULL DEFAULT '', severity TEXT NOT NULL DEFAULT 'normal', route TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open',
 first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, resolved_at INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS automation_snapshots (
 scope TEXT NOT NULL, source TEXT NOT NULL, receipt TEXT NOT NULL, counts TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, PRIMARY KEY(scope, source, receipt)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS automation_charges (
 id TEXT PRIMARY KEY, request_key TEXT NOT NULL UNIQUE, month TEXT NOT NULL, mode TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL DEFAULT '',
 scope TEXT NOT NULL DEFAULT '', reserved INTEGER NOT NULL, amount INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'reserved', receipt TEXT NOT NULL DEFAULT '',
 input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, settled_at INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS automation_charges_month ON automation_charges(mode, month, state);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS automation_charges_receipt ON automation_charges(receipt) WHERE receipt<>'';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS automation_profiles (brand TEXT PRIMARY KEY, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, updated_by TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS automation_suppression (contact TEXT PRIMARY KEY, reason TEXT NOT NULL DEFAULT '', added_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS client_sales_queue (
 id TEXT PRIMARY KEY, client TEXT NOT NULL, lead_id TEXT NOT NULL, kind TEXT NOT NULL, due TEXT NOT NULL, prompt TEXT NOT NULL, suggested TEXT NOT NULL DEFAULT '',
 lead_stage TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', done_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS client_sales_queue_open ON client_sales_queue(client, status, due);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS client_lead_optouts (client TEXT NOT NULL, lead_id TEXT NOT NULL, added_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, PRIMARY KEY(client, lead_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS research_targets (
 brand_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL CHECK (enabled IN (0,1)), version INTEGER NOT NULL CHECK (version > 0), config_json TEXT NOT NULL, actor TEXT NOT NULL, updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS research_scans (
 brand_id TEXT NOT NULL, checked TEXT NOT NULL, coverage TEXT NOT NULL CHECK (coverage IN ('checked','partial','blocked')), note TEXT NOT NULL,
 provider TEXT NOT NULL DEFAULT '', requested INTEGER NOT NULL DEFAULT 0, returned INTEGER NOT NULL DEFAULT 0, imported_at TEXT NOT NULL, PRIMARY KEY(brand_id,checked)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS research_sightings (
 brand_id TEXT NOT NULL, library_id TEXT NOT NULL, checked TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','inactive','unknown')), payload TEXT NOT NULL,
 PRIMARY KEY(brand_id,library_id,checked)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS research_recent ON research_sightings(brand_id, checked DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS research_shortlist (brand_id TEXT NOT NULL, library_id TEXT NOT NULL, first_qualified TEXT NOT NULL, last_qualified TEXT NOT NULL, PRIMARY KEY(brand_id,library_id));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS research_discovery (
 brand_id TEXT PRIMARY KEY, stage TEXT NOT NULL, due INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, gaps TEXT NOT NULL DEFAULT '[]', evidence TEXT NOT NULL DEFAULT '[]',
 checked TEXT NOT NULL DEFAULT '', enrolled_at INTEGER NOT NULL
);
