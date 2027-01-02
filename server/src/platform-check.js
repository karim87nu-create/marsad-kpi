// مقارنة المنصات بـ Apex (Karim 01-02): for one day and one platform (Talabat or the website), what the platform has against
// what Apex has, order by order: missing on Apex, extra on Apex, entered under another platform, another value, another branch.
// Reading only: it uses the links the day's pages already make and never writes, enters or cancels anything.
// A difference with no order behind it stays a difference; nothing here fits Apex to a typed number.
import { businessDay, validDate, iso } from './time.js';
import { parseJson } from './order-match.js';
import { branchName } from './cs.js';

const BRANCHES = ['التجمع', 'مدينة نصر', 'مدينتي'], OFF = { talabat: new Set(['CANCELLED', 'REJECTED']), site: new Set(['cancelled', 'failed', 'wallet-failed']) };
const GRACE = 15 * 60000, NEAR = 90 * 60000, r2 = v => Math.round((Number(v) || 0) * 100) / 100;
const isVoid = a => /لاغ/.test(String(a?.pilot || ''));

// source, rows (the platform's orders), match (the day's links), apexList (Apex's live orders of this platform), review (hotline
// orders carrying a platform number), targets (what each order the Marsad wrote had to come to), now → the day's comparison.
export function comparePlatform({ source, rows, match, apexList, review = [], targets = new Map(), now }) {
  const live = new Map(apexList.filter(a => !isVoid(a)).map(a => [String(a.no), a])), used = new Set(), items = [];
  const tally = Object.fromEntries(BRANCHES.map(b => [b, { platform: 0, apex: 0, apexValue: 0 }]));
  const B = name => tally[name] ||= { platform: 0, apex: 0, apexValue: 0 };
  for (const a of live.values()) { const b = B(branchName(a.branch) || 'غير معروف'); b.apex++; b.apexValue += Number(a.amount) || 0; }
  const add = (type, branch, o, a, more = {}) => items.push({ type, branch: branch || 'غير معروف', ref: o ? String(o.id) : null, code: o?.code || null, placedAt: o ? iso(o.scheduled_at || o.received_at || o.placed_at || o.created_at) : null,
    apexNo: a?.no ?? null, apexSn: a?.sn ?? null, apexAt: a?.at ? iso(Date.parse(a.at)) : null, apexAmount: a?.amount != null ? r2(a.amount) : null, by: a?.user || null, ...more });
  const refs = new Map(); for (const x of review) { const k = String(x.ref); refs.set(k, refs.has(k) ? null : x); }   // the same number twice ties nothing
  // «Near» only when a close Apex order is still free: one already tied to its own platform order explains nothing.
  const tied = new Set([...match.matches.values()].map(m => String(m.no)));
  const near = st => st?.state === 'excluded' || !!st && ['ambiguous', 'tentative'].includes(st.state) && (!st.candidates?.length || st.candidates.some(c => live.has(String(c.no)) && !tied.has(String(c.no))));
  for (const o of rows) {
    const off = OFF[source].has(o.status), branch = branchName(source === 'talabat' ? o.store : o.branch), m = match.matches.get(o.id), a = m && live.get(String(m.no));
    if (a) used.add(String(a.no));
    if (off) {
      if (a) add(o.picked_up_at || o.out_at ? 'cancelledOut' : 'cancelled', branchName(a.branch), o, a, { reason: o.cancel_reason || null });
      continue;
    }
    B(branch || 'غير معروف').platform++;
    if (a) {
      const ab = branchName(a.branch), want = targets.get(String(o.id));
      if (branch && ab && branch !== ab) add('branch', ab, o, a, { platformBranch: branch });
      if (want?.no === String(a.no) && want.target != null && a.amount != null && Math.abs(want.target - a.amount) >= 1) add('value', ab, o, a, { expected: r2(want.target) });
      continue;
    }
    const at = Number(o.accepted_at || o.transfer_at || o.received_at || o.placed_at || o.created_at) || 0, due = Number(o.scheduled_at) || at;
    const hot = [String(o.id), String(o.code || '')].map(k => k && refs.get(k)).find(x => x && branchName(x.branch) === branch && Math.abs(Number(x.at) - at) <= NEAR);
    if (hot) add('platform', branch, o, { no: hot.no, amount: hot.sales, at: iso(Number(hot.at)) });
    else if (now - due < GRACE) add('waiting', branch, o, null);
    else if (m) add('apexCancelled', branch, o, { no: m.no, sn: m.sn, at: m.at, user: m.user });
    else if (near(match.states?.get(o.id))) add('unsure', branch, o, null);
    else add('missing', branch, o, null);
  }
  const tags = new Map(); for (const a of live.values()) if (used.has(String(a.no)) && a.tag) tags.set(branchName(a.branch) + '|' + String(a.tag), a);
  for (const a of live.values()) if (!used.has(String(a.no))) {
    const first = a.tag ? tags.get(branchName(a.branch) + '|' + String(a.tag)) : null;
    add(first ? 'twice' : 'unlinked', branchName(a.branch), null, a, { code: a.tag ? String(a.tag) : null, ...(first ? { firstNo: first.no, firstSn: first.sn ?? null } : {}) });
  }
  const branches = Object.entries(tally).map(([branch, t]) => ({ branch, platform: t.platform, apex: t.apex, diff: t.apex - t.platform, apexValue: r2(t.apexValue) }));
  const sum = k => branches.reduce((n, b) => n + b[k], 0);
  return { branches, total: { platform: sum('platform'), apex: sum('apex'), diff: sum('diff'), apexValue: r2(sum('apexValue')) }, items };
}

