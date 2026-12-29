'use strict';
// مرصد الدهان — الجودة (Karim 11-16: the call center's own QA sheet): the form of the sheet (11 items out of 120), each
// employee's percent for the period, every evaluation (edit / delete), the calls the Marsad suggests, and the old sheet
// imported once from its Excel file.
window.MarsadQa = function MarsadQa(ctx) {
  const { api, h, $, table, pill, kpi, state, canWrite, isAdmin, showError, cairoToday } = ctx;
  let data = null, editing = null, prefill = null;
  const tone = p => p >= 90 ? 'ok' : p >= 70 ? 'warn' : 'bad';
  const pct = v => v == null ? '—' : (Math.round(v * 10) / 10) + '%';
  const t12 = v => v ? new Date(v).toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  const hm = v => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(v));
  const grade = p => p >= 90 ? 'ممتاز' : p >= 80 ? 'جيد جدًا' : p >= 70 ? 'جيد' : p >= 60 ? 'مقبول' : 'ضعيف';

  function form() {
    const box = $('qaForm'), e = editing || prefill || {};
    const f = (lab, el, cls) => h('label', { className: cls || '' }, h('span', { textContent: lab }), el);
    const day = h('input', { type: 'date', value: e.day || state.to, max: cairoToday() });
    const emp = h('select', {}, h('option', { value: '', textContent: 'اختار الموظف' }), ...data.employees.map(x => h('option', { value: x.id, textContent: x.name, selected: x.id === e.employeeId })));
    if (e.employeeId && !data.employees.some(x => x.id === e.employeeId)) emp.append(h('option', { value: e.employeeId, textContent: e.employee, selected: true }));
    const phone = h('input', { type: 'tel', value: e.phone || '', placeholder: 'رقم العميل' });
    const time = h('input', { type: 'time', value: e.time || '' });
    const type = h('select', {}, h('option', { value: '', textContent: 'نوع المكالمة' }), ...data.types.map(x => h('option', { value: x, textContent: x, selected: x === e.type })));
    const inputs = data.form.map((it, i) => h('input', { type: 'number', min: 0, max: it.max, step: 1, inputMode: 'numeric', value: e.scores ? e.scores[i] ?? '' : it.max }));
    const total = h('div', { className: 'qa-total' });
    const recalc = () => { let t = 0, ok = true; inputs.forEach((x, i) => { const v = x.value === '' ? NaN : Number(x.value); if (!(v >= 0 && v <= data.form[i].max)) ok = false; else t += v; x.parentNode.classList.toggle('low', Number(x.value) < data.form[i].max); });
      const p = Math.round(t / 120 * 1000) / 10; total.textContent = ok ? 'الإجمالي ' + t + ' من 120 — ' + p + '% — ' + grade(p) : 'كل بند من صفر لحد درجته'; };
    inputs.forEach(x => { x.oninput = recalc; x.onfocus = () => x.select(); });
    const notes = h('textarea', { rows: 2, placeholder: 'ملاحظات المقيم (الموظف بيشوفها في صفحته)', value: e.notes || '' });
    const save = h('button', { type: 'button', textContent: editing ? 'حفظ التعديل' : 'حفظ التقييم', onclick: async () => {
      const body = { id: editing?.id, day: day.value, employeeId: Number(emp.value), phone: phone.value, time: time.value, type: type.value, notes: notes.value, callKey: prefill?.callKey || null,
        scores: Object.fromEntries(data.form.map((it, i) => [it.key, inputs[i].value])) };
      try { const r = await api('/api/qa', { method: editing ? 'PUT' : 'POST', body }); $('qaMsg').textContent = 'اتحفظ: ' + r.total + ' من ' + r.max + ' — ' + r.pct + '% — ' + r.grade; editing = null; prefill = null; await render(); }
      catch (x) { showError(x); }
    } });
    const cancel = editing || prefill ? h('button', { type: 'button', className: 'ghost', textContent: 'إلغاء', onclick: () => { editing = null; prefill = null; form(); } }) : null;
    box.replaceChildren(h('div', { className: 'fgrid' }, f('اليوم', day), f('الموظف', emp), f('رقم المكالمة', phone), f('وقت المكالمة', time), f('نوع المكالمة', type)),
      h('div', { className: 'qa-items' }, ...data.form.map((it, i) => h('label', {}, h('span', { textContent: it.label + ' (' + it.max + ')' }), inputs[i]))),
      total, notes, h('div', { className: 'inline' }, save, cancel));
    recalc();
    $('qaFormPanel').hidden = !canWrite();
  }

  const callsBox = () => $('qaCalls').closest('details');
  let drawCalls = null, callsFor = '';
  callsBox().addEventListener('toggle', () => { if (callsBox().open) drawCalls?.(); });
  function suggest(list, people) {
    // Suggested calls of the week: «قيّم» fills the form.
    const box = $('qaCalls'); box.replaceChildren();
    const byEmp = new Map(); for (const c of list) (byEmp.get(c.employee) || byEmp.set(c.employee, []).get(c.employee)).push(c);
    if (!byEmp.size) box.append(h('p', { className: 'muted', textContent: 'مفيش مكالمات متسجلة للأسبوع ده لسه.' }));
    for (const [name, calls] of byEmp) {
      box.append(h('h3', { textContent: name + ' — ' + calls.filter(c => c.evaluated).length + ' من ' + calls.length + ' اتقيّمت', style: 'margin:12px 0 4px' }), (p => h('p', { className: 'muted', style: 'margin:0 0 4px', textContent: p ? 'متوسطه في الفترة ' + pct(p.pct) + ' من ' + p.n + ' تقييم' + (p.lost ? ' · بيخسر في: ' + p.lost : '') : 'مفيش تقييمات ليه في الفترة المختارة' }))(people.find(x => x.name === name)));
      for (const c of calls) box.append(h('div', { className: 'inline', style: 'gap:8px;padding:4px 0' }, h('span', { textContent: t12(c.at) }), window.MarsadPhone && c.phoneEnd ? window.MarsadPhone(c.phoneEnd) : h('span', { textContent: c.phoneEnd || '' }), h('span', { className: 'muted', textContent: Math.round(c.durationSeconds / 60) + ' د' }),
        ...c.flagLabels.map(f => pill(f, 'warn')), c.evaluated ? pill('اتقيّمت', 'ok') : null,
        canWrite() && !c.evaluated ? h('button', { type: 'button', className: 'ghost small', textContent: 'قيّم', onclick: () => { editing = null; prefill = { day: c.key.slice(0, 10), employeeId: c.employeeId, employee: name, time: hm(c.at), phone: c.phoneEnd || '', callKey: c.key }; form(); $('qaFormPanel').scrollIntoView({ behavior: 'smooth' }); } }) : null));
    }
  }

  // The evaluations first (a light read); the week's suggested calls (seven days of calls) only when their part is open (Karim 12-29).
  let turn = 0;
  async function render() {
    const mine = ++turn;
    try {
      const got = await api('/api/qa?calls=0&from=' + state.day + '&to=' + state.to);
      if (mine !== turn) return;   // another period was chosen meanwhile
      data = got;
      const list = data.entries, avg = l => l.length ? l.reduce((n, e) => n + e.pct, 0) / l.length : null;
      // The items each evaluation lost marks on, the heaviest first (share of the item's own marks).
      const lost = l => data.form.map((it, i) => ({ label: it.label, share: l.reduce((n, e) => n + (e.scores?.[i] == null ? 0 : it.max - e.scores[i]), 0) / (it.max * Math.max(1, l.length)) * 100 })).filter(x => x.share >= 1).sort((a, b) => b.share - a.share);
      const lostText = (l, n) => lost(l).slice(0, n).map(x => x.label + ' −' + Math.round(x.share) + '%').join('، ');
      const people = [...new Set(list.map(e => e.employee))].map(n => { const l = list.filter(e => e.employee === n); return { last: l[0], lost: lostText(l, 3), name: n, n: l.length, pct: avg(l), low: l.filter(e => e.pct < 70).length }; }).sort((a, b) => b.pct - a.pct);
      $('qaCards').replaceChildren(kpi('تقييمات', list.length, 'info'), kpi('متوسط الجودة', pct(avg(list)), avg(list) == null ? '' : avg(list) >= 90 ? 'good' : avg(list) >= 80 ? 'warn' : 'bad'),
        kpi('أقل من 70%', list.filter(e => e.pct < 70).length, list.some(e => e.pct < 70) ? 'bad' : 'good'), kpi('موظفين اتقيّموا', people.length, '', 'من ' + data.employees.length));
      form();
      table('qaPeople', [{ title: 'الموظف', get: x => x.name }, { title: 'التقييمات', get: x => x.n, type: 'number' }, { title: 'النسبة', get: x => x.pct, show: x => pill(pct(x.pct), tone(x.pct)), type: 'number' },
        { title: 'أقل من 70%', get: x => x.low, type: 'number', cls: x => x.low ? 'warn' : '' }, { title: 'أكتر بنود بيخسر فيها', get: x => x.lost || 'مفيش', cls: () => 'wrap' },
        { title: 'آخر تقييم', get: x => x.last?.pct ?? null, show: x => x.last ? pct(x.last.pct) + ' · ' + x.last.day : '—', type: 'number', cls: x => x.last && x.last.pct < x.pct - 5 ? 'bad' : '' }], people, { empty: 'مفيش تقييمات في الفترة دي' });
      table('qaEvals', [
        { title: 'اليوم', get: e => e.day }, { title: 'الموظف', get: e => e.employee }, { title: 'الرقم', get: e => e.phone || '—', show: e => window.MarsadPhone && e.phone ? window.MarsadPhone(e.phone) : e.phone || '—' }, { title: 'الوقت', get: e => e.time || '—' }, { title: 'النوع', get: e => e.type || '—' },
        { title: 'الدرجة', get: e => e.total, show: e => e.total + ' / ' + e.max, type: 'number' }, { title: 'النسبة', get: e => e.pct, show: e => pill(pct(e.pct) + ' ' + e.grade, tone(e.pct)), type: 'number' },
        { title: 'خسر في', get: e => lostText([e], 11) || 'ولا بند', cls: () => 'wrap' }, { title: 'ملاحظات', get: e => e.notes || '', cls: () => 'wrap' }, { title: 'المقيم', get: e => e.evaluator || '' }, { title: 'اتقيّم', get: e => e.at, show: e => e.at ? new Date(e.at).toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—' },
        // The recording is on Arabicss: its recordings page opened on this number (all dates), where the call's time and the player are.
        { title: 'التسجيل', get: () => '', show: e => { const d = String(e.phone || '').replace(/\D/g, ''); return data.recordingsRoot && d.length >= 7 ? h('a', { href: data.recordingsRoot + 'recordings.php?allnum=' + encodeURIComponent(d), target: '_blank', rel: 'noopener', textContent: 'اسمع التسجيل' }) : ''; } },
        { title: '', get: () => '', show: e => !canWrite() ? '' : h('span', { className: 'inline' },
          h('button', { type: 'button', className: 'ghost small', textContent: 'تعديل', onclick: () => { editing = e; prefill = null; form(); $('qaFormPanel').scrollIntoView({ behavior: 'smooth' }); } }),
          h('button', { type: 'button', className: 'ghost small', textContent: 'مسح', onclick: async () => { if (!confirm('مسح تقييم ' + e.employee + ' (' + e.day + ')؟')) return; try { await api('/api/qa', { method: 'DELETE', body: { id: e.id } }); await render(); } catch (x) { showError(x); } } })) }],
      list, { pageSize: 50, empty: 'مفيش تقييمات في الفترة دي' });
      $('qaWeek').textContent = '(أسبوع ' + data.week + ')';
      drawCalls = async () => {
        const shown = data.week + '|' + state.to; if (callsFor === shown) return; callsFor = shown;
        $('qaCalls').replaceChildren(h('p', { className: 'muted', textContent: 'بيحمّل…' }));
        try { const w = await api('/api/qa?from=' + state.to + '&to=' + state.to, { timeout: 60000 }); if (mine !== turn) return; suggest(w.calls, people); } catch (x) { callsFor = ''; $('qaCalls').replaceChildren(); showError(x); }
      };
      callsFor = ''; $('qaCalls').replaceChildren(); if (callsBox().open) drawCalls();
      $('qaImportPanel').hidden = !isAdmin();
    } catch (x) { showError(x); }
  }

  // The sheet «تقييم QA», sent by day so that a day is never cut between two parts.
  async function importSheet(file) {
    const msg = t => { $('qaImportMsg').textContent = t; };
    try {
      msg('بيقرا الملف…');
      const list = window.MarsadQaRows(await window.MarsadXlsxRead.rows(file, 'تقييم QA')).sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : a.row - b.row);
      if (!list.length) return msg('مالقيتش تقييمات في شيت «تقييم QA»');
      let added = 0, skipped = 0, bad = 0; const unmatched = new Map();
      for (let i = 0; i < list.length;) {
        let end = Math.min(i + 400, list.length);
        if (end < list.length) { let e = end; while (e > i && list[e].day === list[e - 1].day) e--; if (e > i) end = e; }
        msg('بينقل ' + end + ' من ' + list.length + '…');
        const r = await api('/api/qa/import', { method: 'POST', body: { rows: list.slice(i, end) }, timeout: 60000 });
        added += r.added; skipped += r.skipped; bad += r.bad || 0; for (const u of r.unmatched) unmatched.set(u.name, (unmatched.get(u.name) || 0) + u.n);
        i = end;
      }
      msg('اتنقل ' + added + ' تقييم' + (skipped ? ' (' + skipped + ' كانوا متنقلين قبل كده)' : '') + (bad ? ' · ' + bad + ' ماتنقلوش: درجة أكبر من حدها' : '') + (unmatched.size ? ' · أسامي مش موجودة في الموظفين (اتحفظت باسمها): ' + [...unmatched].map(([n, k]) => n + ' ' + k).join('، ') : ''));
      await render();
    } catch (x) { msg(''); showError(x); }
  }

  // Evaluations that went in twice, rows with no mark, and names not linked to an employee: read only when asked.
  async function review() {
    const box = $('qaReview');
    try {
      box.replaceChildren(h('p', { className: 'muted', textContent: 'بيراجع…' }));
      const d = await api('/api/qa/review', { timeout: 60000 }), parts = [];
      const group = (what, title, list, ask) => {
        parts.push(h('h3', { textContent: title + ': ' + list.length }));
        if (!list.length) return;
        const id = 'qaReview-' + what;
        parts.push(h('div', { id }), h('div', { className: 'inline' }, h('button', { type: 'button', className: 'danger', textContent: 'مسح ' + list.length, onclick: async () => {
          if (!confirm(ask)) return;
          try { const r = await api('/api/qa/clean', { method: 'POST', body: { what, count: list.length }, timeout: 60000 }); $('qaImportMsg').textContent = 'اتمسح ' + r.removed; await review(); await render(); } catch (x) { showError(x); }
        } })));
        later.push(() => table(id, [{ title: 'اليوم', get: e => e.day }, { title: 'الموظف', get: e => e.employee }, { title: 'الرقم', get: e => e.phone || '—' }, { title: 'الوقت', get: e => e.time || '—' }, { title: 'النسبة', get: e => e.pct, show: e => pct(e.pct), type: 'number' }, { title: 'ملاحظات', get: e => e.notes || '', cls: () => 'wrap' }], list, { pageSize: 10 }));
      };
      const later = [];
      group('duplicates', 'تقييمات متسجلة مرتين', d.duplicates, 'مسح ' + d.duplicates.length + ' نسخة مكررة؟ النسخة الأولى من كل تقييم بتفضل.');
      group('zeros', 'سطور صفر اتقرت بأعمدة غلط (من غير نوع ولا ملاحظات)', d.zeros, 'مسح ' + d.zeros.length + ' سطر صفر من غير نوع ولا ملاحظات؟ الأصفار اللي المقيم كاتبها بتفضل.');
      parts.push(h('h3', { textContent: 'أسامي من الشيت مش مربوطة بموظف: ' + d.names.length }));
      for (const n of d.names) {
        const pick = h('select', { ariaLabel: 'الموظف' }, h('option', { value: '', textContent: 'اختار الموظف' }), ...d.employees.map(e => h('option', { value: e.id, textContent: e.name })));
        parts.push(h('div', { className: 'inline', style: 'gap:8px;padding:4px 0' }, h('span', { textContent: n.name + ' — ' + n.n + ' تقييم · آخرهم ' + n.last }), pick, h('button', { type: 'button', className: 'ghost small', textContent: 'اربط', onclick: async () => {
          if (!pick.value || !confirm('ربط «' + n.name + '» بـ «' + pick.selectedOptions[0].textContent + '»؟')) return;
          try { const r = await api('/api/qa/name', { method: 'POST', body: { name: n.name, employeeId: Number(pick.value) } }); $('qaImportMsg').textContent = 'اتربط ' + r.linked + ' تقييم بـ ' + r.employee; await review(); await render(); } catch (x) { showError(x); }
        } })));
      }
      box.replaceChildren(...parts); for (const f of later) f();
    } catch (x) { box.replaceChildren(); showError(x); }
  }
  $('qaReviewBtn').onclick = review;
  $('qaFile').onchange = e => { const f = e.target.files?.[0]; if (f) importSheet(f); e.target.value = ''; };
  return { render };
};

