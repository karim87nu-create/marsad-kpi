// مؤشرات الأداء (Karim 01-11): one place with clear numbers for each employee and each branch, against a target and
// against the same length of time just before (yesterday for a day, the week before for a week). Read-only: built from
// what the other pages already use (the call center day/range, and the Apex snapshot the cashier PC sends each day).
import { addDays, businessDay, validDate, iso, dayWindow as dayWindowOf } from './time.js';
import { parseJson } from './order-match.js';
import { prepStart } from './tune.js';
import { closedSpells, closureRows } from './branch-closures.js';

// Targets: what «good» is. Kept here so every page judges the same way.
const TARGETS = {
  sla: { min: 90, label: 'الرد خلال 10 ث', unit: '%' },
  abandon: { max: 3, label: 'نسبة الفائتة', unit: '%' },
  asa: { max: 15, label: 'متوسط انتظار الرد', unit: 'ث' },
  occupancy: { min: 35, max: 75, label: 'نسبة الانشغال', unit: '%' },
  callsVsTeam: { min: 80, label: 'المكالمات في الساعة مقارنة بمتوسط الفريق', unit: '%' },
  breakPerDay: { max: 30, label: 'البريك في اليوم', unit: 'د' },
  avgOut: { max: 30, label: 'متوسط وقت الخروج', unit: 'د' },
  latePct: { max: 10, label: 'خرجوا بعد 30 دقيقة', unit: '%' },
  discountPct: { max: 10, label: 'الخصومات من المبيعات', unit: '%' },
  cancelPct: { max: 5, label: 'الإلغاءات من الأوردرات', unit: '%' },
  // Karim 11-11: the call, the order and the customer linked; the shift set by the supervisors.
  conversionPct: { min: 40, label: 'المكالمات اللي بقت أوردر', unit: '%' },
  fcrPct: { min: 85, label: 'الحل من أول مكالمة (FCR)', unit: '%' },
  avgAnswerWait: { max: 10, label: 'متوسط انتظار العميل لحد الرد', unit: 'ث' },
  missedMine: { max: 0, label: 'فائتة كان ممكن يلحقها', unit: '' },
  adherencePct: { min: 90, label: 'الالتزام بالشيفت', unit: '%' },
  lateDays: { max: 0, label: 'أيام تأخير', unit: '' },
  qaScore: { min: 85, label: 'درجة الجودة', unit: '%' },
  // Supervisors (Karim 11-11).
  approvalMin: { max: 5, label: 'وقت الرد على الموافقات', unit: 'د' },
  reviewMin: { max: 15, label: 'وقت الرد على رسايل الفروع', unit: 'د' },
  breakReplyMin: { max: 2, label: 'وقت الرد على طلبات البريك', unit: 'د' },
  qaDone: { min: 10, label: 'تقييمات جودة في الأسبوع', unit: '' },
  // Branches, from Talabat, the website and the bot.
  closedHours: { max: 1, label: 'ساعات القفل على طلبات في اليوم', unit: 'س' },
  siteOutMin: { max: 30, label: 'أوردر الموقع من التحويل للخروج', unit: 'د' },
  talabatCancelPct: { max: 3, label: 'إلغاءات طلبات', unit: '%' },
  // Karim 11-14 «نفذ» (تصور المؤشرات): the transfer to Apex, and the eight headline numbers.
  toApexMin: { max: 3, label: 'الوقت لحد Apex', unit: 'د' },
  autoPct: { min: 80, label: 'نسبة التحويل الآلي', unit: '%' },
  waited5Pct: { max: 2, label: 'أوردرات استنت 5 دقايق لحد Apex', unit: '%' },
  failedWrites: { max: 0, label: 'أوردرات ماتسجلتش (الكاتب رجّع غلط)', unit: '' },
  branchCancelPct: { max: 2, label: 'إلغاءات بسبب الفرع', unit: '%' },
};

