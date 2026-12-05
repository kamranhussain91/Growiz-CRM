CREATE TABLE task_messages (id TEXT PRIMARY KEY, task TEXT NOT NULL REFERENCES records(id), author TEXT NOT NULL, role TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX task_messages_thread ON task_messages(task,created);
--> statement-breakpoint
CREATE TABLE workspace_passwords (email TEXT PRIMARY KEY REFERENCES members(email), salt TEXT NOT NULL, digest TEXT NOT NULL, iterations INTEGER NOT NULL DEFAULT 100000, attempts INTEGER NOT NULL DEFAULT 0, until_ms INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE workspace_sessions (token TEXT PRIMARY KEY, uid TEXT NOT NULL, email TEXT NOT NULL, expires INTEGER NOT NULL);
