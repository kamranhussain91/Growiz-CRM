CREATE TABLE IF NOT EXISTS backup_runs (
 id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('running','completed','failed')),
 size_bytes INTEGER, blob_pathname TEXT, error TEXT, "trigger" TEXT NOT NULL CHECK("trigger" IN ('auto','manual')), created_by TEXT
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS backup_one_running ON backup_runs(status) WHERE status='running';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS backup_runs_created ON backup_runs(created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS backup_download_audit (id TEXT PRIMARY KEY, backup_id TEXT NOT NULL, email TEXT NOT NULL, downloaded_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS backup_daily_history (day TEXT PRIMARY KEY NOT NULL);
