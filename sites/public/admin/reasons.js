'use strict';
// مرصد الدهان — أسباب المكالمات (Karim 12-05): the sheet the employees fill for every call (its reason, success, detail), imported
// once, and the team's old complaints sheet imported once. Both are read in the browser and sent in small parts (one part at a
// time, a short pause between parts, so the server is never loaded by them).
window.MarsadReasons = function MarsadReasons(ctx) {
  const { api, h, $, table, kpi, state, showError } = ctx;
  const pct = (n, t) => t ? Math.round(n / t * 1000) / 10 + '%' : '—';
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const asDay = v => typeof v === 'number' ? new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5).toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null;

  let renderToken = 0, detailToken = 0;
  const cairo = new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' });
  const number = new Intl.NumberFormat('ar-EG');

  function configureMissing(d, period) {
    const people = d.people.filter(x => x.missing);
    const select = $('reasonsMissingEmployee'), summary = $('reasonsMissingSummary');
    const open = $('reasonsMissingOpen'), pages = $('reasonsMissingPages'), box = $('reasonsMissingTable');
    const prev = $('reasonsMissingPrev'), next = $('reasonsMissingNext');
    const across = d.liveCoverage.calls
      ? 'إجمالي من غير سبب: ' + number.format(d.liveCoverage.missing) + ' من ' + number.format(d.liveCoverage.calls) + ' مكالمة خلصت (' + pct(d.liveCoverage.missing, d.liveCoverage.calls) + ')'
      : 'مفيش مكالمات مؤهلة للحساب في الفترة دي';
    select.replaceChildren(h('option', { value: '', textContent: 'كل الموظفين' }),
      ...people.map(x => h('option', { value: String(x.id), textContent: x.name + ' (' + number.format(x.missing) + ')' })));
    select.disabled = open.disabled = !d.liveCoverage.missing;
    summary.textContent = across;
    let cursors = [0], page = 0;
    const reset = () => { ++detailToken; cursors = [0]; page = 0; box.replaceChildren(); pages.hidden = true; };
    reset();
    select.onchange = () => {
      reset(); open.disabled = !d.liveCoverage.missing;
      const person = people.find(x => String(x.id) === select.value);
      summary.textContent = person ? person.name + ': ' + number.format(person.missing) + ' من ' + number.format(person.calls) + ' من غير سبب' : across;
    };
    async function load(target) {
      const request = ++detailToken;
      const employee = select.value;
      open.disabled = prev.disabled = next.disabled = true;
      try {
        const q = new URLSearchParams({ ...period, employee, cursor: String(cursors[target]) });
        const data = await api('/api/call-reasons/missing?' + q);
        if (request !== detailToken) return;
        page = target; cursors.length = page + 1;
        if (data.nextCursor != null) cursors.push(data.nextCursor);
        table('reasonsMissingTable', [
          { title: 'الموظف', get: x => x.name },
          { title: 'يوم التشغيل', get: x => x.day },
          { title: 'وقت انتهاء المكالمة (القاهرة)', get: x => x.endedAt, show: x => cairo.format(x.endedAt), type: 'datetime' },
          { title: 'المدة (ثانية)', get: x => x.seconds, type: 'number' },
          { title: 'التحويلة', get: x => x.extension },
          { title: 'رقم العميل', get: x => x.phoneEnd || null, show: x => window.MarsadPhone && x.phoneEnd ? window.MarsadPhone(x.phoneEnd) : x.phoneEnd || '—' },
        ], data.rows, { empty: 'مفيش مكالمات من غير سبب في الاختيار ده' });
        $('reasonsMissingPage').textContent = 'صفحة ' + number.format(page + 1);
        pages.hidden = page === 0 && data.nextCursor == null;
      } catch (x) { if (request === detailToken) showError(x); }
      finally {
        if (request === detailToken) {
          open.disabled = false; prev.disabled = page === 0; next.disabled = cursors[page + 1] == null;
        }
      }
    }
    open.onclick = () => load(0);
    prev.onclick = () => load(page - 1);
    next.onclick = () => load(page + 1);
  }

  async function render() {
    const request = ++renderToken, period = { from: state.day, to: state.to };
    ++detailToken;
    $('reasonsMissingEmployee').disabled = $('reasonsMissingOpen').disabled = true;
    $('reasonsMissingTable').replaceChildren();
    $('reasonsMissingPages').hidden = true;
    $('reasonsMissingSummary').textContent = 'جاري حساب المكالمات…';
    try {
      const d = await api('/api/call-reasons?' + new URLSearchParams(period));
      if (request !== renderToken) return;
      const orders = d.reasons.filter(r => r.reason === 'أوردر'), ordersN = orders.reduce((n, r) => n + r.n, 0), fail = d.total - ordersN;
      const by = new Map(); for (const r of d.reasons) { const x = by.get(r.reason) || { reason: r.reason, n: 0, ok: 0 }; x.n += r.n; x.ok += r.ok; by.set(r.reason, x); }
      $('reasonsCards').replaceChildren(kpi('مكالمات متسجلة', d.total, 'info'), kpi('أوردرات (من أسباب المكالمات)', ordersN, 'good', pct(ordersN, d.total) + ' من المكالمات'), kpi('من غير أوردر', fail, fail ? 'warn' : '', pct(fail, d.total)),
        kpi('الشيت اتنقل من/لحد', d.coverage.first ? d.coverage.first + ' → ' + d.coverage.last : 'لسه ما اتنقلش', d.coverage.first ? '' : 'warn', d.coverage.all ? d.coverage.all + ' سطر' : ''));
      table('reasonsTable', [{ title: 'السبب', get: x => x.reason }, { title: 'العدد', get: x => x.n, type: 'number' }, { title: 'النسبة', get: x => x.n / (d.total || 1), show: x => pct(x.n, d.total), type: 'number' }],
        [...by.values()].sort((a, b) => b.n - a.n), { empty: 'مفيش مكالمات متسجلة في الفترة دي' });
      // Karim 12-13 «إجمالي الأسباب مش مطابق لعدد المكالمات»: say where the difference is, number by number, instead of leaving two totals side by side.
      const lc = d.liveCoverage || { calls: 0, tagged: 0, missing: 0 }, orphan = Math.max(0, d.total - lc.tagged);
      $('reasonsReconcile').textContent = 'الحساب: المكالمات اللي خلصت ' + lc.calls + ' = اتسجل سببها ' + lc.tagged + ' + من غير سبب ' + lc.missing + '. وإجمالي الأسباب المتسجلة ' + d.total + ' = ' + lc.tagged + ' ليها مكالمة مطابقة'
        + (orphan ? ' + ' + orphan + ' مالهمش مكالمة مطابقة (منقولين من الشيت، أو اتسجلوا على يوم تاني).' : '، ومفيش أسباب من غير مكالمة.')
        + ' ملحوظة: «تم الرد» في لوحة اليوم بيعدّ كل رد من أرابيكس، وهنا بنعدّ بس المكالمات اللي ردّ عليها موظف معروف في مرصد ودامت ' + (d.minSeconds || 3) + ' ثواني أو أكتر. فأي فرق بين الرقمين هو مكالمات أقصر من كده أو من غير موظف مربوط.';
      const req = $('reasonsRequired'); req.checked = d.required !== false; req.disabled = !ctx.isAdmin?.();
      req.onchange = async () => { try { await api('/api/call-reasons/setting', { method: 'PUT', body: { required: req.checked } }); } catch (x) { req.checked = !req.checked; showError(x); } };
      table('reasonsPeople', [{ title: 'الموظف', get: x => x.name }, { title: 'مكالمات خلصت', get: x => x.calls, type: 'number' }, { title: 'اتسجل سببها', get: x => x.tagged, type: 'number' },
        { title: 'من غير سبب', get: x => x.missing, type: 'number', cls: x => x.missing ? 'warn' : '' },
        { title: 'نسبة التسجيل', get: x => x.tagged / (x.calls || 1), show: x => pct(x.tagged, x.calls), type: 'number', cls: x => x.calls && x.tagged / x.calls < 0.9 ? 'warn' : '' },
        { title: 'أوردرات', get: x => x.orders, type: 'number' }, { title: 'من المسجل', get: x => x.tagged ? x.orders / x.tagged : 0, show: x => pct(x.orders, x.tagged), type: 'number' },
        { title: 'رقم خطأ', get: x => x.wrong, type: 'number' }, { title: 'أوت زون', get: x => x.zone, type: 'number' }], d.people, { empty: 'مفيش مكالمات مؤهلة للموظفين في الفترة دي' });
      configureMissing(d, period);
      table('reasonsBranches', [{ title: 'الفرع', get: x => x.branch || '—' }, { title: 'أوردرات', get: x => x.n, type: 'number' }], orders.filter(r => r.branch).sort((a, b) => b.n - a.n), { empty: 'مفيش' });
      table('reasonsZones', [{ title: 'المنطقة (برة النطاق)', get: x => x.area }, { title: 'عدد المكالمات', get: x => x.n, type: 'number' }], d.zones, { empty: 'مفيش' });
    } catch (x) { if (request === renderToken) { $('reasonsMissingSummary').textContent = 'تعذّر تحميل العدد'; showError(x); } }
  }

  const sendAll = async (url, list, size, msg) => {
    let added = 0, skipped = 0, bad = 0, extra = {};
    for (let i = 0; i < list.length; i += size) {
      msg('بينقل ' + Math.min(i + size, list.length) + ' من ' + list.length + '…');
      const r = await api(url, { method: 'POST', body: { rows: list.slice(i, i + size) }, timeout: 60000 });
      added += r.added; skipped += r.skipped || 0; bad += r.bad || 0; for (const k of ['cancellations', 'complaintsAdded', 'complaintsSkipped', 'surveysAdded', 'surveysSkipped']) if (r[k] != null) extra[k] = (extra[k] || 0) + r[k];
      await pause(400);
    }
    return { added, skipped, bad, ...extra };
  };

  // «سجل المكالمات»: date, time, then 1–4 cells (status, reason, detail; the phone sometimes sits among them). A blank date means the previous row's day.
  async function importCalls(file) {
    const msg = t => { $('reasonsImportMsg').textContent = t; };
    try {
      msg('بيقرا الملف (ممكن ياخد دقيقة)…');
      const rows = await window.MarsadXlsxRead.rows(file, 'سجل المكالمات');
      let day = null; const seen = new Map(), list = [];
      for (const r of rows) {
        const d = asDay(r[0]); if (d) day = d;
        const cells = [r[2], r[3], r[4], r[5]];
        if (!day || !cells.some(v => v !== '' && v != null) || String(r[1] ?? '') === 'الوقت') continue;
        const k = day + '|' + r[1] + '|' + cells.join('|'), n = seen.get(k) || 0; seen.set(k, n + 1);
        list.push({ day, time: r[1], n, cells });
      }
      if (!list.length) return msg('مالقيتش مكالمات في شيت «سجل المكالمات»');
      const r = await sendAll('/api/call-reasons/import', list, 400, msg);
      msg('اتنقل ' + r.added + ' مكالمة' + (r.skipped ? ' (' + r.skipped + ' كانوا متنقلين قبل كده)' : '') + (r.bad ? ' · ' + r.bad + ' سطر مش مفهوم اتسابوا' : ''));
      await render();
    } catch (x) { msg(''); showError(x); }
  }

  // Customer service's sheet: its page is found by its columns whatever its name, and what was found is shown before anything is saved.
  async function importComplaints(file) {
    const msg = t => { $('csImportMsg').textContent = t; };
    try {
      msg('بيقرا الملف…');
      const { name, list, undated, feedback, feedbackName, feedbackUndated } = window.MarsadComplaintsSheet.read(await window.MarsadXlsxRead.all(file));
      const all = [...list, ...feedback], noDate = undated + feedbackUndated;
      if (!all.length) return msg(noDate ? 'لقيت ' + noDate + ' سطر من غير تاريخ' : 'مالقيتش في الملف شكاوى أو نتائج استبيان خدمة العملاء');
      const days = all.map(x => x.day).sort(), rated = feedback.filter(x => x.rating != null).length;
      const fromSheets = feedbackName && feedbackName !== name ? ' + «' + feedbackName + '»' : '';
      if (!confirm('صفحة «' + name + '»' + fromSheets + ': ' + list.length + ' شكوى و' + feedback.length + ' نتيجة استبيان، من ' + days[0] + ' لـ ' + days.at(-1) +
        (feedback.length ? '\n' + rated + ' تقييم بنجوم، و' + (feedback.length - rated) + ' من غير درجة مسجلة' : '') + (noDate ? '\n' + noDate + ' سطر من غير تاريخ هيتسابوا' : '') + '\n\nأنقلهم؟')) return msg('');
      const r = await sendAll('/api/cs/import', all, 250, msg);
      msg('اتنقل ' + (r.complaintsAdded ?? r.added) + ' شكوى و' + (r.surveysAdded || 0) + ' نتيجة استبيان' +
        (r.complaintsSkipped || r.surveysSkipped ? ' (' + (r.complaintsSkipped || 0) + ' شكوى و' + (r.surveysSkipped || 0) + ' استبيان كانوا متسجلين قبل كده)' : '') +
        (r.cancellations ? ' · ' + r.cancellations + ' إلغاء اتسابوا (الإلغاءات من البورتال)' : '') + (r.bad ? ' · ' + r.bad + ' سطر مش مفهوم اتسابوا' : ''));
      if (r.added && state.view === 'cs') await ctx.refreshCs?.();
    } catch (x) { msg(''); showError(x); }
  }
  $('reasonsFile').onchange = e => { const f = e.target.files?.[0]; if (f) importCalls(f); e.target.value = ''; };
  $('csImportFile').onchange = e => { const f = e.target.files?.[0]; if (f) importComplaints(f); e.target.value = ''; };
  return { render };
};
