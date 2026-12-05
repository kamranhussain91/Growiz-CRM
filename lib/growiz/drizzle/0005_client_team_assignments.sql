CREATE TABLE IF NOT EXISTS client_team_assignments (
  client_id TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
  member_email TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE,
  PRIMARY KEY (client_id, member_email)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS client_team_assignments_member ON client_team_assignments(member_email, client_id);
