'use strict';
// مرصد الدهان — أسباب المكالمات (Karim 12-05): the sheet the employees fill for every call (its reason, success, detail), imported
// once, and the team's old complaints sheet imported once. Both are read in the browser and sent in small parts (one part at a
// time, a short pause between parts, so the server is never loaded by them).
window.MarsadReasons = function MarsadReasons(ctx) {
  const { api, h, $, table, kpi, state, showError } = ctx;
  const pct = (n, t) => t ? Math.round(n / t * 1000) / 10 + '%' : '—';
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const asDay = v => typeof v === 'number' ? new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5).toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null;

  async function render() {
    try {
      const d = await api('/api/call-reasons?from=' + state.day + '&to=' + state.to);
      const orders = d.reasons.filter(r => r.reason === 'أوردر'), ordersN = orders.reduce((n, r) => n + r.n, 0), fail = d.total - ordersN;
      const by = new Map(); for (const r of d.reasons) { const x = by.get(r.reason) || { reason: r.reason, n: 0, ok: 0 }; x.n += r.n; x.ok += r.ok; by.set(r.reason, x); }
      $('reasonsCards').replaceChildren(kpi('مكالمات متسجلة', d.total, 'info'), kpi('أوردرات', ordersN, 'good', pct(ordersN, d.total) + ' من المكالمات'), kpi('من غير أوردر', fail, fail ? 'warn' : '', pct(fail, d.total)),
        kpi('الشيت اتنقل من/لحد', d.coverage.first ? d.coverage.first + ' → ' + d.coverage.last : 'لسه ما اتنقلش', d.coverage.first ? '' : 'warn', d.coverage.all ? d.coverage.all + ' سطر' : ''));
      table('reasonsTable', [{ title: 'السبب', get: x => x.reason }, { title: 'العدد', get: x => x.n, type: 'number' }, { title: 'النسبة', get: x => x.n / (d.total || 1), show: x => pct(x.n, d.total), type: 'number' }],
        [...by.values()].sort((a, b) => b.n - a.n), { empty: 'مفيش مكالمات متسجلة في الفترة دي' });
      const req = $('reasonsRequired'); req.checked = d.required !== false; req.disabled = !ctx.isAdmin?.();
      req.onchange = async () => { try { await api('/api/call-reasons/setting', { method: 'PUT', body: { required: req.checked } }); } catch (x) { req.checked = !req.checked; showError(x); } };
      table('reasonsPeople', [{ title: 'الموظف', get: x => x.name }, { title: 'مكالمات خلصت', get: x => x.calls, type: 'number' }, { title: 'اتسجل سببها', get: x => x.tagged, type: 'number' },
        { title: 'نسبة التسجيل', get: x => x.tagged / (x.calls || 1), show: x => pct(x.tagged, x.calls), type: 'number', cls: x => x.calls && x.tagged / x.calls < 0.9 ? 'warn' : '' },
        { title: 'أوردرات', get: x => x.orders, type: 'number' }, { title: 'من المسجل', get: x => x.tagged ? x.orders / x.tagged : 0, show: x => pct(x.orders, x.tagged), type: 'number' },
        { title: 'رقم خطأ', get: x => x.wrong, type: 'number' }, { title: 'أوت زون', get: x => x.zone, type: 'number' }], d.people, { empty: 'لسه مفيش تسجيل من الموظفين' });
      table('reasonsBranches', [{ title: 'الفرع', get: x => x.branch || '—' }, { title: 'أوردرات', get: x => x.n, type: 'number' }], orders.filter(r => r.branch).sort((a, b) => b.n - a.n), { empty: 'مفيش' });
      table('reasonsZones', [{ title: 'المنطقة (برة النطاق)', get: x => x.area }, { title: 'عدد المكالمات', get: x => x.n, type: 'number' }], d.zones, { empty: 'مفيش' });
    } catch (x) { showError(x); }
  }

  const sendAll = async (url, list, size, msg) => {
    let added = 0, skipped = 0, bad = 0, extra = {};
    for (let i = 0; i < list.length; i += size) {
      msg('بينقل ' + Math.min(i + size, list.length) + ' من ' + list.length + '…');
      const r = await api(url, { method: 'POST', body: { rows: list.slice(i, i + size) }, timeout: 60000 });
      added += r.added; skipped += r.skipped || 0; bad += r.bad || 0; if (r.cancellations) extra.cancellations = (extra.cancellations || 0) + r.cancellations;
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

  // The complaints sheet «COMPLAINS»: A action, B complaint, E type, F platform, G branch, H customer, I date.
  async function importComplaints(file) {
    const msg = t => { $('csImportMsg').textContent = t; };
    try {
      msg('بيقرا الملف…');
      const rows = await window.MarsadXlsxRead.rows(file, 'COMPLAINS');
      const list = rows.map(r => ({ day: asDay(r[8]), action: r[0], complaint: r[1], type: r[4], platform: r[5], branch: r[6], customer: r[7] })).filter(x => x.day && String(x.complaint || '').trim());
      if (!list.length) return msg('مالقيتش شكاوى في شيت COMPLAINS');
      const r = await sendAll('/api/cs/import', list, 250, msg);
      msg('اتنقل ' + r.added + ' شكوى' + (r.skipped ? ' (' + r.skipped + ' كانوا متنقلين قبل كده)' : '') + (r.cancellations ? ' · ' + r.cancellations + ' إلغاء اتسابوا (الإلغاءات من البورتال)' : '') + (r.bad ? ' · ' + r.bad + ' سطر مش مفهوم اتسابوا' : ''));
    } catch (x) { msg(''); showError(x); }
  }
  $('reasonsFile').onchange = e => { const f = e.target.files?.[0]; if (f) importCalls(f); e.target.value = ''; };
  $('csImportFile').onchange = e => { const f = e.target.files?.[0]; if (f) importComplaints(f); e.target.value = ''; };
  return { render };
};