function setup(app) {
  const { db, fail } = app;
  const kept = new Map();   // one day is heavy to read: the same question within 20 seconds gets the same answer
  app.route('GET', '/api/system/platform-check', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    if (who.role !== 'admin') fail(403, 'الصفحة دي لحساب المدير بس');
    const today = businessDay(ctx.now), day = String(ctx.query.day || today), source = String(ctx.query.source || 'talabat');
    if (!validDate(day) || day > today) fail(400, 'اختار يوم صحيح');
    if (!OFF[source]) fail(400, 'اختار طلبات أو الموقع');
    const key = day + '|' + source, hit = kept.get(key);
    if (hit && ctx.now >= hit.at && ctx.now - hit.at < 20000) return hit.value;
    const head = await db.prepare(`SELECT received_at, json_extract(data, '$.online') online, json_extract(data, '$.salesReview') review FROM orders_days WHERE day = ?`).get(day);
    const online = parseJson(head?.online, null);
    if (!Array.isArray(online)) return { day, source, hasApex: false };
    let rows, match;
    if (source === 'talabat') { match = await app.talabat.matchDay(day); rows = match.rows; }
    else { rows = await db.prepare('SELECT * FROM site_orders WHERE day = ? ORDER BY id').all(day); match = await app.site.apexMatch(day, rows); }
    const targets = new Map((await db.prepare(`SELECT ref, json_extract(result, '$.orderNo') no, json_extract(result, '$.target') target FROM transfer_jobs WHERE day = ? AND source = ? AND state = 'auto_done' AND json_valid(result)`).all(day, source))
      .map(x => [String(x.ref), { no: String(x.no), target: x.target == null ? null : Number(x.target) }]));
    const value = { day, source, hasApex: true, apexAt: iso(head.received_at), live: day === today,
      ...comparePlatform({ source, rows, match, apexList: online.filter(a => a.kind === (source === 'talabat' ? 'طلبات' : 'الموقع')), review: parseJson(head.review, []) || [], targets, now: ctx.now }) };
    kept.set(key, { at: ctx.now, value }); while (kept.size > 6) kept.delete(kept.keys().next().value);
    return value;
  }, { isolated: true });
}
export { setup };
