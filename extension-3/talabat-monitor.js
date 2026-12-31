'use strict';
// شاشة مراقبة طلبات: runs only on the one PC linked from the admin page (الإدارة ← شاشة مراقبة طلبات), in a Firefox
// window signed in with the call center's Talabat account. It keeps Order History open on the operating day, reads the
// list every few seconds, and opens each order the server asks for to read its timeline, cancellation and items.
// It never rejects or cancels an order. It changes two things, each only when admin turns it on for a branch: «في الطريق»,
// and (Karim 11-15) accepting a new order on the branch's delivery time set in admin
// and the order's Apex order left with its pilot. It reads customer matching fields inside the current order only.
(async () => {
  if (location.hostname !== 'partner-app.talabat.com' || window.top !== window || window.__marsadTalabat === globalThis.MARSAD.VERSION) return;
  window.__marsadTalabat = globalThis.MARSAD.VERSION;
  const bg = m => browser.runtime.sendMessage(m);
  let state;
  try { state = await bg({ type: 'TALABAT_ACTIVE' }); } catch { return; }
  if (!state?.active || state.role === 'extra') return;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const T = id => document.querySelector('[data-testid="' + id + '"]');
  const lines = el => (el?.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
  const money = s => { const m = String(s || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)/); return m ? Number(m[1]) : null; };

  // ---------- the operating day (9 ص to 9 ص, Cairo) ----------
  const cairo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const parts = ms => Object.fromEntries(cairo.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  const ymd = ms => { const p = parts(ms); return p.year + '-' + p.month + '-' + p.day; };
  const day = () => { const p = parts(Date.now()); const d = p.year + '-' + p.month + '-' + p.day; return +p.hour < 9 ? ymd(Date.parse(d + 'T12:00:00Z') - 864e5) : d; };
  const next = d => new Date(Date.parse(d + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
  // Talabat refuses a date in the future (falls back to «Last 7 days») and shows nothing when from = to.
  // So the list runs from the day before the operating day to today (Cairo); only the operating day's rows are taken.
  const prev = d => new Date(Date.parse(d + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10);
  const listUrl = () => '/orders?from=' + prev(day()) + '&to=' + ymd(Date.now());
  // A Cairo wall-clock "HH:MM" on or after the order's placed time, as an ISO time.
  const offsetAt = ms => { const p = parts(ms); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60000) * 60000; };
  function clockAfter(hhmm, placedMs) {
    const m = String(hhmm || '').match(/(\d{1,2}):(\d{2})/); if (!m || !placedMs) return null;
    const p = parts(placedMs);
    let t = Date.UTC(+p.year, +p.month - 1, +p.day, +m[1], +m[2]) - offsetAt(placedMs);
    if (t < placedMs - 3600000) t += 864e5;
    return new Date(t).toISOString();
  }

  // The operating day as times: 9 ص Cairo to 9 ص the next day.
  const dayStart = () => { const d = day(); return Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), 9, 0) - offsetAt(Date.now()); };
  // The time shown on a list row ("Today, 19:55", "Yesterday, 23:10", "Oct 24, 21:00"), as ms; null when there is none.
  // Arabic months (the page in Arabic: «5 ديسمبر، 21:00»), as Egypt and as Talabat's own spelling write them.
  const AR_MON = { يناير: 'jan', فبراير: 'feb', مارس: 'mar', أبريل: 'apr', ابريل: 'apr', إبريل: 'apr', مايو: 'may', يونيو: 'jun', يونيه: 'jun', يوليو: 'jul', يوليه: 'jul', أغسطس: 'aug', اغسطس: 'aug', سبتمبر: 'sep', أكتوبر: 'oct', اكتوبر: 'oct', نوفمبر: 'nov', ديسمبر: 'dec' };
  const latin = s => s.replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660)).replace(/[\u0621-\u064a]+/g, w => AR_MON[w] || w).replace(/،/g, ',');
  const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  function rowTime(l) {
    // Tolerant: the time may sit anywhere in a line, with invisible direction marks or an icon word before it.
    for (const raw of l) {
      const x = String(raw).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u00a0\u202f]/g, ' ').toLowerCase().replace(/^[\s\S]*$/, latin);
      const m = x.match(/(today|yesterday|اليوم|النهارده|أمس|امبارح|إمبارح|[a-z]{3,9}\.?\s+\d{1,2}(?:,?\s*\d{4})?|\d{1,2}\s+[a-z]{3,9}(?:,?\s*\d{4})?)\D{0,20}?(\d{1,2}):(\d{2})(?:\s*(am|pm|ص|م))?/);
      if (!m) continue;
      const p = parts(Date.now()), w = m[1].trim();
      let y = +p.year, mo = +p.month - 1, d = +p.day, h = +m[2];
      if (/^(today|اليوم|النهارده)$/.test(w)) { /* today */ }
      else if (/^(yesterday|أمس|امبارح|إمبارح)$/.test(w)) { const t = new Date(Date.UTC(y, mo, d) - 864e5); y = t.getUTCFullYear(); mo = t.getUTCMonth(); d = t.getUTCDate(); }
      else {
        const a = w.match(/([a-z]{3})[a-z]*\.?\s+(\d{1,2})|(\d{1,2})\s+([a-z]{3})/); if (!a) continue;
        const mm = MON[a[1] || a[4]]; if (mm === undefined) continue;
        if (mm > mo) y--; mo = mm; d = +(a[2] || a[3]);
      }
      if (/pm|م/.test(m[4] || '') && h < 12) h += 12; if (/am|ص/.test(m[4] || '') && h === 12) h = 0;
      return Date.UTC(y, mo, d, h, +m[3]) - offsetAt(Date.now());
    }
    return null;
  }


  // ---------- a small banner so nobody uses this window by hand ----------
  const banner = Object.assign(document.createElement('div'), { id: 'marsad-tal-banner', dir: 'rtl' });
  banner.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:2147483646;padding:6px 12px;border-radius:999px;background:#12233af2;border:1px solid #2dd4bf;color:#e2e8f0;font:13px Tahoma,Arial;pointer-events:none';
  const say = text => { banner.textContent = 'شاشة مراقبة طلبات — مرصد الدهان · ' + text; if (!banner.isConnected) document.documentElement.append(banner); };
  say('بتبدأ…');

  // ---------- Reviews tab (main screen; Karim 11-16): each of our stores' rating, and each review's stars, words and order ----------
  // Reads only: the review cards on the page (newest first), page by page back about two days; never replies, disputes or
  // opens an order. One store after the other, then again half an hour later.
  if (state.role === 'reviews') {
    bg({ type: 'TALABAT_RATINGS' }).catch(() => {});   // the public rating pages (ours + the rival's), at most every 3 hours
    // The list page shows a card per store this account sees; each card opens its store's reviews.
    const at = /^\/reviews\/([^/?#]+)/.exec(location.pathname), idx = Number(sessionStorage.getItem('marsadReviewsIdx') || 0);
    const toList = ms => setTimeout(() => { location.href = '/reviews'; }, ms);
    if (!at) {
      if (!/^\/reviews\/?$/.test(location.pathname)) { toList(2000); return; }
      // 12-16: the portal's store list no longer opens a store when its card is clicked (reviews stopped on 12-03), so each of our
      // three stores is opened by its own address, one after the other, then again half an hour later.
      const STORES = ['608556', '760858', '802223'];
      if (idx >= STORES.length) { sessionStorage.setItem('marsadReviewsIdx', '0'); say('هيقرا التقييمات تاني بعد نص ساعة'); toList(30 * 60000); return; }
      say('بيفتح تقييمات الفرع ' + (idx + 1) + ' من ' + STORES.length);
      await sleep(1500);
      location.href = '/reviews/' + encodeURIComponent('HF_EG;' + STORES[idx]);
      return;
    }
    const vendor = decodeURIComponent(at[1]);
    say('بيقرا تقييمات العملاء على طلبات');
    const dates = () => [...document.querySelectorAll('[data-testid="review-header-date"]')];
    const cardOf = el => { let c = el; for (let i = 0; i < 8 && c; i++) { c = c.parentElement; if (c?.querySelector('[data-testid="rating-stars-line"]') && c.querySelectorAll('p').length > 1) return c; } return el.parentElement; };
    const parse = el => {
      const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})\s*•\s*(\d{1,2}):(\d{2})\s*(AM|PM|ص|م)?\s*•\s*(\d{6,})/i.exec(el.textContent || ''); if (!m) return null;
      const h = m[6] ? +m[4] % 12 + (/PM|م/i.test(m[6]) ? 12 : 0) : +m[4];
      const [month, date] = +m[1] > 12 ? [+m[2], +m[1]] : [+m[1], +m[2]];
      const card = cardOf(el), stars = [...(card.querySelector('[data-testid="rating-stars-line"]')?.querySelectorAll('svg') || [])].filter(x => /branded/.test(x.getAttribute('color') || '')).length;
      const text = [...card.querySelectorAll('p')].filter(p => p !== el && !p.closest('button,a') && !/^(?:View order|Dispute|Reply|عرض الطلب|اعتراض|رد)$/i.test((p.innerText || '').trim())).map(p => (p.innerText || '').trim()).filter(Boolean).join(' ');
      const time = Date.UTC(+m[3], month - 1, date, h, +m[5]);
      return { orderId: m[7], at: time - offsetAt(time), rating: stars || null, text: text.slice(0, 1000) };
    };
    const main = () => document.querySelector('main')?.innerText || '';
    for (let i = 0; i < 40 && !dates().length; i++) await sleep(1500);
    const seen = new Map(), oldest = Date.now() - 2.5 * 86400000;
    for (let page = 0; page < 25; page++) {
      const list = dates().map(parse).filter(Boolean); for (const r of list) seen.set(r.orderId, r);
      if (!list.length || Math.min(...list.map(r => r.at)) < oldest) break;
      const first = dates()[0]?.textContent;
      const next = [...document.querySelectorAll('button,[role="button"]')].find(b => /chevron_right|navigate_next/.test(b.innerText || b.getAttribute('aria-label') || '') && !b.disabled);
      if (!next) break;
      next.click();
      for (let i = 0; i < 20 && dates()[0]?.textContent === first; i++) await sleep(500);
      if (dates()[0]?.textContent === first) break;
    }
    const rate = Number((/Store rating\s*([\d.]+)|تقييم المتجر\s*([\d.]+)/.exec(main()) || []).slice(1).find(Boolean)), total = Number((/(\d+)\s*(?:reviews|تقييم)/.exec(main()) || [])[1]);
    const result = seen.size || rate ? await bg({ type: 'TALABAT_REVIEWS', body: { vendor, stats: { rating: rate || null, total: total || null }, reviews: [...seen.values()] } }).catch(() => null) : null;
    say(result?.ok ? 'بعت ' + seen.size + ' تقييم — ' + vendor : seen.size || rate ? 'تعذر إرسال التقييمات — ' + vendor : 'مفيش تقييمات اتقرت — ' + vendor);
    sessionStorage.setItem('marsadReviewsIdx', String(idx + 1));
    toList(5000);
    return;
  }

  // ---------- Menu Availability tab (main screen): which dishes are stopped in each branch; applies admin's queued stops ----------
  // Reads each dish's status from the page's own data (0 = available). Changes only what admin queued, only when admin
  // turned it on, one dish at a time: open that dish's availability menu, choose «Unavailable» / «Available», check it took.
  if (state.role === 'menu') {
    if (!/^\/menu-management-tb\/menu-availability/.test(location.pathname)) { location.href = '/menu-management-tb/menu-availability'; return; }
    say('بيقرا الأصناف الواقفة');
    const W = x => (x && x.wrappedJSObject) || x;
    const dishes = () => {
      const out = new Map();
      for (const b of document.querySelectorAll('[data-testid^="open_options_"]')) {
        const w = W(b); let key = null; try { key = Object.keys(w).find(k => k.startsWith('__reactFiber$')); } catch {}
        let f = key ? w[key] : null;
        for (let i = 0; f && i < 25; i++, f = f.return) { try { const it = f.memoizedProps && f.memoizedProps.item; if (it && it.id) { out.set(String(it.id), Number(it.status)); break; } } catch {} }
      }
      return out;
    };
    const outlet = () => new URL(location.href).searchParams.get('vendor') || '';
    const visible = e => !!(e && (e.offsetWidth || e.offsetHeight || e.getClientRects().length));
    async function setAvailability(id, stop) {
      const btn = T('open_options_' + id); if (!btn) return { ok: false, note: 'الصنف مش ظاهر في الصفحة' };
      btn.scrollIntoView({ block: 'center' }); await sleep(300); btn.click(); await sleep(900);
      const want = stop ? /^(?:un\s?a?vailable|unvailable|غير متاح|غير متوفر)$/i : /^(?:available|متاح|متوفر)$/i;
      const opt = [...document.querySelectorAll('[role="menuitem"],[role="option"],li')].filter(visible).find(x => want.test((x.innerText || '').trim()));
      if (!opt) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return { ok: false, note: 'اختيار ' + (stop ? 'الإيقاف' : 'الرجوع') + ' مش ظاهر' }; }
      opt.click(); await sleep(1500);
      // A confirmation, if Talabat asks for one about this change (never the notifications window).
      const dlg = [...document.querySelectorAll('[role="dialog"]')].find(d => d.querySelector('[data-testid="dialog_confirm_button"]') && !/notification|إشعار/i.test(d.innerText || ''));
      if (dlg) { dlg.querySelector('[data-testid="dialog_confirm_button"]').click(); await sleep(1500); }
      const st = dishes().get(id);
      return st == null ? { ok: false, note: 'ماقدرتش أتأكد' } : (stop ? st !== 0 : st === 0) ? { ok: true } : { ok: false, note: 'الحالة ماتغيرتش' };
    }
    let rounds = 0;
    for (;;) {
      try {
        let now = dishes();
        for (let i = 0; i < 20 && now.size < 20; i++) { await sleep(1000); now = dishes(); }
        const cfg = await bg({ type: 'TALABAT_STOCK' }).catch(() => null);
        const done = [];
        if (cfg?.ok && cfg.apply && now.size >= 20) {
          for (const [id, act] of Object.entries(cfg.queue?.[outlet()] || {}).slice(0, 10)) {
            const st = now.get(id);
            if (st == null) { done.push({ id, act, ok: false, note: 'الصنف مش في منيو الفرع ده' }); continue; }
            if (act === 'stop' ? st !== 0 : st === 0) { done.push({ id, act, ok: true, note: 'كان كده بالفعل' }); continue; }
            done.push({ id, act, ...(await setAvailability(id, act === 'stop')) });
          }
          now = dishes();
        }
        if (now.size >= 20) await bg({ type: 'TALABAT_STOCK_REPORT', body: { outlet: outlet(), outletName: (T('outlet-switcher')?.innerText || '').trim().slice(0, 120), unavailable: [...now].filter(([, st]) => st !== 0).map(([id]) => id), done } }).catch(() => null);
        say('الأصناف: ' + [...now.values()].filter(st => st !== 0).length + ' واقف · ' + new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' }));
        // Every 3 rounds (about a minute and a half) the next branch.
        if (++rounds >= 3 && cfg?.outlets?.length) {
          const list = cfg.outlets, i = list.indexOf(outlet()), next = list[(i + 1) % list.length];
          if (next && next !== outlet()) { location.href = '/menu-management-tb/menu-availability?vendor=' + encodeURIComponent(next); return; }
          rounds = 0;
        }
      } catch {}
      await sleep(30000);
    }
  }

  // ---------- Live Orders tab: the short #code of each live order (what is written on Apex next to the customer) ----------
  if (state.role === 'live') {
    if (!location.pathname.startsWith('/live-orders')) { location.href = '/live-orders'; return; }
    say('بيقرا أكواد الأوردرات اللايف');
    // ---- The live orders as the page itself holds them (found 01-11-2026): Talabat's own data for each live order —
    // number, #code, branch, customer, address, payment, items with add-ons, discounts with who funds them, comment.
    // Read straight from the page's memory: no click, nothing opened, nothing changed.
    let pageStore = null;
    const W = x => (x && x.wrappedJSObject) || x;   // Firefox: the page's own objects, as the page sees them
    const findStore = () => {
      if (pageStore) { try { if (W(pageStore).getState()['orders-state']) return pageStore; } catch {} pageStore = null; }
      const els = document.querySelectorAll('#root, #root *, body > div, body > div *');
      for (let n = 0; n < els.length && n < 4000; n++) {
        const w = W(els[n]); let key = null;
        try { key = Object.keys(w).find(k => k.startsWith('__reactFiber$')); } catch {}
        if (!key) continue;
        let f = w[key];
        for (let i = 0; f && i < 250; i++, f = f.return) {
          try { const st = f.memoizedProps && f.memoizedProps.store; if (st && typeof st.getState === 'function' && st.getState()['orders-state']) { pageStore = st; return st; } } catch {}
        }
      }
      return null;
    };
    // Each outlet's state on Talabat (open / closed / busy…) as the page itself holds it, with whatever it says about why and
    // until when (Karim 01-11: alerts when a branch closes, for how long and why). Read only.
    const availability = () => {
      const st = findStore(); if (!st) return null;
      try {
        const a = JSON.parse(W(window).JSON.stringify(W(st).getState()['availability-state'] || {}));
        const names = a.vendorsDict || {};
        return (a.items || []).map(x => ({ outlet: String(x.platformVendorId || ''), name: names[(x.globalEntityId || '') + '|' + x.platformVendorId]?.name || null, state: String(x.state || ''),
          raw: Object.fromEntries(Object.entries(x).filter(([k]) => !/token|auth|phone|email/i.test(k)).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v).slice(0, 300) : String(v).slice(0, 200)])) })).filter(x => x.outlet).slice(0, 10);
      } catch { return null; }
    };
    const stateOrders = () => {
      const st = findStore(); if (!st) return null;
      try { const page = W(window); const txt = page.JSON.stringify(W(st).getState()['orders-state'].orders || []); return JSON.parse(txt); } catch { return null; }
    };
    const money2 = v => Math.round((Number(v) || 0) * 100) / 100;
    // One live order → the same shape the order window gives (bill lines, customer, items), so the server reads it as before.
    const fromState = o => {
      const a = o.address || {}, c = o.customer || {}, pay = o.payment || {};
      const phone = String(c.phone || '').replace(/^\+?20(?=1\d{9}$)/, '0');
      // Karim 11-19 (#4251): the customer's landmark («علامة مميزة» on Talabat's receipt) was not read, whatever the page calls it.
      const landmark = (() => { for (const [k, v] of Object.entries(a)) { if (/^(?:street|area|city|building|floor|apartment|lat|lng|latitude|longitude|id|type|label|block|zip|postcode|country)$/i.test(k)) continue;
        if (/landmark|direction|additional|instruction|description|note|comment|extra|hint/i.test(k)) { const t = typeof v === 'string' ? v : typeof v?.text === 'string' ? v.text : ''; if (t.trim()) return t.trim().slice(0, 200); } } return ''; })();
      // Karim 11-19 (#4250 went to Apex as «ع 143» only): every other text Talabat keeps in the address (block, compound,
      // district, a full line…) is read too, after the street — never coordinates or ids. Repeats are removed on the server.
      const KNOWN = /^(?:street|area|city|building|floor|apartment|lat|lng|latitude|longitude|id|.*Id|type|label|zip|postcode|country|countryCode|.*code)$/i;
      const extra = Object.entries(a).filter(([k, v]) => !KNOWN.test(k) && !/landmark|direction|additional|instruction|description|note|comment|extra|hint/i.test(k) && typeof v === 'string' && v.trim() && !/^[-\d.\s]+$/.test(v.trim()) || (k === 'block' && v))
        .map(([k, v]) => (/^block$/i.test(k) ? 'بلوك ' : '') + String(v).trim().slice(0, 120));
      const address = [a.street, ...extra, a.area, a.city].filter(Boolean).join('، ') + [a.building && 'مبنى: ' + a.building, a.floor && 'الدور: ' + a.floor, a.apartment && 'الشقة: ' + a.apartment, landmark && 'علامة مميزة: ' + landmark].filter(Boolean).map(x => ' — ' + x).join('');
      const bill = [{ k: 'المجموع الفرعي', text: 'المجموع الفرعي | ' + money2(pay.itemsTotalPrice) }];
      for (const f of o.fees || []) bill.push({ k: String(f.name || ''), text: f.name + ' | ' + money2(f.value) });
      // Item discounts split by who funds them: «ممول من قبلك» (the restaurant, deducted on Apex), «ممول من قبل Talabat».
      // Karim 10-11 (#655: 30% = 15% ours + 15% Talabat's, all of it read as Talabat's): a share is Talabat's only when its
      // sponsor says so; a sponsor not known, or a dish discount with no sponsors, goes as «خصم على الأصناف» (the page asks who).
      const share = { vendor: 0, platform: 0, unknown: 0 }, amt = x => Math.abs(Number(x?.amount ?? x?.value ?? x?.total) || 0);
      let itemTotal = 0;
      for (const i of o.items || []) for (const d of i.discounts || []) {
        const sps = Array.isArray(d.sponsorships) ? d.sponsorships : [], whole = amt(d);
        let seen = 0;
        for (const sp of sps) {
          const who = String(sp.sponsor || sp.type || sp.name || '');
          const a = amt(sp); seen += a;
          share[/VENDOR|RESTAURANT|PARTNER|MERCHANT|CHAIN|SHOP/i.test(who) ? 'vendor' : /PLATFORM|TALABAT|DELIVERY.?HERO|^DH$/i.test(who) ? 'platform' : 'unknown'] += a;
        }
        if (whole > seen + 0.05) share.unknown += whole - seen;
        itemTotal += Math.max(whole, seen);
      }
      if (share.vendor) bill.push({ k: 'خصم ممول من قبلك', text: 'خصم ممول من قبلك | -' + money2(share.vendor) });
      if (share.platform) bill.push({ k: 'خصم ممول من قبل Talabat', text: 'خصم ممول من قبل Talabat | -' + money2(share.platform) });
      if (share.unknown > 0.05) bill.push({ k: 'خصم على الأصناف', text: 'خصم على الأصناف | -' + money2(share.unknown) });
      // The order's own «Item discounts» line (by any name) is the same money as the dishes' discounts above.
      for (const d of o.discounts || []) {
        const v = amt(d);
        if (/^item discounts$/i.test(String(d.name || '').trim()) || (itemTotal > 0 && Math.abs(v - itemTotal) < 0.05)) continue;
        bill.push({ k: String(d.name || 'خصم'), text: (d.name || 'خصم') + ' | -' + money2(v) });
      }
      bill.push({ k: 'مجموع', text: 'مجموع | ' + money2(pay.total) });
      bill.push({ k: 'التحصيل من العميل', text: 'التحصيل من العميل | ' + money2(pay.collectAtDropoff) });
      if (pay.paymentType) bill.push({ k: 'payment', text: String(pay.paymentType) });
      if (pay.paid && pay.paymentMethod) bill.push({ k: 'payment', text: 'تم الدفع بواسطة ' + pay.paymentMethod });
      if (o.comment) bill.push({ k: 'ملاحظة العميل', text: 'ملاحظة العميل | ' + String(o.comment).slice(0, 180) });
      // The customer's note under a dish (Karim 11-11, #753 lost «عايز سلطه زبادي بدل البطاطس…»): whatever the page calls it.
      const itemNote = i => { for (const k of ['comment', 'specialInstructions', 'instructions', 'note', 'notes', 'remarks', 'customerComment', 'itemComment']) if (typeof i?.[k] === 'string' && i[k].trim()) return i[k].trim().slice(0, 200);
        for (const [k, v] of Object.entries(i || {})) if (/comment|instruction|note|remark/i.test(k)) { const t = typeof v === 'string' ? v : typeof v?.text === 'string' ? v.text : typeof v?.value === 'string' ? v.value : ''; if (t.trim()) return t.trim().slice(0, 200); }
        return undefined; };
      const items = (o.items || []).map(i => ({ qty: Number(i.amount) || 1, name: String(i.name || '').trim(), productId: i.productId ? String(i.productId) : undefined, price: money2(i.total), note: itemNote(i),
        modifiers: (i.modifiers || []).map(m => (Number(m.amount) || 1) + '× ' + String(m.name || '').trim()), modifierRead: true, modifierComplete: true,
        options: (i.modifiers || []).map(m => ({ qty: Number(m.amount) || null, name: String(m.name || '').trim(), price: money2(m.total), productId: m.productId ? String(m.productId) : undefined })) }));
      return { id: String(o.externalId), store: o.vendorName || undefined,
        detail: { receivedAt: o.timestamp || undefined, acceptedAt: o.acceptedAt || undefined, subtotal: money2(pay.itemsTotalPrice), customer: { ...(n => globalThis.MARSAD_NAME_PAIR ? globalThis.MARSAD_NAME_PAIR(n) : { name: n })([c.firstName, c.lastName].filter(Boolean).join(' ')), phone, address, area: a.area ? String(a.area).trim().slice(0, 80) : undefined }, items, bill } };
    };
    const statePushed = new Map();
    // Each live card: the long order number and the short #code (both may be split into several pieces on the page).
    // The card is the smallest block around the number that holds exactly one long number and a #code.
    const readCodes = () => {
      const out = new Map(), walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const ids = txt => txt.match(/(?<!\d)(?:\d{9,12}|\d{16,20})(?!\d)/g) || [];   // Talabat's numbers became 18 digits: no card was recognised by its number
      // Every piece of text on its own line, so neighbouring numbers never run together.
      const textOf = el => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), a = []; for (let x; (x = w.nextNode());) a.push(x.nodeValue); return a.join('\n'); };
      for (let n; (n = walk.nextNode());) {
        const t = ids(n.nodeValue)[0]; if (!t || out.has(t)) continue;
        let card = n.parentElement;
        for (let i = 0; i < 8 && card; i++, card = card.parentElement) {
          const txt = textOf(card);
          if (new Set(ids(txt)).size > 1) break;
          const m = txt.match(/#\s*(\d{2,8})(?!\d)/);
          if (m) {
            // A payment badge on the card, when the card says it (only these words; no customer details are kept).
            const pay = txt.split('\n').map(x => x.trim()).find(x => /^(?:cash|collect cash|cash on delivery|paid|paid online|online|كاش|نقدي|مدفوع)(?:\s|$)/i.test(x));
            out.set(t, { id: t, code: m[1], store: (txt.split('\n').find(x => /الدهان/.test(x) && !/شاشة مراقبة|مرصد الدهان/.test(x)) || '').trim() || null, ...(pay ? { pay: pay.slice(0, 40) } : {}) }); break;
          }
        }
      }
      return [...out.values()];
    };
    const liveRead = new Map();
    const ACTION = /^(?:accept|reject|ready|picked up|on the way|delay|cancel|قبول|رفض|جاهز|في الطريق|تأخير|إلغاء|تعديل|طباعة)$/i;
    async function readLiveDetail(id) {
      // The text node with the full number, inside a card; never a button or anything inside one.
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let target = null;
      for (let n; (n = w.nextNode());) if (n.nodeValue.includes(id) && !n.parentElement.closest('button,[role="button"] button,a,[data-testid="details-order-id"]')) { target = n.parentElement; break; }
      if (!target || ACTION.test((target.innerText || '').trim())) return { fail: 'رقم الأوردر مش ظاهر في اللايف' };
      target.click();
      let d = null;
      for (let i = 0; i < 25 && !d; i++) { await sleep(200); d = (T('details-order-id')?.innerText || '').includes(id) ? readDetail((T('details-order-id').innerText || '').trim()) : null; }
      if (!d) {
        for (let i = 0; i < 25 && !d; i++) { await sleep(200); if ((document.body.innerText || '').includes('المجموع الفرعي') || /Subtotal/.test(document.body.innerText || '')) break; }
        if (!T('details-order-id') && document.querySelector('[data-testid^="existing-product__"]')) d = readDetail(id);   // live window without that id element
      }
      const close = T('close-button') || [...document.querySelectorAll('button,[role="button"]')].find(b => /^(?:close|إغلاق|×|✕)$/i.test((b.getAttribute('aria-label') || b.innerText || '').trim()));
      if (close && !ACTION.test((close.innerText || '').trim())) close.click(); else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(400);
      // The branch: the live card does not always name it (single-account view); the order window does («الدهان، مدينتي - ساوث بارك»).
      const store = (lines(document.body).find(x => /الدهان[،,]/.test(x) && x.length < 80) || '').trim() || null;
      return d && d.detail ? { id, store, detail: { ...d.detail, status: undefined } } : { fail: T('details-order-id') ? 'شباك التفاصيل اتفتح بس ماتقراش' : document.querySelector('[data-testid^="existing-product__"]') ? 'الأصناف ظاهرة بس رقم الأوردر لأ' : 'شباك التفاصيل ماتفتحش' };   // the live screen's status words are not Order History statuses
    }
    // A sample of the screen's controls (button words, test ids, roles) for admin, so clicks are built on the real page.
    // Text is kept only for buttons/options (never names, phones or addresses).
    const controlsOf = root => [...(root || document).querySelectorAll('button,[role="button"],[role="option"],[role="radio"],[role="menuitem"],[data-testid],input,select')].slice(0, 120).map(e => {
      const clickable = e.matches('button,[role="button"],[role="option"],[role="radio"],[role="menuitem"]');
      return { tag: e.tagName.toLowerCase(), testid: e.dataset?.testid || '', role: e.getAttribute('role') || '', aria: e.getAttribute('aria-label') || '',
        text: clickable ? (e.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 60) : '',
        ...(e.closest('[data-testid="prep-time"],[data-testid="time-picker"]') ? { text: [...e.querySelectorAll('*'), e].filter(x => !x.children.length).map(x => x.tagName.toLowerCase() + ':' + (x.innerText || '').trim()).filter(x => /\d|[+\-−–]$/.test(x)).join(' ').slice(0, 60) } : {}),   // how the time is shown (minutes only)
        value: e.matches('input[type="number"],[role="spinbutton"],[role="slider"]') ? String(e.value || e.getAttribute('aria-valuenow') || '').slice(0, 6) : '' };
    });
    const uiSent = {};
    const sendUi = (kind, root) => { if (uiSent[kind] > Date.now() - 30 * 60000) return; uiSent[kind] = Date.now(); bg({ type: 'TALABAT_UI', body: { kind, controls: controlsOf(root) } }).catch(() => null); };
    // The new-order window. Not the «Please allow notifications» window: it has the same confirm button and stays up on a
    // PC with notifications off — taken for a new order, it stopped every detail read (found 01-11-2026).
    // Karim 11-15: Talabat's notices («فهمت» only, sample 14-11) are not a new order — taken for one, they stopped «في الطريق».
    const NOTICE_ONLY = /^(?:فهمت|حسنًا|حسنا|تمام|ok|okay|got it|close|إغلاق)$/i;
    const newOrderDialog = () => [...document.querySelectorAll('[role="dialog"]')].find(d => {
      if (!d.querySelector('button[data-testid="dialog_confirm_button"]:not([hidden])') || /notification|إشعار/i.test(d.innerText || '')) return false;
      const words = [...d.querySelectorAll('button,[role="button"]')].map(b => (b.innerText || '').trim()).filter(Boolean);
      return !(words.length && words.every(w => NOTICE_ONLY.test(w)));
    }) || null;
    // Karim 11-15 «عايز الاضافه تقبل علي التايم المحدد في الادمن»: in the new-order window of a branch admin turned on, the
    // branch's delivery time is chosen and «قبول» pressed — nothing else (never «رفض»). The window must name exactly one
    // live order; the time must be offered as it is; otherwise nothing is pressed and admin gets why and the window's sample.
    const txtOf = e => (e.innerText || e.value || e.getAttribute('aria-valuenow') || '').trim().replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\s+/g, ' ');
    const minutesOf = v => { const m = /^(\d{1,3})\s*(?:د|دق|دقيقة|دقيقه|دقائق|دقايق|min|mins|minutes)?\.?$/i.exec(String(v || '')); return m ? Number(m[1]) : null; };
    // The server stores canonical Arabic names, while the live page may use English.
    const storeKey = value => {
      const t = String(value || '').toLowerCase().replace(/[،,\-–_.]/g, ' ').replace(/\s+/g, ' ').trim();
      if (/الدهان|\bdahan\b/.test(t)) {
        if (/madinaty|مدينتي/.test(t)) return 'dahan:madinaty';
        if (/makram|city\s*stars?|nasr\s*city|مكرم|سيتي ستار|مدينة نصر/.test(t)) return 'dahan:nasr';
        if (/tagam+o?a|banafs|التجمع|البنفسج/.test(t)) return 'dahan:tagamoa';
      }
      return t;
    };
    const acceptTimeFor = (map, name) => {
      const key = storeKey(name);
      if (!key) return null;
      const hits = Object.entries(map || {}).filter(([k]) => storeKey(k) === key)
        .map(([, v]) => Number(v)).filter(v => Number.isInteger(v) && v >= 5 && v <= 180);
      return hits.length === 1 ? hits[0] : null;
    };
    const exactOrder = (text, id) => /^\d{6,20}$/.test(String(id)) && new RegExp('(?:^|\\D)' + id + '(?!\\d)').test(String(text || ''));
    const actionable = b => !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && !b.closest('[hidden],[aria-hidden="true"]');
    const actionWord = state => String(state || '').trim().toUpperCase().replace(/[ -]+/g, '_');
    const terminal = state => /^(?:PICKED_UP|IN_DELIVERY|ON_(?:THE|ITS)_WAY|DELIVERED|COMPLETED?|CANCELL?ED(?:_.*)?|REJECTED(?:_.*)?|FINISHED)$/.test(actionWord(state));
    const accepted = state => /^(?:ACCEPTED|PREPARING|PREPARED|IN_PREPARATION|READY|READY_FOR_PICKUP|PICKED_UP|IN_DELIVERY|ON_(?:THE|ITS)_WAY|DELIVERED|COMPLETED?)$/.test(actionWord(state));
    // Talabat's newer order panel (Karim 12-02, screenshot): a row of minute chips (60 65 70 75 80, arrows for more) inside
    // data-testid="time-picker" and a green button «Deliver in N mins» (base-accept-order-button) that accepts on N.
    const deliveryLabel = v => /deliver in\s+(\d{1,3})\s*min(?:s|utes)?\b|(?:توصيل|التوصيل)(?:\s+خلال|\s+في)?\s+(\d{1,3})\s*(?:دقيقة|دقائق)/i.exec(v);
    const deliverIn = root => { for (const b of root.querySelectorAll('button,[role="button"],[data-testid*="accept-order-button"]')) { const m = deliveryLabel(txtOf(b)); if (m) return Number(m[1] || m[2]); } return null; };
    async function pickChip(dlg, picker, minutes) {
      if (deliverIn(dlg) === minutes) return { ok: true };
      const leaf = () => [...picker.querySelectorAll('*')].find(e => !e.children.length && minutesOf(txtOf(e)) === minutes);
      const seen = () => [...picker.querySelectorAll('*')].filter(e => !e.children.length && minutesOf(txtOf(e)) != null).map(e => minutesOf(txtOf(e))).join(',');
      const arrows = () => [...picker.parentElement.querySelectorAll('button,[role="button"]')].filter(b => {
        const hint = [b.id, b.dataset?.testid, b.getAttribute('aria-label'), b.title, txtOf(b)].join(' ');
        return !b.disabled && !/reject|cancel|accept|deliver|delay|رفض|إلغاء|قبول|تأخير/i.test(hint)
          && /prev|next|chevron|arrow|left|right|السابق|التالي|يمين|يسار/i.test(hint);
      });
      for (let round = -1; round < 6; round++) {
        let hit = leaf();
        if (!hit && round >= 0) {
          let list = arrows(); let moved = false;
          // Arrows drawn as a picture, with no name: only the wordless buttons inside the choices themselves.
          if (!list.length) list = [...picker.querySelectorAll('button,[role="button"]')].filter(b => !b.disabled && !/[\p{L}\d]/u.test(txtOf(b)) && !/close|reject|cancel|accept|print|help/i.test((b.dataset?.testid || '') + (b.getAttribute('aria-label') || '')));
          for (const a of list) { const before = seen(); a.click(); await sleep(400); hit = leaf(); if (hit || seen() !== before) { moved = true; break; } }
          if (!hit && !moved) break;
        }
        if (hit) {
          (hit.closest('button,[role="button"],[role="option"],[role="radio"],label,li') || hit).click(); await sleep(700);
          const now = deliverIn(dlg);
          return now === minutes ? { ok: true } : { ok: false, note: 'اخترت ' + minutes + ' بس الزرار لسه مكتوب عليه ' + now + ' دقيقة — مادستش قبول' };
        }
      }
      return { ok: false, note: 'وقت ' + minutes + ' دقيقة مش ظاهر في اختيارات طلبات (' + seen() + ')' };
    }
    async function pickMinutes(dlg, minutes) {
      // The green button already says the branch's time: nothing to choose (Karim 12-24 «القبول مش شغال»: refused even then, for want of a picker).
      if (deliverIn(dlg) === minutes) return { ok: true };
      const pickerNow = () => dlg.querySelector('[data-testid="time-picker"]') || document.querySelector('[data-testid="time-picker"]');
      const minutesIn = el => !!el && [...el.querySelectorAll('*')].filter(e => !e.children.length && minutesOf(txtOf(e)) >= 5).length >= 2;
      let picker = pickerNow(); const prep = dlg.querySelector('[data-testid="prep-time"]');
      // The order's window of December has «prep-time» and no «time-picker»: its choices may be in it, or open when it is pressed.
      if (!picker && minutesIn(prep)) picker = prep;
      if (!picker && prep && deliverIn(dlg) != null && ![...prep.querySelectorAll('button,[role="button"]')].some(x => /^[+\-−–]$/.test(txtOf(x)))) {
        (prep.querySelector('button,[role="button"],[role="combobox"]') || prep).click(); await sleep(800);
        picker = pickerNow() || (minutesIn(prep) ? prep : null);
      }
      if (picker) return pickChip(dlg, picker, minutes);
      for (const sel of dlg.querySelectorAll('select')) {
        const opt = [...sel.options].find(o => minutesOf((o.textContent || '').trim()) === minutes || Number(o.value) === minutes);
        if (opt) { sel.value = opt.value; sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); await sleep(400); return { ok: true }; }
      }
      const combo = dlg.querySelector('[role="combobox"],[aria-haspopup="listbox"]');
      if (combo && minutesOf(txtOf(combo)) !== minutes) {
        combo.click(); await sleep(500);
        const opt = [...document.querySelectorAll('[role="option"],[role="menuitem"],li')].find(o => minutesOf(txtOf(o)) === minutes);
        if (opt) { opt.click(); await sleep(500); return { ok: true }; }
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      } else if (combo && minutesOf(txtOf(combo)) === minutes) return { ok: true };
      const chips = [...dlg.querySelectorAll('button,[role="option"],[role="radio"],[role="tab"],label')].filter(e => minutesOf(txtOf(e)) != null && minutesOf(txtOf(e)) >= 5);
      const hit = chips.find(e => minutesOf(txtOf(e)) === minutes);
      if (hit) { hit.click(); await sleep(500); return { ok: true }; }
      if (chips.length >= 2) return { ok: false, note: 'وقت ' + minutes + ' دقيقة مش من اختيارات طلبات (' + chips.map(e => minutesOf(txtOf(e))).join('، ') + ')' };
      const buttons = [...dlg.querySelectorAll('button,[role="button"]')], hint = b => (b.getAttribute('aria-label') || '') + ' ' + (b.dataset?.testid || '');
      const plus = buttons.find(b => /^\+$/.test(txtOf(b)) || /increase|increment|plus|زياد/i.test(hint(b)));
      const minus = buttons.find(b => /^[-−–]$/.test(txtOf(b)) || /decrease|decrement|minus|تقليل|نقص/i.test(hint(b)));
      if (!plus || !minus) return { ok: false, note: 'اختيار الوقت مش واضح في شباك القبول' };
      let box = plus.parentElement; for (let i = 0; i < 3 && box && !box.contains(minus); i++) box = box.parentElement;
      const shown = () => { for (const e of (box || dlg).querySelectorAll('input,[role="spinbutton"],span,p,div,strong,b')) { if (e.matches('span,p,div,strong,b') && e.children.length) continue; const n = minutesOf(txtOf(e)); if (n != null && n >= 5 && n <= 240) return n; } return null; };
      let n = shown();
      if (n == null) return { ok: false, note: 'الوقت الظاهر في شباك القبول مش مقروء' };
      for (let i = 0; i < 40 && n !== minutes; i++) { (n < minutes ? plus : minus).click(); await sleep(250); const m = shown(); if (m == null || m === n) return { ok: false, note: 'الوقت مش بيتغير (واقف على ' + n + ')' }; n = m; }
      return n === minutes ? { ok: true } : { ok: false, note: 'ماوصلش لـ ' + minutes + ' دقيقة (واقف على ' + n + ')' };
    }
    // Karim 11-15 «كارت قبول الاوردر قبل الشباك»: the time and «قبول» are on the order's card; the window that follows
    // («رفض» / «تأكيد», sample 15-11) only confirms. It is confirmed only right after our own «قبول» on that order's card.
    const ACCEPT_WORD = /^(?:قبول|اقبل|قبول الطلب|accept|accept order)$/i;
    const isAccept = b => ACCEPT_WORD.test(txtOf(b)) || /accept/i.test(b.dataset?.testid || '') || !!deliveryLabel(txtOf(b));
    const cardOf = (btn, live) => {
      for (let el = btn, i = 0; i < 12 && el; i++, el = el.parentElement) {
        const t = el.innerText || el.textContent || '';
        const full = (live || []).filter(o => exactOrder(t, o.externalId));
        const hits = full.length ? full : (live || []).filter(o => o.externalId && /^\d{2,8}$/.test(String(o.shortCode || '')) && new RegExp('#\\s*' + o.shortCode + '(?!\\d)').test(t));
        if (hits.length === 1) {
          // Never select a time control outside the uniquely identified order's scope.
          return { card: el, o: hits[0] };
        }
        if (hits.length > 1) return null;
      }
      return null;
    };
    const acceptButtons = () => [...document.querySelectorAll('button,[role="button"]')].filter(b => !b.closest('[role="dialog"]') && actionable(b) && isAccept(b));
    const stateFor = id => (stateOrders() || []).find(o => String(o.externalId) === id)?.state;
    const hasAccepted = id => accepted(stateFor(id));
    // The page says «accepted» some seconds after the press: waited for (8 s at most) before it is written as not confirmed.
    const afterClick = async (id, confirmed) => {
      for (let i = 0; i < 16 && !hasAccepted(id) && !/CANCEL|REJECT/i.test(stateFor(id) || ''); i++) await sleep(500);
      const ok = hasAccepted(id);
      return { id, ok, note: ok ? confirmed : 'اتداس «قبول» لكن الحالة ما اتأكدتش — راجع طلبات', attempted: true };
    };
    // Accepted by Talabat itself or by someone while the time was being chosen: done, not an error.
    const already = o => o && accepted(o.state) ? { id: String(o.externalId), ok: true, note: 'كان اتقبل على طلبات قبل ما ندوس' } : null;
    const dialogs = () => [...document.querySelectorAll('[role="dialog"]')].filter(actionable);
    const confirmAccept = (dlg, id, live) => {
      const text = dlg.innerText || dlg.textContent || '';
      const others = (live || []).some(o => String(o.externalId) !== id && exactOrder(text, o.externalId));
      const ok = dlg.querySelector('button[data-testid="dialog_confirm_button"]');
      return !others && actionable(ok) && /^(?:confirm|yes|accept|accept order|تأكيد|نعم|قبول|قبول الطلب)$/i.test(txtOf(ok))
        && !/cancel (?:this |the )?order|reject (?:this |the )?order|[إا]لغاء (?:هذا )?الطلب|رفض (?:هذا )?الطلب/i.test(text)
        && /accept (?:the |this )?order|قبول (?:هذا )?(?:الأوردر|الطلب)/i.test(text) ? ok : null;
    };
    // A new order shows its time and «قبول» only once it is opened, and nobody but the staff opened it: the page did nothing and said nothing
    // (12-24). It is opened here by its number, one at a time, never over a window or an order someone has open.
    const WAITING = state => { const s = actionWord(state); return !!s && !accepted(s) && !terminal(s) && !/^ACCEPTED|PREORDER|SCHEDUL|PREPAR|READY|DELIVER|PICK/.test(s); };
    const someoneBusy = () => dialogs().length > 0 || !!T('order-details-header') || !!T('details-order-id') || !!T('order-details-drawer__content');
    const closeSheet = () => (T('close-sidesheet-icon')?.closest('button') || T('order-details-header')?.querySelector('button') || T('close-button'))?.click();
    async function openWaiting(live, accept) {
      if (acceptButtons().length) return null;
      const o = (live || []).find(x => WAITING(x.state) && acceptTimeFor(accept, x.vendorName) && !(tried.get('o' + x.externalId) > Date.now()) && !(tried.get('a' + x.externalId) > Date.now()));
      if (!o) return null;
      if (someoneBusy()) {
        // Left alone, but said once when it lasts: a window forgotten open must not stop the accepting in silence.
        const k = 'b' + o.externalId; if (!tried.has(k)) tried.set(k, Date.now() + 45000);
        if (tried.get(k) > Date.now()) return null;
        tried.set(k, Date.now() + 10 * 60000); return { id: String(o.externalId), ok: false, note: 'أوردر مستني القبول وفيه أوردر أو شباك تاني مفتوح على الشاشة' };
      }
      const id = String(o.externalId), code = String(o.shortCode || ''), others = (live || []).filter(x => x !== o);
      tried.set('o' + id, Date.now() + 30000);
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), hits = [];
      for (let n; (n = w.nextNode());) {
        const el = n.parentElement; if (!el || el.closest('button,a,nav,script,style,[hidden],[aria-hidden="true"]') && !el.closest('[data-testid*="order"]')) continue;
        if (exactOrder(n.nodeValue, id)) hits.unshift(el); else if (/^\d{2,8}$/.test(code) && new RegExp('^\\s*#\\s*' + code + '\\s*$').test(n.nodeValue)) hits.push(el);
      }
      const target = hits.find(el => !ACTION.test(txtOf(el)) && !others.some(x => exactOrder(txtOf(el), x.externalId)));
      if (!target) return { id, ok: false, note: 'أوردر جديد مستني القبول ورقمه مش ظاهر على الشاشة' };
      target.click();
      for (let i = 0; i < 20; i++) { await sleep(250); if (acceptButtons().some(x => String(cardOf(x, live)?.o?.externalId) === id)) return { opened: id }; }
      closeSheet();
      return { id, ok: false, note: 'اتفتح أوردر جديد بس زرار القبول ماظهرش' };
    }
    // What was opened here is closed here, accepted or not: the next order needs the screen.
    async function acceptFromCard(live, accept) {
      const waiting = await openWaiting(live, accept); if (waiting?.id) return waiting;
      const done = await acceptShown(live, accept);
      if (waiting?.opened && T('order-details-header')) closeSheet();
      return done;
    }
    async function acceptShown(live, accept) {
      for (const btn of acceptButtons()) {
        const hit = cardOf(btn, live); if (!hit) continue;
        const id = String(hit.o.externalId), minutes = acceptTimeFor(accept, hit.o.vendorName);
        if (!minutes || accepted(hit.o.state) || terminal(hit.o.state) || tried.get('a' + id) > Date.now()) continue;
        sendUi('newCard', hit.card);
        tried.set('a' + id, Date.now() + 30000);
        const t = await pickMinutes(hit.card, minutes);
        if (!t.ok && accepted(stateFor(id))) return { id, ok: true, note: 'كان اتقبل على طلبات قبل ما ندوس' };
        if (!t.ok) { uiSent.newCard = 0; sendUi('newCard', hit.card); return { id, ok: false, note: t.note }; }
        const after = stateOrders() || live;
        const liveOrder = after.find(o => String(o.externalId) === id);
        if (already(liveOrder)) return already(liveOrder);
        const buttons = acceptButtons().filter(b => String(cardOf(b, after)?.o?.externalId) === id);
        const visibleMinutes = buttons.length === 1 ? deliverIn(cardOf(buttons[0], after).card) : null;
        if (!liveOrder || accepted(liveOrder.state) || terminal(liveOrder.state) || acceptTimeFor(accept, liveOrder.vendorName) !== minutes
          || buttons.length !== 1 || (visibleMinutes != null && visibleMinutes !== minutes))
          return { id, ok: false, note: 'زرار قبول الأوردر أو وقته اتغيّر قبل التنفيذ — مادستش قبول' };
        const existing = new Set(dialogs());
        tried.set('a' + id, Date.now() + 10 * 60000);
        buttons[0].click(); await sleep(1500);
        const opened = dialogs().filter(d => !existing.has(d));
        if (opened.length) {
          const ok = opened.length === 1 && confirmAccept(opened[0], id, after);
          if (!ok) return { id, ok: false, note: 'ظهر تأكيد قبول غير واضح — ماتأكدش تلقائيًا' };
          ok.click(); await sleep(2000);
        }
        return afterClick(id, 'طلبات أكد القبول على ' + minutes + ' دقيقة');
      }
      return null;
    }
    async function acceptNew(dlg, live, accept) {
      const text = dlg.innerText || dlg.textContent || '';
      const full = (live || []).filter(o => exactOrder(text, o.externalId));
      const inIt = full.length ? full : (live || []).filter(o => o.externalId && /^\d{2,8}$/.test(String(o.shortCode || '')) && new RegExp('#\\s*' + o.shortCode + '(?!\\d)').test(text));
      if (inIt.length !== 1) return null;
      const o = inIt[0], id = String(o.externalId), minutes = acceptTimeFor(accept, o.vendorName);
      if (!minutes || accepted(o.state) || terminal(o.state) || tried.get('a' + id) > Date.now()) return null;
      tried.set('a' + id, Date.now() + 30000);
      const t = await pickMinutes(dlg, minutes);
      if (!t.ok && accepted(stateFor(id))) return { id, ok: true, note: 'كان اتقبل على طلبات قبل ما ندوس' };
      if (!t.ok) { uiSent.new = 0; sendUi('new', dlg); return { id, ok: false, note: t.note }; }
      const controls = [...dlg.querySelectorAll('button,[role="button"]')].filter(b => isAccept(b) && actionable(b));
      const btn = controls.length === 1 ? controls[0] : null, after = stateOrders() || live;
      const current = after.find(o => String(o.externalId) === id);
      if (already(current)) return already(current);
      if (!btn || !dlg.isConnected || !current || accepted(current.state) || terminal(current.state)
        || acceptTimeFor(accept, current.vendorName) !== minutes || (deliverIn(dlg) != null && deliverIn(dlg) !== minutes))
        return { id, ok: false, note: 'زرار قبول الأوردر أو وقته اتغيّر قبل التنفيذ — مادستش قبول' };
      tried.set('a' + id, Date.now() + 10 * 60000);
      btn.click(); await sleep(2500);
      return afterClick(id, 'طلبات أكد القبول على ' + minutes + ' دقيقة');
    }
    const drawer = () => T('details-order-id')?.closest('[data-testid*="drawer"], [role="dialog"], aside') || T('order-details-drawer__content') || null;
    // Require one rendered control tied to the full order ID, not a short hashtag.
    const WAY_BUTTON = '[data-testid="order-list-item-order-on-its-way-button"]';
    const WAY_TEXT = /في الطريق|on (?:the|its) way/i;
    function wayCardButton(id, live) {
      const ids = (live || []).map(o => String(o.externalId)).filter(x => x !== id);
      const candidates = [...document.querySelectorAll(WAY_BUTTON)].filter(b => !b.closest('[role="dialog"]') && actionable(b)).filter(b => {
        for (let el = b, n = 0; el && el !== document.body && n < 10; n++, el = el.parentElement) {
          if (el.querySelectorAll(WAY_BUTTON).length > 1) return false;
          const text = el.innerText || el.textContent || '';
          if (ids.some(x => exactOrder(text, x))) return false;
          if (exactOrder(text, id)) return true;
        }
        return false;
      });
      return candidates.length === 1 ? candidates[0] : null;
    }
    async function clickWay(btn, id, live) {
      const previous = new Set(dialogs());
      const listed = () => (stateOrders() || []).some(o => String(o.externalId) === id), wasListed = listed();
      // Its neighbours still there: the order left, not the whole list (another store chosen, a reload).
      const near = (stateOrders() || []).map(o => String(o.externalId)).filter(x => x !== id), sameList = () => !near.length || (stateOrders() || []).some(o => near.includes(String(o.externalId)));
      btn.click(); await sleep(1400);
      const opened = dialogs().filter(d => !previous.has(d));
      if (opened.length) {
        if (opened.length !== 1) return { ok: false, note: 'ظهر أكتر من شباك — ماتأكدش في الطريق', attempted: true };
        const d = opened[0], text = d.innerText || d.textContent || '';
        const other = (live || []).some(o => String(o.externalId) !== id && exactOrder(text, o.externalId));
        const confirm = [...d.querySelectorAll('button,[role="button"]')].filter(x => actionable(x) && /^(?:تأكيد|نعم|confirm|yes|في الطريق|on (?:the|its) way)$/i.test(txtOf(x)));
        if (other || !WAY_TEXT.test(text) || /notification|إشعار|cancel (?:this |the )?order|reject (?:this |the )?order|[إا]لغاء (?:هذا )?الطلب|رفض (?:هذا )?الطلب/i.test(text) || confirm.length !== 1)
          return { ok: false, note: 'تأكيد «في الطريق» مش واضح — ما اتداسش تأكيد', attempted: true };
        sendUi('onTheWay', d); confirm[0].click(); await sleep(1500);
      }
      // 24 December, on the live portal: all the orders written here as «not confirmed» were «In delivery» on Talabat in the very minute of the press.
      // The page takes some seconds to say so, and then the order leaves the live list altogether: both are waited for.
      let ok = false, gone = 0;
      for (let i = 0; i < 24 && !ok; i++) {
        const st = stateFor(id);
        if (/CANCEL|REJECT/i.test(st || '')) break;
        gone = wasListed && stateOrders() && !listed() && sameList() ? gone + 1 : 0;
        ok = terminal(st) || gone >= 2;
        if (!ok) await sleep(500);
      }
      return { ok, note: ok ? 'طلبات أكد خروج الأوردر' : 'اتداس «في الطريق» لكن الحالة ما اتأكدتش — راجع طلبات', attempted: true };
    }
    async function pressOnTheWay(id, live, domCodes) {
      const now = stateFor(id);
      if (terminal(now)) return /CANCEL|REJECT/i.test(now) ? { ok: false, note: 'الأوردر ملغي على طلبات', attempted: true } : { ok: true, note: 'كان خارج على طلبات من قبلها' };
      const cardButton = wayCardButton(id, live);
      if (cardButton) return clickWay(cardButton, id, live);
      // Retain the known-details fallback for a rendered card identified by the old scanner.
      if (!domCodes.some(c => c.id === id && !c.fromData)) return { ok: false, note: 'الأوردر أو زرار «في الطريق» مش ظاهر على اللايف' };
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let target = null;
      for (let n; (n = w.nextNode());) if (exactOrder(n.nodeValue, id) && !n.parentElement.closest('button,a,[data-testid="details-order-id"],[role="dialog"],[hidden],[aria-hidden="true"]')) { target = n.parentElement; break; }
      if (!target || ACTION.test((target.innerText || '').trim())) return { ok: false, note: 'الأوردر مش ظاهر على اللايف' };
      target.click();
      let box = null;
      for (let i = 0; i < 25 && !box; i++) { await sleep(200); box = exactOrder(T('details-order-id')?.innerText || T('details-order-id')?.textContent, id) ? drawer() : null; }
      if (!box) return { ok: false, note: 'تفاصيل الأوردر ماتفتحتش برقم مؤكد' };
      sendUi('accepted', box);
      const buttons = [...box.querySelectorAll('button,[role="button"]')].filter(b => actionable(b) && /^(?:في الطريق|on (?:the|its) way)$/i.test(txtOf(b)));
      const res = buttons.length === 1 ? await clickWay(buttons[0], id, live) : { ok: false, note: 'زرار «في الطريق» مش موجود بشكل واضح' };
      const close = box.querySelector('[data-testid="close-button"]') || [...box.querySelectorAll('button,[role="button"]')].find(b => /^(?:close|إغلاق|×|✕)$/i.test((b.getAttribute('aria-label') || b.innerText || '').trim()));
      if (actionable(close) && !ACTION.test((close.innerText || '').trim())) close.click();
      return res;
    }
    let lastDiag = {}; const tried = new Map();
    const feeds = { accept: {}, onTheWay: {} };
    const refreshActions = (mode, gap) => {
      const f = feeds[mode];
      if (f.busy || Date.now() - (f.started || 0) < gap) return;
      f.started = Date.now(); f.busy = true;
      bg({ type: 'TALABAT_ACTIONS', mode }).then(a => {
        f.value = a?.ok && !a.onTheWayUnavailable ? a[mode] : null;
        f.at = Date.now(); f.error = a?.ok && !a.onTheWayUnavailable ? '' : a?.status === 401 ? 'ربط شاشة طلبات محتاج يتجدد' : 'أوامر ' + (mode === 'accept' ? 'القبول' : 'في الطريق') + ' مش واصلة';
      }).catch(() => { f.value = null; f.error = 'أوامر طلبات مش واصلة'; }).finally(() => { f.busy = false; });
    };
    const currentActions = mode => Date.now() - (feeds[mode].at || 0) < 40000 ? feeds[mode].value : null;
    let lastKey = '', lastAt = 0, reporting = false;
    for (;;) {
      try {
        // «Please allow notifications»: close it (English or Arabic), only inside that window.
        for (const d of document.querySelectorAll('[role="dialog"]')) if (/notification|إشعار/i.test(d.innerText || '')) [...d.querySelectorAll('button')].find(b => /^(?:got it|حسنًا|حسنا|فهمت|تمام)$/i.test(b.textContent.trim()))?.click();
        const live = stateOrders();
        // What is on the screen now: the cards shown (the page's memory also keeps orders that already left), with the
        // branch and payment from the page's data.
        const byId = new Map((live || []).map(o => [String(o.externalId), o]));
        const codes = readCodes().map(c => { const o = byId.get(c.id); return o ? { ...c, code: String(o.shortCode || c.code), ...(o.vendorName ? { store: o.vendorName } : {}), ...(o.payment?.paymentType ? { pay: String(o.payment.paymentType).slice(0, 40) } : {}) } : c; });
        // Karim 11-14 (#4720240053 came with no hashtag and was missing from «لسه ماتسجلش»): a live order whose card the
        // page did not draw (scrolled away, collapsed) was never read. The page's own data has its #code: added from there,
        // for the orders still running (not cancelled, rejected or delivered).
        for (const o of live || []) {
          const id = String(o.externalId || ''), code = String(o.shortCode || '').replace(/\D/g, '');
          if (!/^\d{6,20}$/.test(id) || codes.some(c => c.id === id) || terminal(o.state)) continue;
          codes.push({ id, code, ...(o.vendorName ? { store: o.vendorName } : {}), ...(o.payment?.paymentType ? { pay: String(o.payment.paymentType).slice(0, 40) } : {}), fromData: true });
        }
        const avail = availability();
        const key = JSON.stringify([codes, avail?.map(x => [x.outlet, x.state, JSON.stringify(x.raw)])]);   // a branch closing or opening is sent at once
        if (!reporting) {
          reporting = true;
          void (async () => {
            // From the page's data: each live order's full details, sent again only when something in it changed.
            if (live) {
              const fresh = [];
              for (const o of live) {
                if (!o.externalId || /CANCEL|REJECT/i.test(o.state || '')) continue;
                const p = fromState(o), sig = JSON.stringify(p);
                if (statePushed.get(p.id) !== sig) fresh.push([p, sig]);
              }
              for (let i = 0; i < fresh.length; i += 20) {
                const part = fresh.slice(i, i + 20), r = await bg({ type: 'TALABAT_PUSH', orders: part.map(x => x[0]), codes: [] }).catch(() => null);
                if (r?.ok) for (const [p, sig] of part) statePushed.set(p.id, sig);
              }
              lastDiag = { ...lastDiag, source: 'page-data', readAt: new Date().toISOString(), readOk: true, readFail: null, readCode: live.length ? String(live[live.length - 1].shortCode || '') : null };
            }
            // Every minute even with no orders: the screen tells admin it is alive (version, last detail read and why it failed).
            if (key !== lastKey || Date.now() - lastAt > 60000) {
              const r = await bg({ type: 'TALABAT_PUSH', orders: [], codes, diag: { live: codes.length, ...lastDiag, actionError: feeds.accept.error || feeds.onTheWay.error || null }, ...(avail ? { availability: avail } : {}) }).catch(() => null);
              if (r?.ok) { lastKey = key; lastAt = Date.now(); }
              // Karim 12-23: the page stayed open overnight and stopped receiving orders while it looked alive. The server says so when
              // Order History has orders this page never showed: open it again, at most every 5 minutes, never over a new-order window.
              if (r?.ok && r.reload && !newOrderDialog() && !document.querySelector('[role="dialog"]')) {
                const at = Number(sessionStorage.getItem('marsadLiveReload')) || 0;
                if (Date.now() - at > 5 * 60000) { sessionStorage.setItem('marsadLiveReload', String(Date.now())); location.reload(); }
              }
            }
          })().catch(() => null).finally(() => { reporting = false; });
        }
        // Separate feeds: slow matching never blocks a newly arrived order's acceptance.
        refreshActions('accept', 12000); refreshActions('onTheWay', 16000);
        const nd = newOrderDialog();
        if (nd) {
          sendUi('new', nd);
          // A window with a time to choose is a new-order window of its own; «رفض» / «تأكيد» alone is someone's card click: left alone.
          const hasTime = !!nd.querySelector('[data-testid="time-picker"]') || [...nd.querySelectorAll('button,[role="option"],[role="radio"],select,[role="combobox"]')].some(e => minutesOf(txtOf(e)) != null || e.matches('select,[role="combobox"]'));
          const r = hasTime ? await acceptNew(nd, live, currentActions('accept')).catch(e => ({ ok: false, note: 'خطأ: ' + String(e?.message || e).slice(0, 80) })) : null;
          if (r?.id) void bg({ type: 'TALABAT_ACTION_RESULT', body: { id: r.id, action: 'accept', ok: r.ok, note: r.note } }).catch(() => null);
        } else {
          const r = await acceptFromCard(live, currentActions('accept')).catch(e => ({ ok: false, note: 'خطأ: ' + String(e?.message || e).slice(0, 80) }));
          if (r?.id) void bg({ type: 'TALABAT_ACTION_RESULT', body: { id: r.id, action: 'accept', ok: r.ok, note: r.note } }).catch(() => null);
        }
        if (!newOrderDialog()) for (const o of currentActions('onTheWay') || []) {
          if (tried.get(o.id) > Date.now()) continue;
          // The list holds every branch's orders: one that is not on this screen is another screen's (written here as an error, it also counted against
          // the order until it was no longer offered to the right screen).
          if (!(live || []).some(x => String(x.externalId) === o.id) && !codes.some(c => c.id === o.id)) continue;
          tried.set(o.id, Date.now() + 30000);
          const r = await pressOnTheWay(o.id, live, codes);
          if (r.attempted) tried.set(o.id, Date.now() + 10 * 60000);
          void bg({ type: 'TALABAT_ACTION_RESULT', body: { id: o.id, action: 'onTheWay', ok: r.ok, note: r.note } }).catch(() => null);
          if (r.attempted) break;
        }
        // Payment and bill come only from the live screen (Order History shows them a day later): open each live
        // order's details once (a click on its number, never on a button), read, and close. Nothing is changed.
        for (const c of live ? [] : codes) {   // only when the page's data could not be read: open the order (old way)
          if (liveRead.get(c.id) > Date.now() - 10 * 60000 || newOrderDialog()) continue;
          liveRead.set(c.id, Date.now());
          const d = await readLiveDetail(c.id);
          lastDiag = { readAt: new Date().toISOString(), readCode: c.code, readOk: !!d?.detail, readFail: d?.fail || null };
          if (d?.detail) { await bg({ type: 'TALABAT_PUSH', orders: [{ ...d, store: c.store || d.store || undefined }], codes: [] }).catch(() => null); }
          else liveRead.set(c.id, Date.now() - 9 * 60000);   // not read: try again in a minute, not ten
        }
        for (const [key, until] of tried) if (until <= Date.now()) tried.delete(key);
        say((feeds.accept.error || feeds.onTheWay.error ? (feeds.accept.error || feeds.onTheWay.error) + ' · ' : '') + codes.length + ' أوردر لايف · ' + new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      } catch {}
      await sleep(4000);
    }
  }

  // ---------- reading ----------
  const localizedStatus = value => {
    const status = String(value || '').trim().toUpperCase();
    if (/^(?:الطلب |طلب )?مرفوض$/.test(status)) return 'REJECTED';
    if (/^(?:الطلب |طلب )?ملغ[ىي]|^تم [إا]لغاء الطلب$/.test(status)) return 'CANCELLED';
    return status;
  };
  // The list's own «Issues» and «Estimated earnings» columns: whom Talabat charges the cancellation to, and what it took off for it.
  const ISSUES = [[/avoidable cancellation|(?:يمكن|ممكن) تجنبه|قابل للتجنب/i, 'Vendor'], [/by customer|(?:العميل|الزبون)/i, 'Customer'], [/by (?:platform|talabat)|المنصة|طلبات/i, 'Platform'], [/by rider|الطيار|السائق|المندوب/i, 'Rider']];
  function issueOf(row) {
    const text = f => (row.querySelector('[data-field="' + f + '"]')?.innerText || '').trim(), issue = text('orderIssues'), e = text('earnings').replace(/[\u200e\u200f,]/g, '').replace(/\u2212/g, '-');
    const n = e.match(/\d+(?:\.\d+)?/), owner = ISSUES.find(([re]) => re.test(issue))?.[1];
    return { ...(owner ? { owner } : {}), ...(n ? { earnings: /-/.test(e.slice(0, n.index)) ? -Number(n[0]) : Number(n[0]) } : {}) };
  }
  function readList() {
    const out = [];
    for (const row of document.querySelectorAll('.MuiDataGrid-row')) {
      const id = String(row.dataset.id || '').split('|').pop();
      if (!/^\d{6,}$/.test(id)) continue;
      const l = lines(row);
      const at = rowTime(l);
      // Column positions change between accounts. Never store an ID or amount as an order status.
      const statusCell = row.querySelector('[data-field="status"], [data-field="orderStatus"]');
      const status = localizedStatus(l.find(x => /^(?:NEW|ACCEPTED|PREORDER ACCEPTED|READY|READY FOR PICKUP|PICKED UP|IN DELIVERY|COMPLETED|DELIVERED|CANCELLED|REJECTED)$/.test(localizedStatus(x))) || statusCell?.innerText);
      out.push({ id, at, listAt: at == null ? null : new Date(at).toISOString(), status, store: (l.find(x => /الدهان|el ?dahan/i.test(x)) || '').replace(/^\|\s*/, '') || null, total: money(l.find(x => /E£|EGP|ج\.م/.test(x))), ...issueOf(row) });
    }
    return out;
  }
  const expandedProductKeys = new Set();
  function productModifierControl(p) {
    const all = [...(p.matches?.('button,[role="button"],[aria-expanded]') ? [p] : []), ...p.querySelectorAll('button,[role="button"],[aria-expanded]')];
    return all.find(el => {
      const label = [el.getAttribute('aria-label'), el.getAttribute('data-testid'), el.innerText, el.textContent].filter(Boolean).join(' ').trim();
      return el.getAttribute('aria-expanded') === 'false' || /expand_more|keyboard_arrow_down|chevron_right/i.test(label);
    }) || null;
  }
  function productModifierExpanded(el) {
    if (!el) return true;
    const label = [el.getAttribute('aria-label'), el.getAttribute('data-testid'), el.innerText, el.textContent].filter(Boolean).join(' ').trim();
    return el.getAttribute('aria-expanded') === 'true' || /expand_less|keyboard_arrow_up|chevron_down/i.test(label);
  }
  async function expandProductModifiers(id) {
    let clicked = false;
    const count = document.querySelectorAll('[data-testid^="existing-product__"]').length;
    for (let i = 0; i < count; i++) {
      const p = document.querySelectorAll('[data-testid^="existing-product__"]')[i]; if (!p) continue;
      const key = id + ':' + (p.dataset.testid || i), control = productModifierControl(p);
      if (control && !productModifierExpanded(control) && !expandedProductKeys.has(key)) {
        expandedProductKeys.add(key); control.click(); clicked = true; await sleep(100);
      }
    }
    if (clicked) await sleep(180);
  }
  function drawerReason() {
    const box = T('order-details-drawer__content'), timeline = T('order-timeline'); if (!box || !timeline) return null;
    const ps = [...box.querySelectorAll('p')].filter(e => timeline.compareDocumentPosition(e) & 2).map(e => (e.textContent || '').trim());
    const avoidable = /^(?:avoidable cancellation|[إا]لغاء (?:كان )?(?:يمكن|ممكن) تجنبه|[إا]لغاء قابل للتجنب)\s*[:：]\s*/i, by = /^(?:cancell?ed by [a-z ]+|(?:تم )?[إا]لغاء[^:：]{0,30})\s*[:：]\s*/i;
    const hit = ps.find(t => avoidable.test(t)) || ps.find(t => by.test(t)); if (!hit) return null;
    return { avoidable: avoidable.test(hit), reason: hit.replace(avoidable, '').replace(by, '').slice(0, 200) };
  }
  function readDetail(id) {
    // Order History's window names the order in «details-order-id»; the live window may not: then the order's number on the page will do.
    const shownId = T('details-order-id');
    if (shownId ? (shownId.innerText || '').trim() !== id : !(document.body.innerText || '').includes(id)) return null;
    const u = new URL(location.href), placedAt = u.searchParams.get('placedAt'), placed = Date.parse(placedAt || '');
    const vendorId = (u.pathname.match(/;(\d+)\//) || [])[1] || null;
    const d = { status: localizedStatus(T('details-order-status-holder')?.innerText), billable: (T('billable-status-holder')?.innerText || '').trim() || null, items: [] };
    for (const m of document.querySelectorAll('[data-testid^="milestone-for__"]')) {
      const key = m.dataset.testid.replace('milestone-for__', '').replace(/_originally_.*$/, ''), l = lines(m).filter(x => !/^(check_circle|close|cancel|schedule)$/.test(x));
      const time = clockAfter(l.find(x => /^\d{1,2}:\d{2}$/.test(x)), placed);
      if (key === 'DISPLAYED_AT_VENDOR') {
        d.receivedAt = time;
        const a = l.join(' ').match(/Accepted in\s*(?:(\d+)\s*min)?\s*(?:(\d+)\s*sec)?/i);
        if (a && (a[1] || a[2])) d.acceptSeconds = (+a[1] || 0) * 60 + (+a[2] || 0);
      } else if (key === 'ACCEPTED') d.acceptedAt = time;
      else if (key === 'PICKED_UP') d.pickedUpAt = time;
      else if (key === 'DELIVERED' || key === 'COMPLETED') d.deliveredAt = time;
      else if (key === 'CANCELLED' || key === 'REJECTED') {
        d.cancelledAt = time;
        const after = l.slice(l.findIndex(x => /^\d{1,2}:\d{2}$/.test(x)) + 1);
        const ownerLabel = /^(?:Owner|المالك|[إا]لغاء بواسطة|تم [إا]لغاء الطلب بواسطة|صاحب [اﻹل]*[إا]لغاء|المسؤول|ال[إا]لغاء على)\s*[:：]\s*/i;
        d.cancelOwner = (after.find(x => ownerLabel.test(x)) || '').replace(ownerLabel, '').trim() || null;
        d.cancelReason = after.filter(x => !ownerLabel.test(x)).join(' — ') || null;
        // Seen on the live portal 12-24: an order charged to the restaurant has nothing under the step; it is written on top of the order,
        // «Avoidable cancellation: Customer cancelled; due to order delay». By its place (above the timeline), so the page's language does not matter.
        const top = drawerReason(); if (top) { if (top.avoidable) d.cancelOwner = 'Vendor'; if (top.avoidable || !d.cancelReason) d.cancelReason = top.reason; }
        // Still nothing: what the step itself says, word for word, so the next reading rule is written from it.
        if (!d.cancelOwner) d.milestones = { [key]: l.join(' | ').slice(0, 300) };
      }
    }
    for (const p of document.querySelectorAll('[data-testid^="existing-product__"]')) {
      const raw = lines(p).map(x => x.trim()).filter(Boolean), l = raw.filter(x => !/^(?:expand_more|expand_less|keyboard_arrow_down|keyboard_arrow_up)$/i.test(x));
      const name = l[1] || '', control = productModifierControl(p);
      const modifiers = [...new Set(l.slice(2).map(x => x.replace(/\s*(?:E£|EGP|£E|ج\.م)\s*[-+]?\d[\d,.]*/ig, '').trim())
        .filter(x => x && x !== name && !/^(?:expand_more|expand_less|keyboard_arrow_down|keyboard_arrow_up|add-ons?|options?|customi[sz]ations?|modifiers?|no add-ons? selected)$/i.test(x) &&
          !/^(?:\d+\s*[x×]|[x×]\s*\d+)$/i.test(x) && !/(?:E£|EGP|£E|ج\.م)\s*[-+]?\d/i.test(x)))].slice(0, 20);
      const iconStillCollapsed = /\bexpand_more\b|\bkeyboard_arrow_down\b/i.test(p.innerText || '');
      // Talabat keeps every chosen option in the page even while the product is collapsed:
      // [data-testid="existing-option__<option>_for_<product>"] → <p>1×</p><div><p>Quarter Kilo</p></div><p>E£214.00</p>.
      // Reading them from there gives the full list without depending on expanding the product.
      const pid = String(p.dataset.testid || '').replace('existing-product__', '');
      const options = [...p.querySelectorAll('[data-testid^="existing-option__"]')].filter(o => String(o.dataset.testid).endsWith('_for_' + pid)).map(o => {
        const normalizeCount = t => String(t).replace(/[٠-٩۰-۹]/g, c => String(c.charCodeAt(0) - (c >= '۰' ? 0x6f0 : 0x660)));
        const isCount = t => /^(?:\d+(?:\.\d+)?\s*[x×]|[x×]\s*\d+(?:\.\d+)?)$/i.test(normalizeCount(t));
        const parts = [...o.querySelectorAll('p')].map(x => (x.textContent || '').trim()).filter(Boolean);
        // Counts may be in a span beside the option, not inside its name paragraph.
        const countTexts = [...o.querySelectorAll('p,span')].filter(e => !e.querySelector('p,span')).map(e => (e.textContent || '').trim()).filter(isCount);
        const counts = [...new Set(countTexts.map(t => Number(normalizeCount(t).replace(/[^\d.]/g, ''))))];
        const q = parts.find(isCount), pr = parts.find(x => /(?:E£|EGP|£E|ج\.م)/.test(x));
        // A discount under the dish shows like an add-on with a minus price: keep the sign so it is never taken for a paid add-on.
        const neg = pr && /-\s*(?:E£|EGP|£E|ج\.م)|(?:E£|EGP|£E|ج\.م)\s*-|^-|\u2212/.test(pr);
        return { qty: counts.length === 1 && counts[0] > 0 ? counts[0] : null, name: parts.filter(x => !isCount(x) && x !== pr).join(' ').slice(0, 120), price: pr ? (neg ? -money(pr) : money(pr)) : null };
      }).filter(o => o.name).slice(0, 20);
      // Discount lines shown under the dish (not as option elements): kept as written, for the transfer page.
      // Seen 31-10 under a dish: «خصم | -89.70», «خصم 30% على بعض المنتجات | -89.70», «ممول من قبلك | -44.85», «ممول من قبل Talabat | -44.85».
      // Each label is kept with its amount (the nearest money line next to it), as «label | amount».
      const isMoney = x => /(?:E£|EGP|£E|ج\.م)/.test(x) && /\d/.test(x) && !/[a-z\u0600-\u06ff]{3,}/i.test(x.replace(/E£|EGP|£E|ج\.م\.?/g, ''));
      const isLabel = x => !isMoney(x) && /discount|voucher|promo|coupon|خصم|قسيمة|كوبون|ممول|funded/i.test(x);
      // Amount after its label (usual) or before it: whichever fits more labels on this dish.
      const after = raw.filter((x, i) => isLabel(x) && raw[i + 1] && isMoney(raw[i + 1])).length, before = raw.filter((x, i) => isLabel(x) && raw[i - 1] && isMoney(raw[i - 1])).length;
      const near = before > after ? [-1, 1] : [1, -1];
      const used = new Set(), discountLines = [];
      raw.forEach((x, i) => {
        if (!isLabel(x)) return;
        const j = near.map(d => i + d).find(k => raw[k] && isMoney(raw[k]) && !used.has(k));
        if (j != null) used.add(j);
        if (discountLines.length < 8) discountLines.push(x.slice(0, 80) + (j != null ? ' | ' + raw[j] : ''));
      });
      // Every product row is itself a button (aria-expanded="false"), so «something to expand» means the expand icon.
      // Checked on the real page 2026-10-31: plain products have no icon and no option elements.
      const hasExpandIcon = /\b(?:expand_more|expand_less|keyboard_arrow_down|keyboard_arrow_up)\b/i.test(p.textContent || '');
      const fromOptions = options.length > 0 || !hasExpandIcon;   // options found, or nothing to expand: the list is complete
      const modifierComplete = fromOptions || (productModifierExpanded(control) && !iconStillCollapsed);
      const mods = fromOptions ? options.map(o => (o.qty == null ? '?' : o.qty) + '× ' + o.name) : modifiers;   // the count as Talabat shows it (all the dishes together)
      const noteLabel = /^(?:customer (?:note|comment)|special instructions?|item (?:note|comment)|ملاحظات? العميل|تعليمات خاصة)\s*[:：]?\s*/i;
      const noteElement = [...p.querySelectorAll('[data-testid]')].find(el =>
        /(?:comment|instructions?|(?:^|[-_])notes?(?:$|[-_]))/i.test(el.dataset.testid) &&
        !el.closest('[data-testid^="existing-option__"]'));
      const labelledNote = l.slice(2).map((value, index) =>
        noteLabel.test(value) ? value.replace(noteLabel, '').trim() || l[index + 3] : '').find(Boolean);
      // Some live drawers show unlabelled preparation instructions beneath the product.
      const instruction = l.slice(2).find(value => !isMoney(value) && !isLabel(value) &&
        /(?:^|\s)(?:كل الوجبات|(?:بدل|بدال|من غير|بدون)\s)/i.test(value) &&
        !options.some(option => option.name === value));
      const note = ((noteElement?.innerText || '').replace(noteLabel, '').trim() || labelledNote || instruction || '').slice(0, 200);
      d.items.push({ qty: Number((l[0] || '').replace(/[^\d]/g, '')) || 1, name, price: money(l.find(x => /E£|EGP/.test(x))), modifiers: [...new Set(mods)],
        ...(note ? { note } : {}), options, discountLines, modifierRead: mods.length > 0 || modifierComplete, modifierComplete });
    }
    // The list time has seconds (placedAt); the timeline only minutes. Received = placed, accepted = received + "Accepted in".
    if (d.receivedAt && Number.isFinite(placed) && Math.abs(Date.parse(d.receivedAt) - Math.floor(placed / 60000) * 60000) < 60000) d.receivedAt = new Date(placed).toISOString();
    if (d.receivedAt && Number.isFinite(d.acceptSeconds)) d.acceptedAt = new Date(Date.parse(d.receivedAt) + d.acceptSeconds * 1000).toISOString();
    d.subtotal = money(lines(T('subtotal')).find(x => /E£|EGP/.test(x)));
    // Matching never depends on the WhatsApp setting. Read explicit customer labels only;
    // do not guess a name/address from arbitrary order text or a masked phone number.
    let box = T('details-order-id'); while (box && !box.querySelector('[data-testid^="milestone-for__"]')) box = box.parentElement;
    // The live order screen has no timeline: use the order drawer itself.
    if (!box) box = T('details-order-id')?.closest('[data-testid*="drawer"], [role="dialog"], aside') || T('order-details-drawer__content') || null;
    const customerLines = lines(box).filter(Boolean);
    const customerHeading = /^(?:customer details|customer information|customer|تفاصيل الزبون|تفاصيل العميل|العميل)$/i;
    const sectionEnd = /^(?:order timeline|timeline|order details|تفاصيل الطلب|الجدول الزمني للطلب)$/i;
    // Section words that can come on their own line («Customer» / «information») are never a name or an address.
    const iconLine = /^(?:info|person(?:_outline)?|location_on|place|call(?:_outgoing)?|phone|check_circle|expand_more|customer|information|details|العميل|معلومات|تفاصيل|pro)$/i;
    const fieldLabel = /^(?:customer name|name|customer address|delivery address|address|customer phone(?: number)?|phone(?: number)?|mobile(?: number)?|اسم العميل|الاسم|عنوان العميل|عنوان التوصيل|العنوان|رقم هاتف العميل|رقم الهاتف|رقم الموبايل)$/i;
    const customerPanel = box?.querySelector('[data-testid="customer-details"]');
    let sectionRaw = customerPanel ? lines(customerPanel) : [];
    const sectionHeadingAt = sectionRaw.findIndex(x => customerHeading.test(x));
    if (sectionHeadingAt >= 0) sectionRaw = sectionRaw.slice(sectionHeadingAt + 1);
    else if (!customerPanel) {
      const at = customerLines.findIndex(x => customerHeading.test(x));
      sectionRaw = [];
      if (at >= 0) for (const x of customerLines.slice(at + 1)) { if (sectionEnd.test(x)) break; sectionRaw.push(x); }
    }
    const cleanSectionLine = x => String(x || '').replace(/^(?:customer name|name|customer address|delivery address|address|customer phone(?: number)?|phone(?: number)?|mobile(?: number)?|اسم العميل|الاسم|عنوان العميل|عنوان التوصيل|العنوان|رقم هاتف العميل|رقم الهاتف|رقم الموبايل)\s*[:：]\s*/i, '').trim();
    const sectionLines = sectionRaw.map(cleanSectionLine).filter(x => x && !customerHeading.test(x) && !sectionEnd.test(x) && !iconLine.test(x) && !fieldLabel.test(x));
    const field = re => {
      const i = customerLines.findIndex(x => re.test(x)); if (i < 0) return '';
      const inline = customerLines[i].replace(re, '').replace(/^\s*[:：]\s*/, '').trim();
      if (inline) return inline;
      const next = customerLines[i + 1] || '';
      return /^(?:customer|phone|mobile|address|اسم العميل|رقم الهاتف|العنوان)\s*[:：]?$/i.test(next) ? '' : next;
    };
    let name = field(/^(?:customer name|اسم العميل)\s*[:：]?\s*/i);
    let address = field(/^(?:delivery address|customer address|عنوان العميل|عنوان التوصيل)\s*[:：]?\s*/i);
    const labelledPhone = field(/^(?:customer (?:phone|mobile)(?: number)?|(?:phone|mobile)(?: number)?|رقم هاتف العميل|رقم الهاتف|رقم الموبايل)\s*[:：]?\s*/i);
    // A tel link is accepted only inside an explicit customer element of this order, never the branch/contact area.
    const customerBox = box?.querySelector('[data-testid="customer-details"], [data-testid="customer-info"], [data-testid="customer-phone"], [data-testid="prop-customer-phone"]');
    const customerTel = customerBox?.querySelector('a[href^="tel:"]') || (customerBox?.matches('a[href^="tel:"]') ? customerBox : null);
    const normalizePhone = raw => {
      let value = String(raw || '').replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660)).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u00a0\u202f]/g, '').trim();
      if (!value || /[x*•…]/i.test(value)) return '';
      let candidate = value.replace(/[^\d+]/g, '');
      if (/^\d{12}\+$/.test(candidate)) candidate = '+' + candidate.slice(0, -1);
      return /^(?:\+?20|0)?1[0125](?:[\s-]?\d){8}$/.test(candidate) ? candidate.replace(/[^\d+]/g, '') : '';
    };
    const sectionPhone = sectionLines.find(normalizePhone) || '';
    const rawPhone = labelledPhone || customerTel?.getAttribute('href')?.replace(/^tel:/i, '') || sectionPhone;
    const phone = normalizePhone(rawPhone) || null;
    const phoneKey = raw => {
      let n = String(raw || '').replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660)).replace(/\D/g, '');
      if (n.startsWith('0020')) n = n.slice(2);
      if (n.startsWith('20') && n.length === 12) n = '0' + n.slice(2);
      return n;
    };
    const phoneIndex = phone ? sectionLines.findIndex(x => phoneKey(x) === phoneKey(phone)) : -1;
    if (phoneIndex >= 2) {
      if (!name) name = sectionLines[0].slice(0, 160);
      if (!address) address = sectionLines.slice(1, phoneIndex).join(' ').slice(0, 360);
    }
    // Floor and flat are their own lines on the live screen («الطابق: الأول»، «الشقة: 1»); keep them with the address.
    const extra = [];
    for (const [re, label] of [[/^(?:الطابق|الدور|floor)\s*[:：]?\s*(.+)$/i, 'الدور'], [/^(?:الشقة|شقة|apartment|flat|apt\.?)\s*[:：]?\s*(.+)$/i, 'الشقة'], [/^(?:العمارة|المبنى|building)\s*[:：]?\s*(.+)$/i, 'العمارة']]) {
      const hit = [...sectionLines, ...customerLines].map(x => String(x).match(re)).find(Boolean);
      if (hit && !new RegExp(label + '\\s*[:：]').test(address)) extra.push(label + ': ' + hit[1].trim());
    }
    if (extra.length) address = (address ? address + ' — ' : '') + extra.join('، ');
    d.customer = { ...(n => globalThis.MARSAD_NAME_PAIR ? globalThis.MARSAD_NAME_PAIR(n) : { name: n })(name.slice(0, 160)), address: address.slice(0, 360), phone: phone || '' };
    d.deliveryType = lines(T('prop-delivery-type'))[1] || null;
    // The bill and payment exactly as this order shows them: label → value pairs from «Subtotal» on
    // (e.g. «Payment method» → «Online»). Nothing is interpreted here. Talabat shows the payment method and
    // discounts only once its billing data is ready (usually later); until then these lines are absent.
    const content = lines(box).map(x => x.trim()).filter(x => x && !/^(?:expand_more|expand_less|info|info_outline|help_outline)$/i.test(x));
    const subAt = content.findIndex(x => /^(?:subtotal|المجموع الفرعي)$/i.test(x));
    // Lines of the live screen that stand alone (no amount next to them): the payment way, e.g. «ONLINE», «تم الدفع بواسطة CREDIT_CARD».
    d.bill = [];
    if (subAt >= 0) for (let i = subAt; i < content.length && d.bill.length < 24; ) {
      const x = content[i], y = content[i + 1];
      if (/^(?:ONLINE|CASH|CREDIT_CARD|DEBIT_CARD|WALLET|كاش|نقدي|نقدا|الدفع عند الاستلام)$/i.test(x) || /^تم الدفع بواسطة/.test(x)) { d.bill.push({ k: 'payment', text: x.slice(0, 200) }); i += 1; continue; }
      if (y == null) break;
      d.bill.push({ k: x.slice(0, 60), text: (x + ' | ' + y).slice(0, 200) }); i += 2;
    }
    return { id, vendorId, placedAt: Number.isFinite(placed) ? new Date(placed).toISOString() : null, status: d.status, detail: d, ...(phone ? { phone } : {}) };
  }

  // ---------- one cycle ----------
  const known = new Map();        // id -> status last sent
  // The page reloads every minute; the whole day is loaded and sent again only every 10 minutes (kept across reloads).
  const FULL = 'marsadTalabatFull', fullAt = () => { try { return Number(sessionStorage.getItem(FULL)) || 0; } catch { return 0; } };
  let need = [];
  let want = [], lastReload = Date.now(), failures = 0, phonesWanted = false;
  async function push(orders, history = null) {
    const timing = await bg({ type: 'TALABAT_CLOCK' }).catch(() => null);
    if (!Number.isFinite(timing?.offset)) { failures++; say('مستني مزامنة ساعة المرصد قبل الإرسال'); return false; }
    const observedAt = new Date(Date.now() + timing.offset).toISOString();
    const r = await bg({ type: 'TALABAT_PUSH', orders: orders.map(o => ({ ...o, observedAt: o.observedAt || observedAt })), ...(history ? { history } : {}) }).catch(e => ({ ok: false, error: e.message }));
    if (!r?.ok) { failures++; say('مش قادر يبعت للمرصد (' + (r?.error || r?.status || '?') + ')'); return false; }
    failures = 0; need = r.need || []; want = r.want || []; phonesWanted = !!r.phones; return true;
  }
  // The table only draws the rows on screen: scroll it from the top to the bottom and gather every row on the way.
  const rowEl = id => [...document.querySelectorAll('.MuiDataGrid-row')].find(r => String(r.dataset.id || '').endsWith('|' + id));
  async function scan(stop) {
    const sc = document.querySelector('.MuiDataGrid-virtualScroller');
    const box = sc && sc.scrollHeight > sc.clientHeight + 5 ? sc : (document.scrollingElement || document.documentElement);
    const all = new Map(), take = () => { for (const o of readList()) if (!all.has(o.id)) all.set(o.id, o); };
    box.scrollTop = 0; await sleep(250); take();
    for (let i = 0; i < 300 && !(stop && stop([...all.values()])); i++) {
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) break;
      box.scrollTop = box.scrollTop + Math.max(40, Math.floor(box.clientHeight * 0.7)); await sleep(200); take();
    }
    return [...all.values()];
  }
  async function openDetail(id) {
    let row = rowEl(id);
    if (!row) { await scan(() => !!rowEl(id)); row = rowEl(id); }
    if (!row) return null;
    row.scrollIntoView?.({ block: 'center' }); await sleep(150);
    row.click();
    for (let i = 0; i < 40; i++) { await sleep(200); const d = readDetail(id); if (d && document.querySelector('[data-testid^="milestone-for__"]')) { await sleep(400); await expandProductModifiers(id); return readDetail(id); } }
    return null;
  }
  async function closeDetail() {
    T('close-button')?.click();
    for (let i = 0; i < 20 && T('details-order-id'); i++) await sleep(150);
    if (location.pathname !== '/orders') history.back();
    await sleep(300);
  }
  async function pushVisibleDetail() {
    const id = (T('details-order-id')?.innerText || '').trim();
    if (!/^\d{6,20}$/.test(id)) return false;
    if (typeof expandProductModifiers === 'function') await expandProductModifiers(id);
    const d = readDetail(id);
    if (!d || !(d.detail?.items?.length || d.phone || d.detail?.customer?.name || d.detail?.customer?.address)) return false;
    return push([d]);
  }
  async function cycle() {
    // The "allow notifications" box covers the list.
    [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Got it')?.click();
    const exact = location.pathname + location.search === listUrl();
    if (!exact && !T('details-order-id')) {
      // Some Talabat accounts replace the URL date filter with their own (e.g. yesterday–today).
      // One attempt only: otherwise every cycle navigates again before the grid can load.
      const navKey = 'marsadTalabatNav3:' + day();
      if (!sessionStorage.getItem(navKey)) { sessionStorage.setItem(navKey, '1'); location.href = listUrl(); return; }
      // Otherwise the list is read as it is, and only the operating day's rows (by the time on each row) are taken.
    }
    if (T('details-order-id')) {
      await pushVisibleDetail();
      await closeDetail();
    }
    const start = dayStart(), end = start + 864e5;
    const inDay = o => o.at !== null && o.at >= start - 60000 && o.at < end;
    const older = () => { const t = readList().at(-1)?.at; return t != null && t < start - 60000; };
    // The list shows 50 at a time: on the first pass load the whole day, later only when an asked-for order is further down.
    const loadMore = () => [...document.querySelectorAll('button,div,span,p')].find(e => e.childElementCount === 0 && /^(Load more|عرض المزيد)$/i.test(e.textContent.trim()));
    const full = Date.now() - fullAt() > 600000;
    let rows = await scan();
    const past = () => rows.some(o => o.at != null && o.at < start - 60000);
    for (let i = 0; i < 40 && loadMore() && !past() && (full || want.some(id => !rows.some(o => o.id === id))); i++) { say('بيحمّل أوردرات يوم التشغيل… ' + rows.filter(inDay).length); loadMore().click(); await sleep(1500); rows = await scan(); }
    const list = rows.filter(inDay);
    const noTime = rows.filter(o => o.at === null);
    if (!rows.length || (noTime.length === rows.length)) { say(rows.length ? 'مش قادر يقرا وقت الصفوف — الصف بيقول: ' + lines(rowEl(rows[0].id)).slice(0, 5).join(' | ') : 'سجل طلبات لسه محمّلش أوردرات؛ مستني ظهور الصفوف.'); return; }
    if (!list.length) { say('سجل طلبات لسه محمّلش أوردرات؛ مستني ظهور الصفوف. اللايف شغال في التبويب التاني.'); return; }
    // Sent: everything on a full pass; otherwise what is new or changed since this page loaded, plus the top of the list.
    const send = full ? list : list.filter((o, i) => i < 60 || known.get(o.id) !== o.status);
    if (send.length && (full || send.some(o => known.get(o.id) !== o.status))) {
      if (await push(send)) { for (const o of list) known.set(o.id, o.status); if (full) try { sessionStorage.setItem(FULL, String(Date.now())); } catch {} }
    }
    // Details the server asked for, a few per cycle so the list stays fresh.
    for (const id of want.slice(0, 4)) {
      const d = await openDetail(id);
      await closeDetail();
      if (d) await push([{ ...d, store: list.find(o => o.id === id)?.store, total: list.find(o => o.id === id)?.total }]);
    }
    if (failures) return; // Preserve the delivery error instead of overwriting it with a success banner.
    if (noTime.length) { say('مش قادر يقرا وقت ' + noTime.length + ' صف من ' + rows.length + ' — الصف بيقول: ' + lines(rowEl(noTime[0].id)).slice(0, 5).join(' | ')); return; }
    say(list.length + ' أوردر النهارده' + (exact ? '' : ' (من فلتر طلبات، يوم التشغيل بس)') + ' · آخر قراءة ' + new Date().toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    // The list itself does not refresh on its own: reload it every minute when nothing is pending.
    if (!want.length && Date.now() - lastReload > 60000) { lastReload = Date.now(); location.reload(); }
  }
  // The cancellations the Marsad asked for. Written from the live portal (12-24): it ignores the dates in the address and falls back to the last
  // 7 days, so the period and the filter are chosen the way a person does, by the page's own marks (the same in Arabic and English).
  const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = f(); if (v) return v; await sleep(250); } return null; };
  const gridRows = () => document.querySelectorAll('.MuiDataGrid-row').length;
  async function chooseFilter(only) {
    (await until(() => T('open-filters-drawer-btn')))?.click();
    if (!await until(() => T('option-' + only))) return false;
    const box = n => { const o = T('option-' + n); return o?.matches('input') ? o : o?.querySelector('input'); };
    for (const n of ['CANCELLED', 'REJECTED']) if (box(n) && box(n).checked !== (n === only)) { box(n).click(); await sleep(200); }
    if (!box(only)?.checked) return false;
    T('apply-filters-btn')?.click(); await until(() => !T('apply-filters-btn'), 5000); await sleep(3000);
    return true;
  }
  // «Load more» stays on the page after the last order, and pressed twice at once it repeats a page: one press, wait for new rows, three empty presses = the end.
  async function wholeList(limit) {
    const more = () => [...document.querySelectorAll('button,div,span,p')].find(e => e.childElementCount === 0 && /^(Load more|عرض المزيد|تحميل المزيد)$/i.test(e.textContent.trim()));
    // The portal keeps every loaded row in the page: read as it is (scrolling through 500 rows after each press took minutes in a background tab).
    const all = new Map(), take = () => { for (const o of readList()) all.set(o.id, o); };
    take();
    for (let empty = 0; more() && empty < 3 && Date.now() < limit;) {
      const n = gridRows(), last = all.size; more().click(); await until(() => gridRows() > n, 6000); await sleep(400);
      take(); empty = all.size > last ? 0 : empty + 1; say('بيقرا إلغاءات طلبات… ' + all.size);
    }
    const box = document.querySelector('.MuiDataGrid-virtualScroller');
    if (box && box.scrollHeight > box.clientHeight + 5) for (const o of await scan()) all.set(o.id, o);   // only where the table draws just what is on screen
    const rows = [...all.values()];
    return rows;
  }
  async function readCancels(range) {
    const limit = Date.now() + 12 * 60000;
    if (!await until(gridRows, 40000)) return { ok: false, rows: 0, note: 'السجل ماحملش' };
    const chip = [...document.querySelectorAll('[data-testid="chip"]')].find(c => /calendar_today/.test(c.textContent)); chip?.click();
    const preset = await until(() => T('chip_global.days.' + range)); if (!preset) return { ok: false, rows: 0, note: 'قايمة التاريخ مافتحتش' };
    preset.click(); await sleep(800); T('close-date-range-popup')?.click(); await sleep(2500);
    const from = new URL(location.href).searchParams.get('from'), days = range === 'last_30_days' ? 25 : 5;
    if (!from || Date.parse(from) > Date.now() - days * 864e5) return { ok: false, rows: 0, note: 'التاريخ مااتغيرش: ' + location.search.slice(0, 60) };
    if (!await chooseFilter('CANCELLED')) return { ok: false, rows: 0, note: 'فلتر الملغي مااشتغلش' };
    let rows = (await wholeList(limit)).map(o => ({ ...o, status: 'CANCELLED' }));
    if (!rows.length) return { ok: false, rows: 0, note: 'مفيش صفوف' };
    // Whom it is on was not understood for some (another language): Talabat's own «avoidable cancellations» filter answers it by itself.
    if (rows.some(o => !o.owner)) {
      if (await chooseFilter('REJECTED')) { const own = new Set((await wholeList(limit)).map(o => o.id)); rows = rows.map(o => own.has(o.id) ? { ...o, owner: 'Vendor' } : o); }
      await chooseFilter('CANCELLED'); await wholeList(limit);
    }
    const oldest = Math.min(...rows.map(o => o.at || Infinity)), whole = oldest < Date.parse(from) + 3 * 864e5;
    if (!await push(rows, { from })) return { ok: false, rows: rows.length, note: 'الإرسال فشل' };
    // The reasons, the restaurant's own first (the server's order). What does not fit this time is asked for again next time.
    let read = 0; const ids = need.slice(0, 200), byId = new Map(rows.map(o => [o.id, o]));
    for (const id of ids) {
      if (Date.now() > limit) break;
      const d = await openDetail(id), row = byId.get(id); await closeDetail();
      if (d && await push([{ ...d, status: 'CANCELLED', store: row?.store, total: row?.total, owner: row?.owner, earnings: row?.earnings }], { from })) read++;
    }
    return { ok: whole, from, rows: rows.length, read, left: ids.length - read, stores: [...new Set(rows.map(o => o.store).filter(Boolean))].slice(0, 6), ...(whole ? {} : { note: 'القايمة وقفت قبل أول الفترة' }) };
  }
  // Karim 12-31 (#2045): an order that came while the branch's live page was closed or received nothing never reached the Marsad. The branch's own
  // Order History opens in the background, today's orders are sent, and those the server has no dishes of are opened and read.
  async function readToday() {
    const limit = Date.now() + 3 * 60000, start = dayStart();
    if (!await until(gridRows, 40000)) return { ok: false, rows: 0, note: 'السجل ماحملش' };
    const more = () => [...document.querySelectorAll('button,div,span,p')].find(e => e.childElementCount === 0 && /^(Load more|عرض المزيد|تحميل المزيد)$/i.test(e.textContent.trim()));
    let rows = await scan();
    for (let i = 0; i < 12 && more() && Date.now() < limit && !rows.some(o => o.at != null && o.at < start); i++) { const n = gridRows(); more().click(); await until(() => gridRows() > n, 6000); await sleep(400); rows = await scan(); }
    const list = rows.filter(o => o.at != null && o.at >= start - 60000 && o.at < start + 864e5);
    if (!list.length) return { ok: rows.some(o => o.at != null), rows: 0, ...(rows.some(o => o.at != null) ? {} : { note: 'وقت الصفوف مااتقراش' }) };
    if (!await push(list, {})) return { ok: false, rows: list.length, note: 'الإرسال فشل' };
    let read = 0; const ids = need.slice(0, 8), byId = new Map(list.map(o => [o.id, o]));
    for (const id of ids) {
      if (Date.now() > limit) break;
      const d = await openDetail(id); await closeDetail();
      if (d && await push([{ ...d, store: byId.get(id)?.store, total: byId.get(id)?.total }], {})) read++;
    }
    return { ok: read === ids.length, rows: list.length, read, left: ids.length - read, stores: [...new Set(list.map(o => o.store).filter(Boolean))].slice(0, 6) };
  }
  await sleep(4000);
  if (typeof state !== 'undefined' && state.role === 'historyJob') {
    const done = await (state.job.range === 'today' ? readToday() : readCancels(state.job.range)).catch(e => ({ ok: false, rows: 0, note: String(e?.message || e).slice(0, 160) }));
    await push([], { ...done, done: true });
    return;
  }
  for (;;) { try { await cycle(); } catch (e) { say('خطأ: ' + e.message); } await sleep(failures ? 30000 : 8000); }
})();
