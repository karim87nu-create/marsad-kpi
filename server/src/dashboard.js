import { freshSnapshot } from './ring-evidence.js';
// Admin read endpoints. All numbers come from engine.js.
import { businessDay, validDate, iso } from './time.js';
import { memo } from './memo.js';
import { unpackWaitState, waitsForDay } from './queue-wait.js';

function setup(app) {
  const { db, fail } = app;
  const rangeMemo = memo(app);
  const date = ctx => { const today = businessDay(ctx.now), d = ctx.query.date || today; if (!validDate(d) || d > today) fail(400, 'تاريخ غير صحيح'); return d; };

  const parseHms = v => { const m = /^(\d+):(\d{2}):(\d{2})$/.exec(String(v || '').trim()); return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null; };
  // Now: employees' states and the customers waiting. Cheap; the admin page asks every second.
  app.route('GET', '/api/live', async ctx => {
    await app.requireAdmin(ctx);
    const [snap, employees, pending] = await Promise.all([app.latestLive(), app.live(ctx.now), db.prepare("SELECT COUNT(*) n FROM break_requests WHERE status = 'pending'").get()]);
    const { waiting, uncertain } = waitsForDay(unpackWaitState(snap), ctx.now);
    const fresh = snap && freshSnapshot(snap.observed_at, ctx.now);
    const shape = r => {
      const s = r.enteredAt == null ? null : Math.max(0, Math.round((snap.observed_at - r.enteredAt) / 1000));
      const wait = s == null ? null : [Math.floor(s / 3600), String(Math.floor(s % 3600 / 60)).padStart(2, '0'), String(s % 60).padStart(2, '0')].join(':');
      return { queue: r.queue, phone: r.phone, enteredAt: r.enteredAt, wait };
    };
    // Karim 12-12 «بترن عند مين»: the agents Arabicss marks as ringing, read from the snapshot already in hand (no extra query).
    let ringing = [];
    if (fresh && String(snap.rows).includes('Ringing')) {
      try { ringing = JSON.parse(snap.rows).filter(r => String(r[10]).trim() === 'Ringing' && /^\d{1,8}$/.test(String(r[1]))).slice(0, 40).map(r => ({ ext: String(r[1]), since: snap.observed_at - (parseHms(r[8]) || 0) * 1000, phone: String(r[9] || '') })).map(r => {
        const matches = employees.filter(e => String(e.extension) === r.ext && ['ready','on_call','break'].includes(e.state) && Number.isFinite(Date.parse(e.since)) && Date.parse(e.since) <= snap.observed_at);
        return {...r, employeeId: matches.length === 1 ? matches[0].employeeId : null, name: matches.length === 1 ? matches[0].name : ''};
      }); } catch {}
    }
    return {
      serverNow: iso(ctx.now), employees, ringing,
      queue: snap ? { observedAt: iso(snap.observed_at), stale: !fresh, freshForSeconds: 12,
        waiting: fresh ? waiting.map(shape) : [], uncertain: (fresh ? uncertain : [...waiting, ...uncertain]).map(shape), active: fresh ? snap.active : null } : null,
      pendingBreaks: pending.n,
    };
  });

  // One data day: KPIs, employees, calls, missed calls, states.
  app.route('GET', '/api/day', async ctx => {
    await app.requireAdmin(ctx);
    if (!(ctx.query.to || ctx.query.from)) return app.heavy('day', date(ctx), ctx.now);
    const from = ctx.query.from || date(ctx), to = ctx.query.to || date(ctx), today = businessDay(ctx.now);
    if (from === to) { if (!validDate(from) || from > today) fail(400, 'اختار فترة صحيحة من وإلى'); return app.heavy('day', from, ctx.now); }
    if (ctx.query.rows === '1') return app.heavy('rangeRows', from, to, ctx.now);
    if (ctx.query.ready === '1') return await app.heavy('rangeSum', from, to, ctx.now, { detail: false, ready: true }) || { notReady: true };
    return rangeMemo('range|' + from + '|' + to, to >= today ? 30000 : 180000, ctx.now, () => app.heavy('rangeSum', from, to, ctx.now));
  });

  // The last hours minute by minute (the "now" screen's pulse bar and time travel).
  app.route('GET', '/api/pulse', async ctx => {
    await app.requireAdmin(ctx);
    return app.heavy('pulse', ctx.now, Number(ctx.query.minutes) || 180);
  });

  // The order of the seats on the "now" screen, shared by every admin.
  app.route('GET', '/api/now-layout', async ctx => {
    await app.requireAdmin(ctx);
    const row = await db.prepare("SELECT value FROM settings WHERE key = 'now_layout'").get();
    let order = []; try { order = JSON.parse(row?.value || '[]'); } catch {}
    return { order: Array.isArray(order) ? order : [] };
  });
  app.route('POST', '/api/now-layout', async ctx => {
    await app.requireAdmin(ctx, 'write');
    const order = ctx.body?.order;
    if (!Array.isArray(order) || order.length > 500 || order.some(x => typeof x !== 'string' && typeof x !== 'number' || String(x).length > 64)) fail(400, 'ترتيب غير صحيح');
    const clean = [...new Set(order.map(String))];
    await db.prepare("INSERT INTO settings (key, value) VALUES ('now_layout', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(clean));
    return { order: clean };
  });

  // Who could have answered one missed call.
  app.route('GET', '/api/missed', async ctx => {
    await app.requireAdmin(ctx);
    const r = await app.heavy('missedContext', date(ctx), Number(ctx.query.index), ctx.now);
    if (!r) fail(404, 'المكالمة غير موجودة');
    return r;
  });
}

export { setup };
