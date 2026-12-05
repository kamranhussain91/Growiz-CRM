CREATE TABLE IF NOT EXISTS notification_email_deliveries (
  notification_id TEXT NOT NULL,
  email TEXT NOT NULL REFERENCES members(email) ON DELETE CASCADE,
  preference TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sending' CHECK(status IN ('sending', 'sent', 'failed')),
  updated_at INTEGER NOT NULL,
  sent_at INTEGER,
  PRIMARY KEY (notification_id, email, preference)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS notification_email_deliveries_status ON notification_email_deliveries(status, updated_at);
