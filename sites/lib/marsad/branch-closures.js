// إغلاق الفروع على طلبات (Karim 01-11): when a branch closes (or turns busy) on Talabat, the call center (not the branch's
// group) hears it at once — with the reason and until when, as Talabat's own page says — and again when it opens, with how long it
// was closed. Every closure is kept for admin's report. Read from the Talabat screen (the page's own data, nothing clicked).
import { addDays, businessDay, dayWindow, isOperating, iso, validDate } from './time.js';
import { parseJson } from './order-match.js';

// Talabat outlet → Apex branch name (the branch groups are named after Apex's branches).
export const OUTLET_BRANCH = { '760858': 'التجمع', '608556': 'مدينة نصر', '802223': 'مدينتى' };
const STATE_AR = { OPEN: 'مفتوح', CLOSED: 'مقفول', CLOSED_TODAY: 'مقفول النهارده', BUSY: 'مشغول', PAUSED: 'موقوف مؤقتًا', OFFLINE: 'أوفلاين', UNAVAILABLE: 'مش متاح', OUTSIDE_SCHEDULE: 'خارج مواعيد العمل', CHECKOUT: 'قبل قفل آخر اليوم', CHECKIN: 'مستني تأكيد الفتح' };
const stateAr = s => STATE_AR[String(s || '').toUpperCase()] || String(s || 'غير معروف');
const clock = ms => new Date(ms).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
const mins = ms => { const m = Math.round(ms / 60000); return m < 60 ? m + ' دقيقة' : Math.floor(m / 60) + ' ساعة' + (m % 60 ? ' و' + (m % 60) + ' دقيقة' : ''); };
// Whatever Talabat's item says about why and until when (its field names are not fixed).
const pick = (raw, re) => { for (const [k, v] of Object.entries(raw || {})) if (re.test(k) && v && v !== 'null' && v !== 'undefined') return String(v).slice(0, 200); return null; };
const reasonOf = raw => pick(raw, /reason|cause|comment|note/i);
const untilOf = raw => pick(raw, /until|till|reopen|endsAt|end_?time|closedTo|expires/i);
const untilText = v => { if (!v) return null; const t = Date.parse(v); return Number.isFinite(t) ? clock(t) : v; };

// «وقت الغلق» (Karim 12-25: «مده الغلق… قفلنا قد اي في اليوم بسبب الضغط، يعني عدم الاتاحه أثناء مواعيد العمل»): how many minutes each branch did not
// take Talabat orders inside the working hours. Not counted: Talabat's own closing at the end of its schedule, its step before it (CHECKOUT) and
// the morning before the branch starts. Under two minutes is not a closing: until 12-25 screens that disagreed wrote one every minute.
// rows: every record that touches the day. A branch with no record at all that day is left out (it was not read), one that only closed for the night is 0.
const NOT_PRESSURE = /^(?:OUTSIDE_SCHEDULE|CHECKOUT|CHECKIN|OPEN)$/;
export function closedSpells(rows, day, now, nameOf) {
  const w = dayWindow(day), by = new Map(), out = {}, chain = new Map();
  for (const r of [...rows].sort((a, b) => a.started_at - b.started_at)) {
    const end = r.ended_at ?? now, k = nameOf(r), state = r.state || '';
    // CHECKIN (Talabat waits for the branch to say it is there) follows the night every morning; one that begins in the middle of the day is a
    // stop like the others (Nasr City 24 December, 4:42 to 4:53 م). The night: everything on end with Talabat's own closing, or begun before opening.
    if (/^(?:OUTSIDE_SCHEDULE|CHECKIN)$/.test(state)) { const c = chain.get(k), on = c && r.started_at - c.end <= 15 * 60000; chain.set(k, { end: Math.max(end, on ? c.end : 0), night: (on && c.night) || state === 'OUTSIDE_SCHEDULE' || r.started_at < w.open }); }
    if (r.started_at >= w.end || end <= w.start) continue;
    if (!by.has(k)) by.set(k, []);
    if ((NOT_PRESSURE.test(state) && !(state === 'CHECKIN' && !chain.get(k).night)) || end - r.started_at < 2 * 60000) continue;
    const a = Math.max(r.started_at, w.open), b = Math.min(end, w.operatingEnd, now); if (b > a) by.get(k).push([a, b]);
  }
  for (const [k, l] of by) {   // two records over the same time are one stop
    out[k] = [];
    for (const [a, b] of l.sort((x, y) => x[0] - y[0])) { const e = out[k].at(-1); if (e && a <= e[1]) e[1] = Math.max(e[1], b); else out[k].push([a, b]); }
  }
  return out;
}
export const closedMinutes = (...x) => Object.fromEntries(Object.entries(closedSpells(...x)).map(([k, l]) => [k, Math.round(l.reduce((n, [a, b]) => n + b - a, 0) / 60000)]));
// The records that touch the days from … to (one may have started the day before).
export const closureRows = (db, from, to) => db.prepare('SELECT day, branch, name, outlet, state, started_at, ended_at FROM talabat_closures WHERE day BETWEEN ? AND ? ORDER BY started_at').all(addDays(from, -1), to);

