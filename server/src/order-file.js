// ملف الأوردر (Karim 12-22: «عايز كل التفاصيل اللي تخلي فيه قرار … ونشوفها في شغل المرصد كله»): one order from every source it
// passed through — the platform, the transfer, Apex, the pilot, the branch bot, customer service, the supervisors' answers —
// as one line of time, with how the branch was at that moment. Read only when someone opens it, never with a page.
import { addDays, businessDay, cairoParts, iso, validDate } from './time.js';
import { parseJson } from './order-match.js';
import { dispatchActorLabel } from './order-identifiers.js';
import { REASONS } from './reviews.js';
import { OWNERS } from './cancels.js';
import { TUNE } from './tune.js';
import { otherDish } from './items.js';
import { siteLines, sitePayment, talabatDiscounts, talabatPayment, websiteDiscounts } from './transfer.js';

const MIN = 60000, NEAR = 30 * MIN, TRIP = 10 * MIN;
const PLATFORM_OWNER = { Customer: 'العميل', Vendor: 'المطعم', Platform: 'طلبات', Transport: 'التوصيل', Rider: 'الطيار' };
const at = v => { const t = typeof v === 'number' ? v : Date.parse(v || ''); return Number.isFinite(t) && t > 0 ? t : null; };
const mins = (a, b) => a && b ? Math.round((b - a) / MIN) : null;

