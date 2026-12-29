// Karim 12-29 («وتقارير الشهر مثلا او اكتر»): a month was worked out from every signal and every call of its 31 days on each ask (658,000 rows,
// ten times a copy's memory), so the page stopped or answered 500. A finished day is now worked out once and kept as its totals; a period adds the
// kept days up. A kept day carries the fingerprint of what it was made from (its log, decisions, assigned calls, roster, Apex day, punches, hours):
// when any of them changes it is worked out again. The first ask of a long period works for a few seconds, says how many days are ready
// (202 «building») and goes on with the next ask; at night the missing days are prepared one a minute.
import { RULES, addDays, dayWindow, businessDay, cairoParts, iso } from './time.js';
import { TUNE } from './tune.js';
import { memo } from './memo.js';

const V = 'v1', BUDGET_MS = 12000, WARM_DAYS = 93, MAX_DAYS = 93;
// The next day's calls decide «called again within 24 hours», and its log is still being read until it is over.
const SETTLE_MS = 27 * 3600000;
const daysOf = (from, to) => { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; };
const COUNTS = ['calls', 'recordedCalls', 'pendingCalls', 'shortAbandoned', 'answered', 'abandoned', 'unclassifiedAbandoned', 'unknownStatuses', 'answeredWithinThreshold', 'missingWaits', 'totalRecords', 'afterHours', 'unclassified'];

// The same rules as arabicss.js metrics(), from the days' own totals: percentages come from the added counts, never from daily percentages.
export function addReports(list) {
  const out = Object.fromEntries(COUNTS.map(k => [k, list.reduce((n, r) => n + (r[k] || 0), 0)]));
  const got = list.filter(r => r.answered > 0), sum = k => got.every(r => r[k] != null) ? got.reduce((n, r) => n + Math.round(r[k] * r.answered), 0) : null;
  const clean = !out.unknownStatuses && !out.unclassifiedAbandoned, wait = sum('asa'), talk = sum('meanCallSeconds');
  return { ...out, asa: out.answered && wait != null ? wait / out.answered : null, sla: clean && wait != null && out.calls ? out.answeredWithinThreshold / out.calls * 100 : null,
    abandonmentRate: clean && out.calls ? out.abandoned / out.calls * 100 : null, meanCallSeconds: out.answered && talk != null ? talk / out.answered : null };
}

// The half hours of a period: one row for each half hour of the clock, its calls added up and its people averaged over the days.
const clockOf = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function addSlots(days) {
  const by = new Map(), r1 = v => Math.round(v * 10) / 10;
  for (const slots of days) for (const s of slots || []) { const k = clockOf.format(new Date(s.start)); (by.get(k) || by.set(k, []).get(k)).push(s); }
  return [...by.values()].map(list => {
    const n = k => list.reduce((t, s) => t + (s[k] || 0), 0), calls = n('calls'), answered = n('answered'), whole = (k, w) => list.every(s => !s[w] || s[k] != null);
    return { start: list[0].start, operating: list[0].operating, days: list.length, calls, answered, abandoned: n('abandoned'), shortAbandoned: n('shortAbandoned'), pendingCalls: n('pendingCalls'),
      sla: calls && whole('sla', 'calls') ? list.reduce((t, s) => t + (s.sla || 0) * s.calls, 0) / calls : null, asa: answered && whole('asa', 'answered') ? list.reduce((t, s) => t + (s.asa || 0) * s.answered, 0) / answered : null,
      ready: r1(n('ready') / list.length), onCall: r1(n('onCall') / list.length), onBreak: r1(n('onBreak') / list.length),
      waitingMax: list.some(s => s.waitingMax != null) ? Math.max(...list.map(s => s.waitingMax ?? 0)) : null, longestWait: list.some(s => s.longestWait != null) ? Math.max(...list.map(s => s.longestWait ?? 0)) : null, samples: n('samples') };
  });
}

