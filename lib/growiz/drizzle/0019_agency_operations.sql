ALTER TABLE members ADD COLUMN access_until INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE members ADD COLUMN hourly_cost REAL NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE members ADD COLUMN weekly_hours REAL NOT NULL DEFAULT 40;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS agency_deals (
 lead_id TEXT PRIMARY KEY, client_id TEXT NOT NULL DEFAULT '', trial_start TEXT NOT NULL DEFAULT '', trial_end TEXT NOT NULL DEFAULT '',
 proposal_id TEXT NOT NULL DEFAULT '', contract_id TEXT NOT NULL DEFAULT '', monthly_fee REAL NOT NULL DEFAULT 0, package TEXT NOT NULL DEFAULT '',
 converted_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0
);
