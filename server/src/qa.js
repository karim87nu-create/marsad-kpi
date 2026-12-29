// الجودة (QA). Karim 11-16: «تقرير الكواليتي … والدرجات الي بنبعتها … عايزين نظبط الادخال عليه»: the call center's own
// sheet (QA1): each call scored on 11 items out of 120 (until the 20-point «احترافية المكالمة» was added, out of 100),
// the percent is the total over the maximum, the grade from the percent. Entered here for any call (the employee, the
// day, the number, the time, the call type), or from the calls the Marsad suggests for the week (the flagged first);
// the old sheet is imported once. Management users (employee_flags.manager) are never suggested.
// The first form (11-11, marks per item, qa_evals) is still read for the averages of its days.
import { addDays, businessDay, validDate, iso } from './time.js';
import { weekStart, phKey } from './perf.js';

export const FORM = [
  { key: 'opening', label: 'الافتتاح', max: 10 },
  { key: 'verify', label: 'تأكيد البيانات', max: 10 },
  { key: 'product', label: 'معرفة المنتج', max: 10 },
  { key: 'upsell', label: 'البيع الإضافي', max: 10 },
  { key: 'record', label: 'دقة التسجيل', max: 15 },
  { key: 'tone', label: 'نبرة الصوت', max: 15 },
  { key: 'complaint', label: 'التعامل مع الشكوى', max: 10 },
  { key: 'closing', label: 'إنهاء المكالمة', max: 5 },
  { key: 'policy', label: 'السياسات', max: 10 },
  { key: 'general', label: 'الالتزام العام', max: 5 },
  { key: 'pro', label: 'احترافية المكالمة', max: 20 },
];
export const TYPES = ['اوردر', 'استفسار', 'شكوى'];
const FLAGS = { csComplaint: 'العميل اشتكى لخدمة العملاء', csOrder: 'أوردر عليه شكوى من ضربه', complaint: 'شكوى', short: 'مكالمة طلب قصيرة جدًا', long: 'مكالمة طويلة', repeat: 'العميل اتصل تاني', wentToPlatform: 'ماطلبش مننا وطلب من طلبات أو الموقع', fixed: 'الأوردر اتعدل بعد الضرب' };
const PER_WEEK = 5;
export const CRITICAL = {};

// The sheet's grade.
export const gradeOf = pct => pct == null ? null : pct >= 90 ? 'ممتاز' : pct >= 80 ? 'جيد جدًا' : pct >= 70 ? 'جيد' : pct >= 60 ? 'مقبول' : 'ضعيف';
// The call type as written in the sheet («اوردر »، «استفساار»، «شكوي») → one of TYPES.
export const typeOf = t => { const s = String(t || '').replace(/\s+/g, ''); return /^ا?و?ردر|order/i.test(s) ? 'اوردر' : /^ا*ستف/.test(s) ? 'استفسار' : /^شك/.test(s) ? 'شكوى' : s ? s.slice(0, 20) : null; };
// Names compared the way people write them (spaces, ى/ي, ة/ه, أ/ا, «عبد ال…»).
export const normName = n => String(n || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/عبد\s+ال/g, 'عبدال').replace(/\s+/g, ' ').trim();

// Scores of the 11 items (missing = not scored) → total, max, percent. An old row with no 11th item is out of 100.
export function scoreOf(scores) {
  let total = 0, max = 0;
  FORM.forEach((f, i) => { const v = scores[i]; if (v == null || v === '') return; const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > f.max) throw Error(f.label); total += n; max += f.max; });
  if (!max) return null;
  if (scores[10] == null || scores[10] === '') max = Math.max(max, 100);
  return { total, max, pct: Math.round(total / max * 1000) / 10 };
}

