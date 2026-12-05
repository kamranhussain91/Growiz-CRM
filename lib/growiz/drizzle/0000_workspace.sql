CREATE TABLE members (email TEXT PRIMARY KEY, uid TEXT UNIQUE, role TEXT NOT NULL, client TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1);
--> statement-breakpoint
CREATE TABLE records (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, client TEXT NOT NULL, assignee TEXT NOT NULL, data TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
--> statement-breakpoint
CREATE INDEX records_client ON records(client,kind);
--> statement-breakpoint
CREATE INDEX records_assignee ON records(assignee,kind);