const r1 = v => v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10;
const daysOf = (from, to) => { const out = []; for (let d = from; d <= to && out.length < 93; d = addDays(d, 1)) out.push(d); return out; };

// Karim 12-24: calls are compared per worked hour, not per day (1.4 hours of work came out as «28% من متوسط الفريق»), and whoever took no
// calls (روان, entering orders) is not judged on them: no comparison and no «الانشغال» in the evaluation.
function perHour(list) {
  const took = list.filter(e => e.calls > 0 && e.workSeconds > 0), hours = took.reduce((n, e) => n + e.workSeconds, 0) / 3600, avg = hours ? took.reduce((n, e) => n + e.calls, 0) / hours : null;
  return list.map(({ workSeconds, ...e }) => {
    const rate = e.calls > 0 && workSeconds > 0 ? e.calls / (workSeconds / 3600) : null;
    return { ...e, callsPerHour: r1(rate), callsVsTeam: rate != null && avg ? Math.round(rate / avg * 100) : null, ...(e.calls > 0 ? {} : { occupancy: null }) };
  });
}

const met = (targets, k, v) => { const t = targets[k]; if (!t || v == null) return null; return !(t.max != null && v > t.max) && !(t.min != null && v < t.min); };
const shareMet = list => { const l = list.filter(x => x != null); return l.length ? Math.round(l.filter(Boolean).length / l.length * 100) : null; };
// Less than two hours in the period says nothing (12-29: 1.1 hours without a call was 100% and first).
const employeeScore = e => e.workHours != null && e.workHours < 2 ? null : shareMet([['occupancy', e.occupancy], ['breakPerDay', e.breakPerDay], ['callsVsTeam', e.callsVsTeam], ['avgAnswerWait', e.avgAnswerWait], ['conversionPct', (e.convBase ?? e.orderCalls) ? e.conversionPct : null],
  ['fcrPct', e.fcrPct], ['missedMine', e.rosterDays || e.missedMine ? e.missedMine : null], ['adherencePct', e.adherencePct], ['lateDays', e.rosterDays ? e.lateDays : null], ['qaScore', e.qaCount ? e.qaScore : null]].map(([k, v]) => met(TARGETS, k, v)));

