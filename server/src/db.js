// Database: one schema, two engines with the same async interface.
//   Node (tests, local runs): better-sqlite3 — see node-db.js
//   ChatGPT Sites / Cloudflare: D1 — see d1Adapter below
// Interface: db.prepare(sql).all(...p) / .get(...p) / .run(...p) → Promise; .bind(...p) for db.batch([...]) (atomic).

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS admin_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','supervisor','viewer')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL,           -- 0 = master password
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  employee_code TEXT NOT NULL,
  pin_hash TEXT,                         -- scrypt; NULL until a PIN is set
  pin_lookup TEXT,                       -- HMAC of PIN, keeps PINs unique
  legacy_pin_hash TEXT,                  -- imported from the old server, verified on first login
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS employees_code ON employees(employee_code) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS employees_pin ON employees(pin_lookup) WHERE deleted_at IS NULL AND pin_lookup IS NOT NULL;

CREATE TABLE IF NOT EXISTS employee_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  device TEXT NOT NULL,
  extension TEXT NOT NULL DEFAULT '',
  issued_at INTEGER NOT NULL,
  bound_at INTEGER,
  work_started_at INTEGER,
  last_seen INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoke_reason TEXT,
  client_version TEXT
);
CREATE INDEX IF NOT EXISTS sessions_employee ON employee_sessions(employee_id, issued_at);
CREATE INDEX IF NOT EXISTS sessions_time ON employee_sessions(issued_at);
-- 12-29: logout detection reads «sessions revoked after T that started work»; without this it scanned the whole growing table every telegram tick.
CREATE INDEX IF NOT EXISTS employee_sessions_revoked ON employee_sessions(revoked_at) WHERE work_started_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  extension TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  event_key TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  duration_seconds INTEGER,
  state TEXT,
  call_id TEXT,
  phone TEXT,
  queue TEXT,
  call_type TEXT,
  client_version TEXT,
  payload TEXT,
  extra TEXT, -- other top-level fields the extension sent (the old server kept the whole event body)
  UNIQUE (session_id, event_key)
);
CREATE INDEX IF NOT EXISTS events_time ON events(occurred_at);
CREATE INDEX IF NOT EXISTS events_session ON events(session_id, occurred_at);

CREATE TABLE IF NOT EXISTS break_permissions (
  id TEXT PRIMARY KEY,
  session_id INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  extension TEXT NOT NULL,
  request_id TEXT,
  allowed_seconds INTEGER NOT NULL,
  grace_seconds INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE TABLE IF NOT EXISTS break_requests (
  id TEXT PRIMARY KEY,
  employee_id INTEGER NOT NULL,
  session_id INTEGER NOT NULL,
  extension TEXT NOT NULL,
  reason_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  request_kind TEXT NOT NULL,
  requested_minutes INTEGER NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT,
  permission_id TEXT,
  facts TEXT
);
CREATE INDEX IF NOT EXISTS break_requests_employee_time ON break_requests(employee_id, created_at);
CREATE INDEX IF NOT EXISTS break_requests_time ON break_requests(created_at);
CREATE INDEX IF NOT EXISTS break_requests_status ON break_requests(status);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  priority TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  created_by TEXT
);
CREATE TABLE IF NOT EXISTS message_recipients (
  message_id TEXT NOT NULL,
  employee_id INTEGER NOT NULL,
  delivered_at INTEGER,
  acknowledged_at INTEGER,
  PRIMARY KEY (message_id, employee_id)
);

CREATE TABLE IF NOT EXISTS shift_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT UNIQUE,
  employee_id INTEGER NOT NULL,
  session_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('include','exclude')),
  note TEXT NOT NULL,
  decided_at INTEGER NOT NULL,
  decided_by TEXT
);
-- 12-29: day-sums joins shift decisions to their session by issued_at; without this the join scanned all shift_decisions.
CREATE INDEX IF NOT EXISTS shift_decisions_session ON shift_decisions(session_id);

CREATE TABLE IF NOT EXISTS history_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  imported_at INTEGER NOT NULL,
  source TEXT NOT NULL,
  verified_total INTEGER NOT NULL,
  expected_count INTEGER,
  header TEXT NOT NULL,
  fingerprint TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS history_reports_date ON history_reports(date, imported_at);
CREATE TABLE IF NOT EXISTS history_calls (
  report_id INTEGER NOT NULL,
  idx INTEGER NOT NULL,
  raw TEXT NOT NULL,
  PRIMARY KEY (report_id, idx)
);

