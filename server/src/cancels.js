// الإلغاءات: on whom each cancellation is. Every cancellation of the day (Apex orders deleted after the pilot took
// them, and Talabat cancellations) gets a suggestion with its evidence:
//   - the employee who entered it: the dish on Apex was not what the customer ordered, or it was entered late;
//   - the branch: an item not available, the order late leaving the branch, a cancellation Talabat put on the restaurant;
//   - the pilot (ours or Talabat's), the customer, Talabat, or another reason.
// A supervisor confirms it or picks another from the admin page; each answer teaches which owner that reason usually
// means, so the next cancellation with the same reason is suggested from what was answered (2 answers and up).
import { businessDay, iso, validDate } from './time.js';
import { sameBranch } from './talabat.js';
import { apexOrderNumber } from './order-identifiers.js';

const OWNERS = { employee: 'الموظف اللي ضربه', branch: 'الفرع', pilot: 'الطيار', customer: 'العميل', platform: 'طلبات / المنصة', other: 'سبب تاني' };
const MARSAD_USER = /marsad|المرصد/i;
const LATE_ENTRY_MIN = 10, LATE_OUT_MIN = 45;
// 11-15: «اتلغى بعد 845 دقيقة مع الطيار» — an order voided on Apex hours after it left (the next morning) is a late
// bookkeeping cancel, not the pilot's: past 3 hours it is not put on the pilot.
const BOOKED_LATE_MIN = 180;
const norm = s => String(s || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ًٌٍَُِّْ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const reasonKey = s => norm(s).split(' ').filter(w => w.length > 1).slice(0, 8).join(' ') || null;
const RULES = [
  [/انسكاب|طلب مرفوض|جوده/, 'branch', 'السبب على المطعم'],
  [/غلط|خطا|خطأ|wrong|غير المطلوب|مش المطلوب|اتضرب|بدل|تبديل|incorrect|missing item/, 'employee', 'السبب بيقول إن الأوردر اتضرب غلط'],
  [/مش متوفر|غير متوفر|خلص|نفذ|ناقص|out of stock|unavailable|not available/, 'branch', 'صنف مش متوفر في الفرع'],
  [/تاخير|اتاخر|متاخر|late|delay|too long|took long/, 'branch', 'تأخير'],
  [/طيار|pilot|rider|driver|courier|حادث|اتوه/, 'pilot', 'السبب على الطيار'],
  [/عميل|customer|رفض|مش بيرد|لا يرد|مبيردش|reach|غير العنوان|changed mind|duplicate order/, 'customer', 'السبب على العميل'],
  [/طلبات|talabat|platform|system|سيستم|منصه/, 'platform', 'السبب على المنصة'],
];

const CODE_OWNER = { 6: 'customer', 185: 'customer', 188: 'customer', 182: 'branch', 183: 'branch', 184: 'branch', 186: 'branch', 187: 'branch',
    2: 'branch', 3: 'branch', 7: 'branch', 8: 'branch', 11: 'branch', 12: 'branch', 13: 'branch', 14: 'branch', 15: 'branch', 16: 'branch', 21: 'branch' };

// Use Apex's documented void code, explicit reason, or supervisor decision for the report.
function apexReportCancelOwner(cancel, confirmed) {
  if (confirmed) return ['branch', 'employee'].includes(confirmed) ? 'Vendor' : confirmed;
  const byText = value => {
    const t = norm(value);
    const outside = /طلب العميل|الغا من العميل|رفض العميل|العميل رفض|العميل (?:مش بيرد|لا يرد|مبيردش)|عدم الرد|مبيردش|خارج (?:نطاق|منطقه) التوصيل|عنوان العميل (?:خطا|غلط)|مكرر|customer (?:request|cancel|changed|refused)|no answer|out of (?:delivery )?(?:area|zone)/.test(t);
    const restaurant = /انسكاب|طلب مرفوض|جوده|بارد|محروق|مش مستوي|تاخير|متاخر|اتاخر|مشغول|مش متوفر|غير متوفر|نفاد|(?:عدم|لعدم) (?:وجود|توافر)|(?:صنف|طلب|اوردر) (?:خاطئ|غلط|ناقص)|خطا (?:المطعم|الفرع|المطبخ)|out of stock|busy|delay|quality|spill|wrong (?:item|order)/.test(t);
    return outside && restaurant ? 'conflict' : outside ? 'customer' : restaurant ? 'branch' : null;
  };
  const base = CODE_OWNER[Number(cancel.reasonNo)] || byText(cancel.reasonName);
  const note = byText(cancel.reason);
  if (base === 'conflict' || note === 'conflict' || (base && note && base !== note)) return null;
  const owner = base || note;
  return owner === 'branch' ? 'Vendor' : owner;
}

function setup(app) {
  const { db, fail } = app;
  const parse = x => { try { return JSON.parse(x); } catch { return null; } };

  async function dayList(day) {
    const r = await db.prepare('SELECT data FROM orders_days WHERE day = ?').get(day), d = r ? parse(r.data) : null;
    const names = app.apexNameMap ? await app.apexNameMap() : {}, nm = u => names[u] || u || null;
    const m = app.talabat ? await app.talabat.matchDay(day) : { rows: [], matches: new Map() };
    const learned = app.learn ? await app.learn.pairs('cancel:owner') : new Map();
    const confirmed = new Map((await db.prepare('SELECT * FROM cancel_owners WHERE day = ?').all(day)).map(x => [x.key, x]));
    const lateOut = new Map((d?.lateOut || []).map(x => [String(x.no), x]));
    const out = [], usedApex = new Set();
    const suggest = (reasonText, ev) => {
      const why = [];
      let owner = null;
      const k = reasonKey(reasonText), seen = k && learned.get(k);
      if (seen) {
        const [best, n] = [...seen].sort((a, b) => b[1] - a[1])[0], all = [...seen.values()].reduce((a, b) => a + b, 0);
        if (n >= 2 && n / all >= 0.6) { owner = best; why.push('نفس السبب اتراجع ' + n + ' مرات وكان على: ' + OWNERS[best]); }
      }
      for (const e of ev) { if (!owner && e.owner) owner = e.owner; why.push(e.text); }
      if (!owner && reasonText) for (const [re, o, t] of RULES) if (re.test(norm(reasonText))) { owner = o; why.push(t); break; }
      return { owner: owner || null, why };
    };
    // Talabat cancellations (with the Apex order they were tied to, cancelled or not).
    for (const o of m.rows) {
      if (o.status !== 'CANCELLED' && o.status !== 'REJECTED') continue;
      const a = m.matches.get(o.id), ev = [];
      if (a) usedApex.add(String(a.no));
      const ownerTxt = String(o.cancel_owner || '').replace(/^Owner:\s*/i, '');
      // Written on Apex by the Marsad: how and when it was entered is no employee's doing.
      const byMarsad = MARSAD_USER.test(String(a?.user || ''));
      if (!byMarsad && a?.items && !a.items.ok && !a.items.uncertain && !a.items.reviewedOk) ev.push({ owner: 'employee', text: 'الأصناف على Apex مش زي طلبات: ' + [...a.items.missingOnApex, ...a.items.extraOnApex].slice(0, 4).join('، ') });
      if (!byMarsad && a && o.accepted_at && Date.parse(a.at) - o.accepted_at > LATE_ENTRY_MIN * 60000) ev.push({ owner: 'employee', text: 'اتضرب على Apex بعد ' + Math.round((Date.parse(a.at) - o.accepted_at) / 60000) + ' دقيقة من القبول' });
      if (!a && o.accepted_at && o.status === 'CANCELLED') {
        // 12-29 «يعني إيه»: accepted, then cancelled before it was on Apex says nothing about who is behind it; only Talabat's own owner and reason do.
        const m1 = o.cancelled_at ? Math.max(0, Math.round((o.cancelled_at - o.accepted_at) / 60000)) : null;
        ev.push({ text: 'اتلغى ' + (m1 == null ? 'بعد القبول' : m1 < 1 ? 'في نفس دقيقة القبول' : 'بعد القبول بـ ' + m1 + ' دقيقة') + ' ومانزلش على Apex' });
      }
      const lo = a && lateOut.get(String(a.no));
      if (lo) ev.push({ owner: 'branch', text: 'خرج من الفرع بعد ' + lo.wait + ' دقيقة' });
      if (o.picked_up_at && o.cancelled_at && o.cancelled_at - o.picked_up_at > 0) ev.push({ text: 'اتلغى بعد ما الطيار استلم بـ ' + Math.round((o.cancelled_at - o.picked_up_at) / 60000) + ' دقيقة' });
      if (/customer/i.test(ownerTxt)) ev.push({ owner: 'customer', text: 'طلبات حاططه على العميل' });
      else if (/rider|transport/i.test(ownerTxt)) ev.push({ owner: 'pilot', text: 'طلبات حاططه على طيار طلبات' });
      else if (/platform/i.test(ownerTxt)) ev.push({ owner: 'platform', text: 'طلبات حاططه على المنصة' });
      else if (/vendor/i.test(ownerTxt)) ev.push({ owner: 'branch', text: 'طلبات حاططه على المطعم' });
      // Evidence that names an employee wins over Talabat's own owner.
      ev.sort((x, y) => (y.owner === 'employee') - (x.owner === 'employee'));
      const rejected = o.status === 'REJECTED' || /(?:الطلب|طلب) مرفوض/.test(norm(o.cancel_reason));
      const s = rejected ? { owner: 'branch', why: ['طلب مرفوض على المنصة'] } : suggest(o.cancel_reason, ev);
      out.push({ key: 'talabat:' + o.id, source: 'talabat', ref: o.id, code: o.code, at: iso(o.cancelled_at), store: o.store, branch: a?.branch || null, apexNo: a?.no ?? null, apexSn: a?.sn ?? null, user: a?.user || null,
        pilot: null, amount: o.subtotal ?? o.total ?? null, reason: [ownerTxt, o.cancel_reason].filter(Boolean).join(' — ') || null, reasonKey: reasonKey(o.cancel_reason), ...s });
    }
    const website = await db.prepare("SELECT s.id, s.branch, s.total, s.gone_at, s.modified_at, n.reason, n.at FROM site_orders s LEFT JOIN site_cancel_notes n ON n.site_id = s.id WHERE s.day = ? AND s.status IN ('cancelled','refunded')").all(day);
    if (website.length) {
      const rows = await db.prepare('SELECT * FROM site_orders WHERE day = ?').all(day);
      const matches = (await app.site?.apexMatch(day, rows))?.matches;
      for (const o of website) {
        const a = matches?.get(o.id);
        // Karim 12-16: a website order that never reached a branch (not on Apex) is not counted.
        if (!a) continue;
        usedApex.add(String(a.no));
        out.push({ key: 'site:' + o.id, source: 'site', ref: String(o.id), branch: a.branch || o.branch,
          apexNo: a.no ?? null, apexSn: a.sn ?? null, at: iso(o.at || o.gone_at || o.modified_at), amount: o.total,
          reason: o.reason, reasonKey: reasonKey(o.reason), ...suggest(o.reason, []) });
      }
    }
    // Apex cancellations (after the pilot took the order); a Talabat one already listed above is not listed twice.
    for (const c of d?.cancels || []) {
      if (usedApex.has(String(c.no))) continue;
      const reasonText = [c.reasonName, c.reason].filter(Boolean).join(' — '), ev = [];
      const lo = lateOut.get(String(c.no));
      if (lo) ev.push({ owner: 'branch', text: 'خرج من الفرع بعد ' + lo.wait + ' دقيقة' });
      if (c.afterOut != null) ev.push({ text: 'اتلغى بعد خروجه مع الطيار بـ ' + c.afterOut + ' دقيقة' });
      const s = suggest(reasonText, ev);
      if (!s.owner && c.afterOut != null && c.afterOut >= LATE_OUT_MIN && c.afterOut < BOOKED_LATE_MIN) { s.owner = 'pilot'; s.why.push('اتلغى بعد ' + c.afterOut + ' دقيقة مع الطيار'); }
      else if (c.afterOut != null && c.afterOut >= BOOKED_LATE_MIN) s.why.push('اتلغى على Apex بعد ' + Math.round(c.afterOut / 60) + ' ساعة من خروجه — غالبًا إلغاء متسجل متأخر، مش على الطيار');
      out.push({ key: 'apex:' + c.no, source: 'apex', ref: String(c.no), kind: c.kind, at: c.at, branch: c.branch, apexNo: c.no, apexSn: c.sn ?? null, user: nm(c.user), by: nm(c.by), pilot: c.pilot ? (await app.courierName?.(c.pilot)) || c.pilot : null,
        amount: c.amount ?? null, reason: reasonText || null, reasonKey: reasonKey(reasonText), ...s });
    }
    for (const x of out) {
      const c = confirmed.get(x.key);
      x.confirmed = c ? { owner: c.owner, name: c.name, by: c.by_name, at: iso(c.at) } : null;
      x.final = c ? c.owner : x.owner;
      // The person it is on: the employee who entered it, the pilot, or the branch.
      x.finalName = c?.name || (x.final === 'employee' ? x.user : x.final === 'pilot' ? x.pilot : x.final === 'branch' ? x.branch || x.store : null);
    }
    return out.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  }
  app.cancelOwners = dayList;

  // التقرير الختامي للفرع (Karim 08-11: «في أسباب على المطعم مش مكتوبة»). On Apex nearly every cancellation is coded
  // «بناء على طلب العميل», so the monitor's sections are rebuilt here from what is known about each one: a supervisor's
  // answer, Talabat's own owner and reason, how long it sat in the branch, then Apex's code.

  // Each part goes to whom it concerns (Karim 08-11): the branch reads what is on the branch and its pilots; what is on
  // the call center, on Talabat, or still undecided goes to the call center's group in a message of its own.
  const BRANCH_GROUPS = [['branch', '❌ على الفرع'], ['pilot', '🛵 على الطيار'], ['customer', 'ℹ️ من العميل']];
  const CENTER_GROUPS = [['employee', '☎️ على الكول سنتر (اللي ضرب الأوردر)'], ['platform', '📱 من طلبات / المنصة'], ['other', '❔ سبب تاني'], [null, '⚠️ لسه مش معروف على مين — حدده من صفحة الإلغاءات']];
  const mins = (a, b) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 60000) : null);
  app.closingCancels = async function closingCancels(day, branch, text, cancels, orders) {
    if (!Array.isArray(cancels)) return { text, center: null };
    const known = await dayList(day);
    const byApex = new Map(known.filter(x => x.apexNo != null).map(x => [String(x.apexNo), x]));
    const confirmed = new Map((await db.prepare('SELECT * FROM cancel_owners WHERE day = ?').all(day)).map(x => [x.key, x]));
    const items = [];
    for (const c of cancels.slice(0, 300)) {
      const x = byApex.get(String(c.no)), conf = confirmed.get('apex:' + c.no);
      let owner, why, who = x?.user || null;
      if (x) { owner = x.final; why = x.confirmed ? 'اتأكد من ' + (x.confirmed.by || 'المشرف') : x.source === 'talabat' ? (x.why[0] || x.reason) : (x.why.find(w => !/اتلغى بعد خروجه/.test(w)) || x.reason); }
      else if (conf) { owner = conf.owner; why = 'اتأكد من ' + (conf.by_name || 'المشرف'); }
      else {
        // Karim 08-11: a cancellation before the order was given to a pilot is never counted as a delay.
        const waited = c.out ? mins(c.entry, c.out) : null;
        if (waited != null && waited >= LATE_OUT_MIN) { owner = 'branch'; why = 'خرج من الفرع بعد ' + waited + ' دقيقة'; }
        else { owner = CODE_OWNER[Number(c.reasonNo)] || null; why = null; }
      }
      items.push({ owner: owner || null, why, who, no: apexOrderNumber(c), amount: Number(c.amount) || 0, kind: c.kind });
    }
    // Talabat cancellations of this branch that never reached Apex.
    // They were never cooked nor sent: listed apart with Talabat's own words, not counted on anyone in the percentages.
    const before = known.filter(x => x.source === 'talabat' && x.apexNo == null && sameBranch(x.branch || x.store, branch));
    const lines = String(text).split('\n');
    const cut = lines.indexOf(''), head = cut < 0 ? lines : lines.slice(0, cut);
    const tail = lines.filter(l => /^(🔚|🗑️)/.test(l));
    const all = Number(orders) || items.length;
    const section = (groups, withWho) => {
      const out = [];
      for (const [key, title] of groups) {
        const g = items.filter(i => (i.owner || null) === key && (withWho || i.no));
        if (!g.length) continue;
        const amt = g.reduce((a, i) => a + i.amount, 0);
        out.push('', title + ': ' + g.length + (all ? ' — ' + Math.round(1000 * g.length / all) / 10 + '%' : '') + (amt > 0 ? ' | ' + Math.round(amt) + ' ج' : ''));
        // Customer cancellations: only how many; every other kind: each order with why.
        if (key === 'customer' && g.every(i => !i.why)) continue;
        for (const i of g.slice(0, 12)) out.push('• ' + i.no + (withWho && i.who ? ' (' + i.who + ')' : '') + (i.why ? ' — ' + i.why : '') + (i.amount > 0 ? ' | ' + Math.round(i.amount) + ' ج' : ''));
        if (g.length > 12) out.push('• و' + (g.length - 12) + ' كمان');
      }
      return out;
    };
    const mine = section(BRANCH_GROUPS, false), center = section(CENTER_GROUPS, true);
    if (before.length) {
      const amt = before.reduce((n, x) => n + (Number(x.amount) || 0), 0), said = { customer: 'العميل', branch: 'المطعم', pilot: 'طيار طلبات', platform: 'طلبات' };
      center.push('', '📱 اتلغوا على طلبات قبل ما ينزلوا على Apex: ' + before.length + (amt > 0 ? ' | ' + Math.round(amt) + ' ج' : ''));
      for (const x of before.slice(0, 12)) {
        const reason = String(x.reason || '').split(' — ').pop(), on = x.confirmed ? OWNERS[x.confirmed.owner] : said[x.final];
        center.push('• طلبات ' + (x.code || x.ref) + ' — ' + [reason ? 'السبب: ' + reason : 'طلبات مش كاتبة سبب', on ? 'على ' + on : null, x.why.find(w => /مانزلش على Apex/.test(w))?.replace(' ومانزلش على Apex', '')].filter(Boolean).join('، ') + (x.amount > 0 ? ' | ' + Math.round(x.amount) + ' ج' : ''));
      }
      if (before.length > 12) center.push('• و' + (before.length - 12) + ' كمان');
    }
    const out = [(head[0] || '').replace(/^📊/, '🖥️ Apex | 📊'), ...head.slice(1), ...(mine.length ? mine : ['', '✅ مفيش إلغاءات على الفرع'])];
    if (tail.length) out.push('', ...tail);
    const branchName = (head[0] || '').replace(/^📊 التقرير الختامي — /, '').trim() || branch || '';
    return { text: out.join('\n'), center: center.length ? ['🖥️ Apex وطلبات | 📋 إلغاءات تخص الكول سنتر — ' + branchName, ...center].join('\n') : null };
  };

  app.route('GET', '/api/cancels/owners', async ctx => {
    await app.requireAdmin(ctx);
    const from = validDate(String(ctx.query.from || '')) ? ctx.query.from : businessDay(ctx.now), to = validDate(String(ctx.query.to || '')) ? ctx.query.to : from;
    const days = []; for (let t = Date.parse(from + 'T12:00:00Z'); t <= Date.parse(to + 'T12:00:00Z') && days.length < 62; t += 86400000) days.push(new Date(t).toISOString().slice(0, 10));
    const list = [];
    for (const d of days) for (const x of await dayList(d)) list.push({ day: d, ...x });
    return { owners: OWNERS, list };
  });
  app.route('POST', '/api/cancels/owner', async ctx => {
    const who = await app.requireAdmin(ctx, 'write');
    const b = ctx.body || {}, key = String(b.key || '').slice(0, 80);
    if (!/^(apex|talabat|site):\d+$/.test(key)) fail(400, 'invalid_key');
    const day = validDate(String(b.day || '')) ? b.day : businessDay(ctx.now);
    if (b.owner == null) { await db.prepare('DELETE FROM cancel_owners WHERE key = ?').run(key); await db.prepare("DELETE FROM learned WHERE kind = 'cancel:owner' AND ref = ?").run(key); app.learn?.forget?.(); return { ok: true }; }
    if (!OWNERS[b.owner]) fail(400, 'invalid_owner');
    const rk = b.reasonKey ? String(b.reasonKey).slice(0, 160) : null;
    await db.prepare(`INSERT INTO cancel_owners (key, day, source, ref, owner, name, reason_key, by_name, at) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET owner = excluded.owner, name = excluded.name, reason_key = excluded.reason_key, by_name = excluded.by_name, at = excluded.at`)
      .run(key, day, key.split(':')[0], key.split(':')[1], b.owner, b.name ? String(b.name).slice(0, 80) : null, rk, who.name, ctx.now);
    if (rk && app.learn) { await db.prepare("DELETE FROM learned WHERE kind = 'cancel:owner' AND ref = ?").run(key); app.learn.forget(); await app.learn.record('cancel:owner', rk, b.owner, key); }
    await app.audit('cancel_owner', null, { actor: who.name, key, owner: b.owner });
    return { ok: true };
  });
}

export { setup, OWNERS, reasonKey, apexReportCancelOwner };