// The rows of the QA sheet, by its header line. The first form had the number, the time and the type in columns of their
// own; since 2026-12 one column («بيانات المكالمه») holds the call type or the whole recording text (Number, Queue, Start…).
window.MarsadQaRows = rows => {
  const flat = v => String(v ?? '').replace(/\s+/g, ' ').trim();
  const head = rows.findIndex(r => r?.some(c => /^الافتتاح/.test(flat(c)))), titles = head < 0 ? [] : Array.from(rows[head], flat);
  const first = head < 0 ? 5 : titles.findIndex(c => /^الافتتاح/.test(c)), one = first === 3;
  const noteAt = titles.findIndex(c => /ملاحظات/.test(c)), notes = noteAt > first ? noteAt : one ? 17 : 20;
  const asDay = v => typeof v === 'number' ? new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5).toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null;
  const asTime = v => { if (typeof v === 'number') { const m = Math.round((v % 1) * 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); } const m = /(\d{1,2}):(\d{2})/.exec(String(v || '')); return m ? m[1].padStart(2, '0') + ':' + m[2] : null; };
  const call = v => {
    const t = String(v ?? ''), get = re => re.exec(t)?.[1]?.trim() || null, queue = get(/Queue:(.*)/), phone = get(/Number:\s*([+\d]+)/);
    if (!queue && !phone) return { phone: null, time: null, type: v };
    return { phone, time: asTime(get(/Start:\s*(\d{1,2}:\d{2})/)), type: /Compl/i.test(queue) ? 'شكوى' : /Follow/i.test(queue) ? 'استفسار' : /Order/i.test(queue) ? 'اوردر' : null };
  };
  return rows.map((r, i) => {
    const scores = Array.from({ length: 11 }, (_, k) => { const v = r[first + k]; return v === '' || v == null ? null : v; }), any = scores.some(v => v != null);
    // An item left empty in a scored row is a zero in the sheet's own total; the 11th is empty in the old form out of 100.
    return { row: i + 1, day: asDay(r[0]), name: r[1], ...(one ? call(r[2]) : { phone: r[2], time: asTime(r[3]), type: r[4] }), scores: scores.map((v, k) => v == null && any && k < 10 ? 0 : v), notes: r[notes], any };
  }).filter(x => x.day && x.name && x.any && !/^الافتتاح/.test(flat(x.scores[0]))).map(({ any, ...x }) => x);
};
