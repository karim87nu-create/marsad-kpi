'use strict';
// مرصد الدهان — admin page (v2): الكول سنتر والفروع. One file, no framework. Talks only to the new server.
(() => {
  const API = window.MARSAD_API;
  const BASE = new URL('.', document.currentScript?.src || location.href).href;
  const $ = id => document.getElementById(id);
  const h = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
  const TOKEN = 'marsadAdminToken';

  // ---------- formatting ----------
  const dur = s => { if (s == null || !Number.isFinite(Number(s))) return '—'; s = Math.max(0, Math.floor(s)); return [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map(n => String(n).padStart(2, '0')).join(':'); };
  const clock = v => v ? new Date(v).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', ...(state.day !== state.to ? { day: '2-digit', month: '2-digit' } : {}), hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
  // Hour and minute (with ص/م); in a date range the day comes with it.
  const hm = v => v ? new Date(v).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', ...(state.day !== state.to ? { day: '2-digit', month: '2-digit' } : {}), hour: '2-digit', minute: '2-digit' }) : '—';
  const hms = v => v ? new Date(v).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
  const stamp = v => v ? new Date(v).toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
  const pct = v => v == null ? 'غير متاح' : Number(v).toFixed(1) + '%';
  const secs = v => v == null ? 'غير متاح' : Number(v).toFixed(1) + ' ث';
  const ampm = v => String(v || '').replace(/\bAM\b/i, 'ص').replace(/\bPM\b/i, 'م');
  const cairoToday = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value])); const d = p.year + '-' + p.month + '-' + p.day; return +p.hour < 9 ? new Date(Date.parse(d + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10) : d; };
  const REASON = { arabicss_logout: 'خرج من أرابيكس', arabicss_login_page: 'خرج من أرابيكس', extension_logout: 'خرج من التحويلة', tab_closed: 'قفل صفحة أرابيكس', browser_restarted: 'قفل المتصفح', expired_or_disconnected: 'وقفت من غير خروج مسجل', work_resumed: 'دخل تاني', explicit_logout: 'خروج', session_logout: 'خروج', extension_changed: 'غيّر التحويلة', password_changed: 'اتغير الباسورد', employee_disabled: 'اتوقف من الإدارة' };
  // Time outside the extension is explanation only (never counted): why the employee was out.
  const OUT = { arabicss: 'خرج من أرابيكس', extension: 'خرج من التحويلة', browser: 'قفل المتصفح أو الصفحة', gap: 'مش متصل' };
  // Why a state was not known (server gap-reason.js): from his page's own signal, or from Arabicss's records while his device was silent.
  const WHY = { link: 'أرابيكس فصل عنده', page: 'شاشة أرابيكس مش مفتوحة عنده', hold: 'مكالمة على الانتظار أو بتتوصّل', stuck: 'شاشة أرابيكس عنده واقفة', arBreak: 'بريك على أرابيكس، وجهازه مابعتش إشارة', arOut: 'خارج من أرابيكس', arIn: 'داخل على أرابيكس، وجهازه مابعتش إشارة للمرصد', silent: 'جهازه مابعتش إشارة للمرصد' };
  const outTotal = x => (x.gapSeconds || 0) + (x.outArabicssSeconds || 0) + (x.outExtensionSeconds || 0) + (x.outBrowserSeconds || 0);
  const outDetail = x => [['outArabicssSeconds', 'arabicss'], ['outExtensionSeconds', 'extension'], ['outBrowserSeconds', 'browser'], ['gapSeconds', 'gap']].filter(([k]) => x[k] > 0).flatMap(([k, o]) => o === 'gap' && x.gapWhy && Object.keys(x.gapWhy).length ? Object.entries(x.gapWhy).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([w, n]) => (WHY[w] || OUT.gap) + ' ' + dur(n)) : [OUT[o] + ' ' + dur(x[k])]).join(' · ');
  const STATE = { ready_night: 'متاح (بعد 2 الفجر)', on_call_night: 'في مكالمة (بعد 2 الفجر)', break_night: 'بريك (بعد 2 الفجر)', unknown_night: 'مش متصل (بعد 2 الفجر)', ready: 'متاح', on_call: 'في مكالمة', break: 'بريك', unknown: 'مش متصل', logged_in: 'سجّل ولسه مدخلش الكونسول', offline: 'برّه التحويلة', logged_out: 'خرج', out_arabicss: 'خرج من أرابيكس', out_extension: 'خرج من التحويلة', out_browser: 'قفل المتصفح', out_gap: 'مش متصل', disconnected: 'انقطع الاتصال', not_started: 'مبدأش', no_session: 'لم يسجل', shift_ended: 'خلص الشيفت', post_call: 'أنهى مكالمة', break_unconfirmed: 'بريك بلا طرفين مؤكدين' };
  const QUEUE = q => ({ 0: 'خارج ساعات العمل', 1: 'طلب أوردر', 2: 'متابعة أوردر', 3: 'شكاوى' })[String(q || '').slice(-1)] || 'غير معروف';
  const MISSED = { counted: 'محتسبة', short_exempt: 'قصيرة ≤10 ث — للتوضيح', after_hours: 'خارج ساعات العمل', unknown_wait: 'انتظار غير معروف', unknown_queue: 'نوع طلب غير معروف' };
  const ROLE = { admin: 'مدير', supervisor: 'مشرف', viewer: 'مشاهدة فقط', cs: 'خدمة العملاء' };

  // ---------- server ----------
  let token = sessionStorage.getItem(TOKEN) || '', who = null, offset = 0;
  const serverNow = () => Date.now() + offset;
  // 11-30: «قاعدة البيانات عليها ضغط مؤقت» (D1 overloaded) came back on a dozen pages at once, because one page opens ten requests together.
  // The page now keeps at most 4 requests in flight and asks a read again (after 1.5 s, then 3 s) when the database says it is busy.
  let inFlight = 0; const waiting = [];
  const slot = async () => { if (inFlight >= 4) await new Promise(r => waiting.push(r)); inFlight++; };
  const freeSlot = () => { inFlight--; waiting.shift()?.(); };
  async function fetchApi(url, init) {
    for (let n = 0; ; n++) {
      await slot();
      let r; try { r = await fetch(url, init); } finally { freeSlot(); }
      if (r.status !== 503 || init.method !== 'GET' || n >= 2) return r;
      await new Promise(ok => setTimeout(ok, 1500 * (n + 1)));
    }
  }
  // Panels that read one day only, whatever the period: over a period each one says which day it shows (12-29).
  const ONE_DAY = ['missNote', 'linkNote', 'unNote', 'convNote', 'dailyNote'];
  function sayOneDay() {
    for (const id of ONE_DAY) { const note = $(id); if (!note) continue; let tag = note.previousElementSibling; if (!tag?.classList.contains('oneday')) { tag = h('p', { className: 'oneday muted' }); note.before(tag); }
      tag.hidden = state.day === state.to; tag.textContent = 'الجزء ده ليوم ' + state.to + ' بس، مش للفترة كلها.'; }
  }
  const progress = (done, total) => { const s = $('sync'); s.classList.remove('bad'); s.textContent = 'بيجهّز الفترة: ' + done + ' من ' + total + ' يوم'; };
  const askedFor = () => state.day + '|' + state.to, stillAsked = period => { if (askedFor() !== period) throw Error('الفترة اتغيّرت'); };
  // A long period asked in pieces, one after the other, so no single answer is heavy on the server: [from, to] of each piece → its answer.
  async function pieces(from, to, step, ask) {
    const all = [], out = [], period = askedFor(), total = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1;
    for (let d = from; d <= to; d = plusDays(d, step)) { const e = plusDays(d, step - 1); all.push([d, e < to ? e : to]); }
    for (const [i, [a, b]] of all.entries()) { if (i) { stillAsked(period); progress(i * step, total); } out.push(await ask(a, b)); }
    return out;
  }
  const plusDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  async function api(path, { method = 'GET', body, timeout } = {}, n = 0, period = askedFor()) {
    // While a period is being prepared, one dropped or failed ask is not the end: the days done are kept, so the next ask goes on from there.
    const again = async () => { await new Promise(ok => setTimeout(ok, 3000)); stillAsked(period); return api(path, { method, body, timeout }, n + 8, period); };
    let r; try { r = await fetchApi(API + path, { method, cache: 'no-store', signal: timeout ? AbortSignal.timeout(timeout) : undefined, headers: { 'x-admin-password': token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); } catch (e) { if (n && n < 72 && method === 'GET') return again(); throw e; }
    if (n && n < 72 && method === 'GET' && r.status >= 500) return again();
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { logout('انتهى الدخول؛ ادخل تاني'); throw Error('انتهى الدخول'); }
    if (!r.ok) throw Error(d.error || 'تعذر الاتصال بالسيرفر');
    // 12-29: the first ask of a long period prepares its days a few at a time (day-sums.js) and says how many are ready; the page asks again until it is whole.
    if (r.status === 202 && d.building) {
      if (n >= 80) throw Error('تجهيز الفترة طوّل؛ افتح الصفحة تاني وهيكمل من مكانه');
      progress(d.building.done, d.building.total); stillAsked(period);
      await new Promise(ok => setTimeout(ok, 700)); stillAsked(period);
      return api(path, { method, body, timeout }, n + 1, period);
    }
    if (d.serverNow) offset = Date.parse(d.serverNow) - Date.now();
    return d;
  }
  api.pieces = pieces;
  const canWrite = () => ['admin', 'supervisor'].includes(who?.role), isAdmin = () => who?.perms ? who.perms.includes('settings') : who?.role === 'admin', canUsers = () => who?.perms ? who.perms.includes('users') : who?.role === 'admin';
  // Karim 11-16 «صفحة خدمة العملاء بس»: a customer-service account opens on that page alone and writes there under its own name.
  const csOnly = () => who?.role === 'cs', canCs = () => canWrite() || csOnly();

  // ---------- tables ----------
  // columns: { title, get(row), show?(row), type: 'text'|'number'|'duration'|'datetime'|'percent', cls? }
  function table(container, columns, rows, { onRow, limit = 500, pageSize = 0, empty = 'لا توجد بيانات' } = {}) {
    const box = typeof container === 'string' ? $(container) : container;
    const state = box._sort || (box._sort = { col: -1, dir: 1 });
    let list = rows;
    if (state.col >= 0) { const c = columns[state.col]; list = [...rows].sort((a, b) => { const x = c.get(a), y = c.get(b); return (x == null) - (y == null) || (x < y ? -1 : x > y ? 1 : 0) * state.dir; }); }
    const redraw = () => table(box, columns, rows, { onRow, limit, pageSize, empty });
    const pages = pageSize ? Math.max(1, Math.ceil(list.length / pageSize)) : 1;
    box._page = Math.min(box._page || 0, pages - 1);
    const start = pageSize ? box._page * pageSize : 0;
    const head = h('tr', {}, ...columns.map((c, i) => { const th = h('th', { textContent: c.title, scope: 'col', tabIndex: 0, className: c.type && c.type !== 'text' ? 'num' : '' }); th.setAttribute('aria-sort', state.col === i ? (state.dir > 0 ? 'ascending' : 'descending') : 'none'); th.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); th.click(); } }; th.onclick = () => { state.dir = state.col === i ? -state.dir : 1; state.col = i; box._page = 0; redraw(); }; return th; }));
    const body = h('tbody');
    for (const r of list.slice(start, start + (pageSize || limit))) {
      const tr = h('tr', { className: onRow ? 'click' : '' }, ...columns.map(c => { const v = c.show ? c.show(r) : c.get(r); const td = h('td', { className: (c.type && c.type !== 'text' ? 'num ' : '') + (c.cls?.(r) || '') }); if (v instanceof Node) td.append(v); else td.textContent = v ?? '—'; return td; }));
      if (onRow) tr.onclick = () => onRow(r);
      body.append(tr);
    }
    if (!list.length) body.append(h('tr', {}, h('td', { colSpan: columns.length, textContent: empty, className: 'muted' })));
    const pager = pageSize && pages > 1 ? h('div', { className: 'inline' },
      h('button', { type: 'button', textContent: 'السابق', disabled: box._page === 0, onclick: () => { box._page--; redraw(); } }),
      h('span', { textContent: (box._page + 1) + ' / ' + pages + ' · ' + list.length + ' أوردر' }),
      h('button', { type: 'button', textContent: 'التالي', disabled: box._page === pages - 1, onclick: () => { box._page++; redraw(); } })) : '';
    box.replaceChildren(h('div', { className: 'tablewrap', tabIndex: 0 }, h('table', {}, h('thead', {}, head), body)), pager, !pageSize && list.length > limit ? h('p', { className: 'muted', textContent: 'معروض أول ' + limit + ' من ' + list.length + '؛ التصدير فيه الكل.' }) : '');
  }
  const forFile = columns => columns.filter(c => !c.noExport);
  function exportSheets(file, sheets) {
    sheets = sheets.map(([sheet, columns, rows]) => [sheet, forFile(columns), rows]);
    window.MarsadXlsx.download(file + '-' + periodLabel(), sheets.map(([sheet, columns, rows]) => ({ name: sheet, columns: columns.map(c => ({ title: c.title, type: c.type })), rows: rows.map(r => columns.map(c => { const v = c.get(r); return v instanceof Node ? v.textContent : v; })) })));
  }
  function exportRows(name, columns, rows, label) {
    columns = forFile(columns);
    window.MarsadXlsx.download(name + '-' + (label || periodLabel()), columns.map(c => ({ title: c.title, type: c.type })), rows.map(r => columns.map(c => { const v = c.get(r); return v instanceof Node ? v.textContent : v; })));
  }
  // Largest and smallest of a long list: Math.max(...list) stops the page past some tens of thousands of values (12-29).
  const most = (list, of) => list.reduce((m, x) => Math.max(m, of(x)), -Infinity), least = (list, of) => list.reduce((m, x) => Math.min(m, of(x)), Infinity);
  const pill = (text, kind = '') => h('span', { className: 'pill ' + kind, textContent: text });
  const C = window.MarsadCharts;
  // A number card. tone: good | warn | bad | info | a state name.
  const kpi = (label, value, tone = '', sub = '') => h('div', { className: 'kpi ' + tone }, h('span', { textContent: label }), h('b', { textContent: value ?? '—' }), sub ? h('small', { textContent: sub }) : null);
  const toneHigh = (v, good, warn) => v == null ? '' : v >= good ? 'good' : v >= warn ? 'warn' : 'bad';   // higher is better
  const toneLow = (v, good, warn) => v == null ? '' : v <= good ? 'good' : v <= warn ? 'warn' : 'bad';    // lower is better
  const ms = v => v == null ? null : Date.parse(v);
  // Hours of the data day in order (9 ص … 8 ص) and the Cairo hour of a moment / of an Arabicss "11:52 PM" time.
  const DAY_HOURS = [...Array(24)].map((_, i) => (i + 9) % 24);
  const hourLabel = hr => (hr % 12 || 12) + (hr < 12 ? 'ص' : 'م');
  const cairoHour = v => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' }).format(new Date(v)));
  const textHour = t => { const m = String(t || '').match(/(\d{1,2}):\d{2}(?::\d{2})?\s*([AP]M)?/i); if (!m) return null; let hr = +m[1] % 12; if (!m[2]) hr = +m[1]; else if (/p/i.test(m[2])) hr += 12; return hr % 24; };
  // Per-hour buckets for a bar chart; hours after 2 الفجر only when something happened in them.
  function hourly(list, hourOf, valuesOf, tipOf) {
    const by = new Map(DAY_HOURS.map(hr => [hr, []]));
    for (const x of list) { const hr = hourOf(x); if (hr != null && by.has(hr)) by.get(hr).push(x); }
    return DAY_HOURS.filter(hr => by.get(hr).length || (hr >= 9 || hr < 3)).map(hr => ({ label: hourLabel(hr), values: valuesOf(by.get(hr)), tip: tipOf ? tipOf(by.get(hr), hr) : null }));
  }
  const avg = list => list.length ? list.reduce((n, v) => n + v, 0) / list.length : null;
  const rankList = (list, value, show, color) => { const max = Math.max(1, ...list.map(value)); return h('div', { className: 'ranks' }, ...list.map(x => h('div', { className: 'r' }, h('span', { textContent: x.name }), h('b', { textContent: show(x) }), C.meter(value(x), max, color)))); };

  // ---------- state ----------
  const state = { view: 'home', day: cairoToday(), to: cairoToday(), employees: [], names: new Map(), live: null, queue: null, day_: {}, requests: null };
  const name = id => state.names.get(Number(id)) || 'موظف #' + id;
  async function loadEmployees() {
    const d = await api('/api/employees');
    state.employees = d.employees;
    state.names = new Map([...d.employees, ...(d.archivedEmployees || [])].map(e => [e.id, e.name]));
    const opts = [h('option', { value: '', textContent: 'كل الموظفين' }), ...d.employees.map(e => h('option', { value: e.id, textContent: e.name }))];
    $('callEmployee').replaceChildren(...opts.map(o => o.cloneNode(true)));
    $('reviewForm').elements.employeeId.replaceChildren(h('option', { value: '', textContent: 'من غير موظف' }), ...d.employees.map(e => h('option', { value: e.id, textContent: e.name })));
    $('messageForm').elements.to.replaceChildren(h('option', { value: 'all', textContent: 'كل الموظفين النشطين' }), ...d.employees.filter(e => e.active).map(e => h('option', { value: e.id, textContent: e.name })));
  }
  const cache = new Map();
  async function cached(key, ms, load) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ms) return hit.value;
    const value = await load();
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 20) cache.delete(cache.keys().next().value);
    return value;
  }
  const rangeKey = () => 'day:' + state.day + ':' + state.to;
  const periodQuery = () => 'from=' + state.day + '&to=' + state.to;
  const periodLabel = () => state.day === state.to ? state.day : state.day + ' إلى ' + state.to;
  const dayData = (force = false) => { if (force) cache.delete(rangeKey()); return cached(rangeKey(), state.to === cairoToday() ? 20000 : 600000, () => api('/api/day?' + periodQuery())); };
  // The calls, states and sessions row by row: a day has them already; a period brings them three days at a time, only for the pages that list them.
  const rowsKey = () => 'rows:' + state.day + ':' + state.to;
  const dayRows = async (force = false) => {
    if (force) cache.delete(rowsKey());
    const d = await dayData(force); if (!d.lean) return d;
    return cached(rowsKey(), state.to === cairoToday() ? 120000 : 600000, async () => {
      const got = await pieces(state.day, state.to, 3, (a, b) => api('/api/day?rows=1&from=' + a + '&to=' + b)), all = k => got.flatMap(x => x[k]);
      return { ...d, calls: all('calls'), states: all('states'), sessions: all('sessions') };
    });
  };
  const dayHistory = async (force = false) => (await dayData(force)).history;

  function syncStatus(ok, text) { const s = $('sync'); s.textContent = text || (ok ? 'آخر تحديث ' + hms(Date.now()) : 'تعذر التحديث'); s.classList.toggle('bad', !ok); }
  function showError(e) { $('error').hidden = !e; $('error').textContent = e ? e.message || String(e) : ''; }
  // الفروع وضرب الأوردرات (orders.js).
  let INS = null;
  const rerender = () => { if (DAY_VIEWS.includes(state.view)) show(state.view); };
  const OR = window.MarsadOrders({ orderColumn: of => orderColumn(of), showOrder: q => showOrder(q), api, h, $, table, kpi, pill, C, exportRows, serverNow, cairoToday, state, hm: v => hm(v), showError, review: () => INS, cancelList: () => INS.owners() });
  const SITE = window.MarsadSite({ orderColumn: of => orderColumn(of), showOrder: q => showOrder(q), api, h, $, table, kpi, pill, serverNow, state, showError, exportRows, canWrite: () => canWrite(), extensionCall: (...a) => extensionCall(...a), review: () => INS });
  const setRange = (from, to) => { $('day').value = from; $('dayTo').value = to; $('applyRange').click(); };
  const TL = window.MarsadTransferLive({ orderColumn: of => orderColumn(of), showOrder: q => showOrder(q), api, h, $, table, pill, kpi, canWrite: () => canWrite(), showError: x => showError(x) });
  const HOME = window.MarsadHome({ api, h, $, pill, kpi, dur, show: v => show(v) });
  const TREND = window.MarsadTrend({ api, h, $, exportRows: (...a) => exportRows(...a) });
  const DAILY = window.MarsadDaily({ api, h, $, table, kpi, dur, exportRows: (...a) => exportRows(...a) });
  const BOT = window.MarsadBot({ api, h, $, table, pill, state, canWrite: () => canWrite(), showError: x => showError(x) });
  const ROSTER = window.MarsadRoster({ api, h, $, canWrite: () => canWrite(), showError: x => showError(x), cairoToday: () => cairoToday() });
  let importsMounted = false;
  const IMPORTS = window.MarsadImports({ api, h, $, state, loadEmployees: () => loadEmployees(), cairoToday: () => cairoToday(), showError: x => showError(x) });
  const USERS = window.MarsadUsers({ api, h, $, table, pill, kpi, btn: (...a) => btn(...a), askPasswords: (...a) => askPasswords(...a), loadEmployees: () => loadEmployees(), state, say: (...a) => say(...a), who: () => who });
  const QA = window.MarsadQa({ api, h, $, table, pill, kpi, state, canWrite: () => canWrite(), isAdmin: () => isAdmin(), showError: x => showError(x), cairoToday: () => cairoToday() });
  const IVR = window.MarsadIvr({ api, h, $, table, kpi, state, pill });
  const AGENTS = window.MarsadAgents({ api, dayData: () => dayData(), stateLabel: s => stateLabel(s), $, table, kpi, state, pill, openProfile: id => { state.profile = id; show('profile'); } });
  const FOLLOW = window.MarsadFollow({ api, $, table, kpi, state, pill });
  const REASONS = window.MarsadReasons({ api, h, $, table, kpi, state, isAdmin: () => isAdmin(), showError: x => showError(x), refreshCs: () => CS.render() });
  const CS = window.MarsadCs({ orderColumn: of => orderColumn(of), showOrder: q => showOrder(q), api, h, $, table, pill, kpi, state, canWrite: () => canCs(), csOnly: () => csOnly(), me: () => who, isAdmin: () => isAdmin(), showError: x => showError(x), cairoToday: () => cairoToday() });
  const PERFORMANCE = window.MarsadPerformance({ api, h, $, table, kpi, state, exportSheets, showError });
  const EXP = window.MarsadExports({ api, h, $, state, showError: x => showError(x) });
  for (const b of document.querySelectorAll('[data-qa-export]')) b.onclick = () => EXP.RUN.quality().catch(x => showError(x));
  window.MarsadCsExport = async b => {
    b.disabled = true; $('csExportMsg').textContent = 'جاري تجهيز الشيت…';
    try { $('csExportMsg').textContent = await EXP.RUN.customerService(); }
    catch (x) { $('csExportMsg').textContent = ''; showError(x); }
    finally { b.disabled = false; }
  };
  const ARB = window.MarsadArabicssData({ api, h, $, table, state });
  const FC = window.MarsadForecast({ api, h, $, table, pill, kpi, showError: x => showError(x), cairoToday: () => cairoToday() });
  const KPI = window.MarsadKpi({ api, h, $, table, kpi, pill, state, exportSheets: (...a) => exportSheets(...a), setRange, cairoToday });
  INS = window.MarsadInsights({ orderColumn: of => orderColumn(of), showOrder: q => showOrder(q), api, h, $, table, kpi, pill, C, state, exportRows, canWrite: () => canWrite(), isAdmin: () => isAdmin(), showError, rerender: () => rerender(), OR, SITE });

  // ---------- الآن ----------
  let arc = null;
  // Hour and minute only (no day), for the now screen.
  const hmNow = v => v ? new Date(v).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }) : '—';
  async function refreshNow() {
    const d = await api('/api/live', { timeout: 6500 });
    if (state.live?.serverNow && Date.parse(d.serverNow) < Date.parse(state.live.serverNow)) throw Error('رد قديم من السيرفر');
    state.live = d; state.queue = d.queue; state.liveAt = Date.now();
    renderNow(); state.drawnAt = Date.now();
  }
  
  function renderNow() {
    const d = state.live;
    if (!d) return;
    // Old data is never shown as live: after 5 s without a successful update the screen says so and greys out.
    const stale = Date.now() - (state.liveAt || 0) > 5000;
    $('nowStale').hidden = !stale; $('nowStale').textContent = stale ? 'البيانات مش بتتحدث — آخر تحديث ناجح ' + hms(state.liveAt) + '. الأرقام والعدادات دي قديمة.' : '';
    $('view-now').classList.toggle('stale', stale);
    const now = stale ? (state.liveAt || Date.now()) + offset : serverNow(), people = d.employees.map(p => ({ ...p, s: ['unknown', 'disconnected'].includes(p.state) ? 'unknown' : p.state, elapsed: p.since ? (now - Date.parse(p.since)) / 1000 : null }));
    const count = s => people.filter(p => p.s === s).length;
    const q = state.queue, rawAge = q ? (serverNow() - Date.parse(q.observedAt)) / 1000 : null, qAge = rawAge != null && rawAge >= -5 ? Math.max(0, rawAge) : null, qFresh = q && !stale && !q.stale && qAge != null && qAge < (q.freshForSeconds || 12);
    const waiting = qFresh ? q.waiting : [], uncertain = qFresh ? q.uncertain || [] : [];
    if (!arc && window.MarsadArc) { arc = window.MarsadArc({ api, QUEUE, OUT, WHY, hm: hmNow, hms, canWrite, waitNow }); $('nowArc').replaceChildren(arc.root); }
    if (arc) arc.update(d, now, stale ? null : qAge);
    const longestWait = waiting.reduce((m, r) => Math.max(m, waitNow(r, qAge, now) || 0), 0);
    $('nowCards').replaceChildren(kpi('متاحين', count('ready'), count('ready') ? 'ready' : 'bad'), kpi('في مكالمة', count('on_call'), 'on_call'), kpi('في بريك', count('break'), 'break'),
      kpi('مش متصلين', count('unknown'), count('unknown') ? 'unknown' : '', [...new Set(people.filter(p => p.s === 'unknown').map(p => WHY[p.why] || 'الجلسة وقفت من غير خروج'))].join(' · ')), kpi('سجّلوا ولسه مدخلوش الكونسول', count('logged_in')),
      kpi('عملاء منتظرين', qFresh ? waiting.length : 'غير متاح', !qFresh ? '' : waiting.length && !count('ready') ? 'bad' : waiting.length ? 'warn' : 'good', qFresh && waiting.length ? 'أطول انتظار ' + dur(longestWait) : ''));
    const order = ['on_call', 'break', 'ready', 'unknown', 'logged_in', 'logged_out', 'shift_ended', 'no_session'];
    const groups = order.map(s => [s, people.filter(p => p.s === s).sort((a, b) => (b.elapsed || 0) - (a.elapsed || 0))]).filter(([, list]) => list.length);
    // People who are not working right now only take one line each group.
    // Same people in the same states: only the running timers change, so only they are redrawn (keeps hover and selection).
    const staffKey = JSON.stringify(groups.map(([s, list]) => [s, list.map(p => [p.employeeId, p.name, p.extension, p.phone, p.queue, p.outKind, p.why, p.since, p.state, p.lastEvidence,
      (s === 'break' && p.elapsed > 900) || (s === 'on_call' && p.elapsed > 240)])]));
    if (staffKey === state.staffKey && $('staffNow').firstChild) { for (const t of $('staffNow').querySelectorAll('time[data-since]')) t.textContent = dur((now - Number(t.dataset.since)) / 1000); }
    else if (!groups.length) $('staffNow').replaceChildren(h('p', { className: 'muted', textContent: 'مفيش موظفين مسجلين في المرصد دلوقتي' }));
    else $('staffNow').replaceChildren(...groups.map(([s, list]) => ['no_session', 'logged_out', 'shift_ended'].includes(s) ? h('div', { className: 'group' }, h('h3', { textContent: (STATE[s] || s) + ' — ' + list.length }),
      h('div', { className: 'inline' }, ...list.map(p => pill(p.name + (s === 'logged_out' ? (p.outKind ? ' · ' + OUT[p.outKind] : '') + (p.since ? ' ' + hm(p.since) : '') : ''))))) : h('div', { className: 'group' }, h('h3', { textContent: (STATE[s] || s) + ' — ' + list.length }),
      h('div', { className: 'tiles' }, ...list.map(p => {
        const over = (s === 'break' && p.elapsed > 900) || (s === 'on_call' && p.elapsed > 240);
        return h('div', { className: 'tile ' + s + (over ? ' over' : ''), title: 'آخر إشارة ' + stamp(p.lastEvidence) + (s === 'unknown' ? (p.state === 'disconnected' ? ' · جلسة انقطعت من غير خروج مسجل' : ' · الإشارة متوقفة والجلسة لم تُغلق') : '') },
          ['on_call', 'break'].includes(s) && p.elapsed != null ? (t => { t.dataset.since = String(Date.parse(p.since)); return t; })(h('time', { textContent: dur(p.elapsed) })) : null,
          h('strong', { textContent: p.name }),
          h('small', { textContent: [p.extension && 'تحويلة ' + p.extension, s === 'on_call' && p.phone, s === 'on_call' && p.queue && QUEUE(p.queue), s === 'unknown' && ((WHY[p.why] || 'الجلسة وقفت من غير خروج') + (p.since ? ' من ' + hm(p.since) : ''))].filter(Boolean).join(' · ') || ' ' }));
      })))));
    state.staffKey = staffKey;
    $('queueAge').textContent = q ? (qFresh ? 'تحديث منذ ' + Math.round(qAge) + ' ث' : 'آخر بيانات ' + clock(q.observedAt) + ' — قديمة') : 'الموصل مش شغال';
    $('queuePending').hidden = !uncertain.length;
    $('queuePendingNote').textContent = uncertain.length ? uncertain.length + ' من يوم التشغيل الحالي، خارج عدد المنتظرين والفائتة.' : '';
    if (uncertain.length) table('queuePendingTable', [
      { title: 'نوع الطلب', get: r => QUEUE(r.queue) },
      { title: 'الرقم', get: r => r.phone },
      { title: 'دخل الويت', get: r => r.enteredAt, show: r => r.enteredAt == null ? 'غير مؤكد' : hms(r.enteredAt), type: 'datetime' },
    ], uncertain);
    table('queueNow', [
      { title: 'نوع الطلب', get: r => QUEUE(r.queue) },
      { title: 'الرقم', get: r => r.phone },
      { title: 'الانتظار', get: r => waitNow(r, qAge, now), show: r => dur(waitNow(r, qAge, now)), type: 'duration', cls: r => waitNow(r, qAge, now) > 7 ? 'warn' : '' },
    ], waiting, { empty: qFresh ? 'مفيش حد منتظر' : 'بيانات الانتظار غير متاحة الآن' });
  }

  // A confirmed waiting call ticks from its original entry, not from the latest sample.
  function waitNow(row, age, now) {
    if (Number.isFinite(row.enteredAt)) return Math.max(0, Math.floor((now - row.enteredAt) / 1000));
    const m = String(row.wait).match(/^(\d+):(\d\d):(\d\d)$/);
    return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] + Math.max(0, Math.round(age || 0)) : null;
  }

  // Requests are visible in every view, with a permanent inbox in the navigation.
  const BREAK_REQUEST_STATUS = { pending: 'مستني موافقة', approved: 'موافق عليه — مستني الموظف يبدأ', starting: 'البريك بدأ', completed: 'البريك انتهى', rejected: 'مرفوض', expired: 'انتهت الصلاحية', cancelled: 'اتلغى' };
  // Hours and minutes in words («1 س 40 د»), for reading at a glance.
  const span = v => { if (v == null || !Number.isFinite(Number(v))) return '—'; const s = Math.max(0, Math.round(v)), hr = Math.floor(s / 3600), mi = Math.floor(s % 3600 / 60); return hr ? hr + ' س' + (mi ? ' ' + mi + ' د' : '') : mi ? mi + ' د' : s + ' ث'; };
  const BREAK_KIND = { regular: 'عادي', extra: 'إضافي بموافقة', observed: 'من غير طلب من المرصد' };
  const requestNotes = new Map();   // what is being typed survives the 30-second refresh
  function requestActions(r) {
    if (r.status !== 'pending') return pill(BREAK_REQUEST_STATUS[r.status] || r.status, { rejected: 'bad', expired: 'warn', cancelled: '' }[r.status] ?? 'ok');
    if (!state.requests.canDecide) return pill('للعرض فقط — القبول للمدير والمشرف');
    const note = h('input', { placeholder: 'ملاحظة على القرار (اختياري)', ariaLabel: 'ملاحظة على القرار', maxLength: 300, value: requestNotes.get(r.id) || '' });
    note.oninput = () => requestNotes.set(r.id, note.value);
    const box = h('span', { className: 'inline decide' }, note);
    for (const [action, label, cls] of [['approve', 'قبول البريك', ''], ['reject', 'رفض', 'danger']]) {
      const b = h('button', { textContent: label, className: cls });
      b.onclick = async () => {
        for (const x of box.querySelectorAll('button')) x.disabled = true;
        try { await api('/api/break-requests', { method: 'POST', body: { action, id: r.id, note: note.value.trim() } }); requestNotes.delete(r.id); }
        catch (e) { showError(e); }
        await refreshRequests();
      }; box.append(b);
    } return box;
  }
  // What the decision is taken on: which break, after how much work, what was taken, what is left, and who is left to answer.
  function requestFacts(r) {
    const f = r.facts; if (!f) return h('p', { className: 'muted', textContent: 'تفاصيل الطلب مش متاحة.' });
    const on = k => (f.flags || []).includes(k), fact = (label, value, sub, tone = '') => h('div', { className: 'fact ' + tone }, h('span', { textContent: label }), h('b', { textContent: value }), sub ? h('small', { textContent: sub }) : null);
    const past = f.breaks || [], tm = f.team || {}, q = f.requests || {}, away = tm.onBreak || [];
    return h('div', {}, h('div', { className: 'facts' },
      fact('البريك رقم', f.number, 'خد ' + (f.regularUsed || 0) + ' من 2 عادي' + (past.some(b => b.kind === 'extra') ? ' + ' + past.filter(b => b.kind === 'extra').length + ' إضافي' : '')),
      fact(f.since?.afterBreak ? 'شغل من آخر بريك' : 'شغل من بداية الشيفت', f.since ? span(f.since.seconds) : '—', f.since ? f.since.calls + ' مكالمة' : 'لسه في بريك', on('soon') ? 'warn' : ''),
      fact('شغل اليوم كله', span(f.workSeconds), (f.calls ?? 0) + ' مكالمة · كلام ' + span(f.talkSeconds) + (f.outSeconds > 60 ? ' · برّه التحويلة ' + span(f.outSeconds) : '')),
      fact('بريك أخده النهارده', span(f.totalSeconds), 'بعد الموافقة ' + span(f.totalAfterSeconds), on('over') ? 'warn' : ''),
      fact('فاضل من الـ 30 دقيقة', f.remainingSeconds ? span(f.remainingSeconds) : 'خلصت', 'مطلوب ' + span(f.requestedSeconds), f.remainingSeconds ? '' : 'warn'),
      fact('متاحين بعد الموافقة', tm.readyAfter ?? '—', 'في مكالمة ' + (tm.onCall ?? 0) + ' · في بريك ' + away.length, on('team') ? 'bad' : ''),
      fact('عملاء منتظرين', tm.waiting ?? 'غير متاح', tm.waiting ? 'أطول انتظار ' + span(tm.longestWait) : '', on('waiting') ? 'bad' : ''),
      fact('نهاية الشيفت', f.shift ? hm(f.shift.end) : 'مفيش جدول', f.shift ? 'فاضل ' + span(f.shift.leftSeconds) + (f.shift.lateSeconds > 300 ? ' · دخل متأخر ' + span(f.shift.lateSeconds) : '') : '', on('shiftEnd') ? 'warn' : ''),
      fact('طلباته الإضافية النهارده', q.today ?? 0, 'اتوافق ' + (q.approved ?? 0) + ' · اترفض ' + (q.rejected ?? 0) + ' · آخر 6 أيام ' + (q.week ?? 0))),
    h('p', { className: 'fact-list' }, h('b', { textContent: 'اللي فات: ' }), past.length ? past.map(b => b.n + ') ' + hm(b.from) + ' — ' + span(b.seconds) + ' ' + (BREAK_KIND[b.kind] || '') + (b.running ? ' (لسه فيه)' : '') + (b.allowed && b.seconds > b.allowed + 60 ? ' — زيادة ' + span(b.seconds - b.allowed) : '')).join(' · ') : 'مفيش بريكات قبله'),
    away.length ? h('p', { className: 'fact-list' }, h('b', { textContent: 'في بريك وقتها: ' }), away.map(p => p.name + (p.since ? ' من ' + hm(p.since) : '')).join('، ')) : null);
  }
  const requestLine = f => !f ? '' : ['البريك رقم ' + f.number, f.since ? 'بعد شغل ' + span(f.since.seconds) + ' (' + f.since.calls + ' مكالمة)' : null, 'أخد ' + span(f.totalSeconds), 'فاضل ' + span(f.remainingSeconds), 'المتاحين بعده ' + (f.team?.readyAfter ?? '—'), f.team?.waiting ? 'منتظرين ' + f.team.waiting : null].filter(Boolean).join(' · ');
  const requestTitle = r => r.employee + ' · تحويلة ' + (r.extension || '—') + ' · ' + r.requestedMinutes + ' دقيقة · من ' + clock(r.createdAt);
  const requestCard = r => h('article', { className: 'request-card' }, h('div', { className: 'request-top' }, h('div', {}, h('b', { textContent: r.employee }), h('small', { textContent: 'طالب ' + r.requestedMinutes + ' دقيقة · تحويلة ' + (r.extension || '—') + ' · من ' + hm(r.createdAt) + ' · الطلب بينتهي ' + hm(r.expiresAt) })), requestActions(r)), requestFacts(r));
  function showRequest(r) {
    const dlg = $('contextDialog');
    $('contextTitle').textContent = 'طلب بريك — ' + r.employee;
    $('contextNote').textContent = r.requestedMinutes + ' دقيقة · ' + stamp(r.createdAt) + ' · ' + (BREAK_REQUEST_STATUS[r.status] || r.status) + (r.decidedBy ? ' · ' + r.decidedBy + ' ' + clock(r.decidedAt) : '') + (r.note ? ' · ' + r.note : '');
    $('contextTable').replaceChildren(requestFacts(r)); dlg.showModal();
  }
  // ملف الأوردر: one order from every source, opened from any row that shows it. Read only on the click.
  const orderButton = q => {
    if (!q || q.ref == null || q.ref === '' || !canView('branches')) return '';
    const b = h('button', { type: 'button', className: 'ghost small', textContent: 'ملف الأوردر' }); b.onclick = e => { e.stopPropagation(); showOrder(q); }; return b;
  };
  const orderColumn = of => ({ title: '', get: () => '', show: x => orderButton(of(x)), noExport: true });
  let orderAsked = 0;
  async function showOrder({ source, ref, day }) {
    const dlg = $('contextDialog'), mine = ++orderAsked; let d;
    $('contextTitle').textContent = 'ملف الأوردر'; $('contextNote').textContent = 'جارٍ التجميع من كل المصادر…'; $('contextTable').replaceChildren(); if (!dlg.open) dlg.showModal();
    try { d = await api('/api/orders/file?day=' + (day || state.day) + '&source=' + source + '&ref=' + encodeURIComponent(ref), { timeout: 30000 }); }
    catch (e) { if (mine === orderAsked) $('contextNote').textContent = e.message; return; }
    if (mine !== orderAsked) return;
    const fact = (label, value, sub, tone = '') => h('div', { className: 'fact ' + tone }, h('span', { textContent: label }), h('b', { textContent: value }), sub ? h('small', { textContent: sub }) : null);
    const m = v => v == null ? '—' : span(v * 60), st = d.steps, a = d.around, money = v => v == null ? '—' : Number(v).toLocaleString('en', { maximumFractionDigits: 2 }) + ' ج';
    $('contextTitle').textContent = 'ملف الأوردر ' + (d.sn != null ? '#' + d.sn : d.platform === 'talabat' ? 'طلبات #' + (d.code || d.platformRef) : 'الموقع #' + d.platformRef);
    $('contextNote').textContent = [d.kind, d.branch, d.platform && (d.platform === 'talabat' ? 'طلبات ' + (d.code ? '#' + d.code + ' — ' : '') + d.platformRef : 'الموقع #' + d.platformRef), d.apexNo ? 'Apex ' + d.apexNo : 'مش متربط بأوردر على Apex', d.customer, d.area].filter(Boolean).join(' · ');
    const facts = [
      st.toApex != null ? fact('من الوصول لحد Apex', span(st.toApexSec), d.enteredBy ? 'سجله ' + d.enteredBy : '', st.toApex > d.limits.toApex ? 'warn' : '') : d.enteredBy ? fact('سجله', d.enteredBy) : null,
      st.inBranch != null ? fact(st.stillIn ? 'لسه في الفرع من' : 'في الفرع لحد ما خرج', m(st.inBranch), d.sched ? 'ميعاده ' + hm(d.sched) : 'المسموح ' + d.limits.late + ' د', !d.sched && st.inBranch > d.limits.late ? 'bad' : '') : null,
      d.pilot ? fact('الطيار', d.pilot, a?.trip?.length ? 'خرج معاه في نفس الوقت: ' + a.trip.map(x => '#' + x).join('، ') : '') : null,
      st.withPilot != null ? fact(st.cancelled ? 'مع الطيار لحد الإلغاء' : 'مع الطيار لحد التسليم', m(st.withPilot)) : null,
      fact('المبلغ', money(d.amount)),
      a?.inside ? fact('كان في الفرع وقتها', 'على الأقل ' + a.inside, 'أوردر لسه ماخرجش') : null,
      a ? fact('خرج متأخر من الفرع حواليه', a.lateNear, a.lateNear ? 'اتسجلوا في نفس الساعة · متوسط ' + a.lateNearAvg + ' د' : 'في نفس الساعة', a.lateNear > 2 ? 'warn' : '') : null,
      a?.branchAvg != null ? fact('متوسط خروج الفرع اليوم ده', a.branchAvg + ' د', (a.branchLate ?? 0) + ' متأخر من ' + (a.branchOut ?? 0)) : null,
      a?.hourOrders != null ? fact('أوردرات الساعة دي', a.hourOrders, 'كل الفروع') : null,
      a?.staff ? fact('شغل اللي سجله اليوم ده', (a.staff.orders ?? '—') + ' أوردر', 'أخطاء محتملة ' + (a.staff.issues ?? 0) + ' · إلغاءات ' + (a.staff.cancels ?? 0)) : null,
      a?.closures ? fact('الفرع اتقفل على طلبات حواليه', a.closures + ' مرة', '', 'warn') : null].filter(Boolean);
    const dc = d.discount, dcBlock = dc && (dc.platform || dc.restaurant || dc.sign || dc.gap || dc.cardDiscount || dc.cardNoteCleared) ? h('div', { className: 'facts' },
      dc.platform ? fact('خصم طلبات', money(dc.platform), 'حصة طلبات — بتتكتب في العلامة المميزة') : null,
      dc.restaurant ? fact('خصم على المطعم', money(dc.restaurant)) : null,
      dc.cardDiscount ? fact('خصم على كارت العميل', money(dc.cardDiscount)) : null,
      dc.gap ? fact('فرق السعر مع Apex', (dc.gap > 0 ? 'Apex أزيد بـ ' : 'Apex أقل بـ ') + money(Math.abs(dc.gap)), dc.gap > 0 ? 'اتخصم الفرق' : 'محتاج مراجعة السعر', dc.gap > 0 ? '' : 'warn') : null,
      dc.target != null ? fact('المستهدف على Apex', money(dc.target), dc.before != null ? 'قبل التعديل ' + money(dc.before) : '') : null,
      dc.apexTotal != null ? fact('اتكتب فعلًا على Apex', money(dc.apexTotal)) : null,
      dc.card && dc.card.worth != null ? fact('خصم على كارت العميل', money(dc.card.worth), (dc.card.oneTime ? 'مرة واحدة' : '') + (dc.card.percent ? (dc.card.oneTime ? ' · ' : '') + dc.card.percent + '%' : '') + (dc.card.freeItems ? ' · ' + dc.card.freeItems + ' صنف مجاني' : '')) : null,
      dc.cardNoteCleared ? fact('العلامة المميزة', 'اتمسحت واتكتبت تاني') : null,
    ) : '';
    $('contextTable').replaceChildren(h('div', { className: 'facts' }, ...facts), dcBlock,
      dc?.sign ? h('p', { className: 'fact-list' }, h('b', { textContent: 'العلامة المميزة اللي اتكتبت: ' }), dc.sign) : '',
      dc?.card?.note ? h('p', { className: 'fact-list' }, h('b', { textContent: 'كان مكتوب على كارت العميل: ' }), dc.card.note) : '',
      dc?.card?.next ? h('p', { className: 'fact-list' }, h('b', { textContent: 'الكارت بقى يقول للأوردر الجاي: ' }), dc.card.next) : '',
      dc?.lines?.length ? h('p', { className: 'fact-list' }, h('b', { textContent: 'تفاصيل الخصومات: ' }), dc.lines.map(l => l.text + ' — ' + money(l.amount) + ' (' + (l.who === 'platform' ? 'طلبات' : l.who === 'restaurant' ? 'المطعم' : 'غير محدد') + ')').join(' · ')) : '',
      d.note ? h('p', { className: 'fact-list' }, h('b', { textContent: 'ملاحظة: ' }), d.note) : '', d.asked?.length ? h('p', { className: 'fact-list' }, h('b', { textContent: 'اللي العميل طلبه على طلبات: ' }), d.asked.map(i => (i.qty || 1) + '× ' + i.name + (i.missing ? ' ⚠️ مش على Apex' : '')).join('، ')) : '', d.items.length ? h('p', { className: 'fact-list' }, h('b', { textContent: d.asked?.length ? 'اللي اتسجل على Apex: ' : 'الأصناف: ' }), d.items.map(i => (i.qty || 1) + '× ' + i.name).join('، ')) : '',
      h('ol', { className: 'order-line' }, ...d.events.map(e => h('li', { className: e.tone || '' }, h('time', { textContent: (e.at.slice(0, 10) === d.events[0].at.slice(0, 10) ? '' : new Date(e.at).toLocaleDateString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'numeric' }) + ' ') + hms(e.at) }), h('span', { textContent: e.text }), e.by ? h('small', { textContent: e.by }) : null))));
  }
  const requestColumns = [{ title: 'الموظف', get: r => r.employee }, { title: 'وقت الطلب', get: r => r.createdAt, show: r => stamp(r.createdAt), type: 'datetime' }, { title: 'المطلوب (د)', get: r => r.requestedMinutes, type: 'number' },
    { title: 'البريك رقم', get: r => r.facts?.number ?? null, type: 'number' }, { title: 'شغل قبله', get: r => r.facts?.since?.seconds ?? null, show: r => span(r.facts?.since?.seconds), type: 'duration' }, { title: 'مكالمات قبله', get: r => r.facts?.since?.calls ?? null, type: 'number' },
    { title: 'بريك أخده قبله', get: r => r.facts?.totalSeconds ?? null, show: r => span(r.facts?.totalSeconds), type: 'duration' }, { title: 'فاضل من الـ 30', get: r => r.facts?.remainingSeconds ?? null, show: r => span(r.facts?.remainingSeconds), type: 'duration' },
    { title: 'متاحين وقتها', get: r => r.facts?.team?.ready ?? null, type: 'number' }, { title: 'في بريك وقتها', get: r => r.facts?.team?.onBreak?.length ?? null, type: 'number' }, { title: 'منتظرين وقتها', get: r => r.facts?.team?.waiting ?? null, type: 'number' },
    { title: 'الحالة', get: r => BREAK_REQUEST_STATUS[r.status] || r.status, show: r => pill(BREAK_REQUEST_STATUS[r.status] || r.status, { rejected: 'bad', expired: 'warn', pending: 'info', cancelled: '' }[r.status] ?? 'ok') }, { title: 'اتخذ القرار', get: r => r.decidedBy || '—' },
    { title: 'الرد بعد', get: r => r.decidedAt ? (ms(r.decidedAt) - ms(r.createdAt)) / 1000 : null, show: r => r.decidedAt ? span((ms(r.decidedAt) - ms(r.createdAt)) / 1000) : '—', type: 'duration' }, { title: 'ملاحظة القرار', get: r => r.note || '', cls: () => 'wrap' },
    { title: 'اتاخد فعلًا', get: r => r.actual?.seconds ?? null, show: r => !r.actual ? '—' : r.actual.overSeconds > 60 ? pill(span(r.actual.seconds) + ' (زيادة ' + span(r.actual.overSeconds) + ')', 'bad') : span(r.actual.seconds), type: 'duration' }];
  let requestsBusy = false, requestsAgain = false, requestRows = [];
  async function refreshRequests() {
    if (csOnly() || !canView('breaks')) return;
    if (requestsBusy) { requestsAgain = true; return; }   // the page or the period changed while a reading was on its way
    requestsBusy = true;
    try {
    try { state.requests = await api('/api/break-requests'); } catch (e) { if (state.view === 'breaks') showError(e); return; }
    const pending = state.requests.requests.filter(r => r.status === 'pending');
    document.title = (pending.length ? '(' + pending.length + ') ' : '') + 'مرصد الدهان — الإدارة';
    $('reqBadge').hidden = $('reqBellN').hidden = !pending.length; $('reqBadge').textContent = $('reqBellN').textContent = pending.length; $('reqBell').classList.toggle('alert', !!pending.length);
    // Not redrawn under someone writing a note.
    const typing = box => box.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && [...box.querySelectorAll('[data-request]')].every(x => pending.some(r => r.id === x.dataset.request)) && box.querySelectorAll('[data-request]').length === pending.length;
    const tag = (el, r) => { el.dataset.request = r.id; return el; };
    if (!typing($('breakRequests'))) $('breakRequests').replaceChildren(...(pending.length && state.view !== 'breaks' ? [h('div', { className: 'requests' }, h('h2', { textContent: 'طلبات بريك مستنية موافقة — ' + pending.length }),
      ...pending.map(r => { const more = h('button', { type: 'button', className: 'ghost small', textContent: 'التفاصيل' }); more.onclick = () => showRequest(r); return tag(h('div', { className: 'row' }, h('div', {}, h('b', { textContent: requestTitle(r) }), h('small', { className: 'request-line', textContent: requestLine(r.facts) })), h('span', { className: 'inline' }, more, requestActions(r))), r); }))] : []));
    if (!typing($('pendingRequests'))) $('pendingRequests').replaceChildren(...pending.map(r => tag(requestCard(r), r)));
    if (state.view !== 'breaks') return;
    let rows = state.requests.requests;
    if (state.day !== cairoToday() || state.to !== state.day) { const asked = periodQuery(); try { rows = (await api('/api/break-requests?' + asked)).requests; } catch (e) { showError(e); return; } if (asked !== periodQuery()) return; }
    requestRows = rows;
    const cnt = st => rows.filter(r => st.includes(r.status)).length, waits = rows.filter(r => r.decidedAt).map(r => (ms(r.decidedAt) - ms(r.createdAt)) / 1000);
    $('requestCards').replaceChildren(kpi('مستنية موافقة', pending.length, pending.length ? 'warn' : 'good'), kpi('اتوافق عليها', cnt(['approved', 'starting', 'completed']), 'good'),
      kpi('اترفضت', cnt(['rejected']), cnt(['rejected']) ? 'bad' : ''), kpi('انتهت أو اتلغت', cnt(['expired', 'cancelled'])), kpi('إجمالي الطلبات', rows.length, 'info'), kpi('متوسط وقت الرد', waits.length ? span(avg(waits)) : '—', '', waits.length ? 'أطول رد ' + span(most(waits, x => x)) : ''));
    table('breakRequestHistory', requestColumns, rows, { empty: 'مفيش طلبات بريك إضافي في الفترة دي', onRow: showRequest });
    } finally { requestsBusy = false; if (requestsAgain) { requestsAgain = false; refreshRequests(); } }
  }

  // ---------- ملخص اليوم ----------
  async function renderDay() {
    const d = await dayData(), hd = d.history, r = hd.report;
    $('dayNote').textContent = (r ? 'فترة التشغيل ' + periodLabel() + ' من 9 ص لحد 9 ص اليوم اللي بعده (التشغيل لحد 2 الفجر) · آخر سحب للسجل ' + stamp(r.importedAt) + (r.verifiedTotal ? '' : ' · السجل غير مكتمل التحقق') + (r.missingCalendarDates?.length ? ' · ناقص سجل يوم ' + r.missingCalendarDates.join('، ') : '') : 'مفيش سجل أرابيكس محفوظ لليوم ده؛ أرقام المكالمات والانتظار هتظهر لما الموصل يسحب السجل.');
    $('dayCards').replaceChildren(...(r ? [kpi('مكالمات محتسبة', r.calls, 'info', r.shortAbandoned + ' فائتة قصيرة ≤10 ث مش محسوبة'), kpi('تم الرد', r.answered, 'good'), kpi('فائتة محتسبة', r.abandoned, r.abandoned ? toneLow(r.abandonmentRate, 5, 10) : 'good'),
      kpi('الرد خلال 10 ث', pct(r.sla), toneHigh(r.sla, 80, 60)), kpi('متوسط انتظار الرد', secs(r.asa), toneLow(r.asa, 10, 20)), kpi('نسبة الفائتة', pct(r.abandonmentRate), toneLow(r.abandonmentRate, 5, 10)),
      kpi('متوسط مدة المكالمة', dur(r.meanCallSeconds)), kpi('خارج ساعات العمل', r.afterHours)] : []));
    const e = d.employees, sum = k => e.reduce((n, x) => n + (x[k] || 0), 0);
    const overBreak = e.filter(x => (x.overBreakDays ?? (x.breakSeconds > 1800 ? 1 : 0)) > 0).length;
    $('teamCards').replaceChildren(kpi('موظفين اشتغلوا', e.length, 'info'), kpi('إجمالي ساعات العمل', dur(sum('workSeconds'))), kpi('وقت المكالمات', dur(sum('callSeconds')), 'on_call'), kpi('وقت المتاح', dur(sum('readySeconds')), 'ready'),
      kpi('إجمالي البريك', dur(sum('breakSeconds')), 'break', overBreak ? overBreak + ' موظف عدّى 30 دقيقة في يوم واحد على الأقل' : ''), kpi('برّه التحويلة — للتوضيح بس', dur(e.reduce((n, x) => n + outTotal(x), 0)), 'unknown', outDetail({ gapSeconds: sum('gapSeconds'), outArabicssSeconds: sum('outArabicssSeconds'), outExtensionSeconds: sum('outExtensionSeconds'), outBrowserSeconds: sum('outBrowserSeconds') }) || 'مش داخل في أي حساب'),
      kpi('إجمالي عدم الإتاحة', dur(sum('breakSeconds') + e.reduce((n, x) => n + outTotal(x), 0)), 'break', 'بريك + برّه التحويلة'),
      kpi('مكالمات من غير موظف مسجل', (hd.unattributed || []).length, (hd.unattributed || []).length ? 'bad' : 'good'));
    compareDay(r).catch(() => {});
    if ($('dayChart')) C.slots($('dayChart'), d.slots.filter(x => x.operating));
    const qs = (hd.queues || []).filter(q => q.calls), maxQ = Math.max(1, ...qs.map(q => q.calls));
    $('queueBars').replaceChildren(h('div', { className: 'ranks' }, ...qs.sort((a, b) => b.calls - a.calls).map(q => h('div', { className: 'r' }, h('span', { textContent: q.label + ' · ' + q.calls + ' مكالمة' }), h('small', { className: 'muted', textContent: 'رد خلال 10ث ' + pct(q.sla) + ' · فائتة ' + q.abandoned }), C.meter(q.calls, maxQ)))));
    table('queueTable', queueColumns, hd.queues || []);
    const rank = (title, list, value, show, color) => { const max = Math.max(1, ...list.map(value)); return [h('h3', { textContent: title }), !list.length ? h('p', { className: 'muted', textContent: 'مفيش لسه' }) : h('div', { className: 'ranks' }, ...list.map(x => h('div', { className: 'r' }, h('span', { textContent: x.name }), h('b', { textContent: show(x) }), C.meter(value(x), max, color))))]; };
    const top = (k, n = 5) => [...e].filter(x => x[k] > 0).sort((a, b) => b[k] - a[k]).slice(0, n);
    $('dayRanks').replaceChildren(...rank('أكتر مكالمات', top('calls'), x => x.calls, x => x.calls, 'var(--call)'), ...rank('أطول بريك', top('breakSeconds'), x => x.breakSeconds, x => dur(x.breakSeconds), 'var(--break)'),
      ...rank('أكتر وقت برّه التحويلة (للتوضيح)', [...e].filter(x => outTotal(x) > 0).sort((a, b) => outTotal(b) - outTotal(a)).slice(0, 5), outTotal, x => dur(outTotal(x)), 'var(--unknown)'));
  }

  // The same length of time just before (yesterday for a day): an arrow on each headline number, green when better.
  const prevRange = () => { const n = Math.round((Date.parse(state.to) - Date.parse(state.day)) / 864e5) + 1, sh = k => new Date(Date.parse(state.day + 'T12:00:00Z') - k * 864e5).toISOString().slice(0, 10); return [sh(n), sh(1)]; };
  function deltaEl(cur, before, lowerBetter, fmt = v => Math.round(v * 10) / 10) {
    if (cur == null || before == null) return null;
    const d = cur - before; if (Math.abs(d) < 0.05) return h('small', { className: 'delta same', textContent: '= زي اللي قبلها' });
    return h('small', { className: 'delta ' + ((lowerBetter ? d < 0 : d > 0) ? 'up' : 'down'), textContent: (d > 0 ? '▲ ' : '▼ ') + fmt(Math.abs(d)) + ' عن اللي قبلها' });
  }
  async function compareDay(r) {
    if (!r) return;
    const [f, t] = prevRange(), view = state.view, key = state.day + state.to;
    const before = await cached('day:' + f + ':' + t, 600000, () => api('/api/day?from=' + f + '&to=' + t + (f === t ? '' : '&ready=1')));   // a longer period is compared only when the one before it is already kept
    let p = before.history?.report, at = '';
    // Today is not over: its counts are set against yesterday's up to the same half hour (12-29: «▼ 73» at 6 PM was yesterday's whole day).
    if (p && state.day === state.to && state.day === cairoToday() && (before.slots || []).length) {
      const read = ms(r.importedAt) || serverNow(), upTo = before.slots.filter(s => ms(s.start) + 1800000 <= read - 86400000), n = k => upTo.reduce((x, s) => x + (s[k] || 0), 0);
      p = { ...p, calls: n('calls'), answered: n('answered'), abandoned: n('abandoned') }; at = 'امبارح لحد نفس الوقت';
    }
    if (!p || state.view !== view || state.day + state.to !== key) return;
    const map = { 'مكالمات محتسبة': ['calls'], 'تم الرد': ['answered'], 'فائتة محتسبة': ['abandoned', true], 'الرد خلال 10 ث': ['sla', false, v => v.toFixed(1) + '%'], 'متوسط انتظار الرد': ['asa', true, v => v.toFixed(1) + ' ث'], 'نسبة الفائتة': ['abandonmentRate', true, v => v.toFixed(1) + '%'] };
    for (const card of $('dayCards').children) { const m = map[card.querySelector('span')?.textContent]; if (!m) continue; card.querySelector('.delta')?.remove(); const d = deltaEl(r[m[0]], p[m[0]], m[1], m[2]); if (d && at && !m[2]) d.textContent = d.textContent.replace('عن اللي قبلها', 'عن ' + at).replace('زي اللي قبلها', 'زي ' + at); if (d) card.append(d); }
  }

  // ---------- على مدار اليوم ----------
  const slotColumns = [
    { title: 'من', get: x => x.start, show: x => hm(x.start), type: 'datetime' }, { title: 'مكالمات محتسبة', get: x => x.calls, type: 'number' }, { title: 'تم الرد', get: x => x.answered, type: 'number' },
    { title: 'فائتة محتسبة', get: x => x.abandoned, type: 'number', cls: x => x.abandoned ? 'bad' : '' }, { title: 'فائتة قصيرة', get: x => x.shortAbandoned, type: 'number' },
    { title: 'الرد خلال 10 ث', get: x => x.sla, show: x => pct(x.sla), type: 'percent', cls: x => x.sla != null && x.sla < 60 ? 'bad' : x.sla != null && x.sla < 80 ? 'warn' : '' },
    { title: 'متوسط الانتظار (ث)', get: x => x.asa == null ? null : Math.round(x.asa * 10) / 10, type: 'number' },
    { title: 'متوسط المتاحين', get: x => x.ready, type: 'number', cls: x => x.calls && x.ready < 1 ? 'bad' : '' }, { title: 'متوسط في مكالمة', get: x => x.onCall, type: 'number' }, { title: 'متوسط في بريك', get: x => x.onBreak, type: 'number' },
    { title: 'أقصى منتظرين', get: x => x.waitingMax, type: 'number' },
    { title: 'حالتها مفتوحة (من وقت الدخول)', get: x => x.pendingCalls ?? 0, type: 'number' }];
  const hourRows = d => d.slots.filter(x => $('hoursAll').checked || x.operating);
  async function renderHours() {
    const d = await dayData(), list = hourRows(d);
    C.slots($('hoursChart'), list);
    const op = list.filter(x => x.operating && x.calls), peak = [...op].sort((a, b) => b.calls - a.calls)[0], worst = [...op].filter(x => x.sla != null).sort((a, b) => a.sla - b.sla)[0];
    const thin = op.filter(x => x.ready < 1).length, missedSlots = op.filter(x => x.abandoned).length, slot = x => x ? hm(x.start) : '—';
    $('hoursCards').replaceChildren(kpi('أعلى نص ساعة ضغط', peak ? peak.calls + ' مكالمة' : '—', 'info', peak ? 'من ' + slot(peak) + (d.lean ? ' · مجموع ' + d.days + ' يوم' : '') : ''), kpi('أقل رد خلال 10 ث', worst ? pct(worst.sla) : '—', worst ? toneHigh(worst.sla, 80, 60) : '', worst ? 'من ' + slot(worst) : ''),
      kpi('نص ساعات فيها فائتة', missedSlots, missedSlots ? 'warn' : 'good'), kpi('نص ساعات المتاحين فيها أقل من واحد', thin, thin ? 'bad' : 'good', 'في وقت فيه مكالمات'),
      kpi('أقصى متوسط في بريك مع بعض', op.length ? Math.max(...op.map(x => x.onBreak)) : '—', op.some(x => x.onBreak >= 2) ? 'warn' : ''));
    table('hoursTable', slotColumns, list);
  }
  $('hoursAll').onchange = () => renderHours().catch(showError);

  const queueColumns = [
    { title: 'نوع الطلب', get: q => q.label }, { title: 'رقم القائمة', get: q => q.queue },
    { title: 'محتسبة', get: q => q.calls, type: 'number' }, { title: 'تم الرد', get: q => q.answered, type: 'number' }, { title: 'فائتة', get: q => q.abandoned, type: 'number' },
    { title: 'الرد خلال 10 ث', get: q => q.sla, show: q => pct(q.sla), type: 'percent' }, { title: 'متوسط الانتظار (ث)', get: q => q.asa == null ? null : Math.round(q.asa * 10) / 10, type: 'number' },
    { title: 'نسبة الفائتة', get: q => q.abandonmentRate, show: q => pct(q.abandonmentRate), type: 'percent' }];

  // ---------- الموظفون ----------
  const teamRows = d => d.employees.map(e => ({ id: e.employeeId, name: e.name, calls: e.calls, answered: e.answered, aht: e.averageCallSeconds, work: e.workSeconds, ready: e.readySeconds,
    onCall: e.callSeconds, unknown: outTotal(e), outDetail: outDetail(e), breakSeconds: e.breakSeconds, breakCount: e.breakCount, overBreakDays: e.overBreakDays, fromHistory: e.fromHistory, firstLogin: e.firstLogin, lastLogout: e.lastLogout }));
  const teamColumns = [
    { title: 'الموظف', get: r => r.name }, { title: 'توزيع الوقت (نسبة الانشغال من وقت الشغل)', get: r => r.onCall + r.ready ? Math.round(r.onCall / (r.onCall + r.ready) * 100) : null, show: r => C.usage([{ state: 'ready', value: r.ready, label: 'متاح ' + dur(r.ready) }, { state: 'on_call', value: r.onCall, label: 'في مكالمة ' + dur(r.onCall) }, { state: 'break', value: r.breakSeconds, label: 'بريك ' + dur(r.breakSeconds) }]) },
    { title: 'نسبة الانشغال', get: r => r.onCall + r.ready ? Math.round(r.onCall / (r.onCall + r.ready) * 100) : null, show: r => r.onCall + r.ready ? Math.round(r.onCall / (r.onCall + r.ready) * 100) + '%' : '—', type: 'percent' },
    { title: 'مكالمات', get: r => r.calls, type: 'number' }, { title: 'تم الرد', get: r => r.answered, type: 'number' }, { title: 'رنّ عليه (من تتبع أرابيكس)', get: r => r.rang ?? -1, show: r => r.rang == null ? '—' : r.rang === r.answered ? String(r.rang) : r.rang + ' (ماردش ' + (r.rang - r.answered) + ')', type: 'number' }, { title: 'منها من سجل أرابيكس', get: r => r.fromHistory, type: 'number' },
    { title: 'متوسط مدة المكالمة', get: r => r.aht, show: r => dur(r.aht), type: 'duration' }, { title: 'مدة العمل', get: r => r.work, show: r => dur(r.work), type: 'duration' },
    { title: 'متاح', get: r => r.ready, show: r => dur(r.ready), type: 'duration' }, { title: 'في مكالمة', get: r => r.onCall, show: r => dur(r.onCall), type: 'duration' },
    { title: 'برّه التحويلة (للتوضيح — مش محسوب)', get: r => r.unknown, show: r => r.unknown ? h('span', { title: r.outDetail }, dur(r.unknown), h('small', { className: 'muted', textContent: ' ' + r.outDetail })) : '—', type: 'duration' },
    { title: 'البريك', get: r => r.breakSeconds, show: r => (r.overBreakDays ?? (r.breakSeconds > 1800 ? 1 : 0)) > 0 ? pill(dur(r.breakSeconds), 'warn') : dur(r.breakSeconds), type: 'duration' }, { title: 'عدد البريكات', get: r => r.breakCount, type: 'number' },
    { title: 'إجمالي عدم الإتاحة (بريك + برّه التحويلة)', get: r => (r.breakSeconds || 0) + (r.unknown || 0), show: r => dur((r.breakSeconds || 0) + (r.unknown || 0)), type: 'duration' },
    { title: 'أول دخول', get: r => r.firstLogin, show: r => clock(r.firstLogin), type: 'datetime' }, { title: 'آخر خروج', get: r => r.lastLogout, show: r => clock(r.lastLogout), type: 'datetime' }];
  async function renderTeam() {
    const d = await dayData(), rows = teamRows(d);
    // Karim 12-16: how many calls rang each employee (answered + rang and not answered), from Arabicss's own traces; one day only, one request.
    if (state.day === state.to) {
      const tr = await api('/api/trace-day?day=' + state.to).catch(() => null), got = new Map();
      for (const a of tr?.agents || []) if (a.employeeId != null) got.set(a.employeeId, (got.get(a.employeeId) || 0) + a.answered + a.rangNotAnswered + a.rangBusy);
      for (const r of rows) if (got.has(r.id)) r.rang = Math.max(got.get(r.id), r.answered || 0);
    }
    const busy = rows.filter(r => r.onCall + r.ready > 0).map(r => r.onCall / (r.onCall + r.ready) * 100);
    const answered = d.employees.reduce((n,e) => n + (e.answered || 0), 0);
    const teamAht = answered ? d.employees.reduce((n,e) => n + (e.talkSeconds || 0), 0) / answered : null;
    const topCalls = [...rows].sort((a, b) => b.calls - a.calls)[0], overBreak = rows.filter(r => (r.overBreakDays ?? (r.breakSeconds > 1800 ? 1 : 0)) > 0).length, gaps = rows.filter(r => r.unknown > 900).length;
    $('teamViewCards').replaceChildren(kpi('موظفين اشتغلوا', rows.length, 'info'), kpi('متوسط نسبة الانشغال', busy.length ? Math.round(avg(busy)) + '%' : '—', '', 'وقت المكالمات ÷ (المكالمات + المتاح)'),
      kpi('متوسط مدة المكالمة', dur(teamAht)), kpi('أكتر واحد مكالمات', topCalls ? topCalls.calls : '—', 'on_call', topCalls?.name || ''),
      kpi('عدّوا الـ 30 دقيقة بريك', overBreak, overBreak ? 'bad' : 'good'), kpi('برّه التحويلة أكتر من 15 د', gaps, gaps ? 'warn' : 'good', 'للتوضيح بس'));
    table('teamTable', teamColumns, rows, { onRow: r => { state.profile = r.id; show('profile'); } });
  }

  // ---------- ملف الموظف ----------
  const stateLabel = s => ['offline', 'unknown'].includes(s.state) && s.outKind ? (s.outKind === 'gap' && WHY[s.why]) || OUT[s.outKind] : STATE[s.state] || s.state;
  const segmentsOf = (d, id) => d.states.filter(s => s.employeeId === id).map(s => ({ from: ms(s.startedAt), to: ms(s.endedAt), state: s.state === 'offline' ? 'unknown' : s.state, label: stateLabel(s) }));
  const profileTables = {};
  async function renderProfile() {
    const d = await dayRows();
    const list = [...d.employees].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    if (!list.some(e => e.employeeId === state.profile)) state.profile = list[0]?.employeeId ?? null;
    $('profileEmployee').replaceChildren(...list.map(e => h('option', { value: e.employeeId, textContent: e.name, selected: e.employeeId === state.profile })));
    const body = $('profileBody');
    const e = list.find(x => x.employeeId === state.profile);
    AGENTS.renderProfileCard(e ? e.employeeId : null);   // Karim 12-12: the employee's own Arabicss card on his page
    if (!e) { body.replaceChildren(h('p', { className: 'muted', textContent: 'مفيش موظفين اشتغلوا في اليوم ده.' })); return; }
    const busy = e.callSeconds + e.readySeconds ? Math.round(e.callSeconds / (e.callSeconds + e.readySeconds) * 100) : null;
    const ses = d.sessions.filter(s => s.employeeId === e.employeeId && s.workStartedAt != null);
    const states = d.states.filter(s => s.employeeId === e.employeeId && s.durationSeconds >= 1).map(s => s.outsideHours ? { ...s, state: s.state + '_night' } : s).sort((a, b) => ms(a.startedAt) - ms(b.startedAt));
    const breaks = d.states.filter(b => b.employeeId === e.employeeId && b.state === 'break').sort((a, b) => ms(a.startedAt) - ms(b.startedAt));
    const calls = d.calls.filter(c => c.employeeId === e.employeeId);
    const parts = { cards: h('div', { className: 'cards' }), line: h('div'), sessions: h('div'), breaks: h('div'), states: h('div'), calls: h('div') };
    parts.cards.append(kpi('مكالمات', e.calls, 'info', e.fromHistory ? e.fromHistory + ' منها من سجل أرابيكس' : ''), kpi('متوسط مدة المكالمة', dur(e.averageCallSeconds), '', e.longCalls ? e.longCalls + ' مكالمة أطول من 4 دقايق' : ''), kpi('مدة العمل', dur(e.workSeconds)),
      kpi('متاح', dur(e.readySeconds), 'ready'), kpi('في مكالمة', dur(e.callSeconds), 'on_call'), kpi('نسبة الانشغال', busy == null ? '—' : busy + '%', '', 'وقت المكالمات ÷ (المكالمات + المتاح)'),
      kpi('البريك', dur(e.breakSeconds), (e.overBreakDays ?? (e.breakSeconds > 1800 ? 1 : 0)) > 0 ? 'bad' : 'break', e.breakCount + ' بريك'), kpi('برّه التحويلة — للتوضيح', dur(outTotal(e)), outTotal(e) > 900 ? 'warn' : '', outDetail(e) || 'مش داخل في أي حساب'), kpi('إجمالي عدم الإتاحة', dur((e.breakSeconds || 0) + outTotal(e)), 'break', 'بريك + برّه التحويلة'), kpi('أول دخول', clock(e.firstLogin)), kpi('آخر خروج', clock(e.lastLogout)));
    const w = d.window;
    // Zoomed to this employee's own hours, on the half hour.
    const segs = segmentsOf(d, e.employeeId), H = 1800000;
    const from = segs.length ? Math.max(ms(w.start), Math.floor((least(segs, x => x.from) - H) / H) * H) : ms(w.start);
    const to = segs.length ? Math.min(ms(w.end), Math.ceil((most(segs, x => x.to) + H) / H) * H) : ms(w.operatingEnd);
    C.timeline(parts.line, [{ name: e.name, segments: segs }], from, to);
    body.replaceChildren(parts.cards, h('article', { className: 'panel' }, h('h2', { textContent: 'خط اليوم' }), parts.line), h('div', { className: 'two' },
      h('article', { className: 'panel' }, h('h2', { textContent: 'الجلسات' }), parts.sessions), h('article', { className: 'panel' }, h('h2', { textContent: 'البريكات' }), parts.breaks)),
      h('article', { className: 'panel' }, h('h2', { textContent: 'المكالمات' }), parts.calls), h('article', { className: 'panel' }, h('h2', { textContent: 'كل الحالات خلال اليوم' }), parts.states));
    describeBreaks(d);
    profileTables.sessions = [sessionColumns, ses]; profileTables.breaks = [breakColumns.slice(1), breaks]; profileTables.calls = [callColumns.slice(1), calls]; profileTables.states = [stateColumns, states];
    table(parts.sessions, sessionColumns.slice(1), ses);
    table(parts.breaks, breakColumns.slice(1), breaks, { empty: 'مفيش بريك' });
    table(parts.calls, callColumns.slice(1), calls, { empty: 'مفيش مكالمات' });
    loadPaths(() => { if (parts.calls.isConnected) table(parts.calls, callColumns.slice(1), calls, { empty: 'مفيش مكالمات' }); });
    table(parts.states, stateColumns, states);
    // The same person's orders on Apex (via «توحيد الأسماء مع Apex»), entry errors and Talabat entry speed.
    const ordersBox = h('div');
    body.append(h('article', { className: 'panel' }, h('h2', { textContent: 'الأوردرات اللي ضربها' }), ordersBox));
    INS.employeeOrders(e.name, ordersBox);
  }
  $('profileEmployee').onchange = () => { state.profile = Number($('profileEmployee').value); renderProfile().catch(showError); };
  const stateColumns = [{ title: 'الحالة', get: s => { const night = /_night$/.test(s.state), base = { ...s, state: s.state.replace(/_night$/, '') };
    return (night ? stateLabel(base) + ' (بعد 2 الفجر)' : stateLabel(base)) + (['offline', 'unknown'].includes(base.state) ? ' — للتوضيح، مش محسوب' : ''); } }, { title: 'من', get: s => s.startedAt, show: s => clock(s.startedAt), type: 'datetime' }, { title: 'إلى', get: s => s.endedAt, show: s => clock(s.endedAt), type: 'datetime' }, { title: 'المدة', get: s => s.durationSeconds, show: s => dur(s.durationSeconds), type: 'duration' }];
  const sessionColumns = [{ title: 'الموظف', get: s => name(s.employeeId) }, { title: 'التحويلة', get: s => s.extension }, { title: 'البداية', get: s => s.workStartedAt ?? s.startedAt, show: s => stamp(s.workStartedAt ?? s.startedAt), type: 'datetime' },
    { title: 'النهاية', get: s => s.endedAt || s.observedThrough, show: s => s.running ? 'شغالة' : stamp(s.endedAt || s.observedThrough), type: 'datetime' },
    { title: 'المدة في اليوم', get: s => s.daySeconds, show: s => dur(s.daySeconds), type: 'duration' }, { title: 'انتهت إزاي', get: s => s.running ? 'شغالة' : s.closureKnown ? REASON[s.reason] || s.reason : 'من غير خروج مسجل — محسوبة لحد آخر حالة' }];
  const breakColumns = [{ title: 'الموظف', get: b => name(b.employeeId) }, { title: 'من', get: b => b.startedAt, show: b => clock(b.startedAt), type: 'datetime' }, { title: 'إلى', get: b => b.endedAt, show: b => b.running ? 'لسه في بريك' : clock(b.endedAt), type: 'datetime' },
    { title: 'البريك رقم', get: b => b.info?.n ?? null, type: 'number' }, { title: 'النوع', get: b => BREAK_KIND[b.breakKind] || 'غير مسجل' }, { title: 'شغل قبله', get: b => b.info?.work ?? null, show: b => span(b.info?.work), type: 'duration' }, { title: 'مكالمات قبله', get: b => b.info?.calls ?? null, type: 'number' },
    { title: 'المدة', get: b => b.durationSeconds, show: b => b.durationSeconds > 1200 ? pill(dur(b.durationSeconds), 'warn') : dur(b.durationSeconds), type: 'duration' }, { title: 'زيادة عن المسموح', get: b => b.allowedSeconds ? Math.max(0, b.durationSeconds - b.allowedSeconds) : null, show: b => !b.allowedSeconds ? '—' : b.durationSeconds > b.allowedSeconds ? pill(span(b.durationSeconds - b.allowedSeconds), 'bad') : 'لأ', type: 'duration' },
    { title: 'إجمالي بريكاته لحد هنا', get: b => b.info?.total ?? null, show: b => span(b.info?.total), type: 'duration' }, { title: 'متاحين وقتها', get: b => b.info?.ready ?? null, type: 'number', cls: b => b.info && b.info.ready < 2 ? 'bad' : '' }, { title: 'في بريك معاه', get: b => b.info?.with || '', cls: () => 'wrap' }, { title: 'ملاحظة', get: b => b.outsideHours ? 'بعد 2 الفجر' : '' }];
  // Each break in its place: which one of the day, the work and calls since the one before, and the team at that moment.
  // From the day already loaded: no request to the server.
  function describeBreaks(d) {
    if (d._breaks) return; Object.defineProperty(d, '_breaks', { value: true });
    const HOUR = 3600000, dayOf = t => Math.floor((t - ms(d.window.start)) / 86400000), by = (list, k) => { const m = new Map(); for (const x of list) (m.get(k(x)) || m.set(k(x), []).get(k(x))).push(x); return m; };
    const buckets = st => { const m = new Map(); for (const s of d.states) if (s.state === st) for (let t = Math.floor(ms(s.startedAt) / HOUR); t <= Math.floor(ms(s.endedAt) / HOUR); t++) (m.get(t) || m.set(t, []).get(t)).push(s); return m; };
    const ready = buckets('ready'), away = buckets('break'), at = (m, t, id) => new Set((m.get(Math.floor(t / HOUR)) || []).filter(s => s.employeeId !== id && ms(s.startedAt) <= t && t < ms(s.endedAt)).map(s => s.employeeId));
    const states = by(d.states, s => s.employeeId), calls = by(d.calls || [], c => c.employeeId);
    for (const [id, list] of states) {
      const breaks = list.filter(s => s.state === 'break').sort((a, b) => ms(a.startedAt) - ms(b.startedAt)), work = new Map(), called = by(calls.get(id) || [], c => dayOf(ms(c.startedAt)));   // by day: a month's breaks each read every state of the month and stopped the page (12-29)
      for (const s of list) if (s.state === 'ready' || s.state === 'on_call') for (let k = dayOf(ms(s.startedAt)); k <= dayOf(ms(s.endedAt)); k++) (work.get(k) || work.set(k, []).get(k)).push(s);
      let day = null, n = 0, total = 0, from = -Infinity;
      for (const b of breaks) {
        const t = ms(b.startedAt), k = dayOf(t);
        if (k !== day) { day = k; n = 0; total = 0; from = ms(d.window.start) + k * 86400000; }
        n++; total += b.durationSeconds;
        b.info = { n, total, work: (work.get(k) || []).reduce((x, s) => x + Math.max(0, Math.min(ms(s.endedAt), t) - Math.max(ms(s.startedAt), from)) / 1000, 0), calls: (called.get(k) || []).filter(c => ms(c.startedAt) >= from && ms(c.startedAt) < t).length,
          ready: at(ready, t, id).size, with: [...at(away, t, id)].map(name).join('، ') };
        from = ms(b.endedAt);
      }
    }
  }

  // ---------- الحضور والبريك ----------
  const att = {};
  async function renderAttendance() {
    const d = await dayRows(), w = d.window;
    const people = [...new Set([...d.employees.map(e => e.employeeId), ...d.sessions.filter(s => s.workStartedAt != null).map(s => s.employeeId)])];
    const rows = people.map(id => ({ id, name: name(id), segments: segmentsOf(d, id) })).filter(r => r.segments.length).sort((a, b) => least(a.segments, x => x.from) - least(b.segments, x => x.from));
    C.timeline($('dayTimeline'), rows, ms(w.start), Math.max(ms(w.operatingEnd), most(rows, r => most(r.segments, x => Math.min(x.to, ms(w.end))))), { onName: r => { state.profile = r.id; show('profile'); } });
    describeBreaks(d);
    const breaks = d.states.filter(s => s.state === 'break').sort((a, b) => ms(a.startedAt) - ms(b.startedAt));
    att.totals = d.employees.filter(e => e.breakSeconds || e.breakCount || outTotal(e)).map(e => { const mine = breaks.filter(b => b.employeeId === e.employeeId); return { name: e.name, count: e.breakCount, total: e.breakSeconds, over: e.overBreakDays ?? (e.breakSeconds > 1800 ? 1 : 0), allowance: 1800 * (e.daysWorked || 1), longest: Math.max(0, ...mine.map(b => b.durationSeconds)), running: e.ongoingBreakSeconds, out: outTotal(e) }; }).sort((a, b) => b.total - a.total);
    const brk = breaks.filter(b => !b.outsideHours), longest = brk.reduce((m, b) => b.durationSeconds > (m?.durationSeconds || 0) ? b : m, null);
    const unknownLogout = d.sessions.filter(s => s.workStartedAt != null && !s.running && !s.closureKnown).length;
    $('attendanceCards').replaceChildren(kpi('موظفين حضروا', rows.length, 'info'), kpi('عدد البريكات', brk.length, 'break'), kpi('إجمالي البريك', dur(brk.reduce((n, b) => n + b.durationSeconds, 0)), 'break'), kpi('إجمالي عدم الإتاحة', dur(brk.reduce((n, b) => n + b.durationSeconds, 0) + d.employees.reduce((n, e) => n + outTotal(e), 0)), 'break', 'بريك + برّه التحويلة'),
      kpi('عدّوا الـ 30 دقيقة', att.totals.filter(x => x.over > 0).length, att.totals.some(x => x.over > 0) ? 'bad' : 'good'), kpi('أطول بريك', longest ? dur(longest.durationSeconds) : '—', longest && longest.durationSeconds > 1200 ? 'warn' : '', longest ? name(longest.employeeId) : ''),
      kpi('جلسات خلصت من غير خروج مسجل', unknownLogout, unknownLogout ? 'warn' : 'good'));
    table('breakTotals', att.totalColumns = [{ title: 'الموظف', get: x => x.name }, { title: 'عدد البريكات', get: x => x.count, type: 'number' }, { title: 'الإجمالي', get: x => x.total, show: x => x.over > 0 ? pill(dur(x.total), 'bad') : dur(x.total), type: 'duration' },
      { title: 'برّه التحويلة', get: x => x.out, show: x => dur(x.out), type: 'duration' }, { title: 'إجمالي عدم الإتاحة', get: x => x.total + x.out, show: x => dur(x.total + x.out), type: 'duration' },
      { title: 'أطول بريك', get: x => x.longest, show: x => x.longest > 1200 ? pill(dur(x.longest), 'warn') : dur(x.longest), type: 'duration' }, { title: 'من المسموح في الفترة', get: x => Math.round(x.total / x.allowance * 100) , show: x => C.meter(x.total, x.allowance, x.over > 0 ? 'var(--bad)' : 'var(--break)') }], att.totals, { empty: 'مفيش بريك' });
    // Moments with two or more on break at once, and how many were available then.
    const marks = breaks.filter(b => !b.outsideHours).flatMap(b => [[ms(b.startedAt), 1, b.employeeId], [ms(b.endedAt), -1, b.employeeId]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const on = new Map(), overlaps = [];
    let open = null;
    for (const [t, k, id] of marks) {
      if (open && on.size < 2) open = null;
      on.set(id, (on.get(id) || 0) + k); if (on.get(id) <= 0) on.delete(id);
      if (on.size >= 2 && !open) { open = { from: t, people: new Set(on.keys()), max: on.size }; overlaps.push(open); }
      else if (open) { for (const x of on.keys()) open.people.add(x); open.max = Math.max(open.max, on.size); if (on.size < 2) { open.to = t; open = null; } }
    }
    const readyBy = new Map(); for (const s of d.states) if (s.state === 'ready') for (let k = Math.floor(ms(s.startedAt) / 3600000); k <= Math.floor(ms(s.endedAt) / 3600000); k++) (readyBy.get(k) || readyBy.set(k, []).get(k)).push(s);
    att.overlaps = overlaps.filter(o => o.to && o.to - o.from >= 60000).map(o => {
      const mid = (o.from + o.to) / 2, ready = new Set((readyBy.get(Math.floor(mid / 3600000)) || []).filter(s => ms(s.startedAt) <= mid && mid < ms(s.endedAt)).map(s => s.employeeId)).size;
      return { from: new Date(o.from).toISOString(), to: new Date(o.to).toISOString(), seconds: (o.to - o.from) / 1000, max: o.max, names: [...o.people].map(name).join('، '), ready };
    });
    table('breakOverlaps', att.overlapColumns = [{ title: 'من', get: o => o.from, show: o => clock(o.from), type: 'datetime' }, { title: 'إلى', get: o => o.to, show: o => clock(o.to), type: 'datetime' }, { title: 'المدة', get: o => o.seconds, show: o => dur(o.seconds), type: 'duration' },
      { title: 'في بريك مع بعض', get: o => o.max, type: 'number', cls: o => o.max >= 3 ? 'bad' : 'warn' }, { title: 'متاحين وقتها', get: o => o.ready, type: 'number', cls: o => o.ready < 2 ? 'bad' : '' }, { title: 'مين', get: o => o.names, cls: () => 'wrap' }], att.overlaps, { empty: 'مفيش بريكات اتقابلت' });
    att.breaks = breaks;
    table('breakList', breakColumns, breaks, { empty: 'مفيش بريك' });
    att.sessions = d.sessions.filter(s => s.workStartedAt != null).sort((a, b) => (a.workStartedAt ?? 0) - (b.workStartedAt ?? 0));
    table('sessionList', sessionColumns, att.sessions);
  }

  // ---------- نهاية الشيفت ----------
  const DECISION = { include: 'محسوب عليه (خرج قبل ميعاده)', exclude: 'الشيفت خلص فعلًا' };
  // For the decision: when the shift was to end, how early the session ended, its calls, and whether he came back after it.
  const shiftGap = s => s.running || s.shiftEnd == null ? null : Math.round((s.shiftEnd - ms(s.endedAt || s.observedThrough)) / 1000);
  const shiftColumns = [...sessionColumns, { title: 'نهاية الشيفت في الجدول', get: s => s.shiftEnd == null ? null : new Date(s.shiftEnd).toISOString(), show: s => s.shiftEnd == null ? 'مفيش جدول' : hm(s.shiftEnd), type: 'datetime' },
    { title: 'قبل الميعاد بـ', get: s => { const g = shiftGap(s); return g == null ? null : Math.max(0, g); }, show: s => { const g = shiftGap(s); return g == null ? '—' : g > 300 ? pill(span(g), 'warn') : 'في ميعاده'; }, type: 'duration' },
    { title: 'مكالمات الجلسة', get: s => s.callCount ?? null, type: 'number' }, { title: 'دخل تاني بعدها', get: s => s.backAt || null, show: s => s.backAt ? hm(s.backAt) : 'لأ', type: 'datetime' }, { title: 'قرار المشرف', get: s => s.decision ? DECISION[s.decision.action] + ' — ' + s.decision.note : '', show: s => s.decision ? h('span', {}, pill(DECISION[s.decision.action], s.decision.action === 'include' ? 'warn' : 'ok'), ' ' + s.decision.note + ' · ' + (s.decision.decidedBy || '')) : s.running || s.closureKnown ? '—' : pill('مستني قرار', 'info') }];
  let shiftRows = [];
  async function renderShifts() {
    const d = await dayRows();
    shiftRows = d.sessions.filter(s => s.workStartedAt != null).sort((a, b) => (a.workStartedAt ?? 0) - (b.workStartedAt ?? 0));
    const perSession = new Map(); for (const c of d.calls || []) if (c.sessionId != null) perSession.set(String(c.sessionId), (perSession.get(String(c.sessionId)) || 0) + 1);
    for (const s of shiftRows) { s.callCount = perSession.get(String(s.id)) || 0; const back = shiftRows.find(x => x.employeeId === s.employeeId && x !== s && x.workStartedAt > s.workStartedAt); s.backAt = back ? new Date(back.workStartedAt).toISOString() : null; }
    const cols = canWrite() ? [...shiftColumns, { title: '', get: () => '', show: s => s.running ? '' : h('span', { className: 'inline' }, btn('محسوب عليه', () => decide(s, 'include')), btn('الشيفت خلص', () => decide(s, 'exclude'))) }] : shiftColumns;
    table('shiftTable', cols, shiftRows);
    const ended = shiftRows.filter(s => !s.running), open = ended.filter(s => !s.closureKnown && !s.decision);
    // Same extension, one employee after another.
    const byExt = new Map();
    for (const s of shiftRows) if (s.extension) { if (!byExt.has(s.extension)) byExt.set(s.extension, []); byExt.get(s.extension).push(s); }
    const hand = [];
    for (const [ext, list] of byExt) for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      if (a.employeeId === b.employeeId) continue;
      const end = ms(a.endedAt || a.observedThrough), start = b.workStartedAt;
      hand.push({ ext, prev: name(a.employeeId), end, next: name(b.employeeId), start, gap: (start - end) / 1000, open: a.running });
    }
    table('handoverTable', [{ title: 'التحويلة', get: x => x.ext }, { title: 'الموظف السابق', get: x => x.prev }, { title: 'خرج', get: x => x.end, show: x => x.open ? 'لسه شغال' : clock(new Date(x.end).toISOString()), type: 'datetime' },
      { title: 'الموظف التالي', get: x => x.next }, { title: 'دخل', get: x => x.start, show: x => clock(new Date(x.start).toISOString()), type: 'datetime' },
      { title: 'الفرق', get: x => x.gap, show: x => x.open || x.gap < 0 ? pill('اتنين على نفس التحويلة في نفس الوقت', 'bad') : dur(x.gap), type: 'duration' }], hand, { empty: 'مفيش تبديل على نفس التحويلة' });
    const clash = hand.filter(x => x.open || x.gap < 0).length;
    $('shiftCards').replaceChildren(kpi('جلسات', shiftRows.length, 'info', shiftRows.filter(s => s.running).length + ' شغالة دلوقتي'), kpi('خلصت بخروج مسجل', ended.filter(s => s.closureKnown).length, 'good'),
      kpi('مستنية قرار', open.length, open.length ? 'warn' : 'good', 'خلصت من غير خروج مسجل'), kpi('قرارات المشرف', ended.filter(s => s.decision && !s.decision.auto).length), kpi('اتحددت من الجدول', ended.filter(s => s.decision?.auto).length, 'info'),
      kpi('اتنين على تحويلة واحدة', clash, clash ? 'bad' : 'good'), kpi('تبديل على نفس التحويلة', hand.length));
  }
  async function decide(s, action) {
    const gap = shiftGap(s), facts = [name(s.employeeId), s.shiftEnd == null ? 'مفيش ميعاد في الجدول' : 'ميعاد النهاية ' + hm(s.shiftEnd) + (gap > 300 ? ' — خرج قبله بـ ' + span(gap) : ' — في ميعاده'), 'آخر حالة ' + clock(s.endedAt || s.observedThrough), (s.callCount ?? 0) + ' مكالمة', s.backAt ? 'دخل تاني ' + hm(s.backAt) : 'مادخلش تاني'].join('\n');
    const note = prompt(facts + '\n\n' + (action === 'include' ? 'الجلسة دي هتتحسب عليه (خرج قبل ميعاده).' : 'تأكيد إن الشيفت خلص.') + ' اكتب السبب:');
    if (!note || !note.trim()) return;
    try { await api('/api/shifts', { method: 'POST', body: { action, note: note.trim(), sessionId: Number(s.id), employeeId: s.employeeId, requestId: crypto.randomUUID() } }); await dayRows(true); renderShifts(); } catch (e) { alert(e.message); }
  }

  // ---------- المكالمات ----------
  const phoneCell = v => window.MarsadPhone && v ? window.MarsadPhone(v) : v || '—';
  // How each answered call reached the employee, from Arabicss's traces: read once for the day shown, after the table is drawn.
  let pathDay = '', pathList = null;
  const last10 = v => String(v || '').replace(/\D/g, '').slice(-10);
  const pathOf = c => { if (!pathList) return null; if (c._path !== undefined && c._pathOf === pathList) return c._path; const p = last10(c.phone), at = Date.parse(c.startedAt), hit = (pathList.get(p) || []).filter(x => Math.abs(x.at - at) <= 30000).sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0] || null; Object.defineProperty(c, '_path', { value: hit, configurable: true }); Object.defineProperty(c, '_pathOf', { value: pathList, configurable: true }); return hit; };
  async function loadPaths(redraw) {
    if (state.day !== state.to) { pathDay = ''; pathList = null; return; }
    const day = state.to; if (pathDay === day && pathList && Date.now() - pathList.at < 60000) return;
    const d = await api('/api/call-paths?day=' + day).catch(() => null); if (!d || !d.list || state.to !== day || state.day !== day) return;
    const m = new Map(); for (const x of d.list) if (x.p) (m.get(x.p) || m.set(x.p, []).get(x.p)).push(x);
    m.at = Date.now(); m.hangSec = d.hangSec || 0; pathDay = day; pathList = m; redraw();
  }
  const hungNow = x => !!(x && pathList?.hangSec && x.by === 'agent' && x.talk != null && x.talk <= pathList.hangSec);
  const alsoText = x => (x?.also || []).map(a => (a.ph || 'مكالمة') + (a.to ? ' (رد عليها ' + a.to + ')' : ' (محدش رد عليها)')).join('، ');
  const callColumns = [
    { title: 'الموظف', get: c => c.employee || name(c.employeeId) }, { title: 'التحويلة', get: c => c.extension }, { title: 'الرقم', get: c => c.phone, show: c => phoneCell(c.phone) },
    { title: 'البداية', get: c => c.startedAt, show: c => stamp(c.startedAt), type: 'datetime' },
    { title: 'المدة', get: c => c.complete ? c.durationSeconds : null, show: c => c.complete ? dur(c.durationSeconds) : 'بدون نهاية مسجلة', type: 'duration' },
    { title: 'النوع', get: c => ({ incoming: 'وارد', outgoing: 'صادر' }[c.callType] || '—') }, { title: 'الطابور', get: c => c.queue ? QUEUE(c.queue) : '—' },
    { title: 'المصدر', get: c => c.source === 'history' ? 'من سجل أرابيكس' : c.source === 'manual' ? 'اتنسبت يدوي' + (c.assignedBy ? ' — ' + c.assignedBy : '') : 'الإضافة' },
    { title: 'رنّت قبل ما يرد', get: c => pathOf(c)?.ring ?? null, show: c => { const x = pathOf(c); return x?.ring == null ? '—' : Math.round(x.ring / 100) / 10 + ' ث'; }, type: 'number' },
    { title: 'رنّت قبله على', get: c => (pathOf(c)?.before || []).map(b => b.n + (b.busy ? ' (كان مشغول)' : '')).join('، '), cls: () => 'wrap' },
    { title: 'مين قفل', get: c => { const x = pathOf(c), who = ({ agent: 'الموظف', caller: 'العميل' })[x?.by] || ''; return who && hungNow(x) ? who + ' — بعد ' + x.talk + ' ث من الرد' : who; }, cls: c => hungNow(pathOf(c)) ? 'bad' : '' },
    { title: 'مكالمة تانية رنّت عليه وقتها', get: c => alsoText(pathOf(c)), cls: () => 'wrap' },
    { title: 'ملاحظة', get: c => c.outsideHours ? 'خارج ساعات التشغيل' : '' }];
  function filteredCalls(d) {
    const q = $('callSearch').value.trim(), emp = $('callEmployee').value, st = $('callStatus').value;
    return d.calls.filter(c => (!emp || c.employeeId === Number(emp)) && (!st || (st === 'complete') === c.complete) && (!q || (name(c.employeeId) + ' ' + c.phone).includes(q)));
  }
  // Past a week the numbers come from the kept days; the calls one by one (thousands of rows) are read only when they are asked for (12-29).
  let callsAsked = '';
  async function renderCalls() {
    const filtering = $('callSearch').value.trim() || $('callEmployee').value || $('callStatus').value;
    const lean = await dayData();
    if (lean.lean && lean.days > 7 && !filtering && callsAsked !== rowsKey() && !cache.has(rowsKey())) return renderCallTotals(lean);
    const d = await dayRows(), list = filteredCalls(d), done = list.filter(c => c.complete);
    $('callsNote').textContent = list.length + ' مكالمة · متوسط المدة ' + dur(done.length ? done.reduce((n, c) => n + c.durationSeconds, 0) / done.length : null);
    table('callsTable', callColumns, list);
    loadPaths(() => table('callsTable', callColumns, filteredCalls(d)));
    const filtered = $('callSearch').value.trim() || $('callEmployee').value || $('callStatus').value;
    const r = d.history.report, longCalls = done.filter(c => c.durationSeconds > 240).length, outgoing = list.filter(c => c.callType === 'outgoing').length;
    // The totals: the same numbers as the day summary (Arabicss record); with a filter, the filtered calls.
    $('callsCards').replaceChildren(...(r && !filtered ? [
      kpi('إجمالي المكالمات', r.calls, 'info', 'نفس رقم ملخص اليوم'), kpi('اترد عليها', r.answered, 'good'),
      kpi('فائتة', r.abandoned, r.abandoned ? toneLow(r.abandonmentRate, 5, 10) : 'good', 'نسبة الفائتة ' + pct(r.abandonmentRate)),
      kpi('صادرة', outgoing), kpi('متوسط مدة المكالمة', dur(r.meanCallSeconds)), kpi('أطول من 4 دقايق', longCalls, longCalls ? 'warn' : ''),
      kpi('فائتة قصيرة ≤10 ث', r.shortAbandoned, '', 'مش محسوبة'), kpi('خارج ساعات العمل', r.afterHours),
      ...(r.pendingCalls ? [kpi('حالتها لسه مفتوحة', r.pendingCalls, 'warn', 'من وقت الدخول؛ خارج الإجمالي والفائتة')] : [])
    ] : [
      kpi('المكالمات', list.length, 'info', filtered ? 'حسب الفلتر' : ''), kpi('اترد عليها', done.length, 'good'), kpi('صادرة', outgoing),
      kpi('متوسط المدة', dur(avg(done.map(c => c.durationSeconds)))), kpi('أطول من 4 دقايق', longCalls, longCalls ? 'warn' : '')
    ]));
    C.bars($('callsChart'), hourly(list, c => cairoHour(c.startedAt), g => ({ inc: g.filter(c => c.callType !== 'outgoing').length, out: g.filter(c => c.callType === 'outgoing').length })),
      [{ key: 'inc', label: 'واردة', color: '--call' }, { key: 'out', label: 'صادرة', color: '--accent' }]);
    const per = new Map(); for (const c of list) { const k = c.employeeId; const x = per.get(k) || { name: c.employee || name(k), calls: 0, talk: 0 }; x.calls++; if (c.complete) x.talk += c.durationSeconds; per.set(k, x); }
    $('callsRanks').replaceChildren(rankList([...per.values()].sort((a, b) => b.calls - a.calls).slice(0, 8), x => x.calls, x => x.calls + ' · ' + dur(x.talk), 'var(--call)'));
    renderUnattributed(d);
  }

  // Answered calls nobody was signed in for: grouped into stretches (same extension, < 30 min apart), each with the
  // most likely employee from the day's data, assignable in one click (the whole stretch or call by call).
  const CONF = { high: ['ثقة عالية', 'ok'], medium: ['ثقة متوسطة', 'info'], low: ['ثقة ضعيفة', 'warn'], none: ['مفيش ترشيح', ''] };
  function renderCallTotals(d) {
    const r = d.history.report, sum = k => d.employees.reduce((n, e) => n + (e[k] || 0), 0), longCalls = sum('longCalls');
    $('callsNote').textContent = 'الأرقام فوق للفترة كلها (' + d.days + ' يوم).';
    $('callsCards').replaceChildren(...(r ? [kpi('إجمالي المكالمات', r.calls, 'info', 'نفس رقم ملخص اليوم'), kpi('اترد عليها', r.answered, 'good'),
      kpi('فائتة', r.abandoned, r.abandoned ? toneLow(r.abandonmentRate, 5, 10) : 'good', 'نسبة الفائتة ' + pct(r.abandonmentRate)), kpi('صادرة', sum('outbound')), kpi('متوسط مدة المكالمة', dur(r.meanCallSeconds)),
      kpi('أطول من 4 دقايق', longCalls, longCalls ? 'warn' : ''), kpi('فائتة قصيرة ≤10 ث', r.shortAbandoned, '', 'مش محسوبة'), kpi('خارج ساعات العمل', r.afterHours)] : []));
    const hours = new Map(); for (const s of d.slots) { const k = cairoHour(s.start), x = hours.get(k) || { answered: 0, missed: 0 }; x.answered += s.answered; x.missed += s.abandoned; hours.set(k, x); }
    C.bars($('callsChart'), DAY_HOURS.filter(k => hours.has(k) && (k >= 9 || k < 3)).map(k => ({ label: hourLabel(k), values: hours.get(k), tip: null })), [{ key: 'answered', label: 'اترد عليها', color: '--call' }, { key: 'missed', label: 'فائتة', color: '--bad' }]);
    $('callsRanks').replaceChildren(rankList([...d.employees].sort((a, b) => b.calls - a.calls).slice(0, 8), x => x.calls, x => x.calls + ' · ' + dur(x.talkSeconds), 'var(--call)'));
    const b = h('button', { type: 'button', textContent: 'اعرض المكالمات واحدة واحدة' });
    b.onclick = () => { callsAsked = rowsKey(); b.disabled = true; b.textContent = 'جارٍ التحميل…'; renderCalls().then(() => syncStatus(true)).catch(e => { callsAsked = ''; showError(e); renderCallTotals(d); }); };
    $('callsTable').replaceChildren(b);
    renderUnattributed(d);
  }
  function renderUnattributed(d) {
    const u = d.history.unattributed || [], done = d.history.assigned || [];
    $('unattributedNote').textContent = u.length ? u.length + ' مكالمة اترد عليها في أرابيكس وقت ما مكانش فيه موظف مسجل في المرصد على التحويلة. المرصد رشّح مين غالبًا ردّ عليها من شغل اليوم (مين كان على التحويلة قبلها أو بعدها، ومين كان برّه أو منقطع وقتها، ومين مستحيل يكون هو لأنه كان شغال على تحويلة تانية). اختار وانسب.'
      : done.length ? 'كل المكالمات اتنسبت.' : 'كل المكالمات المردود عليها في سجل أرابيكس معروف مين ردّ عليها.';
    const groups = new Map(); for (const x of u) { const k = (x.businessDate || '') + ':' + x.group; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
    const assign = async (keys, employeeId, btn) => {
      if (!employeeId) return alert('اختار الموظف');
      btn.disabled = true; btn.textContent = 'جارٍ النسب…';
      try { await api('/api/call-assignments', { method: 'POST', body: { action: 'assign', keys, employeeId: Number(employeeId) } }); await dayRows(true); await renderCalls(); }
      catch (e) { btn.disabled = false; btn.textContent = 'تعذر: ' + e.message; }
    };
    const picker = sug => {
      const sel = h('select', { ariaLabel: 'الموظف' }, h('option', { value: '', textContent: 'اختار الموظف…' }));
      if (sug.length) sel.append(h('optgroup', { label: 'المرشحين' }, ...sug.map(x => h('option', { value: x.employeeId, textContent: x.name }))));
      sel.append(h('optgroup', { label: 'كل الموظفين' }, ...state.employees.filter(e => e.active && !sug.some(x => x.employeeId === e.id)).map(e => h('option', { value: e.id, textContent: e.name }))));
      if (sug[0]) sel.value = String(sug[0].employeeId);
      return sel;
    };
    const cards = [...groups.values()].map(items => {
      const g = items[0], sug = g.suggestions || [], [cl, ck] = CONF[g.confidence || 'none'];
      const sel = picker(sug), all = h('button', { type: 'button', textContent: items.length > 1 ? 'انسب الـ ' + items.length + ' مكالمات' : 'انسب المكالمة' });
      all.onclick = () => assign(items.map(x => x.key), sel.value, all);
      const head = h('div', { className: 'inline' }, h('strong', { textContent: (g.extension ? 'تحويلة ' + g.extension : 'من غير تحويلة') + ' · ' + (items.length > 1 ? 'من ' + ampm(g.groupFrom) + ' لـ ' + ampm(g.groupTo) + ' · ' + items.length + ' مكالمات' : ampm(g.time)) + (g.businessDate ? ' · ' + g.businessDate : '') }), pill(cl, ck));
      const why = sug.length ? h('div', { className: 'stack' }, ...sug.map((x, n) => h('small', { className: n ? 'muted' : '', textContent: (n ? '' : '⭐ ') + x.name + ': ' + x.reasons.join(' · ') + (x.conflicts ? ' — بس كان شغال على تحويلة تانية وقت ' + x.conflicts + ' منهم' : '') })))
        : h('small', { className: 'muted', textContent: 'مفيش حد اشتغل على التحويلة دي ولا كان برّه وقتها؛ اختار يدوي.' });
      const list = h('details', {}, h('summary', { textContent: 'المكالمات (' + items.length + ') — تقدر تنسب كل واحدة لوحدها' }),
        ...items.map(x => { const one = picker(sug), b = h('button', { type: 'button', className: 'ghost', textContent: 'انسب' }); b.onclick = () => assign([x.key], one.value, b);
          return h('div', { className: 'inline' }, h('span', { textContent: ampm(x.time) + ' · ' + x.phone + ' · ' + QUEUE(x.queue) }), canWrite() ? one : '', canWrite() ? b : ''); }));
      return h('div', { className: 'panel' }, head, why, canWrite() ? h('div', { className: 'inline' }, sel, all) : '', list);
    });
    const undo = async (keys, btn) => { btn.disabled = true; try { await api('/api/call-assignments', { method: 'POST', body: { action: 'remove', keys } }); await dayRows(true); await renderCalls(); } catch (e) { btn.disabled = false; btn.textContent = e.message; } };
    const doneBox = h('div');
    if (done.length) table(doneBox, [{ title: 'الوقت', get: x => ampm(x.time) }, { title: 'الرقم', get: x => x.phone }, { title: 'التحويلة', get: x => x.extension || '—' }, { title: 'اتنسبت لـ', get: x => x.name },
      { title: 'بواسطة', get: x => x.by + ' · ' + stamp(x.decidedAt) }, { title: '', get: () => '', show: x => { if (!canWrite()) return '—'; const b = h('button', { type: 'button', className: 'ghost', textContent: 'تراجع' }); b.onclick = () => undo([x.key], b); return b; } }], done);
    $('unattributedTable').replaceChildren(...cards, done.length ? h('h3', { textContent: 'اتنسبت يدوي — ' + done.length }) : '', doneBox);
  }

  // ---------- الفائتة ----------
  const missedColumns = [
    { title: 'اليوم', get: m => m.businessDate || state.to },
    { title: 'الوقت', get: m => ampm(m.end || m.start) }, { title: 'الرقم', get: m => m.phone, show: m => phoneCell(m.phone) }, { title: 'نوع الطلب', get: m => m.queueLabel },
    { title: 'الانتظار', get: m => m.waitSeconds, show: m => dur(m.waitSeconds), type: 'duration' }, { title: 'التصنيف', get: m => MISSED[m.classification] || m.classification, show: m => pill(MISSED[m.classification] || m.classification, m.classification === 'counted' ? 'bad' : '') },
    { title: '', get: () => '', show: m => { const b = h('button', { className: 'ghost small', textContent: 'مين كان متاح؟' }); b.onclick = e => { e.stopPropagation(); showContext(m); }; return b; } }];
  async function renderMissed() {
    const hd = await dayHistory(), f = $('missedClass').value, all = hd.missed || [], r = hd.report;
    table('missedTable', missedColumns, all.filter(m => !f || m.classification === f), { empty: hd.report ? 'مفيش مكالمات فائتة' : 'مفيش سجل أرابيكس لليوم ده' });
    const by = k => all.filter(m => m.classification === k), counted = by('counted'), waits = counted.map(m => m.waitSeconds).filter(v => v != null);
    $('missedCards').replaceChildren(kpi('فائتة محتسبة', counted.length, counted.length ? toneLow(r?.abandonmentRate, 5, 10) : 'good', 'العميل استنى أكتر من 10 ث'), kpi('نسبة الفائتة', pct(r?.abandonmentRate), toneLow(r?.abandonmentRate, 5, 10)),
      kpi('قصيرة ≤10 ث', by('short_exempt').length, '', 'مش محسوبة'), kpi('خارج ساعات العمل', by('after_hours').length), kpi('متوسط انتظار اللي قفلوا', waits.length ? secs(avg(waits)) : '—', waits.length ? toneLow(avg(waits), 20, 40) : ''),
      kpi('أطول انتظار قبل ما يقفل', waits.length ? dur(most(waits, x => x)) : '—', waits.length && most(waits, x => x) > 60 ? 'bad' : ''));
    C.bars($('missedChart'), hourly(all.filter(m => m.classification !== 'after_hours'), m => textHour(m.end || m.start), g => ({ counted: g.filter(m => m.classification === 'counted').length, short: g.filter(m => m.classification === 'short_exempt').length })),
      [{ key: 'counted', label: 'محتسبة', color: '--bad' }, { key: 'short', label: 'قصيرة ≤10 ث', color: '--muted' }]);
    const qs = new Map(); for (const m of counted) { const x = qs.get(m.queueLabel) || { name: m.queueLabel, n: 0 }; x.n++; qs.set(m.queueLabel, x); }
    $('missedQueues').replaceChildren(qs.size ? rankList([...qs.values()].sort((a, b) => b.n - a.n), x => x.n, x => x.n + ' فائتة', 'var(--bad)') : h('p', { className: 'muted', textContent: 'مفيش فائتة محتسبة' }));
    FOLLOW.render();   // Karim 12-12: the missed calls and whether the customer came back
    IVR.render();   // Karim 12-11: the calls that left the voice menu before a queue, under the missed ones
  }
  async function showContext(m) {
    const dlg = $('contextDialog');
    $('contextTitle').textContent = ampm(m.end || m.start) + ' — ' + m.phone + ' — ' + m.queueLabel;
    $('contextNote').textContent = 'جارٍ المراجعة…'; $('contextTable').replaceChildren(); dlg.showModal();
    try {
      const c = await api('/api/missed?date=' + (m.businessDate || state.day) + '&index=' + m.index);
      $('contextNote').textContent = 'العميل دخل الطابور ' + clock(c.call.enteredAt) + ' وقفل ' + clock(c.call.leftAt) + ' بعد انتظار ' + dur(m.waitSeconds) + ' · ' + (c.readyCount ? c.readyCount + ' موظف كان متاح في الوقت ده' : 'مفيش موظف كان متاح')
        + (c.call.precision === 'minute' ? ' · توقيت السجل بالدقيقة، فالحالة اللي اتغيرت جوه نفس الدقيقة متعلّم عليها «غير محسومة».' : '');
      table('contextTable', [{ title: 'الموظف', get: e => e.name }, { title: 'لما العميل دخل', get: e => (STATE[e.atEntry] || e.atEntry) + (e.uncertain ? ' (غير محسومة)' : '') },
        { title: 'من بقاله', get: e => e.sinceSeconds, show: e => ['ready', 'on_call', 'break'].includes(e.atEntry) ? dur(e.sinceSeconds) : '—', type: 'duration' },
        { title: 'بقى متاح أثناء الانتظار', get: e => e.readyDuringWait ? 'أيوه من ' + clock(e.readyAt) : '—', cls: e => e.readyDuringWait ? 'warn' : '' },
        { title: 'لما العميل قفل', get: e => STATE[e.atExit] || e.atExit }, { title: 'التحويلة', get: e => e.extension || '—' }], c.employees, { empty: 'مفيش موظفين كانوا في الشيفت وقتها' });
    } catch (e) { $('contextNote').textContent = 'تعذر التحديد: ' + e.message; }
  }
  $('contextDialog').querySelector('[data-close]').onclick = () => $('contextDialog').close();

  // ---------- المتابعة والتقارير ----------
  const REVIEW = { new: ['جديدة', 'info'], in_progress: ['جاري المتابعة', 'warn'], resolved: ['اتحلت', 'ok'], reviewed: ['تمت المراجعة', ''] };
  let reviewRows = [];
  const reviewColumns = () => [{ title: 'التاريخ', get: r => r.date }, { title: 'الموضوع', get: r => r.title, cls: () => 'wrap' }, { title: 'الموظف', get: r => r.employeeId ? name(r.employeeId) : '—' },
    { title: 'الحالة', get: r => REVIEW[r.status]?.[0], show: r => !canWrite() ? pill(...REVIEW[r.status]) : (() => { const sel = h('select', { ariaLabel: 'الحالة' }, ...Object.entries(REVIEW).map(([k, [t]]) => h('option', { value: k, textContent: t, selected: k === r.status }))); sel.onclick = e => e.stopPropagation(); sel.onchange = async () => { try { await api('/api/reviews', { method: 'POST', body: { id: r.id, status: sel.value } }); renderFollowup(); } catch (e) { alert(e.message); } }; return sel; })() },
    { title: 'المسؤول', get: r => r.owner || '—' }, { title: 'الملاحظة', get: r => r.note || '', cls: () => 'wrap' }, { title: 'آخر تعديل', get: r => r.updatedAt, show: r => stamp(r.updatedAt) + (r.updatedBy ? ' · ' + r.updatedBy : ''), type: 'datetime' }];
  async function renderFollowup() {
    $('reviewForm').hidden = !canWrite(); $('saveReport').hidden = !canWrite();
    const [day, open, saved] = await Promise.all([api('/api/reviews?' + periodQuery()), api('/api/reviews?open=1'), api('/api/saved-reports?' + periodQuery())]);
    reviewRows = day.reviews;
    const st = (list, k) => list.filter(r => r.status === k).length;
    $('followupCards').replaceChildren(kpi('متابعات الفترة', day.reviews.length, 'info'), kpi('جديدة', st(day.reviews, 'new'), st(day.reviews, 'new') ? 'warn' : ''), kpi('جاري المتابعة', st(day.reviews, 'in_progress')),
      kpi('اتحلت', st(day.reviews, 'resolved') + st(day.reviews, 'reviewed'), 'good'), kpi('مفتوحة من أيام تانية', open.reviews.filter(r => r.date !== state.day).length, open.reviews.some(r => r.date !== state.day) ? 'warn' : 'good'), kpi('تقارير محفوظة', saved.reports.length));
    table('reviewTable', reviewColumns(), day.reviews, { empty: 'مفيش متابعات لليوم ده' });
    table('openReviews', [...reviewColumns(), { title: 'مفتوحة من', get: r => Math.max(0, Math.round((Date.parse(cairoToday()) - Date.parse(r.date)) / 864e5)), show: r => { const n = Math.max(0, Math.round((Date.parse(cairoToday()) - Date.parse(r.date)) / 864e5)); return pill(n + ' يوم', n > 7 ? 'bad' : n > 2 ? 'warn' : ''); }, type: 'number' }], open.reviews.filter(r => r.date !== state.day), { empty: 'مفيش متابعات مفتوحة' });
    table('savedReports', [{ title: 'وقت الحفظ', get: r => r.createdAt, show: r => stamp(r.createdAt), type: 'datetime' }, { title: 'حفظه', get: r => r.filters?.by || '—' },
      { title: '', get: () => '', show: r => btn('تنزيل Excel', () => downloadSaved(r.id)) }], saved.reports, { empty: 'مفيش تقارير محفوظة لليوم ده' });
  }
  $('reviewForm').onsubmit = async e => {
    e.preventDefault(); const f = e.target.elements;
    try { await api('/api/reviews', { method: 'POST', body: { date: state.day, title: f.title.value.trim(), employeeId: f.employeeId.value || null, owner: f.owner.value.trim(), status: f.status.value, note: f.note.value.trim() } }); e.target.reset(); say('reviewNote', 'اتضافت'); renderFollowup(); } catch (x) { say('reviewNote', x.message); }
  };
  $('saveReport').onclick = async () => { try { await api('/api/saved-reports', { method: 'POST', body: { date: state.day, to: state.to } }); renderFollowup(); } catch (e) { alert(e.message); } };
  async function downloadSaved(id) {
    const r = await api('/api/saved-reports?id=' + id), p = r.payload, rep = p.report || {};
    const summary = [['مكالمات محتسبة', rep.calls], ['تم الرد', rep.answered], ['فائتة محتسبة', rep.abandoned], ['الرد خلال 10 ث %', rep.sla == null ? null : Math.round(rep.sla * 10) / 10], ['متوسط انتظار الرد (ث)', rep.asa == null ? null : Math.round(rep.asa * 10) / 10], ['نسبة الفائتة %', rep.abandonmentRate == null ? null : Math.round(rep.abandonmentRate * 10) / 10]];
    window.MarsadXlsx.download('تقرير-محفوظ-' + r.date + '-' + stamp(r.createdAt).replace(/[^\d]+/g, '-'), [
      { name: 'ملخص اليوم', columns: [{ title: 'المؤشر' }, { title: 'القيمة', type: 'number' }], rows: summary },
      { name: 'أداء الموظفين', columns: teamColumns.map(c => ({ title: c.title, type: c.type })), rows: teamRows(p).map(x => teamColumns.map(c => { const v = c.get(x); return v instanceof Node ? v.textContent : v; })) },
      { name: 'على مدار اليوم', columns: slotColumns.map(c => ({ title: c.title, type: c.type })), rows: (p.slots || []).map(x => slotColumns.map(c => c.get(x))) }]);
  }

  // ---------- حالة النظام ----------
  const AUDIT = { transfer_item_selected: 'اختيار صنف للتحويل', transfer_auto: 'إرسال أوردر إلى Apex', transfer_claim: 'استلام أوردر', transfer_release: 'ترك أوردر', transfer_entered: 'تسجيل أوردر يدويًا', apex_writer_result: 'رد Apex على التحويل', apex_auto_cancel: 'الإلغاء التلقائي على Apex',
    site_link: 'ربط أوردر الموقع بـ Apex', talabat_link: 'ربط أوردر طلبات بـ Apex', old_data_imported: 'نقل بيانات من النظام القديم', old_data_backfilled: 'إكمال بيانات ناقصة من النظام القديم', master_password_set: 'اختيار الباسورد الرئيسي', report_saved: 'حفظ تقرير اليوم',
    review_added: 'متابعة جديدة', review_updated: 'تعديل متابعة', shift_changed: 'قرار نهاية شيفت', break_request_decided: 'قرار طلب بريك', calls_assigned: 'نسبة مكالمات لموظف', calls_unassigned: 'إلغاء نسبة مكالمات', cancel_owner: 'تحديد الإلغاء على مين', exception_review: 'مراجعة استثناء', exception_review_cleared: 'إلغاء مراجعة استثناء',
    bot_approval: 'قرار على إلغاء أوردر من فرع', bot_reply: 'رد على فرع', bot_call: 'مكالمة لعميل بطلب فرع', bot_branches: 'فروع البوت', qa_score: 'تقييم مكالمة', qa_score_deleted: 'حذف تقييم مكالمة', qa_import: 'نقل شيت الجودة', cs_import: 'نقل شيت الشكاوى', cs_deleted: 'حذف شكوى أو تعليق', call_reasons_import: 'نقل أسباب المكالمات', call_reason_required: 'إلزام تسجيل سبب المكالمة',
    employee_created: 'إضافة موظف', employee_changed: 'تعديل موظف', employee_deleted: 'حذف موظف (قديم)', admin_account_created: 'إضافة مستخدم إدارة', admin_account_changed: 'تعديل مستخدم إدارة', admin_account_deleted: 'حذف مستخدم إدارة (قديم)', roster_set: 'تعديل جدول المواعيد', roster_copy: 'نسخ جدول أسبوع', punches_imported: 'استيراد البصمة',
    apex_name_set: 'ربط اسم Apex بموظف', apex_name_kind: 'تصنيف اسم Apex', courier_add: 'إضافة طيار', courier_edit: 'تعديل طيار', courier_alias: 'ربط اسم طيار', courier_merge: 'دمج طيارين', tune: 'تغيير إعداد تشغيل', operating_hours: 'تغيير مواعيد الشغل', transfer_rule: 'قاعدة تحويل', apex_area_rules: 'قواعد مناطق Apex', officer_values: 'تعريف الأوفيسر', learned_forgotten: 'مسح حاجة اتعلمها النظام',
    auto_transfer_mode: 'وضع التحويل الآلي', apex_bridge_mode: 'وضع كاتب Apex', apex_writer_token: 'مفتاح كاتب Apex', orders_token_created: 'مفتاح مرصد الأوردرات', talabat_token_created: 'ربط شاشة طلبات', talabat_actions: 'إعدادات شاشة طلبات', talabat_stock: 'الأصناف الواقفة', talabat_stock_apply: 'تطبيق الأصناف الواقفة', site_stock: 'أصناف الموقع الواقفة', talabat_rating_pages: 'صفحات تقييم طلبات', firefox_rollout: 'تحديث إضافة المرصد',
    message_sent: 'رسالة للموظفين', telegram_settings: 'إعدادات تليجرام', telegram_bot_linked: 'ربط بوت تليجرام', telegram_group_linked: 'ربط جروب تليجرام', collector_linked: 'ربط الموصل', whatsapp_config: 'إعدادات واتساب', whatsapp_web_config: 'إعدادات واتساب ويب', whatsapp_confirm_sent: 'تأكيد رسالة واتساب', whatsapp_removed: 'حذف رسالة واتساب' };
  const AUDIT_KEY = { source: 'المصدر', ref: 'رقم الطلب', line: 'السطر', sourceItem: 'الصنف بالمصدر', itemNo: 'كود Apex', itemName: 'الصنف المختار', branch: 'الفرع', location: 'المنطقة', items: 'الأصناف والكميات', customerName: 'اسم العميل', address: 'العنوان', note: 'الملاحظات', payment: 'الدفع', status: 'القرار', decision: 'القرار', verdict: 'الحكم', owner: 'على', reason: 'السبب', outcome: 'النتيجة', title: 'الموضوع', count: 'العدد', cells: 'خانات',
    requestedMinutes: 'المطلوب (د)', answeredAfterSeconds: 'الرد بعد', breakNumber: 'البريك رقم', workedSeconds: 'شغل قبله', breakTotalSeconds: 'بريك أخده قبله', readyThen: 'متاحين وقتها', waitingThen: 'منتظرين وقتها', before: 'قبل', after: 'بعد', name: 'الاسم', apexName: 'الاسم على Apex', alias: 'الاسم المربوط', kind: 'النوع', key: 'البند', value: 'القيمة', mode: 'الوضع', orderNo: 'أوردر Apex', shiftSerial: 'رقم الأوردر', total: 'الإجمالي', error: 'الخطأ', siteId: 'أوردر الموقع', apexNo: 'أوردر Apex', openHour: 'الفتح', closeHour: 'القفل', reset: 'رجع للأصلي', remove: 'حذف', word: 'الكلمة', from: 'من', to: 'إلى', id: 'رقم' };
  const AUDIT_VALUE = { approve: 'موافقة', reject: 'رفض', approved: 'موافقة', rejected: 'رفض', include: 'محسوب عليه (خرج قبل ميعاده)', exclude: 'الشيفت خلص فعلًا', ok: 'مش غلط', new: 'جديدة', in_progress: 'جاري المتابعة', resolved: 'اتحلت', reviewed: 'تمت المراجعة', employee: 'الموظف', Vendor: 'الفرع', customer: 'العميل', pilot: 'الطيار', platform: 'المنصة', site: 'الموقع', talabat: 'طلبات', cash: 'كاش', paid: 'مدفوع', true: 'أيوه', false: 'لأ' };
  const auditText = a => Object.entries(a.details || {}).filter(([k, v]) => !['actor', 'legacyId', 'requestId', 'sessionId'].includes(k) && v != null && v !== '').map(([k, v]) => (AUDIT_KEY[k] || k) + ': ' + (typeof v === 'object' ? JSON.stringify(v) : /Seconds$/.test(k) ? span(v) : a.action === 'exception_review' && v === 'error' ? 'غلط فعلًا' : AUDIT_VALUE[v] ?? v)).join(' · ');
  let auditRows = [];
  const auditColumns = [{ title: 'الوقت', get: a => a.at, show: a => stamp(a.at), type: 'datetime' }, { title: 'التغيير', get: a => AUDIT[a.action] || a.action }, { title: 'بواسطة', get: a => a.actor || '—' }, { title: 'الموظف', get: a => a.employee || '—' }, { title: 'التفاصيل', get: a => auditText(a).slice(0, 600), cls: () => 'wrap' }];
  // The log of the chosen period, by subject: the supervisors' decisions are not lost between the transfers.
  async function renderAudit() {
    const asked = periodQuery() + '&group=' + $('auditGroup').value + '&q=' + encodeURIComponent($('auditSearch').value.trim());
    const d = await api('/api/system/audit?' + asked);
    if (asked !== periodQuery() + '&group=' + $('auditGroup').value + '&q=' + encodeURIComponent($('auditSearch').value.trim())) return;
    auditRows = d.audit;
    $('auditCount').textContent = auditRows.length + (d.more ? '+ (أحدث 500 بس — ضيّق الفترة أو البحث)' : '') + ' حركة';
    table('auditTable', auditColumns, auditRows, { limit: 300, empty: 'مفيش حركات بالاختيار ده' });
  }
  $('auditGroup').onchange = () => renderAudit().catch(showError);
  let auditTimer = 0; $('auditSearch').oninput = () => { clearTimeout(auditTimer); auditTimer = setTimeout(() => renderAudit().catch(showError), 500); };
  // Phase 0 — on-demand local review only. Reuses the system watcher already read by this page.
  let apexDeviceInventory = null, apexDeviceWatch = [], apexInventoryTurn = 0;
  function clearApexDeviceInventory() {
    ++apexInventoryTurn;
    apexDeviceInventory?.destroy(); apexDeviceInventory = null; apexDeviceWatch = [];
    const host = $('apexDeviceInventoryHost'), open = $('apexDeviceInventoryOpen');
    if (host) { host.replaceChildren(); host.hidden = true; }
    if (open) open.disabled = false;
  }
  if ($('apexDeviceInventoryOpen')) $('apexDeviceInventoryOpen').onclick = async () => {
    if (!isAdmin() || state.view !== 'system') return;
    if (apexDeviceInventory) { $('apexDeviceInventoryHost')?.scrollIntoView({ block: 'nearest' }); return; }
    const turn = ++apexInventoryTurn, open = $('apexDeviceInventoryOpen'), host = $('apexDeviceInventoryHost');
    open.disabled = true;
    try {
      const m = await import(new URL('apex-device-inventory.js?v=2', BASE).href);
      if (turn !== apexInventoryTurn || !isAdmin() || state.view !== 'system') return;
      host.hidden = false;
      apexDeviceInventory?.destroy();
      apexDeviceInventory = m.mountApexDeviceInventory(host, { isAdmin, api, watchParts: apexDeviceWatch });
      host.scrollIntoView({ block: 'nearest' });
    } catch { if (turn === apexInventoryTurn && isAdmin() && state.view === 'system') { host.hidden = false; host.textContent = 'تعذر فتح شاشة المراجعة المحلية، صفحة حالة النظام لم تتغير.'; } }
    finally { if (turn === apexInventoryTurn) open.disabled = false; }
  };
  async function renderSystem() {
    const inventoryPanel = $('apexDeviceInventoryPanel');
    if (inventoryPanel) inventoryPanel.hidden = !isAdmin();
    if (!isAdmin()) clearApexDeviceInventory();
    const d = await api('/api/system'), now = Date.parse(d.serverNow), ago = v => v ? Math.round((now - Date.parse(v)) / 1000) : null;
    const c = d.collector, hAge = ago(c.lastHistory?.at), lAge = ago(c.lastLive);
    const since = s => s == null ? 'أبدًا' : s < 90 ? 'من ' + s + ' ث' : s < 5400 ? 'من ' + Math.round(s / 60) + ' دقيقة' : 'من ' + Math.round(s / 3600) + ' ساعة';
    $('systemCards').replaceChildren(kpi('الموصل', c.linked ? 'مربوط' : 'مش مربوط', c.linked ? 'good' : 'bad', c.linkedAt ? 'اتربط ' + stamp(c.linkedAt) : 'اربطه من «الإدارة» على جهاز المشرف'),
      kpi('آخر سحب لسجل أرابيكس', since(hAge), hAge != null && hAge < 900 ? 'good' : 'warn', c.lastHistory ? 'سجل يوم ' + c.lastHistory.date : ''),
      kpi('آخر لقطة انتظار مباشر', since(lAge), lAge != null && lAge < 30 ? 'good' : 'warn'),
      kpi('أجهزة شغالة دلوقتي', d.devices.filter(x => x.open && ago(x.lastSeen) < 120).length, 'info', d.devices.length + ' جهاز آخر 24 ساعة'),
      ...(c.report ? [kpi('جهاز المشرف بيقول', c.report.historyError || c.report.liveError ? 'فيه مشكلة' : 'تمام', c.report.historyError || c.report.liveError ? 'bad' : 'good',
        [c.report.historyError ? 'السجل: ' + c.report.historyError : '', c.report.liveError ? 'الانتظار: ' + c.report.liveError : '', (c.report.historyDays || []).join(' · '), 'نسخة ' + (c.report.version || '—') + ' · ' + since(ago(c.report.receivedAt))].filter(Boolean).join(' — '))] : []));
    table('deviceTable', [{ title: 'الموظف', get: x => x.name }, { title: 'التحويلة', get: x => x.extension || '—' }, { title: 'نسخة الإضافة', get: x => x.version || '—' },
      { title: 'آخر إشارة', get: x => x.lastSeen, show: x => { const a = ago(x.lastSeen); return pill(since(a), x.open && a < 120 ? 'ok' : x.open ? 'warn' : ''); }, type: 'datetime' },
      { title: 'الجلسة', get: x => x.open ? 'مفتوحة' : 'مقفولة' }, { title: 'بدأت', get: x => x.startedAt, show: x => stamp(x.startedAt), type: 'datetime' }], d.devices, { empty: 'مفيش أجهزة اشتغلت على السيستم الجديد آخر 24 ساعة' });
    // Extensions behind the newest version anyone runs: they miss fixes until Firefox updates them.
    const ver = v => String(v || '').split('.').map(n => Number(n) || 0), cmp = (a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
    const newest = d.devices.map(x => x.version).filter(Boolean).sort(cmp).pop();
    const old = d.devices.filter(x => x.version && cmp(x.version, newest) < 0);
    $('systemCards').append(kpi('إضافات قديمة', old.length ? old.length + ' جهاز' : 'كله محدث', old.length ? 'warn' : 'good', old.length ? [...new Set(old.map(x => x.name + ' ' + x.version))].join(' · ') + ' — الأحدث ' + newest : 'الأحدث ' + (newest || '—')));
    renderWatch('sysWatch').catch(() => {});
    renderOpsSettings().catch(e => say('hoursNote', e.message));
    renderTune().catch(e => { const b = $('tuneBox'); if (b) b.textContent = e.message; });
    await renderAudit();
  }

  // ---------- الإدارة ----------
  function askPasswords(title, { minLength = 1, digits = true } = {}) {
    return new Promise(resolve => {
      const a = h('input', { type: 'password', inputMode: digits ? 'numeric' : 'text', placeholder: 'الباسورد الجديد', required: true }), b = h('input', { type: 'password', inputMode: digits ? 'numeric' : 'text', placeholder: 'تأكيد الباسورد', required: true });
      const err = h('p', { className: 'error' }), ok = h('button', { type: 'submit', textContent: 'حفظ' }), cancel = h('button', { type: 'button', className: 'ghost', textContent: 'إلغاء' });
      const form = h('form', { className: 'stack' }, h('h2', { textContent: title }), a, b, err, h('div', { className: 'inline' }, ok, cancel));
      const dlg = h('dialog', {}, form); document.body.append(dlg); dlg.showModal(); a.focus();
      const done = v => { dlg.close(); dlg.remove(); resolve(v); };
      cancel.onclick = () => done(null);
      form.onsubmit = e => { e.preventDefault(); if (digits && !/^\d+$/.test(a.value)) err.textContent = 'أرقام بس'; else if (a.value.length < minLength) err.textContent = 'لازم ' + minLength + ' أو أكتر'; else if (a.value !== b.value) err.textContent = 'التأكيد مش مطابق'; else done(a.value); };
    });
  }
  const say = (id, text) => { $(id).textContent = text; };
  const ERR = { password_in_use: 'الباسورد مستخدم لموظف تاني', password_confirmation_mismatch: 'التأكيد مش مطابق', employee_code_exists: 'الكود موجود قبل كده' };
  async function renderManage() {
    await loadEmployees();
    const act_ = state.employees.filter(e => e.active).length;
    $('manageCards').replaceChildren(kpi('موظفين نشطين', act_, 'good'), kpi('موقوفين', state.employees.length - act_, state.employees.length - act_ ? 'warn' : ''), kpi('دورك', ROLE[who?.role] || '—', 'info', who?.name || ''));
    const m = await api('/api/messages?date=' + cairoToday()), groups = new Map();
    for (const r of m.messages) { const g = groups.get(r.id) || { ...r, total: 0, delivered: 0, read: 0, wait: [] }; g.total++; if (r.delivered_at) g.delivered++; if (r.acknowledged_at) g.read++; else g.wait.push(r.employee_name + (r.delivered_at ? '' : ' (ماظهرتش عنده)')); groups.set(r.id, g); }
    table('messagesTable', [{ title: 'الوقت', get: g => g.created_at, show: g => clock(g.created_at), type: 'datetime' }, { title: 'العنوان', get: g => g.title }, { title: 'المستلمين', get: g => g.total, type: 'number' }, { title: 'ظهرت عندهم', get: g => g.delivered, type: 'number' }, { title: 'ضغطوا تم الاطلاع', get: g => g.read, type: 'number' }, { title: 'لسه مااطّلعوش', get: g => g.wait.join('، ') || 'كلهم اطّلعوا', cls: () => 'wrap' }, { title: 'الرسالة', get: g => g.message, cls: () => 'wrap' }, { title: 'بتنتهي', get: g => g.expires_at, show: g => clock(g.expires_at), type: 'datetime' }], [...groups.values()], { empty: 'مفيش رسائل النهارده' });
    $('usersPanel').hidden = !canUsers();
    if (canUsers()) USERS.render().catch(e => say('usersNote', e.message));
    $('telegramPanel').hidden = !isAdmin();
    if (isAdmin()) api('/api/import-old').then(r => { $('importPanel').hidden = !r.available && !r.backfill; $('importLast').textContent = r.lastImportAt ? 'آخر نقل: ' + new Date(r.lastImportAt).toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo' }) : ''; }).catch(() => {});
    if (isAdmin()) renderTelegram().catch(e => say('tgNote', e.message));
    renderDesks().catch(e => say('desksNote', e.message));
    renderCouriers().catch(e => say('couriersNote', e.message));
    $('dqPanel').hidden = !isAdmin();
    if (isAdmin()) renderDataQuality().catch(e => say('dqNote', e.message));
    renderLearned().catch(() => {});
    $('messageForm').hidden = !canWrite();
  }
  // ---------- إغلاق الفروع على طلبات (Karim 01-11) ----------
  let closureRows = [];
  const closureColumns = [{ title: 'الفرع', get: x => x.branch }, { title: 'من', get: x => x.from, show: x => clock(x.from), type: 'datetime' },
    { title: 'لحد', get: x => x.to, show: x => x.open ? pill('لسه مقفول', 'bad') : clock(x.to), type: 'datetime' }, { title: 'المدة (دقيقة)', get: x => x.minutes, type: 'number' },
    { title: 'الحالة', get: x => x.stateAr }, { title: 'السبب', get: x => x.reason || 'طلبات ماكتبتش سبب', cls: () => 'wrap' }, { title: 'كان مكتوب لحد', get: x => x.until || '—' }];
  async function renderClosures() {
    if (!isAdmin()) return;
    const d = await api('/api/talabat/closures?' + periodQuery());
    closureRows = d.list;
    const long = m => m < 60 ? m + ' دقيقة' : Math.floor(m / 60) + ' ساعة' + (m % 60 ? ' و' + (m % 60) + ' دقيقة' : '');
    $('closureCards').replaceChildren(...d.now.map(n => kpi('طلبات — ' + n.branch, n.stateAr, n.state === 'OPEN' ? 'good' : 'bad', n.state === 'OPEN' ? '' : 'من ' + clock(n.since))),
      ...(d.counted || []).map(c => kpi('وقف جوه مواعيد الشغل — ' + c.branch, c.stops ? long(c.minutes) : '0', c.stops ? 'warn' : 'good', c.stops ? c.stops + ' مرة' : '')));
    table('closureTable', closureColumns, d.list, { empty: 'مفيش فرع اتقفل على طلبات في الفترة دي' });
  }

  // ---------- فروق الأسعار في التحويل الآلي (Karim 01-11): the order is saved, the difference is fixed later ----------
  const JOB_STATE = { auto_done: 'اتسجل', auto_failed: 'ماتسجلش', auto_preview: 'تجربة بس' };
  const BRANCH_NO = { 1: 'التجمع', 2: 'مدينة نصر', 3: 'مدينتي' };
  let priceDiffRows = [];
  const priceDiffColumns = [
    { title: 'الوقت', get: x => x.at, show: x => clock(x.at), type: 'datetime' },
    { title: 'الأوردر', get: x => (x.source === 'talabat' ? 'طلبات ' : 'الموقع ') + (x.code ? '#' + x.code : x.ref) },
    { title: 'الفرع', get: x => BRANCH_NO[x.branchNo] || x.branchNo },
    { title: 'الحالة', get: x => JOB_STATE[x.state] || x.state, show: x => pill(JOB_STATE[x.state] || x.state, x.state === 'auto_done' ? 'ok' : 'bad') },
    { title: 'رقمه على Apex', get: x => x.apexNo || '—' },
    { title: 'المفروض', get: x => x.target, type: 'number' },
    { title: 'Apex قبل التعديل', get: x => x.before, type: 'number' },
    { title: 'الفرق', get: x => x.short ? -x.short : x.unexplained, show: x => x.short > 1 ? pill('Apex أقل بـ ' + x.short, 'bad') : x.unexplained > 1 ? pill('Apex أزيد بـ ' + x.unexplained + ' (اتخصم)', 'warn') : '—', type: 'number' },
    { title: 'السبب', get: x => x.error ? x.error : x.short > 1 ? 'صنف أو إضافة ناقصة، أو سعر Apex أقل من ' + (x.source === 'site' ? 'الموقع' : 'طلبات') : x.unexplained > 1 ? 'سعر صنف على Apex أعلى من ' + (x.source === 'site' ? 'الموقع' : 'طلبات') + '، أو صنف/حجم غلط' : '', cls: () => 'wrap' },
    { title: 'الأصناف', get: x => x.items.map(i => i.qty + '× ' + (i.name || i.no)).join('، '), cls: () => 'wrap' },
    { title: 'سجله', get: x => x.by || '—' }, orderColumn(x => ({ source: x.source, ref: x.ref, day: x.day }))];
  async function renderPriceDiffs() {
    if (!isAdmin()) return;
    const d = await api('/api/transfer/price-diffs?' + periodQuery());
    priceDiffRows = d.list;
    const n = k => d.list.filter(k).length;
    $('priceDiffCards').replaceChildren(kpi('Apex أقل من الأوردر', n(x => x.state === 'auto_done' && x.short > 1), n(x => x.state === 'auto_done' && x.short > 1) ? 'bad' : 'good'),
      kpi('Apex أزيد (اتخصم الفرق)', n(x => x.state === 'auto_done' && x.unexplained > 1), n(x => x.state === 'auto_done' && x.unexplained > 1) ? 'warn' : 'good'),
      kpi('ماتسجلتش', n(x => x.state === 'auto_failed'), n(x => x.state === 'auto_failed') ? 'bad' : 'good'));
    table('priceDiffs', priceDiffColumns, d.list, { empty: 'مفيش فروق أسعار ولا أوردرات واقفة في الفترة دي' });
  }

  // ---------- ليه الأوردرات اتسابت للموظف (Karim 11-14) ----------
  let autoReasonRows = [];
  const autoReasonColumns = [
    { title: 'السبب', get: x => x.reason, cls: () => 'wrap' },
    { title: 'لسه محتاج تدخل', get: x => x.orders, type: 'number' },
    { title: 'اتسجل بعد الوقف', get: x => x.recovered || 0, type: 'number' },
    { title: 'من اللي لسه محتاجين تدخل', get: x => x.share, show: x => x.share + '%', type: 'number' },
    { title: 'متبقي من طلبات', get: x => x.talabat || 0, type: 'number' },
    { title: 'متبقي من الموقع', get: x => x.site || 0, type: 'number' },
    { title: 'الأصناف / المناطق', get: x => x.details.map(d => d.name + (d.n > 1 ? ' (' + d.n + ')' : '')).join('، '), cls: () => 'wrap' },
    { title: 'أمثلة لسه محتاجة تدخل', get: x => x.codes.join('، '), cls: () => 'wrap' },
    { title: 'أمثلة اتسجلت بعد الوقف', get: x => (x.recoveredCodes || []).join('، '), cls: () => 'wrap' }];
  async function renderAutoReasons() {
    if (!isAdmin()) return;
    const d = await api('/api/auto-transfer/report?' + periodQuery());
    autoReasonRows = d.reasons;
    const card = (label, t) => kpi(label, t.staff + ' لسه محتاج تدخل', t.staff ? 'warn' : 'good',
      [t.all + ' اتراجعوا', 'اتسجل آلي ' + t.auto, 'اتسجل بعد الوقف ' + (t.recovered || 0),
        ...[['اتسجل بمرجع Apex', t.registered], ['في طابور التسجيل', t.pending], ['فشل التسجيل', t.failed],
          ['تجربة / معاينة', t.would], ['مغلق / ملغي', t.closed], ['الإرسال من غير تأكيد', t.unconfirmed], ['سجل قديم بلا سبب', t.legacy]]
          .filter(([, n]) => n).map(([label, n]) => label + ' ' + n)].join(' · '));
    $('autoReasonCards').replaceChildren(card('طلبات', d.totals.talabat), card('الموقع', d.totals.site));
    table('autoReasons', autoReasonColumns, d.reasons, { empty: 'مفيش أسباب وقف مسجلة في الفترة دي' });
  }

  // ---------- التشغيل الآلي: Talabat screens, Apex writer, item stops and the links, out of «الإدارة» ----------
  async function renderAuto() {
    OR.renderKey(isAdmin()).catch(e => say('ordersKeyNote', e.message));
    SITE.renderKey(isAdmin()).catch(e => say('siteKeyNote', e.message));
    SITE.renderExtensionRollout(isAdmin()).catch(e => say('extensionRolloutNote', e.message));
    SITE.renderTalabatKey(isAdmin()).catch(e => say('talKeyNote', e.message));
    SITE.renderWhatsApp(isAdmin()).catch(e => say('waNote', e.message));
    SITE.renderApexWriter(isAdmin()).catch(e => say('apexWriterNote', e.message));
    $('apexCancelPanel').hidden = !isAdmin();
    if (isAdmin()) renderApexCancel().catch(e => say('apexCancelNote', e.message));
    $('apexAreasPanel').hidden = !isAdmin();
    if (isAdmin()) renderApexAreas().catch(e => say('apexAreasNote', e.message));
    $('linkCollector').hidden = !canWrite();
  }
  // Karim 11-14: one area written twice on Apex counts as one (مدينتي / مدنتى).
  async function areaRule(action, a, b) { await api('/api/apex-areas', { method: 'POST', body: { action, a, b } }); }
  async function renderApexAreas() {
    const d = await api('/api/apex-areas'), BR = { 1: 'التجمع', 2: 'مدينة نصر', 3: 'مدينتي' };
    const label = x => x.no + ' — ' + x.name + (x.service != null ? ' (' + x.service + ' ج)' : '') + (x.branches.length ? ' · ' + x.branches.map(b => BR[b] || b).join('، ') : '');
    table('apexAreasTable', [
      { title: 'المنطقة على Apex بأكتر من اسم', get: g => g.map(label).join(' | '), show: g => h('span', { className: 'inline', style: 'flex-wrap:wrap;gap:6px' },
        ...g.map(x => h('span', { className: 'inline', style: 'gap:4px' }, h('span', { textContent: label(x) }),
          h('button', { type: 'button', className: 'ghost', textContent: 'افصلها', title: 'دي مش نفس المنطقة', onclick: async () => {
            try { for (const y of g) if (y.no !== x.no) await areaRule('apart', x.no, y.no); say('apexAreasNote', 'اتفصلت ' + x.name); await renderApexAreas(); } catch (e) { say('apexAreasNote', e.message); } } })))) }
    ], d.groups || [], { empty: 'مفيش مناطق متكررة' });
    const input = $('apexAreaLookup');
    const paint = () => {
      const q = input.value.trim().toLowerCase().replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660));
      const rows = q ? (d.areas || []).filter(a => String(a.no) === q || a.name.toLowerCase().includes(q))
        .flatMap(a => (a.branchFees || []).map(f => ({ no: a.no, name: a.name, branch: BR[f.branch] || 'مش محدد', service: f.service }))).slice(0, 60) : [];
      table('apexAreaLookupRows', [
        { title: 'الكود', get: a => a.no, type: 'number' },
        { title: 'المنطقة', get: a => a.name },
        { title: 'الفرع حسب قراءة Apex', get: a => a.branch },
        { title: 'رسوم التوصيل', get: a => a.service == null ? 'غير محددة' : a.service + ' ج' },
      ], rows, { empty: q ? 'مفيش منطقة بالاسم أو الكود ده في آخر قراءة' : 'اكتب اسم المنطقة أو كودها' });
    };
    input.oninput = paint; paint();
    $('apexAreaLookupAt').textContent = d.snapshotAt && d.snapshotDay
      ? 'آخر بيانات منطقة محفوظة: ' + new Date(d.snapshotAt).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' })
      : 'مفيش قراءة مناطق محفوظة من Apex.';
    const opts = () => (d.areas || []).map(a => h('option', { value: a.no, textContent: a.name + ' (' + a.no + ')' }));
    $('apexAreaA').replaceChildren(...opts()); $('apexAreaB').replaceChildren(...opts());
    const rule = (r, kind) => h('div', { className: 'inline', style: 'gap:6px' }, h('span', { textContent: (kind === 'apart' ? 'مفصولين: ' : 'مضمومين: ') + r.aName + ' (' + r.a + ') و ' + r.bName + ' (' + r.b + ')' }),
      h('button', { type: 'button', className: 'ghost', textContent: 'رجّعها', onclick: async () => { try { await areaRule('undo', r.a, r.b); await renderApexAreas(); } catch (e) { say('apexAreasNote', e.message); } } }));
    $('apexAreaRules').replaceChildren(...(d.together || []).map(r => rule(r, 'together')), ...(d.apart || []).map(r => rule(r, 'apart')));
  }
  $('apexAreaJoin').onclick = async () => {
    try { await areaRule('together', Number($('apexAreaA').value), Number($('apexAreaB').value)); say('apexAreasNote', 'اتضموا'); await renderApexAreas(); }
    catch (e) { say('apexAreasNote', e.message); }
  };
  async function renderApexCancel() {
    const d = await api('/api/apex-cancel');
    $('apexCancelStatus').textContent = d.mode === 'on'
      ? '✅ الإلغاء التلقائي شغال: الأوردر غير الخارج مع الطيار يتلغى بعد ٥ دقايق من التعليق.'
      : '⏸️ الإلغاء التلقائي مقفول: بعد ٥ دقايق هيوصل تنبيه للفريق بالإلغاء اليدوي.';
    const state = { pending: 'مستني الكاتب', sending: 'جاري الإلغاء', done: 'اتلغى تلقائي', gone: 'مش موجود على Apex', failed: 'فشل — راجع النتيجة', manual: 'اترسل تنبيه يدوي', withPilot: 'خرج مع الطيار — يدوي' };
    const rows = (d.list || []).map(x => ({ ...x, orderLabel: x.sn ? x.sn + ' (' + x.orderNo + ')' : x.orderNo, stateLabel: state[x.state] || x.state }));
    table('apexCancelTable', [
      { title: 'الأوردر', get: x => x.orderLabel }, { title: 'الفرع', get: x => x.branch || '—' },
      { title: 'التعليق', get: x => x.text, cls: () => 'wrap' }, { title: 'الحالة', get: x => x.stateLabel },
      { title: 'النتيجة', get: x => x.result || '—', cls: () => 'wrap' }
    ], rows, { empty: 'مفيش تعليقات إلغاء مسجلة النهارده' });
    // أوردرات طلبات اتلغت على طلبات بعد ما اتضربت: تعديل «لاغي» اتبعت للفرع (والإلغاء بعد ٥ دقايق في الجدول اللي فوق).
    const NS = { pending: 'مستني الكاتب', sending: 'جاري التعديل', sent: 'اتبعت «لاغي» للفرع', gone: 'مش موجود / متعلم لاغي قبل كده', withPilot: 'خرج مع الطيار', failed: 'فشل — راجع النتيجة' };
    const notes = (d.notes || []).map(x => ({ ...x, orderLabel: x.sn ? x.sn + ' (' + x.orderNo + ')' : x.orderNo, stateLabel: NS[x.state] || x.state }));
    if ($('apexCancelNotes')) table('apexCancelNotes', [
      { title: 'الأوردر', get: x => x.orderLabel }, { title: 'طلبات', get: x => x.code ? '#' + x.code : '—' }, { title: 'الفرع', get: x => x.branch || '—' },
      { title: 'الحالة', get: x => x.stateLabel }, { title: 'النتيجة', get: x => x.result || '—', cls: () => 'wrap' }
    ], notes, { empty: 'مفيش أوردرات طلبات اتلغت بعد ما اتضربت النهارده' });
  }
  $('apexCancelOn').onclick = async () => {
    $('apexCancelOn').disabled = true;
    try {
      await api('/api/apex-cancel', { method: 'POST', body: { mode: 'on', confirm: 'ON' } });
      say('apexCancelNote', 'اتشغل الإلغاء التلقائي بعد ٥ دقايق. الأوردرات اللي عليها تنبيه يدوي ولسه ماخرجتش هتدخل مسار الإلغاء مع التحديث القادم.');
      await renderApexCancel();
    } catch (e) { say('apexCancelNote', e.message); }
    finally { $('apexCancelOn').disabled = false; }
  };
  $('apexCancelOff').onclick = async () => {
    $('apexCancelOff').disabled = true;
    try { await api('/api/apex-cancel', { method: 'POST', body: { mode: 'off' } }); say('apexCancelNote', 'اتوقف الإلغاء التلقائي.'); await renderApexCancel(); }
    catch (e) { say('apexCancelNote', e.message); }
    finally { $('apexCancelOff').disabled = false; }
  };
  // مواعيد الشغل والقواعد الزيادة (Karim 11-17): changed here, no publish.
  const hourName = x => x === 0 ? '12 بالليل' : x < 12 ? x + (x < 6 ? ' الفجر' : ' الصبح') : x === 12 ? '12 الضهر' : (x - 12) + (x < 17 ? ' العصر' : ' بالليل');
  async function renderOpsSettings() {
    const panel = $('opsSettingsPanel'); if (!panel) return;
    panel.hidden = !isAdmin(); if (!isAdmin()) return;
    const d = await api('/api/ops-settings'), f = $('hoursForm');
    const opts = (sel, from, to, v) => sel.replaceChildren(...Array.from({ length: to - from + 1 }, (_, i) => from + i).map(x => h('option', { value: x, textContent: hourName(x), selected: x === v })));
    opts(f.elements.openHour, 9, 18, d.hours.openHour); opts(f.elements.closeHour, 0, 8, d.hours.closeHour);
    say('hoursNote', 'دلوقتي: من ' + hourName(d.hours.openHour) + ' لـ ' + hourName(d.hours.closeHour) + (d.hours.openHour === d.defaults.openHour && d.hours.closeHour === d.defaults.closeHour ? ' (العادي)' : ' — متغيرة عن العادي'));
    const rows = [...d.rules.areas.map(r => ({ kind: 'area', type: 'منطقة', key: r.words, source: r.source, src: r.source === 'talabat' ? 'طلبات' : r.source === 'site' ? 'الموقع' : 'الاتنين', no: r.no, extra: r.addAddress || '' })),
      ...d.rules.items.map(r => ({ kind: 'item', type: 'صنف', key: r.name, src: '—', no: r.no, extra: '' }))];
    table('rulesTable', [{ title: 'النوع', get: r => r.type }, { title: 'الكلام', get: r => r.key }, { title: 'المصدر', get: r => r.src }, { title: 'رقم Apex', get: r => String(r.no) }, { title: 'يتضاف للعنوان', get: r => r.extra },
      { title: '', get: () => '', show: r => btn('امسح', async () => { if (!confirm('امسح القاعدة «' + r.key + '»؟')) return; try { await api('/api/ops-settings/rules', { method: 'PUT', body: { kind: r.kind, words: r.key, name: r.key, source: r.source || '', remove: true } }); renderOpsSettings(); } catch (e) { say('ruleNote', e.message); } }) }], rows, { empty: 'مفيش قواعد زيادة — النظام ماشي بالقواعد الأساسية واللي اتعلمه' });
  }
  // إعدادات التشغيل (Karim 11-19): every number the code used to fix, and the cashier PC's word lists.
  async function renderTune() {
    const panel = $('tunePanel'), box = $('tuneBox'); if (!panel || !box) return;
    panel.hidden = !isAdmin(); if (!isAdmin()) return;
    const d = (await api('/api/ops-settings')).tune; if (!d) return;
    const put = async body => { try { await api('/api/ops-settings/tune', { method: 'PUT', body }); await renderTune(); } catch (x) { alert(x.message); } };
    const parts = [], hh = (t, p, kids) => h(t, p, ...kids);
    for (const g of [...new Set(d.defs.map(x => x.group))]) {
      parts.push(h('h4', { textContent: g }));
      for (const x of d.defs.filter(y => y.group === g)) {
        const input = h('input', { type: 'number', min: x.min, max: x.max, value: d.values[x.key], style: 'width:6em' });
        const changed = d.values[x.key] !== x.def;
        parts.push(hh('div', { className: 'row', style: 'align-items:center;gap:8px;margin:6px 0' }, [
          hh('label', { style: 'flex:1;min-width:16em' }, [h('b', { textContent: x.label }), h('br'), h('span', { className: 'muted', textContent: x.help + ' (من ' + x.min + ' لـ ' + x.max + ')' })]),
          input, btn('حفظ', () => put({ key: x.key, value: Number(input.value) })),
          changed ? btn('رجّع الأصلي (' + x.def + ')', () => put({ key: x.key, reset: true }), 'ghost small') : h('span', { className: 'muted', textContent: 'الأصلي' })]));
      }
    }
    parts.push(h('h4', { textContent: 'كلام الملاحظات (جهاز الكاشير بياخده كل 10 دقايق)' }));
    for (const l of d.lists) {
      const input = h('input', { placeholder: 'كلمة واحدة', style: 'width:12em' });
      const lc = (d.changed?.words || []).includes(l.key);
      parts.push(hh('div', { style: 'margin:8px 0' }, [h('b', { textContent: l.label }), h('span', { className: 'muted', textContent: lc ? '  (اتعدّلت من هنا)' : '  (الأصلي — اللي كان متظبط)' }), lc ? btn('رجّع الأصلي', () => confirm('ترجّع القايمة الأصلية وتمسح تعديلاتك عليها؟') && put({ list: l.key, reset: true }), 'ghost small') : '', h('br'), h('span', { className: 'muted', textContent: l.help }),
        hh('div', { className: 'row', style: 'gap:6px;margin-top:4px' }, [input, btn('إضافة', () => input.value.trim() && put({ list: l.key, word: input.value.trim() }))]),
        hh('div', { className: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:4px' }, (d.words[l.key] || []).length ? d.words[l.key].map(w => btn(w + ' ✕', () => confirm('امسح «' + w + '»؟') && put({ list: l.key, word: w, remove: true }), 'ghost small')) : [h('span', { className: 'muted', textContent: 'مفيش' })])]));
    }
    for (const l of d.pairLists || []) {
      const from = h('input', { placeholder: 'الكلام اللي يتغيّر', style: 'width:12em' }), to = h('input', { placeholder: 'يتكتب بداله (فاضي = يتشال)', style: 'width:12em' });
      const list = (d.pairs || {})[l.key] || [];
      const pc = (d.changed?.pairs || []).includes(l.key);
      parts.push(hh('h4', {}, [l.label, h('span', { className: 'muted', textContent: pc ? '  (اتعدّلت من هنا)' : '  (الأصلي — اللي كان متظبط)' }), pc ? btn('رجّع الأصلي', () => confirm('ترجّع القايمة الأصلية وتمسح تعديلاتك عليها؟') && put({ pairs: l.key, reset: true }), 'ghost small') : '']), h('p', { className: 'muted', textContent: l.help }),
        hh('div', { className: 'row', style: 'gap:6px' }, [from, to, btn('إضافة', () => from.value.trim() && put({ pairs: l.key, from: from.value.trim(), to: to.value.trim() }))]),
        hh('div', { style: 'margin-top:6px' }, list.length ? list.map(x => hh('div', { className: 'row', style: 'gap:8px;align-items:center;margin:3px 0' }, [
          h('span', { textContent: '«' + x.from + '» ← ' + (x.to ? '«' + x.to + '»' : '(يتشال)') }), btn('امسح', () => confirm('امسح «' + x.from + '»؟') && put({ pairs: l.key, from: x.from, remove: true }), 'ghost small')])) : [h('span', { className: 'muted', textContent: 'مفيش — الاختيارات بتتكتب زي ما جت من طلبات والموقع' })]));
    }
    box.replaceChildren(...parts);
  }
  $('hoursForm') && ($('hoursForm').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    try { await api('/api/ops-settings/hours', { method: 'PUT', body: { openHour: Number(f.elements.openHour.value), closeHour: Number(f.elements.closeHour.value) } }); await renderOpsSettings(); }
    catch (x) { say('hoursNote', x.message); }
  });
  $('hoursReset') && ($('hoursReset').onclick = async () => { try { await api('/api/ops-settings/hours', { method: 'PUT', body: { reset: true } }); await renderOpsSettings(); } catch (x) { say('hoursNote', x.message); } });
  $('ruleForm') && ($('ruleForm').onsubmit = async e => {
    e.preventDefault(); const f = e.target, kind = f.elements.kind.value, words = f.elements.words.value.trim();
    try {
      await api('/api/ops-settings/rules', { method: 'PUT', body: { kind, words, name: words, source: f.elements.source.value, no: kind === 'area' ? Number(f.elements.no.value) : f.elements.no.value.trim(), addAddress: f.elements.addAddress.value.trim() } });
      say('ruleNote', 'اتضافت — هتمشي على الأوردرات الجاية خلال دقيقة'); f.reset(); await renderOpsSettings();
    } catch (x) { say('ruleNote', x.message); }
  });
  // Every automatic part: working, or stopped since when and what to do (the same check that sends the Telegram alert).
  async function renderWatch(box) {
    if (!isAdmin()) return $(box).replaceChildren(h('p', { className: 'muted', textContent: 'للمدير بس' }));
    const w = await api('/api/system/watch');
    if (box === 'sysWatch' && isAdmin() && state.view === 'system') {
      const ids = new Set(['monitor', 'writer', 'siteBoard-tagamoa-cloud', 'siteBoard-nasr-city', 'siteBoard-madinaty-craft-zone']);
      apexDeviceWatch = (w.parts || []).filter(p => ids.has(p?.id)).map(p => ({ id: p.id, last: p.last, ok: p.ok === true }));
      try { apexDeviceInventory?.setWatch(apexDeviceWatch); } catch { /* Phase 0 must never break existing status. */ }
    }
    const ago = m => m == null ? '—' : m < 2 ? 'دلوقتي' : m < 90 ? 'من ' + m + ' دقيقة' : m < 2880 ? 'من ' + Math.round(m / 60) + ' ساعة' : 'من ' + Math.round(m / 1440) + ' يوم';
    table(box, [{ title: 'الجزء', get: p => p.name }, { title: 'الحالة', get: p => p.ok ? 1 : 0, show: p => pill(p.ok ? 'شغال' : p.last ? 'واقف' : 'ماشتغلش لسه', p.ok ? 'ok' : 'bad') },
      { title: 'آخر شغل', get: p => p.minutes, show: p => ago(p.minutes), type: 'number' }, { title: 'لو واقف', get: p => p.ok ? '' : (p.error ? p.error + ' — ' : '') + p.fix }], w.parts);
    // سجل الأخطاء (Karim 09-11: in the Marsad only, not on Telegram) — newest first.
    const log = w.log || [];
    const when = t => new Date(t).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit' });
    $(box).append(h('h4', { textContent: 'سجل الأخطاء' }), log.length
      ? h('ul', { className: 'syslog' }, ...log.map(x => h('li', { className: x.resolved ? 'ok' : '' }, h('span', { className: 'muted', textContent: when(x.at) + ' — ' }), h('span', { textContent: x.text, style: 'white-space:pre-line' }))))
      : h('p', { className: 'muted', textContent: 'مفيش أخطاء متسجلة' }));
  }
  const btn = (text, fn, cls = 'ghost small') => { const b = h('button', { type: 'button', className: cls === 'danger' ? 'danger small' : cls, textContent: text }); b.onclick = e => { e.stopPropagation(); fn(); }; return b; };
  async function act(note, fn, done) { try { await fn(); say(note, done); renderManage(); } catch (e) { say(note, ERR[e.message] || e.message); } }
  USERS.bind();
  $('messageForm').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    try { const r = await api('/api/messages', { method: 'POST', body: { id: crypto.randomUUID(), title: f.elements.title.value.trim(), message: f.elements.message.value.trim(), priority: f.elements.priority.value, hours: Number(f.elements.hours.value), recipients: f.elements.to.value === 'all' ? 'all' : [Number(f.elements.to.value)] } }); say('messageNote', 'اتبعتت لـ ' + r.recipients + ' موظف'); f.reset(); renderManage(); } catch (x) { say('messageNote', x.message); }
  };
  $('importButton').onclick = async () => {
    const f = $('importFile').files[0];
    if (!f) return say('importNote', 'اختار الملف الأول');
    if (!confirm('نقل بيانات النظام القديم للسيرفر ده؟ اللي اتنقل قبل كده مش هيتكرر.')) return;
    $('importButton').disabled = true;
    try {
      const { run } = await import('./import-old.js?v=3');
      const post = async body => {
        const r = await fetch(API + '/api/import-old/rows', { method: 'POST', headers: { 'x-admin-password': token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { const e = Error(d.error || 'تعذر النقل (' + r.status + ')'); e.status = r.status; throw e; }
        return d;
      };
      const status = await api('/api/import-old');
      const postBackfill = async body => {
        const r = await fetch(API + '/api/import-old/backfill', { method: 'POST', headers: { 'x-admin-password': token, 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { const e = Error(d.error || 'تعذر النقل (' + r.status + ')'); e.status = r.status; throw e; }
        return d;
      };
      const x = await run({ file: f, post, postBackfill, mode: status.available ? 'full' : 'backfill', say: t => say('importNote', t), base: BASE });
      if (x.backfill) { say('importNote', 'اتنقل الناقص من النظام القديم: ' + x.backfill.sessions + ' جلسة، ' + x.backfill.events + ' حدث، ' + x.backfill.historyDays + ' يوم من سجل أرابيكس (اللي كان موجود قبل كده متكررش، والأيام اللي الموصل الجديد سحبها فضلت زي ما هي).'); renderManage(); return; }
      say('importNote', 'اتنقل: ' + x.employees + ' موظف، ' + x.adminAccounts + ' مستخدم إدارة، ' + x.sessions + ' جلسة، ' + x.events + ' حدث، ' + x.historyDays + ' يوم من سجل أرابيكس.');
      renderManage();
    } catch (e) { say('importNote', (e.message || 'تعذر النقل') + ' — تقدر تعيد المحاولة بنفس الملف، اللي اتنقل مش هيتكرر.'); } finally { $('importButton').disabled = false; }
  };

  // ---------- توحيد الأسماء مع Apex ----------
  const norm = x => String(x || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N} ]/gu, ' ').trim();
  // الطيارين (Karim 12-03): the approved name, the branch, active or not, and the names tied to each.
  // ---------- جودة البيانات (Karim 12-03, المرحلة ٢) ----------
  async function renderDataQuality() {
    const d = await api('/api/data-quality'), box = $('dqList'), icon = { bad: '🔴', warn: '🟡', ok: '🟢' };
    box.textContent = '';
    say('dqSummary', d.summary.bad || d.summary.warn ? 'واقف: ' + d.summary.bad + ' — محتاج مراجعة: ' + d.summary.warn + ' — سليم: ' + d.summary.ok : 'كل حاجة سليمة');
    for (const x of d.items) {
      const row = document.createElement('div'); row.className = 'dq-row';
      const t = document.createElement('strong'); t.textContent = icon[x.state] + ' ' + x.title;
      const s = document.createElement('div'); s.className = 'muted'; s.textContent = x.detail;
      row.append(t, s);
      if (x.fix) { const f = document.createElement('div'); f.textContent = 'اعمل إيه: ' + x.fix; row.append(f); }
      row.style.cssText = 'padding:8px 0;border-bottom:1px solid #8883';
      box.append(row);
    }
  }
  async function renderCouriers() {
    const d = await api('/api/couriers'), admin = isAdmin(), reload = () => renderCouriers().catch(e => say('couriersNote', e.message));
    const run = async fn => { try { await fn(); say('couriersNote', ''); await reload(); } catch (e) { say('couriersNote', e.message); } };
    $('addCourier').hidden = !admin;
    $('courierBranch').replaceChildren(h('option', { value: '', textContent: 'الفرع…' }), ...Object.entries(d.branches).map(([k, v]) => h('option', { value: k, textContent: v })));
    $('addCourier').onsubmit = e => { e.preventDefault(); run(async () => { await api('/api/couriers', { method: 'POST', body: { name: $('courierName').value, branch: $('courierBranch').value || null } }); $('courierName').value = ''; }); };
    const branchSel = c => { const sel = h('select', { ariaLabel: 'الفرع' }, h('option', { value: '', textContent: '—' }), ...Object.entries(d.branches).map(([k, v]) => h('option', { value: k, textContent: v }))); sel.value = c.branch == null ? '' : String(c.branch); sel.disabled = !admin; sel.onchange = () => run(() => api('/api/couriers', { method: 'PATCH', body: { id: c.id, branch: sel.value || null } })); return sel; };
    const rename = c => btn('تعديل الاسم', () => { const n = prompt('الاسم المعتمد', c.name); if (n && n.trim() && n.trim() !== c.name) run(() => api('/api/couriers', { method: 'PATCH', body: { id: c.id, name: n.trim() } })); });
    const mergeBtn = c => btn('دمج في…', () => { const others = d.couriers.filter(x => x.id !== c.id); const n = prompt('ادمج «' + c.name + '» في مين؟\n' + others.map((x, i) => (i + 1) + ' - ' + x.name).join('\n')); const into = others[Number(n) - 1]; if (into && confirm('هيتنقل «' + c.name + '» وأسماؤه لـ «' + into.name + '». متأكد؟')) run(() => api('/api/couriers/merge', { method: 'POST', body: { into: into.id, from: c.id } })); });
    $('couriersTable').replaceChildren(d.couriers.length ? h('div', { className: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ...['الاسم المعتمد', 'الفرع', 'الحالة', 'أسماؤه على Apex والموقع', 'أوردرات آخر ٧ أيام', ''].map(t => h('th', { textContent: t })))),
      h('tbody', {}, ...d.couriers.map(c => h('tr', {}, h('td', { textContent: c.name }), h('td', {}, branchSel(c)), h('td', {}, pill(c.active ? 'نشط' : 'موقوف', c.active ? 'ok' : '')),
        h('td', {}, h('span', { className: 'inline' }, ...c.aliases.map(a => h('span', { className: 'pill chip' }, (a.source === 'site' ? 'الموقع: ' : 'Apex: ') + a.name + ' ', admin ? btn('×', () => run(() => api('/api/couriers/alias', { method: 'PUT', body: { alias: a.name, courierId: null } })), 'ghost small') : null)))),
        h('td', { textContent: String(c.orders || 0) }),
        h('td', {}, admin ? h('span', { className: 'inline' }, rename(c), btn(c.active ? 'إيقاف' : 'تفعيل', () => run(() => api('/api/couriers', { method: 'PATCH', body: { id: c.id, active: !c.active } }))), mergeBtn(c)) : null)))))) : h('p', { className: 'muted', textContent: 'لسه مفيش طيارين. أضف أول طيار، أو ابدأ من الأسماء اللي تحت.' }));
    const tie = x => { const sel = h('select', { ariaLabel: 'اربطه بطيار' }, h('option', { value: '', textContent: 'اربطه بـ…' }), ...d.couriers.map(c => h('option', { value: c.id, textContent: c.name })), h('option', { value: 'new', textContent: '＋ طيار جديد بالاسم ده' }));
      sel.onchange = () => { if (!sel.value) return; run(() => sel.value === 'new' ? api('/api/couriers', { method: 'POST', body: { name: x.name, alias: x.name, source: x.source } }) : api('/api/couriers/alias', { method: 'PUT', body: { alias: x.name, source: x.source, courierId: Number(sel.value) } })); }; return sel; };
    $('couriersLeft').replaceChildren(d.unlinked.length ? h('div', { className: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ...['الاسم', 'المصدر', 'أوردرات', ''].map(t => h('th', { textContent: t })))),
      h('tbody', {}, ...d.unlinked.map(x => h('tr', {}, h('td', { textContent: x.name }), h('td', { textContent: x.source === 'site' ? 'الموقع' : 'Apex' }), h('td', { textContent: String(x.orders || 0) }), h('td', {}, admin ? tie(x) : null)))))) : h('p', { className: 'muted', textContent: 'كل الأسماء متربطة' }));
  }
  async function renderDesks() {
    const d = await api('/api/apex-names'), admin = isAdmin();
    const apexOf = id => d.apexNames.filter(a => a.employeeId === id).map(a => a.apexName);
    const taken = new Set(d.apexNames.map(a => a.apexName));
    const apexSel = e => {
      const mine = apexOf(e.id), first = norm(e.name).split(' ')[0];
      if (!admin) return mine.join('، ') || '—';
      const sel = h('select', { ariaLabel: 'اسمه في Apex' }, h('option', { value: '', textContent: mine.length ? '—' : 'اختار…' }));
      // Suggested: Apex names not tied to anyone that start like this employee's name.
      const free = d.apexSeen.filter(n => !taken.has(n)), sug = free.filter(n => first && norm(n).split(' ')[0] === first);
      if (sug.length) sel.append(h('optgroup', { label: 'مقترح' }, ...sug.map(n => h('option', { value: n, textContent: n }))));
      sel.append(h('optgroup', { label: 'كل الأسماء' }, ...free.filter(n => !sug.includes(n)).map(n => h('option', { value: n, textContent: n }))));
      sel.onchange = async () => { if (!sel.value) return; try { await api('/api/apex-names', { method: 'PUT', body: { apexName: sel.value, employeeId: e.id } }); renderDesks(); } catch (x) { say('desksNote', x.message); } };
      return h('span', { className: 'inline' }, ...mine.map(n => h('span', { className: 'pill ok chip' }, n + ' ', btn('×', async () => { await api('/api/apex-names', { method: 'PUT', body: { apexName: n, employeeId: null } }); renderDesks(); }, 'ghost small icon'))), sel);
    };
    table('desksTable', [{ title: 'الموظف', get: e => e.name }, { title: 'اسمه في Apex', get: e => apexOf(e.id).join('، '), show: apexSel }], state.employees.filter(e => e.active));
    // The names not tied to a person: each is marked as a branch / cashier account, a courier or unused (Karim 12-03), so only people are left.
    const open = (d.apexList || d.apexSeen.map(name => ({ name, orders: 0, kind: null }))).filter(x => !taken.has(x.name));
    const unmarked = open.filter(x => !x.kind);
    const markSel = x => {
      const sel = h('select', { ariaLabel: 'نوع الاسم' }, h('option', { value: '', textContent: x.kind ? (d.kinds?.[x.kind] || '—') : 'صنّفه…' }),
        ...Object.entries(d.kinds || {}).filter(([k]) => k !== 'person').map(([k, v]) => h('option', { value: k, textContent: v })), ...(x.kind ? [h('option', { value: '-', textContent: 'شيل التصنيف' })] : []));
      sel.onchange = async () => { if (!sel.value) return; try { await api('/api/apex-names', { method: 'PUT', body: { apexName: x.name, kind: sel.value === '-' ? null : sel.value } }); renderDesks(); } catch (e) { say('desksNote', e.message); } };
      return sel;
    };
    $('apexLeft').replaceChildren(open.length ? h('div', {}, h('p', { className: 'muted', textContent: unmarked.length ? 'غير مربوط وغير مصنّف: ' + unmarked.length + ' اسم' : 'كل الأسماء اتصنفت' }),
      h('div', { className: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ...['الاسم في Apex', 'أوردرات آخر ٧ أيام', 'النوع'].map(t => h('th', { textContent: t })))),
        h('tbody', {}, ...open.map(x => h('tr', {}, h('td', { textContent: x.name }), h('td', { textContent: String(x.orders || 0) }), h('td', {}, admin ? markSel(x) : (d.kinds?.[x.kind] || '—')))))))) : h('p', { className: 'muted', textContent: d.apexSeen.length ? 'كل الأسماء متربطة' : 'الأسماء هتظهر هنا أول ما مرصد الأوردرات يبعت من جهاز الكاشير' }));
  }

  // ---------- اللي المرصد اتعلمه ----------
  const LEARN_KIND = { 'branch:talabat': 'فرع طلبات ← فرع Apex', 'branch:site': 'فرع الموقع ← فرع Apex', unknown: 'حاجة جديدة ظهرت' };
  async function renderLearned() {
    const d = await api('/api/learned');
    const delays = new Map(d.delays.map(x => [x.branch, x.evidence]));
    table('learnedTable', [{ title: 'النوع', get: x => LEARN_KIND[x.kind] || x.kind }, { title: 'من', get: x => x.kind === 'unknown' ? ({ talabat: 'طلبات', site: 'الموقع' })[x.a] || x.a : x.a },
      { title: 'اتعلم إنه', get: x => x.b }, { title: 'الأدلة', get: x => x.evidence, show: x => x.evidence + (x.kind === 'unknown' ? ' أوردر' : ' ربط أكيد'), type: 'number' },
      { title: 'وقت الضرب المعتاد', get: x => delays.get(x.a) || 0, show: x => x.kind === 'branch:talabat' ? (delays.get(x.a) >= 10 ? 'اتعلمه من ' + delays.get(x.a) + ' أوردر' : 'لسه (' + (delays.get(x.a) || 0) + ' من 10)') : '—' },
      { title: 'آخر مرة', get: x => x.last, show: x => stamp(x.last), type: 'datetime' },
      { title: '', get: () => '', show: x => !isAdmin() || x.kind === 'unknown' ? '' : btn('انسى ده', async () => { if (!confirm('ينسى إن «' + x.a + '» هو «' + x.b + '»؟')) return; await api('/api/learned', { method: 'POST', body: { kind: x.kind, a: x.a, b: x.b } }); renderLearned(); }) }],
      d.facts, { empty: 'لسه ماتعلمش حاجة. أول ما أوردرات طلبات تتربط بالهاشتاج هيبدأ يتعلم.' });
  }

  // ---------- تليجرام ----------
  async function renderTelegram() {
    const t = await api('/api/telegram');
    const group = (label, chat, target, note) => h('div', { className: 'tg-group' }, h('span', { className: 'muted', textContent: label }),
      chat ? h('strong', { textContent: chat.title || chat.id }) : pill('مش مربوط', 'warn'), note ? h('small', { className: 'muted', textContent: note }) : null,
      h('span', { className: 'inline' }, chat ? btn('رسالة تجربة', () => tgTest(target)) : null, chat && target === 'branches' ? btn('فك الربط', async () => { if (!confirm('فك ربط جروب الفروع؟ تنبيهات الفروع هتنتظر لحد ربط جروب الفروع تاني.')) return; try { await api('/api/telegram', { method: 'POST', body: { action: 'unlinkBranches' } }); say('tgNote', 'اتفك ربط جروب الفروع.'); renderTelegram(); } catch (x) { say('tgNote', x.message); } }) : null));
    $('tgStatus').replaceChildren(h('p', {}, !t.configured ? 'البوت مش مربوط.' : 'البوت: @' + t.botName + ' · ' + (t.enabled ? 'التنبيهات شغالة' : 'التنبيهات متوقفة')),
      group('جروب الكول سنتر — المكالمات', t.chat, 'main', 'المكالمات والانتظار والموظفين وتغيّر حالة تنبيهاتهم.'),
      group('جروب الكول سنتر — الأونلاين وضرب الأوردر', t.onlineChat, 'online', 'أخطاء الضرب والتكرار والخصومات وتأخير الضرب وتغيّر حالتها. لازم يتربط عشان يستقبل التنبيهات.'),
      group('جروب المتابعة (ليك لوحدك)', t.managerChat, 'manager', 'ملخص آخر اليوم مع المقارنة بالأسبوع اللي فات، والحاجات اللي محتاجة تدخل منك: أوردر ماتسجلش، أوردر مستني ١٠ دقايق، فرع متأخر جداً، جزء من النظام واقف.'),
      group('جروب إدارات الفروع', t.branchChat, 'branches', t.branchChat ? 'تأخير خروج الأوردرات وكل الإلغاءات.' : 'تنبيهات الفروع بتنتظر لحد ربط جروبها؛ مش بتروح للكول سنتر.'));
    // One group per branch: each branch's delays and cancellations also go to its own group.
    const bg = t.branchGroups || {}, names = [...new Set([...(t.branchNames || []), ...Object.keys(bg)])].sort();
    tgBranchNames = names;
    $('tgBranchGroups').replaceChildren(h('h3', { textContent: 'جروب لكل فرع' }), h('p', { className: 'muted', textContent: 'تأخير خروج أوردرات الفرع وإلغاءاته (Apex وطلبات والموقع) بتروح لجروب الفرع بس، ومش بتروح لأي جروب مشترك. الفرع اللي لسه مالوش جروب، رسايله بتتسجل هنا ومش بتتبعت. ضيف البوت لجروب الفرع وابعت فيه رسالة، ودوس «دور على الجروب» واختار الفرع.' }),
      ...(names.length ? names.map(n => h('div', { className: 'tg-group' }, h('span', { className: 'muted', textContent: n }), bg[n] ? h('strong', { textContent: bg[n].title || bg[n].id }) : pill('مش مربوط', 'warn'),
        h('span', { className: 'inline' }, bg[n] ? btn('رسالة تجربة', async () => { try { await api('/api/telegram', { method: 'POST', body: { action: 'test', target: 'branch', branch: n } }); say('tgNote', 'اتبعتت رسالة تجربة لجروب فرع ' + n + '.'); } catch (x) { say('tgNote', x.message); } }) : null,
          bg[n] ? btn('فك الربط', async () => { if (!confirm('فك ربط جروب فرع ' + n + '؟')) return; try { await api('/api/telegram', { method: 'POST', body: { action: 'unlinkBranch', branch: n } }); renderTelegram(); } catch (x) { say('tgNote', x.message); } }) : null)))
        : [h('p', { className: 'muted', textContent: 'أسماء الفروع هتظهر هنا أول ما مرصد الأوردرات يبعت من جهاز الكاشير.' })]));
    $('tgSettings').elements.enabled.checked = t.enabled;
    const box = (title, list) => list.length ? [h('h3', { textContent: title }), ...list.map(r => h('label', {}, h('input', { type: 'checkbox', name: 'rule', value: r.key, checked: r.on }), ' ' + r.label.replace(/^الأوردرات: /, '')))] : [];
    const BR = ['ordersLate', 'ordersCancel', 'talabatCancel', 'sitePrep'], orderish = k => /^(orders|talabat|site|system|transfer|apex|stock)/.test(k);
    $('tgRules').replaceChildren(...box('الكول سنتر', t.rules.filter(r => !orderish(r.key))), ...box('الفروع', t.rules.filter(r => BR.includes(r.key))), ...box('الأونلاين وضرب الأوردر والسيستم', t.rules.filter(r => orderish(r.key) && !BR.includes(r.key))));
    const log = (await api('/api/telegram?log=1&date=' + cairoToday())).log;
    table('tgLog', [{ title: 'الوقت', get: x => x.createdAt, show: x => clock(x.createdAt), type: 'datetime' }, { title: 'الجروب', get: x => x.group || 'الكول سنتر' }, { title: 'النوع', get: x => x.label }, { title: 'الرسالة', get: x => x.text.split('\n')[0] },
      { title: 'اتبعت', get: x => ({ sent: 'أيوه', unconfirmed: 'مش مؤكد (تليجرام ماردش)', skipped: 'اتقفلت من غير إرسال', waiting: 'مستنية' })[x.state] || 'لأ' + (x.error ? ' — ' + x.error : '') }], log, { empty: 'مفيش تنبيهات النهارده', limit: 100 });
  }
  let tgBranchNames = [];
  async function tgTest(target) { try { await api('/api/telegram', { method: 'POST', body: { action: 'test', target } }); say('tgNote', 'اتبعتت رسالة تجربة لجروب ' + (target === 'branches' ? 'الفروع' : target === 'online' ? 'الأونلاين وضرب الأوردر' : target === 'manager' ? 'المتابعة' : 'المكالمات') + '.'); } catch (x) { say('tgNote', x.message); } }
  $('tgToken').onsubmit = async e => { e.preventDefault(); try { const r = await api('/api/telegram', { method: 'POST', body: { action: 'token', token: e.target.elements.token.value.trim() } }); e.target.reset(); say('tgNote', 'اتربط البوت @' + r.botName + '. ضيفه للجروب وابعت رسالة، وبعدين دوس «دور على الجروب».'); renderTelegram(); } catch (x) { say('tgNote', x.message); } };
  $('tgDiscover').onclick = async () => {
    try { const { chats } = await api('/api/telegram', { method: 'POST', body: { action: 'discover' } });
      if (!chats.length) return say('tgNote', 'البوت مش شايف أي جروب لسه. ضيفه للجروب وابعت فيه رسالة وجرب تاني.');
      $('tgChats').replaceChildren(...chats.map(c => h('option', { value: c.id, textContent: c.title }))); $('tgChats').hidden = $('tgChoose').hidden = $('tgChooseOnline').hidden = $('tgChooseBranches').hidden = $('tgChooseManager').hidden = false;
      $('tgBranchPick').replaceChildren(...tgBranchNames.map(n => h('option', { value: n, textContent: n }))); $('tgBranchPick').hidden = $('tgChooseBranch').hidden = !tgBranchNames.length; say('tgNote', 'اختار الجروب وحدد: المكالمات، الأونلاين وضرب الأوردر، أو الفروع.');
    } catch (x) { say('tgNote', x.message); }
  };
  const tgChoose = target => async () => { const o = $('tgChats').selectedOptions[0]; if (!o) return; try { await api('/api/telegram', { method: 'POST', body: { action: 'chat', chatId: o.value, title: o.textContent, target } }); say('tgNote', 'اتربط «' + o.textContent + '» كجروب ' + (target === 'branches' ? 'إدارات الفروع' : target === 'online' ? 'الأونلاين وضرب الأوردر' : target === 'manager' ? 'المتابعة' : 'المكالمات') + ' وجاتلكم رسالة تأكيد.'); $('tgChats').hidden = $('tgChoose').hidden = $('tgChooseOnline').hidden = $('tgChooseBranches').hidden = $('tgChooseManager').hidden = $('tgBranchPick').hidden = $('tgChooseBranch').hidden = true; renderTelegram(); } catch (x) { say('tgNote', x.message); } };
  $('tgChooseBranch').onclick = async () => { const o = $('tgChats').selectedOptions[0], n = $('tgBranchPick').value; if (!o || !n) return;
    try { await api('/api/telegram', { method: 'POST', body: { action: 'chat', chatId: o.value, title: o.textContent, target: 'branch', branch: n } }); say('tgNote', 'اتربط «' + o.textContent + '» كجروب فرع ' + n + ' وجاتلكم رسالة تأكيد.'); $('tgChats').hidden = $('tgChoose').hidden = $('tgChooseOnline').hidden = $('tgChooseBranches').hidden = $('tgBranchPick').hidden = $('tgChooseBranch').hidden = true; renderTelegram(); } catch (x) { say('tgNote', x.message); } };
  $('tgChooseManager').onclick = tgChoose('manager'); $('tgChooseOnline').onclick = tgChoose('online'); $('tgChoose').onclick = tgChoose('main'); $('tgChooseBranches').onclick = tgChoose('branches');
  $('tgSettings').onsubmit = async e => { e.preventDefault(); const f = e.target, rules = Object.fromEntries([...f.querySelectorAll('[name=rule]')].map(i => [i.value, i.checked]));
    try { await api('/api/telegram', { method: 'POST', body: { action: 'settings', enabled: f.elements.enabled.checked, rules } }); say('tgNote', 'اتحفظ.'); renderTelegram(); } catch (x) { say('tgNote', x.message); } };

  // The extension on this PC (if installed) receives the collector credentials through the page.
  function extensionCall(message, ms = 4000) {
    return new Promise(resolve => {
      const request = crypto.randomUUID(), t = setTimeout(() => { window.removeEventListener('message', on); resolve(null); }, ms);
      const on = e => { if (e.source === window && e.data?.source === 'MARSAD_EXTENSION' && e.data.request === request) { clearTimeout(t); window.removeEventListener('message', on); resolve(e.data.reply); } };
      window.addEventListener('message', on);
      window.postMessage({ source: 'MARSAD_ADMIN', request, ...message }, location.origin);
    });
  }
  $('linkCollector').onclick = async () => {
    say('collectorNote', 'جارٍ الربط…');
    if (!await extensionCall({ type: 'COLLECTOR_STATUS' }, 2000)) return say('collectorNote', 'الإضافة مش متثبتة على الجهاز ده (أو الصفحة مفتوحة من رابط غير رابط الإدارة).');
    try {
      const t = await api('/api/history', { method: 'POST', body: { action: 'token' } });
      const r = await extensionCall({ type: 'LINK_COLLECTOR', token: t.token, refreshToken: t.refreshToken });
      if (!r?.ok) { await api('/api/history', { method: 'POST', body: { action: 'revoke', refreshToken: t.refreshToken } }).catch(() => {}); return say('collectorNote', 'الإضافة رفضت الربط: ' + (r?.error || 'بدون رد')); }
      say('collectorNote', 'اتربط. الجهاز ده هيسحب سجل أرابيكس كل 15 دقيقة والانتظار لايف، طول ما تقارير أرابيكس متسجل فيها دخول.');
    } catch (e) { say('collectorNote', e.message); }
  };

  // ---------- exports ----------
  document.addEventListener('click', async e => {
    const kind = e.target.closest('[data-export]')?.dataset.export;
    if (!kind) return;
    try {
      if (kind === 'priceDiffs') return exportRows('فروق-الأسعار', priceDiffColumns, priceDiffRows);
      if (kind === 'daily') return DAILY.export(state.to);
      if (kind === 'trend') return TREND.export();
      if (kind === 'autoReasons') return exportRows('اسباب-التحويل-اليدوي', autoReasonColumns, autoReasonRows);
      if (kind === 'closures') return exportRows('إغلاق-الفروع', closureColumns, closureRows);
      if (OR.exportKind(kind) || SITE.exportKind(kind) || INS.exportKind(kind)) return;
      if (kind === 'queues') exportRows('انواع-الطلبات', queueColumns, (await dayHistory()).queues || []);
      if (kind === 'team') exportRows('اداء-الموظفين', teamColumns, teamRows(await dayData()));
      if (kind === 'calls') exportRows('المكالمات', callColumns, filteredCalls(await dayRows()));
      if (kind === 'hours') exportRows('على-مدار-اليوم', slotColumns, hourRows(await dayData()));
      if (kind === 'profile') { await dayRows(); const t = profileTables; exportSheets('ملف-' + name(state.profile), [['الجلسات', ...t.sessions], ['البريكات', ...t.breaks], ['المكالمات', ...t.calls], ['الحالات', ...t.states]]); }
      if (kind === 'breakTotals') exportRows('البريك-لكل-موظف', att.totalColumns.slice(0, 4), att.totals);
      if (kind === 'overlaps') exportRows('بريكات-مع-بعض', att.overlapColumns, att.overlaps);
      if (kind === 'breaks') exportRows('البريكات', breakColumns, att.breaks);
      if (kind === 'breakRequests') exportRows('طلبات-البريك', requestColumns, requestRows);
      if (kind === 'sessions') exportRows('الدخول-والخروج', sessionColumns, att.sessions);
      if (kind === 'shifts') exportRows('نهاية-الشيفت', shiftColumns, shiftRows);
      if (kind === 'reviews') exportRows('المتابعة', reviewColumns().map(c => c.title === 'الحالة' ? { ...c, show: undefined } : c), reviewRows);
      if (kind === 'audit') exportRows('سجل-التغييرات', auditColumns, auditRows);
      if (kind === 'missed') exportRows('الفائتة', missedColumns.slice(0, -1), ((await dayHistory()).missed || []).filter(m => !$('missedClass').value || m.classification === $('missedClass').value));
    } catch (x) { showError(x); }
  });

  // ---------- navigation ----------
  // Seven sections across the top; each has its own pages as tabs under it. One period (from–to) for every page that has one.
  const VIEWS = { home: ['الرئيسية', null], performance: ['أداء الفروع والكول سنتر', () => PERFORMANCE.render()], now: ['الكول سنتر الآن', null],
    day: ['الكول سنتر: اليوم', () => Promise.all([renderDay(), renderHours(), renderCalls(), DAILY.render(state.to), AGENTS.renderRecon()])], team: ['أداء الموظفين', () => Promise.all([renderTeam(), AGENTS.renderStaff()])], profile: ['ملف الموظف', renderProfile],
    breaks: ['البريك والحضور ونهاية الشيفت', () => Promise.all([refreshRequests(), renderAttendance(), renderShifts()])], missed: ['المكالمات الفائتة', () => Promise.all([renderMissed(), AGENTS.renderMisses(), AGENTS.renderUnanswered()])], reasons: ['أسباب المكالمات', () => Promise.all([REASONS.render(), AGENTS.renderConversion()])], roster: ['جدول مواعيد الموظفين', () => { if (!importsMounted && canWrite()) { importsMounted = true; IMPORTS.mount($('rosterImports'), { onSaved: () => ROSTER.render() }); } return ROSTER.render(); }], forecast: ['التوقع والاحتياج', () => FC.render()], arabicssData: ['بيانات أرابيكس', () => ARB.render()],
    branchesNow: ['الفروع الآن', null], transferLive: ['التحويلات لايف', () => TL.refresh()], transfer: ['تحويل وضرب الأوردرات: طلبات والموقع', () => Promise.all([SITE.renderTalabat(), SITE.renderTransfer(), OR.renderEntry()])], transferReport: ['مراجعة التحويل الآلي', () => Promise.all([renderAutoReasons(), renderPriceDiffs()])], trend: ['على مدار الوقت', () => TREND.render(state.day, state.to)],
    sales: ['المبيعات', () => INS.renderSales()], branches: ['الفروع', () => Promise.all([KPI.render(), renderClosures(), OR.renderBranches(), INS.renderBranch(), SITE.renderBranches()])],
    cancels: ['الإلغاءات', () => Promise.all([OR.renderCancels(), SITE.renderBranchTalabatCancels(), INS.renderCancelOwners()])],
    kpi: ['تقييم الموظفين والمشرفين', () => KPI.render()], followup: ['المتابعة والاستثناءات', renderFollowup], bot: ['بوت الفروع', () => BOT.render()], qa: ['الجودة: تقييم المكالمات', () => QA.render()], cs: ['خدمة العملاء: الشكاوى والتقييمات', () => Promise.all([CS.render(), AGENTS.renderCustomers()])], exports: ['التقارير اليومية Excel', async () => EXP.render(setRange, cairoToday())],
    people: ['الموظفين والمستخدمين', renderManage], messages: ['رسايل للموظفين', renderManage], telegram: ['تنبيهات تليجرام', renderManage],
    auto: ['التشغيل الآلي', renderAuto], system: ['حالة النظام', renderSystem], guide: ['طريقة حساب الأرقام', async () => {}] };
  // Old page names (links, other parts of the page) open the page they are part of now.
  const ALIAS = { calls: 'day', daily: 'day', hours: 'day', requests: 'breaks', attendance: 'breaks', shifts: 'breaks', talabat: 'transfer', siteTransfer: 'transfer', siteBranches: 'branches', branchFile: 'branches', manage: 'people', entry: 'transfer' };
  const DAY_VIEWS = ['performance', 'trend', 'transferReport', 'day', 'team', 'profile', 'breaks', 'missed', 'reasons', 'followup', 'bot', 'transfer', 'qa', 'cs', 'exports', 'sales', 'branches', 'cancels', 'kpi'];
  const SECTION_OF = {};
  for (const t of document.querySelectorAll('#nav .tabset')) for (const b of t.querySelectorAll('[data-view]')) SECTION_OF[b.dataset.view] = t.dataset.sec;
  // Karim 11-16 «شيل التكرارات»: the three live pages are on home (its headings open them full size).
  SECTION_OF.home = SECTION_OF.now = SECTION_OF.transferLive = SECTION_OF.branchesNow = 'home';
  // Karim 11-14: home first, then orders; reports with the KPIs and follow-up; the team's pages together.
  const lastIn = { home: 'home', calls: 'day', lost: 'missed', team: 'team', orders: 'transfer', settings: 'auto' };
  function setSection(sec) {
    state.section = sec;
    for (const b of document.querySelectorAll('#sections [data-section]')) { const on = b.dataset.section === sec; b.classList.toggle('active', on); b.setAttribute('aria-current', on ? 'true' : 'false'); }
    for (const n of document.querySelectorAll('#nav .tabset')) n.hidden = n.dataset.sec !== sec;
    $('subbar').classList.toggle('empty', sec === 'home');
  }
  $('sections').onclick = e => { const sec = e.target.closest('[data-section]')?.dataset.section; if (sec) show(lastIn[sec]); };
  const periodText = () => state.day === state.to ? 'يوم ' + state.day : 'من ' + state.day + ' إلى ' + state.to;
  // Karim 12-15 (permissions): a person with a permission list sees only the pages those permissions open (the server enforces the same by route).
  const VIEW_PERM = { home: 'live', now: 'live', transferLive: 'ops', branchesNow: 'ops', day: 'reports', trend: 'reports', forecast: 'reports', missed: 'reports', reasons: 'reports', kpi: 'reports', performance: 'reports', exports: 'reports', sales: 'reports', arabicssData: 'reports', team: 'reports', profile: 'reports',
    followup: 'qa', qa: 'qa', roster: 'roster', breaks: 'breaks', messages: 'messages', cs: 'cs', people: ['users', 'messages'], system: 'settings', telegram: 'settings', cancels: 'ops', auto: 'ops', bot: 'ops', branches: 'ops', transfer: 'ops', transferReport: 'ops' };
  const canView = v => { const need = VIEW_PERM[v]; if (!who?.perms || !need) return true; return [].concat(need).some(k => who.perms.includes(k) || who.perms.includes(k + '.edit')); };
  const firstView = () => ['home', ...Object.keys(VIEWS)].find(v => VIEWS[v] && canView(v)) || 'guide';
  function applyNav() {
    for (const b of document.querySelectorAll('#nav [data-view]')) b.hidden = !canView(b.dataset.view);
    for (const b of document.querySelectorAll('#sections [data-section]')) {
      const sec = b.dataset.section, ok = Object.keys(SECTION_OF).filter(v => SECTION_OF[v] === sec && v !== 'guide' && canView(v));
      b.hidden = !ok.length;
      if (ok.length && !canView(lastIn[sec])) lastIn[sec] = ok[0];
    }
  }
  // Karim 12-29: days whose Arabicss call log stopped early are said above the numbers that count on them.
  const GAP_VIEWS = ['day', 'team', 'kpi', 'trend', 'missed', 'profile', 'performance'];
  async function gapNote(view) {
    const el = $('gapNote'), from = state.day === state.to ? prevRange()[0] : state.day, key = from + '|' + state.to; if (!GAP_VIEWS.includes(view)) { el.hidden = true; return; }
    let d; try { d = await cached('gaps:' + key, 300000, () => api('/api/log-gaps?from=' + from + '&to=' + state.to)); } catch { return; }
    if (state.view !== view || state.to !== key.split('|')[1]) return;
    el.hidden = !d.gaps.length;
    el.textContent = 'تنبيه: مكالمات أرابيكس مش كاملة — ' + d.gaps.map(g => g.day.slice(8) + '/' + g.day.slice(5, 7) + (g.until ? ' لحد ' + (cairoDay(g.until) === g.day ? '' : 'يوم ') + hm(g.until) : ' ماتسحبتش')).join('، ') + '. أرقام المكالمات في الأيام دي أقل من الحقيقة، والمقارنة بيها مش دقيقة.';
  }
  const cairoDay = v => new Date(v).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  let showTurn = null;
  async function show(view, force = false) {
    view = ALIAS[view] || view;
    if (!VIEWS[view]) view = 'home';
    if (!canView(view)) view = firstView();
    if (csOnly()) view = 'cs';
    if (state.view === 'system' && view !== 'system') clearApexDeviceInventory();
    state.view = view;
    const sec = SECTION_OF[view] || 'calls'; lastIn[sec] = view; if (sec !== state.section) setSection(sec);
    for (const b of document.querySelectorAll('#nav [data-view]')) { const on = b.dataset.view === view; b.classList.toggle('active', on); b.setAttribute('aria-current', on ? 'page' : 'false'); }
    placeLive(view);
    for (const s of document.querySelectorAll('.view')) s.hidden = s.id !== 'view-' + view;
    $('title').textContent = VIEWS[view][0];
    const dated = DAY_VIEWS.includes(view);
    $('dayPicker').hidden = !dated; $('period').textContent = dated ? periodText() : '';
    for (const c of document.querySelectorAll('[data-range]')) c.classList.toggle('on', rangeOf(c.dataset.range).join() === [state.day, state.to].join());
    $('top').hidden = view === 'now' || view === 'branchesNow' || view === 'transferLive' || view === 'home';
    try { history.replaceState(null, '', '#' + view); } catch {}
    showError(null); sayOneDay(); gapNote(view).catch(() => {});
    refreshRequests();
    if (view === 'now') return tick();
    if (view === 'home') { AGENTS.renderQueues(); tick(); OR.drawBoard(); OR.refreshBoard().catch(() => {}); TL.refresh().catch(() => {}); }
    if (view === 'home') return HOME.refresh().then(() => syncStatus(true)).catch(e => { syncStatus(false); showError(e); });
    if (view === 'branchesNow') { OR.drawBoard(); return OR.refreshBoard().then(() => syncStatus(true)).catch(e => { syncStatus(false); showError(e); }); }
    // Karim 12-29: while another period loads, the figures still on the page belong to the one before: they are dimmed until the new ones are in.
    const page = $('view-' + view), period = state.day + '|' + state.to, turn = showTurn = {};
    if (page && dated) page.classList.toggle('stale', !!page.dataset.period && page.dataset.period !== period);
    try { syncStatus(true, 'جارٍ التحميل…'); if (force) cache.delete(rangeKey()); await VIEWS[view][1](); if (turn === showTurn && page && dated) { page.dataset.period = period; page.classList.remove('stale'); } if (turn === showTurn) syncStatus(true); } catch (e) { if (turn !== showTurn) return; syncStatus(false); showError(e); }
  }
  $('nav').onclick = e => { const v = e.target.closest('[data-view]')?.dataset.view; if (v) show(v); };
  $('reqBell').onclick = () => show('breaks');
  window.addEventListener('hashchange', () => { const v = decodeURIComponent(location.hash.slice(1)); if (token && v && v !== state.view) show(v); });
  // Period presets: today, yesterday, the last 7 days, this month.
  const back = n => new Date(Date.parse(cairoToday() + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
  const rangeOf = k => { const t = cairoToday(); return k === 'today' ? [t, t] : k === 'yesterday' ? [back(1), back(1)] : k === 'week' ? [back(6), t] : k === 'month' ? [t.slice(0, 8) + '01', t] : []; };
  for (const c of document.querySelectorAll('[data-range]')) c.onclick = () => { const [f, t] = rangeOf(c.dataset.range); setRange(f, t); };
  const setDay = d => { const today = cairoToday(); state.day = !d || d > today ? today : d; state.to = state.day; $('dayTo').value = state.to; $('day').value = state.day; $('dayNext').disabled = state.day >= today; show(state.view); };
  const shiftDay = n => new Date(Date.parse(state.day + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  $('applyRange').onclick = () => { const from = $('day').value, to = $('dayTo').value; if (!from || !to || to < from || to > cairoToday()) return showError(Error('اختار فترة صحيحة من وإلى')); if ((Date.parse(to) - Date.parse(from)) / 864e5 >= 93) return showError(Error('اختار فترة لا تتجاوز 93 يوم')); state.day = from; state.to = to; $('dayNext').disabled = to >= cairoToday(); show(state.view); };
  $('dayPrev').onclick = () => setDay(shiftDay(-1)); $('dayNext').onclick = () => setDay(shiftDay(1)); $('dayToday').onclick = () => setDay(cairoToday());
  for (const id of ['callSearch', 'callEmployee', 'callStatus']) $(id).addEventListener('input', () => renderCalls().catch(showError));
  $('missedClass').onchange = () => renderMissed().catch(showError);

  // Karim 11-14 «عايز الرئيسيه اول صفحه فيها كل اللايفات»: the home page shows the three live screens as they are —
  // the same elements, moved into it while it is open and back to their own pages after.
  const liveOn = v => state.view === v || state.view === 'home';
  const LIVE = [[['nowStale', 'nowArc'], 'view-now', 'homeCalls'], [['tlBody'], 'view-transferLive', 'homeTransfers'], [['boardRoot'], 'view-branchesNow', 'homeBranches']];
  function placeLive(view) {
    for (const [ids, own, slot] of LIVE) {
      const to = view === 'home' ? $(slot) : $(own), els = ids.map(id => $(id)).filter(Boolean);
      if (els.length && els[0].parentNode !== to) to.prepend(...els);
    }
  }
  let ticking = false;
  async function tick() {
    if (!token || !liveOn('now') || document.hidden || ticking) return;
    ticking = true;
    try { await refreshNow(); syncStatus(true); showError(null); } catch (e) { syncStatus(false); } finally { ticking = false; }
  }
  // One draw per second: fetch, then draw (timers keep counting from the last good data).
  setInterval(() => { if (token && !document.hidden && (state.view === 'home' || state.view === 'now')) AGENTS.renderQueues(); }, 5000);
  setInterval(() => { tick(); if (liveOn('now') && Date.now() - (state.drawnAt || 0) > 900) { renderNow(); state.drawnAt = Date.now(); } }, 1000);
  setInterval(() => { if (token && !document.hidden) refreshRequests(); }, 30000);
  // الفروع الآن: timers every second, the summary every 5 seconds; elsewhere only the late badge, every 30 seconds.
  let boardBusy = false, boardAt = 0;
  setInterval(() => {
    if (!token || document.hidden || csOnly() || !canView('branchesNow')) return;
    if (liveOn('branchesNow')) OR.tickBoard();
    const every = liveOn('branchesNow') ? 10000 : 60000;
    if (boardBusy || Date.now() - boardAt < every) return;
    boardBusy = true; boardAt = Date.now();
    OR.refreshBoard().then(() => { if (liveOn('branchesNow')) { syncStatus(true); showError(null); } }).catch(() => { if (state.view === 'branchesNow') syncStatus(false); }).finally(() => { boardBusy = false; });
  }, 1000);
  // الرئيسية: every 5 seconds.
  let homeAt = 0;
  setInterval(() => {
    if (token && !document.hidden && state.view === 'home') HOME.tick();
    if (!token || document.hidden || state.view !== 'home' || Date.now() - homeAt < 5000) return;
    homeAt = Date.now();
    HOME.refresh().then(() => { syncStatus(true); showError(null); }).catch(() => syncStatus(false));
  }, 1000);
  // التحويلات لايف: the clocks every second, the list every 5 seconds.
  let tlAt = 0;
  setInterval(() => {
    if (!token || document.hidden || !liveOn('transferLive')) return;
    TL.tick();
    if (Date.now() - tlAt < 5000) return;
    tlAt = Date.now();
    TL.refresh().then(() => { syncStatus(true); showError(null); }).catch(() => syncStatus(false));
  }, 1000);
  // The day picker's latest day follows the 9am change.
  setInterval(() => { const t = cairoToday(); if ($('day').max !== t) { $('day').max = t; $('dayTo').max = t; $('dayNext').disabled = state.to >= t; } }, 60000);
  // Today's numbers on the open page refresh every minute.
  // Skipped while the supervisor is choosing or typing something on the page, or has a section open, so nothing they picked is lost.
  const busyHere = () => { const a = document.activeElement, v = document.querySelector('.view:not([hidden])'); return !!v && ((a && v.contains(a) && /^(SELECT|INPUT|TEXTAREA)$/.test(a.tagName)) || !!v.querySelector('details[open]')); };
  setInterval(() => { if (token && DAY_VIEWS.includes(state.view) && !['followup', 'qa', 'cs', 'exports'].includes(state.view) && state.to === cairoToday() && !document.hidden && !busyHere()) show(state.view, true); }, 60000);

  // ---------- sign in ----------
  async function enter() {
    const d = await api('/api/admin-access');
    who = d.identity;
    $('who').textContent = who.name + ' · ' + ROLE[who.role];
    $('login').hidden = true; $('app').hidden = false;
    document.body.classList.toggle('cs-only', csOnly());
    $('dayTo').value = state.to; $('dayTo').max = cairoToday(); $('day').value = state.day; $('day').max = cairoToday(); $('dayNext').disabled = true;
    if (csOnly()) return show('cs');
    applyNav();
    await loadEmployees();
    refreshRequests();
    show(decodeURIComponent(location.hash.slice(1)) || 'home');
  }
  function logout(message = '') {
    if (token) fetch(API + '/api/admin-access', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-password': token }, body: JSON.stringify({ action: 'logout' }), keepalive: true }).catch(() => {});
    clearApexDeviceInventory();
    token = ''; who = null; sessionStorage.removeItem(TOKEN); cache.clear();
    $('app').hidden = true; $('login').hidden = false; $('loginError').textContent = message;
  }
  $('logout').onclick = () => logout();
  // A brand-new server has no main password yet: the first screen chooses it.
  let setup = false;
  const checkSetup = () => fetch(API + '/api/admin-access/setup').then(r => r.json()).then(d => {
    setup = !!d.needed;
    $('setupNote').hidden = $('confirmRow').hidden = !setup; $('confirmation').required = setup;
    $('password').autocomplete = setup ? 'new-password' : 'current-password'; $('loginButton').textContent = setup ? 'حفظ ودخول' : 'دخول';
  }).catch(() => {});
  $('loginForm').onsubmit = async e => {
    e.preventDefault(); $('loginError').textContent = '';
    try {
      const body = setup ? { action: 'setup', password: $('password').value, confirmation: $('confirmation').value } : { action: 'login', password: $('password').value };
      const r = await fetch(API + '/api/admin-access', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw Error(d.error || 'تعذر الدخول');
      token = d.token; sessionStorage.setItem(TOKEN, token); $('password').value = $('confirmation').value = '';
      if (setup) checkSetup();
      await enter();
    } catch (x) { $('loginError').textContent = x.message === 'Failed to fetch' ? 'السيرفر مش متاح' : x.message; }
  };
  checkSetup();
  if (token) enter().catch(() => logout()); else $('login').hidden = false;
})();
