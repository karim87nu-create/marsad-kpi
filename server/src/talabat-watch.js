// Talabat orders that never reached the Marsad (Karim 12-31, #2045: Madinaty's first order of the day, 11:13; its live page sent nothing
// before 11:34 and nobody was told). Two checks, shown on the live pages (the home page and «التحويلات لايف»), not sent on Telegram:
// 1) a number missing from a branch's sequence, counted from the last number of the day before, so the day's first order counts too
//    (15–30 December: 9,350 orders, and nearly every missing number was a cancelled order seen without its number);
// 2) a branch with no live screen sending, from the start of the day, whether or not another branch's screen is alive.
// The branch's own screen is then asked to read today's Order History (extension 3.1.105), so the missing order comes by itself.
import { addDays, businessDay, dayWindow, iso, isOperating } from './time.js';
import { parseJson } from './order-match.js';
import { TUNE } from './tune.js';

const MIN = 60000, ALIVE = 4 * MIN, MAX_RUN = 5;
const timeOf = o => Number(o.placed_at || o.received_at || o.first_seen || 0);
const byId = (a, b) => String(a.id).length - String(b.id).length || (String(a.id) < String(b.id) ? -1 : 1);

// rows: today's orders and the last ones of the day before ({ id, code, store, day, status, placed_at, received_at, first_seen }).
export function missingNumbers(rows, { day, now, branchOf, waitMs = 3 * MIN }) {
  const by = new Map(), bare = [];
  for (const o of rows) {
    const c = Number(o.code), b = branchOf(o.store);
    if (!Number.isInteger(c) || c <= 0) { bare.push({ o, b, t: timeOf(o) }); continue; }
    if (b) (by.get(b) || by.set(b, []).get(b)).push({ o, c, t: timeOf(o) });
  }
  const out = [];
  for (const [branch, list] of by) {
    const before = list.filter(x => x.o.day < day).sort((a, b) => byId(a.o, b.o)).pop();
    const today = list.filter(x => x.o.day === day); if (!today.length) continue;
    const base = before || [...today].sort((a, b) => byId(a.o, b.o))[0];
    // The numbers go round at 9999: each one is counted by how far it is after the first.
    const steps = new Map([[0, base]]);
    for (const x of today) { const d = (x.c - base.c + 10000) % 10000; if (d < 5000) steps.set(d, x); }
    const at = [...steps.keys()].sort((a, b) => a - b);
    for (let i = 1; i < at.length; i++) {
      const n = at[i] - at[i - 1] - 1; if (n < 1 || n > MAX_RUN) continue;   // a longer jump is Talabat numbering again, not lost orders
      const prev = steps.get(at[i - 1]), next = steps.get(at[i]);
      if (now - Number(next.o.first_seen || next.t) < waitMs) continue;      // it may still be on its way
      const from = Math.min(prev.t, next.t) - 2 * MIN, to = Math.max(prev.t, next.t) + 2 * MIN;
      const near = bare.filter(x => (x.b === branch || !x.b) && x.t >= from && x.t <= to);
      const codes = Array.from({ length: n }, (_, k) => String((base.c + at[i - 1] + 1 + k) % 10000)).filter(c => c !== '0');
      if (codes.length === 1 && near.length === 1 && near[0].b === branch) { out.push({ branch, code: codes[0], known: near[0].o.id }); continue; }
      if (near.length >= codes.length) continue;   // those are the orders seen without their numbers
      for (const code of codes) out.push({ branch, code, before: String(prev.c), after: String(next.c), prevAt: prev.t, nextAt: next.t });
    }
  }
  return out;
}

