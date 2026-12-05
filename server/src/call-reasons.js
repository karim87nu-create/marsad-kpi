// أسباب المكالمات (Karim 12-05): the sheet the employees fill by hand for every call they take — the call's reason (an order for
// a branch, a wrong number, an area we do not deliver to, a price question, …), whether it succeeded, and a short detail (for
// «اوت زون» the area). It is imported once (the file is read in the admin page, sent in parts) and shown next to the calls, so the
// reasons behind the calls that never became orders can be seen. Phone numbers are not kept.
import { businessDay, validDate } from './time.js';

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

function setup(app) {
  const { db, fail } = app;
  let cache = new Map();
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

  app.route('GET', '/api/call-reasons', async ctx => {
    await app.requireAdmin(ctx);
    const from = String(ctx.query.from || ''), to = String(ctx.query.to || '');
    if (!validDate(from) || !validDate(to) || from > to) fail(400, 'اختار فترة صحيحة');
    const k = from + '|' + to, hit = cache.get(k);
    if (hit && ctx.now - hit.at < 60000) return hit.v;
    const [byReason, byDay, zones, range] = await Promise.all([
      db.prepare("SELECT reason, branch, COUNT(*) AS n, SUM(status = 'ناجحة') AS ok FROM call_reasons WHERE day BETWEEN ? AND ? GROUP BY reason, branch ORDER BY n DESC").all(from, to),
      db.prepare("SELECT day, COUNT(*) AS n, SUM(reason = 'أوردر') AS orders FROM call_reasons WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day").all(from, to),
      db.prepare("SELECT detail, COUNT(*) AS n FROM call_reasons WHERE day BETWEEN ? AND ? AND reason = 'خارج نطاق التوصيل' AND detail IS NOT NULL GROUP BY detail ORDER BY n DESC LIMIT 40").all(from, to),
      db.prepare('SELECT MIN(day) AS first, MAX(day) AS last, COUNT(*) AS n FROM call_reasons').get(),
    ]);
    const total = byReason.reduce((n, r) => n + r.n, 0);
    const v = { from, to, total, coverage: { first: range?.first || null, last: range?.last || null, all: range?.n || 0 },
      reasons: byReason.map(r => ({ reason: r.reason, branch: r.branch, n: r.n, ok: r.ok || 0 })), days: byDay.map(r => ({ day: r.day, n: r.n, orders: r.orders || 0 })),
      zones: zones.map(r => ({ area: r.detail, n: r.n })) };
    cache.set(k, { at: ctx.now, v }); if (cache.size > 20) cache.delete(cache.keys().next().value);
    return v;
  });
}
export { setup };
