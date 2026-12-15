'use strict';
// مرصد الدهان — استيراد جدول المواعيد وتقرير البصمة من Excel (Karim 12-15 «لو الادخال ما تمش علي المرصد»).
// الملف بيتقري في المتصفح، وبيتعرضلك اللي هيتحفظ (مين اتطابق ومين لأ) وبعدها تأكد الحفظ. الأسماء اللي ما اتطابقتش مش بتتخمّن:
// تختارلها موظف أو تسيبها.
window.MarsadImports = function MarsadImports(ctx) {
  const { api, h, $, state, loadEmployees, cairoToday, showError } = ctx;
  const AR = '٠١٢٣٤٥٦٧٨٩';
  const digits = s => String(s ?? '').replace(/[٠-٩]/g, d => AR.indexOf(d));
  const norm = s => digits(s).replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
  const pad = n => String(n).padStart(2, '0');
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const weekStart = d => { const wd = new Date(d + 'T12:00:00Z').getUTCDay(); return addDays(d, -((wd + 1) % 7)); };   // weeks start on Saturday
  const WD = [['السبت', 'sat'], ['الاحد', 'sun'], ['الاثنين|الاتنين', 'mon'], ['الثلاثاء|التلات', 'tue'], ['الاربعاء|الاربع', 'wed'], ['الخميس', 'thu'], ['الجمعه|الجمعة', 'fri']];
  const weekdayOf = v => { const t = norm(v); if (!t || t.length > 14) return -1; return WD.findIndex(([ar, en]) => new RegExp('^(' + ar + '|' + en + ')').test(t)); };

  // ---------- values ----------
  function dateOf(v) {
    if (typeof v === 'number') return v > 30000 && v < 70000 ? new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5).toISOString().slice(0, 10) : null;
    const t = digits(v).trim(); let m;
    if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t))) return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
    if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(t))) return m[3] + '-' + pad(m[2]) + '-' + pad(m[1]);   // day first
    return null;
  }
  const clock = (h24, mi, ap) => { let hh = +h24; if (/^(م|pm)$/i.test(ap || '') && hh < 12) hh += 12; if (/^(ص|am)$/i.test(ap || '') && hh === 12) hh = 0; return hh * 60 + +mi; };
  function minutesOf(v) {
    if (typeof v === 'number') { const f = v - Math.floor(v); return v < 1 || f > 0 ? Math.round(f * 1440) % 1440 : null; }
    const m = /(\d{1,2}):(\d{2})(?::\d{2})?\s*(ص|م|am|pm)?/i.exec(digits(v)); return m ? clock(m[1], m[2], m[3]) : null;
  }
  // A cell that holds a date and a time (or a number with both).
  function stampOf(v) {
    const d = dateOf(typeof v === 'number' ? Math.floor(v) : v), m = minutesOf(v);
    return d && m != null && (typeof v !== 'number' || v % 1) ? { day: d, min: m } : null;
  }
  const hhmm = m => pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60);
  const EARLY_IN = 4 * 60;   // an «in» punch from 04:00 is that calendar day's shift (someone coming a few minutes before 09:00); earlier belongs to the night before
  const businessOf = (day, min) => min < 9 * 60 ? addDays(day, -1) : day;   // before 09:00 belongs to the previous working day
  // The shift text the roster page already accepts: 16-24, 9:30 - 17, إجازة.
  function shiftOf(v) {
    const t = digits(v).trim();
    if (!t) return null;
    if (/^(اجازه|إجازة|اجازة|off|x|-)$/i.test(t)) return { off: true };
    const m = t.match(/^(\d{1,2}(?::\d{2})?)\s*[-–لـ]+\s*(\d{1,2}(?::\d{2})?)$/);
    if (m) return { start: m[1], end: m[2] };
    const one = t.match(/^(\d{1,2})(?:[.:](\d{2}))?\s*(am|pm|ص|م)$/i);   // «12.00PM»: the start only, the end comes from the shift length typed on the page
    return one ? { start: hhmm(clock(one[1], one[2] || 0, one[3])), startOnly: true } : undefined;
  }

  // ---------- file → rows ----------
  async function readRows(file) {
    if (/\.(csv|txt|tsv)$/i.test(file.name)) {
      const text = (await file.text()).replace(/^﻿/, ''), sep = text.split('\n', 1)[0].includes('\t') ? '\t' : text.split('\n', 1)[0].includes(';') ? ';' : ',';
      return text.split(/\r?\n/).filter(l => l.trim()).map(l => { const out = []; let cur = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; });
    }
    if (/\.xls$/i.test(file.name)) return window.MarsadXlsRead.rows(file);
    return window.MarsadXlsxRead.rows(file);
  }

  // ---------- people ----------
  function matcher() {
    const byName = new Map(), byCode = new Map();
    for (const e of state.employees) { byName.set(norm(e.name), e); byCode.set(String(e.employeeCode).trim().toLowerCase(), e); }
    return (name, code) => (code != null && byCode.get(String(code).trim().toLowerCase())) || byName.get(norm(name)) || null;
  }

  // ---------- roster ----------
  function parseRoster(rows, weekFrom) {
    // Grid: a header row with dates (or weekday names), one employee per row, a shift in each cell.
    const top = rows.slice(0, 15), isDates = r => r.filter(c => dateOf(c)).length >= 3, isDays = r => r.filter(c => weekdayOf(c) >= 0).length >= 3;
    const hdr = top.some(isDates) ? top.findIndex(isDates) : top.findIndex(isDays);   // dates win over weekday names when a sheet has both
    if (hdr >= 0) {
      const head = rows[hdr], dated = isDates(head);
      const cols = head.map((c, i) => { const d = dated ? dateOf(c) : (weekdayOf(c) >= 0 ? addDays(weekFrom, weekdayOf(c)) : null); return d ? { i, day: d } : null; }).filter(Boolean);
      let nameCol = head.findIndex(c => /اسم|الموظف|name|employee/i.test(String(c)));
      if (nameCol < 0) {   // no «name» header: the column before the dates with the most different names (a role column repeats itself)
        const firstDate = cols[0].i; let best = -1;
        for (let c = 0; c < firstDate; c++) { const n = new Set(rows.slice(hdr + 1).map(r => norm(r[c])).filter(x => x && !dateOf(x) && !shiftOf(x))).size; if (n > best) { best = n; nameCol = c; } }
        if (nameCol < 0) nameCol = 0;
      }
      const out = [], bad = [];
      for (const r of rows.slice(hdr + 1)) {
        const name = String(r[nameCol] ?? '').trim(); if (!name || name[0] === '#' || isDates(r) || isDays(r)) continue;   // header leftovers are not people
        for (const c of cols) {
          const raw = r[c.i]; if (raw == null || String(raw).trim() === '') continue;
          const s = shiftOf(raw); if (s === undefined) { bad.push(name + ' ' + c.day + ': ' + raw); continue; }
          if (s) out.push({ name, day: c.day, ...s });
        }
      }
      return { layout: dated ? 'جدول بالتواريخ' : 'جدول بأيام الأسبوع من ' + weekFrom, cells: out, bad, weekdays: !dated };
    }
    // List: name / date / from / to.
    const hrow = rows.slice(0, 10).findIndex(r => r.some(c => /اسم|الموظف|name|employee/i.test(String(c))) && r.some(c => /تاريخ|date|يوم/i.test(String(c))));
    if (hrow >= 0) {
      const H = rows[hrow], at = re => H.findIndex(c => re.test(String(c)));
      const n = at(/اسم|الموظف|name|employee/i), d = at(/تاريخ|date|يوم/i), a = at(/بداي|من|start|from|دخول|حضور/i), b = at(/نهاي|الي|إلى|end|to|خروج|انصراف/i), off = at(/اجاز|off/i);
      if (n >= 0 && d >= 0 && a >= 0 && b >= 0) {
        const out = [], bad = [];
        for (const r of rows.slice(hrow + 1)) {
          const name = String(r[n] ?? '').trim(), day = dateOf(r[d]); if (!name || !day) continue;
          if (off >= 0 && /اجاز|off|نعم|yes|1/i.test(String(r[off] ?? ''))) { out.push({ name, day, off: true }); continue; }
          const x = minutesOf(r[a]), y = minutesOf(r[b]);
          if (x == null || y == null) { bad.push(name + ' ' + day); continue; }
          out.push({ name, day, start: hhmm(x), end: hhmm(y) });
        }
        return { layout: 'قايمة (اسم، تاريخ، من، إلى)', cells: out, bad };
      }
    }
    return null;
  }

  // ---------- fingerprint ----------
  function parsePunches(rows) {
    const hdr = rows.slice(0, 15).findIndex(r => r.filter(c => dateOf(c)).length >= 2);
    const days = new Map();   // person key → day → [minute stamps as {day,min}]
    const add = (p, st, kind) => { const bd = kind === 'in' && st.min >= EARLY_IN ? st.day : businessOf(st.day, st.min); st.kind = kind;
      const key = p.name + '\u0001' + (p.code ?? ''); const m = days.get(key) || days.set(key, { name: p.name, code: p.code, days: new Map() }).get(key); (m.days.get(bd) || m.days.set(bd, []).get(bd)).push(st); };
    const ts = st => Date.parse(st.day + 'T00:00:00Z') + st.min * 60000;
    let layout = '';
    if (hdr >= 0) {
      // Matrix: a person per row, a date per column, the day's times in the cell («12:30 - 19:00» or two lines).
      layout = 'جدول بالتواريخ (أوقات البصمة في الخانة)';
      const head = rows[hdr], cols = head.map((c, i) => ({ i, day: dateOf(c) })).filter(c => c.day);
      let nameCol = head.findIndex(c => /اسم|الموظف|name|employee/i.test(String(c))); if (nameCol < 0) nameCol = 0;
      const codeCol = head.findIndex(c => /كود|code|رقم الموظف|id/i.test(String(c)));
      for (const r of rows.slice(hdr + 1)) {
        const name = String(r[nameCol] ?? '').trim(); if (!name) continue;
        for (const c of cols) { const mins = [...digits(r[c.i] ?? '').matchAll(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(ص|م|am|pm)?/gi)].map(m => clock(m[1], m[2], m[3])); for (const m of mins) add({ name, code: codeCol >= 0 ? r[codeCol] : null }, { day: c.day, min: m }); }
      }
    } else {
      const hrow = rows.slice(0, 15).findIndex(r => r.some(c => /اسم|الموظف|name|employee|كود|code/i.test(String(c))));
      if (hrow < 0) return null;
      const H = rows[hrow], at = re => H.findIndex(c => re.test(String(c)));
      const n = at(/اسم|الموظف|name|employee/i), k = at(/كود|code|رقم الموظف|^id$|^no\.?$/i), stc = at(/status|حاله|حالة|نوع البصمه|نوع البصمة/i), d = at(/تاريخ|date|يوم/i);
      const inn = at(/دخول|حضور|check.?in|\bin\b|بدايه|بداية/i), out = at(/خروج|انصراف|check.?out|\bout\b|نهايه|نهاية/i), tm = at(/وقت|time|توقيت|بصمه|بصمة|datetime/i);
      if (n < 0 && k < 0) return null;
      const who = r => ({ name: String(r[n >= 0 ? n : k] ?? '').trim(), code: k >= 0 ? r[k] : null });
      if (d >= 0 && inn >= 0 && out >= 0) {
        // One row per day: in and out columns.
        layout = 'صف لكل يوم (دخول وخروج)';
        for (const r of rows.slice(hrow + 1)) {
          const p = who(r), day = dateOf(r[d]); if (!p.name || !day) continue;
          const a = minutesOf(r[inn]), b = minutesOf(r[out]);
          if (a != null) add(p, { day, min: a });
          if (b != null) add(p, { day: b < (a ?? 0) ? addDays(day, 1) : day, min: b });
        }
      } else if (tm >= 0 || d >= 0) {
        // A row per punch: one date-time column, or a date column and a time column.
        layout = 'صف لكل بصمة';
        for (const r of rows.slice(hrow + 1)) {
          const p = who(r); if (!p.name) continue;
          const sv = stc >= 0 ? String(r[stc] ?? '') : '', kind = !sv ? undefined : /out|خروج|انصراف/i.test(sv) ? 'out' : /in|دخول|حضور/i.test(sv) ? 'in' : undefined;
          const st = stampOf(r[tm >= 0 ? tm : d]) || (d >= 0 && dateOf(r[d]) && (tm >= 0 ? minutesOf(r[tm]) : null) != null ? { day: dateOf(r[d]), min: minutesOf(r[tm]) } : null);
          if (st) add(p, st, kind);
        }
      } else return null;
    }
    const list = [], bad = [];
    for (const p of days.values()) for (const [bd, sts] of p.days) {
      sts.sort((a, b) => ts(a) - ts(b));
      let first = sts[0], last = sts.length > 1 ? sts[sts.length - 1] : null;
      if (sts.some(x => x.kind)) {   // the device says which punch is «in» and which is «out»: use that, not the order
        const ins = sts.filter(x => x.kind === 'in'), outs = sts.filter(x => x.kind === 'out');
        if (!ins.length) { bad.push(p.name + ' ' + bd + ' (بصمة خروج من غير دخول)'); continue; }
        first = ins[0]; last = outs.filter(x => ts(x) > ts(first)).pop() || null;
      }
      list.push({ name: p.name, code: p.code, day: bd, in: first.day + ' ' + hhmm(first.min), out: last ? last.day + ' ' + hhmm(last.min) : null, punches: sts.length });
    }
    return { layout, rows: list, bad };
  }

  // ---------- panels ----------
  function panel({ title, help, run, save, summarize }) {
    const file = h('input', { type: 'file', accept: '.xlsx,.xls,.csv,.txt,.tsv' }), note = h('p', { className: 'muted', role: 'status' }), box = h('div'), go = h('button', { type: 'button', textContent: 'حفظ', hidden: true });
    let result = null, picks = new Map();
    const MAPKEY = 'marsadImportNames', saved = () => { try { return JSON.parse(localStorage.getItem(MAPKEY) || '{}'); } catch { return {}; } };   // the choices made before on this browser (never guessed)
    const extra = run.extra ? run.extra() : null;
    const read = async () => {
      note.textContent = ''; box.replaceChildren(); go.hidden = true; result = null; picks = new Map();
      if (!file.files[0]) return;
      try {
        await loadEmployees();
        const rows = await readRows(file.files[0]);
        result = run(rows, extra?.value);
        if (!result) { note.textContent = 'مقدرتش أفهم شكل الملف. ابعتلي نسخة منه وأظبط القراءة على شكله.'; box.replaceChildren(h('pre', { textContent: rows.slice(0, 6).map(r => r.join(' | ')).join('\n') })); return; }
        const find = matcher(), unmatched = new Map();
        for (const x of result.items) { const e = find(x.name, x.code); if (e) { x.employeeId = e.id; x.matched = true; } else unmatched.set(x.name, (unmatched.get(x.name) || 0) + 1); }
        const lines = [h('p', { textContent: 'الشكل اللي اتعرف عليه: ' + result.layout })];
        if (unmatched.size) {
          lines.push(h('p', { textContent: 'أسماء ما اتطابقتش مع موظفين في المرصد — اختار الموظف أو سيبها وهتتخطى:' }));
          for (const [name, n] of unmatched) {
            const sel = h('select', {}, h('option', { value: '', textContent: 'تخطي' }), ...state.employees.filter(e => e.active).map(e => h('option', { value: e.id, textContent: e.name })));
            const before = saved()[norm(name)]; if (before && state.employees.some(e => e.id === before && e.active)) { sel.value = before; picks.set(name, before); }
            sel.onchange = () => { picks.set(name, Number(sel.value) || null); try { const m = saved(); if (sel.value) m[norm(name)] = Number(sel.value); else delete m[norm(name)]; localStorage.setItem(MAPKEY, JSON.stringify(m)); } catch {} refresh(); };
            lines.push(h('div', { className: 'inline' }, h('span', { textContent: name + ' (' + n + ')' }), sel));
          }
        }
        const refresh = () => {
          for (const x of result.items) if (!x.matched) x.employeeId = picks.get(x.name) || null;
          const ok = result.items.filter(x => x.employeeId);
          summary.textContent = summarize(ok, result) + (result.bad?.length ? ' — خانات مش مفهومة اتخطت: ' + result.bad.slice(0, 5).join('، ') + (result.bad.length > 5 ? '…' : '') : '');
          go.hidden = !ok.length;
        };
        const summary = h('p', { className: 'ok' });
        box.replaceChildren(...lines, summary); refresh();
      } catch (e) { note.textContent = e.message; showError?.(e); }
    };
    file.onchange = read; if (extra) extra.onchange = () => file.files[0] && read();
    go.onclick = async () => {
      go.disabled = true; note.textContent = 'جاري الحفظ…';
      try { const n = await save(result.items.filter(x => x.employeeId)); note.textContent = 'اتحفظ: ' + n; go.hidden = true; box.replaceChildren(); file.value = ''; }
      catch (e) { note.textContent = e.message; }
      go.disabled = false;
    };
    return h('article', { className: 'panel' }, h('h2', { textContent: title }), h('p', { className: 'muted', textContent: help }), h('div', { className: 'inline' }, file, extra?.el || ''), note, box, go);
  }

  function mount(root, { onSaved } = {}) {
    const weekInput = h('input', { type: 'date', value: weekStart(cairoToday()), 'aria-label': 'أول يوم في الأسبوع (السبت)' });
    // A file with only the start («12.00PM») needs the shift length; it comes from «إعدادات التشغيل» and can be changed here for this file.
    const hoursInput = h('input', { type: 'number', min: 1, max: 16, step: 0.5, placeholder: 'ساعات', 'aria-label': 'مدة الشيفت بالساعات' });
    api('/api/ops-settings').then(d => { const v = d?.tune?.values?.rosterShiftHours; if (v && !hoursInput.value) hoursInput.value = v; }).catch(() => {});
    const rosterRun = (rows, weekFrom) => {
      const r = parseRoster(rows, weekStart(weekFrom || weekInput.value));
      if (!r) return null;
      const need = r.cells.some(x => x.startOnly), hrs = Number(hoursInput.value);
      if (need && !(hrs > 0)) throw Error('الملف فيه ميعاد البداية بس. اكتب مدة الشيفت بالساعات في الخانة اللي فوق.');
      for (const x of r.cells) if (x.startOnly) { const [a, b] = x.start.split(':').map(Number), m = a * 60 + b + Math.round(hrs * 60); x.end = m === 1440 ? '24:00' : hhmm(m % 1440); }
      return { layout: r.layout + (need ? ' (النهاية = البداية + ' + hrs + ' ساعة)' : ''), bad: r.bad, items: r.cells };
    };
    rosterRun.extra = () => ({ el: h('span', { className: 'inline' }, h('label', { className: 'inline' }, 'لو الأيام مكتوبة بأسماء بس، الأسبوع يبدأ: ', weekInput), h('label', { className: 'inline' }, 'مدة الشيفت لو الملف فيه البداية بس (ساعة): ', hoursInput)), get value() { return weekInput.value; }, set onchange(f) { weekInput.onchange = f; hoursInput.onchange = f; } });
    const roster = panel({
      title: 'استيراد جدول المواعيد من Excel',
      help: 'ملف فيه موظف في كل صف وتاريخ (أو يوم) في كل عمود، والخانة فيها الميعاد زي 16-24 أو إجازة. أو قايمة: اسم، تاريخ، من، إلى. اللي هيتحفظ بيكتب فوق خانات نفس اليوم.',
      run: rosterRun,
      summarize: ok => ok.length + ' خانة لـ ' + new Set(ok.map(x => x.employeeId)).size + ' موظف، من ' + ok.map(x => x.day).sort()[0] + ' إلى ' + ok.map(x => x.day).sort().at(-1),
      save: async ok => {
        const cells = ok.map(x => x.off ? { employeeId: x.employeeId, day: x.day, off: true } : { employeeId: x.employeeId, day: x.day, start: x.start, end: x.end });
        for (let i = 0; i < cells.length; i += 400) await api('/api/roster', { method: 'PUT', body: { cells: cells.slice(i, i + 400) } });
        onSaved?.(); return cells.length + ' خانة';
      },
    });
    const punch = panel({
      title: 'استيراد تقرير البصمة من Excel',
      help: 'بيتحسب بس للموظف اللي ملوش تسجيل في المرصد ذلك اليوم (حضر وإلا غاب، والتأخير والخروج المبكر). أول بصمة دخول وآخر بصمة خروج لكل يوم عمل (بعد 9 الصبح). المرصد دايمًا أقوى لو فيه تسجيل.',
      run: rows => { const r = parsePunches(rows); return r && { layout: r.layout, items: r.rows, bad: r.bad }; },
      summarize: ok => ok.length + ' يوم حضور لـ ' + new Set(ok.map(x => x.employeeId)).size + ' موظف، من ' + ok.map(x => x.day).sort()[0] + ' إلى ' + ok.map(x => x.day).sort().at(-1),
      save: async ok => {
        const rows = ok.map(x => ({ employeeId: x.employeeId, day: x.day, in: x.in, out: x.out, punches: x.punches }));
        for (let i = 0; i < rows.length; i += 500) await api('/api/punches', { method: 'POST', body: { rows: rows.slice(i, i + 500) } });
        return rows.length + ' يوم';
      },
    });
    root.append(roster, punch);
  }

  return { mount, _t: { parseRoster, parsePunches, dateOf, minutesOf, shiftOf, norm } };
};
