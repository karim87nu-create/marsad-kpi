import { randomUUID } from './security.js';
import { businessDay, dayWindow, iso, validDate } from './time.js';

const PERMISSION_MS = 60000;
const PENDING_MS = 30 * 60000;
const APPROVED_MS = 15 * 60000;
const MINUTES = [15, 30, 45, 60];

function setup(app) {
  const { db, fail } = app;

  // Every employee screen asks for its requests every few seconds; tidying the old ones once in 20 seconds is enough
  // (Karim 09-11: «D1 DB is overloaded» — this ran four updates, one joining the events, on every ask).
  let tidiedAt = 0;
  const expireRequests = now => { if (now - tidiedAt < 20000) return Promise.resolve(); tidiedAt = now; return tidy(now); };
  const tidy = now => db.batch([
    db.prepare(`UPDATE break_requests SET status = 'completed' WHERE status = 'starting' AND EXISTS
      (SELECT 1 FROM break_permissions p WHERE p.id = break_requests.permission_id AND p.used_at IS NOT NULL AND EXISTS
        (SELECT 1 FROM events b JOIN events e ON e.session_id = b.session_id AND e.id > b.id
          WHERE b.session_id = p.session_id AND b.event_type = 'break_start' AND json_extract(COALESCE(b.extra, '{}'), '$.breakPermissionId') = p.id
          AND e.event_type IN ('break_end','break_end_unknown') AND e.occurred_at >= b.occurred_at))`).bind(),
    db.prepare("UPDATE break_requests SET status = 'expired' WHERE status = 'pending' AND created_at < ?").bind(now - PENDING_MS),
    db.prepare("UPDATE break_requests SET status = 'expired' WHERE status = 'approved' AND decided_at < ?").bind(now - APPROVED_MS),
    db.prepare(`UPDATE break_requests SET status = 'cancelled' WHERE status IN ('pending','approved','starting') AND EXISTS
      (SELECT 1 FROM employee_sessions s WHERE s.id = break_requests.session_id AND (s.revoked_at IS NOT NULL OR s.expires_at <= ?))`).bind(now),
  ]);

  const policy = (employeeId, now) => app.breakPolicy(employeeId, now);   // engine.js
  // An employee screen asks every 5 seconds; its break balance is worked out at most every 15 seconds (any action
  // the employee takes — a request, a start — works it out fresh).
  const recent = new Map();
  const cachedPolicy = async (employeeId, now) => {
    const c = recent.get(employeeId);
    if (c && now - c.at < 15000) return c.value;
    const value = await policy(employeeId, now);
    if (recent.size > 500) recent.clear();
    recent.set(employeeId, { at: now, value });
    return value;
  };

  const shapeForEmployee = r => ({ id: r.id, status: r.status, reasonId: r.reason_id, reason: r.reason, requestKind: r.request_kind, requestedMinutes: r.requested_minutes, createdAt: iso(r.created_at), decidedAt: iso(r.decided_at) });

  async function issuePermission(session, now, allowed, grace, requestId = null) {
    const id = randomUUID();
    await db.prepare('INSERT INTO break_permissions (id, session_id, employee_id, extension, request_id, allowed_seconds, grace_seconds, created_at, expires_at) SELECT ?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM break_permissions WHERE session_id = ? AND used_at IS NULL AND expires_at > ?)')
      .run(id, session.id, session.employee_id, session.extension, requestId, allowed, grace, now, now + PERMISSION_MS, session.id, now);
    const p = await db.prepare('SELECT * FROM break_permissions WHERE session_id = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1').get(session.id, now);
    if (!p || (p.request_id || null) !== requestId) fail(409, 'permission_pending');
    return { permissionId: p.id, expiresAt: p.expires_at, allowedSeconds: p.allowed_seconds, graceSeconds: p.grace_seconds };
  }

  const parse = v => { try { return JSON.parse(v) || {}; } catch { return {}; } };
  const keep = (id, patch) => db.prepare("UPDATE break_requests SET facts = json_patch(COALESCE(facts, '{}'), ?) WHERE id = ?").run(JSON.stringify(patch), id).catch(() => {});
  // What a finished extra break really took: read once from the day's events, then kept. A few at a time.
  async function keepActual(rows, now) {
    const w = dayWindow(businessDay(now));
    for (const r of rows.filter(r => r.status === 'completed' && !r.kept.actual && r.created_at >= w.start).slice(0, 3)) {
      const p = (await app.breakLedger(r.employee_id, now)).periods.find(p => p.requestId === r.id && !p.running);
      if (!p) continue;
      r.kept.actual = { startedAt: iso(p.at), seconds: p.seconds, overSeconds: Math.max(0, p.seconds - r.requested_minutes * 60) };
      await keep(r.id, { actual: r.kept.actual });
    }
  }

  async function requireReady(session, now) {
    if (!session.extension) fail(409, 'extension_required');
    if (!await app.sessionReady(session, now)) fail(409, 'not_ready');
  }

  app.route('GET', '/api/break-requests', async ctx => {
    await expireRequests(ctx.now);
    if (ctx.header('x-employee-session')) {
      const { session } = await app.requireSession(ctx);
      const w = dayWindow(businessDay(ctx.now));
      const requests = await db.prepare('SELECT * FROM break_requests WHERE employee_id = ? AND created_at >= ? ORDER BY created_at DESC').all(session.employee_id, w.start);
      return { breakPolicy: await cachedPolicy(session.employee_id, ctx.now), requests: requests.map(shapeForEmployee) };
    }
    const who = await app.requireAdmin(ctx);
    // Today's by default; ?from&to is the log of a chosen period.
    const today = businessDay(ctx.now), from = validDate(String(ctx.query.from || '')) ? ctx.query.from : today, to = validDate(String(ctx.query.to || '')) ? ctx.query.to : from;
    if (to < from || (Date.parse(to) - Date.parse(from)) / 86400000 > 92) fail(400, 'اختار فترة صحيحة لحد 93 يوم');
    const rows = await db.prepare(`SELECT r.*, e.name AS employee_name FROM break_requests r JOIN employees e ON e.id = r.employee_id
      WHERE r.created_at >= ? AND r.created_at < ? ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC LIMIT ?`).all(dayWindow(from).start, dayWindow(to).end, from === to ? 200 : 1000);
    for (const r of rows) r.kept = parse(r.facts);
    await keepActual(rows, ctx.now);
    for (const r of rows) if (r.status === 'pending') r.now = await app.breakFactsLive(r, ctx.now);
    return {
      canDecide: ['admin', 'supervisor'].includes(who.role), from, to,
      requests: rows.map(r => ({ id: r.id, employee: r.employee_name, extension: r.extension, reason: r.reason, requestKind: r.request_kind,
        requestedMinutes: r.requested_minutes, createdAt: iso(r.created_at), status: r.status, decidedBy: r.decided_by,
        decidedAt: iso(r.decided_at), expiresAt: r.status === 'pending' ? iso(r.created_at + PENDING_MS) : null, note: r.kept.note || null, facts: r.now || r.kept.decision || r.kept.request || null, actual: r.kept.actual || null })),
    };
  });

  app.route('POST', '/api/break-requests', async ctx => {
    await tidy(ctx.now);   // a new request or a decision always sees the current state
    const b = ctx.body;
    if (['approve', 'reject'].includes(b.action)) {
      const who = await app.requireAdmin(ctx, 'write');
      const r = await db.prepare('SELECT * FROM break_requests WHERE id = ?').get(String(b.id));
      if (!r) fail(404, 'الطلب غير موجود');
      if (r.status !== 'pending') fail(409, 'الطلب اتغير؛ حدّث القائمة');
      const u = await db.prepare("UPDATE break_requests SET status = ?, decided_at = ?, decided_by = ? WHERE id = ? AND status = 'pending'").run(b.action === 'approve' ? 'approved' : 'rejected', ctx.now, who.name, r.id);
      if (!u.changes) fail(409, 'الطلب اتغير؛ حدّث القائمة');
      const f = await app.breakFacts(r.employee_id, ctx.now, r.requested_minutes), note = String(b.note || '').trim().slice(0, 300) || null;
      await keep(r.id, { ...(f ? { decision: f } : {}), ...(note ? { note } : {}) });
      await app.audit('break_request_decided', r.employee_id, { actor: who.name, status: b.action, requestedMinutes: r.requested_minutes, ...(note ? { note } : {}), answeredAfterSeconds: Math.round((ctx.now - r.created_at) / 1000),
        ...(f ? { breakNumber: f.number, workedSeconds: f.since?.seconds ?? null, breakTotalSeconds: f.totalSeconds, readyThen: f.team.ready, waitingThen: f.team.waiting } : {}), requestId: r.id });
      return { ok: true };
    }
    const { session } = await app.requireSession(ctx);
    if (b.action === 'cancel_permission') {
      const p = await db.prepare('SELECT * FROM break_permissions WHERE id = ? AND session_id = ?').get(String(b.permissionId || ''), session.id);
      if (!p) fail(404, 'permission_not_found');
      const result = await db.prepare('UPDATE break_permissions SET expires_at = 0 WHERE id = ? AND session_id = ? AND used_at IS NULL').run(p.id, session.id);
      if (!result.changes) fail(409, 'permission_already_used');
      return { ok: true };
    }
    const p = await policy(session.employee_id, ctx.now);
    if (b.action === 'regular_start') {
      await requireReady(session, ctx.now);
      if (app.callReasonsPending && await app.callReasonsPending(session.employee_id, ctx.now)) fail(409, 'call_reasons_pending');
      if (!p.regularAvailable) fail(409, 'approval_required');
      const grace = p.startsUsed === 0 ? p.graceSeconds : 0;
      return { ...await issuePermission(session, ctx.now, p.nextAllowedSeconds, grace), breakPolicy: p };
    }
    if (b.action === 'request') {
      // Karim 11-16: management users take calls but are not in the break requests.
      if (app.isManager && await app.isManager(session.employee_id)) fail(409, 'الحساب ده إداري: مفيش طلبات بريك');
      if (p.regularAvailable) fail(409, 'regular_break_available');
      const id = String(b.id || '');
      if (!/^break-request:[0-9a-f-]{36}$/.test(id)) fail(400, 'invalid_request');
      const existing = await db.prepare('SELECT * FROM break_requests WHERE id = ?').get(id);
      if (existing) return { request: shapeForEmployee(existing), breakPolicy: p };
      if (await db.prepare("SELECT 1 FROM break_requests WHERE employee_id = ? AND status IN ('pending','approved','starting') AND created_at > ?").get(session.employee_id, ctx.now - PENDING_MS)) fail(409, 'permission_pending');
      if (!session.extension) fail(409, 'extension_required');
      const minutes = MINUTES.includes(Number(b.requestedMinutes)) ? Number(b.requestedMinutes) : 15;
      await db.prepare('INSERT OR IGNORE INTO break_requests (id, employee_id, session_id, extension, reason_id, reason, request_kind, requested_minutes, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(id, session.employee_id, session.id, session.extension, String(b.reasonId || '2').slice(0, 10), String(b.reason || 'بريك إضافي').slice(0, 100), 'additional', minutes, 'pending', ctx.now);
      const f = await app.breakFacts(session.employee_id, ctx.now, minutes);
      if (f) await keep(id, { request: f });
      return { request: shapeForEmployee(await db.prepare('SELECT * FROM break_requests WHERE id = ?').get(id)), breakPolicy: p };
    }
    if (b.action === 'start') {
      const r = await db.prepare('SELECT * FROM break_requests WHERE id = ?').get(String(b.id));
      if (!r || r.employee_id !== session.employee_id || r.status !== 'approved') fail(409, 'request_changed');
      await requireReady(session, ctx.now);
      if (app.callReasonsPending && await app.callReasonsPending(session.employee_id, ctx.now)) fail(409, 'call_reasons_pending');
      const permission = await issuePermission(session, ctx.now, r.requested_minutes * 60, 0, r.id);
      await db.prepare('UPDATE break_requests SET permission_id = ? WHERE id = ?').run(permission.permissionId, r.id);
      return { ...permission, breakPolicy: p };
    }
    fail(400, 'invalid_action');
  });
}

export { setup };
