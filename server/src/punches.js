// تقرير البصمة (Karim 12-15 «لو الادخال ما تمش علي المرصد»): first-in and last-out of each employee per working day, imported from the
// fingerprint report's Excel file. It never replaces Marsad's own record: the day's attendance uses it only when the employee has no
// Marsad session that day (see perf.js).
import { validDate, cairoToUtc } from './time.js';

const stamp = t => {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/.exec(String(t || '').trim());
  return m ? cairoToUtc(+m[1], +m[2], +m[3], +m[4], +m[5]) : null;
};

function setup(app) {
  const { db, fail } = app;
  app.route('GET', '/api/punches', async ctx => {
    await app.requireAdmin(ctx);
    const from = String(ctx.query.from || ''), to = String(ctx.query.to || from);
    if (!validDate(from) || !validDate(to)) fail(400, 'اختار فترة صحيحة');
    const rows = await db.prepare('SELECT * FROM punch_days WHERE day BETWEEN ? AND ? ORDER BY day, employee_id LIMIT 5000').all(from, to);
    return { rows: rows.map(r => ({ employeeId: r.employee_id, day: r.day, firstIn: r.first_in, lastOut: r.last_out, punches: r.punches, setBy: r.set_by })) };
  });
  // rows: [{ employeeId, day, in: 'YYYY-MM-DD HH:MM', out: 'YYYY-MM-DD HH:MM' | null, punches?: n }] — Cairo local times.
  app.route('POST', '/api/punches', async ctx => {
    const who = await app.requireAdmin(ctx, 'write');
    const rows = Array.isArray(ctx.body?.rows) ? ctx.body.rows.slice(0, 1500) : [];
    if (!rows.length) fail(400, 'مفيش صفوف للحفظ');
    const known = new Set((await db.prepare('SELECT id FROM employees WHERE deleted_at IS NULL').all()).map(r => r.id));
    const writes = [];
    for (const r of rows) {
      const id = Number(r?.employeeId), day = String(r?.day || ''), a = stamp(r?.in), b = r?.out ? stamp(r.out) : null;
      if (!known.has(id) || !validDate(day) || (a == null && b == null) || (a != null && b != null && b < a)) fail(400, 'صف غير صحيح: ' + (r?.day || '') + ' ' + (r?.employeeId || ''));
      writes.push(db.prepare('INSERT INTO punch_days (employee_id, day, first_in, last_out, punches, set_by, set_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(employee_id, day) DO UPDATE SET first_in = excluded.first_in, last_out = excluded.last_out, punches = excluded.punches, set_by = excluded.set_by, set_at = excluded.set_at')
        .bind(id, day, a, b, Math.max(0, Math.min(99, Number(r.punches) || 0)), who.name, ctx.now));
    }
    await db.batch(writes);
    await app.audit('punches_imported', null, { actor: who.name, rows: writes.length });
    return { ok: true, saved: writes.length };
  });
}
export { setup };