function setup(app) {
  const { db, fail } = app;

  app.route('GET', '/api/orders/file', async ctx => {
    const viewer = await app.requireAdmin(ctx);
    const source = String(ctx.query.source || ''), ref = String(ctx.query.ref || '').trim(), day = validDate(String(ctx.query.day || '')) ? ctx.query.day : businessDay(ctx.now);
    if (!['apex', 'talabat', 'site'].includes(source) || !/^\d{1,24}$/.test(ref)) fail(400, 'رقم الأوردر مش مظبوط');
    const snap = parseJson((await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(day))?.data, {}) || {};
    const names = app.apexNameMap ? await app.apexNameMap() : {}, who = u => u ? names[u] || u : null, pilotName = async p => p ? (app.courierName ? await app.courierName(p) : p) : null;
    const list = k => (Array.isArray(snap[k]) ? snap[k] : []).filter(x => x?.no != null);
    // Everything Apex shows about one order, from the lists it can be in. A cancelled one keeps its entry time apart from its cancel time.
    const apexOf = no => {
      if (no == null) return null;
      const n = String(no), has = k => list(k).find(x => String(x.no) === n), c = has('cancels'), parts = [c && { ...c, at: c.entry }, has('open'), has('online'), has('lateOut')].filter(Boolean);
      if (!parts.length) return null;
      const a = {}; for (const p of parts) for (const [k, v] of Object.entries(p)) if (v != null && v !== '') a[k] = v;
      return { ...a, no: n, enteredAt: at(a.at), outAt: at(a.out), cancel: c ? { at: at(c.at), by: who(c.by), reason: [c.reasonName, c.reason].filter(Boolean).join(' — ') || null } : null, open: !!has('open') };
    };

    // The same order on its platform and on Apex.
    let platform = source === 'apex' ? null : source, platformRef = source === 'apex' ? null : ref, apex = source === 'apex' ? apexOf(ref) : null;
    const siteMatches = async () => (await app.site?.apexMatch(day, await db.prepare('SELECT * FROM site_orders WHERE day = ?').all(day)).catch(() => null))?.matches;
    if (source === 'apex' && apex && ['طلبات', 'الموقع'].includes(apex.kind)) {
      const m = apex.kind === 'طلبات' ? (await app.talabat?.matchDay(day).catch(() => null))?.matches : await siteMatches();
      for (const [id, a] of m || []) if (String(a?.no) === apex.no) { platform = apex.kind === 'طلبات' ? 'talabat' : 'site'; platformRef = String(id); break; }
    } else if (source === 'talabat') apex = apexOf((await app.talabat?.matchDay(day).catch(() => null))?.matches.get(ref)?.no);
    else if (source === 'site') apex = apexOf((await siteMatches())?.get(Number(ref))?.no);

    const keys = [apex && ['apex', apex.no], platform && [platform, platformRef]].filter(Boolean);
    const T = platform === 'talabat' ? await db.prepare('SELECT * FROM talabat_orders WHERE id = ?').get(platformRef) : null;
    const S = platform === 'site' ? await db.prepare('SELECT s.*, d.actor, n.reason AS cancel_reason, n.at AS cancel_at FROM site_orders s LEFT JOIN site_dispatch_actors d ON d.site_id = s.id LEFT JOIN site_cancel_notes n ON n.site_id = s.id WHERE s.id = ?').get(Number(platformRef)) : null;
    if (!apex && !T && !S) fail(404, 'المرصد مالقاش تفاصيل للأوردر ده في يوم ' + day);
    const orderNos = [platformRef, T?.code, apex?.no].filter(Boolean).map(String), refs = [...new Set(keys.map(k => String(k[1])))], qs = l => l.map(() => '?').join(',');
    const [job, auto, bot, complaints, reviews, owners, closures] = await Promise.all([
      platform ? db.prepare('SELECT * FROM transfer_jobs WHERE source = ? AND ref = ?').get(platform, platformRef) : null,
      platform ? db.prepare('SELECT * FROM auto_transfer_log WHERE source = ? AND ref = ?').get(platform, platformRef) : null,
      db.prepare('SELECT * FROM bot_cases WHERE day IN (?,?) AND ref IN (' + qs(refs) + ') ORDER BY id').all(day, addDays(day, 1), ...refs),
      db.prepare('SELECT e.* FROM cs_entries e LEFT JOIN cs_links l ON l.entry_id = e.id WHERE e.day BETWEEN ? AND ? AND (l.apex_no = ? OR e.order_no IN (' + qs(orderNos) + ')) ORDER BY e.id LIMIT 20').all(day, addDays(day, 7), apex?.no || '-', ...orderNos),
      db.prepare('SELECT * FROM exception_reviews WHERE day = ? AND ref IN (' + qs(refs) + ')').all(day, ...refs),
      db.prepare('SELECT * FROM cancel_owners WHERE key IN (' + qs(keys) + ')').all(...keys.map(k => k.join(':'))),
      db.prepare('SELECT * FROM talabat_closures WHERE day = ?').all(day),
    ]);
    const jp = parseJson(job?.payload, {}) || {}, jr = parseJson(job?.result, {}) || {};
    const cardKey = jr.orderNo != null ? String(jr.orderNo) : apex?.no;
    const cardChanges = cardKey ? await db.prepare("SELECT text, created_at FROM telegram_log WHERE kind = 'markRestored' AND key LIKE ?").all('mark:%:' + cardKey + ':%').catch(() => []) : [];
    // Karim 12-29: each discount line on the order (coupon/offer), its amount and who funds it (طلبات / المطعم) — the same parse the transfer used.
    const prof = platform ? parseJson((await db.prepare('SELECT data FROM match_profiles WHERE source = ? AND ref = ?').get(platform, String(platformRef)).catch(() => null))?.data, {}) || {} : {};
    const rawLines = platform === 'talabat' ? talabatDiscounts(prof.bill || [])
      : platform === 'site' ? (p => websiteDiscounts(p, p?.method === 'mixed' && Number(p.onlinePaid) > 0.01 && Number(p.due) > 0.01))(prof.payment || null) : [];
    const discountLines = (rawLines || []).filter(d => Number(d.amount)).map(d => ({
      text: String(d.text || '').split('|')[0].replace(/[:：]\s*$/, '').trim().slice(0, 60) || 'خصم',
      amount: Math.round((Number(d.amount) || 0) * 100) / 100, who: d.who || null }));

    // Karim 2027-01-02 «دايما التفاصيل ناقصه ولازم تكمل بالتدوير»: what had to be looked up elsewhere — how it is paid, what it cost before the
    // discount, the dishes with their choices, the customer's other orders of the day, and (the manager's account only) his phone and address.
    const r2 = v => Math.round(Number(v) * 100) / 100, opts = i => [...new Set([...(i.options || []).map(o => o?.name), ...(i.modifiers || [])].map(x => String(x || '').trim()).filter(Boolean))].slice(0, 12);
    const wanted = (T ? parseJson(T.items, []) || [] : S ? siteLines(Array.isArray(prof.items) ? prof.items : []) : []).filter(i => i?.name).slice(0, 40)
      .map(i => ({ qty: i.qty, name: i.nameShown || i.name, raw: i.name, options: [...(i.wheelPrize ? ['جايزة عجلة الحظ'] : []), ...opts(i)] }));
    const off = platform === 'site' ? websiteDiscounts(prof.payment || null, false).reduce((n, x) => n + (Number(x.amount) || 0), 0) : 0;
    const total = T?.total ?? S?.total ?? null, pay = ['cash', 'paid'].includes(job?.payment) ? job.payment : S ? sitePayment(prof.payment, S.total) : T ? talabatPayment(prof.bill || [], prof.livePay) : null;
    const sale = apex ? list('salesReview').find(x => String(x.no) === apex.no) : null;
    const money = { before: T ? T.subtotal ?? null : S?.total != null && off ? r2(S.total + off) : null, platformTotal: total, onlinePaid: Number(prof.payment?.onlinePaid) > 0.01 ? r2(prof.payment.onlinePaid) : null,
      pay: { cash: 'كاش', paid: 'مدفوع أونلاين', mixed: 'جزء كاش وجزء أونلاين', unpaid: 'أونلاين ولسه ماتدفعش' }[pay] || sale?.pay || null };
    const ten = v => String(v || '').replace(/\D/g, '').slice(-10), c = jp.customer || {}, p = platform === 'site' ? prof.customer || {} : prof, real = v => v && String(v).trim() !== '0' ? String(v).trim() : null;
    const phone = ten(c.phone || apex?.customer?.phone || p.phoneDisplay || p.phone || p.mobileDisplay || p.mobile), full = viewer.role === 'admin';
    const contact = full ? { phone: phone ? (/^1\d{9}$/.test(phone) ? '0' + phone : phone) : null, address: real(p.address) || [real(c.address), real(c.floor) && 'دور ' + c.floor, real(c.flat) && 'شقة ' + c.flat].filter(Boolean).join('، ') || null } : null;
    const others = phone.length === 10 ? [...new Map([...list('online'), ...list('cancels').map(x => ({ ...x, at: x.entry, cancelled: true }))].filter(x => String(x.no) !== apex?.no && ten(x.customer?.phone) === phone).map(x => [String(x.no), x])).values()]
      .slice(0, 10).map(x => ({ no: String(x.no), sn: x.sn ?? null, kind: x.kind || null, ref: x.tag ? String(x.tag) : null, branch: x.branch || null, at: iso(at(x.at)), amount: x.amount ?? null, cancelled: !!x.cancelled })) : [];
    const issues = apex ? list('issues').filter(x => String(x.no) === apex.no).slice(0, 5).map(x => x.type + (x.detail ? ': ' + String(x.detail).slice(0, 200) : '')) : [];

    const events = [], add = (t, text, by, tone) => { if (t) events.push({ at: iso(t), text, by: by || null, tone: tone || null }); };
    if (T) {
      add(T.received_at || T.placed_at, 'وصل على طلبات'); add(T.accepted_at, 'اتقبل على طلبات');
      add(T.picked_up_at, 'خرج على طلبات'); add(T.delivered_at, 'اتسلّم على طلبات', null, 'ok');
      const on = String(T.cancel_owner || '').replace(/^Owner:\s*/i, '');
      add(T.cancelled_at, 'اتلغى على طلبات' + (T.cancel_reason ? ' — ' + T.cancel_reason : ''), PLATFORM_OWNER[on] ? 'على ' + PLATFORM_OWNER[on] : on || null, 'bad');
    }
    if (S) {
      add(S.received_at || S.created_at, 'وصل على الموقع'); add(S.transfer_at, 'اتبعت للفرع على الموقع' + (S.branch ? ' — ' + S.branch : ''));
      add(S.out_at, 'خرج على الموقع' + (S.driver ? ' مع ' + S.driver : ''), dispatchActorLabel(S.actor) || null); add(S.delivered_at, 'اتسلّم على الموقع', null, 'ok');
      if (/cancel|refund/i.test(S.status || '')) add(S.cancel_at || S.gone_at || S.modified_at, 'اتلغى على الموقع' + (S.cancel_reason ? ' — ' + S.cancel_reason : ''), null, 'bad');
    }
    if (auto) add(auto.first_at, 'مراجعة التحويل الآلي: ' + (auto.decision === 'wait' ? 'اتساب للموظف' : 'اتبعت آلي') + (auto.reasons ? ' — ' + auto.reasons : ''), null, auto.decision === 'wait' ? 'warn' : null);
    const enteredBy = job && ['auto_done', 'entered'].includes(job.state) && job.employee_name ? job.employee_name : who(apex?.user);
    if (job?.state === 'auto_failed') add(job.at, 'ماتسجلش على Apex — ' + (parseJson(job.result, {})?.error || 'من غير سبب'), job.employee_name, 'bad');
    if (apex) {
      const pilot = await pilotName(apex.pilot);
      add(apex.enteredAt, 'اتسجل على Apex' + (apex.sn != null ? ' #' + apex.sn : ''), enteredBy);
      add(apex.outAt, 'اتحمّل على الطيار' + (pilot ? ' ' + pilot : ''), null, apex.wait > (snap.settings?.late || 30) ? 'warn' : null);
      if (apex.cancel) add(apex.cancel.at, 'اتلغى على Apex' + (apex.cancel.reason ? ' — ' + apex.cancel.reason : ''), apex.cancel.by, 'bad');
    }
    for (const b of bot) { add(b.created_at, 'الفرع على البوت: ' + String(b.text || '').split('\n')[0].slice(0, 200), b.from_name); if (b.done_at) add(b.done_at, 'رد على طلب الفرع: ' + ({ approved: 'موافقة على الإلغاء', rejected: 'رفض الإلغاء' }[b.outcome] || b.outcome_note || 'اتقفل') + (['approved', 'rejected'].includes(b.outcome) && b.outcome_note ? ' — ' + b.outcome_note : ''), b.done_by); }
    for (const c of complaints) add(c.created_at, (c.complaint ? 'شكوى: ' + c.complaint : c.rating != null ? 'تقييم ' + c.rating + ' من 5' : 'تعليق') + (c.comment ? ' — «' + c.comment + '»' : ''), c.by_name, c.complaint ? 'bad' : null);
    for (const r of reviews) add(r.at, 'مراجعة: ' + (r.verdict === 'ok' ? 'مش غلط — ' + (REASONS[r.reason] || REASONS.other) : 'غلط فعلًا') + (r.note ? ' — ' + r.note : ''), r.by_name);
    for (const o of owners) add(o.at, 'الإلغاء اتحدد على: ' + (OWNERS[o.owner] || o.owner) + (o.name ? ' — ' + o.name : ''), o.by_name);
    for (const c of cardChanges) add(c.created_at, String(c.text || '').replace(/^[^|]*\|\s*⚠️\s*/, '').split('\n')[0].slice(0, 200), null, 'warn');
    events.sort((a, b) => a.at.localeCompare(b.at));

    // How the branch was when the order went in. Apex sends every platform order but only the late hotline ones, so what was still
    // inside is «at least».
    let around = null;
    if (apex?.enteredAt && apex.branch) {
      const t = apex.enteredAt, all = new Map();
      for (const k of ['open', 'online', 'lateOut']) for (const x of list(k)) if (x.branch === apex.branch && String(x.no) !== apex.no) all.set(String(x.no), { ...all.get(String(x.no)), ...x });
      const rows = [...all.values()].map(x => ({ ...x, a: at(x.at), o: at(x.out) })), inside = rows.filter(x => x.a && x.a <= t && (x.o == null || x.o > t));
      const late = list('lateOut').filter(x => x.branch === apex.branch && String(x.no) !== apex.no && Math.abs(at(x.at) - t) <= NEAR), hour = (snap.hours || []).find(h => h.h === cairoParts(t).hour);
      const b = (snap.branches || []).find(x => x.name === apex.branch), trip = apex.outAt && apex.pilot ? rows.filter(x => x.pilot === apex.pilot && x.o && Math.abs(x.o - apex.outAt) <= TRIP) : [];
      const s = (snap.staff || []).find(x => x.name === apex.user), shut = platform === 'talabat' ? closures.filter(c => (c.branch || c.name || '').includes(apex.branch) && c.started_at <= t + NEAR && (c.ended_at || ctx.now) >= t - NEAR).length : 0;
      around = { inside: inside.length, lateNear: late.length, lateNearAvg: late.length ? Math.round(late.reduce((n, x) => n + (Number(x.wait) || 0), 0) / late.length) : null,
        hourOrders: hour?.orders ?? null, branchAvg: b?.avgOut == null ? null : Math.round(b.avgOut), branchLate: b?.outLate ?? null, branchOut: b?.outCount ?? null, closures: shut,
        trip: trip.map(x => x.sn ?? x.no), staff: s ? { orders: s.orders ?? null, issues: s.issues ?? null, cancels: s.cancels ?? null } : null };
    }
    const accepted = at(T?.accepted_at) || at(S?.received_at) || at(S?.created_at), end = apex?.cancel?.at || at(T?.delivered_at) || at(S?.delivered_at), detail = snap.details?.[apex?.no];
    const discount = job ? {
      platform: Math.round((Number(jp.platformDiscount) || 0) * 100) / 100,     // خصم طلبات: حصة طلبات، اللي بتتكتب في العلامة المميزة
      restaurant: Math.round((Number(jp.restaurantDiscount) || 0) * 100) / 100, // خصم على المطعم
      sign: jp.sign && jp.sign !== '.' ? jp.sign : null,                        // العلامة المميزة زي ما اتكتبت على الكارت
      target: jp.targetTotal ?? jr.target ?? null,                              // الإجمالي اللي Apex لازم يوصله
      gap: Math.round((Number(jr.gap) || 0) * 100) / 100,                       // فرق سعر المنيو مع Apex: + أزيد (اتخصم) / - أقل (محتاج مراجعة)
      before: jr.before ?? null,                                                // إجمالي Apex قبل التعديل
      cardDiscount: Math.round((Number(jr.cardDiscount) || 0) * 100) / 100,     // الخصم اللي اتحط فعلًا على كارت العميل على Apex
      cardNoteCleared: jr.cardNoteCleared === true,                             // العلامة المميزة اتمسحت واتكتبت تاني
      apexTotal: jr.total ?? null,                                              // الإجمالي اللي اتكتب فعلًا على Apex
      // خصم كان على كارت العميل نفسه (تعويض/ولاء) — المرصد قراه وطبّقه وأعاد كتابة الكارت باللي فاضل للأوردر الجاي.
      card: jp.apexCustomerBenefit ? {
        note: jp.apexCustomerBenefit.original || null,
        worth: jp.apexCustomerBenefit.worth ?? jp.apexCustomerBenefit.amount ?? null,
        oneTime: !!jp.apexCustomerBenefit.oneTime,
        percent: jp.apexCustomerBenefit.percent ?? null,
        next: jp.apexCustomerBenefit.next || null,
        freeItems: Array.isArray(jp.apexCustomerBenefit.items) ? jp.apexCustomerBenefit.items.length : 0,
      } : null,
      lines: discountLines,
      auto: job.employee_name === 'المرصد آلي',
    } : null;
    return {
      day, source, ref, apexNo: apex?.no || null, sn: apex?.sn ?? null, platform, platformRef, code: T?.code || null, kind: apex?.kind || (platform === 'talabat' ? 'طلبات' : 'الموقع'), branch: apex?.branch || S?.branch || T?.store || null,
      customer: apex?.customer?.name || null, area: detail?.loc || apex?.customer?.area || null, amount: apex?.amount ?? T?.subtotal ?? S?.total ?? null, note: detail?.note || null, sched: iso(at(apex?.sched) || at(S?.scheduled_at)), enteredBy, pilot: await pilotName(apex?.pilot) || S?.driver || null,
      // Karim 12-24 (#3848): what the customer asked for on Talabat, next to what is on Apex; a dish Apex has nothing of is named.
      asked: apex?.items?.length ? wanted.map(i => ({ qty: i.qty, name: i.name, ...(i.options.length ? { options: i.options } : {}), ...(T && apex.items.every(a => otherDish(i.raw + ' ' + i.name, a?.no)) ? { missing: true } : {}) })) : [],
      items: apex?.items?.length ? apex.items.filter(i => i?.name).slice(0, 40).map(i => ({ qty: i.qty, name: i.name })) : wanted.map(i => ({ qty: i.qty, name: i.name, ...(i.options.length ? { options: i.options } : {}) })),
      money, contact, others, issues, discounts: discountLines,
      // How long each step took.
      steps: { toApex: accepted && apex?.enteredAt ? mins(accepted, apex.enteredAt) : null, toApexSec: accepted && apex?.enteredAt ? Math.max(0, Math.round((apex.enteredAt - (at(T?.received_at || T?.placed_at) || accepted)) / 1000)) : null, inBranch: apex?.wait ?? mins(apex?.enteredAt, apex?.outAt) ?? (apex?.open ? mins(apex.enteredAt, ctx.now) : null), stillIn: !!apex?.open, withPilot: apex?.outAt && end && end > apex.outAt ? mins(apex.outAt, end) : null, cancelled: !!(apex?.cancel || T?.cancelled_at) },
      limits: { late: snap.settings?.late || 30, toApex: TUNE.siteTransferMin }, around, events,
      // Karim 12-29 «عايز أفهم تغيرات الكارت»: the discount and what the Marsad wrote on the customer card, read from the transfer job as it ran.
      discount,
    };
  });
}

export { setup };
