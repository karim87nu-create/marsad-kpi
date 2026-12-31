// خدمة العملاء (Karim 11-16: «صفحه تصدير لشيت خدمه العملاء ويبقي صفحه زي كده في التقرير ويتبني عليه الارقام»): the
// sheet the team fills by hand today — each comment, complaint or rating from Talabat, the website or a call, the branch,
// the customer, whether they were reached and what was done — and each branch's Talabat rating of the day next to the
// competitor's. Entered here; the reports and the Excel files count from it.
import { addDays, businessDay, validDate, iso } from './time.js';
import { fillCustomers } from './order-customer.js';

export const PLATFORMS = ['طلبات', 'الموقع', 'الكول سنتر', 'وفرها'];
export const COMPLAINT_TYPES = ['جودة الأكل', 'تأخير التجهيز', 'تأخير التوصيل', 'تأخير غير محدد', 'صنف ناقص أو غلط', 'تغليف أو انسكاب', 'تعامل وخدمة', 'دفع أو سعر', 'أخرى'];
export const DEPARTMENTS = ['المطبخ', 'التجهيز والتغليف', 'التوصيل', 'الكاشير', 'الهوت لاين', 'الأونلاين', 'خدمة العملاء', 'الصالة', 'الإدارة'];
export const REACHED = ['تم التواصل', 'عدم الرد', 'مقفول', 'لا'];
// The three branches as the page writes them (Apex writes «مدينتى»; Talabat «سيتي ستار»).
export const branchName = v => { const t = String(v || ''); return /مدينة نصر|سيتي ستار|مكرم|city ?stars|nasr/i.test(t) ? 'مدينة نصر' : /التجمع|البنفسج|tagamo|settlement/i.test(t) ? 'التجمع' : /مدينت[يى]|ساوث بارك|madinaty/i.test(t) ? 'مدينتي' : (t || null); };
const prevDay = d => new Date(Date.parse(d + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);

function setup(app) {
  const { db, fail } = app;
  const clean = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n) || null;
  const shape = (r, l) => ({ id: r.id, day: r.day, platform: r.platform, branch: r.branch, customer: r.customer, area: r.area || null, phone: r.phone, orderNo: r.order_no, rating: r.rating,
    comment: r.comment, complaint: r.complaint, complaintType: r.complaint_type, department: r.department, reached: r.reached, action: r.action, by: r.by_name, at: iso(r.updated_at),
    link: l ? { platform: l.platform, apexNo: l.apex_no, sn: l.sn, branch: l.branch, employee: l.employee, pilot: l.pilot, at: iso(l.at), out: iso(l.out_at) } : null });

  // Karim 11-16 «الشكوى تتربط بالأوردر»: the order number the customer gives (Talabat's number or its #code, the website's
  // order, or Apex's number / serial) → the Apex order: its branch, who entered it and the pilot. That day and the day before.
  async function orderOf(no, day, platform) {
    const q = String(no || '').replace(/\D/g, ''); if (!q || !validDate(day)) return null;
    const names = app.apexNameMap ? await app.apexNameMap() : {}, nm = u => u ? names[u] || u : null;
    for (const d of [day, prevDay(day)]) {
      let snap = null; try { snap = JSON.parse((await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(d))?.data || 'null'); } catch {}
      const late = new Map((snap?.lateOut || []).map(x => [String(x.no), x]));
      const of = (platform, a, branch) => a ? { platform, apexNo: String(a.no), sn: a.sn != null ? String(a.sn).replace(/\.0+$/, '') : null, branch: branchName(a.branch || branch), employee: nm(a.user),
        pilot: nm(a.pilot || late.get(String(a.no))?.pilot) || null, at: a.at ? Date.parse(a.at) : null, out: a.out ? Date.parse(a.out) : null, day: d }
        : { platform, apexNo: null, sn: null, branch: branchName(branch), employee: null, pilot: null, at: null, out: null, day: d };
      const tal = !platform || platform === 'طلبات' ? await db.prepare('SELECT id, store FROM talabat_orders WHERE day = ? AND (id = ? OR code = ?) ORDER BY (id = ?) DESC LIMIT 1').get(d, q, q, q) : null;
      if (tal) { const m = app.talabat ? await app.talabat.matchDay(d).catch(() => null) : null; return of('طلبات', m?.matches.get(tal.id), tal.store); }
      if (!platform || platform === 'الموقع') {
        const site = await db.prepare('SELECT id, branch FROM site_orders WHERE day = ? AND id = ?').get(d, Number(q)).catch(() => null);
        if (site && app.site) {
          const rows = await db.prepare('SELECT * FROM site_orders WHERE day = ?').all(d);
          const m = await app.site.apexMatch(d, rows).catch(() => null), a = m?.matches.get(site.id);
          const full = a && (snap?.online || []).find(x => String(x.no) === String(a.no));
          return of('الموقع', a ? { ...full, ...a, user: full?.user || a.user } : null, site.branch);
        }
      }
      if (platform === 'طلبات' || platform === 'الموقع') continue;
      // Apex's own number or the serial the branch sees.
      const lists = ['online', 'open', 'lateOut', 'cancels'].flatMap(k => snap?.[k] || []);
      const a = lists.find(x => String(x.no) === q) || lists.find(x => String(x.sn ?? '').replace(/\.0+$/, '') === q);
      if (a) return of(a.kind === 'طلبات' ? 'طلبات' : a.kind === 'الموقع' ? 'الموقع' : a.kind === 'وفرها' ? 'وفرها' : 'الكول سنتر', { ...a, at: a.at || a.entry }, a.branch);
    }
    return null;
  }
  app.csOrderOf = orderOf;
  app.route('GET', '/api/cs/order', async ctx => {
    await app.requireAdmin(ctx, 'csRead');
    const day = validDate(String(ctx.query.day || '')) ? ctx.query.day : businessDay(ctx.now);
    return { order: await orderOf(ctx.query.no, day, ctx.query.platform) };
  });
  const saveLink = async (id, v) => {
    const l = v.orderNo ? await orderOf(v.orderNo, v.day, v.platform) : null;
    if (!l) { await db.prepare('DELETE FROM cs_links WHERE entry_id = ?').run(id); return null; }
    await db.prepare('INSERT INTO cs_links (entry_id, platform, apex_no, sn, branch, employee, pilot, at, out_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(entry_id) DO UPDATE SET platform = excluded.platform, apex_no = excluded.apex_no, sn = excluded.sn, branch = excluded.branch, employee = excluded.employee, pilot = excluded.pilot, at = excluded.at, out_at = excluded.out_at')
      .run(id, l.platform, l.apexNo, l.sn, l.branch, l.employee, l.pilot, l.at, l.out);
    return l;
  };

  app.route('GET', '/api/cs', async ctx => {
    const who = await app.requireAdmin(ctx, 'csRead');
    const to = validDate(String(ctx.query.to || '')) ? ctx.query.to : businessDay(ctx.now);
    const from = validDate(String(ctx.query.from || '')) && ctx.query.from <= to ? ctx.query.from : to;
    const rows = await db.prepare('SELECT * FROM cs_entries WHERE day BETWEEN ? AND ? ORDER BY day DESC, id DESC LIMIT 5000').all(from, to);
    const links = new Map((await db.prepare('SELECT l.* FROM cs_links l JOIN cs_entries e ON e.id = l.entry_id WHERE e.day BETWEEN ? AND ?').all(from, to).catch(() => [])).map(l => [l.entry_id, l]));
    const manual = await db.prepare('SELECT * FROM cs_branch_day WHERE day BETWEEN ? AND ? ORDER BY day, branch').all(from, to);
    // Karim 11-16: no typing — Talabat's public pages give each day's rating; one typed by hand stays first.
    const auto = app.talabatRatings ? await app.talabatRatings(from, to) : [], key = (d, b) => d + '|' + b, ratings = new Map();
    for (const r of auto) { const x = ratings.get(key(r.day, r.branch)) || { day: r.day, branch: r.branch, rating: null, competitor: null, by: 'طلبات (تلقائي)' }; x[r.side === 'ours' ? 'rating' : 'competitor'] = r.rate; ratings.set(key(r.day, r.branch), x); }
    // «التقييم» of a branch's day: the average of that day's reviews on the portal when there are some (Karim's sheet), else the store's rating.
    const reviews = app.talabatReviews ? await app.talabatReviews(from, to) : [];
    const dayAvg = new Map(); for (const r of reviews) if (r.rating != null) { const k = key(r.day, r.branch), x = dayAvg.get(k) || { s: 0, n: 0 }; x.s += r.rating; x.n++; dayAvg.set(k, x); }
    for (const [k, x] of dayAvg) { const [day, branch] = k.split('|'), v = ratings.get(k) || { day, branch, rating: null, competitor: null, by: 'طلبات (تلقائي)' }; v.rating = Math.round(x.s / x.n * 100) / 100; v.reviews = x.n; ratings.set(k, v); }
    for (const r of manual) { const x = ratings.get(key(r.day, r.branch)) || { day: r.day, branch: r.branch }; ratings.set(key(r.day, r.branch), { ...x, rating: r.rating ?? x.rating ?? null, competitor: r.competitor ?? x.competitor ?? null, by: r.by_name }); }
    // The website's customer ratings (the app's rating of each order, and the review form), with the order's branch.
    const site = [
      ...(await db.prepare('SELECT r.order_id, r.rating, r.comment, r.at, o.branch FROM site_ratings r LEFT JOIN site_orders o ON o.id = r.order_id WHERE r.at >= ? AND r.at < ?').all(Date.parse(from + 'T00:00:00Z'), Date.parse(addDays(to, 2) + 'T00:00:00Z')))
        .map(r => ({ ...r, day: businessDay(r.at) })).filter(r => r.day >= from && r.day <= to)   // the day it was given, like Talabat's
        .map(r => ({ day: r.day, platform: 'الموقع', branch: branchName(r.branch), orderNo: String(r.order_id), rating: r.rating, comment: r.comment, auto: 'rating' })),
      ...(await db.prepare('SELECT r.*, o.branch FROM site_reviews r LEFT JOIN site_orders o ON o.id = r.order_id WHERE r.day BETWEEN ? AND ?').all(from, to))
        .map(r => ({ day: r.day, platform: 'الموقع', branch: branchName(r.branch), orderNo: r.order_id == null ? null : String(r.order_id), customer: r.reviewer, phone: r.phone, rating: r.rating, comment: r.review ? [r.product, r.review].filter(Boolean).join(': ') : null, auto: 'review' }))];
    const talabat = reviews.map(r => ({ day: r.day, platform: 'طلبات', branch: branchName(r.branch), orderNo: r.order_id, rating: r.rating, comment: r.text, auto: 'talabat' }));
    // Karim 11-16 «التعليقات الايجابيه ... نخليها تلقائي»: every 5-star rating with words, from Talabat and the website.
    const positive = [...talabat, ...site].filter(r => r.rating === 5 && r.comment && String(r.comment).trim().length >= 2)
      .map(r => ({ day: r.day, platform: r.platform, branch: branchName(r.branch), customer: r.customer || null, orderNo: r.orderNo || null, comment: r.comment }));
    const entries = rows.map(r => shape(r, links.get(r.id)));
    const orderKey = (platform, no) => no ? platform + ':' + String(no).replace(/^#\s*/, '') : null;
    const latest = new Map();
    for (const e of entries) {
      const k = orderKey(e.platform, e.orderNo);
      if (k && !latest.has(k)) latest.set(k, e);
    }
    const matched = new Set();
    const platformFeedback = [...talabat, ...site].map(r => {
      const e = latest.get(orderKey(r.platform, r.orderNo));
      if (!e || matched.has(e.id)) return r;
      matched.add(e.id);
      return { ...r, customer: r.customer || e.customer, phone: r.phone || e.phone, complaint: e.complaint, reached: e.reached, action: e.action, followupId: e.id };
    });
    // The customer's name, phone and area from the order on Apex; a failed read leaves the rows as they are.
    await fillCustomers(db, [...platformFeedback, ...entries]).catch(e => console.error('customers of the reviews', e?.message));
    return { from, to, me: { name: who.name, role: who.role }, platforms: PLATFORMS, reached: REACHED, complaintTypes: COMPLAINT_TYPES, departments: DEPARTMENTS, entries, platformFeedback, positive, talabat, ratings: [...ratings.values()].sort((a, b) => a.day.localeCompare(b.day) || a.branch.localeCompare(b.branch)), site };
  });

  const read = (b, now) => {
    const day = String(b.day || ''); if (!validDate(day) || day > businessDay(now)) fail(400, 'اختار اليوم');
    const platform = PLATFORMS.includes(b.platform) ? b.platform : fail(400, 'اختار المنصة');
    const rating = b.rating == null || b.rating === '' ? null : Number(b.rating);
    if (rating != null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) fail(400, 'التقييم من 1 لـ 5');
    const v = { day, platform, branch: clean(b.branch, 60), customer: clean(b.customer, 80), phone: clean(String(b.phone ?? '').replace(/[^\d+]/g, ''), 20), orderNo: clean(b.orderNo, 30), rating,
      comment: clean(b.comment, 1000), complaint: clean(b.complaint, 500), reached: b.reached && REACHED.includes(b.reached) ? b.reached : null, action: clean(b.action, 500) };
    if (v.complaint) {
      if (b.complaintType && !COMPLAINT_TYPES.includes(b.complaintType)) fail(400, 'اختار نوع الشكوى');
      if (b.department && !DEPARTMENTS.includes(b.department)) fail(400, 'اختار القسم المعني');
      if (Object.hasOwn(b, 'complaintType')) v.complaintType = b.complaintType || null;
      if (Object.hasOwn(b, 'department')) v.department = b.department || null;
    }
    if (!v.comment && !v.complaint && v.rating == null) fail(400, 'اكتب التعليق أو الشكوى أو التقييم');
    return v;
  };
  // The order's branch when the employee did not choose one.
  const withBranch = async v => { if (!v.branch && v.orderNo) v.branch = (await orderOf(v.orderNo, v.day, v.platform))?.branch || null; if (!v.branch) fail(400, 'اختار الفرع (أو اكتب رقم أوردر المرصد يعرفه)'); return v; };
  // Each customer-service user changes only their own lines; admin and supervisors any.
  const own = async (who, id) => { const e = await db.prepare('SELECT by_name, complaint_type, department FROM cs_entries WHERE id = ?').get(id); if (!e) fail(404, 'السطر مش موجود');
    if (who.role === 'cs' && e.by_name !== who.name) fail(403, 'السطر ده سجّله ' + (e.by_name || 'حد تاني') + '؛ تعدّل سطورك بس'); return e; };
  app.route('POST', '/api/cs', async ctx => {
    const who = await app.requireAdmin(ctx, 'cs'), v = await withBranch(read(ctx.body || {}, ctx.now));
    const r = await db.prepare('INSERT INTO cs_entries (day, platform, branch, customer, phone, order_no, rating, comment, complaint, complaint_type, department, reached, action, by_name, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(v.day, v.platform, v.branch, v.customer, v.phone, v.orderNo, v.rating, v.comment, v.complaint, v.complaintType ?? null, v.department ?? null, v.reached, v.action, who.name, ctx.now, ctx.now);
    const link = await saveLink(r.lastInsertRowid, v).catch(() => null);
    return { ok: true, id: r.lastInsertRowid, link };
  });
  app.route('PUT', '/api/cs', async ctx => {
    const who = await app.requireAdmin(ctx, 'cs'), id = Number(ctx.body?.id), previous = await own(who, id);
    const v = await withBranch(read(ctx.body || {}, ctx.now));
    // The line stays under the name of who wrote it.
    const r = await db.prepare('UPDATE cs_entries SET day=?, platform=?, branch=?, customer=?, phone=?, order_no=?, rating=?, comment=?, complaint=?, complaint_type=?, department=?, reached=?, action=?, updated_at=? WHERE id = ?')
      .run(v.day, v.platform, v.branch, v.customer, v.phone, v.orderNo, v.rating, v.comment, v.complaint, v.complaint ? (v.complaintType === undefined ? previous.complaint_type : v.complaintType) : null,
        v.complaint ? (v.department === undefined ? previous.department : v.department) : null, v.reached, v.action, ctx.now, id);
    if (!r.changes) fail(404, 'السطر مش موجود');
    const link = await saveLink(id, v).catch(() => null);
    return { ok: true, link };
  });
  app.route('DELETE', '/api/cs', async ctx => {
    const who = await app.requireAdmin(ctx, 'cs'), id = Number(ctx.body?.id || ctx.query.id); await own(who, id);
    const r = await db.prepare('DELETE FROM cs_entries WHERE id = ?').run(id); if (!r.changes) fail(404, 'السطر مش موجود');
    await db.prepare('DELETE FROM cs_links WHERE entry_id = ?').run(id);
    await app.audit('cs_deleted', null, { actor: who.name, id });
    return { ok: true };
  });
  // Karim 12-05 (the team's old complaints sheet): each row once. The sheet's columns «المنصة» and «الفرع» are mixed in many rows,
  // so each value is read for what it is. A row of type «الغاء» is a cancellation, not a complaint: cancellations come from the
  // Talabat portal and the Apex cancel reports, never from this sheet, so they are counted and left out.
  const platformOf = v => { const t = String(v || ''); return /هوت|لاين|لابن/.test(t) ? 'الكول سنتر' : /وفرها/.test(t) ? 'وفرها' : /طل?با?ات|طليات|اطلب|talabat/i.test(t) ? 'طلبات' : /موقع/.test(t) ? 'الموقع' : null; };
  const branchOfText = v => { const t = String(v || ''); return /تجمع/.test(t) ? 'التجمع' : /نصر/.test(t) ? 'مدينة نصر' : /مد[ي]?نت[يى]|مديني/.test(t) ? 'مدينتي' : null; };
  const TYPE_MAP = [
    [/الغاء|إلغاء/, 'cancel'], [/جود/, ['جودة الأكل', 'المطبخ']], [/مفقود|ناقص/, ['صنف ناقص أو غلط', 'التجهيز والتغليف']], [/صنف خاط|خطا في (?:ال)?تحضير|خطأ في (?:ال)?تحضير/, ['صنف ناقص أو غلط', 'المطبخ']],
    [/تاخير|تأخير/, ['تأخير غير محدد', null]], [/طيار|مندوب/, ['تعامل وخدمة', 'التوصيل']], [/مسئول|مسؤول/, ['تعامل وخدمة', 'الإدارة']], [/تغليف|انسكاب/, ['تغليف أو انسكاب', 'التجهيز والتغليف']],
  ];
  app.route('POST', '/api/cs/import', async ctx => {
    const who = await app.requireAdmin(ctx, 'admin');
    const list = Array.isArray(ctx.body?.rows) ? ctx.body.rows.slice(0, 300) : [];
    const writes = [], out = { added: 0, skipped: 0, cancellations: 0, bad: 0, complaintsAdded: 0, complaintsSkipped: 0, surveysAdded: 0, surveysSkipped: 0 };
    const seen = new Set(), counted = (survey, added) => { out[added ? 'added' : 'skipped']++; out[(survey ? 'surveys' : 'complaints') + (added ? 'Added' : 'Skipped')]++; };
    for (const x of list) {
      const day = String(x.day || '').slice(0, 10), norm = t => String(t ?? '').normalize('NFKC').replace(/[\p{M}ـ\\]/gu, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
      if (!validDate(day) || day > businessDay(ctx.now)) { out.bad++; continue; }
      const survey = x.kind === 'survey', t = norm(x.type), hit = TYPE_MAP.find(([re]) => re.test(t));
      if (!survey && hit?.[1] === 'cancel') { out.cancellations++; continue; }
      const cells = [x.platform, x.branch].map(norm), platform = cells.map(platformOf).find(Boolean), branch = cells.map(branchOfText).find(Boolean) || 'غير محدد';
      const common = { survey, day, platform, branch, customer: clean(x.customer, 80), area: clean(x.area, 80), notes: clean(x.notes, 1000), phone: clean(String(x.phone ?? '').replace(/[^\d+]/g, ''), 20), orderNo: clean(x.orderNo, 30) };
      let w;
      if (survey) {
        const rating = x.rating == null || x.rating === '' ? null : Number(x.rating), occurrence = Number(x.occurrence);
        if (!platform || (!common.notes && rating == null) || (rating != null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) || !Number.isInteger(occurrence) || occurrence < 1 || occurrence > 5000) { out.bad++; continue; }
        // A survey can legitimately repeat identical answers (same name/branch/text). Its occurrence
        // number in that day's report preserves each while removing repeats of the same upload.
        const key = ['cs-survey', day, platform, branch, norm(common.area), norm(common.customer), norm(common.notes), rating ?? '', norm(common.orderNo), norm(common.phone), occurrence].join('|');
        w = { ...common, key, rating, text: null, type: null, dept: null, action: null };
      } else {
        const text = clean(x.complaint, 500), action = clean(x.action, 500);
        if (!platform || !text || text.length < 3) { out.bad++; continue; }
        const [type, dept] = hit?.[1] || ['أخرى', null];
        // Unchanged historical key: existing imported complaints are still recognized, even when a
        // neighbouring survey was previously (incorrectly) read as their notes/area.
        const key = ['cs', day, platform, branch, norm(x.customer), norm(text).slice(0, 120)].join('|');
        w = { ...common, key, rating: null, text, type, dept, action };
      }
      if (seen.has(w.key)) { counted(survey, false); continue; }
      seen.add(w.key); writes.push(w);
    }
    // Keep a record and its import key together in a short atomic batch, including competing re-uploads.
    // The guarded insert has no effect when its key exists; the key for a new insert points to the
    // highest AUTOINCREMENT id in this same transaction. No extra schema or live migration is needed.
    const insert = db.prepare('INSERT INTO cs_entries (day, platform, branch, customer, phone, order_no, rating, comment, complaint, complaint_type, department, reached, action, by_name, created_at, updated_at, area) SELECT ?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM cs_import_keys WHERE key = ?)');
    const keyInsert = db.prepare('INSERT OR IGNORE INTO cs_import_keys (key, entry_id) SELECT ?, MAX(id) FROM cs_entries');
    for (let i = 0; i < writes.length; i += 30) {
      const chunk = writes.slice(i, i + 30);
      const result = await db.batch(chunk.flatMap(w => [insert.bind(w.day, w.platform, w.branch, w.customer, w.phone, w.orderNo, w.rating, w.notes, w.text, w.type, w.dept, w.action, w.survey ? 'شيت الاستبيان' : 'الشيت', ctx.now, ctx.now, w.area, w.key), keyInsert.bind(w.key)]));
      chunk.forEach((w, j) => counted(w.survey, !!result[j * 2].changes));
    }
    if (out.added) await app.audit('cs_import', null, { actor: who.name, added: out.added, complaints: out.complaintsAdded, surveys: out.surveysAdded });
    return { ok: true, ...out };
  });
  // The branch's rating of the day on Talabat and the competitor's (empty removes it).
  app.route('POST', '/api/cs/rating', async ctx => {
    const who = await app.requireAdmin(ctx, 'cs'), b = ctx.body || {};
    const day = String(b.day || ''); if (!validDate(day)) fail(400, 'اختار اليوم');
    const branch = clean(b.branch, 60) || fail(400, 'اختار الفرع');
    const num = v => { if (v == null || v === '') return null; const n = Number(v); if (!(n >= 0 && n <= 5)) fail(400, 'التقييم من 0 لـ 5'); return Math.round(n * 100) / 100; };
    const rating = num(b.rating), competitor = num(b.competitor);
    if (rating == null && competitor == null) await db.prepare('DELETE FROM cs_branch_day WHERE day = ? AND branch = ?').run(day, branch);
    else await db.prepare('INSERT INTO cs_branch_day (day, branch, rating, competitor, by_name, at) VALUES (?,?,?,?,?,?) ON CONFLICT(day, branch) DO UPDATE SET rating = excluded.rating, competitor = excluded.competitor, by_name = excluded.by_name, at = excluded.at')
      .run(day, branch, rating, competitor, who.name, ctx.now);
    return { ok: true };
  });
}

export { setup };