function setup(app) {
  const { db, fail } = app;
  const managers = async () => new Set((await db.prepare('SELECT employee_id FROM employee_flags WHERE manager = 1').all().catch(() => [])).map(r => r.employee_id));

  // The calls to review this week, per employee (built from the linked days).
  async function sample(week, now) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)).filter(d => d <= businessDay(now));
    const all = [];
    // Karim 11-20 (measured: this screen took 25.8 s, it read a day's whole call log 7 times): a day more than two days old no
    // longer changes (the repeat and order windows are over), so its calls are kept in the database once they are worked out.
    // A day that came out with no calls is never kept (its history may simply not have been imported yet).
    const settled = d => addDays(d, 2) < businessDay(now);
    for (const d of days) {
      const key = 'qa_calls:v1:' + d;
      if (settled(d)) {
        let kept = null; try { kept = JSON.parse((await db.prepare('SELECT value FROM settings WHERE key = ?').get(key))?.value || 'null'); } catch {}
        if (Array.isArray(kept) && kept.length) { all.push(...kept); continue; }
      }
      try {
        const p = await app.perfDay(d, now); all.push(...p.calls);
        if (settled(d) && p.calls.length) await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(p.calls)).catch(() => {});
      } catch {}
    }
    const done = new Map((await db.prepare('SELECT call_key, COUNT(*) n FROM qa_scores WHERE day BETWEEN ? AND ? AND call_key IS NOT NULL GROUP BY call_key').all(week, addDays(week, 6))).map(r => [r.call_key, r.n]));
    const skip = await managers();
    // Karim 11-16 «الجودة مع الشكاوى»: a call from a customer who complained to customer service that week, and the call
    // that took an order customer service tied a complaint to, are reviewed first.
    const cs = await db.prepare("SELECT e.day, e.phone, l.employee, l.at FROM cs_entries e LEFT JOIN cs_links l ON l.entry_id = e.id WHERE e.day BETWEEN ? AND ? AND e.complaint IS NOT NULL")
      .all(addDays(week, -1), addDays(week, 7)).catch(() => []);
    const csPhones = new Set(cs.map(x => phKey(x.phone)).filter(Boolean));
    const emps = new Map((await db.prepare('SELECT id, name FROM employees').all()).map(e => [normName(e.name), e.id]));
    const csOrders = cs.filter(x => x.employee && x.at).map(x => ({ id: emps.get(normName(x.employee)), at: x.at })).filter(x => x.id);
    for (const c of all) {
      if (c.phk && csPhones.has(c.phk) && !c.flags.includes('csComplaint')) c.flags.unshift('csComplaint');
      if (csOrders.some(o => o.id === c.employeeId && o.at >= c.at - 2 * 60000 && o.at <= c.at + 30 * 60000) && !c.flags.includes('csOrder')) c.flags.unshift('csOrder');
    }
    const weight = c => c.flags.length + (c.flags.includes('csComplaint') || c.flags.includes('csOrder') ? 10 : 0);
    const by = new Map(); for (const c of all) if (!skip.has(c.employeeId)) (by.get(c.employeeId) || by.set(c.employeeId, []).get(c.employeeId)).push(c);
    const out = [];
    for (const [, list] of by) {
      const rnd = c => { let h = 0; for (const ch of c.key + week) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
      const pick = [...list].sort((a, b) => weight(b) - weight(a) || rnd(a) - rnd(b)).slice(0, PER_WEEK);
      for (const { phk, ...c } of pick) out.push({ ...c, at: iso(c.at), flagLabels: c.flags.map(f => FLAGS[f] || f), evaluated: done.get(c.key) || 0 });
    }
    return out;
  }
  const shape = r => ({ id: r.id, day: r.day, employeeId: r.employee_id, employee: r.employee_name, phone: r.phone, time: r.call_time, type: r.call_type,
    scores: JSON.parse(r.scores || '[]'), total: r.total, max: r.max_total, pct: r.pct, grade: gradeOf(r.pct), notes: r.notes, evaluator: r.evaluator, source: r.source, at: iso(r.created_at) });

  app.route('GET', '/api/qa', async ctx => {
    await app.requireAdmin(ctx);
    const today = businessDay(ctx.now);
    const to = validDate(String(ctx.query.to || '')) ? ctx.query.to : validDate(String(ctx.query.week || '')) ? addDays(weekStart(ctx.query.week), 6) : today;
    const from = validDate(String(ctx.query.from || '')) && ctx.query.from <= to ? ctx.query.from : to;
    const week = weekStart(validDate(String(ctx.query.week || '')) ? ctx.query.week : to);
    const skip = await managers();
    const emps = (await db.prepare('SELECT id, name, active, deleted_at FROM employees ORDER BY name COLLATE NOCASE').all());
    const names = new Map(emps.map(e => [e.id, e.name]));
    const rows = await db.prepare('SELECT * FROM qa_scores WHERE day BETWEEN ? AND ? ORDER BY day DESC, call_time DESC, id DESC LIMIT 5000').all(from, to);
    // The Excel reports hold the evaluations only: the week's suggested calls (a heavy read) are not worked out for them (12-25).
    const calls = ctx.query.calls === '0' ? [] : (await sample(week, ctx.now)).map(c => ({ ...c, employee: names.get(c.employeeId) || '—' }));
    // Karim 12-12: where the call recordings page of Arabicss is (as the collector PC reports it), so a rated call links to its recording.
    const cs = await db.prepare("SELECT value FROM settings WHERE key = 'collector_status'").get().catch(() => null);
    let recordingsRoot = null; try { recordingsRoot = JSON.parse(cs?.value || '{}').recordingsRoot || null; } catch {}
    return { from, to, week, recordingsRoot, form: FORM, types: TYPES, calls, entries: rows.map(shape),
      employees: emps.filter(e => e.active && !e.deleted_at && !skip.has(e.id)).map(e => ({ id: e.id, name: e.name })) };
  });

  const write = async (ctx, who, b, id) => {
    const day = String(b.day || ''); if (!validDate(day) || day > businessDay(ctx.now)) fail(400, 'اختار يوم المكالمة');
    const emp = await db.prepare('SELECT id, name FROM employees WHERE id = ?').get(Number(b.employeeId)); if (!emp) fail(400, 'اختار الموظف');
    const type = TYPES.includes(b.type) ? b.type : fail(400, 'اختار نوع المكالمة');
    const time = /^\d{1,2}:\d{2}$/.test(String(b.time || '')) ? String(b.time).padStart(5, '0') : fail(400, 'اكتب وقت المكالمة');
    const scores = FORM.map(f => { const v = b.scores?.[f.key]; return v == null || v === '' ? null : Number(v); });
    let s; try { s = scoreOf(scores); } catch (e) { fail(400, 'درجة «' + e.message + '» أكبر من حدها أو مش رقم'); }
    if (!s) fail(400, 'اكتب الدرجات');
    if (scores.some(v => v == null)) fail(400, 'اكتب درجة كل بند (صفر لو مااتعملش)');
    const phone = String(b.phone || '').replace(/[^\d…+]/g, '').slice(0, 20) || null, notes = String(b.notes || '').slice(0, 1000) || null;
    const callKey = /^\d{4}-\d{2}-\d{2}\|\d+\|\d+$/.test(String(b.callKey || '')) ? String(b.callKey) : null;
    if (id) {
      const r = await db.prepare('UPDATE qa_scores SET day=?, employee_id=?, employee_name=?, phone=?, call_time=?, call_type=?, scores=?, total=?, max_total=?, pct=?, notes=?, evaluator=? WHERE id = ?')
        .run(day, emp.id, emp.name, phone, time, type, JSON.stringify(scores), s.total, s.max, s.pct, notes, who.name, id);
      if (!r.changes) fail(404, 'التقييم مش موجود');
    } else {
      await db.prepare('INSERT INTO qa_scores (day, employee_id, employee_name, phone, call_time, call_type, call_key, scores, total, max_total, pct, notes, evaluator, source, ext_key, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(day, emp.id, emp.name, phone, time, type, callKey, JSON.stringify(scores), s.total, s.max, s.pct, notes, who.name, 'marsad', 'm|' + day + '|' + emp.id + '|' + (phone || '') + '|' + time, ctx.now)
        .catch(e => { if (/UNIQUE/i.test(String(e.message))) fail(409, 'المكالمة دي متقيّمة قبل كده (نفس الموظف واليوم والرقم والوقت)'); throw e; });
    }
    await app.audit('qa_score', emp.id, { actor: who.name, day, pct: s.pct, id: id || null });
    return { ok: true, ...s, grade: gradeOf(s.pct) };
  };
  app.route('POST', '/api/qa', async ctx => { const who = await app.requireAdmin(ctx, 'write'); return write(ctx, who, ctx.body || {}, null); });
  app.route('PUT', '/api/qa', async ctx => { const who = await app.requireAdmin(ctx, 'write'); return write(ctx, who, ctx.body || {}, Number(ctx.body?.id) || fail(400, 'invalid_id')); });
  app.route('DELETE', '/api/qa', async ctx => {
    const who = await app.requireAdmin(ctx, 'write'), id = Number(ctx.body?.id || ctx.query.id);
    const r = await db.prepare('DELETE FROM qa_scores WHERE id = ?').run(id); if (!r.changes) fail(404, 'التقييم مش موجود');
    await app.audit('qa_score_deleted', null, { actor: who.name, id });
    return { ok: true };
  });

  // Karim 12-29: the sheet writes some employees by another name («اماني احمد»); a name he linked once stays linked.
  const linkedNames = async () => { try { return JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'qa_names'").get())?.value || '{}') || {}; } catch { return {}; } };
  const setting = (key, value) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, JSON.stringify(value));
  // What makes two rows of the sheet the same evaluation: the call itself (number and time) when it is written, else the
  // employee with the marks and the notes. Never the row number: a sheet that grew a line above is still the same sheet.
  const sameAs = (day, name, phone, time, scores, notes) => phone && time ? day + '|' + phone + '@' + time
    : [day, normName(name), FORM.map((_, i) => scores[i] ?? (i < 10 ? 0 : '')).join(','), String(notes || '').replace(/\s+/g, ' ').trim()].join('|');

  // The sheet, sent by the admin page in parts (the browser reads the Excel file; a day is never cut between two parts).
  // An evaluation already in the Marsad is not added again, however often the sheet is sent; a name not found among the
  // employees is kept by its name and reported back.
  app.route('POST', '/api/qa/import', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const list = Array.isArray(ctx.body?.rows) ? ctx.body.rows.slice(0, 500) : [];
    const emps = await db.prepare('SELECT id, name FROM employees').all(), byName = new Map(), byId = new Map(emps.map(e => [e.id, e])), alias = await linkedNames();
    for (const e of emps) { const n = normName(e.name); if (!byName.has(n)) byName.set(n, e); }
    const find = n => { const k = normName(n); if (byName.has(k)) return byName.get(k); if (byId.has(alias[k])) return byId.get(alias[k]); const two = k.split(' ').slice(0, 2).join(' '); return [...byName].find(([x]) => x.split(' ').slice(0, 2).join(' ') === two)?.[1] || null; };
    const writes = [], unmatched = new Map(), rows = []; let bad = 0;
    for (const x of list) {
      const day = String(x.day || ''), name = String(x.name || '').replace(/\s+/g, ' ').trim();
      if (!validDate(day) || !name) { bad++; continue; }
      const scores = FORM.map((_, i) => { const v = x.scores?.[i]; return v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v); });
      let s; try { s = scoreOf(scores); } catch { s = null; } if (!s) { bad++; continue; }
      const e = find(name); if (!e) unmatched.set(name, (unmatched.get(name) || 0) + 1);
      const ph = String(x.phone ?? '').replace(/\D/g, '').slice(0, 20), phone = (/^1\d{9}$/.test(ph) ? '0' + ph : ph) || null, time = /^\d{1,2}:\d{2}/.test(String(x.time || '')) ? String(x.time).slice(0, 5).padStart(5, '0') : null;
      rows.push({ day, id: e?.id ?? null, name: e?.name || name, phone, time, type: typeOf(x.type), scores, s, notes: String(x.notes || '').trim().slice(0, 1000) || null });
    }
    // The days of this part only are read, once (indexed by day).
    const have = new Map(), days = rows.map(r => r.day).sort();
    if (days.length) for (const r of await db.prepare("SELECT day, employee_id, employee_name, phone, call_time, scores, notes FROM qa_scores WHERE day BETWEEN ? AND ?").all(days[0], days.at(-1))) {
      const k = sameAs(r.day, find(r.employee_name)?.name || r.employee_name, r.phone, r.call_time, JSON.parse(r.scores || '[]'), r.notes); have.set(k, (have.get(k) || 0) + 1);
    }
    const seen = new Map();
    for (const r of rows) {
      const k = sameAs(r.day, r.name, r.phone, r.time, r.scores, r.notes), n = (seen.get(k) || 0) + 1; seen.set(k, n);
      if (n <= (have.get(k) || 0)) continue;
      writes.push(db.prepare('INSERT OR IGNORE INTO qa_scores (day, employee_id, employee_name, phone, call_time, call_type, call_key, scores, total, max_total, pct, notes, evaluator, source, ext_key, created_at) VALUES (?,?,?,?,?,?,NULL,?,?,?,?,?,?,?,?,?)')
        .bind(r.day, r.id, r.name, r.phone, r.time, r.type, JSON.stringify(r.scores), r.s.total, r.s.max, r.s.pct, r.notes, 'الشيت', 'import', 's|' + k + '|' + n, ctx.now));
    }
    let added = 0;
    for (let i = 0; i < writes.length; i += 100) for (const r of await db.batch(writes.slice(i, i + 100))) added += r?.changes || 0;
    if (added) await app.audit('qa_import', null, { actor: who.name, added });
    return { ok: true, added, skipped: rows.length - added, bad, unmatched: [...unmatched].map(([name, n]) => ({ name, n })) };
  });

  // Karim 12-29 (the sheet of 12-12 went in twice, 18 minutes apart): the evaluations of one call that came in from two
  // uploads, and the shadows of the sheet's real zeros (the new form read by the old columns kept only its zero rows, with
  // no type and no notes; the real zero has both and stays). Shown first; removed only when he presses, and what was
  // removed is kept in the settings (qa_removed:…).
  const WASTE = {
    duplicates: `SELECT id FROM (SELECT id, created_at, MIN(id) OVER w AS first_id, MIN(created_at) OVER w AS first_at FROM qa_scores WHERE source = 'import' AND phone IS NOT NULL AND call_time IS NOT NULL
      WINDOW w AS (PARTITION BY day, employee_name, phone, call_time, scores, COALESCE(notes, ''))) WHERE id > first_id AND created_at > first_at + 60000 ORDER BY id LIMIT 1000`,
    zeros: "SELECT id FROM qa_scores WHERE source = 'import' AND total = 0 AND phone IS NULL AND call_type IS NULL AND call_time = '00:00' AND notes IS NULL ORDER BY id LIMIT 1000",
  };
  const waste = what => db.prepare('SELECT * FROM qa_scores WHERE id IN (' + WASTE[what] + ') ORDER BY day, id').all();
  app.route('GET', '/api/qa/review', async ctx => {
    await app.requireAdmin(ctx, 'admin');
    const out = {};
    for (const what of Object.keys(WASTE)) out[what] = (await waste(what)).map(shape);
    out.names = (await db.prepare("SELECT employee_name AS name, COUNT(*) AS n, MAX(day) AS last FROM qa_scores WHERE employee_id IS NULL GROUP BY employee_name ORDER BY last DESC, n DESC").all());
    out.employees = await db.prepare('SELECT id, name FROM employees ORDER BY name COLLATE NOCASE').all();
    return out;
  });
  app.route('POST', '/api/qa/clean', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin'), what = String(ctx.body?.what || '');
    if (!Object.hasOwn(WASTE, what)) fail(400, 'invalid');
    const rows = await waste(what);
    if (!rows.length || rows.length !== Number(ctx.body?.count)) fail(409, 'العدد اتغيّر. راجع القايمة تاني قبل المسح');
    const r = await db.batch([setting('qa_removed:' + ctx.now + ':' + what, rows), db.prepare('DELETE FROM qa_scores WHERE id IN (' + WASTE[what] + ')').bind()]);
    await app.audit('qa_score_deleted', null, { actor: who.name, what, count: rows.length });
    return { ok: true, removed: r[1]?.changes ?? rows.length };
  });
  app.route('POST', '/api/qa/name', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin'), name = String(ctx.body?.name || '').trim();
    const e = await db.prepare('SELECT id, name FROM employees WHERE id = ?').get(Number(ctx.body?.employeeId)); if (!e || !name) fail(400, 'اختار الموظف');
    const r = await db.batch([setting('qa_names', { ...await linkedNames(), [normName(name)]: e.id }), db.prepare('UPDATE qa_scores SET employee_id = ?, employee_name = ? WHERE employee_id IS NULL AND employee_name = ?').bind(e.id, e.name, name)]);
    await app.audit('qa_score', e.id, { actor: who.name, name, linked: r[1]?.changes || 0 });
    return { ok: true, linked: r[1]?.changes || 0, employee: e.name };
  });

  // For the KPI page: each employee's quality score in a period (the sheet's percent; the first form's days too).
  app.qaRange = async (from, to) => {
    const rows = [...await db.prepare('SELECT employee_id, evaluator, pct AS total FROM qa_scores WHERE day BETWEEN ? AND ? AND employee_id IS NOT NULL').all(from, to),
      ...await db.prepare('SELECT employee_id, evaluator, total FROM qa_evals WHERE day BETWEEN ? AND ?').all(from, to)];
    const emp = new Map(), sup = new Map();
    for (const r of rows) {
      const e = emp.get(r.employee_id) || emp.set(r.employee_id, { sum: 0, n: 0 }).get(r.employee_id); if (r.total != null) { e.sum += r.total; e.n++; }
      sup.set(r.evaluator, (sup.get(r.evaluator) || 0) + 1);
    }
    return { employees: new Map([...emp].map(([id, x]) => [id, { qaScore: x.n ? Math.round(x.sum / x.n * 10) / 10 : null, qaCount: x.n }])), supervisors: sup };
  };
  // The employee's own page: the last evaluations with their notes.
  app.qaOf = async (id, from, to) => (await db.prepare('SELECT day, call_time, pct, notes, evaluator FROM qa_scores WHERE employee_id = ? AND day BETWEEN ? AND ? ORDER BY day DESC, id DESC LIMIT 20').all(id, from, to))
    .map(q => ({ callAt: q.day + (q.call_time ? 'T' + q.call_time + ':00+02:00' : ''), total: q.pct, critical: null, notes: q.notes, by: q.evaluator }));
  app.isManager = async id => (await managers()).has(Number(id));
  app.managerIds = managers;
}

export { setup, FLAGS };
