CREATE TABLE IF NOT EXISTS password_resets (email TEXT PRIMARY KEY, token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS audit_log (
 id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, actor TEXT NOT NULL, actor_name TEXT, role TEXT NOT NULL,
 action TEXT NOT NULL, kind TEXT, record_id TEXT, record_name TEXT, client_id TEXT
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS audit_log_created ON audit_log(created_at DESC);
