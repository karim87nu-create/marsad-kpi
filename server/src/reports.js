// التقارير اليومية (Karim 11-16: «تقارير يوميه عايزها كل يوم اعرف اسحبها اكسل لليوم الي قبله أو لو هحدد فتره»): the
// numbers behind the call center's own daily sheets, one compact line per day, for the admin page to write the Excel
// files: the call center report, the branches' sales by platform and payment, the orders by branch and source, the
// cancellations, Talabat's closing time. From Apex (the cashier monitor's day), Arabicss, the website and Talabat.
// A finished day is kept once built.
import { businessDay, addDays, validDate, iso } from './time.js';
import { parseJson, goneAtOnce } from './order-match.js';
import { apexReportCancelOwner } from './cancels.js';
import { branchName } from './cs.js';
import { setupComplaintPerformance } from './complaint-performance.js';
import { siteNo, siteVia } from './site-channel.js';
import { closedMinutes, closureRows } from './branch-closures.js';
import { reclassifySales } from './sales-platform.js';
import { BRANCHES as TALABAT_BRANCHES } from './stock.js';
import { APEX_NAMES } from './menu-seed.js';

// The Marsad's own record of what it entered on Apex: which platform an Apex number came from, its area and its dishes. It fills what
// Apex does not say — a website order cancelled on Apex carries no sign of the website, and on some days the baskets came empty (12-24).
// The website number of an order the Marsad wrote on Apex.
const siteRef = job => job?.source === 'site' ? Number(job.ref) || null : null;
async function jobsByApexNo(db, from, to) {
  const out = new Map();
  for (const r of await db.prepare(`SELECT source, ref, json_extract(result, '$.orderNo') no, json_extract(payload, '$.locationNo') loc, json_extract(payload, '$.customer.address') address
    FROM transfer_jobs WHERE day BETWEEN ? AND ? AND json_valid(result) AND json_valid(payload)`).all(addDays(from, -1), to).catch(() => []))
    if (r.no != null) out.set(String(r.no), r);
  return out;
}
// A day whose baskets are all empty: the offers from the dishes the Marsad wrote for each order.
async function offersFromJobs(db, day, online) {
  if (!online.length || online.some(o => (o.items || []).some(Boolean))) return null;
  const rows = await db.prepare(`SELECT json_extract(result, '$.orderNo') no, json_extract(payload, '$.items') items FROM transfer_jobs
    WHERE day BETWEEN ? AND ? AND json_valid(result) AND json_valid(payload)`).all(addDays(day, -1), day).catch(() => []);
  return new Map(rows.filter(r => r.no != null).map(r => [String(r.no), (parseJson(r.items, []) || []).map(i => ({ name: APEX_NAMES[i.itemNo] || '', qty: Number(i.qty) || 1 }))]));
}

const r2 = v => Math.round((Number(v) || 0) * 100) / 100;
const ORDER_QUEUE = '7671';   // «طلب أوردر»: a missed call there is an order that may be lost

// Talabat has localized and older owner labels. Explicit ownership wins; a generic reason cannot establish ownership.
function cancellationOwner(value, reason, reviewed, status) {
  const clean = s => String(s || '').trim().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/[ً-ْ]/g, '').toLowerCase();
  if (/^(?:REJECTED|(?:الطلب|طلب) مرفوض)$/i.test(status || '') || /(?:^|\s)(?:الطلب|طلب)\s+مرفوض(?:$|\s|[.:：،—-])/.test(clean(reason)))
    return { owner: 'Vendor', ownerEvidence: 'طلب مرفوض على المنصة' };
  const raw = clean(value).replace(/^(?:owner|cancelled by|canceled by|الالغاء على|صاحب الالغاء)\s*[:：]\s*/, '').trim();
  const labels = raw.split(/[()[\]/]+/).map(x => x.trim()).filter(Boolean);
  if (labels.length && labels.every(label => /^(?:vendor|restaurant|merchant|store|المطعم|الفرع|المتجر)$/.test(label)))
    return { owner: 'Vendor', ownerEvidence: 'تحديد المنصة' };
  if (raw && !/^(?:unknown|n\/a|[-—]|غير معروف|غير محدد)$/.test(raw)) return { owner: raw, ownerEvidence: 'تحديد المنصة' };
  if (reviewed === 'branch') return { owner: 'Vendor', ownerEvidence: 'مسؤولية الفرع مؤكدة في مراجعة الإلغاء' };
  if (reviewed) return { owner: reviewed, ownerEvidence: 'مراجعة الإلغاء' };
  if (/(?:^(?:(?:cancelled|canceled|rejected) by (?:the )?(?:vendor|restaurant|merchant|store)|(?:الالغاء|الرفض|تم الالغاء|تم الرفض) (?:من (?:قبل )?|على )(?:المطعم|الفرع))(?:\s|:|$))/.test(clean(reason)))
    return { owner: 'Vendor', ownerEvidence: 'سبب الإلغاء في المنصة' };
  return { owner: null, ownerEvidence: null };
}