function setup(app) {
  const { db } = app;
  const setting = async k => (await db.prepare('SELECT value FROM settings WHERE key = ?').get(k))?.value ?? null;
  const put = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
  const log = (key, kind, text, target, branch, replyTo) => db.prepare('INSERT OR IGNORE INTO telegram_log (key, kind, employee_id, text, created_at, reply_to, sent_at, target, branch) VALUES (?,?,?,?,?,?,?,?,?)')
    .bind(key, kind, null, text, Date.now(), replyTo || null, null, target, branch || null);

  // Called by the Talabat push with the screen's outlets: [{ outlet, name, state, raw }].
  // 12-25: several screens report every branch each minute, and one whose page is behind said «closed» while another said «open»: a closing
  // and an opening were written (and announced) every minute. A branch changes only when a screen itself saw it change, or when no other
  // screen of the last 3 minutes still says what is known.
  app.talabatAvailability = async (list, now, screen = '') => {
    if (!Array.isArray(list) || !list.length) return;
    const cur = parseJson(await setting('talabat_availability'), {}), was0 = JSON.stringify(cur), writes = [], sid = String(screen || '-').slice(0, 12);
    for (const x of list.slice(0, 10)) {
      const outlet = String(x?.outlet || '').replace(/\D/g, '').slice(0, 12); if (!outlet) continue;
      const state = String(x.state || '').toUpperCase().slice(0, 30), raw = x.raw && typeof x.raw === 'object' ? x.raw : {};
      const was = cur[outlet], branch = OUTLET_BRANCH[outlet] || null, name = branch || String(x.name || outlet).slice(0, 80);
      const open = state === 'OPEN';
      const seen = Object.fromEntries(Object.entries(was?.seen || {}).filter(([, v]) => now - v.at < 15 * 60000)), mine = seen[sid];
      const held = was && was.state !== state && (!mine || mine.s === state) && Object.entries(seen).some(([k, v]) => k !== sid && v.s === was.state && now - v.at < 3 * 60000);
      seen[sid] = { s: state, at: mine?.s === state && now - mine.at < 45000 ? mine.at : now };
      if (held) { cur[outlet] = { ...was, seen }; continue; }
      if (!was || was.state !== state) {
        // Closed (or busy…) now: one message to the branch's group and one to the call center; the closure is recorded.
        if (!open && (!was || was.state === 'OPEN' || was.state == null)) {
          const reason = reasonOf(raw), until = untilText(untilOf(raw)), key = 'talabat:closed:' + outlet + ':' + now;
          const text = '🛵 طلبات | ⛔ فرع ' + name + ' اتقفل على طلبات الساعة ' + clock(now) + '\nالحالة: ' + stateAr(state) + (reason ? '\nالسبب: ' + reason : '\nالسبب: طلبات ماكتبتش سبب') + (until ? '\nلحد: ' + until : '');
          const alert = isOperating(now);
          if (alert) writes.push(log(key, 'talabatClosed', text, 'online', branch));   // Karim 01-11: the call center only, not the branch's group
          writes.push(db.prepare('INSERT INTO talabat_closures (day, outlet, name, branch, state, reason, until_text, raw, started_at, ended_at, alert_key) VALUES (?,?,?,?,?,?,?,?,?,NULL,?)')
            .bind(businessDay(now), outlet, String(x.name || '').slice(0, 120), branch, state, reason, until, JSON.stringify(raw).slice(0, 1500), now, alert ? key : null));
          cur[outlet] = { state, since: now, key: alert ? key : null };
        } else if (open && was && was.state !== 'OPEN') {
          // Open again: the reply under the closing message, with how long it was closed.
          const text = '🛵 طلبات | ✅ فرع ' + name + ' رجع فتح على طلبات الساعة ' + clock(now) + (was.since ? '\nكان مقفول ' + mins(now - was.since) + ' (من ' + clock(was.since) + ')' : '');
          if (was.key) writes.push(log('resolved:' + was.key, 'talabatClosed', text, 'online', branch, was.key));
          writes.push(db.prepare('UPDATE talabat_closures SET ended_at = ? WHERE outlet = ? AND ended_at IS NULL').bind(now, outlet));
          cur[outlet] = { state, since: now, key: null };
        } else {
          // Closed → another closed state (busy → closed…): the record follows; no new message.
          // A stop for pressure and Talabat's own closing at the end of the day are two things: each has its own line (12-25).
          if (was && !open && (NOT_PRESSURE.test(was.state || '') !== NOT_PRESSURE.test(state) || was.state === 'CHECKOUT')) {
            writes.push(db.prepare('UPDATE talabat_closures SET ended_at = ? WHERE outlet = ? AND ended_at IS NULL').bind(now, outlet));
            writes.push(db.prepare('INSERT INTO talabat_closures (day, outlet, name, branch, state, reason, until_text, raw, started_at, ended_at, alert_key) VALUES (?,?,?,?,?,?,?,?,?,NULL,?)')
              .bind(businessDay(now), outlet, String(x.name || '').slice(0, 120), branch, state, reasonOf(raw), untilText(untilOf(raw)), JSON.stringify(raw).slice(0, 1500), now, was.key || null));
          } else writes.push(db.prepare('UPDATE talabat_closures SET state = ? WHERE outlet = ? AND ended_at IS NULL').bind(state, outlet));
          cur[outlet] = { ...was, state };
        }
      }
      cur[outlet] = { ...cur[outlet], seen };
    }
    const next = JSON.stringify(cur); if (next === was0) return;
    writes.push(db.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('talabat_availability', next));
    await db.batch(writes.filter(Boolean));
  };

  // Admin: the closures of a period, each with its length (still closed: until now).
  app.route('GET', '/api/talabat/closures', async ctx => {
    await app.requireAdmin(ctx);
    const to = validDate(String(ctx.query.to || '')) ? ctx.query.to : businessDay(ctx.now), from = validDate(String(ctx.query.from || '')) ? ctx.query.from : to;
    const rows = await db.prepare('SELECT * FROM talabat_closures WHERE day BETWEEN ? AND ? ORDER BY started_at DESC LIMIT 500').all(from, to);
    const now = parseJson(await setting('talabat_availability'), {});
    // What the report counts: the stops inside the working hours, per branch.
    const near = await closureRows(db, from, to), counted = {};
    for (let day = from, n = 0; day <= to && n < 93; day = addDays(day, 1), n++) for (const [k, l] of Object.entries(closedSpells(near, day, ctx.now, r => r.branch || r.name || r.outlet))) {
      const c = counted[k] ||= { stops: 0, minutes: 0 }; c.stops += l.length; c.minutes += l.reduce((t, [a, b]) => t + b - a, 0) / 60000;
    }
    return { from, to, counted: Object.entries(counted).map(([branch, c]) => ({ branch, stops: c.stops, minutes: Math.round(c.minutes) })), now: Object.entries(now).map(([outlet, v]) => ({ outlet, branch: OUTLET_BRANCH[outlet] || outlet, state: v.state, stateAr: stateAr(v.state), since: iso(v.since) })),
      list: rows.map(r => ({ branch: r.branch || r.name || r.outlet, state: r.state, stateAr: stateAr(r.state), reason: r.reason, until: r.until_text, from: iso(r.started_at), to: iso(r.ended_at),
        minutes: Math.round(((r.ended_at || ctx.now) - r.started_at) / 60000), open: !r.ended_at, raw: parseJson(r.raw, {}) })) };
  });
}

export { setup };
