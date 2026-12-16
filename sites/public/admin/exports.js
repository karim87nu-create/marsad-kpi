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
  const WEEKDAY = d => new Intl.DateTimeFormat('ar-EG', { weekday: 'long', timeZone: 'UTC' }).format(new Date(d + 'T12:00:00Z'));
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
      { name: 'كل يوم', widths: [16, 18, 18, 14, 18, 18, 14, 18, 16], freeze: 1, rows: each }]);
    return list.some(d => !d.calls) ? 'فيه أيام سجل المكالمات بتاعها لسه مااتسحبش من أرابيكس' : '';
  }

  // ---------- 2. مبيعات الفروع ----------
  const SALES_CHANNELS = [
    { kind: 'Hotline', label: 'الهوت لاين', style: 'blue', payments: [['Cash', 'كاش'], ['Visa', 'فيزا'], ['Ledge', 'لينك'], ['دفع غير مؤكد', 'دفع غير مؤكد']] },
    { kind: 'طلبات', label: 'طلبات', style: 'orange', payments: [['Cash', 'كاش'], ['paid', 'مدفوع'], ['دفع غير مؤكد', 'دفع غير مؤكد']] },
    { kind: 'وفرها', label: 'وفرها', style: 'lavender' },
    { kind: 'الموقع', label: 'موقعنا', style: 'lavender', payments: [['Cash', 'كاش'], ['paid', 'مدفوع'], ['دفع غير مؤكد', 'دفع غير مؤكد']] },
  ];

  function salesSheet(list, branches, channels, title, sub, daySheets) {
    const width = branches.length * 3, rows = [], merges = [], C = X().col;
    const addRow = () => { rows.push(Array(width).fill(null)); return rows.length; };
    const put = (r, c, v) => { rows[r - 1][c] = v; };
    const heading = (r, c, v, s) => put(r, c, { v, s, b: true });
    const value = (r, c, v, s, t) => put(r, c, daySheets
      ? F(daySheets.map(n => q(n) + '!' + C(c) + r).join('+'), v, { s, t, b: true }) : { v, s, t });
    const metric = (l, k) => k === 'sales' ? round(sum(l, x => x.sales)) : sum(l, x => x.orders);
    const formula = (r, c, refs, v, s, t) => put(r, c, F(t === 'dec' ? 'ROUND(' + refs.join('+') + ',2)' : refs.join('+'), v, { s, t, b: true }));
    for (const label of [title, sub]) {
      const r = addRow();
      heading(r, 0, label, 'sub'); merges.push(merge(r, 0, r, width - 1));
    }
    addRow(); addRow();
    const byBranch = branches.map(b => list.flatMap(d => d.branches.filter(x => x.name === b).flatMap(x => x.sales)));
    branches.forEach((b, i) => {
      const c = i * 3;
      heading(3, c, b, 'yellow'); merges.push(merge(3, c, 3, c + 2));
      heading(4, c, 'البند', 'head'); heading(4, c + 1, 'الصافي بعد الخصم', 'head'); heading(4, c + 2, 'عدد الأوردرات', 'head');
    });
    const totalRows = [];
    for (const channel of channels) {
      const sales = byBranch.map(l => l.filter(x => x.kind === channel.kind));
      const payments = channel.payments || [];
      const inputs = payments.map(() => addRow());
      const total = addRow(); totalRows.push(total);
      branches.forEach((_, i) => {
        const c = i * 3, l = sales[i], style = channel.style;
        payments.forEach(([pay, label], j) => {
          const r = inputs[j];
          const filtered = l.filter(x => pay === 'paid' ? ['Visa', 'Ledge'].includes(x.pay) : x.pay === pay);
          heading(r, c, channel.label + ' · ' + label, style);
          value(r, c + 1, metric(filtered, 'sales'), style, 'dec');
          value(r, c + 2, metric(filtered, 'orders'), style, 'num');
        });
        heading(total, c, channel.label + (payments.length ? ' · الإجمالي' : ''), style);
        for (const [offset, key, type] of [[1, 'sales', 'dec'], [2, 'orders', 'num']]) {
          if (inputs.length) formula(total, c + offset, inputs.map(r => C(c + offset) + r), metric(l, key), style, type);
          else value(total, c + offset, metric(l, key), style, type);
        }
      });
    }
    const total = addRow();
    branches.forEach((_, i) => {
      const c = i * 3;
      heading(total, c, 'إجمالي الفرع', 'head');
      formula(total, c + 1, totalRows.map(r => C(c + 1) + r), metric(byBranch[i], 'sales'), 'head', 'dec');
      formula(total, c + 2, totalRows.map(r => C(c + 2) + r), metric(byBranch[i], 'orders'), 'head', 'num');
    });
    const all = addRow(), allSales = byBranch.flat();
    heading(all, 0, 'الإجمالي العام', 'gray');
    formula(all, 1, branches.map((_, i) => C(i * 3 + 1) + total), metric(allSales, 'sales'), 'gray', 'dec');
    formula(all, 2, branches.map((_, i) => C(i * 3 + 2) + total), metric(allSales, 'orders'), 'gray', 'num');
    const hotline = addRow();
    heading(hotline, 0, 'إجمالي الهوت لاين', 'blue');
    formula(hotline, 1, branches.map((_, i) => C(i * 3 + 1) + totalRows[0]), metric(allSales.filter(x => x.kind === 'Hotline'), 'sales'), 'blue', 'dec');
    formula(hotline, 2, branches.map((_, i) => C(i * 3 + 2) + totalRows[0]), metric(allSales.filter(x => x.kind === 'Hotline'), 'orders'), 'blue', 'num');
    for (const [key, label] of [['talabat', 'عدد عروض طلبات'], ['site', 'عدد عروض الموقع']]) {
      const r = addRow();
      heading(r, 0, label, 'gray');
      value(r, 1, sum(list.flatMap(d => d.branches), b => b.offers[key]), 'gray', 'num');
    }
    const notes = [];
    if (list.some(d => !d.linked)) notes.push('بيانات Apex ناقصة لبعض الأيام');
    if (list.some(d => d.summaryOnly)) notes.push('بعض الأيام فيها إجماليات فقط، مدرجة تحت منصة غير محددة');
    for (const note of notes) {
      const r = addRow();
      heading(r, 0, note, 'amber'); merges.push(merge(r, 0, r, width - 1));
    }
    return { widths: branches.flatMap(() => [29, 17, 14]), rows, merges };
  }

  async function sales() {
    const { days: list } = await api('/api/reports/sales?from=' + state.day + '&to=' + state.to, { timeout: 120000 });
    if (!list.length) throw Error('مفيش أيام في الفترة المختارة');
    const names = [...new Set(list.flatMap(d => d.branches.map(b => b.name)))];
    const branches = [...BRANCHES.flatMap(b => {
      const matches = names.filter(n => branchOf(n) === b);
      return matches.length ? matches : [b.name];
    }), ...names.filter(n => !branchOf(n))];
    const kinds = [...new Set(list.flatMap(d => d.branches.flatMap(b => b.sales.map(x => x.kind))))];
    const channels = [...SALES_CHANNELS, ...kinds.filter(k => !SALES_CHANNELS.some(c => c.kind === k))
      .map(kind => ({ kind, label: kind, style: 'sub' }))];
    const one = list.length === 1, title = one ? WEEKDAY(list[0].day) : 'إجمالي الفترة';
    const sheets = [{ name: title, ...salesSheet(list, branches, channels, title, label(), one ? null : list.map(d => d.day)) }];
    if (!one) for (const d of list) sheets.push({ name: d.day, ...salesSheet([d], branches, channels, WEEKDAY(d.day), dmy(d.day), null) });
    X().grid('مبيعات الفروع ' + fileLabel(), sheets);
    return list.some(d => !d.linked) ? 'فيه أيام Apex بتاعها مش عند المرصد' : '';
  }

  // ---------- 3. الأوردرات حسب المنطقة ومصدر الطلب (ملف FB: الشهر كله في شيت) ----------
  const SOURCES = ['تليفون', 'واتساب', 'شات', 'أبليكيشن', 'ويب سايت'];
  async function bySource() {
    // The month of the chosen day, every day in its row; the days up to the chosen one are filled.
    const to = state.to, m0 = to.slice(0, 8) + '01', ym = to.slice(0, 7);
    const list = (await api('/api/reports/days?from=' + m0 + '&to=' + to, { timeout: 180000 })).days, byDay = new Map(list.map(d => [d.day, d]));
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
      [H('التاريخ'), ...BRANCHES.flatMap(b => [H(b.region), null, null, null, null]), H('إجمالي اليوم')],
      [H(null), ...BRANCHES.flatMap(() => SOURCES.map(H)), H(null)], []];
    const merges = ['A1:Q1', 'A2:A3', 'Q2:Q3', 'B2:F2', 'G2:K2', 'L2:P2'], grid = [];
    for (let i = 1; i <= n; i++) {
      const day = ym + '-' + String(i).padStart(2, '0'), d = byDay.get(day), r = 4 + i, cells = d?.linked ? cellsOf(d) : Array(15).fill(null);
      grid.push(cells.map(v => v || 0));
      rows.push([{ v: day, t: 'date' }, ...cells, F('SUM(B' + r + ':P' + r + ')', sum(cells, v => v), { b: true })]);
    }
    const last = 4 + n, s0 = last + 4, colSum = j => sum(grid, g => g[j]);
    rows.push([], [], [], [{ v: 'ملخص الشهر', s: 'sub', b: true }], [H('المنطقة'), ...SOURCES.map(H), H('الإجمالي')]);
    BRANCHES.forEach((b, i) => { const r = s0 + 2 + i, c0 = 1 + i * 5;
      rows.push([{ v: b.region, b: true }, ...SOURCES.map((_, j) => F('SUM(' + C(c0 + j) + '5:' + C(c0 + j) + last + ')', colSum(i * 5 + j))), F('SUM(B' + r + ':F' + r + ')', sum(SOURCES, (_, j) => colSum(i * 5 + j)), { b: true })]); });
    const t0 = s0 + 2;
    rows.push([{ v: 'الإجمالي', s: 'sub', b: true }, ...[0, 1, 2, 3, 4, 5].map(j => F('SUM(' + C(j + 1) + t0 + ':' + C(j + 1) + (t0 + 2) + ')', j < 5 ? sum([0, 1, 2], i => colSum(i * 5 + j)) : sum(grid, g => sum(g, v => v)), { s: 'sub', b: true }))]);
    X().grid('ElDahan_Daily_Orders_' + ym, [{ name: 'المتابعة اليومية', widths: [12, ...Array(15).fill(10), 12], rows, merges, freeze: 3 }]);
    return 'الشهر ' + ym + ' لحد ' + dmy(to);
  }

  // ---------- 4. الإلغاءات ----------
  // The order of Karim's cancellation file (12-05): APP, Hotline, Page, Talabat, WEB, Whatsapp.
  const PLATS = ['APP', 'Hotline', 'Page', 'Talabat', 'WEB', 'Whatsapp'];
  const REASONS = ['رفض من المطعم', 'تأخر في التوصيل', 'خطأ في الطلب', 'المنتج غير متوفر', 'إلغاء العميل', 'مشكلة في الدفع', 'مشكلة تقنية', 'جوده', 'أخرى'];
  const reasonOf = t => { const s = String(t || ''); return /[اٱإأ]نسكاب/.test(s) ? REASONS[7] : /رفض|مرفوض|reject/i.test(s) ? REASONS[0] : /تأخ|تاخ|late|delay/i.test(s) ? REASONS[1] : /خطأ|خطا|غلط|wrong/i.test(s) ? REASONS[2] : /متوفر|غير متاح|نواقص|نفذ|unavailable|out of stock/i.test(s) ? REASONS[3]
    : /العميل|customer/i.test(s) ? REASONS[4] : /دفع|payment|فيزا/i.test(s) ? REASONS[5] : /تقن|system|سيستم/i.test(s) ? REASONS[6] : /جود|quality|بارد/i.test(s) ? REASONS[7] : REASONS[8]; };
  async function cancels() {
    const range = '?from=' + state.day + '&to=' + state.to;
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
    const unknown = platforms.platformTotals.some(x => !branchOf(x.branch)) || det.some(x => x.branch === 'فرع غير معروف');
    const ratioBranches = unknown ? [...BRANCHES, { short: 'فرع غير معروف' }] : BRANCHES;
    const withoutOwner = platforms.list.filter(x => !x.owner).length;
    const coverage = 'إلغاءات المنصات: ' + platforms.list.length + ' · على المطعم: ' + det.filter(x => x.charged).length + ' · مسؤوليتها غير محددة: ' + withoutOwner;
    const sheets = [];
    const unavailable = '';
    const percent = (n, o) => o > 0 ? n / o : unavailable;
    const rateFormula = (numerator, denominator) => 'IFERROR(' + numerator + '/' + denominator + ',"' + unavailable + '")';
    sheets.push({ name: 'تفاصيل الإلغاءات', widths: [12, 10, 12, 12, 18, 16, 14, 28, 12], freeze: 2, merges: ['A1:I1'], heights: [36], rows: [[{ v: 'الالغاءات ' + label(), s: 'title', b: true, big: true }],
      ['التاريخ', 'الشهر', 'الفرع', 'منصة الطلب', 'منطقة الطلب', 'سبب الإلغاء', 'محمّل على المطعم؟', 'ملاحظات', 'اجمالي الاوردر'].map(H),
      ...det.map((x, i) => [{ v: x.day, t: 'date' }, F('IF(A' + (i + 3) + '="","",TEXT(A' + (i + 3) + ',"YYYY-MM"))', x.month), x.branch, x.platform, x.area || null, x.reason, x.charged ? 'نعم' : 'لا', x.raw, x.amount])] });
    // «نسبه الالغاءات» (Karim's file): branch, platform, all the cancellations (counted from the details), the platform's orders, the ratio.
    const ratio = [[{ v: 'اجمالي الالغاءات ' + label(), s: 'title', b: true, big: true }], ['الفرع', 'منصة الطلب', 'إجمالي الإلغاءات', 'اجمالي الاوردرات', 'نسبة الالغاءات'].map(H)];
    const rr = {};
    for (const p of PLATS) for (const b of ratioBranches) {
      const r = ratio.length + 1, nn = det.filter(x => x.branch === b.short && x.platform === p).length, totals = platforms.platformTotals.filter(x => shortBranch(x.branch) === b.short && x.platform === p);
      const o = totals.length ? sum(totals, x => x.orders) : null; rr[b.short + '|' + p] = { n: nn, o };
      ratio.push([b.short, p, F('COUNTIFS(' + DT + '!$C:$C,A' + r + ',' + DT + '!$D:$D,B' + r + ')', nn), o, F(rateFormula('C' + r, 'D' + r), percent(nn, o), { t: 'pct' })]);
    }
    const rl = ratio.length, allN = det.length, allO = sum(Object.values(rr), x => x.o);
    ratio.push([{ v: 'الإجمالي', s: 'sub', b: true }, null, F('SUM(C3:C' + rl + ')', allN, { s: 'sub', b: true }), F('SUM(D3:D' + rl + ')', allO, { s: 'sub', b: true }), F(rateFormula('C' + (rl + 1), 'D' + (rl + 1)), percent(allN, allO), { t: 'pct', s: 'sub', b: true })]);
    const totalRow = rl + 1;
    sheets.push({ name: 'نسبه الالغاءات', widths: [22, 16, 16, 18, 16], freeze: 2, merges: ['A1:E1'], heights: [36], rows: ratio });
    // «تحليل الأسباب»: each reason, how many, and how many the restaurant carries.
    const why = [[{ v: 'أسباب الإلغاء ' + label(), s: 'title', b: true, big: true }], ['سبب الإلغاء', 'إجمالي التكرار'].map(H)];
    REASONS.forEach((nm, i) => { const r = 3 + i; why.push([nm, F('COUNTIF(' + DT + '!$F:$F,A' + r + ')', det.filter(x => x.reason === nm).length)]); });
    why.push([{ v: 'الإجمالي', s: 'sub', b: true }, F('SUM(B3:B' + (2 + REASONS.length) + ')', det.length, { s: 'sub', b: true })]);
    sheets.push({ name: 'تحليل الأسباب', widths: [24, 16], freeze: 2, merges: ['A1:B1'], heights: [36], rows: why });
    // Talabat: each branch's rating and competitor's, and closing time (the last closure of the day).
    const close = [['التاريخ', 'الفرع', 'تقييم اليوم', 'تقييم المنافس اليوم', 'وقت الغلق'].map(H)], lastRow = {};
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
    // 12-16 (Karim: «زي ما بعتهالك… من غير اي زيادة»): only the day's own reading, a plain number; no «last reading» note, no «not available» text.
    const ratingValue = (actual, snapshot, day) => actual ?? (snapshot?.day === day ? snapshot.rate : null);
    const closeTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    for (const d of list) for (const b of BRANCHES) {
      const rt = sameDayRatings.get(d.day + '|' + b.short);
      const ours = rt?.rating == null ? latestAt(b, 'ours', d.day) : null;
      const rival = rt?.competitor == null ? latestAt(b, 'rival', d.day) : null;
      const at = Object.entries(d.closedAt || {}).filter(([nm]) => branchOf(nm) === b).map(([, v]) => v).sort((x, y) => x - y).pop();
      const tm = at ? closeTime.format(new Date(at)) : null;
      close.push([{ v: d.day, t: 'date' }, b.short, ratingValue(rt?.rating, ours, d.day), ratingValue(rt?.competitor, rival, d.day), tm ? { v: tm, t: 'time' } : null]);
      if (tm) lastRow[b.short] = { r: close.length, tm };
    }
    sheets.push({ name: 'وقت غلق طلبات والتقييم', widths: [12, 14, 25, 25, 12], freeze: 1, rows: close });
    // «الكومنتات والشكاوي»: the date, then Karim's columns.
    const manual = cs.entries || [], byId = new Map(manual.map(e => [e.id, e]));
    const online = (cs.platformFeedback || []).filter(e => String(e.comment || '').trim());
    const linked = new Set(online.map(e => e.followupId).filter(id => id != null));
    const ent = [...manual.filter(e => !linked.has(e.id)), ...online.map(e => {
      const followup = byId.get(e.followupId);
      const notes = [e.comment, followup?.comment].filter(Boolean);
      return { ...e, branch: e.branch || followup?.branch, comment: [...new Set(notes)].join('\n') };
    })];
    sheets.push({ name: 'الكومنتات والشكاوي', widths: [40, 12, 14, 26, 24, 10], rows: [[{ v: state.to, t: 'date', b: true }], ['الملاحظات', 'الفرع', 'اسم العميل', 'حل الشكوي', 'الشكوي', 'المنصه'].map(H),
      ...ent.map(e => [e.comment, shortBranch(e.branch), e.customer, e.action, e.complaint, e.platform])] });
    // «اجمالي»: the ratio by branch and platform, the rating, the closing time, the complaints, the orders.
    const T = Array.from({ length: 14 }, () => Array(16).fill(null)), put = (r, c, v) => { T[r - 1][c] = v; };
    const sumifs = (col, b, p) => 'SUMIFS(' + RT + '!$' + col + ':$' + col + ',' + RT + '!$A:$A,' + b + (p ? ',' + RT + '!$B:$B,' + p : '') + ')';
    put(1, 0, { v: 'نسبة الالغاءات', s: 'title', b: true }); put(2, 0, H(null)); PLATS.forEach((p, j) => put(2, 1 + j, H(p))); put(2, 7, H('Grand Total'));
    ratioBranches.forEach((b, i) => { const r = i === BRANCHES.length ? 7 : 3 + i; put(r, 0, { v: b.short, b: true });
      PLATS.forEach((p, j) => { const x = rr[b.short + '|' + p]; put(r, 1 + j, F(rateFormula(sumifs('C', '$A' + r, C(1 + j) + '$2'), sumifs('D', '$A' + r, C(1 + j) + '$2')), percent(x.n, x.o), { t: 'pct' })); });
      const nn = sum(PLATS, p => rr[b.short + '|' + p].n), o = sum(PLATS, p => rr[b.short + '|' + p].o);
      put(r, 7, F(rateFormula(sumifs('C', '$A' + r), sumifs('D', '$A' + r)), percent(nn, o), { t: 'pct', b: true })); });
    put(6, 0, { v: 'Grand Total', s: 'sub', b: true });
    PLATS.forEach((p, j) => { const nn = sum(ratioBranches, b => rr[b.short + '|' + p].n), o = sum(ratioBranches, b => rr[b.short + '|' + p].o);
      put(6, 1 + j, F(rateFormula('SUMIF(' + RT + '!$B:$B,' + C(1 + j) + '$2,' + RT + '!$C:$C)', 'SUMIF(' + RT + '!$B:$B,' + C(1 + j) + '$2,' + RT + '!$D:$D)'), percent(nn, o), { t: 'pct', s: 'sub', b: true })); });
    put(6, 7, F(RT + '!E' + totalRow, percent(allN, allO), { t: 'pct', s: 'sub', b: true }));
    put(3, 8, H(null)); put(3, 9, H('التقييم')); put(3, 10, H('تقييم المنافس')); put(3, 12, H(null)); put(3, 13, H('آخر وقت غلق بالفترة')); put(3, 14, H('الفرع')); put(3, 15, H('عدد الشكاوى'));
    const ratingCell = (b, row, column, side) => {
      const values = close.slice(1).filter(r => r[1] === b.short && typeof r[column] === 'number').map(r => r[column]);
      const fallback = ratingValue(null, latestAt(b, side, state.to), state.to) ?? '';
      const col = C(column);
      return F('IFERROR(AVERAGEIFS(' + CL + '!$' + col + ':$' + col + ',' + CL + '!$B:$B,I' + row + '),"' + fallback + '")',
        values.length ? sum(values, x => x) / values.length : fallback, { t: 'dec' });
    };
    BRANCHES.forEach((b, i) => { const r = 4 + i, L = lastRow[b.short];
      put(r, 8, { v: b.short, b: true }); put(r, 12, { v: b.short, b: true }); put(r, 14, { v: b.short, b: true });
      put(r, 9, ratingCell(b, r, 2, 'ours'));
      put(r, 10, ratingCell(b, r, 3, 'rival'));
      put(r, 13, L ? F('IF(' + CL + '!E' + L.r + '="","",' + CL + '!E' + L.r + ')', (+L.tm.slice(0, 2) * 60 + +L.tm.slice(3)) / 1440, { t: 'time' }) : null);
      put(r, 15, F('COUNTIFS(' + CM + '!$B:$B,O' + r + ',' + CM + '!$E:$E,"<>")', ent.filter(e => branchOf(e.branch) === b && e.complaint).length)); });
    put(7, 14, { v: 'Grand Total', s: 'sub', b: true });
    put(7, 15, F('COUNTA(' + CM + '!$E:$E)-1', ent.filter(e => e.complaint).length, { s: 'sub', b: true }));
    put(8, 7, { v: ' اجمالي الاوردرات', s: 'title', b: true }); put(9, 7, H(null)); PLATS.forEach((p, j) => put(9, 8 + j, H(p))); put(9, 14, H('Grand Total'));
    ratioBranches.forEach((b, i) => { const r = i === BRANCHES.length ? 14 : 10 + i; put(r, 7, { v: b.short, b: true });
      PLATS.forEach((p, j) => put(r, 8 + j, F(sumifs('D', '$H' + r, C(8 + j) + '$9'), rr[b.short + '|' + p].o)));
      put(r, 14, F('SUM(I' + r + ':N' + r + ')', sum(PLATS, p => rr[b.short + '|' + p].o), { b: true })); });
    put(13, 7, { v: 'Grand Total', s: 'sub', b: true });
    PLATS.forEach((p, j) => put(13, 8 + j, F('SUMIF(' + RT + '!$B:$B,' + C(8 + j) + '9,' + RT + '!$D:$D)', sum(ratioBranches, b => rr[b.short + '|' + p].o), { s: 'sub', b: true })));
    put(13, 14, F('SUM(I13:N13)', allO, { s: 'sub', b: true }));
    sheets.push({ name: 'اجمالي', widths: [16, 12, 12, 12, 12, 9, 9, 16, 12, 24, 24, 9, 12, 21, 11, 14], rows: T, merges: ['A1:H1', 'H8:O8'] });
    X().grid('الالغاءات ' + fileLabel(), sheets);
    const hasRating = close.slice(1).some(row => row[2] != null || row[3] != null);
    return [coverage, hasRating ? '' : 'لا توجد قراءة تقييم متاحة للفترة'].filter(Boolean).join(' · ');
  }

  // ---------- 5. خدمة العملاء (شيتين: طلبات والموقع) ----------
  async function customerService() {
    const cs = await api('/api/cs?from=' + state.day + '&to=' + state.to);
    const H = v => ({ v, s: 'head', b: true });
    // The stars per branch are counted from the list below (change a rating and the counts follow).
    // Karim 11-16 «التقييمات السلبيه الي من غير تعليق تدخل في العدد بس… الي يتكتب يبقي التعليقات السلبيه فقط»: the list holds
    // the negative ones with words (below 5, or a complaint typed); every rating is counted (the formula over the list plus
    // the ones not listed, so a line added or changed still counts).
    const sheetOf = (name, every) => {
      const listed = every.filter(e => (e.comment || e.complaint) && (e.complaint || e.rating == null || e.rating < 5)), quiet = every.filter(e => !listed.includes(e));
      const unknown = { short: 'فرع غير معروف' }, branch = e => branchOf(e.branch) || unknown;
      const branches = every.some(e => e.rating != null && branch(e) === unknown) ? [...BRANCHES, unknown] : BRANCHES;
      const start = branches.length + 3, list = listed, end = start + list.length + 300, rows = [[H(null), H(5), H(4), H(3), H(2), H(1), H('الإجمالي'), H('نسبة اقل من 5'), H('سئ ')]];
      branches.forEach((b, i) => { const r = 2 + i, l = every.filter(e => branch(e) === b), n = s => l.filter(e => e.rating === s).length, all = l.filter(e => e.rating != null).length;
        const qn = s => quiet.filter(e => branch(e) === b && e.rating === s).length;
        rows.push([{ v: b.short, b: true }, ...[5, 4, 3, 2, 1].map((s, j) => F('COUNTIFS($A$' + start + ':$A$' + end + ',$A' + r + ',$C$' + start + ':$C$' + end + ',' + X().col(1 + j) + '$1)' + (qn(s) ? '+' + qn(s) : ''), n(s))),
          F('SUM(B' + r + ':F' + r + ')', all), F('IFERROR(SUM(C' + r + ':F' + r + ')/G' + r + ',0)', div(all - n(5), all), { t: 'pct' }), F('IFERROR(F' + r + '/G' + r + ',0)', div(n(1), all), { t: 'pct' })]); });
      rows.push(['الفرع', 'الشكوى / تعليق العميل', 'التقييم', 'التاريخ', 'رقم الطلب', 'رقم العميل', 'هل تم الوصول للعميل؟', 'ما تم مع العميل / الإجراء'].map(H));
      for (const e of list) rows.push([branch(e).short, [e.complaint, e.comment].filter(Boolean).join(' — '), e.rating, { v: e.day, t: 'date' }, e.orderNo, e.phone, e.reached, e.action]);
      return { name, widths: [12, 44, 9, 12, 12, 14, 16, 30, 8], rows };
    };
    const sourced = cs.platformFeedback || [];
    const linked = new Set(sourced.map(e => e.followupId).filter(Boolean));
    const by = p => [...sourced.filter(e => e.platform === p),
      ...cs.entries.filter(e => e.platform === p && !linked.has(e.id) && (e.complaint || e.action || e.comment)).map(e => ({ ...e, rating: null }))];
    X().grid('خدمة العملاء ' + fileLabel(), [sheetOf('طلبات', by('طلبات')), sheetOf('الموقع', by('الموقع'))]);
    return by('طلبات').length + by('الموقع').length ? '' : 'مفيش تقييمات للفترة دي';
  }

  // ---------- 6. الجودة: شيت QA (تقييم QA، المعايير، النسبه، Dashboard) و«النسبه» لوحدها (الصورة) ----------
  const QA_HELP = ['تحية واضحة + اسم المكان + اسم الموظف + استعداد للخدمة', 'المنطقة، رقم الهاتف، الاسم، العنوان، رقم إضافي إن وجد', 'شرح الأصناف والبدائل والرد على الاستفسارات بدون لخبطة',
    'اقتراح مناسب بدون ضغط: كومبو، إضافة، صنف مكمل', 'الأصناف، الكميات، الملاحظات، السعر، الفرع/القناة، طريقة الدفع', 'هدوء، وضوح، احترام، عدم مقاطعة، تحكم في المكالمة',
    'احتواء العميل، اعتذار مناسب، تسجيل صحيح، تصعيد عند الحاجة', 'تأكيد الطلب/الخطوة التالية + سؤال عن أي استفسار + شكر العميل', 'عدم إعطاء وعود غلط، عدم تحويل العميل بدون داعي، الالتزام بالسكريبت',
    'عدم وجود سلوك أو مخالفة تؤثر على جودة المكالمة', null];
  const QA_NAMES = ['الافتتاح والترحيب', 'تأكيد بيانات العميل', 'معرفة المنتج والمنيو', 'البيع الإضافي والاقتراحات', 'دقة تسجيل الطلب', 'نبرة الصوت والاحتراف', 'التعامل مع الشكوى/الاعتراض', 'إنهاء المكالمة', 'الالتزام بالسياسات', 'الالتزام العام', 'احترافية المكالمة'];
  const GRADES = ['ممتاز', 'جيد جدًا', 'جيد', 'مقبول', 'ضعيف'];
  const qaData = async () => { const qa = await api('/api/qa?from=' + state.day + '&to=' + state.to); return { qa, list: [...qa.entries].sort((a, b) => a.day.localeCompare(b.day) || (a.time || '').localeCompare(b.time || '') || a.employee.localeCompare(b.employee, 'ar')) }; };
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

  const RUN = { callCenter, sales, qaDaily, bySource, cancels, customerService, quality };
  let opened = false;
  function render(setRange, today) {
    // The report of the day before by default (Karim: «لليوم الي قبله»), once per visit of the page.
    if (!opened && setRange && state.day === today && state.to === today) { opened = true; const y = new Date(Date.parse(today + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10); setRange(y, y); return; }
    opened = true;
    $('expPeriod').textContent = label();
    for (const b of document.querySelectorAll('[data-exp]')) b.onclick = async () => {
      const all = [...document.querySelectorAll('[data-exp]')]; all.forEach(x => { x.disabled = true; });
      say('جاري تجهيز «' + b.textContent + '»…');
      try { const note = await RUN[b.dataset.exp](); say('اتنزل «' + b.textContent + '» — ' + label() + (note ? ' · ' + note : '')); } catch (e) { say(''); showError(e); } finally { all.forEach(x => { x.disabled = false; }); }
    };
  }
  return { render, RUN, BRANCHES, branchOf };
};