const BUILT = 8;   // a kept day built by older rules is built again (its calls are kept, only Apex's part is read)
// Talabat's reasons for what it charges to the restaurant, in the words of the sheets.
const REASON_AR = [[/order delay|too late/i, 'تأخير الأوردر (العميل لغى)'], [/spilled/i, 'انسكاب الأكل'], [/wrong order|delivered incorrectly/i, 'أوردر غلط وصل للعميل'], [/missing/i, 'صنف ناقص'], [/item.*(?:unavailable|out of stock)|not available/i, 'صنف غير متوفر'],
  [/closed/i, 'الفرع مقفول'], [/too busy/i, 'الفرع مشغول'], [/unable to (?:find|reach)|unable to find or reach/i, 'العميل مش موجود أو مبيردش'], [/change of mind/i, 'العميل غيّر رأيه'], [/incorrect address/i, 'عنوان غلط من العميل'], [/duplicate order/i, 'أوردر متكرر من العميل'],
  [/fraud/i, 'طلب احتيالي'], [/modification not possible/i, 'تعديل الأوردر مش ممكن']];
export const talabatReason = v => { const t = String(v || '').replace(/^(?:Reason|السبب)\s*:\s*/i, '').trim(); return t ? REASON_AR.find(([re]) => re.test(t))?.[1] || t : null; };

export async function reportDay(app, day, now, keptCalls = null, withCalls = true) {
  const { db } = app;
  const row = await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(day);
  const full = parseJson(row?.data, null);
  // Calls (Arabicss): totals, missed (not the short ones), after hours, the missed on the order queue.
  let calls = keptCalls;
  if (!calls && withCalls) try {
    const d = (await app.daySums(day, day, now))[0].core, r = d.report;   // the day's kept totals (12-29)
    if (r) calls = { calls: r.calls, recordedCalls: r.recordedCalls ?? r.calls, shortAbandoned: r.shortAbandoned ?? 0, answered: r.answered, abandoned: r.abandoned, afterHours: r.afterHours,
      orderQueueMissed: (d.queues || []).filter(q => String(q.queue) === ORDER_QUEUE).reduce((n, q) => n + (q.abandoned || 0), 0) };
  } catch {}
  const branches = new Map(), B = name => branches.get(name) || branches.set(name, { name, kinds: {}, sales: [], offers: { talabat: 0, site: 0 }, site: { app: 0, web: 0, other: 0 }, cancels: {} }).get(name);
  for (const b of full?.branches || []) { Object.assign(B(b.name).kinds, b.kinds || {}); if (b.sources) B(b.name).sources = { whatsapp: Number(b.sources.whatsapp) || 0, page: Number(b.sources.page) || 0, ...(b.sources.whatsappSales == null ? {} : { whatsappSales: r2(b.sources.whatsappSales), pageSales: r2(b.sources.pageSales), waNotes: Number(b.sources.waNotes) || 0 }) }; }
  for (const s of full?.sales || []) B(s.branch).sales.push({ kind: s.kind, pay: s.pay, trans: s.trans, orders: s.orders, sales: r2(s.sales), discounts: r2(s.discounts) });
  // Offers: Talabat's offer lines («عرض … طلبات», each one), the website's orders with an offer (Karim's sheets).
  const online = full?.online || [];
  // An order without its website number on Apex takes it from the Marsad's own record of writing it (12-26).
  const site = online.filter(o => o.kind === 'الموقع'), wrote = site.some(o => !siteNo(o.tag, o.customer?.name)) ? await jobsByApexNo(db, day, day) : new Map();
  const numberOf = o => siteNo(o.tag, o.customer?.name) || siteRef(wrote.get(String(o.no)));
  const via = await siteVia(db, site.map(numberOf));
  const written = await offersFromJobs(db, day, online);
  for (const o of online) {
    const items = written?.get(String(o.no)) || (o.items || []).filter(Boolean), b = B(o.branch);
    if (o.kind === 'طلبات') b.offers.talabat += items.filter(i => /عرض/.test(i.name) && /طلبات/.test(i.name)).reduce((n, i) => n + (Number(i.qty) || 0), 0);
    if (o.kind === 'الموقع') {
      if (items.some(i => /عرض/.test(i.name) || /موقع/.test(i.name))) b.offers.site++;
      const v = String(via.get(numberOf(o)) || '');
      b.site[/rest-api|app/i.test(v) ? 'app' : /checkout|store-api|admin/i.test(v) ? 'web' : 'other']++;
    }
  }
  // Website orders Apex counts and whose lines did not come: their source is unknown too.
  for (const b of branches.values()) b.site.other += Math.max(0, (Number(b.kinds['الموقع']) || 0) - b.site.app - b.site.web - b.site.other);
  const det = full?.details || {};
  const jobs = full?.cancels?.length ? await jobsByApexNo(db, day, day) : new Map(), places = new Map((full?.locations || []).map(l => [Number(l.no), l.name]));
  const cancels = (full?.cancels || []).map(raw => { const job = jobs.get(String(raw.no)), c = raw.kind === 'Hotline' && job?.source === 'site' ? { ...raw, kind: 'الموقع' } : raw; B(c.branch).cancels[c.kind] = (B(c.branch).cancels[c.kind] || 0) + 1;
    // Karim 11-16: a Hotline order taken on WhatsApp / the page says so next to the customer's name.
    const nm = String(c.customer?.name || ''), src = c.kind !== 'Hotline' ? null : /وات?س|whats/i.test(nm) ? 'whatsapp' : /بيدج|بيج|فيس|page|facebook/i.test(nm) ? 'page' : null;
    return { no: c.no, sn: c.sn, kind: c.kind, src, branch: c.branch, amount: r2(c.amount), at: c.at, reason: c.reasonName || c.reason || null, area: String(c.area || det[c.no]?.loc || places.get(Number(job?.loc)) || '').replace(/\.$/, '') || null }; });
  // Talabat's closing time: the last time each branch closed or went busy that day.
  const closedMin = closedMinutes(await closureRows(db, day, day).catch(() => []), day, now, c => c.branch || c.name || c.outlet);
  return { v: BUILT, day, linked: !!full, calls, hotline: full?.totals?.kinds?.Hotline ?? null, orders: full?.totals?.orders ?? null, sales: full ? r2(full.totals?.sales) : null, branches: [...branches.values()], cancels, closedMin };
}