// Karim 12-24 «تقييم لأداء التيم ليدرز والسوبرفايزر»: half of a leader's work is the team's result, half what they do themselves (answers to
// breaks, branches and approvals, quality reviews). Who they are, whose team is whose, the weights and the targets are set in the admin page.
const LEADER_TARGETS = ['breakReplyMin', 'reviewMin', 'approvalMin', 'qaDone'];
const leaderConfig = raw => {
  const c = raw && typeof raw === 'object' ? raw : {}, num = (v, min, max, d) => v !== '' && v != null && Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Number(v))) : d;
  return { people: (Array.isArray(c.people) ? c.people : []).slice(0, 40).map(p => ({ name: String(p?.name || '').trim().slice(0, 60), role: p?.role === 'supervisor' ? 'supervisor' : 'leader', account: String(p?.account || '').trim().slice(0, 60),
      team: [...new Set((Array.isArray(p?.team) ? p.team : []).map(Number).filter(Number.isInteger))].slice(0, 200) })).filter(p => p.name),
    teamWeight: { leader: num(c.teamWeight?.leader, 0, 100, 70), supervisor: num(c.teamWeight?.supervisor, 0, 100, 50) },
    targets: Object.fromEntries(LEADER_TARGETS.map(k => [k, num(c.targets?.[k], 0, 1000, TARGETS[k].max ?? TARGETS[k].min)])) };
};
const targetsWith = config => ({ ...TARGETS, ...Object.fromEntries(LEADER_TARGETS.map(k => [k, { ...TARGETS[k], ...(TARGETS[k].max != null ? { max: config.targets[k] } : { min: config.targets[k] }) }])) });
function leaderRows(config, employees, supervisors, days) {
  const T = targetsWith(config), acts = new Map(supervisors.map(s => [s.name, s]));
  return config.people.map(p => {
    // No team chosen = the whole team. A leader who also takes calls is not counted in their own team.
    const team = employees.filter(e => (p.team.length ? p.team.includes(e.id) : true) && e.name !== p.name && (e.calls > 0 || e.rosterDays));
    const avg = f => { const v = team.map(f).filter(x => x != null); return v.length ? r1(v.reduce((a, b) => a + b, 0) / v.length) : null; }, sum = f => team.reduce((n, e) => n + (Number(f(e)) || 0), 0);
    const s = acts.get(p.account || p.name) || null, teamScore = avg(employeeScore), qaDone = s?.qaDone || 0;
    // The quality target is per week: a shorter period does not judge it.
    const qaPerWeek = days >= 7 ? s?.qaPerWeek ?? 0 : null;
    const ownScore = shareMet([['breakReplyMin', s?.breakReplyMin], ['reviewMin', s?.reviewMin], ['approvalMin', s?.approvalMin], ['qaDone', qaPerWeek]].map(([k, v]) => met(T, k, v)));
    const w = config.teamWeight[p.role] / 100, score = teamScore != null && ownScore != null ? Math.round(teamScore * w + ownScore * (1 - w)) : teamScore ?? ownScore;
    return { name: p.name, role: p.role, teamSize: team.length, score: score == null ? null : Math.round(score), teamScore: teamScore == null ? null : Math.round(teamScore), ownScore,
      occupancy: avg(e => e.occupancy), breakPerDay: avg(e => e.breakPerDay), avgAnswerWait: avg(e => e.avgAnswerWait), adherencePct: avg(e => e.adherencePct), lateDays: team.length ? sum(e => e.lateDays) : null, missedMine: team.length ? sum(e => e.missedMine) : null,
      qaScore: avg(e => e.qaCount ? e.qaScore : null), breaks: s?.breaks || 0, breakReplyMin: s?.breakReplyMin ?? null, reviews: s?.reviews || 0, reviewMin: s?.reviewMin ?? null, approvals: s?.approvals || 0, approvalMin: s?.approvalMin ?? null,
      qaDone, qaPerWeek, shiftDecisions: s?.shiftDecisions || 0 };
  });
}

