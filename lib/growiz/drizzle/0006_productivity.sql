CREATE TABLE IF NOT EXISTS meetings (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES records(id),
  title TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  attendees TEXT NOT NULL DEFAULT '[]',
  agenda TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  action_items TEXT NOT NULL DEFAULT '[]',
  created_by TEXT NOT NULL REFERENCES members(email),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS meetings_client_start ON meetings(client_id, starts_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS notification_preferences (
  email TEXT PRIMARY KEY REFERENCES members(email) ON DELETE CASCADE,
  preferences TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS notification_reads (
  email TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE,
  notification_id TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (email, notification_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS workspace_invites (
  email TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE,
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS workspace_invites_email ON workspace_invites(email);
