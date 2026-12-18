PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS records (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, customer_id TEXT, case_id TEXT,
 data TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1, deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_records_kind ON records(kind,deleted_at);
CREATE INDEX IF NOT EXISTS idx_records_customer ON records(customer_id);
CREATE INDEX IF NOT EXISTS idx_records_case ON records(case_id);
CREATE TABLE IF NOT EXISTS phones (phone TEXT PRIMARY KEY, customer_id TEXT UNIQUE NOT NULL REFERENCES records(id));
CREATE TABLE IF NOT EXISTS changes (seq INTEGER PRIMARY KEY AUTOINCREMENT, record_id TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS operations (id TEXT PRIMARY KEY, result TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, content_type TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS google_tokens (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS google_jobs (id TEXT PRIMARY KEY, data TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', remote_id TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS mobile_devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_seen TEXT, revoked_at TEXT);
CREATE TABLE IF NOT EXISTS communications (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, source_id TEXT NOT NULL, customer_id TEXT NOT NULL, channel TEXT NOT NULL, direction TEXT NOT NULL, phone TEXT NOT NULL, at TEXT NOT NULL, duration INTEGER, body TEXT, created_at TEXT NOT NULL, UNIQUE(device_id,source_id));
CREATE INDEX IF NOT EXISTS idx_communications_customer ON communications(customer_id,at);
CREATE TABLE IF NOT EXISTS unknown_contacts (id TEXT PRIMARY KEY, device_id TEXT NOT NULL, source_id TEXT NOT NULL, channel TEXT NOT NULL, direction TEXT NOT NULL, phone TEXT NOT NULL, at TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(device_id,source_id));
CREATE TABLE IF NOT EXISTS contact_hints (phone TEXT PRIMARY KEY, contact_name TEXT NOT NULL, customer_ids TEXT NOT NULL, updated_at TEXT NOT NULL);