CREATE TABLE IF NOT EXISTS live_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  capture_id TEXT UNIQUE NOT NULL,
  observed_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  changed INTEGER NOT NULL,
  rows TEXT NOT NULL,
  waiting INTEGER NOT NULL,
  active INTEGER NOT NULL,
  longest_wait INTEGER,
  wait_state TEXT
);
CREATE INDEX IF NOT EXISTS live_time ON live_snapshots(observed_at);

CREATE TABLE IF NOT EXISTS collector_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL,
  refresh_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  token_expires_at INTEGER NOT NULL,
  refresh_expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  reference TEXT NOT NULL,
  employee_id INTEGER,
  title TEXT NOT NULL,
  owner TEXT,
  status TEXT NOT NULL,
  note TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  UNIQUE (date, reference)
);
CREATE TABLE IF NOT EXISTS saved_reports (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  filters TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  occurred_at INTEGER NOT NULL,
  action TEXT NOT NULL,
  employee_id INTEGER,
  details TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_time ON audit(occurred_at);
`;


// Telegram tables live here too so a fresh database has everything.
const EXTRA_SCHEMA = `
-- 12-29: a finished day's totals, kept once worked out (day-sums.js); the index answers «when did Apex send the day» without reading the day itself.
CREATE TABLE IF NOT EXISTS day_sums (day TEXT PRIMARY KEY, sig TEXT NOT NULL, core TEXT NOT NULL, detail TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS daily_kpi (day TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS auto_transfer_log (source TEXT NOT NULL, ref TEXT NOT NULL, day TEXT NOT NULL, code TEXT, decision TEXT NOT NULL, reasons TEXT, at INTEGER NOT NULL, first_at INTEGER NOT NULL, alerted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (source, ref));
CREATE INDEX IF NOT EXISTS auto_transfer_log_day ON auto_transfer_log (day);
CREATE TABLE IF NOT EXISTS qa_evals (id INTEGER PRIMARY KEY AUTOINCREMENT, week TEXT NOT NULL, day TEXT NOT NULL, call_key TEXT NOT NULL, employee_id INTEGER NOT NULL, call_at INTEGER, evaluator TEXT NOT NULL, marks TEXT, critical TEXT, total REAL, notes TEXT, created_at INTEGER NOT NULL, UNIQUE(call_key, evaluator));
CREATE INDEX IF NOT EXISTS qa_evals_day ON qa_evals(day);
CREATE INDEX IF NOT EXISTS qa_evals_week ON qa_evals(week);
-- Karim 11-16: QA on the call center's own sheet (11 items out of 120), entered in the Marsad or imported from the sheet.
CREATE TABLE IF NOT EXISTS qa_scores (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, employee_id INTEGER, employee_name TEXT NOT NULL, phone TEXT, call_time TEXT, call_type TEXT, call_key TEXT, scores TEXT NOT NULL, total REAL NOT NULL, max_total REAL NOT NULL, pct REAL NOT NULL, notes TEXT, evaluator TEXT, source TEXT NOT NULL, ext_key TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS qa_scores_day ON qa_scores(day);
-- Karim 11-16: a management user takes calls like anyone, but has no break requests and is never picked for QA.
CREATE TABLE IF NOT EXISTS employee_flags (employee_id INTEGER PRIMARY KEY, manager INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL);
-- Karim 11-16: the customer-service sheet (complaints, comments and ratings from Talabat / the website / calls) and each
-- branch's rating of the day on Talabat (with the competitor's).
CREATE TABLE IF NOT EXISTS cs_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, platform TEXT NOT NULL, branch TEXT, customer TEXT, phone TEXT, order_no TEXT, rating INTEGER, comment TEXT, complaint TEXT, complaint_type TEXT, department TEXT, reached TEXT, action TEXT, by_name TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS cs_entries_day ON cs_entries(day);
CREATE TABLE IF NOT EXISTS cs_import_keys (key TEXT PRIMARY KEY, entry_id INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS call_reasons (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, hour INTEGER, status TEXT, reason TEXT NOT NULL, branch TEXT, detail TEXT, ext_key TEXT UNIQUE, created_at INTEGER NOT NULL, employee_id INTEGER, call_id TEXT, source TEXT);
CREATE TABLE IF NOT EXISTS call_reason_pending (employee_id INTEGER NOT NULL, call_id TEXT NOT NULL, phone TEXT, ended_at INTEGER NOT NULL, seconds INTEGER, PRIMARY KEY (employee_id, call_id));
CREATE INDEX IF NOT EXISTS call_reasons_day ON call_reasons(day);
CREATE TABLE IF NOT EXISTS cs_links (entry_id INTEGER PRIMARY KEY, platform TEXT, apex_no TEXT, sn TEXT, branch TEXT, employee TEXT, pilot TEXT, at INTEGER, out_at INTEGER);
CREATE TABLE IF NOT EXISTS cs_branch_day (day TEXT NOT NULL, branch TEXT NOT NULL, rating REAL, competitor REAL, by_name TEXT, at INTEGER NOT NULL, PRIMARY KEY(day, branch));
-- Karim 11-16: a website order came from the app or the website (WooCommerce created_via), for the orders-by-source sheet.
CREATE TABLE IF NOT EXISTS site_channels (id INTEGER PRIMARY KEY, via TEXT);
-- Karim 11-16: a finished day's numbers for the daily Excel reports (reports.js), built once.
CREATE TABLE IF NOT EXISTS report_days (day TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);
-- Karim 11-16 «تعليقات العملاء السلبيه علي الموقع في صفحه تقييم العميل»: each website order's customer rating (the app's
-- rating on the order) and each review sent from the website's review form (WooCommerce product reviews).
CREATE TABLE IF NOT EXISTS site_ratings (order_id INTEGER PRIMARY KEY, rating INTEGER, comment TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS site_reviews (id INTEGER PRIMARY KEY, day TEXT NOT NULL, product TEXT, rating INTEGER, review TEXT, reviewer TEXT, email TEXT, phone TEXT, order_id INTEGER, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS site_reviews_day ON site_reviews(day);
-- Karim 11-16: each branch's rating on Talabat and the competitor's (the other «الدهان», brown logo), read from Talabat's public pages.
CREATE TABLE IF NOT EXISTS talabat_ratings (day TEXT NOT NULL, branch TEXT NOT NULL, side TEXT NOT NULL, vendor_id TEXT, rate REAL, ratings INTEGER, at INTEGER NOT NULL, PRIMARY KEY(day, branch, side));
-- Karim 11-16: the customers' reviews on the Talabat portal (Reviews page, read by the main Talabat screen): stars, words, the order.
CREATE TABLE IF NOT EXISTS talabat_reviews (order_id TEXT PRIMARY KEY, vendor TEXT, branch TEXT, day TEXT NOT NULL, at INTEGER NOT NULL, rating INTEGER, text TEXT, seen_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS talabat_reviews_day ON talabat_reviews(day);
CREATE TABLE IF NOT EXISTS roster (employee_id INTEGER NOT NULL, day TEXT NOT NULL, start TEXT, end TEXT, off INTEGER NOT NULL DEFAULT 0, set_by TEXT, set_at INTEGER, PRIMARY KEY(employee_id, day));
-- تقرير البصمة (Karim 12-15): أول دخول وآخر خروج لكل موظف في يوم العمل، من ملف Excel؛ بيتحسب بس لما مفيش تسجيل في المرصد.
CREATE TABLE IF NOT EXISTS punch_days (employee_id INTEGER NOT NULL, day TEXT NOT NULL, first_in INTEGER, last_out INTEGER, punches INTEGER NOT NULL DEFAULT 0, set_by TEXT, set_at INTEGER, PRIMARY KEY(employee_id, day));
CREATE INDEX IF NOT EXISTS roster_day ON roster(day);
CREATE TABLE IF NOT EXISTS bot_cases (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, branch TEXT, chat_id TEXT, kind TEXT NOT NULL, needs TEXT NOT NULL, state TEXT NOT NULL, source TEXT, ref TEXT, code TEXT, text TEXT, from_name TEXT, msg_id INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, claimed_by TEXT, claimed_at INTEGER, outcome TEXT, outcome_note TEXT, done_by TEXT, done_at INTEGER, escalated_at INTEGER, parent_id INTEGER);
CREATE INDEX IF NOT EXISTS bot_cases_open ON bot_cases(state, needs);
CREATE INDEX IF NOT EXISTS bot_cases_day ON bot_cases(day);
CREATE TABLE IF NOT EXISTS bot_prompts (chat_id TEXT NOT NULL, message_id INTEGER NOT NULL, kind TEXT NOT NULL, case_id INTEGER, at INTEGER NOT NULL, PRIMARY KEY(chat_id, message_id));
CREATE TABLE IF NOT EXISTS bot_log (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, at INTEGER NOT NULL, branch TEXT, kind TEXT NOT NULL, asked TEXT, answer TEXT, case_id INTEGER);
CREATE INDEX IF NOT EXISTS bot_log_day ON bot_log(day);
CREATE TABLE IF NOT EXISTS telegram_config (id INTEGER PRIMARY KEY CHECK (id = 1), bot_token TEXT, bot_name TEXT, chat_id TEXT, chat_title TEXT, enabled INTEGER NOT NULL DEFAULT 0, rules TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS transfer_cache (day TEXT PRIMARY KEY, at INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS apex_customer_notes (source TEXT NOT NULL, ref TEXT NOT NULL, day TEXT NOT NULL, phone_last4 TEXT, phone_hash TEXT, cust_no TEXT, note TEXT, checked_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'none', PRIMARY KEY(source,ref));
CREATE INDEX IF NOT EXISTS apex_customer_notes_day ON apex_customer_notes(day);
CREATE TABLE IF NOT EXISTS translations (src TEXT PRIMARY KEY, ar TEXT NOT NULL, how TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS talabat_closures (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, outlet TEXT NOT NULL, name TEXT, branch TEXT, state TEXT NOT NULL, reason TEXT, until_text TEXT, raw TEXT, started_at INTEGER NOT NULL, ended_at INTEGER, alert_key TEXT);
CREATE INDEX IF NOT EXISTS talabat_closures_day ON talabat_closures(day);
CREATE TABLE IF NOT EXISTS telegram_log (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, employee_id INTEGER, text TEXT NOT NULL, created_at INTEGER NOT NULL, sent_at INTEGER, tries INTEGER NOT NULL DEFAULT 0, error TEXT);
CREATE INDEX IF NOT EXISTS telegram_log_time ON telegram_log(created_at);
CREATE INDEX IF NOT EXISTS telegram_log_kind_time ON telegram_log(kind, created_at);
CREATE INDEX IF NOT EXISTS telegram_log_unsent ON telegram_log(created_at) WHERE sent_at IS NULL;
-- 11-14: the outbox tick (every 5 s) and its expiry read only messages still to send; the unsent index above also holds
-- every expired or held message ever kept (hundreds of thousands), which D1 scanned each tick.
CREATE INDEX IF NOT EXISTS telegram_log_pending ON telegram_log(created_at) WHERE sent_at IS NULL AND tries < 5;
CREATE INDEX IF NOT EXISTS events_employee_time ON events(employee_id, occurred_at);
CREATE TABLE IF NOT EXISTS call_assignments (call_key TEXT PRIMARY KEY, employee_id INTEGER NOT NULL, decided_at INTEGER NOT NULL, decided_by TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS orders_days (day TEXT PRIMARY KEY, data TEXT NOT NULL, received_at INTEGER NOT NULL);
-- Karim 12-11: Arabicss «Not Queued» calls (the voice menu drops), one row per calendar date, replaced by each read of the page.
CREATE TABLE IF NOT EXISTS ivr_days (date TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS agent_days (date TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS follow_days (date TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);
-- Karim 12-12 «كل حاجة»: the other Arabicss pages (agent totals, inbound, outbound, softphone, overview, outbound and transfer call lists), one row per day and page.
CREATE TABLE IF NOT EXISTS arabicss_pages (day TEXT NOT NULL, view TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (day, view));
CREATE TABLE IF NOT EXISTS call_trace_raw (uniqueid TEXT PRIMARY KEY, day TEXT NOT NULL, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS call_trace_raw_day ON call_trace_raw(day);
CREATE TABLE IF NOT EXISTS call_traces (uniqueid TEXT PRIMARY KEY, day TEXT NOT NULL, phone TEXT, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS call_traces_day ON call_traces(day);
CREATE INDEX IF NOT EXISTS call_traces_phone ON call_traces(phone);
CREATE TABLE IF NOT EXISTS queue_state (id INTEGER PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS arabicss_day_counts (day TEXT PRIMARY KEY, am INTEGER NOT NULL, pm INTEGER NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS site_orders (id INTEGER PRIMARY KEY, day TEXT NOT NULL, status TEXT, fulfillment TEXT, total REAL, created_at INTEGER NOT NULL, modified_at INTEGER, notes_at INTEGER, received_at INTEGER, transfer_at INTEGER, branch TEXT, out_at INTEGER, driver TEXT, delivered_at INTEGER, scheduled INTEGER NOT NULL DEFAULT 0, scheduled_at INTEGER, transfers INTEGER, gone_at INTEGER);
CREATE INDEX IF NOT EXISTS site_orders_day ON site_orders(day);
CREATE TABLE IF NOT EXISTS site_cancel_notes (site_id INTEGER PRIMARY KEY, reason TEXT, at INTEGER);
CREATE TABLE IF NOT EXISTS site_dispatch_actors (site_id INTEGER PRIMARY KEY, actor TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS site_dispatch_events (site_id INTEGER NOT NULL, branch TEXT NOT NULL, driver TEXT NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (site_id, branch, driver, actor, at));
CREATE INDEX IF NOT EXISTS site_dispatch_events_at ON site_dispatch_events(at);
CREATE INDEX IF NOT EXISTS orders_days_received ON orders_days(received_at);
CREATE INDEX IF NOT EXISTS orders_days_day_received ON orders_days(day, received_at);
CREATE INDEX IF NOT EXISTS site_orders_created ON site_orders(created_at);
CREATE INDEX IF NOT EXISTS site_orders_scheduled ON site_orders(scheduled_at);   -- the transfer page's «day or scheduled in it» reads (338k rows / 30 min, 11-19)
CREATE TABLE IF NOT EXISTS talabat_orders (id TEXT PRIMARY KEY, day TEXT NOT NULL, vendor_id TEXT, store TEXT, status TEXT, billable TEXT, placed_at INTEGER, total REAL, received_at INTEGER, accept_seconds INTEGER, accepted_at INTEGER, picked_up_at INTEGER, delivered_at INTEGER, cancelled_at INTEGER, cancel_owner TEXT, cancel_reason TEXT, items TEXT, subtotal REAL, delivery_type TEXT, code TEXT, milestones TEXT, detail_at INTEGER, first_seen INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS talabat_orders_day ON talabat_orders(day);
CREATE INDEX IF NOT EXISTS talabat_orders_day_id ON talabat_orders(day, id);   -- 11-21: «customer-notes/pending» read 21,500 rows for 35
CREATE INDEX IF NOT EXISTS break_permissions_employee ON break_permissions(employee_id, created_at);   -- 11-21: every break check scanned all 905 rows
CREATE INDEX IF NOT EXISTS talabat_orders_updated ON talabat_orders(updated_at);   -- the «what to open next» query on every push (650k rows / 30 min, 11-19)
CREATE TABLE IF NOT EXISTS order_ingest (source TEXT NOT NULL, ref TEXT NOT NULL, observed_at INTEGER, detail_attempts INTEGER NOT NULL DEFAULT 0, detail_retry_at INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY(source, ref));
CREATE TABLE IF NOT EXISTS match_profiles (source TEXT NOT NULL, ref TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(source, ref));
CREATE TABLE IF NOT EXISTS site_links (site_id INTEGER PRIMARY KEY, day TEXT NOT NULL, apex_no TEXT, set_by TEXT, set_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS talabat_links (talabat_id TEXT PRIMARY KEY, day TEXT NOT NULL, apex_no TEXT, set_by TEXT, set_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS learning_evidence (source TEXT NOT NULL, ref TEXT NOT NULL, facts TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(source, ref));
-- Karim 09-11 («D1 DB is overloaded»): the learned facts are matched to their evidence by ref; without this index every
-- learned row read the whole evidence table (16 million rows per reading).
CREATE INDEX IF NOT EXISTS learning_evidence_ref ON learning_evidence(ref);
CREATE TABLE IF NOT EXISTS learned (kind TEXT NOT NULL, a TEXT NOT NULL, b TEXT NOT NULL, ref TEXT NOT NULL, value REAL, at INTEGER NOT NULL, PRIMARY KEY (kind, a, b, ref));
CREATE TABLE IF NOT EXISTS exception_reviews (key TEXT PRIMARY KEY, source TEXT, ref TEXT, day TEXT NOT NULL, verdict TEXT NOT NULL, reason TEXT, note TEXT, signature TEXT, by_name TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS exception_reviews_day ON exception_reviews(day);
CREATE TABLE IF NOT EXISTS cancel_owners (key TEXT PRIMARY KEY, day TEXT NOT NULL, source TEXT, ref TEXT, owner TEXT NOT NULL, name TEXT, reason_key TEXT, by_name TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS cancel_owners_day ON cancel_owners(day);
CREATE TABLE IF NOT EXISTS wa_identity (talabat_id TEXT PRIMARY KEY, phone_hash TEXT NOT NULL, verified_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS wa_claims (message_id INTEGER PRIMARY KEY, kind TEXT NOT NULL, token TEXT NOT NULL, claimed_at INTEGER NOT NULL, state TEXT NOT NULL, protocol INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS wa_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, talabat_id TEXT UNIQUE NOT NULL, day TEXT NOT NULL, phone TEXT, created_at INTEGER NOT NULL, welcome_at INTEGER, survey_at INTEGER, tries INTEGER NOT NULL DEFAULT 0, error TEXT, sending_at INTEGER);
CREATE INDEX IF NOT EXISTS wa_messages_day ON wa_messages(day);
CREATE TABLE IF NOT EXISTS apex_names (apex_name TEXT PRIMARY KEY, employee_id INTEGER NOT NULL, set_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS transfer_jobs (source TEXT NOT NULL, ref TEXT NOT NULL, day TEXT NOT NULL, state TEXT NOT NULL, employee_id INTEGER, employee_name TEXT, payment TEXT, note TEXT, at INTEGER NOT NULL, PRIMARY KEY(source, ref));
CREATE INDEX IF NOT EXISTS transfer_jobs_day ON transfer_jobs(day);
CREATE INDEX IF NOT EXISTS transfer_jobs_day_source_state ON transfer_jobs(day, source, state);   -- 11-21: «ref of the day's auto_done» read 6,720 rows
CREATE INDEX IF NOT EXISTS transfer_jobs_state_at ON transfer_jobs(state, at);   -- the writer's stuck/retry checks (11-14)
CREATE TABLE IF NOT EXISTS apex_cancels (order_no INTEGER PRIMARY KEY, day TEXT NOT NULL, sn TEXT, branch TEXT, text TEXT NOT NULL, seen_at INTEGER NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL, result TEXT, done_at INTEGER);
CREATE INDEX IF NOT EXISTS apex_cancels_day ON apex_cancels(day);
CREATE TABLE IF NOT EXISTS apex_cancel_notes (order_no INTEGER PRIMARY KEY, day TEXT NOT NULL, talabat_id TEXT, code TEXT, sn TEXT, branch TEXT, state TEXT NOT NULL, at INTEGER NOT NULL, result TEXT, done_at INTEGER);
CREATE INDEX IF NOT EXISTS apex_cancel_notes_state ON apex_cancel_notes(state, at);
`;

// Statements one by one (D1 runs one statement per call); comments removed.
const statements = sql => sql.replace(/--[^\n]*/g, '').split(';').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
const SCHEMA_STATEMENTS = [...statements(SCHEMA), ...statements(EXTRA_SCHEMA)];

// D1 workers may be started concurrently. Running all ~60 CREATE TABLE / INDEX commands
// on each cold isolate creates unnecessary write transactions and occasional 500 errors.
// A single read-only schema inspection safely skips migrations on already-ready databases.
// Missing tables, indexes or any legacy-added column still use the existing migrate() path.
const EXPECTED_SCHEMA = SCHEMA_STATEMENTS.map(sql => {
  const m = /^CREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX)\s+IF\s+NOT\s+EXISTS\s+([\w]+)/i.exec(sql);
  return m ? { type: m[1].toLowerCase(), name: m[2].toLowerCase() } : null;
}).filter(Boolean);
const REQUIRED_ADDED_COLUMNS = {
  events: ['extra'],
  break_requests: ['facts'],
  live_snapshots: ['wait_state'],
  telegram_log: ['reply_to', 'message_id', 'target', 'branch'],
  transfer_jobs: ['payload', 'result'],
  talabat_orders: ['code', 'milestones'],
  site_orders: ['transfers', 'total', 'scheduled', 'scheduled_at', 'gone_at'],
  bot_cases: ['apex_code'],
  cs_entries: ['complaint_type', 'department', 'area'],
  wa_messages: ['sending_at'],
  telegram_config: ['branch_chat_id', 'branch_chat_title'],
};
async function schemaReady(db) {
  try {
    const rows = await db.prepare("SELECT type, name, sql FROM sqlite_master WHERE type IN ('table','index')").all();
    const found = new Map(rows.map(r => [String(r.type).toLowerCase() + ':' + String(r.name).toLowerCase(), String(r.sql || '')]));
    if (!EXPECTED_SCHEMA.every(e => found.has(e.type + ':' + e.name))) return false;
    for (const [table, cols] of Object.entries(REQUIRED_ADDED_COLUMNS)) {
      const ddl = found.get('table:' + table) || '';
      if (!cols.every(col => new RegExp('\\b' + col + '\\b', 'i').test(ddl))) return false;
    }
    return true;
  } catch {
    return false; // schema absence or read error must not falsely mark the database ready
  }
}

const norm = p => p.map(v => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));

async function migrate(db) {
  await db.batch(SCHEMA_STATEMENTS.map(s => db.prepare(s).bind()));
  try { await db.prepare('SELECT apex_code FROM bot_cases LIMIT 0').all(); } catch { try { await db.prepare('ALTER TABLE bot_cases ADD COLUMN apex_code TEXT').run(); } catch {} }
  try { await db.prepare('SELECT wait_state FROM live_snapshots LIMIT 0').all(); } catch {
    try { await db.prepare('ALTER TABLE live_snapshots ADD COLUMN wait_state TEXT').run(); } catch {}
  }
  for (const column of ['complaint_type', 'department', 'area']) {
    try { await db.prepare('SELECT ' + column + ' FROM cs_entries LIMIT 0').all(); }
    catch { try { await db.prepare('ALTER TABLE cs_entries ADD COLUMN ' + column + ' TEXT').run(); } catch {} }
  }
  // What was known when a break was asked for and when it was decided (Karim 12-22).
  try { await db.prepare('SELECT facts FROM break_requests LIMIT 0').all(); } catch { try { await db.prepare('ALTER TABLE break_requests ADD COLUMN facts TEXT').run(); } catch {} }
  // Older local files: the events.extra column came later.
  try { await db.prepare('SELECT extra FROM events LIMIT 0').all(); } catch { await db.prepare('ALTER TABLE events ADD COLUMN extra TEXT').run(); }
  // Telegram follow-ups are sent as replies to the alert they close.
  try { await db.prepare('SELECT reply_to, message_id FROM telegram_log LIMIT 0').all(); } catch {
    for (const c of ['reply_to TEXT', 'message_id INTEGER']) { try { await db.prepare('ALTER TABLE telegram_log ADD COLUMN ' + c).run(); } catch {} }
  }
  // The automatic Apex transfer keeps the frozen order it sends and the writer's answer.
  try { await db.prepare('SELECT payload, result FROM transfer_jobs LIMIT 0').all(); } catch { for (const c of ['payload TEXT', 'result TEXT']) { try { await db.prepare('ALTER TABLE transfer_jobs ADD COLUMN ' + c).run(); } catch {} } }
  try { await db.prepare('SELECT code, milestones FROM talabat_orders LIMIT 0').all(); } catch { for (const c of ['code TEXT', 'milestones TEXT']) { try { await db.prepare('ALTER TABLE talabat_orders ADD COLUMN ' + c).run(); } catch {} } }
  try { await db.prepare('SELECT transfers FROM site_orders LIMIT 0').all(); } catch { try { await db.prepare('ALTER TABLE site_orders ADD COLUMN transfers INTEGER').run(); } catch {} }
  try { await db.prepare('SELECT total FROM site_orders LIMIT 0').all(); } catch { try { await db.prepare('ALTER TABLE site_orders ADD COLUMN total REAL').run(); } catch {} }
  try { await db.prepare('SELECT scheduled FROM site_orders LIMIT 0').all(); } catch { try { await db.prepare('ALTER TABLE site_orders ADD COLUMN scheduled INTEGER NOT NULL DEFAULT 0').run(); } catch {} }
  try { await db.prepare('SELECT scheduled_at FROM site_orders LIMIT 0').all(); } catch { try { await db.prepare('ALTER TABLE site_orders ADD COLUMN scheduled_at INTEGER').run(); } catch {} }
  try { await db.prepare('SELECT gone_at FROM site_orders LIMIT 0').all(); } catch { try { await db.prepare('ALTER TABLE site_orders ADD COLUMN gone_at INTEGER').run(); } catch {} }
  // Two groups: the call center's (default) and the branch managers' (target = 'branches').
  try { await db.prepare('SELECT target FROM telegram_log LIMIT 0').all(); } catch { try { await db.prepare('ALTER TABLE telegram_log ADD COLUMN target TEXT').run(); } catch {} }
  try { await db.prepare('SELECT sending_at FROM wa_messages LIMIT 0').all(); } catch { try { await db.prepare('ALTER TABLE wa_messages ADD COLUMN sending_at INTEGER').run(); } catch {} }
  try { await db.prepare('SELECT branch FROM telegram_log LIMIT 0').all(); } catch { try { await db.prepare('ALTER TABLE telegram_log ADD COLUMN branch TEXT').run(); } catch {} }
  try { await db.prepare('SELECT branch_chat_id, branch_chat_title FROM telegram_config LIMIT 0').all(); } catch {
    for (const c of ['branch_chat_id TEXT', 'branch_chat_title TEXT']) { try { await db.prepare('ALTER TABLE telegram_config ADD COLUMN ' + c).run(); } catch {} }
  }
}

// 11-30: D1 sometimes answers «overloaded / too many resources» to a single read; a read can safely be asked again (writes never are).
const D1_BUSY = /D1.{0,40}(?:overload|too many resources)/i;
async function readAgain(run, seen = () => {}) {
  for (let n = 0; ; n++) {
    try { return await run(); }
    catch (e) { const busy = D1_BUSY.test([e?.message, e?.cause?.message].filter(Boolean).join(' ')); if (busy) seen(); if (n >= 2 || !busy) throw e; await new Promise(ok => setTimeout(ok, 250 * (n + 1))); }
  }
}

function d1Adapter(d1) {
  const st = (sql, p) => d1.prepare(sql).bind(...norm(p));
  // Karim 09-11, «D1 DB is overloaded»: how many rows each statement reads in this copy of the server (D1's own count),
  // so the heaviest are known from /api/health/errors. Only the statement's text is kept, never its values.
  const stats = new Map();
  // 12-26: when the database last said it is busy (also when asking again worked): the background work of this copy waits a little.
  let busyAt = 0; const seen = () => { busyAt = Date.now(); };
  const writeOnce = async run => { try { return await run(); } catch (e) { if (D1_BUSY.test([e?.message, e?.cause?.message].filter(Boolean).join(' '))) seen(); throw e; } };
  const note = (sql, meta) => {
    const k = String(sql).replace(/\s+/g, ' ').trim().slice(0, 140);
    const x = stats.get(k) || { sql: k, n: 0, rows: 0, ms: 0 };
    x.n++; x.rows += Number(meta?.rows_read) || 0; x.ms += Number(meta?.duration) || 0;
    if (!stats.has(k) && stats.size < 400) stats.set(k, x);
  };
  return {
    kind: 'd1',
    underPressure: () => Date.now() - busyAt < 15000,
    prepare: sql => ({
      all: async (...p) => { const r = await readAgain(() => st(sql, p).all(), seen); note(sql, r.meta); return r.results; },
      get: async (...p) => { note(sql, null); return (await readAgain(() => st(sql, p).first(), seen)) ?? undefined; },   // first() gives no row count
      run: async (...p) => { const r = await writeOnce(() => st(sql, p).run()); note(sql, r.meta); return { changes: r.meta?.changes ?? 0, lastInsertRowid: Number(r.meta?.last_row_id ?? 0) }; },
      bind: (...p) => ({ sql, params: norm(p) }),
    }),
    batch: async list => {
      if (!list.length) return [];
      const out = await writeOnce(() => d1.batch(list.map(b => st(b.sql, b.params))));
      out.forEach((r, i) => note(list[i].sql, r.meta));
      return out.map(r => ({ rows: r.results, changes: r.meta?.changes ?? 0, lastInsertRowid: Number(r.meta?.last_row_id ?? 0) }));
    },
    // Karim 11-20 (slow reports): this copy's counters now, and what changed since — so a slow request can name its heaviest statements.
    snapshot: () => new Map([...stats].map(([k, x]) => [k, { n: x.n, rows: x.rows, ms: x.ms }])),
    diffTop: (snap, n = 5) => [...stats.values()].map(x => { const b = snap?.get(x.sql); return { sql: x.sql, n: x.n - (b?.n || 0), rows: x.rows - (b?.rows || 0), ms: Math.round(x.ms - (b?.ms || 0)) }; })
      .filter(x => x.n > 0).sort((a, b) => b.rows - a.rows || b.ms - a.ms).slice(0, n),
    heaviest: (n = 15) => [...stats.values()].sort((a, b) => b.rows - a.rows).slice(0, n).map(x => ({ ...x, ms: Math.round(x.ms) })),
  };
}

export { SCHEMA, SCHEMA_STATEMENTS, schemaReady, migrate, d1Adapter, norm };