function setup(app) {
  const { db, fail } = app;
  const leaders = async () => leaderConfig(parseJson((await db.prepare("SELECT value FROM settings WHERE key = 'kpi_leaders'").get())?.value, {}));
  app.route('PUT', '/api/kpi/leaders', async ctx => {
    const who = await app.requireAdmin(ctx), config = leaderConfig(ctx.body);
    if (new Set(config.people.map(p => p.name)).size !== config.people.length) fail(400, 'فيه اسم متكرر');
    await db.prepare("INSERT INTO settings (key, value) VALUES ('kpi_leaders', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(config));
    await app.audit('kpi_leaders', null, { actor: who?.name, people: config.people.length });
    kpiCache.clear();
    return { ok: true, config };
  });

  function branchRows(row) {
    const d = { sales: parseJson(row.sales, []), branches: parseJson(row.branches, []) };
    const disc = new Map();
    for (const s of d.sales || []) disc.set(s.branch, (disc.get(s.branch) || 0) + (Number(s.discounts) || 0));
    const rows = (d.branches || []).map(b => ({ name: b.name, orders: Number(b.orders) || 0, sales: Number(b.sales) || 0, outCount: Number(b.outCount) || 0,
      outMinutes: (Number(b.avgOut) || 0) * (Number(b.outCount) || 0), outLate: Number(b.outLate) || 0, cancels: Number(b.cancels) || 0, cancelSales: Number(b.cancelSales) || 0,
      discounts: disc.get(b.name) || 0, kinds: b.kinds || {} }));
    return rows;
  }
  async function branches(from, to) {
    const by = new Map();
    const snapshots = await db.prepare(`SELECT json_extract(data, '$.branches') AS branches,
      json_extract(data, '$.sales') AS sales FROM orders_days WHERE day BETWEEN ? AND ? ORDER BY day`).all(from, to > addDays(from, 92) ? addDays(from, 92) : to);
    for (const row of snapshots) for (const b of branchRows(row)) {
      const o = by.get(b.name) || { name: b.name, orders: 0, sales: 0, outCount: 0, outMinutes: 0, outLate: 0, cancels: 0, cancelSales: 0, discounts: 0, talabat: 0, hotline: 0, site: 0 };
      for (const k of ['orders', 'sales', 'outCount', 'outMinutes', 'outLate', 'cancels', 'cancelSales', 'discounts']) o[k] += b[k];
      o.talabat += Number(b.kinds['طلبات']) || 0; o.hotline += Number(b.kinds.Hotline) || 0; o.site += Number(b.kinds['الموقع']) || 0;
      by.set(b.name, o);
    }
    return [...by.values()].map(o => ({ name: o.name, orders: o.orders, sales: Math.round(o.sales), avgTicket: o.orders ? Math.round(o.sales / o.orders) : null,
      avgOut: o.outCount ? r1(o.outMinutes / o.outCount) : null, latePct: o.outCount ? r1(o.outLate / o.outCount * 100) : null, outLate: o.outLate,
      cancels: o.cancels, cancelPct: o.orders + o.cancels ? r1(o.cancels / (o.orders + o.cancels) * 100) : null, cancelSales: Math.round(o.cancelSales), discounts: Math.round(o.discounts), discountPct: o.sales ? r1(o.discounts / o.sales * 100) : null,
      mix: { talabat: o.talabat, hotline: o.hotline, site: o.site } })).sort((a, b) => b.orders - a.orders);
  }

  // The call center for a period: the team and each employee.
  async function callCenter(from, to, now) {
    const r = from === to ? await app.day(from, now) : await app.rangeSum(from, to, now, { detail: false });
    const rep = r.history?.report || {};
    const team = { calls: rep.calls ?? null, recordedCalls: rep.recordedCalls ?? rep.calls ?? null, shortAbandoned: rep.shortAbandoned ?? null, answered: rep.answered ?? null, abandoned: rep.abandoned ?? null, sla: r1(rep.sla), abandon: r1(rep.abandonmentRate), asa: r1(rep.asa),
      meanCall: rep.meanCallSeconds != null ? Math.round(rep.meanCallSeconds) : null, complete: !!rep.verifiedTotal };
    const days = Math.max(1, daysOf(from, to).length);
    const employees = (r.employees || []).filter(e => (e.workSeconds || 0) > 0 || (e.answered ?? e.calls ?? 0) > 0).map(e => {   // 12-26: calls taken without recorded hours still count; the hourly rate stays empty
      const worked = e.daysWorked || (from === to ? 1 : 1);
      const busy = (e.callSeconds || 0), ready = (e.readySeconds || 0);
      return { id: e.employeeId, name: e.name, daysWorked: worked, calls: e.answered ?? e.calls ?? 0, callsPerDay: r1((e.answered ?? e.calls ?? 0) / worked),
        meanCall: e.averageCallSeconds ?? (e.answered ? Math.round((e.talkSeconds || 0) / e.answered) : null), longCalls: e.longCalls || 0,
        occupancy: busy + ready ? r1(busy / (busy + ready) * 100) : null, workSeconds: e.workSeconds || 0, workHours: r1((e.workSeconds || 0) / 3600), breakPerDay: e.workSeconds || e.breakSeconds ? r1((e.breakSeconds || 0) / 60 / worked) : null,
        overBreakDays: e.overBreakDays ?? ((e.breakSeconds || 0) > 1800 ? 1 : 0) };
    }).sort((a, b) => b.calls - a.calls);
    return { team, employees, days };
  }

  // Supervisors: how fast they answer what waits for them, and the quality reviews they did (admin accounts by name).
  async function supervisors(from, to) {
    const w1 = dayWindowOf(from).start, w2 = dayWindowOf(to).end;
    const by = new Map(), S = name => by.get(name) || by.set(name, { name, approvals: 0, approvalMs: 0, reviews: 0, reviewMs: 0, breaks: 0, breakMs: 0, qaDone: 0, shiftDecisions: 0 }).get(name);
    const safe = async q => { try { return await q; } catch { return []; } };
    for (const r of await safe(db.prepare("SELECT needs, done_by, created_at, done_at FROM bot_cases WHERE needs IN ('approval','review') AND state = 'done' AND done_by IS NOT NULL AND done_at BETWEEN ? AND ?").all(w1, w2))) {
      const s = S(r.done_by); if (r.needs === 'approval') { s.approvals++; s.approvalMs += r.done_at - r.created_at; } else { s.reviews++; s.reviewMs += r.done_at - r.created_at; }
    }
    for (const r of await safe(db.prepare("SELECT decided_by, created_at, decided_at FROM break_requests WHERE decided_by IS NOT NULL AND decided_at BETWEEN ? AND ?").all(w1, w2))) { const s = S(r.decided_by); s.breaks++; s.breakMs += r.decided_at - r.created_at; }
    for (const r of await safe(db.prepare("SELECT decided_by, COUNT(*) n FROM shift_decisions WHERE decided_at BETWEEN ? AND ? GROUP BY decided_by").all(w1, w2))) if (r.decided_by) S(r.decided_by).shiftDecisions += r.n;
    const qa = app.qaRange ? await app.qaRange(from, to) : null;
    if (qa) for (const [name, n] of qa.supervisors) if (name !== 'الشيت') S(name).qaDone += n;   // «الشيت» = the uploaded sheet, not a person
    const weeks = Math.max(1, daysOf(from, to).length / 7);
    return [...by.values()].map(s => ({ name: s.name, approvals: s.approvals, approvalMin: s.approvals ? r1(s.approvalMs / s.approvals / 60000) : null, reviews: s.reviews, reviewMin: s.reviews ? r1(s.reviewMs / s.reviews / 60000) : null,
      breaks: s.breaks, breakReplyMin: s.breaks ? r1(s.breakMs / s.breaks / 60000) : null, qaDone: s.qaDone, qaPerWeek: daysOf(from, to).length >= 7 ? r1(s.qaDone / weeks) : null, shiftDecisions: s.shiftDecisions })).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }
  // Branches: Talabat closures and cancellations, website orders from transfer to out, and what they told the bot.
  const bkey = x => String(x || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/^\s*(فرع|الدهان)[\s,،-]*/g, '').trim();
  const sameBranch = (a, b) => { const x = bkey(a), y = bkey(b); if (!x || !y) return false; return x === y || x.includes(y) || y.includes(x) || x.split(/[\s,،-]+/).some(w => w.length > 3 && y.includes(w)); };
  async function branchExtras(from, to, names) {
    const safe = async q => { try { return await q; } catch { return []; } };
    const out = new Map(names.map(n => [n, { closedMinutes: 0, closures: 0, talabatOrders: 0, talabatCancels: 0, siteOut: 0, siteOutN: 0, itemOut: 0, botRequests: 0 }]));
    const find = name => names.find(n => sameBranch(n, name));
    // The stops inside the working hours only (12-25): Talabat's own closing every night was counted with them, seven hours a day for every branch.
    const closures = await safe(closureRows(db, from, to)), now = Date.now();
    for (const day of daysOf(from, to)) for (const [name, spells] of Object.entries(closedSpells(closures, day, now, r => r.branch || r.name || r.outlet))) {
      const n = find(name); if (!n) continue; const o = out.get(n); o.closures += spells.length; o.closedMinutes += spells.reduce((t, [a, b]) => t + b - a, 0) / 60000;
    }
    // Karim 12-29: an order cancelled before it was loaded counts in nothing — not among the cancellations nor the orders they are divided by.
    // Loaded = Talabat's rider picked it up, or it is among the day's Apex cancellations (only loaded ones are there).
    const talGone = "UPPER(COALESCE(status,'')) IN ('CANCELLED','REJECTED') AND picked_up_at IS NULL AND (accepted_at IS NOT NULL OR UPPER(status) = 'REJECTED' OR cancelled_at - COALESCE(received_at, placed_at) < 300000)";
    for (const r of await safe(db.prepare(`SELECT store, UPPER(COALESCE(status,'')) st, COUNT(*) n FROM talabat_orders WHERE day BETWEEN ? AND ? AND NOT (${talGone}) GROUP BY store, st`).all(from, to))) {
      const n = find(r.store); if (!n) continue; const o = out.get(n); o.talabatOrders += r.n; if (/CANCEL|REJECT/.test(r.st)) o.talabatCancels += r.n;
    }
    const gone = await safe(db.prepare(`SELECT day, code, store FROM talabat_orders WHERE day BETWEEN ? AND ? AND code IS NOT NULL AND ${talGone}`).all(from, to));
    if (gone.length) {
      const onApex = new Set((await safe(db.prepare("SELECT d.day, json_extract(c.value, '$.tag') tag FROM orders_days d, json_each(d.data, '$.cancels') c WHERE d.day BETWEEN ? AND ? AND json_extract(c.value, '$.kind') = 'طلبات'").all(from, to))).filter(x => x.tag != null).map(x => x.day + '|' + x.tag));
      for (const r of gone) { const n = onApex.has(r.day + '|' + r.code) && find(r.store); if (n) { const o = out.get(n); o.talabatOrders++; o.talabatCancels++; } }
    }
    for (const r of await safe(db.prepare("SELECT branch, transfer_at, out_at, scheduled_at FROM site_orders WHERE day BETWEEN ? AND ? AND transfer_at IS NOT NULL AND out_at IS NOT NULL AND out_at > transfer_at AND LOWER(TRIM(COALESCE(fulfillment, 'delivery'))) <> 'pickup'").all(from, to))) {
      const n = find(r.branch); if (!n) continue; const o = out.get(n); o.siteOut += Math.max(0, r.out_at - prepStart(r.transfer_at, r.scheduled_at)) / 60000; o.siteOutN++;
    }
    for (const r of await safe(db.prepare('SELECT branch, kind, COUNT(*) n FROM bot_cases WHERE day BETWEEN ? AND ? AND parent_id IS NULL GROUP BY branch, kind').all(from, to))) {
      const n = find(r.branch); if (!n) continue; const o = out.get(n); o.botRequests += r.n; if (r.kind === 'item_out') o.itemOut += r.n;
    }
    const days = Math.max(1, daysOf(from, to).length);
    return new Map([...out].map(([n, o]) => [n, { closedHours: r1(o.closedMinutes / 60 / days), closures: o.closures, talabatCancelPct: o.talabatOrders ? r1(o.talabatCancels / o.talabatOrders * 100) : null, talabatCancels: o.talabatCancels,
      siteOutMin: o.siteOutN ? r1(o.siteOut / o.siteOutN) : null, siteOrders: o.siteOutN, itemOut: o.itemOut, botRequests: o.botRequests }]));
  }

  app.route('GET', '/api/kpi', async ctx => {
    await app.requireAdmin(ctx);
    const today = businessDay(ctx.now);
    const to = validDate(String(ctx.query.to || '')) ? ctx.query.to : today;
    const from = validDate(String(ctx.query.from || '')) ? ctx.query.from : to;
    if (from > to || to > today) fail(400, 'اختار فترة صحيحة');
    // Karim 12-12: a week's numbers timed out (46 s, then the platform's 500). Past a few days the period before (arrows only) is left out unless asked for.
    // 12-29: a longer period is compared when the days before it are already kept (day-sums.js), so the arrows cost nothing.
    const withPrev = ctx.query.prev !== '0';
    // The leaders' settings are part of the key: another copy of the server never answers with the names from before a save.
    return cachedBuild(from, to, ctx, withPrev, JSON.stringify(await leaders()));
  });
  // Karim 11-30 (admin errors, «ضغط مؤقت»): one page asks for the same period's numbers several times and each ask worked out
  // two periods from scratch (14-16 s on the live server). Asks for the same period share one answer for a short while per copy
  // (45 s for a period that includes today, 3 minutes for finished days); a failed build is never kept.
  const kpiCache = new Map();
  function cachedBuild(from, to, ctx, withPrev = true, config = '') {
    const key = from + '|' + to + '|' + (withPrev ? 1 : 0) + '|' + config, ttl = to >= businessDay(ctx.now) ? 45000 : 180000, hit = kpiCache.get(key);
    if (hit && ctx.now - hit.at < ttl) return hit.p;
    const p = build(from, to, ctx, withPrev);
    kpiCache.set(key, { at: ctx.now, p });
    p.catch(() => kpiCache.delete(key));
    if (kpiCache.size > 20) kpiCache.delete(kpiCache.keys().next().value);
    return p;
  }
  app.kpiForget = () => kpiCache.clear();

  // Karim 11-11 «يظهر للموظفين عادي»: each employee sees their own numbers and where they stand, on the transfer page.
  const empScore = employeeScore;
  app.route('GET', '/api/me/kpi', async ctx => {
    const me = await app.transferWho(ctx);
    if (!me.staff) fail(400, 'الصفحة دي للموظف');
    const today = businessDay(ctx.now), range = String(ctx.query.range || 'week');
    const from = range === 'day' ? today : range === 'month' ? today.slice(0, 8) + '01' : addDays(today, -6);
    // The month waits for its kept days (prepared at night): employees' phones never start that work in the middle of the day (12-29).
    if (range === 'month' && !await app.daySums(from, today, ctx.now, { ready: true })) fail(400, 'أرقام الشهر لسه بتتجهّز، شوف الأسبوع دلوقتي');
    const d = await build(from, today, ctx);
    for (const e of d.employees) e.score = empScore(e);
    const ranked = d.employees.filter(e => e.score != null).sort((a, b) => b.score - a.score || (b.calls || 0) - (a.calls || 0));
    const mine = d.employees.find(e => e.id === me.id) || d.managers.find(e => e.id === me.id) || null, pmine = d.before.employees.find(e => e.id === me.id) || d.before.managers.find(e => e.id === me.id) || null;
    let qa = []; try { qa = (await db.prepare('SELECT call_at, total, critical, notes, evaluator, created_at FROM qa_evals WHERE employee_id = ? AND day BETWEEN ? AND ? ORDER BY id DESC LIMIT 20').all(me.id, from, today)).map(q => ({ callAt: iso(q.call_at), total: q.total, critical: q.critical, notes: q.notes, by: q.evaluator })); } catch {}
    if (app.qaOf) qa = [...await app.qaOf(me.id, from, today).catch(() => []), ...qa].slice(0, 20);
    return { from, to: today, range, targets: TARGETS, me: mine, before: pmine, rank: mine ? ranked.findIndex(e => e.id === me.id) + 1 || null : null, of: ranked.length,
      board: ranked.map((e, i) => ({ rank: i + 1, name: e.name, score: e.score, me: e.id === me.id })), qa };
  });

  async function build(from, to, ctx, withPrev = true) {
    const n = daysOf(from, to).length;
    const pTo = addDays(from, -1), pFrom = addDays(from, -n);
    // 12-05: the period before is only for the arrows next to each number. It is worked out after the current one, and if the
    // page is already close to the server's time limit it is left out this time (its days stay cached, so the next ask has it).
    const started = Date.now();
    const names = new Map((await db.prepare('SELECT id, name FROM employees').all()).map(e => [e.id, e.name]));
    const merge = (list, p) => {
      if (!p) return list;
      const by = new Map(p.employees.map(e => [e.employeeId, e])), out = list.map(e => ({ ...e, ...(by.get(e.id) || {}) }));
      for (const e of p.employees) if (!list.some(x => x.id === e.employeeId) && (e.rosterDays || e.missedMine)) out.push({ id: e.employeeId, name: names.get(e.employeeId) || '—', calls: 0, ...e });
      return out;
    };
    const withQa = (list, q) => {
      if (!q) return list;
      const out = list.map(e => ({ ...e, ...(q.employees.get(e.id) || {}) }));
      for (const [id, x] of q.employees) if (!out.some(e => e.id === id)) out.push({ id, name: names.get(id) || '—', calls: 0, ...x });
      return out;
    };
    const withBx = (list, x) => list.map(b => ({ ...b, ...(x.get(b.name) || {}) }));
    const period = async (f, t, soft) => {
      // Everything of one period is asked together (it was three steps one after another).
      const [cc, br, pf, qa, sup] = await Promise.all([callCenter(f, t, ctx.now), branches(f, t), app.perfRange ? app.perfRange(f, t, ctx.now).catch(() => null) : null, app.qaRange ? app.qaRange(f, t).catch(() => null) : null, supervisors(f, t)].map((p, i) => soft && i < 2 ? Promise.resolve(p).catch(() => null) : p));
      if (!cc || !br) return null;
      const bx = await branchExtras(f, t, br.map(b => b.name));
      return { cc, br, pf, qa, sup, bx };
    };
    const now0 = await period(from, to, false);
    const { cc, br, pf, qa, sup, bx } = now0;
    let before = null;
    const budget = 24000 - (Date.now() - started);
    if (withPrev && budget > 3000 && (n <= 3 || await app.daySums(pFrom, pTo, ctx.now, { ready: true }).catch(() => null))) {
      before = await Promise.race([period(pFrom, pTo, true).catch(() => null), new Promise(r => setTimeout(() => r(null), budget))]);
    }
    const [pcc, pbr, ppf, pqa, psup, pbx] = before ? [before.cc, before.br, before.pf, before.qa, before.sup, before.bx] : [null, [], null, null, [], new Map()];
    const mids = new Set(await Promise.resolve(app.managerIds ? app.managerIds() : []).catch(() => []));
    const apart = list => ({ staff: perHour(list.filter(e => !mids.has(e.id))), managers: perHour(list.filter(e => mids.has(e.id))) });
    const cur = apart(withQa(merge(cc.employees, pf), qa)), prior = pcc ? apart(withQa(merge(pcc.employees || [], ppf), pqa)) : { staff: [], managers: [] };
    const config = await leaders(), accounts = (await db.prepare('SELECT name FROM admin_accounts').all().catch(() => [])).map(a => a.name);
    return { from, to, prev: { from: pFrom, to: pTo }, dailyConversion: pf?.daily || [], targets: targetsWith(config), leaders: leaderRows(config, cur.staff, sup, n), leaderConfig: config,
      leaderChoices: { accounts: [...new Set([...accounts, ...sup.map(s => s.name)])], employees: [...names].map(([id, name]) => ({ id, name })) }, team: { ...cc.team, ...(pf?.team || {}), answered: cc.team.answered ?? pf?.team?.answered ?? null }, employees: cur.staff, managers: cur.managers, branches: withBx(br, bx), supervisors: sup,
      before: { team: pcc?.team ? { ...pcc.team, ...(ppf?.team || {}), answered: pcc.team.answered ?? ppf?.team?.answered ?? null } : null, employees: prior.staff, managers: prior.managers, branches: withBx(pbr, pbx), supervisors: psup, leaders: pcc ? leaderRows(config, prior.staff, psup, n) : [] }, serverNow: iso(ctx.now) };
  }
}

export { setup, TARGETS, perHour, leaderRows, leaderConfig };
