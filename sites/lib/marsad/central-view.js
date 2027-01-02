// What the central page shows (Karim 01-02): the day's or the period's figures by branch, what needs a hand now, and the orders list.
// Reading only, for the administrator. Finished days come from the kept report of each day (small); only today opens Apex's live day.
// Every answer is kept for a short while, so several open pages ask the database once.
import { businessDay, addDays, validDate, iso } from './time.js';
import { parseJson } from './order-match.js';
import { branchName } from './cs.js';

const NAMES = ['التجمع', 'مدينة نصر', 'مدينتي'], r2 = v => Math.round((Number(v) || 0) * 100) / 100;
const list = v => { const x = typeof v === 'string' ? parseJson(v, []) : v; return Array.isArray(x) ? x : []; };
const blank = () => ({ orders: 0, sales: 0, cancels: 0, kinds: {} });
function add(to, kind, orders, sales) {
  to.orders += orders; to.sales += sales;
  const k = to.kinds[kind] ||= { orders: 0, sales: 0 }; k.orders += orders; k.sales += sales;
}

function setup(app) {
  const { db, fail } = app, url = '/api/system/central', opts = { isolated: true }, memo = new Map();
  const kept = async (key, ms, now, make) => {
    const hit = memo.get(key); if (hit && now >= hit.at && now - hit.at < ms) return hit.value;
    const value = await make(); memo.set(key, { at: now, value }); while (memo.size > 12) memo.delete(memo.keys().next().value); return value;
  };
  const admin = async ctx => { const who = await app.requireAdmin(ctx, 'admin'); if (who.role !== 'admin') fail(403, 'الصفحة دي لحساب المدير بس'); };
  const period = (ctx, max) => {
    const today = businessDay(ctx.now), from = String(ctx.query.from || today), to = String(ctx.query.to || today);
    if (!validDate(from) || !validDate(to) || from > to || to > today) fail(400, 'اختار فترة صحيحة');
    if (to >= addDays(from, max)) fail(400, 'أكبر فترة هنا ' + max + ' يوم');
    return { from, to, today };
  };
  // {day → {branch → figures}} for a period. report_days: the day's kept report; the rest from Apex's day itself.
  async function figures(from, to, today) {
    const days = new Map(), day = d => days.get(d) || days.set(d, Object.fromEntries(NAMES.map(n => [n, blank()]))).get(d), B = (d, n) => { const x = day(d), k = branchName(n); return NAMES.includes(k) ? x[k] : null; };
    const done = await db.prepare(`SELECT day, json_extract(data, '$.branches') branches FROM report_days WHERE day BETWEEN ? AND ? AND day < ? AND json_valid(data)`).all(from, to, today);
    for (const r of done) for (const b of list(r.branches)) { const t = B(r.day, b.name); if (!t) continue; for (const s of list(b.sales)) add(t, s.kind || 'غير محدد', Number(s.orders) || 0, Number(s.sales) || 0); t.cancels += Object.values(b.cancels || {}).reduce((n, v) => n + (Number(v) || 0), 0); }
    const have = new Set(done.map(r => r.day)), want = []; for (let d = from; d <= to; d = addDays(d, 1)) if (!have.has(d)) want.push(d);
    for (let i = 0; i < want.length; i += 8) { const part = want.slice(i, i + 8);
      for (const r of await db.prepare(`SELECT day, json_extract(data, '$.sales') sales, (SELECT json_group_array(json_extract(c.value, '$.branch')) FROM json_each(orders_days.data, '$.cancels') c) cancels FROM orders_days WHERE day IN (${part.map(() => '?').join(',')})`).all(...part)) {
        for (const s of list(r.sales)) { const t = B(r.day, s.branch); if (t) add(t, s.kind || 'غير محدد', Number(s.orders) || 0, Number(s.sales) || 0); }
        for (const n of list(r.cancels)) { const t = B(r.day, n); if (t) t.cancels++; }
      } }
    return days;
  }
  const total = days => { const out = Object.fromEntries(NAMES.map(n => [n, blank()])); for (const d of days.values()) for (const n of NAMES) { for (const [k, v] of Object.entries(d[n].kinds)) add(out[n], k, v.orders, v.sales); out[n].cancels += d[n].cancels; } return out; };
  const clean = b => ({ orders: b.orders, sales: r2(b.sales), cancels: b.cancels, kinds: Object.fromEntries(Object.entries(b.kinds).map(([k, v]) => [k, { orders: v.orders, sales: r2(v.sales) }])) });

  app.route('GET', url + '/overview', async ctx => {
    await admin(ctx); const { from, to, today } = period(ctx, 31);
    return kept('o|' + from + '|' + to, 25000, ctx.now, async () => {
      const days = await figures(from, to, today), sum = total(days), live = to === today;
      // Compared with the same number of days just before; never while the last day is still running (half a day against a whole one).
      let before = null;
      if (!live) { const n = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1, a = addDays(from, -n), p = await figures(a, addDays(from, -1), today); if (p.size === n) before = Object.fromEntries(Object.entries(total(p)).map(([k, v]) => [k, { orders: v.orders, sales: r2(v.sales), cancels: v.cancels }])); }
      const out = { from, to, live, serverNow: iso(ctx.now), missing: 0, branches: NAMES.map(n => ({ name: n, ...clean(sum[n]), before: before?.[n] || null })),
        days: [...days].sort((x, y) => x[0].localeCompare(y[0])).map(([d, b]) => ({ day: d, branches: Object.fromEntries(NAMES.map(n => [n, { orders: b[n].orders, sales: r2(b[n].sales) }])) })), now: null, needs: [] };
      for (let d = from; d <= to; d = addDays(d, 1)) if (!days.has(d)) out.missing++;
      if (live) {
        const r = await db.prepare(`SELECT received_at, json_extract(data, '$.branches') branches, json_extract(data, '$.open') open, json_extract(data, '$.issues') issues FROM orders_days WHERE day = ?`).get(today);
        const open = list(r?.open), issues = list(r?.issues), at = Object.fromEntries(list(r?.branches).map(b => [branchName(b.name), { open: Number(b.open) || 0, late: Number(b.late) || 0, veryLate: Number(b.veryLate) || 0 }]));
        out.now = { readAt: iso(r?.received_at), stale: !r || ctx.now - r.received_at > 10 * 60000, branches: Object.fromEntries(NAMES.map(n => [n, at[n] || { open: 0, late: 0, veryLate: 0 }])),
          late: open.filter(o => o.late).slice(0, 200).map(o => ({ no: o.no, sn: o.sn ?? null, branch: branchName(o.branch), kind: o.kind, at: o.at, wait: o.wait ?? null, amount: o.amount ?? null })) };
        for (const n of NAMES) if (at[n]?.late) out.needs.push({ level: at[n].veryLate ? 'bad' : 'warn', text: at[n].late + ' أوردر متأخر لسه ماخرجش', branch: n, go: 'orders', show: 'late' });
        const by = new Map(); for (const x of issues) { const k = branchName(x.branch) + '|' + x.type; by.set(k, (by.get(k) || 0) + 1); }
        for (const [k, n] of by) { const [b, type] = k.split('|'); out.needs.push({ level: 'warn', text: 'ملاحظات «' + type + '» على تسجيل الأوردرات: ' + n, branch: NAMES.includes(b) ? b : null, go: 'orders', show: 'issue' }); }
        const jobs = await db.prepare("SELECT source, COUNT(*) n FROM transfer_jobs WHERE day = ? AND state = 'auto_failed' GROUP BY source").all(today);
        for (const j of jobs) out.needs.push({ level: 'bad', text: j.n + ' أوردر ' + (j.source === 'site' ? 'موقع' : 'طلبات') + ' ماتحولش تلقائي', branch: null });
      }
      for (const p of app.systemParts ? await app.systemParts(ctx.now).catch(() => []) : []) if (p.bad) out.needs.push({ level: 'bad', text: p.name + ' واقف', branch: null, fix: p.fix || null });
      const made = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('apex_branch_devices', 'central_targets')").all()).map(x => x.name);
      out.links = Object.fromEntries(NAMES.map(n => [n, 'none']));
      if (made.includes('apex_branch_devices')) for (const d of await db.prepare('SELECT branch_no, state, last_verified FROM apex_branch_devices').all()) {
        const n = NAMES[d.branch_no - 1], ok = d.state === 'approved' && d.last_verified != null && ctx.now - d.last_verified <= 12 * 60000;
        out.links[n] = ok ? 'on' : d.state === 'approved' ? 'down' : d.state === 'pending' ? 'pending' : 'none';
        if (d.state === 'approved' && !ok) out.needs.push({ level: 'bad', text: 'سيرفر الفرع مش بيبعت قراءة سليمة', branch: n, go: 'branches' });
        if (d.state === 'pending') out.needs.push({ level: 'warn', text: 'سيرفر الفرع مستني اعتمادك', branch: n, go: 'branches' });
      }
      if (made.includes('central_targets')) { const u = (await db.prepare("SELECT COUNT(*) n FROM central_targets WHERE state = 'unknown'").get()).n; if (u) out.needs.push({ level: 'bad', text: u + ' إجراء نتيجته مش مؤكدة على أبيكس', branch: null, go: 'log' }); }
      out.needs.sort((a, b) => (a.level === 'bad' ? 0 : 1) - (b.level === 'bad' ? 0 : 1));
      return out;
    });
  }, opts);

  // The platforms' orders and every cancelled one, as Apex has them; a hotline order is here when it is open, left late, or was cancelled.
  app.route('GET', url + '/orders', async ctx => {
    await admin(ctx); const { from, to, today } = period(ctx, 7);
    return kept('r|' + from + '|' + to, 25000, ctx.now, async () => {
      const names = app.apexNameMap ? await app.apexNameMap() : {}, who = v => v ? names[v] || v : null, rows = []; let readAt = null, truncated = false;
      for (const r of await db.prepare(`SELECT day, received_at, json_extract(data, '$.online') online, json_extract(data, '$.cancels') cancels, json_extract(data, '$.open') open, json_extract(data, '$.lateOut') late, json_extract(data, '$.issues') issues FROM orders_days WHERE day BETWEEN ? AND ? ORDER BY day DESC`).all(from, to)) {
        if (r.day === today) readAt = iso(r.received_at);
        const byNo = new Map(), put = (o, x) => { const k = String(o.no), old = byNo.get(k); byNo.set(k, { ...(old || { day: r.day, no: o.no, sn: o.sn ?? null, branch: branchName(o.branch), kind: o.kind === 'Hotline' ? 'هوتلاين' : o.kind, state: 'left', at: null, out: null, amount: null, user: null, pilot: null, wait: null, late: false, ref: null, name: null, phone: null, note: null }), ...Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined && v !== null)) }); };
        const person = c => ({ name: c?.name || null, phone: c?.phone ? String(c.phone) : null });
        for (const o of list(r.online)) put(o, { at: o.at, out: o.out, amount: o.amount, user: who(o.user), pilot: who(o.pilot), ref: o.tag ? String(o.tag) : null, state: /لاغ/.test(String(o.pilot || '')) ? 'void' : o.out ? 'left' : 'open', ...person(o.customer) });
        for (const o of list(r.late)) put(o, { at: o.at, out: o.out, wait: o.wait, late: true, amount: o.amount, user: who(o.user), pilot: who(o.pilot) });
        for (const o of list(r.open)) put(o, { at: o.at, wait: o.wait, late: !!o.late, amount: o.amount, user: who(o.user), state: 'open' });
        for (const o of list(r.cancels)) put(o, { at: o.entry, out: o.out, amount: o.amount, user: who(o.user), pilot: who(o.pilot), ref: o.tag ? String(o.tag) : null, state: 'cancelled', note: o.reasonName || o.reason || 'من غير سبب', ...person(o.customer) });
        for (const x of list(r.issues)) if (byNo.has(String(x.no))) byNo.get(String(x.no)).issue = x.type + ': ' + String(x.detail || '').slice(0, 160);
        rows.push(...byNo.values());
      }
      if (rows.length > 8000) { rows.length = 8000; truncated = true; }
      return { from, to, readAt, truncated, orders: rows };
    });
  }, opts);
}
export { setup };