export function setup(app) {
  const { db, fail } = app;
  const settled = (d, now) => now >= dayWindow(d).end + SETTLE_MS;

  // What each day was made from, for a whole period in a few small reads.
  async function sigs(from, to) {
    const a = dayWindow(from).start - 36 * 3600000, z = dayWindow(to).end;
    const [logs, decisions, assigned, roster, apex, punches] = await Promise.all([
      db.prepare('SELECT date, id, verified_total v, MAX(imported_at) m FROM history_reports WHERE date BETWEEN ? AND ? GROUP BY date').all(from, addDays(to, 2)),
      db.prepare('SELECT d.id, s.issued_at at FROM shift_decisions d JOIN employee_sessions s ON s.id = d.session_id WHERE s.issued_at BETWEEN ? AND ?').all(a, z),
      db.prepare('SELECT substr(call_key, 1, 10) day, COUNT(*) n, MAX(decided_at) m FROM call_assignments WHERE call_key >= ? AND call_key < ? GROUP BY 1').all(from, addDays(to, 2)),
      db.prepare("SELECT day, group_concat(employee_id || ':' || COALESCE(start, '') || '-' || COALESCE(end, '') || ':' || off) r FROM (SELECT * FROM roster WHERE day BETWEEN ? AND ? ORDER BY day, employee_id) GROUP BY day").all(from, to),
      db.prepare('SELECT day, received_at at FROM orders_days WHERE day BETWEEN ? AND ?').all(from, to),
      db.prepare('SELECT day, COUNT(*) n, MAX(set_at) m FROM punch_days WHERE day BETWEEN ? AND ? GROUP BY day').all(from, to)]);
    const by = (rows, k = 'day') => new Map(rows.map(r => [r[k], r])), L = by(logs, 'date'), S = by(assigned), R = by(roster), O = by(apex), P = by(punches);
    const log = d => { const r = L.get(d); return r ? r.id + '.' + r.v : '-'; }, two = (m, d) => { const r = m.get(d); return r ? r.n + '.' + r.m : '-'; };
    const rules = [RULES.openHour, RULES.operatingEndHour, TUNE.shiftEndAuto, TUNE.shiftEndGraceMin].join('.');
    return new Map(daysOf(from, to).map(d => {
      const w = dayWindow(d), mine = decisions.filter(x => x.at >= w.start - 36 * 3600000 && x.at < w.end);
      return [d, [V, rules, log(d), log(addDays(d, 1)), log(addDays(d, 2)), mine.length + '.' + Math.max(0, ...mine.map(x => x.id)), two(S, d), two(S, addDays(d, 1)), O.get(d)?.at ?? '-', two(P, d), R.get(d)?.r || '-'].join('|')];
    }));
  }

  async function build(d, now, fresh = false) {
    const day = await app.day(d, now), perf = await app.perfDay(d, now, fresh), { missed, unattributed, report, queues, attribution } = day.history || {};
    return {
      core: { date: d, window: day.window, report, queues, attribution, employees: day.employees, perf: { team: perf.team, staff: perf.staff || [], employees: [...perf.employees.values()].map(({ entered, ...e }) => e) } },
      detail: { missed, unattributed, slots: day.slots },
    };
  }
  const building = new Map();
  function keep(d, now, sig) {
    const key = d + '|' + sig;
    if (!building.has(key)) building.set(key, build(d, now, true).then(async v => {
      await db.prepare('INSERT INTO day_sums (day, sig, core, detail, at) VALUES (?,?,?,?,?) ON CONFLICT(day) DO UPDATE SET sig = excluded.sig, core = excluded.core, detail = excluded.detail, at = excluded.at')
        .run(d, sig, JSON.stringify(v.core), JSON.stringify(v.detail), now).catch(() => {});
      return v;
    }).finally(() => building.delete(key)));
    return building.get(key);
  }

  // The totals of each day of a period. ready: only when every finished day is already kept (null otherwise), so a comparison never starts a long work.
  async function read(from, to, now, { detail = false, ready = false } = {}) {
    const days = daysOf(from, to);
    if (days.length > MAX_DAYS) fail(400, 'أكبر فترة ' + MAX_DAYS + ' يوم؛ قسّمها على مرتين');
    const want = await sigs(from, to), have = new Map();
    for (let i = 0; i < days.length; i += 31) {
      const part = days.slice(i, i + 31);
      for (const r of await db.prepare('SELECT day, sig, core' + (detail ? ', detail' : '') + ' FROM day_sums WHERE day BETWEEN ? AND ?').all(part[0], part.at(-1)))
        if (r.sig === want.get(r.day)) have.set(r.day, { core: JSON.parse(r.core), detail: detail ? JSON.parse(r.detail) : null });
    }
    const todo = days.filter(d => !have.has(d)), cold = todo.filter(d => settled(d, now)), t0 = Date.now();
    if (ready && cold.length) return null;
    const stop = () => fail(202, 'building', { building: { done: have.size, total: days.length } });
    for (const [i, d] of cold.entries()) { if (i && Date.now() - t0 > BUDGET_MS) stop(); have.set(d, await keep(d, now, want.get(d))); }
    if (cold.length && todo.length > cold.length && Date.now() - t0 > BUDGET_MS / 2) stop();
    for (const d of todo) if (!have.has(d)) have.set(d, await build(d, now));
    return days.map(d => have.get(d));
  }
  // The KPI page asks for the team and for the performance of the same days at the same time: one read serves both.
  const recent = memo(app, 6);
  app.daySums = (from, to, now, o = {}) => o.ready || o.detail ? read(from, to, now, o) : recent(from + '|' + to, 10000, now, () => read(from, to, now, o));

  // At night, one missing day a minute, the newest first: the month is ready before anyone asks for it.
  let next = 0;
  app.afterRequest(async now => {
    if (now < next || app.config.shadow) return;
    next = now + 60000;
    const hour = cairoParts(now).hour; if (hour < 3 || hour >= 9) return;
    try {
      const mine = await db.prepare("INSERT INTO settings (key, value) VALUES ('day_sums_tick', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(value AS INTEGER) <= ?").run(String(now), now - 55000);
      if (!mine.changes) return;
      const today = businessDay(now), start = addDays(today, -WARM_DAYS), first = (await db.prepare('SELECT MIN(date) d FROM history_reports').get())?.d;
      if (!first) return;
      const kept = new Set((await db.prepare('SELECT day FROM day_sums WHERE day >= ? AND sig LIKE ?').all(start, V + '|%')).map(r => r.day));
      const day = daysOf(first > start ? first : start, today).reverse().find(d => settled(d, now) && !kept.has(d));
      if (!day) { next = now + 3600000; return; }
      await app.daySums(day, day, now);
    } catch {}
  });
}
