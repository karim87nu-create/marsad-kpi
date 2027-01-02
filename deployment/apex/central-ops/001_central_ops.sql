-- Three new tables for the central actions; no table that exists today is touched. Approved by Karim 2027-01-02; applied by sites/drizzle/0002_central_ops.sql with the publish.
CREATE TABLE IF NOT EXISTS central_grants (account_id INTEGER NOT NULL, op TEXT NOT NULL, branch_no INTEGER NOT NULL CHECK (branch_no IN (0,1,2,3)), by_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (account_id, op, branch_no));
CREATE TABLE IF NOT EXISTS central_batches (id TEXT PRIMARY KEY, op TEXT NOT NULL, reason TEXT NOT NULL, by_id INTEGER NOT NULL, by_name TEXT, at INTEGER NOT NULL, expires_at INTEGER NOT NULL, run_at INTEGER, state TEXT NOT NULL CHECK (state IN ('preview','running','finished')));
CREATE TABLE IF NOT EXISTS central_targets (id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, op TEXT NOT NULL, branch_no INTEGER NOT NULL, ref TEXT NOT NULL, input TEXT, state TEXT NOT NULL CHECK (state IN ('ready','blocked','running','done','failed','unknown')), reason TEXT, before_json TEXT, after_json TEXT, lease INTEGER, done_at INTEGER);
CREATE INDEX IF NOT EXISTS central_targets_batch ON central_targets(batch_id);
CREATE UNIQUE INDEX IF NOT EXISTS central_targets_running ON central_targets(branch_no, ref) WHERE state IN ('running','unknown');
CREATE INDEX IF NOT EXISTS central_batches_run ON central_batches(run_at);
