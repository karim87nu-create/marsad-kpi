// أسباب المكالمات (Karim 12-05): the sheet the employees fill by hand for every call they take — the call's reason (an order for
// a branch, a wrong number, an area we do not deliver to, a price question, …), whether it succeeded, and a short detail (for
// «اوت زون» the area). It is imported once (the file is read in the admin page, sent in parts) and shown next to the calls, so the
// reasons behind the calls that never became orders can be seen. Phone numbers are not kept.
import { businessDay, validDate, dayWindow, addDays } from './time.js';

const norm = v => String(v ?? '').normalize('NFKC').replace(/[\p{M}ـ\\]/gu, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
// [pattern on the normalized text, reason, branch]
const REASONS = [
  [/^اوردر ?تجمع|^تجمع$/, 'أوردر', 'التجمع'], [/^اوردر ?م ?\.? ?نصر|^اوردر مدينه نصر|^م ?نصر$|^مدينه نصر$/, 'أوردر', 'مدينة نصر'], [/^اوردر مد(?:ي)?نتي|^مدينتي$/, 'أوردر', 'مدينتي'],
  [/متابعه اوردر/, 'متابعة أوردر'], [/رقم (?:خط|حط)ا|مكالمه خطا|مكلمه خطا/, 'رقم خطأ'], [/^اوت ?زو+ن|خارج (?:ال)?نطاق/, 'خارج نطاق التوصيل'], [/اسباب اخر/, 'أسباب أخرى'],
  [/خط ?(?:ال)?فا?صل/, 'الخط فصل'], [/اداره اخر|ادارة اخر|الاداره الاخر|الادارة الاخر/, 'الإدارة الأخرى'], [/استفسار عن (?:ال)?اسعار/, 'استفسار عن الأسعار'],
  [/استفسار عن (?:ال)?منيو/, 'استفسار عن المنيو'], [/اصناف غير متوفر|منتجات غير متوفر/, 'أصناف غير متوفرة'], [/شكاو/, 'شكاوى'], [/تعديل/, 'تعديل أو إضافة'],
];
const ORDER = 'أوردر';
// One row of the sheet → { status, reason, branch, detail }, or null when no reason is recognised. The columns shift from row to row
// (the phone sometimes sits where the status should be), so each cell is read for what it is.
export function classify(input) {
  const cells = (Array.isArray(input) ? input : []).map(c => String(c ?? '').trim()).filter(Boolean).slice(0, 6);
  let status = null, reason = null, branch = null; const rest = [];
  for (const c of cells) {
    const t = norm(c);
    if (/^غير ناجح/.test(t)) status = 'غير ناجحة'; else if (/^ناجح/.test(t)) status = 'ناجحة';
    else if (/^[\d.+\s-]+$/.test(t) && t.replace(/\D/g, '').length >= 9) continue;
    else if (!reason) { const hit = REASONS.find(([re]) => re.test(t)); if (hit) { reason = hit[1]; branch = hit[2] || null; } else rest.push(c); }
    else rest.push(c);
  }
  if (!reason) return null;
  if (!status && reason === ORDER) status = 'ناجحة';
  return { status, reason, branch, detail: rest.join(' ').replace(/\s+/g, ' ').slice(0, 80) || null };
}

// The reasons an employee picks after a call (Karim 12-05). `reason` / `branch` are the same words the old sheet is imported with.
export const REASON_LIST = [
  { key: 'order_tagamoa', label: 'أوردر تجمع', reason: 'أوردر', branch: 'التجمع' },
  { key: 'order_nasr', label: 'أوردر مدينة نصر', reason: 'أوردر', branch: 'مدينة نصر' },
  { key: 'order_madinaty', label: 'أوردر مدينتي', reason: 'أوردر', branch: 'مدينتي' },
  { key: 'track_order', label: 'متابعة أوردر', reason: 'متابعة أوردر' },
  { key: 'wrong_number', label: 'رقم خطأ', reason: 'رقم خطأ' },
  { key: 'out_zone', label: 'أوت زون (برة النطاق)', reason: 'خارج نطاق التوصيل', detail: 'area' },
  { key: 'other_dept', label: 'الإدارة الأخرى', reason: 'الإدارة الأخرى' },
  { key: 'prices', label: 'استفسار عن الأسعار', reason: 'استفسار عن الأسعار' },
  { key: 'menu', label: 'استفسار عن المنيو', reason: 'استفسار عن المنيو' },
  { key: 'unavailable', label: 'أصناف غير متوفرة', reason: 'أصناف غير متوفرة' },
  { key: 'complaint', label: 'شكوى', reason: 'شكاوى' },
  { key: 'modify', label: 'تعديل أو إضافة', reason: 'تعديل أو إضافة' },
  { key: 'line_cut', label: 'الخط فصل', reason: 'الخط فصل' },
  { key: 'other', label: 'أسباب أخرى', reason: 'أسباب أخرى', detail: 'text' },
];
const MIN_CALL_SECONDS = 3, PENDING_WINDOW = 12 * 3600000;

function setup(app) {
  const { db, fail } = app;
  let cache = new Map();
  const setting = async k => (await db.prepare('SELECT value FROM settings WHERE key = ?').get(k))?.value ?? null;
  const required = async () => (await setting('call_reason_required')) !== '0';
  // Calls this employee finished (3 seconds or more, in the last 12 hours) that have no reason yet. Oldest first.
  // 12-05: kept in a small table of its own (a call joins it when it ends, leaves it when its reason is given). The first version
  // looked for «ended and no reason» inside the events table for every poll of every employee and overloaded D1.
  async function pending(employeeId, now, limit = 30) {
    const rows = await db.prepare('SELECT call_id, phone, ended_at, seconds FROM call_reason_pending WHERE employee_id = ? AND ended_at >= ? ORDER BY ended_at LIMIT ?')
      .all(employeeId, now - PENDING_WINDOW, limit);
    return rows.map(r => ({ callId: r.call_id, phoneEnd: String(r.phone || '').replace(/\D/g, '').slice(-4), endedAt: r.ended_at, seconds: r.seconds || 0 }));
  }
  // The statements sessions.js adds beside an event: a finished call waits for its reason; a reason clears it.
  app.callReasonPendingWrites = (employee, type, ev, occurred) => {
    const callId = String(ev?.callId ?? '').slice(0, 80); if (!callId) return [];
    if (type === 'call_reason') return [db.prepare('DELETE FROM call_reason_pending WHERE employee_id = ? AND call_id = ?').bind(employee.id, callId)];
    const seconds = Math.round(Number(ev?.durationSeconds));
    if (type !== 'agentunlinked' || !(seconds >= MIN_CALL_SECONDS)) return [];
    return [db.prepare(`INSERT OR IGNORE INTO call_reason_pending (employee_id, call_id, phone, ended_at, seconds) SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM call_reasons WHERE ext_key = ?)`)
      .bind(employee.id, callId, ev?.phone == null ? null : String(ev.phone).slice(0, 40), occurred, seconds, 'e|' + employee.id + '|' + callId)];
  };
  app.callReasonsPending = async (employeeId, now) => (await required()) ? (await pending(employeeId, now, 1)).length : 0;
  // The event «call_reason» from the extension: validated here, written to the sheet table (the latest reason of a call wins).
  app.callReasonStatement = (session, employee, ev, occurred) => {
    const callId = String(ev.callId || '').slice(0, 80), item = REASON_LIST.find(r => r.key === String(ev.payload?.reasonKey || ''));
    if (!callId || !item) fail(400, 'invalid_reason');
    const detail = String(ev.payload?.detail ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || null;
    if (item.detail && (!detail || detail.length < 2)) fail(400, 'detail_required');
    const status = item.reason === 'أوردر' ? 'ناجحة' : 'غير ناجحة';
    return db.prepare(`INSERT INTO call_reasons (day, status, reason, branch, detail, ext_key, created_at, employee_id, call_id, source) VALUES (?,?,?,?,?,?,?,?,?,'live')
      ON CONFLICT(ext_key) DO UPDATE SET status = excluded.status, reason = excluded.reason, branch = excluded.branch, detail = excluded.detail, created_at = excluded.created_at`)
      .bind(businessDay(occurred), status, item.reason, item.branch || null, detail, 'e|' + employee.id + '|' + callId, occurred, employee.id, callId);
  };
  app.route('GET', '/api/session/call-reasons', async ctx => {
    const { session } = await app.requireSession(ctx);
    return { reasons: REASON_LIST.map(({ key, label, detail }) => ({ key, label, detail: detail || null })), required: await required(), pending: await pending(session.employee_id, ctx.now) };
  });
  app.route('PUT', '/api/call-reasons/setting', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    await db.prepare("INSERT INTO settings (key, value) VALUES ('call_reason_required', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(ctx.body?.required === false ? '0' : '1');
    await app.audit('call_reason_required', null, { actor: who.name, required: ctx.body?.required !== false });
    return { ok: true };
  });
  app.route('POST', '/api/call-reasons/import', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const list = Array.isArray(ctx.body?.rows) ? ctx.body.rows.slice(0, 500) : [];
    const writes = []; let bad = 0;
    for (const x of list) {
      const day = String(x.day || '').slice(0, 10);
      if (!validDate(day) || day > businessDay(ctx.now) || day < '2026-01-01') { bad++; continue; }
      const c = classify(x.cells);
      if (!c) { bad++; continue; }
      const { status, reason, branch, detail } = c;
      const key = 'x|' + day + '|' + (x.time ?? '') + '|' + reason + '|' + (branch || '') + '|' + (status || '') + '|' + (detail || '') + '|' + (Number(x.n) || 0);
      writes.push(db.prepare('INSERT OR IGNORE INTO call_reasons (day, status, reason, branch, detail, ext_key, created_at) VALUES (?,?,?,?,?,?,?)').bind(day, status, reason, branch, detail, key.slice(0, 300), ctx.now));
    }
    let added = 0;
    for (let i = 0; i < writes.length; i += 100) for (const r of await db.batch(writes.slice(i, i + 100))) added += r?.changes || 0;
    if (added) { cache = new Map(); await app.audit('call_reasons_import', null, { actor: who.name, added }); }
    return { ok: true, added, skipped: writes.length - added, bad };
  });

  // Use the call's completion time for coverage; a reason saved after the 09:00 Cairo
  // rollover still covers that call. Repeated end events for the same agent/call count once.
  const completedCalls = extra => `WITH completed AS (
    SELECT employee_id, call_id, MIN(id) AS event_id
      FROM events
      WHERE event_type = 'agentunlinked' AND occurred_at >= ? AND occurred_at < ?
        AND duration_seconds >= ? AND employee_id IS NOT NULL
        AND call_id IS NOT NULL AND call_id <> '' ${extra}
      GROUP BY employee_id, call_id
  )`;
  const reasonJoin = "cr.ext_key = ('e|' || c.employee_id || '|' || c.call_id) AND cr.source = 'live'";
  function rangeFor(query) {
    const from = String(query.from || ''), to = String(query.to || '');
    if (!validDate(from) || !validDate(to) || from > to) fail(400, 'اختار فترة صحيحة');
    return { from, to, args: [dayWindow(from).start, dayWindow(to).end, MIN_CALL_SECONDS] };
  }

  app.route('GET', '/api/call-reasons/missing', async ctx => {
    await app.requireAdmin(ctx);
    const { args } = rangeFor(ctx.query);
    const employee = String(ctx.query.employee || ''), cursor = String(ctx.query.cursor || '0');
    if ((employee && (!/^\d+$/.test(employee) || !Number.isSafeInteger(+employee) || +employee < 1))
      || !/^\d+$/.test(cursor) || !Number.isSafeInteger(+cursor)) fail(400, 'اختيارات التقرير غير صحيحة');
    if (employee) args.push(+employee);
    const pageSize = 100;
    const rows = await db.prepare(`${completedCalls(employee ? 'AND employee_id = ?' : '')}
      SELECT ev.id, ev.occurred_at, ev.duration_seconds, ev.extension, ev.phone, e.name, c.employee_id
        FROM completed c JOIN events ev ON ev.id = c.event_id
        LEFT JOIN employees e ON e.id = c.employee_id
        LEFT JOIN call_reasons cr ON ${reasonJoin}
      WHERE cr.id IS NULL AND c.event_id > ? ORDER BY c.event_id LIMIT ?`).all(...args, +cursor, pageSize + 1);
    return { nextCursor: rows.length > pageSize ? rows[pageSize - 1].id : null,
      rows: rows.slice(0, pageSize).map(r => ({ employeeId: r.employee_id,
        name: r.name || 'موظف #' + r.employee_id, day: businessDay(r.occurred_at), endedAt: r.occurred_at,
        seconds: r.duration_seconds, extension: r.extension || null,
        phoneEnd: String(r.phone || '').replace(/\D/g, '').slice(-4) || null })) };
  });

  app.route('GET', '/api/call-reasons', async ctx => {
    await app.requireAdmin(ctx);
    const { from, to, args } = rangeFor(ctx.query);
    const k = from + '|' + to, hit = cache.get(k);
    if (hit && ctx.now - hit.at < 60000) return hit.v;
    const [byReason, byDay, zones, range] = await Promise.all([
      db.prepare("SELECT reason, branch, COUNT(*) AS n, SUM(status = 'ناجحة') AS ok FROM call_reasons WHERE day BETWEEN ? AND ? GROUP BY reason, branch ORDER BY n DESC").all(from, to),
      db.prepare("SELECT day, COUNT(*) AS n, SUM(reason = 'أوردر') AS orders FROM call_reasons WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day").all(from, to),
      db.prepare("SELECT detail, COUNT(*) AS n FROM call_reasons WHERE day BETWEEN ? AND ? AND reason = 'خارج نطاق التوصيل' AND detail IS NOT NULL GROUP BY detail ORDER BY n DESC LIMIT 40").all(from, to),
      db.prepare('SELECT MIN(day) AS first, MAX(day) AS last, COUNT(*) AS n FROM call_reasons').get(),
    ]);
    const coverageRows = await db.prepare(`${completedCalls('')}
      SELECT c.employee_id AS id, e.name, COUNT(*) AS calls, COUNT(cr.id) AS tagged,
        SUM(cr.reason = 'أوردر') AS orders, SUM(cr.reason = 'رقم خطأ') AS wrong,
        SUM(cr.reason = 'خارج نطاق التوصيل') AS zone
      FROM completed c LEFT JOIN employees e ON e.id = c.employee_id
        LEFT JOIN call_reasons cr ON ${reasonJoin}
      GROUP BY c.employee_id, e.name ORDER BY calls DESC, c.employee_id`).all(...args);
    const people = coverageRows.map(r => ({ id: r.id, name: r.name || 'موظف #' + r.id,
      calls: r.calls, tagged: r.tagged, missing: r.calls - r.tagged, orders: r.orders || 0, wrong: r.wrong || 0, zone: r.zone || 0 }));
    const liveCoverage = people.reduce((a, r) => ({ calls: a.calls + r.calls, tagged: a.tagged + r.tagged, missing: a.missing + r.missing }),
      { calls: 0, tagged: 0, missing: 0 });
    const total = byReason.reduce((n, r) => n + r.n, 0);
    const v = { from, to, total, minSeconds: MIN_CALL_SECONDS, coverage: { first: range?.first || null, last: range?.last || null, all: range?.n || 0 },
      reasons: byReason.map(r => ({ reason: r.reason, branch: r.branch, n: r.n, ok: r.ok || 0 })), days: byDay.map(r => ({ day: r.day, n: r.n, orders: r.orders || 0 })),
      required: await required(), liveCoverage, people, zones: zones.map(r => ({ area: r.detail, n: r.n })) };
    cache.set(k, { at: ctx.now, v }); if (cache.size > 20) cache.delete(cache.keys().next().value);
    return v;
  });
}
export { setup };
