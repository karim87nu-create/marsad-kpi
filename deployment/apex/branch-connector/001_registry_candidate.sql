-- Additive, explicit candidate migration only. NOT called from app.init or deploy.
-- Back up and review before applying; never remove/reuse audit records.
CREATE TABLE IF NOT EXISTS apex_branch_devices (
 branch_no INTEGER PRIMARY KEY CHECK(branch_no IN (1,2,3)),
 state TEXT NOT NULL CHECK(state IN ('issued','pending','approved','revoked')),
 expected_host TEXT NOT NULL,
 code_hash TEXT UNIQUE,
 issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 device_id TEXT UNIQUE,
 public_n TEXT UNIQUE,
 pos_id INTEGER,
 db_identity_hash TEXT UNIQUE,
 schema_fingerprint TEXT,
 register_hash TEXT,
 configured_at INTEGER,
 approved_at INTEGER,
 revoked_at INTEGER,
 last_seq INTEGER NOT NULL DEFAULT 0,
 last_pulse INTEGER,
 last_verified INTEGER,
 report_json TEXT,
 transition_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS apex_branch_registry_audit (
 id TEXT PRIMARY KEY,
 at INTEGER NOT NULL,
 actor_id INTEGER,
 branch_no INTEGER NOT NULL,
 device_id TEXT,
 event TEXT NOT NULL CHECK(event IN ('code_issued','device_pending','approved','revoked'))
);
CREATE INDEX IF NOT EXISTS apex_branch_registry_audit_branch_at ON apex_branch_registry_audit(branch_no,at);
