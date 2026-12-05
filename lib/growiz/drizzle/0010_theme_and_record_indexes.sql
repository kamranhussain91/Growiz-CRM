CREATE TABLE IF NOT EXISTS member_appearance (
  email TEXT PRIMARY KEY REFERENCES members(email) ON DELETE CASCADE,
  theme TEXT NOT NULL CHECK (theme IN ('light', 'dark', 'system'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS records_kind_client ON records(kind, client);