function setup(app) {
  const { db, fail } = app;
  const setting = async k => (await db.prepare('SELECT value FROM settings WHERE key = ?').get(k))?.value ?? null;
  const put = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  const branchOf = s => s ? app.talabat.storeName(s) : null;

  // The day before does not change: read once a day by each copy of the server.
  let past = { day: null, rows: [] };
  async function lastOf(day) {
    if (past.day !== day) past = { day, rows: await db.prepare('SELECT id, code, store, day, status, placed_at, received_at, first_seen FROM talabat_orders WHERE day = ? AND code IS NOT NULL').all(addDays(day, -1)) };
    return past.rows;
  }
  let seen = { at: 0, value: null };
  app.talabatWatch = async (now, { fresh = false } = {}) => {
    if (!fresh && seen.value && now >= seen.at && now - seen.at < 20000) return seen.value;
    const day = businessDay(now), before = await lastOf(day);
    const rows = await db.prepare('SELECT id, code, store, day, status, placed_at, received_at, first_seen FROM talabat_orders WHERE day = ?').all(day);
    const found = missingNumbers([...before, ...rows], { day, now, branchOf });
    // One number missing and one order seen without its number between the same two: it is that number.
    const known = found.filter(g => g.known);
    if (known.length) { await db.batch(known.map(g => db.prepare('UPDATE talabat_orders SET code = ? WHERE id = ? AND code IS NULL').bind(g.code, g.known))); app.talabat.invalidate(day); }
    let gaps = found.filter(g => !g.known).map(g => ({ ...g, key: day + ':' + g.branch + ':' + g.code }));
    if (gaps.length) {
      const done = parseJson(await setting('talabat_gaps_seen'), {});
      gaps = gaps.filter(g => !done[g.key]);
    }
    if (gaps.length) {
      // Entered by hand with its number: found. Otherwise the hand-entered Talabat orders of that branch with no Talabat order are named beside it.
      const m = await app.talabat.matchDay(day).catch(() => null);
      gaps = gaps.filter(g => !m?.apexTags?.some(a => Number(a.tag) === Number(g.code) && branchOf(a.branch) === g.branch))
        .map(g => ({ ...g, apex: (m?.unmatchedApex || []).filter(a => !a.cancelled && branchOf(a.branch) === g.branch && Date.parse(a.at) >= g.prevAt).slice(0, 3).map(a => ({ no: a.no, sn: a.sn, at: a.at, user: a.user, amount: a.amount })) }));
    }
    const value = { day, gaps, screens: await silentBranches(now, day, [...before, ...rows]) };
    seen = { at: now, value };
    return value;
  };
  // A branch that had Talabat orders yesterday or today, and no screen of it sending now.
  async function silentBranches(now, day, rows) {
    const from = dayWindow(day).open + TUNE.talabatScreenByMin * MIN;
    if (!TUNE.talabatScreenByMin || !isOperating(now) || now < from) return [];
    const screens = Object.values(parseJson(await setting('talabat_screens'), {}));
    const out = [];
    for (const branch of new Set(rows.map(r => branchOf(r.store)).filter(Boolean))) {
      const mine = screens.filter(s => s.branches?.includes(branch));
      if (mine.some(s => now - Number(s.at || 0) < ALIVE)) continue;
      const last = Math.max(0, ...mine.map(s => Number(s.at) || 0));
      out.push({ branch, last: last ? iso(last) : null, minutes: Math.floor((now - Math.max(last, dayWindow(day).open)) / MIN) });
    }
    return out;
  }

  // Which of this screen's branches should read today's Order History now: a number is missing (twice at most), or the screen was away.
  app.talabatTodayDue = async (branches, screen, state, now) => {
    if (!isOperating(now)) return null;
    const { gaps } = await app.talabatWatch(now), open = dayWindow(businessDay(now)).open;
    for (const b of branches) {
      const t = state.today?.[b] || {}, g = gaps.filter(x => x.branch === b);
      if (g.length && now - (t.at || 0) > 5 * MIN && g.some(x => (t.tries?.[x.key] || 0) < 2)) return { branch: b, keys: g.map(x => x.key) };
      const back = Number(screen?.backAt) || 0;
      if (back && back > open + 10 * MIN && now - back < 30 * MIN && (t.at || 0) < back) return { branch: b, keys: [] };
    }
    return null;
  };

  // «راجعته»: somebody checked that number (entered, or cancelled on Talabat).
  app.route('POST', '/api/talabat/gap-seen', async ctx => {
    const who = await app.requireAdmin(ctx, 'write'), key = String(ctx.body.key || '');
    if (!/^\d{4}-\d{2}-\d{2}:.{2,40}:\d{1,4}$/.test(key)) fail(400, 'رقم غير صحيح');
    const done = parseJson(await setting('talabat_gaps_seen'), {});
    for (const [k, v] of Object.entries(done)) if (ctx.now - v > 3 * 86400000) delete done[k];
    done[key] = ctx.now; await put('talabat_gaps_seen', JSON.stringify(done)); seen.value = null;
    await app.audit('talabat_gap_seen', null, { actor: who.name, key });
    return { ok: true };
  });
}

export { setup };
