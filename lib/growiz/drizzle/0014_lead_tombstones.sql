CREATE TABLE IF NOT EXISTS lead_tombstones (
 client TEXT NOT NULL, source_id TEXT NOT NULL, external_id TEXT NOT NULL, deleted_at INTEGER NOT NULL,
 PRIMARY KEY (client, source_id, external_id)
);
