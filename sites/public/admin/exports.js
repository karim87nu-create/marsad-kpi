'use strict';
// مرصد الدهان — التقارير اليومية Excel (Karim 11-16: «تقارير يوميه عايزها كل يوم اعرف اسحبها اكسل لليوم الي قبله أو لو
// هحدد فتره»): the call center's own sheets, written from the Marsad for the chosen day or period — the call center
// report, the branches' sales, the orders by region and source, the cancellations, customer service, QA. Each in the
// shape the team sends today; every sheet right to left.
window.MarsadExports = function MarsadExports(ctx) {
  const { api, h, $, state, showError } = ctx;
  const X = () => window.MarsadXlsx;
  // The three branches, in the order of the sheets (Apex names), and the names the sheets use for them.
  const BRANCHES = [{ apex: /نصر/, name: 'مدينة نصر', region: 'مصر الجديدة ومدينة نصر', short: 'مدينه نصر' }, { apex: /تجمع/, name: 'التجمع', region: 'التجمع الخامس', short: 'التجمع' }, { apex: /مدين[تة][يى]/, name: 'مدينتي', region: 'مدينتي', short: 'مدينتي' }];
  const branchOf = n => BRANCHES.find(b => b.apex.test(String(n || ''))) || null;
  const dmy = d => d.slice(8, 10) + '-' + d.slice(5, 7) + '-' + d.slice(0, 4);
  // RLM keeps «من … إلى …» in order inside a right-to-left cell.
  // Karim 11-16 «عايز يمكن سحبها في اي وقت في اليوم والارقام تبقي لحد منا سحبت التقرير»: a day still running says until when.
  const cairoNow = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
    const d = p.year + '-' + p.month + '-' + p.day; return { day: +p.hour < 9 ? new Date(Date.parse(d + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10) : d, time: p.hour + ':' + p.minute }; };
  const until = () => { const n = cairoNow(); return state.to >= n.day ? ' (لحد الساعة \u200F' + n.time + ')' : ''; };
  const label = () => (state.day === state.to ? dmy(state.day) : 'من \u200F' + dmy(state.day) + '\u200F إلى \u200F' + dmy(state.to)) + until();
  const fileLabel = () => (state.day === state.to ? state.day : state.day + '_' + state.to) + (until() ? '_' + cairoNow().time.replace(':', '') : '');
  const sum = (l, f) => l.reduce((n, x, i) => n + (Number(f(x, i)) || 0), 0);
  const round = v => Math.round((Number(v) || 0) * 100) / 100;
  const days = async () => (await api('/api/reports/days?from=' + state.day + '&to=' + state.to, { timeout: 120000 })).days;
  const say = t => { $('expMsg').textContent = t; };
  const merge = (r1, c1, r2, c2) => X().col(c1) + r1 + ':' + X().col(c2) + r2;

  // Karim 11-16 «لازم الشيتات تتسحب بمعادلات عشان لو عدلنا حاجه»: what the Marsad reads (calls, orders, money, each
  // cancellation, each rating, each evaluation) is written as values; every total, ratio, count and average is a formula
  // over them, so a number corrected by hand carries through the sheet. Each formula keeps its value for previews.
  const F = (f, v, more) => ({ f, v: v == null || Number.isNaN(v) ? null : v, ...more });
  const q = n => "'" + n.replace(/'/g, "''") + "'";
  const div = (a, b) => b ? a / b : 0;

  // ---------- 1. تقرير الكول سنتر (الصورة: شيت واحد) ----------
  async function callCenter() {
    const list = await days(), H = v => ({ v, s: 'head', b: true });
    const c = k => sum(list, d => d.calls?.[k]), hot = sum(list, d => d.hotline);
    const calls = c('calls'), missed = c('abandoned'), ans = c('answered'), incoming = c('recordedCalls');
    const hasCalls = list.some(d => d.calls);
    const rows = [
      [{ v: 'Call center Report', s: 'title', b: true, big: true }, null, null, null, null, null],
      [{ v: label(), s: 'sub', b: true, big: true }, null, null, null, null, null],
      [H('نسبه الطلبات'), H('عدد الاوردرات المفعله'), H('عدد المكالمات المستلمه'), H('نسبه المكالمات الفائته'), H('عدد المكالمات الفائته (اكثر من 10ثواني)'), H('اجمالي المكالمات الوارده')],
      [F('IFERROR(B4/C4,0)', div(hot, ans), { t: 'pct', b: true }), { v: hot, b: true }, { v: hasCalls ? ans : null, b: true }, F('IFERROR(E4/F4,0)', div(missed, incoming), { t: 'pct', b: true }), { v: hasCalls ? missed : null, b: true }, { v: hasCalls ? incoming : null, b: true }],
      [H('"الطلبات المحتملة من المكالمات الفائتة"'), null, null, H('بعد اوقات العمل'), null, null],
      [{ v: c('orderQueueMissed'), b: true }, null, null, { v: hasCalls ? c('afterHours') : null, b: true }, null, null]];
    // «كل يوم»: one row per day (Karim's file).
    const each = [['التاريخ', 'اجمالي المكالمات الوارده', 'عدد المكالمات الفائته', 'نسبه الفائته', 'عدد المكالمات المستلمه', 'عدد الاوردرات المفعله', 'نسبه الطلبات', 'الطلبات المحتملة من الفائتة', 'بعد اوقات العمل'].map(H),
      ...list.map((d, i) => { const r = i + 2, k = d.calls || {}; return [{ v: d.day, t: 'date' }, d.calls ? k.recordedCalls : null, d.calls ? k.abandoned : null, F('IFERROR(C' + r + '/B' + r + ',0)', div(k.abandoned, k.recordedCalls), { t: 'pct' }), d.calls ? k.answered : null, d.hotline, F('IFERROR(F' + r + '/E' + r + ',0)', div(d.hotline, k.answered), { t: 'pct' }), k.orderQueueMissed ?? 0, d.calls ? k.afterHours : null]; })];
    X().grid('Call center Report ' + fileLabel(), [{ name: 'التقرير', widths: [22, 18, 20, 18, 24, 22], heights: [40, 34, 44, 34, 40, 30], rows, merges: ['A1:F1', 'A2:F2', 'A5:C5', 'D5:F5', 'A6:C6', 'D6:F6'] },
      ...(list.length > 1 ? [{ name: 'كل يوم', widths: [16, 18, 18, 14, 18, 18, 14, 18, 16], freeze: 1, rows: each }] : [])]);
    return list.some(d => !d.calls) ? 'فيه أيام سجل المكالمات بتاعها لسه مااتسحبش من أرابيكس' : '';
  }

  // ---------- 2. مبيعات الفروع ----------
  // 12-16 (Karim sent his own sheet: «زي ما بعتهالك… من غير اي زياده ولا اختلاف حرف»): the sheet is laid out exactly as his: three blocks
  // (a branch each) of label / المبلغ / عدد الاوردرات; the Hotline cash holds the link payments, «وفرها مدفوع» and «لينك» are shown
  // under the site block and are not added to the totals; then the offers and the grand totals.
  const EGY_DAYS = ['الاحد', 'الاتنين', 'التلات', 'الاربع', 'الخميس', 'الجمعة', 'السبت'];
  const weekday = d => EGY_DAYS[new Date(d + 'T12:00:00Z').getUTCDay()];
  const slashes = d => d.slice(8, 10) + '\\' + d.slice(5, 7) + '\\' + d.slice(0, 4);
  function salesSheet(list, branches, title, sub, daySheets) {
    const width = 9, rows = [], merges = [], C = X().col;
    for (let i = 0; i < 25; i++) rows.push(Array(width).fill(null));
    const put = (r, c, v) => { rows[r - 1][c] = v; };
    const heading = (r, c, v, s) => put(r, c, { v, s, b: true });
    const value = (r, c, v, s, t) => put(r, c, daySheets ? F(daySheets.map(n => q(n) + '!' + C(c) + r).join('+'), v, { s, t, b: true }) : { v, s, t });
    const formula = (r, c, refs, v, s, t) => put(r, c, F(t === 'dec' ? 'ROUND(' + refs.join('+') + ',2)' : refs.join('+'), v, { s, t, b: true }));
    const metric = (l, k) => k === 'sales' ? round(sum(l, x => x.sales)) : sum(l, x => x.orders);
    heading(1, 0, title, 'sub'); merges.push(merge(1, 0, 1, width - 1));
    heading(2, 0, sub, 'sub'); merges.push(merge(2, 0, 2, width - 1));
    const byBranch = branches.map(b => list.flatMap(d => d.branches.filter(x => x.name === b.name).flatMap(x => x.sales)));
    const paid = x => ['Visa', 'Ledge'].includes(x.pay);
    const hotlineCash = x => x.pay !== 'Visa';      // the link payments are inside the cash
    const kindOf = (l, k) => l.filter(x => x.kind === k);
    const orderBlock = [[7, 'الهوت لاين', 'blue', 'Hotline'], [10, 'اطلب', 'orange', 'طلبات']];
    branches.forEach((b, i) => {
      const c = i * 3, l = byBranch[i];
      heading(3, c, 'فرع ' + b.short, 'yellow'); merges.push(merge(3, c, 3, c + 2));
      heading(4, c, 'الهوت لاين', 'blue'); heading(4, c + 1, 'المبلغ', 'blue'); heading(4, c + 2, 'عدد الاوردرات', 'blue');
      const row = (r, label, list2, style) => { heading(r, c, label, style); value(r, c + 1, metric(list2, 'sales'), style, 'dec'); value(r, c + 2, metric(list2, 'orders'), style, 'num'); };
      const hot = kindOf(l, 'Hotline'), tal = kindOf(l, 'طلبات'), site = kindOf(l, 'الموقع');
      row(5, 'كاش', hot.filter(hotlineCash), 'blue'); row(6, 'فيزا', hot.filter(x => x.pay === 'Visa'), 'blue');
      heading(7, c, 'الاجمالي', 'blue');
      row(8, 'اطلب كاش', tal.filter(x => !paid(x)), 'orange'); row(9, 'اطلب مدفوع', tal.filter(paid), 'orange');
      heading(10, c, 'اجمالي اطلب', 'orange');
      for (const r of [11, 17]) for (let k = 0; k < 3; k++) put(r, c + k, { v: null, s: 'gray' });
      row(12, 'وفرها مدفوع', kindOf(l, 'وفرها'), 'lavender'); row(13, 'لينك', hot.filter(x => x.pay === 'Ledge'), 'lavender');
      row(14, 'موقعنا كاش', site.filter(x => !paid(x)), 'lavender'); row(15, 'موقعنا مدفوع', site.filter(paid), 'lavender');
      heading(16, c, 'اجمالي موقعنا', 'lavender');
      for (const [r, first, last, style, list2] of [[7, 5, 6, 'blue', hot], [10, 8, 9, 'orange', tal], [16, 14, 15, 'lavender', site]])
        for (const [off, key, t] of [[1, 'sales', 'dec'], [2, 'orders', 'num']]) {
          if (daySheets) value(r, c + off, metric(list2, key), style, t);
          else formula(r, c + off, [C(c + off) + first, C(c + off) + last], metric(list2, key), style, t);
        }
      heading(18, c, 'الاجمالي', 'blue'); merges.push(merge(18, c, 19, c)); put(19, c, { v: null, s: 'blue' });
      heading(18, c + 1, 'المبلغ', 'blue'); heading(18, c + 2, 'عدد الاوردرات', 'blue');
      const mine = [...hot, ...tal, ...site];
      for (const [off, key, t] of [[1, 'sales', 'dec'], [2, 'orders', 'num']]) {
        const refs = [7, 10, 16].map(r => C(c + off) + r);
        if (daySheets) value(19, c + off, metric(mine, key), 'blue', t); else formula(19, c + off, refs, metric(mine, key), 'blue', t);
      }
    });
    // The offers (Talabat's, the site's) under the second block, then the totals.
    heading(21, 3, 'عدد عروض طلبات', 'gray'); heading(21, 4, 'عدد عروض الموقع', 'gray');
    value(22, 3, sum(list.flatMap(d => d.branches), b => b.offers.talabat), 'gray', 'num'); value(22, 4, sum(list.flatMap(d => d.branches), b => b.offers.site), 'gray', 'num');
    const mineAll = byBranch.flatMap(l => [...kindOf(l, 'Hotline'), ...kindOf(l, 'طلبات'), ...kindOf(l, 'الموقع')]), hotAll = byBranch.flatMap(l => kindOf(l, 'Hotline'));
    heading(24, 0, 'الاجمالي', 'gray'); merges.push(merge(24, 0, 25, 0)); put(25, 0, { v: null, s: 'gray' });
    heading(24, 1, 'المبلغ', 'gray'); heading(24, 2, 'عدد الاوردرات', 'gray'); heading(24, 3, 'هوت لاين فقط', 'gray'); heading(24, 4, 'مبلغ الاوردرات الهوت لاين', 'gray');
    const tot = (off, key, t) => daySheets ? value(25, off, metric(mineAll, key), 'gray', t) : formula(25, off, branches.map((_, i) => C(i * 3 + off) + 19), metric(mineAll, key), 'gray', t);
    tot(1, 'sales', 'dec'); tot(2, 'orders', 'num');
    const hotRef = (off, t, key) => daySheets ? value(25, off === 1 ? 4 : 3, metric(hotAll, key), 'gray', t) : formula(25, off === 1 ? 4 : 3, branches.map((_, i) => C(i * 3 + off) + 7), metric(hotAll, key), 'gray', t);
    hotRef(2, 'num', 'orders'); hotRef(1, 'dec', 'sales');
    const notes = [];
    if (list.some(d => !d.linked)) notes.push('بيانات Apex ناقصة لبعض الأيام');
    for (const note of notes) { const r = rows.push(Array(width).fill(null)); put(r, 0, { v: note, s: 'amber', b: true }); merges.push(merge(r, 0, r, width - 1)); }
    return { widths: [20, 14, 14, 20, 14, 14, 20, 14, 14], rows, merges };
  }

  async function sales() {
    const { days: list } = await api('/api/reports/sales?from=' + state.day + '&to=' + state.to, { timeout: 120000 });
    if (!list.length) throw Error('مفيش أيام في الفترة المختارة');
    const names = [...new Set(list.flatMap(d => d.branches.map(b => b.name)))];
    const branches = BRANCHES.map(b => ({ ...b, name: names.find(n => branchOf(n) === b) || b.name }));
    const one = list.length === 1, title = one ? weekday(list[0].day) : 'إجمالي الفترة', sub = one ? slashes(list[0].day) : 'من ' + slashes(state.day) + ' إلى ' + slashes(state.to);
    const sheets = [{ name: title, ...salesSheet(list, branches, title, sub, one ? null : list.map(d => d.day)) }];
    if (!one) for (const d of list) sheets.push({ name: d.day, ...salesSheet([d], branches, weekday(d.day), slashes(d.day), null) });
    X().grid('مبيعات الفروع ' + fileLabel(), sheets);
    return list.some(d => !d.linked) ? 'فيه أيام Apex بتاعها مش عند المرصد' : '';
  }

  // ---------- 3. الأوردرات حسب المنطقة ومصدر الطلب (ملف FB: الشهر كله في شيت) ----------
  const SOURCES = ['تليفون', 'واتساب', 'شات', 'أبليكيشن', 'ويب سايت'];
  async function bySource() {
    // The month of the chosen day, every day in its row; the days up to the chosen one are filled.
    const to = state.to, m0 = to.slice(0, 8) + '01', ym = to.slice(0, 7);
    const list = (await api('/api/reports/days?calls=0&from=' + m0 + '&to=' + to, { timeout: 180000 })).days, byDay = new Map(list.map(d => [d.day, d]));
    const n = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(), H = v => ({ v, s: 'head', b: true }), C = X().col;
    const cellsOf = d => BRANCHES.flatMap(b => {
      const x = d.branches.filter(y => branchOf(y.name) === b), k = nm => sum(x, y => y.kinds?.[nm]);
      // Karim's sheet: «تليفون» = the Hotline and Wafarha orders; the website split by the app / the website.
      const app = sum(x, y => y.site?.app), web = sum(x, y => (y.site?.web || 0) + (y.site?.other || 0)), siteAll = k('الموقع');
      // WhatsApp / the page: Hotline orders with «واتساب» / «بيدج» next to the customer's name (Karim 11-16); «شات» the page's chat.
      const wa = sum(x, y => y.sources?.whatsapp), pg = sum(x, y => y.sources?.page);
      return [k('Hotline') + k('وفرها') - wa - pg, wa, pg, app, Math.max(siteAll - app, web)];
    });
    const rows = [[{ v: 'متابعة أوردرات الدهان اليومية حسب المنطقة ومصدر الطلب', s: 'title', b: true, big: true }, ...Array(16).fill(null)],
      [],
      [H('التاريخ'), ...BRANCHES.flatMap(b => [H(b.region), null, null, null, null]), H('إجمالي اليوم')],
      [H(null), ...BRANCHES.flatMap(() => SOURCES.map(H)), H(null)]];
    const merges = ['A1:Q1', 'A3:A4', 'Q3:Q4', 'B3:F3', 'G3:K3', 'L3:P3'], grid = [];
    for (let i = 1; i <= n; i++) {
      const day = ym + '-' + String(i).padStart(2, '0'), d = byDay.get(day), r = 4 + i, cells = d?.linked ? cellsOf(d) : Array(15).fill(null);
      grid.push(cells.map(v => v || 0));
      rows.push([{ v: day, t: 'date' }, ...cells, F('SUM(B' + r + ':P' + r + ')', sum(cells, v => v), { b: true })]);
    }
    const last = 4 + n, s0 = last + 3, colSum = j => sum(grid, g => g[j]);
    rows.push([], [], [{ v: 'ملخص الشهر', s: 'sub', b: true }], [], [H('المنطقة'), ...SOURCES.map(H), H('الإجمالي')]);
    BRANCHES.forEach((b, i) => { const r = s0 + 3 + i, c0 = 1 + i * 5;
      rows.push([{ v: b.region, b: true }, ...SOURCES.map((_, j) => F('SUM(' + C(c0 + j) + '5:' + C(c0 + j) + last + ')', colSum(i * 5 + j))), F('SUM(B' + r + ':F' + r + ')', sum(SOURCES, (_, j) => colSum(i * 5 + j)), { b: true })]); });
    const t0 = s0 + 3;
    rows.push([{ v: 'الإجمالي', s: 'sub', b: true }, ...[0, 1, 2, 3, 4, 5].map(j => F('SUM(' + C(j + 1) + t0 + ':' + C(j + 1) + (t0 + 2) + ')', j < 5 ? sum([0, 1, 2], i => colSum(i * 5 + j)) : sum(grid, g => sum(g, v => v)), { s: 'sub', b: true }))]);
    X().grid('ElDahan_Daily_Orders_' + ym, [{ name: 'المتابعة اليومية', widths: [12, ...Array(15).fill(10), 12], rows, merges, freeze: 4 }]);
    const unsure = sum(list, d => sum(d.branches, b => b.site?.other));
    return 'الشهر ' + ym + ' لحد ' + dmy(to) + (unsure ? ' · ' + unsure + ' أوردر موقع مصدره مش معروف ومحسوب ويب' : '');
  }

  // ---------- 4. الإلغاءات ----------
  // The order of Karim's cancellation file (12-05): APP, Hotline, Page, Talabat, WEB, Whatsapp.
  const PLATS = ['APP', 'Hotline', 'Page', 'Talabat', 'WEB', 'Whatsapp'];
  const REASONS = ['رفض من المطعم', 'تأخر في التوصيل', 'خطأ في الطلب', 'المنتج غير متوفر', 'إلغاء العميل', 'مشكلة في الدفع', 'مشكلة تقنية', 'جوده', 'أخرى'];
  const reasonOf = t => { const s = String(t || ''); return /[اٱإأ]نسكاب/.test(s) ? REASONS[7] : /رفض|مرفوض|reject/i.test(s) ? REASONS[0] : /تأخ|تاخ|late|delay/i.test(s) ? REASONS[1] : /خطأ|خطا|خاطئ|غلط|(?:صنف|أوردر|اوردر|طلب) ناقص|wrong|missing/i.test(s) ? REASONS[2] : /متوفر|غير متاح|نواقص|نفذ|unavailable|out of stock/i.test(s) ? REASONS[3]
    : /العميل|customer/i.test(s) ? REASONS[4] : /دفع|payment|فيزا/i.test(s) ? REASONS[5] : /تقن|system|سيستم/i.test(s) ? REASONS[6] : /جود|quality|بارد/i.test(s) ? REASONS[7] : REASONS[8]; };
  async function cancels() {
    const from = state.day, to = state.to, filename = 'الالغاءات ' + fileLabel(), range = '?from=' + from + '&to=' + to;
    const [platforms, cs] = await Promise.all([api('/api/reports/platform-cancels' + range, { timeout: 120000 }), api('/api/cs' + range)]);
    const list = platforms.days;
    const H = v => ({ v, s: 'head', b: true }), DT = q('تفاصيل الإلغاءات'), RT = q('نسبه الالغاءات'), CL = q('وقت غلق طلبات والتقييم'), CM = q('الكومنتات والشكاوي'), C = X().col;
    const shortBranch = name => branchOf(name)?.short || 'فرع غير معروف';
    // Karim (12-05): only the cancellations charged to the restaurant (the avoidable ones) count; everything else is outside our work.
    const charged = c => /^vendor$/i.test(String(c.owner || '').trim());
    const det = platforms.list.filter(charged).map(c => ({
      ...c, month: c.day.slice(0, 7), branch: shortBranch(c.branch), raw: c.reason, charged: charged(c),
      reason: c.reason ? reasonOf(c.reason) : /^(?:REJECTED|(?:الطلب|طلب) مرفوض)$/i.test(c.status || '') ? REASONS[0] : charged(c) ? REASONS[8] : REASONS[4],
    }));
    const loose = platforms.list.filter(x => !x.owner), withoutOwner = loose.length, looseBy = PLATS.map(p => [p, loose.filter(x => x.platform === p).length]).filter(x => x[1]).map(x => x.join(' ')).join('، ');
    const coverage = 'إلغاءات المنصات: ' + platforms.list.length + ' · على المطعم: ' + det.filter(x => x.charged).length + ' · مسؤوليتها غير محددة: ' + withoutOwner + (looseBy ? ' (' + looseBy + ')' : '');
    // 12-16 (Karim sent his own file and asked for it «بدون اي زياده ولا اختلاف حرف»): the six sheets of his 14-12 file, in his order
    // («تحليل الأسباب» first and hidden), his titles, columns, colours and widths; the numbers are written as values and the totals as formulas.
    const T1 = (v, more) => ({ v, s: 'navy', b: true, big: true, ...more }), HB = v => ({ v, s: 'azure', b: true }), HR = v => ({ v, s: 'rust', b: true }), HM = v => ({ v, s: 'mint', b: true });
    // A missing Apex branch/day is not a zero. Keep the denominator cell empty until the whole period is covered.
    const expected = new Set();
    for (let d = Date.parse(from + 'T00:00:00Z'); d <= Date.parse(to + 'T00:00:00Z'); d += 864e5) expected.add(new Date(d).toISOString().slice(0, 10));
    const pct = (n, o) => o == null ? null : o > 0 ? n / o : 0;   // no Apex reading → empty; Apex says no orders → 0 (Karim 12-16, like his file)
    const RATE = (n, o, refs) => 'IF(COUNT(' + refs.join(',') + ')<' + refs.length + ',"",IFERROR(' + n + '/' + o + ',0))';
    const ORDER = ['Talabat', 'WEB', 'APP', 'Hotline', 'Whatsapp', 'Page'], sheets = [];
    const month = to.slice(0, 7), tot = {};
    const sheetTitle = t => t + '\n' + dmy(to);
    // «تحليل الأسباب» (hidden)
    const why = [[T1('  أسباب الإلغاء', { big: false })], [{ v: to, t: 'date', s: 'rust', b: true }], ['سبب الإلغاء', 'إجمالي التكرار', 'محمّل على المطعم', 'غير محمّل'].map(HR)];
    REASONS.forEach((nm, i) => { const r = 4 + i, n = det.filter(x => x.reason === nm).length, c = det.filter(x => x.reason === nm && x.charged).length;
      why.push([nm, F('COUNTIF(' + DT + '!$F:$F,A' + r + ')', n), F('COUNTIFS(' + DT + '!$F:$F,A' + r + ',' + DT + '!$G:$G,"نعم")', c), F('B' + r + '-C' + r, n - c)]); });
    const wl = 3 + REASONS.length, chargedAll = det.filter(x => x.charged).length;
    why.push([{ v: 'الإجمالي', b: true }, F('SUM(B4:B' + wl + ')', det.length, { b: true }), F('SUM(C4:C' + wl + ')', chargedAll, { b: true }), F('SUM(D4:D' + wl + ')', det.length - chargedAll, { b: true })]);
    sheets.push({ name: 'تحليل الأسباب', hidden: true, widths: [30, 20, 22.1, 18], merges: ['A1:D1', 'A2:D2'], rows: why });
    // «تفاصيل الإلغاءات»
    sheets.push({ name: 'تفاصيل الإلغاءات', widths: [14, 12, 18, 16, 22.1, 28, 22.1, 32.3, 27.3], zoom: 80, merges: ['A1:I1'], heights: [48], rows: [[T1(sheetTitle('الالغاءات'))],
      ['التاريخ', 'الشهر', 'الفرع', 'منصة الطلب', 'منطقة الطلب', 'سبب الإلغاء', 'محمّل على المطعم؟', 'ملاحظات', 'اجمالي الاوردر'].map(HB),
      ...det.map((x, i) => [{ v: x.day, t: 'date' }, F('IF(A' + (i + 3) + '="","",TEXT(A' + (i + 3) + ',"YYYY-MM"))', x.month), x.branch, x.platform, x.area || null, x.reason, x.charged ? 'نعم' : 'لا', x.raw, x.amount])] });
    // «نسبه الالغاءات»: the month, the branch, the platform, the cancellations (counted from the details), Apex's orders and the ratio.
    const ratio = [[T1(sheetTitle('اجمالي الالغاءات'))], [null, 'الفرع', 'منصة الطلب', 'إجمالي الإلغاءات', 'اجمالي الاوردرات', 'نسبة الالغاءات', 'اجمالي نسبه الغاءات اليوم'].map((v, i) => v == null ? v : i === 6 ? { v, s: 'alarm', b: true } : HB(v))];
    for (const p of ORDER) for (const b of BRANCHES) {
      const r = ratio.length + 1, n = det.filter(x => x.branch === b.short && x.platform === p).length;
      const totals = platforms.platformTotals.filter(x => branchOf(x.branch) === b && x.platform === p && expected.has(x.day));
      const covered = expected.size > 0 && totals.length === expected.size && new Set(totals.map(x => x.day)).size === expected.size
        && totals.every(x => Number.isFinite(x.orders) && x.orders >= 0);
      const o = covered ? sum(totals, x => x.orders) : null;
      tot[b.short + '|' + p] = { n, o, r };
      ratio.push([month, b.short, p, F('COUNTIFS(' + DT + '!$C:$C,B' + r + ',' + DT + '!$D:$D,C' + r + ')', n), o, F(RATE('D' + r, 'E' + r, ['E' + r]), pct(n, o), { t: 'pct' })]);
    }
    const rl = ratio.length, all = Object.values(tot), incomplete = all.some(x => x.o == null);
    const branchTotals = b => ORDER.map(p => tot[b.short + '|' + p]);
    const platformRows = p => BRANCHES.map(b => tot[b.short + '|' + p]);
    const groupPct = rows => rows.some(x => x.o == null) ? null : pct(sum(rows, x => x.n), sum(rows, x => x.o));
    const allRefs = Array.from({ length: rl - 2 }, (_, i) => 'E' + (i + 3));
    ratio[2][6] = { f: RATE('SUM(D3:D' + rl + ')', 'SUM(E3:E' + rl + ')', allRefs), v: groupPct(all), t: 'pct', s: 'alarm', b: true };
    sheets.push({ name: 'نسبه الالغاءات', widths: [14, 18, 18, 22.1, 18, 22.1, 18], zoom: 82, merges: ['A1:G1', 'G3:G5'], heights: [48], rows: ratio });
    // «وقت غلق طلبات والتقييم»: Talabat's rating, the competitor's and how long each branch did not take Talabat orders inside the working hours, each day (Karim 12-25).
    const close = [['التاريخ', 'الفرع', 'التقييم', 'تقييم المنافس', 'وقت الغلق'].map(v => ({ v, b: true }))], shutOf = {};
    const sameDayRatings = new Map((cs.ratings || []).map(r => [r.day + '|' + branchOf(r.branch)?.short, r]));
    const snapshots = new Map();
    for (const r of platforms.ratingSnapshots || []) {
      const b = branchOf(r.branch);
      if (!b) continue;
      const k = b.short + '|' + r.side;
      if (!snapshots.has(k)) snapshots.set(k, []);
      snapshots.get(k).push(r);
    }
    const latestAt = (b, side, day) => snapshots.get(b.short + '|' + side)?.find(r => r.day <= day);
    // only the day's own reading, a plain number (Karim: no «last reading» notes)
    const ratingValue = (actual, snapshot, day) => actual ?? (snapshot?.day === day ? snapshot.rate : null);
    for (const d of list) for (const b of BRANCHES) {
      const rt = sameDayRatings.get(d.day + '|' + b.short);
      const ours = rt?.rating == null ? latestAt(b, 'ours', d.day) : null;
      const rival = rt?.competitor == null ? latestAt(b, 'rival', d.day) : null;
      const mins = Object.entries(d.closedMin || {}).filter(([nm]) => branchOf(nm) === b).map(([, v]) => v), shut = mins.length ? sum(mins, v => v) / 1440 : null;
      close.push([{ v: d.day, t: 'date' }, b.short, ratingValue(rt?.rating, ours, d.day), ratingValue(rt?.competitor, rival, d.day), shut == null ? null : { v: shut, t: 'dur' }]);
      if (shut != null) shutOf[b.short] = (shutOf[b.short] || 0) + shut;
    }
    sheets.push({ name: 'وقت غلق طلبات والتقييم', widths: [10.4, 8.9, 10.1, 15.2, 19.3, 15.2], zoom: 130, rows: close });
    // «الكومنتات والشكاوي»: Karim's original eight columns are two independent tables, not
    // a join by row. A:C are the survey/customer-service feedback; D:H are the complaints.
    // Automatic portal reviews are not imported complaints or survey comments (12-25).
    const seenEntries = new Set();
    const entries = (cs.entries || []).filter(e => {
      if (!expected.has(e.day)) return false;
      if (e.id == null) return true;
      if (seenEntries.has(e.id)) return false;
      seenEntries.add(e.id); return true;
    }).sort((a, b) => a.day.localeCompare(b.day) || (Number(a.id) || 0) - (Number(b.id) || 0));
    const hasText = v => !!String(v ?? '').trim(), hasScore = e => e.rating != null && e.rating !== '' && Number.isInteger(Number(e.rating)) && Number(e.rating) >= 1 && Number(e.rating) <= 5;
    const ent = entries.filter(e => hasText(e.complaint));
    // Older imports incorrectly attached the adjacent survey's note and branch as the complaint's fields.
    // Keep the actual separate survey row, not that legacy echo: only a note from a legacy sheet, in the
    // same daily/platform/branch group, with its area matching the branch and the identical survey text.
    // Genuine manual notes/ratings and genuinely repeated independent survey responses are retained.
    const noteKey = e => JSON.stringify([e.day, e.platform, branchOf(e.branch)?.name || e.branch, String(e.comment ?? '').replace(/\s+/g, ' ').trim()]);
    const surveyNotes = new Set(entries.filter(e => e.by === 'شيت الاستبيان' && hasText(e.comment)).map(noteKey));
    const legacyEcho = e => e.by === 'الشيت' && hasText(e.complaint) && !hasScore(e) && !e.orderNo && !e.phone && branchOf(e.area) && branchOf(e.area) === branchOf(e.branch) && surveyNotes.has(noteKey(e));
    const feedback = entries.filter(e => (hasText(e.comment) || hasScore(e)) && !legacyEcho(e));
    const scoreColumn = feedback.some(hasScore), platformColumn = feedback.some(e => e.platform && e.platform !== 'طلبات');
    const headers = ['الملاحظات', 'المنطقه', 'اسم العميل', 'حل الشكوي', 'الشكوي', 'المنصه', 'الفرع', 'اسم العميل ',
      ...(scoreColumn ? ['تقييم الاستبيان'] : []), ...(platformColumn ? ['منصة التعليق'] : [])];
    const widths = [47.1, 28.9, 37.4, 87.1, 31.3, 35.1, 35.1, 47.3, ...(scoreColumn ? [17] : []), ...(platformColumn ? [20] : [])];
    const commentsRows = [], commentsMerges = [], last = C(headers.length - 1);
    const csDays = [...expected].filter(day => ent.some(e => e.day === day) || feedback.some(e => e.day === day));
    for (const day of csDays.length ? csDays : [to]) {
      const left = feedback.filter(e => e.day === day), right = ent.filter(e => e.day === day), first = commentsRows.length + 1;
      commentsRows.push([{ v: day, t: 'date', s: 'mint', b: true, big: true }]); commentsMerges.push('A' + first + ':' + last + first);
      // The two group headings are separate, as in the uploaded daily report.
      commentsRows.push([HM(platformColumn ? 'تعليقات وتقييمات خدمة العملاء' : 'Comments on Talabat after our survey'), null, null, HM('complaints')]);
      commentsMerges.push('A' + (first + 1) + ':C' + (first + 1), 'D' + (first + 1) + ':H' + (first + 1));
      commentsRows.push(headers.map(HM));
      for (let i = 0; i < Math.max(left.length, right.length); i++) {
        const l = left[i], r = right[i];
        commentsRows.push([l?.comment ?? null, l ? (l.area || shortBranch(l.branch)) : null, l?.customer ?? null,
          r?.action ?? null, r?.complaint ?? null, r?.platform ?? null, r ? shortBranch(r.branch) : null, r?.customer ?? null,
          ...(scoreColumn ? [l && hasScore(l) ? Number(l.rating) : null] : []), ...(platformColumn ? [l?.platform ?? null] : [])]);
      }
    }
    sheets.push({ name: 'الكومنتات والشكاوي', widths, zoom: 40, merges: commentsMerges, rows: commentsRows });
    // «اجمالي»: Karim's pivot look — the ratio by branch and platform, the rating, the closing time, the complaints and the orders.
    const ALPHA = [BRANCHES[1], BRANCHES[2], BRANCHES[0]], PL = ['APP', 'Hotline', 'Page', 'Talabat', 'WEB', 'Whatsapp'];
    const P = Array.from({ length: 15 }, () => Array(16).fill(null)), put = (r, c, v) => { P[r - 1][c] = v; };
    const rangeOf = col => RT + '!$' + col + ':$' + col;
    const sif = (col, b, p) => 'SUMIFS(' + rangeOf(col) + ',' + rangeOf('B') + ',TRIM(' + b + ')' + (p ? ',' + rangeOf('C') + ',' + p : '') + ')';
    put(1, 0, ' نسبة الالغاءات'); PL.forEach((p, j) => put(2, 1 + j, p)); put(2, 7, 'Grand Total');
    const linkedRefs = rows => rows.map(x => RT + '!$E$' + x.r);
    ALPHA.forEach((b, i) => { const r = 3 + i; put(r, 0, b.short === 'التجمع' ? 'التجمع ' : b.short);
      PL.forEach((p, j) => { const x = tot[b.short + '|' + p]; put(r, 1 + j, F(RATE(sif('D', 'A' + r, C(1 + j) + '$2'), sif('E', 'A' + r, C(1 + j) + '$2'), linkedRefs([x])), pct(x.n, x.o), { t: 'pct' })); });
      const rows = branchTotals(b);
      put(r, 7, F(RATE(sif('D', 'A' + r), sif('E', 'A' + r), linkedRefs(rows)), groupPct(rows), { t: 'pct' })); });
    put(6, 0, 'Grand Total');
    PL.forEach((p, j) => { const rows = platformRows(p);
      put(6, 1 + j, F(RATE('SUMIF(' + rangeOf('C') + ',' + C(1 + j) + '$2,' + rangeOf('D') + ')', 'SUMIF(' + rangeOf('C') + ',' + C(1 + j) + '$2,' + rangeOf('E') + ')', linkedRefs(rows)), groupPct(rows), { t: 'pct' })); });
    put(6, 7, F(RATE('SUM(' + rangeOf('D') + ')', 'SUM(' + rangeOf('E') + ')', linkedRefs(all)), groupPct(all), { t: 'pct' }));
    put(3, 9, 'التقييم '); put(3, 10, ' تقييم المنافس'); put(3, 13, 'وقت الغلق '); put(2, 15, 'Count of الشكوي');
    const avg = (b, column) => { const v = close.slice(1).filter(r => r[1] === b.short && typeof r[column] === 'number').map(r => r[column]); return v.length ? sum(v, x => x) / v.length : ''; };
    ALPHA.forEach((b, i) => { const r = 4 + i, L = shutOf[b.short], label = b.short === 'التجمع' ? 'التجمع ' : b.short;
      put(r, 8, label); put(r, 12, label);
      put(r, 9, F('IFERROR(AVERAGEIFS(' + CL + '!$C:$C,' + CL + '!$B:$B,TRIM(I' + r + ')),"")', avg(b, 2), { t: 'dec' }));
      put(r, 10, F('IFERROR(AVERAGEIFS(' + CL + '!$D:$D,' + CL + '!$B:$B,TRIM(I' + r + ')),"")', avg(b, 3), { t: 'dec' }));
      put(r, 13, L == null ? null : F('SUMIFS(' + CL + '!$E:$E,' + CL + '!$B:$B,TRIM(M' + r + '))', L, { t: 'dur' })); });
    const cnt = b => ent.filter(e => branchOf(e.branch) === b && e.complaint).length, byCount = [...BRANCHES].sort((x, y) => cnt(x) - cnt(y));
    byCount.forEach((b, i) => { const r = 3 + i; put(r, 14, b.short + ' ');
      put(r, 15, F('COUNTIFS(' + CM + '!$G:$G,TRIM(O' + r + '),' + CM + '!$E:$E,"<>")', cnt(b))); });
    put(6, 14, 'Grand Total'); put(6, 15, F('SUM(P3:P5)', sum(BRANCHES, cnt)));
    put(10, 7, ' اجمالي الاوردرات'); PL.forEach((p, j) => put(11, 8 + j, p)); put(11, 14, 'Grand Total');
    const orderCount = (f, rows) => F('IF(COUNT(' + linkedRefs(rows).join(',') + ')<' + rows.length + ',"",' + f + ')',
      rows.some(x => x.o == null) ? null : sum(rows, x => x.o));
    ALPHA.forEach((b, i) => { const r = 12 + i; put(r, 7, b.short);
      PL.forEach((p, j) => put(r, 8 + j, orderCount(sif('E', 'H' + r, C(8 + j) + '$11'), [tot[b.short + '|' + p]])));
      put(r, 14, orderCount('SUM(I' + r + ':N' + r + ')', branchTotals(b))); });
    put(15, 7, 'Grand Total');
    PL.forEach((p, j) => put(15, 8 + j, orderCount('SUM(' + C(8 + j) + '12:' + C(8 + j) + '14)', platformRows(p))));
    put(15, 14, orderCount('SUM(I15:N15)', all));
    sheets.push({ name: 'اجمالي', widths: [12.1, 5.4, 7.6, 5.4, 7.4, 5.4, 9.9, 13.3, 4.6, 7.6, 5.3, 7.4, 5.2, 9.9, 11.2, 14.1], zoom: 90, rows: P });
    X().grid(filename, sheets);
    const hasRating = close.slice(1).some(row => row[2] != null || row[3] != null);
    // Said on the page only (nothing is added to Karim's file): the website orders nothing tells whether the app or the web took; they are in WEB.
    const unsure = sum(platforms.platformTotals, x => x.unknown), siteCount = sum(platforms.platformTotals.filter(x => ['WEB', 'APP'].includes(x.platform)), x => x.orders), unsureOff = det.filter(x => x.platformUnknown).length;
    const channelNote = unsure || unsureOff ? 'مصدرها مش معروف (أبلكيشن ولا ويب) ومحسوبة WEB: ' + unsure + ' من ' + siteCount + ' أوردر موقع، و' + unsureOff + ' إلغاء على المطعم' : '';
    return [coverage, channelNote, unreadNote(platforms.talabatUnread), incomplete ? 'قراءة Apex ناقصة لبعض الفروع أو الأيام؛ النسب المتأثرة فاضية' : '', hasRating ? '' : 'لا توجد قراءة تقييم متاحة للفترة', ent.length ? '' : 'مفيش شكاوى من شيت خدمة العملاء للفترة دي: ارفع الشيت من صفحة «العملاء والشكاوى»'].filter(Boolean).join(' · ');
  }

  const unreadNote = l => l?.length ? 'سجل طلبات لسه ماتقراش كامل لـ: ' + l.slice(0, 6).map(x => dmy(x.day).slice(0, 5) + (x.branches.length < 3 ? ' (' + x.branches.join('، ') + ')' : '')).join('، ') + (l.length > 6 ? ' و' + (l.length - 6) + ' أيام تانية' : '') : '';
  // ---------- مطابقة إلغاءات طلبات بـ Apex (Karim 12-24) ----------
  const MATCH = { live: 'ملغي على طلبات ولسه محسوب على Apex', never: 'ملغي على طلبات وماتسجلش على Apex', gone: 'ملغي على طلبات واتشال من Apex قبل الخروج', both: 'ملغي على الاتنين', apexOnly: 'ملغي على Apex ومش ملغي على طلبات',
    unread: 'ملغي على Apex وحالته على طلبات لسه ماتقرتش', unknown: 'ملغي على Apex ومش معروف رقمه على طلبات' };
  async function cancelMatch() {
    const d = await api('/api/reports/cancel-match?from=' + state.day + '&to=' + state.to, { timeout: 120000 });
    const H = v => ({ v, s: 'head', b: true }), DS = q('التفاصيل'), C = X().col, kinds = Object.keys(MATCH);
    const OWNER = { vendor: 'المطعم', restaurant: 'المطعم', customer: 'العميل', platform: 'المنصة', rider: 'الطيار', transport: 'الطيار' }, owner = v => OWNER[String(v || '').replace(/^Owner:\s*/i, '').trim().toLowerCase()] || v || null;
    const status = s => ({ CANCELLED: 'ملغي', REJECTED: 'مرفوض', COMPLETED: 'مكتمل', DELIVERED: 'اتسلم', 'PICKED UP': 'مع الطيار', ACCEPTED: 'مقبول' })[s] || s || null;
    const clock = v => v ? { v: new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(v)), t: 'time' } : null;
    const rows = d.rows.map(x => ({ ...x, short: branchOf(x.branch)?.short || 'فرع غير معروف' })).sort((a, b) => kinds.indexOf(a.result) - kinds.indexOf(b.result) || a.day.localeCompare(b.day)), end = Math.max(2, rows.length + 1);
    const R = c => DS + '!$' + c + '$2:$' + c + '$' + end, names = [...BRANCHES.map(b => b.short), ...(rows.some(x => x.short === 'فرع غير معروف') ? ['فرع غير معروف'] : [])];
    const top = [['النتيجة', ...names, 'الإجمالي', 'القيمة على طلبات', 'القيمة على Apex'].map(H)], last = kinds.length + 1, n = names.length;
    kinds.forEach((k, i) => { const r = i + 2, l = rows.filter(x => x.result === k);
      top.push([MATCH[k], ...names.map((b, j) => F('COUNTIFS(' + R('C') + ',$A' + r + ',' + R('B') + ',' + C(1 + j) + '$1)', l.filter(x => x.short === b).length)), F('SUM(B' + r + ':' + C(n) + r + ')', l.length),
        F('SUMIFS(' + R('J') + ',' + R('C') + ',$A' + r + ')', round(sum(l, x => x.talabatAmount))), F('SUMIFS(' + R('Q') + ',' + R('C') + ',$A' + r + ')', round(sum(l, x => x.apexAmount)))]); });
    top.push([{ v: 'الإجمالي', b: true }, ...Array.from({ length: n + 3 }, (_, j) => F('SUM(' + C(1 + j) + '2:' + C(1 + j) + last + ')', sum(top.slice(1), t => t[1 + j].v), { b: true }))]);
    const detail = [['التاريخ', 'الفرع', 'النتيجة', 'رقم أوردر طلبات', 'هاشتاج طلبات', 'حالته على طلبات', 'وقت الإلغاء على طلبات', 'الإلغاء على مين', 'السبب على طلبات', 'القيمة على طلبات', 'المخصوم من المطعم', 'رقم أوردر Apex', 'وقت الإلغاء على Apex', 'السبب على Apex', 'لغاه على Apex', 'الطيار', 'القيمة على Apex'].map(H),
      ...rows.map(x => [{ v: x.day, t: 'date' }, x.short, MATCH[x.result], x.orderNo == null ? null : String(x.orderNo), x.code, status(x.talabat), clock(x.talabatAt), owner(x.owner), x.reason, x.talabatAmount, x.deducted, x.apexNo, clock(x.apexAt), x.apexReason, x.by, x.pilot, x.apexAmount])];
    // What Talabat charges to the restaurant, by branch and reason.
    const mine = rows.filter(x => owner(x.owner) === 'المطعم'), why = [...new Set(mine.map(x => x.reason || 'لسه ماتقراش'))].sort((a, b) => mine.filter(x => (x.reason || 'لسه ماتقراش') === b).length - mine.filter(x => (x.reason || 'لسه ماتقراش') === a).length);
    const onUs = [['السبب', ...names, 'الإجمالي', 'قيمة الأوردرات', 'المخصوم من المطعم'].map(H)];
    why.forEach((w, i) => { const r = i + 2, l = mine.filter(x => (x.reason || 'لسه ماتقراش') === w), key = w === 'لسه ماتقراش' ? '""' : '$A' + r, on = R('H') + ',"المطعم",' + R('I') + ',' + key;
      onUs.push([w, ...names.map((b, j) => F('COUNTIFS(' + on + ',' + R('B') + ',' + C(1 + j) + '$1)', l.filter(x => x.short === b).length)), F('SUM(B' + r + ':' + C(n) + r + ')', l.length), F('SUMIFS(' + R('J') + ',' + on + ')', round(sum(l, x => x.talabatAmount))), F('SUMIFS(' + R('K') + ',' + on + ')', round(sum(l, x => x.deducted)))]); });
    // Nothing on the restaurant: there are no rows to add, and a sum over its own cell is a circular formula Excel warns about.
    onUs.push([{ v: 'الإجمالي', b: true }, ...Array.from({ length: n + 3 }, (_, j) => why.length ? F('SUM(' + C(1 + j) + '2:' + C(1 + j) + (why.length + 1) + ')', sum(onUs.slice(1), t => t[1 + j].v), { b: true }) : { v: 0, b: true })]);
    X().grid('مطابقة إلغاءات طلبات مع Apex ' + fileLabel(), [{ name: 'الملخص', widths: [44, ...names.map(() => 12), 12, 16, 16], rows: top, freeze: 1 }, { name: 'على المطعم', widths: [34, ...names.map(() => 12), 12, 16, 18], rows: onUs, freeze: 1 }, { name: 'التفاصيل', widths: [12, 12, 40, 22, 12, 14, 14, 14, 30, 14, 14, 14, 14, 24, 20, 18, 14], rows: detail, freeze: 1 }]);
    return ['إجمالي ' + rows.length, 'على المطعم: ' + mine.length, ...kinds.filter(k => k !== 'both').map(k => [MATCH[k], rows.filter(x => x.result === k).length]).filter(x => x[1]).map(x => x[0] + ': ' + x[1]), unreadNote(d.unread)].filter(Boolean).join(' · ');
  }

  // ---------- 5. خدمة العملاء (طلبات والموقع + الشكاوى والتقييمات) ----------
  async function customerService() {
    const from = state.day, to = state.to, filename = 'خدمة العملاء ' + fileLabel();
    const cs = await api('/api/cs?from=' + from + '&to=' + to);
    const H = v => ({ v, s: 'head', b: true });
    // The stars per branch are counted from the list below (change a rating and the counts follow).
    // Karim 11-16 «التقييمات السلبيه الي من غير تعليق تدخل في العدد بس… الي يتكتب يبقي التعليقات السلبيه فقط»: the list holds
    // the negative ones with words (below 5, or a complaint typed); every rating is counted (the formula over the list plus
    // the ones not listed, so a line added or changed still counts).
    const sheetOf = (name, every) => {
      const listed = every.filter(e => (e.comment || e.complaint) && (e.complaint || e.rating == null || e.rating < 5)), quiet = every.filter(e => !listed.includes(e));
      const unknown = { short: 'فرع غير معروف' }, branch = e => branchOf(e.branch) || unknown;
      const branches = every.some(e => e.rating != null && branch(e) === unknown) ? [...BRANCHES, unknown] : BRANCHES;
      const start = branches.length + 4, list = listed, end = start + list.length + 300, rows = [[H(null), H(5), H(4), H(3), H(2), H(1), H('الإجمالي'), H('نسبة اقل من ٥'), H('سئ ')]];
      branches.forEach((b, i) => { const r = 2 + i, l = every.filter(e => branch(e) === b), n = s => l.filter(e => e.rating === s).length, all = l.filter(e => e.rating != null).length;
        const qn = s => quiet.filter(e => branch(e) === b && e.rating === s).length;
        rows.push([{ v: b.short === 'التجمع' ? 'تجمع' : b.short, b: true }, ...[5, 4, 3, 2, 1].map((s, j) => F('COUNTIFS($A$' + start + ':$A$' + end + ',"*"&$A' + r + ',$C$' + start + ':$C$' + end + ',' + X().col(1 + j) + '$1)' + (qn(s) ? '+' + qn(s) : ''), n(s))),
          F('SUM(B' + r + ':F' + r + ')', all), F('IFERROR(SUM(C' + r + ':F' + r + ')/G' + r + ',0)', div(all - n(5), all), { t: 'pct' }), F('IFERROR(F' + r + '/G' + r + ',0)', div(n(1), all), { t: 'pct' })]); });
      rows.push([], ['الفرع', 'الشكوى / تعليق العميل', 'التقييم', 'التاريخ', 'رقم الطلب', 'رقم العميل', 'هل تم الوصول للعميل؟', 'ما تم مع العميل / الإجراء'].map(H));
      for (const e of list) rows.push([branch(e).short, [e.complaint, e.comment].filter(Boolean).join(' — '), e.rating, { v: e.day, t: 'date' }, e.orderNo, e.phone, e.reached, e.action]);
      return { name, widths: [12, 44, 9, 12, 12, 14, 16, 30, 8], rows };
    };
    const sourced = cs.platformFeedback || [];
    // Karim 12-25: the comments come from the extension's reading only; a complaint customer service wrote is in the complaints sheet
    // (what was done with the customer stays beside his own comment).
    // The website's ratings have no automatic reading since its key was cancelled (12-05): one typed on the page is listed until there is.
    const linked = new Set(sourced.map(e => e.followupId).filter(Boolean));
    const by = p => [...sourced.filter(e => e.platform === p), ...(p === 'الموقع' ? (cs.entries || []).filter(e => e.platform === p && !linked.has(e.id) && !e.complaint && (e.rating != null || e.comment)) : [])];
    // Keep the traditional platform sheets' definitions and summaries intact. Add the complete
    // customer-service complaints and ratings as independent detail sheets for all channels.
    // A manual follow-up matched by /api/cs belongs to its automatic review, not a second rating.
    const manual = cs.entries || [], manualById = new Map(manual.filter(e => e.id != null).map(e => [e.id, e]));
    const date = e => ({ v: e.day, t: 'date' });
    const order = e => e.orderNo == null ? null : String(e.orderNo);
    const phone = e => e.phone == null ? null : String(e.phone);
    const sorted = rows => [...rows].sort((a, b) => String(a.day || '').localeCompare(String(b.day || '')));
    const hasRating = e => e.rating != null && Number.isFinite(Number(e.rating)) && Number(e.rating) >= 1 && Number(e.rating) <= 5;
    const complaints = sorted(manual.filter(e => String(e.complaint || '').trim()));
    const reviews = sorted([
      ...sourced.map(e => {
        const m = manualById.get(e.followupId);
        return { ...e, rating: hasRating(e) ? e.rating : m?.rating, customer: e.customer || m?.customer, phone: e.phone || m?.phone,
          branch: e.branch || m?.branch, orderNo: e.orderNo ?? m?.orderNo, comment: e.comment || m?.comment,
          reached: e.reached || m?.reached, action: e.action || m?.action, by: m?.by, source: hasRating(e) ? 'تلقائي' : 'يدوي' };
      }),
      ...manual.filter(e => !linked.has(e.id)).map(e => ({ ...e, source: e.by === 'شيت الاستبيان' ? 'شيت الاستبيان' : 'يدوي' }))
    ].filter(e => hasRating(e) || (e.source === 'شيت الاستبيان' && String(e.comment || '').trim())));
    const complaintSheet = { name: 'الشكاوى', widths: [13, 15, 17, 25, 17, 21, 42, 22, 22, 42, 18, 42, 25], freeze: 1,
      rows: [['التاريخ', 'المنصة', 'الفرع', 'اسم العميل', 'رقم العميل', 'رقم الطلب', 'الشكوى', 'نوع الشكوى', 'القسم المعني', 'الإجراء', 'تم التواصل؟', 'تعليق العميل', 'سجّله'].map(H),
        ...complaints.map(e => [date(e), e.platform, e.branch, e.customer, phone(e), order(e), e.complaint, e.complaintType, e.department, e.action, e.reached, e.comment, e.by])] };
    const ratingsSheet = { name: 'التقييمات', widths: [13, 15, 17, 25, 17, 21, 11, 42, 18, 42, 13], freeze: 1,
      rows: [['التاريخ', 'المنصة', 'الفرع', 'اسم العميل', 'رقم العميل', 'رقم الطلب', 'التقييم', 'تعليق العميل', 'تم التواصل؟', 'الإجراء', 'المصدر'].map(H),
        ...reviews.map(e => [date(e), e.platform, e.branch, e.customer, phone(e), order(e), hasRating(e) ? Number(e.rating) : null, e.comment, e.reached, e.action, e.source])] };
    X().grid(filename, [sheetOf('طلبات', by('طلبات')), sheetOf('الموقع', by('الموقع')), complaintSheet, ratingsSheet]);
    const scored = reviews.filter(hasRating).length;
    return 'الشكاوى: ' + complaints.length + ' · التقييمات: ' + scored + (reviews.length > scored ? ' · استبيان من غير درجة: ' + (reviews.length - scored) : '');
  }

  // ---------- 6. الجودة: شيت QA (تقييم QA، المعايير، النسبه، Dashboard) و«النسبه» لوحدها (الصورة) ----------
  const QA_HELP = ['تحية واضحة + اسم المكان + اسم الموظف + استعداد للخدمة', 'المنطقة، رقم الهاتف، الاسم، العنوان، رقم إضافي إن وجد', 'شرح الأصناف والبدائل والرد على الاستفسارات بدون لخبطة',
    'اقتراح مناسب بدون ضغط: كومبو، إضافة، صنف مكمل', 'الأصناف، الكميات، الملاحظات، السعر، الفرع/القناة، طريقة الدفع', 'هدوء، وضوح، احترام، عدم مقاطعة، تحكم في المكالمة',
    'احتواء العميل، اعتذار مناسب، تسجيل صحيح، تصعيد عند الحاجة', 'تأكيد الطلب/الخطوة التالية + سؤال عن أي استفسار + شكر العميل', 'عدم إعطاء وعود غلط، عدم تحويل العميل بدون داعي، الالتزام بالسكريبت',
    'عدم وجود سلوك أو مخالفة تؤثر على جودة المكالمة', null];
  const QA_NAMES = ['الافتتاح والترحيب', 'تأكيد بيانات العميل', 'معرفة المنتج والمنيو', 'البيع الإضافي والاقتراحات', 'دقة تسجيل الطلب', 'نبرة الصوت والاحتراف', 'التعامل مع الشكوى/الاعتراض', 'إنهاء المكالمة', 'الالتزام بالسياسات', 'الالتزام العام', 'احترافية المكالمة'];
  const GRADES = ['ممتاز', 'جيد جدًا', 'جيد', 'مقبول', 'ضعيف'];
  const qaData = async () => { const qa = await api('/api/qa?calls=0&from=' + state.day + '&to=' + state.to, { timeout: 60000 }); return { qa, list: [...qa.entries].sort((a, b) => a.day.localeCompare(b.day) || (a.time || '').localeCompare(b.time || '') || a.employee.localeCompare(b.employee, 'ar')) }; };
  const avgPct = l => l.length ? sum(l, e => e.pct) / l.length / 100 : null;
  const perEmployee = list => [...new Set(list.map(e => e.employee))].map(nm => ({ nm, v: avgPct(list.filter(e => e.employee === nm)) })).sort((a, b) => b.v - a.v);
  // «النسبه» (the picture): each employee's average, highest first, and the total. With the evaluations: formulas over them.
  function ratioSheet(list, withSource) {
    const H = v => ({ v, s: 'head', b: true }), QS = q('تقييم QA'), n = 3 + list.length, per = perEmployee(list);
    return { name: 'النسبه', widths: [22, 12], rows: [[H('التاريخ'), state.day === state.to ? { v: state.day, t: 'date', b: true } : { v: label(), b: true }], [H(null), H('QA')],
      ...per.map((x, i) => [x.nm, withSource ? F('IFERROR(AVERAGEIFS(' + QS + '!$R$4:$R$' + n + ',' + QS + '!$B$4:$B$' + n + ',A' + (i + 3) + '),"")', x.v, { t: 'pct' }) : { v: x.v, t: 'pct' }]),
      [{ v: 'Grand Total', s: 'sub', b: true }, withSource ? F('IFERROR(AVERAGE(' + QS + '!$R$4:$R$' + n + '),"")', avgPct(list), { t: 'pct', s: 'sub', b: true }) : { v: avgPct(list), t: 'pct', s: 'sub', b: true }]] };
  }
  async function qaDaily() {
    const { list } = await qaData();
    X().grid('QA ' + fileLabel(), [ratioSheet(list, false)]);
    return list.length ? '' : 'مفيش تقييمات جودة في الفترة دي';
  }
  async function quality() {
    const { qa, list } = await qaData();
    const H = v => ({ v, s: 'head', b: true }), QS = q('تقييم QA'), n = 3 + list.length;
    const GRADE = R => 'IF(' + R + '="","",IF(' + R + '>=0.9,"ممتاز",IF(' + R + '>=0.8,"جيد جدًا",IF(' + R + '>=0.7,"جيد",IF(' + R + '>=0.6,"مقبول","ضعيف")))))';
    // Each line: the 11 items are the evaluation; the total, the percent (out of 120, or 100 before «احترافية المكالمة») and the grade are formulas.
    const sheets = [{ name: 'تقييم QA', widths: [12, 16, 14, 10, 10, ...qa.form.map(() => 9), 10, 9, 12, 40], freeze: 2, merges: ['A1:T1'], rows: [
      [{ v: 'شيت تقييم QA - الكول سنتر', s: 'title', b: true, big: true }],
      ['التاريخ', 'اسم الموظف', 'رقم المكالمة', 'وقت المكالمه', 'نوع المكالمة', ...qa.form.map(f => f.label + ' ' + f.max), 'الإجمالي', 'النسبة', 'التقدير', 'ملاحظات المقيم'].map(H), [],
      ...list.map((e, i) => { const r = i + 4;
        return [{ v: e.day, t: 'date' }, e.employee, e.phone, e.time ? { v: e.time, t: 'time' } : null, e.type, ...e.scores.map(v => v),
          F('IF(COUNT(F' + r + ':P' + r + ')=0,"",SUM(F' + r + ':P' + r + '))', e.total), F('IF(Q' + r + '="","",Q' + r + '/IF(P' + r + '="",100,120))', e.pct / 100, { t: 'pct' }), F(GRADE('R' + r), e.grade), e.notes]; })] }];
    sheets.push({ name: 'المعايير', widths: [26, 10, 60, 14], rows: [['البند', 'الدرجة', 'شرح مختصر للتقييم', 'ملاحظات'].map(H),
      ...QA_NAMES.map((nm, i) => [nm, qa.form[i]?.max ?? null, QA_HELP[i], null]), [{ v: 'الإجمالي', s: 'sub', b: true }, F('SUM(B2:B12)', sum(qa.form, f => f.max), { s: 'sub', b: true }), null, null]] });
    sheets.push(ratioSheet(list, true));
    // «Dashboard»: the counts, the average, the highest and lowest, the grades, each employee's average — formulas over «تقييم QA».
    const R = QS + '!$R$4:$R$' + n, S = QS + '!$S$4:$S$' + n, per = perEmployee(list), pcts = list.map(e => e.pct / 100);
    const D = [[{ v: 'Dashboard تقييم QA', s: 'title', b: true, big: true }], ['المؤشر', 'النتيجة', 'توزيع التقييمات', 'العدد', null, 'متوسط حسب الموظف', 'النسبة'].map(v => v ? H(v) : null)];
    const kp = [['عدد التقييمات', F('COUNT(' + R + ')', list.length)], ['متوسط الجودة', F('IFERROR(AVERAGE(' + R + '),0)', avgPct(list) ?? 0, { t: 'pct' })],
      ['أعلى تقييم', F('IFERROR(MAX(' + R + '),0)', pcts.length ? Math.max(...pcts) : 0, { t: 'pct' })], ['أقل تقييم', F('IFERROR(MIN(' + R + '),0)', pcts.length ? Math.min(...pcts) : 0, { t: 'pct' })],
      ['نسبة النجاح (80% فأكتر)', F('IFERROR(COUNTIF(' + R + ',">=0.8")/COUNT(' + R + '),0)', div(pcts.filter(v => v >= 0.8).length, pcts.length), { t: 'pct' })]];
    const rowsN = Math.max(kp.length, GRADES.length, per.length);
    for (let i = 0; i < rowsN; i++) { const r = i + 3;
      D.push([kp[i]?.[0] ?? null, kp[i]?.[1] ?? null, GRADES[i] ?? null, GRADES[i] ? F('COUNTIF(' + S + ',C' + r + ')', list.filter(e => e.grade === GRADES[i]).length) : null, null,
        per[i]?.nm ?? null, per[i] ? F('IFERROR(AVERAGEIFS(' + R + ',' + QS + '!$B$4:$B$' + n + ',F' + r + '),0)', per[i].v, { t: 'pct' }) : null]); }
    sheets.push({ name: 'Dashboard', widths: [24, 12, 16, 10, 4, 20, 12], merges: ['A1:G1'], rows: D });
    X().grid('QA1 ' + fileLabel(), sheets);
    return list.length ? '' : 'مفيش تقييمات جودة في الفترة دي';
  }

  // ---------- أرقام صفحة «إدخال التقرير اليومي» على الموقع (Karim 01-01): on the screen, asked for by a button ----------
  const siteEntry = list => BRANCHES.map(b => {
    const x = list.flatMap(d => d.branches.filter(y => branchOf(y.name) === b)), k = nm => sum(x, y => y.kinds?.[nm]);
    const wa = sum(x, y => y.sources?.whatsapp), pg = sum(x, y => y.sources?.page), split = !(wa + pg) || x.every(y => !y.sources || !(y.sources.whatsapp + y.sources.page) || y.sources.whatsappSales != null);
    const money = sum(x, y => sum((y.sales || []).filter(s => s.kind === 'Hotline' || s.kind === 'وفرها'), s => s.sales)), waM = sum(x, y => y.sources?.whatsappSales), pgM = sum(x, y => y.sources?.pageSales);
    return { region: b.region, phone: k('Hotline') + k('وفرها') - wa - pg, phoneSales: split ? round(money - waM - pgM) : null, wa, waSales: split ? round(waM) : null, page: pg, notes: sum(x, y => y.sources?.waNotes) };
  });
  async function showSiteEntry() {
    const list = await days(), rows = siteEntry(list), c = k => sum(list, d => d.calls?.[k]), n = v => v == null ? 'لسه ماوصلتش' : Number(v).toLocaleString('en-US');
    const tr = (cells, tag) => h('tr', {}, ...cells.map(v => h(tag || 'td', { textContent: v })));
    $('siteEntry').replaceChildren(
      h('table', {}, h('thead', {}, tr(['الفرع', 'تليفون: العدد', 'تليفون: القيمة', 'واتساب: العدد', 'واتساب: القيمة', 'بيدج', 'واتساب في الملاحظة بس'], 'th')), h('tbody', {}, ...rows.map(r => tr([r.region, n(r.phone), n(r.phoneSales), n(r.wa), n(r.waSales), n(r.page), n(r.notes)])))),
      ...(list.some(d => d.calls) ? [h('table', {}, h('thead', {}, tr(['إجمالي الوارد', 'المستلمة', 'الفائتة بعد 10 ثواني', 'بعد أوقات العمل'], 'th')), h('tbody', {}, tr([n(c('calls')), n(c('answered')), n(c('abandoned')), n(c('afterHours'))])))] : []));
    return list.some(d => !d.linked) ? 'فيه أيام Apex بتاعها مش عند المرصد' : '';
  }

  const RUN = { callCenter, sales, qaDaily, bySource, cancels, cancelMatch, customerService, quality };
  let opened = false;
  function render(setRange, today) {
    // The report of the day before by default (Karim: «لليوم الي قبله»), once per visit of the page.
    if (!opened && setRange && state.day === today && state.to === today) { opened = true; const y = new Date(Date.parse(today + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10); setRange(y, y); return; }
    opened = true;
    $('expPeriod').textContent = label();
    $('siteEntry').replaceChildren();
    $('siteEntryShow').onclick = async () => { const b = $('siteEntryShow'); b.disabled = true; say('جاري التحميل…'); try { say(await showSiteEntry()); } catch (e) { say(''); showError(e); } finally { b.disabled = false; } };
    for (const b of document.querySelectorAll('[data-exp]')) b.onclick = async () => {
      const all = [...document.querySelectorAll('[data-exp]')]; all.forEach(x => { x.disabled = true; });
      say('جاري تجهيز «' + b.textContent + '»…');
      try { const note = await RUN[b.dataset.exp](); say('اتنزل «' + b.textContent + '» — ' + label() + (note ? ' · ' + note : '')); } catch (e) { say(''); showError(e); } finally { all.forEach(x => { x.disabled = false; }); }
    };
  }
  return { render, RUN, BRANCHES, branchOf, siteEntry, showSiteEntry };
};
