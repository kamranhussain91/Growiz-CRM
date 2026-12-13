CREATE TABLE IF NOT EXISTS capi_events (
 id TEXT PRIMARY KEY, client TEXT NOT NULL, lead_id TEXT NOT NULL, event_name TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS capi_events_client ON capi_events(client, created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS client_staff (
 email TEXT PRIMARY KEY, client TEXT NOT NULL, added_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS client_staff_client ON client_staff(client);
