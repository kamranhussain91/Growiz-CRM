ALTER TABLE task_messages ADD COLUMN visibility TEXT NOT NULL DEFAULT 'client';
--> statement-breakpoint
CREATE TABLE task_reads (task TEXT NOT NULL REFERENCES records(id), email TEXT NOT NULL REFERENCES members(email), visibility TEXT NOT NULL CHECK(visibility IN ('client','internal')), last_read INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(task,email,visibility));
--> statement-breakpoint
CREATE INDEX task_messages_visibility ON task_messages(task,visibility,created);
