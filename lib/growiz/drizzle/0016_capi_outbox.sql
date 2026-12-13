ALTER TABLE capi_events ADD COLUMN stage TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE capi_events ADD COLUMN event_time INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE capi_events ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS capi_events_lead ON capi_events(client, lead_id, stage);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS capi_events_status ON capi_events(client, status, event_time);