function setup(app) {
  const { db } = app;
  setupComplaintPerformance(app);
  // The days (by branch) whose cancellations Talabat's own page has not given whole yet.
  async function unreadDays(from, to) {
    const read = Object.entries(app.talabatCancelsRead ? await app.talabatCancelsRead() : {}), out = [];
    for (let day = from; day <= to; day = addDays(day, 1)) { const missing = ['مدينة نصر', 'التجمع', 'مدينتي'].filter(b => !read.some(([n, x]) => branchName(n) === b && x.from <= day && day <= x.to)); if (missing.length) out.push({ day, branches: missing }); }
    return out;
  }
  // مطابقة إلغاءات طلبات بـ Apex (Karim 12-24): every Talabat order cancelled on either side, and what the other side says about it.
  app.route('GET', '/api/reports/cancel-match', async ctx => {
    await app.requireAdmin(ctx);
    const today = businessDay(ctx.now), to = String(ctx.query.to || ''), from = String(ctx.query.from || '');
    if (!validDate(from) || !validDate(to) || from > to || to > today || to >= addDays(from, 93)) app.fail(400, to >= addDays(from, 93) ? 'أكبر فترة 93 يوم؛ قسّمها على مرتين' : 'اختار فترة صحيحة');
    const jobs = await jobsByApexNo(db, from, to), byRef = new Map();
    for (const [no, j] of jobs) if (j.source === 'talabat') byRef.set(j.ref, no);
    const orders = await db.prepare(`SELECT id, day, code, vendor_id, store, status, placed_at, cancelled_at, cancel_owner, cancel_reason, total, subtotal, json_extract(milestones, '$.EARNINGS') earnings FROM talabat_orders WHERE day BETWEEN ? AND ?`).all(from, to);
    const byId = new Map(orders.map(o => [o.id, o])), byCode = new Map();
    for (const o of orders) if (o.code) { const k = o.day + '|' + o.code; byCode.set(k, byCode.has(k) ? null : o); }   // the same code twice in a day ties nothing
    const branchOfOrder = x => branchName(TALABAT_BRANCHES.find(b => b.outlet.split(';').at(-1) === String(x.vendor_id || '').split(';').at(-1))?.name || x.store);
    const isOff = o => o.status === 'CANCELLED' || o.status === 'REJECTED', rows = [];
    const apexOf = new Map((await db.prepare(`SELECT day, json_extract(data, '$.online') online, json_extract(data, '$.cancels') cancels FROM orders_days WHERE day BETWEEN ? AND ?`).all(from, to)).map(r => [r.day, r]));
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const r = apexOf.get(day) || { day };
      const live = new Map(), off = new Map(), tie = a => {
        const j = jobs.get(String(a.no)); if (j) return j.source === 'talabat' ? byId.get(j.ref) || { id: j.ref } : null;
        const code = String(a.tag || String(a.customer?.name || '').match(/#(\d{2,6})/)?.[1] || '');
        return code ? byCode.get(r.day + '|' + code) || null : null;
      };
      for (const a of parseJson(r.online, []) || []) if (a.kind === 'طلبات') { const o = tie(a); if (o) live.set(o.id, [...(live.get(o.id) || []), a]); }
      const loose = [];
      for (const a of parseJson(r.cancels, []) || []) if (a.kind === 'طلبات') { const o = tie(a); if (o) off.set(o.id, [...(off.get(o.id) || []), a]); else loose.push(a); }
      const add = (o, a, result) => rows.push({ day: r.day, result, branch: a ? branchName(a.branch) : branchOfOrder(o), orderNo: o?.id || null, code: o?.code || null, talabat: o?.status || null, talabatAt: iso(o?.cancelled_at), owner: o && isOff(o) ? o.cancel_owner : null,
        reason: o && isOff(o) ? talabatReason(o.cancel_reason) : null, deducted: o && isOff(o) && o.earnings < 0 ? r2(-o.earnings) : null, talabatAmount: o?.total ?? o?.subtotal ?? null, apexNo: a?.no ?? (o && byRef.get(o.id)) ?? null, apexSn: a?.sn ?? null, apexAt: a && off.get(o?.id)?.includes(a) || !o ? a?.at || null : null,
        apexReason: a && (!o || off.get(o.id)?.includes(a)) ? a.reasonName || a.reason || null : null, by: a && (!o || off.get(o.id)?.includes(a)) ? a.by || null : null, pilot: a?.pilot || null, apexAmount: a ? r2(a.amount) : null });
      for (const o of orders) if (o.day === r.day && isOff(o)) {
        const c = off.get(o.id), l = live.get(o.id);
        // Written twice and cancelled once: the one still there is what matters.
        if (l) add(o, l[0], 'live'); else if (c) add(o, c[0], 'both'); else add(o, null, byRef.has(o.id) ? 'gone' : 'never');
      }
      for (const [id, list] of off) { const o = byId.get(id); if (o && isOff(o)) continue; if (live.has(id)) continue; add(o || { id }, list[0], o?.status ? 'apexOnly' : 'unread'); }
      for (const a of loose) add(null, a, 'unknown');
    }
    // The day's cancelled list was read whole: an order not in it is not cancelled on Talabat, whatever its last status here.
    const unread = await unreadDays(from, to), gaps = new Set(unread.flatMap(x => x.branches.map(b => x.day + '|' + b)));
    for (const x of rows) if (x.result === 'unread' && !gaps.has(x.day + '|' + x.branch)) x.result = 'apexOnly';
    return { rows, unread };
  });
  app.route('GET', '/api/reports/platform-cancels', async ctx => {
    await app.requireAdmin(ctx);
    const today = businessDay(ctx.now), to = String(ctx.query.to || ''), from = String(ctx.query.from || '');
    if (!validDate(from) || !validDate(to) || from > to || to > today || to >= addDays(from, 93)) app.fail(400, to >= addDays(from, 93) ? 'أكبر فترة 93 يوم؛ قسّمها على مرتين' : 'اختار فترة صحيحة');
    // 12-16 (Karim: «كل ارقامنا المفروض من ابيكس»): the orders of each platform, the ratio's denominator, are Apex's — Talabat's and the
    // site's orders as the day's Apex report counts them; the website orders only say app or web (the website's own record of the channel).
    const siteRows = await db.prepare(`SELECT d.day, json_extract(o.value, '$.branch') AS branch, json_extract(o.value, '$.no') AS no, json_extract(o.value, '$.tag') AS tag, json_extract(o.value, '$.customer.name') AS name
      FROM orders_days d, json_each(d.data, '$.online') o WHERE d.day BETWEEN ? AND ? AND json_extract(o.value, '$.kind') = 'الموقع'`).all(from, to).catch(() => []);
    const jobs = await jobsByApexNo(db, from, to), numberOf = r => siteNo(r.tag, r.name) || siteRef(jobs.get(String(r.no)));
    const viaOf = await siteVia(db, siteRows.map(numberOf));
    const siteApp = new Map(), siteWeb = new Map();   // day|branch → how many of the site's orders surely came from the app / from the web
    for (const r of siteRows) { const v = viaOf.get(numberOf(r)), k = r.day + '|' + r.branch; if (!v) continue; const m = /rest-api|app/i.test(v) ? siteApp : siteWeb; m.set(k, (m.get(k) || 0) + 1); }
    const [talabatCancels, siteCancels, ratingSnapshots, apexDays, apexReviews] = await Promise.all([
      db.prepare(`SELECT t.day, t.id, t.code, t.vendor_id, t.store, t.status, t.cancelled_at, t.accepted_at, t.picked_up_at, t.received_at, t.placed_at, t.cancel_owner, t.cancel_reason, t.total, t.subtotal, o.owner AS reviewed_owner
        FROM talabat_orders t LEFT JOIN cancel_owners o ON o.key = 'talabat:' || t.id
        WHERE t.day BETWEEN ? AND ? AND (t.status IN ('CANCELLED','REJECTED','طلب مرفوض','الطلب مرفوض') OR (t.cancelled_at IS NOT NULL AND t.cancel_reason LIKE '%طلب مرفوض%'))`).all(from, to),
      db.prepare(`SELECT s.day, s.id, s.branch, s.gone_at, s.modified_at, s.out_at, s.status, s.total, c.via, n.reason, n.at AS cancel_at, o.owner AS reviewed_owner
        FROM site_orders s LEFT JOIN site_channels c USING (id) LEFT JOIN cancel_owners o ON o.key = 'site:' || s.id
        LEFT JOIN site_cancel_notes n ON n.site_id = s.id
        WHERE s.day BETWEEN ? AND ? AND s.status IN ('cancelled','refunded') AND s.branch IS NOT NULL`).all(from, to),
      db.prepare(`SELECT day, branch, side, rate FROM talabat_ratings
        WHERE day BETWEEN ? AND ? AND rate > 0 AND rate <= 5 ORDER BY day DESC, at DESC`).all(addDays(from, -30), to),
      db.prepare(`SELECT day, json_extract(data, '$.branches') AS branches, json_extract(data, '$.cancels') AS cancels, json_extract(data, '$.locations') AS locations FROM orders_days WHERE day BETWEEN ? AND ?`).all(from, to),
      db.prepare("SELECT day, ref, owner FROM cancel_owners WHERE source = 'apex' AND day BETWEEN ? AND ?").all(from, to),
    ]);
    // 12-26: a cancellation known only from Apex takes its app / web the same way as the orders it is divided by (it was always written WEB).
    const cancelledOnApex = apexDays.flatMap(x => parseJson(x.cancels, []) || []), apexSiteNo = c => siteRef(jobs.get(String(c.no))) || siteNo(c.tag, c.customer?.name);
    const cancelVia = await siteVia(db, [...siteCancels.filter(x => !x.via).map(x => x.id), ...cancelledOnApex.map(apexSiteNo)]); for (const x of siteCancels) x.via ||= cancelVia.get(Number(x.id)) || null;
    const talBranch = x => branchName(TALABAT_BRANCHES.find(b => b.outlet.split(';').at(-1) === String(x.vendor_id || '').split(';').at(-1))?.name || x.store);
    const sitePlatform = x => /rest-api|app/i.test(x.via || '') ? 'APP' : 'WEB';
    const platformTotals = [
    ];
    // Karim 12-29: cancelled before it was loaded counts nowhere. Loaded = Talabat's rider picked it up, or it is among Apex's cancellations (only
    // loaded ones are there). «طلب مرفوض» is the restaurant refusing the order: it has its own line in his report and stays.
    const refused = x => x.status !== 'CANCELLED' || /مرفوض/.test(String(x.cancel_reason || ''));
    const loadedRefs = new Set(), loadedCodes = new Set();
    for (const { day, cancels } of apexDays) for (const c of parseJson(cancels, []) || []) { const j = jobs.get(String(c.no)); if (j) loadedRefs.add(j.source + ':' + j.ref); else if (c.kind === 'طلبات') { const code = String(c.tag || String(c.customer?.name || '').match(/#(\d{2,6})/)?.[1] || ''); if (code) loadedCodes.add(day + '|' + code); } else if (c.kind === 'الموقع') { const n = apexSiteNo(c); if (n) loadedRefs.add('site:' + n); } }
    const talabatCounted = talabatCancels.filter(x => refused(x) || x.picked_up_at || (!x.accepted_at && !goneAtOnce(x)) || loadedRefs.has('talabat:' + x.id) || (x.code && loadedCodes.has(x.day + '|' + x.code)));
    const siteCounted = siteCancels.filter(x => x.out_at || loadedRefs.has('site:' + x.id));
    const list = [
      ...talabatCounted.map(x => ({ day: x.day, orderNo: x.id, code: x.code, branch: talBranch(x), platform: 'Talabat', status: x.status, at: iso(x.cancelled_at),
        amount: x.total ?? x.subtotal, reason: talabatReason(x.cancel_reason), ...cancellationOwner(x.cancel_owner, x.cancel_reason, x.reviewed_owner, x.status) })),
      ...siteCounted.map(x => ({ day: x.day, orderNo: String(x.id), branch: branchName(x.branch), platform: sitePlatform(x), ...(x.via ? {} : { platformUnknown: true }), status: x.status, at: iso(x.cancel_at || x.gone_at || x.modified_at), amount: x.total, reason: x.reason,
        ...(x.reviewed_owner ? { owner: ['branch', 'employee'].includes(x.reviewed_owner) ? 'Vendor' : x.reviewed_owner } : cancellationOwner(null, x.reason)) })),
    ];
    const reviewed = new Map(apexReviews.map(x => [x.day + '|' + x.ref, x.owner]));
    // Karim 12-24 «الالغاءات انا عايزها من طلبات، الأسباب اللي على المطعم»: a Talabat cancellation, its reason and whom it is on are Talabat's
    // own; Apex only adds the area. What the two disagree on is the matching report's (/api/reports/cancel-match). A website order cancelled
    // on Apex as «Hotline» is a website one, tied by the Marsad's own record of the order and listed once.
    const byRef = new Map([...jobs.values()].map(j => [j.source + ':' + j.ref, j])), listed = new Map(list.map(x => [x.platform === 'Talabat' ? 'talabat:' + x.orderNo : 'site:' + x.orderNo, x])), used = new Set();
    const placesOf = new Map(apexDays.map(x => [x.day, new Map((parseJson(x.locations, []) || []).map(l => [Number(l.no), l.name]))]));
    // Cancelled on the platform and still counted on Apex: its area from our own record.
    for (const x of list) x.area ||= placesOf.get(x.day)?.get(Number(byRef.get((x.platform === 'Talabat' ? 'talabat:' : 'site:') + x.orderNo)?.loc)) || null;
    for (const { day, branches, cancels } of apexDays) {
      const places = placesOf.get(day);
      for (const b of parseJson(branches, [])) {
        const branch = branchName(b.name), whatsapp = Number(b.sources?.whatsapp) || 0;
        const hotline = Math.max(0, (Number(b.kinds?.Hotline) || 0) - whatsapp - (Number(b.sources?.page) || 0));
        const siteAll = Number(b.kinds?.['الموقع']) || 0, app = Math.min(siteAll, siteApp.get(day + '|' + b.name) || 0);
        platformTotals.push({ day, branch, platform: 'Talabat', orders: Number(b.kinds?.['طلبات']) || 0 }, { day, branch, platform: 'WEB', orders: siteAll - app, unknown: Math.max(0, siteAll - app - (siteWeb.get(day + '|' + b.name) || 0)) }, { day, branch, platform: 'APP', orders: app });
        platformTotals.push({ day, branch, platform: 'Hotline', orders: hotline }, { day, branch, platform: 'Whatsapp', orders: whatsapp }, { day, branch, platform: 'Page', orders: Number(b.sources?.page) || 0 });
      }
      const orders = new Map(parseJson(cancels, []).map(c => [String(c.no), c]));
      for (const [no, c] of orders) {
        const job = jobs.get(no), kind = job?.source === 'talabat' || (!job && c.kind === 'طلبات') ? 'Talabat' : job?.source === 'site' || c.kind === 'الموقع' ? 'site' : null;
        const area = String(c.area || places.get(Number(job?.loc)) || '').replace(/\.$/, '') || null;
        if (kind === 'Talabat') { const known = job && listed.get('talabat:' + job.ref); if (known) known.area ||= area; continue; }
        if (kind) {
          let known = job ? listed.get('site:' + job.ref) : null;
          // Entered by hand (no record of ours): the same branch's cancelled order of the same amount, not taken twice.
          if (!job) known = list.find(x => !x.apex && !used.has(x) && x.day === day && ['WEB', 'APP'].includes(x.platform) && x.branch === branchName(c.branch) && Math.abs(Number(x.amount) - Number(c.amount)) < 1);
          if (known) { used.add(known); known.area ||= area; if (known.reason && known.owner) continue; }
          const reason = [c.reasonName, c.reason].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(' — ') || null, owner = apexReportCancelOwner(c, reviewed.get(day + '|' + no));
          if (known) { if (!known.reason) known.reason = reason; if (!known.owner) { known.owner = owner; known.ownerEvidence = 'سبب الإلغاء على Apex'; } continue; }
          const via = cancelVia.get(apexSiteNo(c)) || null;
          list.push({ day, orderNo: job?.ref || no, apex: true, branch: branchName(c.branch), platform: sitePlatform({ via }), ...(via ? {} : { platformUnknown: true }), at: c.at, amount: c.amount, area, reason, owner });
          continue;
        }
        if (c.kind !== 'Hotline') continue;
        const name = String(c.customer?.name || '');
        const platform = c.src === 'page' || /بيدج|بيج|فيس|page|facebook/i.test(name) ? 'Page' : c.src === 'whatsapp' || /وات?س|whats/i.test(name) ? 'Whatsapp' : 'Hotline';
        list.push({ day, orderNo: no, branch: branchName(c.branch), platform, at: c.at, amount: c.amount,
          area,
          reason: [c.reasonName, c.reason].filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join(' — ') || null,
          owner: apexReportCancelOwner(c, reviewed.get(day + '|' + no)) });
      }
    }
    const dates = new Map();
    for (let day = from; day <= to; day = addDays(day, 1)) dates.set(day, { day, closedMin: {} });
    const closures = await closureRows(db, from, to);
    for (const [day, d] of dates) d.closedMin = closedMinutes(closures, day, ctx.now, row => talBranch({ vendor_id: row.outlet, store: row.branch || row.name || row.outlet }));
    return { days: [...dates.values()], talabatUnread: await unreadDays(from, to), ratingSnapshots, list: list.sort((a, b) => b.day.localeCompare(a.day) || (b.at || '').localeCompare(a.at || '')), platformTotals };
  });
  app.route('GET', '/api/reports/sales', async ctx => {
    await app.requireAdmin(ctx);
    const today = businessDay(ctx.now), from = String(ctx.query.from || ''), to = String(ctx.query.to || '');
    if (!validDate(from) || !validDate(to) || from > to || to > today || to >= addDays(from, 93)) app.fail(400, to >= addDays(from, 93) ? 'أكبر فترة 93 يوم؛ قسّمها على مرتين' : 'اختار فترة صحيحة');
    const snapshots = await db.prepare('SELECT day, data, received_at FROM orders_days WHERE day BETWEEN ? AND ?').all(from, to);
    const byDay = new Map(snapshots.map(row => [row.day, row]));
    const days = [];
    for (let day = from; day <= to; day = addDays(day, 1)) {
      const row = byDay.get(day), full = parseJson(row?.data, null);
      const branches = new Map();
      const branch = name => {
        name = String(name || '').trim() || 'فرع غير معروف';
        if (!branches.has(name)) branches.set(name, { name, sales: [], offers: { talabat: 0, site: 0 } });
        return branches.get(name);
      };
      for (const sale of await reclassifySales(db, full, day)) {
        const pay = String(sale.pay || '').trim();
        const payment = { cash: 'Cash', visa: 'Visa', ledge: 'Ledge' }[pay.toLowerCase()];
        branch(sale.branch).sales.push({
          kind: String(sale.kind || '').trim() || 'منصة غير محددة',
          pay: typeof payment === 'string' ? payment : 'دفع غير مؤكد',
          apexPay: pay, trans: sale.trans || '', orders: Number(sale.orders) || 0,
          sales: r2(sale.sales), discounts: r2(sale.discounts),
        });
      }
      let summaryOnly = false;
      for (const b of full?.branches || []) {
        const group = branch(b.name);
        // 01-01: the Hotline orders by where they were taken (WhatsApp / the page), for the sales page.
        if (b.sources) group.sources = { whatsapp: Number(b.sources.whatsapp) || 0, page: Number(b.sources.page) || 0, ...(b.sources.whatsappSales == null ? {} : { whatsappSales: r2(b.sources.whatsappSales), pageSales: r2(b.sources.pageSales) }) };
        if (group.sales.length || (!b.orders && !b.sales)) continue;
        summaryOnly = true;
        group.sales.push({ kind: 'منصة غير محددة', pay: 'دفع غير مؤكد', apexPay: '', trans: '', orders: Number(b.orders) || 0,
          sales: r2(b.sales), discounts: b.discounts == null ? null : r2(b.discounts) });
      }
      if (!branches.size && (full?.totals?.orders || full?.totals?.sales)) {
        summaryOnly = true;
        const t = full.totals;
        branch('').sales.push({ kind: 'منصة غير محددة', pay: 'دفع غير مؤكد', apexPay: '', trans: '', orders: Number(t.orders) || 0,
          sales: r2(t.sales), discounts: t.discounts == null ? null : r2(t.discounts) });
      }
      const written = await offersFromJobs(db, day, full?.online || []);
      for (const o of full?.online || []) {
        const items = written?.get(String(o.no)) || (o.items || []).filter(Boolean);
        if (o.kind === 'طلبات') branch(o.branch).offers.talabat += items.filter(i => /عرض/.test(i.name) && /طلبات/.test(i.name)).reduce((n, i) => n + (Number(i.qty) || 0), 0);
        if (o.kind === 'الموقع' && items.some(i => /عرض/.test(i.name) || /موقع/.test(i.name))) branch(o.branch).offers.site++;
      }
      days.push({ day, linked: !!full, summaryOnly, receivedAt: row?.received_at || null, branches: [...branches.values()], officer: full?.officer || null });
    }
    return { days };
  });

  app.route('GET', '/api/reports/days', async ctx => {
    await app.requireAdmin(ctx);
    const today = businessDay(ctx.now), to = validDate(String(ctx.query.to || '')) ? ctx.query.to : addDays(today, -1);
    const from = validDate(String(ctx.query.from || '')) ? ctx.query.from : to;
    if (from > to || to > today) app.fail(400, 'اختار فترة صحيحة');
    if (to >= addDays(from, 93)) app.fail(400, 'أكبر فترة للتقرير 93 يوم؛ قسّمها على مرتين');   // it once answered the first 62 days under the whole period's name
    const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
    const out = [], t0 = Date.now();
    for (const d of days) {
      if (Date.now() - t0 > 12000) app.fail(202, 'building', { building: { done: out.length, total: days.length } });   // the days done are kept; the page asks again
      const done = d < today;
      let calls = null;
      if (done) { const kept = await db.prepare('SELECT r.data, r.at, o.received_at, (SELECT MAX(h.imported_at) FROM history_reports h WHERE h.date = r.day) log_at, (SELECT MIN(h.imported_at) FROM history_reports h WHERE h.date = ?) next_at FROM report_days r LEFT JOIN orders_days o ON o.day = r.day WHERE r.day = ?').get(addDays(d, 1), d).catch(() => null), hit = parseJson(kept?.data, null);
        // Apex sent the day again after it was kept: its part is built again (the calls stay).
        // 12-29: its log came (or came whole) after it was kept: the calls are counted again too.
        if (hit?.calls?.recordedCalls != null && !(kept.log_at > kept.at) && !(kept.next_at > kept.at)) { if (hit.v === BUILT && !(kept.received_at > kept.at)) { out.push(hit); continue; } calls = hit.calls; } }
      const v = await reportDay(app, d, ctx.now, calls, ctx.query.calls !== '0');   // calls=0: the orders' sheet has no calls in it (12-25)
      // Kept only when the day is complete (Apex and the calls both there), so a day read early is built again.
      if (done && v.linked && v.calls) await db.prepare('INSERT INTO report_days (day, data, at) VALUES (?,?,?) ON CONFLICT(day) DO UPDATE SET data = excluded.data, at = excluded.at').run(d, JSON.stringify(v), ctx.now).catch(() => {});
      out.push(v);
    }
    return { from, to, days: out };
  });
}

export { setup };
