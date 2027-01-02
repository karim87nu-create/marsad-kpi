// الإدارة المركزية — a page of its own at /central/, on the same server and sign-in. No Marsad screen links to it. Administrator only.
// One shell for every section: the branch and the period are chosen once, every list is the same table (search, filters, sorting,
// selection, Excel), and every action goes through the same panel (preview → run → result).
// It reads when opened or refreshed; only the dashboard of today reads again by itself, once a minute, while it is on screen.
const $ = id => document.getElementById(id), KEY = 'marsad-central-token', DEV = '/api/system/branch-devices', C = '/api/system/central';
const BRANCH = { 1: 'التجمع', 2: 'مدينة نصر', 3: 'مدينتي' }, NAMES = Object.values(BRANCH);
const ERR = { code_exists: 'فيه رمز لسه شغال للفرع ده', branch_state_changed: 'الحالة اتغيرت، دوس تحديث', approval_requires_recent_matching_probe: 'لازم السيرفر يكون بعت قراءة سليمة في آخر 12 دقيقة، والبصمتين متطابقتين',
  device_changed: 'الجهاز اتغير، دوس تحديث', branch_already_registered: 'الفرع مربوط بالفعل', branch_registry_not_activated: 'سجل ربط الفروع مش متفعل على السيرفر' };
const store = { get: k => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { /* private window */ } } };
let token = store.get(KEY) || '', turn = 0, timer = 0, review = null;
const keep = v => { token = v; store.set(KEY, v || null); };

// ---- small helpers ----
const num = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }), whole = n => Math.round(Number(n)).toLocaleString('en-US'), signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n));
const when = (x, o) => x ? new Date(x).toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', ...o }) : null, fmt = x => when(x, { dateStyle: 'short', timeStyle: 'short' }) || '—', hm = x => when(x, { hour: '2-digit', minute: '2-digit' }), dm = d => when(d + 'T12:00:00Z', { day: 'numeric', month: 'numeric' });
const today = () => new Date(Date.now() - 9 * 3600000).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }), shift = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);   // the work day starts at 9
function el(tag, text, cls) { const n = document.createElement(tag); if (text != null) n.textContent = String(text); if (cls) n.className = cls; return n; }
const box = (tag, cls, ...kids) => { const n = el(tag, null, cls); n.append(...kids.filter(x => x != null)); return n; };
function icon(name) { const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use'); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#i-' + name); s.append(u); return s; }
const pill = (text, tone = '') => el('span', text, 'pill ' + tone);
function button(text, cls, run) { const b = el('button', text, cls); b.type = 'button'; b.onclick = async () => { b.disabled = true; $('error').textContent = ''; try { await run(); } catch (e) { show(e); } finally { b.disabled = false; } }; return b; }
function field(text, max) { const l = el('label', text), i = el('input'); i.maxLength = max; i.dir = 'ltr'; i.autocomplete = 'off'; l.append(i); return [l, i]; }
const facts = list => { const dl = el('dl', null, 'facts'); for (const [k, v] of list) { const d = el('dd'); d.append(v ?? '—'); dl.append(el('dt', k), d); } return dl; };
const panel = (title, tools, ...body) => box('section', 'panel', title ? box('div', 'top', el('h2', title), ...(tools || [])) : null, ...body);
const words = e => ERR[e.message] || (/[\u0600-\u06ff]/.test(e.message) ? e.message : 'ماتمش. جرّب تاني');
function show(e) { if (e.status === 401) { logout(); $('loginError').textContent = 'الدخول انتهى، ادخل تاني'; return; } const open = $('sheet').open && $('sheetBody').querySelector('.error'); if (open) open.textContent = words(e); else $('error').textContent = words(e); }
async function api(path, { method = 'GET', body } = {}) {
  let r; try { r = await fetch(path, { method, cache: 'no-store', headers: { 'x-admin-password': token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); } catch { throw Error('السيرفر مش متاح دلوقتي'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(Error(d.error || 'failed'), { status: r.status });
  return d;
}
function sheet(title, ...body) { $('sheetTitle').textContent = title; $('sheetBody').replaceChildren(...body); if (!$('sheet').open) $('sheet').showModal(); }

// ---- one table for every list ----
// columns: { key, title, get(row), show(row)?, type: 'num'|'datetime'|'text', pick: true (a filter of its values), wrap }.
function dataTable({ name, columns, rows, id, search, actions = [], open, empty = 'مفيش حاجة هنا.', sort: first, preset = {}, total }) {
  const PAGE = 100, root = el('div'), body = el('tbody'), picked = new Map(), filters = new Map(); let q = '', sort = first || null, page = 0, view = [];
  const fold = v => String(v ?? '').toLowerCase().replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x660).replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'), hay = new Map(rows.map(r => [r, fold(search ? search(r) : columns.map(c => c.get(r)).join(' '))]));
  const tools = el('div', null, 'tools'), input = Object.assign(el('input'), { type: 'search', placeholder: 'بحث' }); input.setAttribute('aria-label', 'بحث في ' + name);
  let wait = 0; input.oninput = () => { clearTimeout(wait); wait = setTimeout(() => { q = fold(input.value.trim()); page = 0; draw(); }, 120); };
  tools.append(input);
  for (const c of columns.filter(c => c.pick)) {
    const values = [...new Set(rows.map(c.get).filter(v => v != null && v !== ''))].sort((a, b) => String(a).localeCompare(String(b), 'ar')); if (values.length < 2 && !preset[c.key]) continue;
    const s = el('select'); s.setAttribute('aria-label', c.title); s.append(new Option(c.title + ': الكل', '')); for (const v of values) s.append(new Option(v, v));
    if (preset[c.key] && values.includes(preset[c.key])) { s.value = preset[c.key]; filters.set(c, preset[c.key]); }
    s.onchange = () => { s.value ? filters.set(c, s.value) : filters.delete(c); page = 0; draw(); }; tools.append(s);
  }
  const count = el('span', null, 'count'), excel = button('Excel', 'q', () => save(view)); excel.prepend(icon('down')); excel.title = 'تصدير اللي ظاهر في الجدول'; tools.append(count, excel);
  const bulk = el('div', null, 'bulk'), bulkText = el('strong'); bulk.hidden = true; bulk.append(bulkText, button('تصدير المحدد', 'q', () => save([...picked.values()])), ...actions.map(a => button(a.label, a.cls || '', () => a.run([...picked.values()]))), button('إلغاء التحديد', 'q', () => { picked.clear(); draw(); }));
  const table = el('table'), head = el('thead'), hr = el('tr'), all = Object.assign(el('input'), { type: 'checkbox' }); all.setAttribute('aria-label', 'تحديد كل اللي ظاهر');
  all.onchange = () => { for (const r of view) all.checked ? picked.set(id(r), r) : picked.delete(id(r)); draw(); };
  if (id) { const h = el('th', null, 'pick'); h.append(all); hr.append(h); }
  const heads = columns.map(c => { const h = el('th', null, c.type === 'num' ? 'n' : ''), b = el('button', c.title); h.scope = 'col'; b.type = 'button'; b.onclick = () => { sort = sort?.key === c.key ? { key: c.key, down: !sort.down } : { key: c.key, down: c.type !== 'text' && c.type != null }; page = 0; draw(); }; h.append(b); hr.append(h); return [c, h]; });
  head.append(hr); table.append(head, body); const pager = el('div', null, 'pager'), none = el('p', rows.length ? 'مفيش نتيجة بالبحث أو الفلتر ده.' : empty, 'empty'), wrap = box('div', 'scroll', table); wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-label', name);
  function save(list) {
    if (!list.length) throw Error('مفيش صفوف للتصدير'); if (!window.MarsadXlsx) throw Error('ملف التصدير لسه بيحمّل، جرّب تاني');
    window.MarsadXlsx.download(name, columns.map(c => ({ title: c.title, type: c.type === 'num' ? 'number' : c.type === 'datetime' ? 'datetime' : 'text', width: c.wrap ? 40 : undefined })), list.map(r => columns.map(c => c.get(r) ?? null)), name.slice(0, 31));
  }
  function line(r, cls) {
    const t = el('tr', null, cls || (id && picked.has(id(r)) ? 'on' : open ? 'go' : ''));
    if (id) { const c = el('td', null, 'pick'); if (!cls) { const x = Object.assign(el('input'), { type: 'checkbox', checked: picked.has(id(r)) }); x.setAttribute('aria-label', 'تحديد'); x.onclick = e => e.stopPropagation(); x.onchange = () => { x.checked ? picked.set(id(r), r) : picked.delete(id(r)); draw(); }; c.append(x); } t.append(c); }
    for (const c of columns) { const v = c.show ? c.show(r) : c.get(r), d = el('td', null, c.type === 'num' ? 'n' : c.wrap ? 'wrap' : ''); d.append(v == null || v === '' ? '—' : v.nodeType ? v : c.type === 'num' ? el('span', num(v)) : c.type === 'datetime' ? fmt(v) : String(v)); t.append(d); }
    if (open && !cls) { t.onclick = () => open(r); t.tabIndex = 0; t.onkeydown = e => { if (e.key === 'Enter' && e.target === t) open(r); }; }
    return t;
  }
  function draw() {
    view = rows.filter(r => (!q || q.split(/\s+/).every(w => hay.get(r).includes(w))) && [...filters].every(([c, v]) => String(c.get(r)) === v));
    const c = sort && columns.find(x => x.key === sort.key);
    if (c) { const m = sort.down ? -1 : 1, g = new Map(view.map(r => [r, c.get(r)])); view.sort((a, b) => { const x = g.get(a), y = g.get(b); if (x == null || x === '') return y == null || y === '' ? 0 : 1; if (y == null || y === '') return -1; return m * (c.type === 'num' ? x - y : String(x).localeCompare(String(y), 'ar', { numeric: true })); }); }
    const pages = Math.max(1, Math.ceil(view.length / PAGE)); page = Math.min(page, pages - 1);
    for (const [k, h] of heads) { if (sort?.key === k.key) h.setAttribute('aria-sort', sort.down ? 'descending' : 'ascending'); else h.removeAttribute('aria-sort'); }
    body.replaceChildren(...view.slice(page * PAGE, page * PAGE + PAGE).map(r => line(r)), ...(total && view.length ? [line(total(view), 'sum')] : []));
    count.textContent = view.length === rows.length ? num(rows.length) : num(view.length) + ' من ' + num(rows.length); wrap.hidden = !view.length; none.hidden = !!view.length; excel.disabled = !view.length;
    bulk.hidden = !picked.size; bulkText.textContent = 'محدد ' + num(picked.size); all.checked = !!view.length && view.every(r => id && picked.has(id(r))); all.indeterminate = !all.checked && picked.size > 0;
    pager.hidden = pages < 2; if (pages > 1) { const go = n => () => { page += n; draw(); wrap.scrollTop = 0; }, a = button('السابق', 'q', go(-1)), b = button('التالي', 'q', go(1)); pager.replaceChildren(a, el('span', (page + 1) + ' من ' + pages), b); a.disabled = page === 0; b.disabled = page === pages - 1; }
  }
  draw(); root.append(tools, bulk, wrap, none, pager); return root;
}

// ---- the chosen branch and period, the same on every page ----
const scope = { branch: store.get('central-branch') || '', from: store.get('central-from') || today(), to: store.get('central-to') || today() };
if (scope.to > today() || scope.from > scope.to) scope.from = scope.to = today();
const inBranch = b => !scope.branch || b === scope.branch, span = () => '?from=' + scope.from + '&to=' + scope.to, spanText = () => scope.from === scope.to ? (scope.to === today() ? 'النهارده' : dm(scope.to)) : 'من ' + dm(scope.from) + ' لـ ' + dm(scope.to);
const PRESET = [['النهارده', 0, 0], ['امبارح', 1, 1], ['آخر 7 أيام', 7, 1], ['الشهر', null, 0]];
const range = ([, a, b]) => a == null ? [today().slice(0, 8) + '01', today()] : [shift(today(), -a), shift(today(), -b)];
function drawScope() {
  $('branch').value = scope.branch; $('from').value = scope.from; $('to').value = scope.to; $('from').max = $('to').max = today();
  [...$('presets').children].forEach((b, i) => { const [x, y] = range(PRESET[i]); b.setAttribute('aria-pressed', String(x === scope.from && y === scope.to)); });
}
function setScope(x) { Object.assign(scope, x); if (scope.from > scope.to) x.from ? scope.to = scope.from : scope.from = scope.to; store.set('central-branch', scope.branch); store.set('central-from', scope.from); store.set('central-to', scope.to); drawScope(); go(); }

// ---- لوحة التحكم ----
const LINK = { on: ['متصل', 'ok'], down: ['القراءة واقفة', 'bad'], pending: ['مستني اعتمادك', 'warn'], none: ['مش مربوط', ''] }, sumOf = (list, f) => list.reduce((n, x) => n + (f(x) || 0), 0), pct = (a, b) => b ? (a / b - 1) * 100 : null;
const change = p => p == null ? null : el('span', (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p).toFixed(1) + '%', 'num ' + (p > 0 ? 'ok' : p < 0 ? 'bad' : ''));
async function home(mine) {
  const d = await api(C + '/overview' + span()); if (mine !== turn) return;
  const list = d.branches.filter(b => inBranch(b.name)), t = { orders: sumOf(list, b => b.orders), sales: sumOf(list, b => b.sales), cancels: sumOf(list, b => b.cancels) }, prev = list.every(b => b.before) ? { orders: sumOf(list, b => b.before.orders), sales: sumOf(list, b => b.before.sales) } : null, live = d.now && list.map(b => d.now.branches[b.name]);
  const strip = el('dl', null, 'strip'), cell = (k, v, small, tone) => { const x = box('dd', tone || '', el('span', v, 'num')); if (small) x.append(' ', typeof small === 'string' ? el('small', small, 'muted') : box('small', '', small)); strip.append(box('div', '', el('dt', k), x)); };
  cell('المبيعات', whole(t.sales), prev ? change(pct(t.sales, prev.sales)) : 'ج'); cell('الأوردرات', num(t.orders), prev ? change(pct(t.orders, prev.orders)) : null);
  cell('الملغي', num(t.cancels), t.orders + t.cancels ? (t.cancels / (t.orders + t.cancels) * 100).toFixed(1) + '%' : null);
  if (live) { const late = sumOf(live, x => x.late); cell('لسه ماخرجش', num(sumOf(live, x => x.open))); cell('متأخر دلوقتي', num(late), null, late ? 'bad' : 'ok'); } else { const k = {}; for (const b of list) for (const [n, v] of Object.entries(b.kinds)) k[n] = (k[n] || 0) + v.orders; cell('طلبات', num(k['طلبات'] || 0), t.orders ? ((k['طلبات'] || 0) / t.orders * 100).toFixed(1) + '%' : null); cell('الهوتلاين', num(k.Hotline || 0), t.orders ? ((k.Hotline || 0) / t.orders * 100).toFixed(1) + '%' : null); }
  const needs = d.needs.filter(x => !x.branch || inBranch(x.branch)), ul = el('ul', null, 'needs');
  for (const x of needs) { const li = box('li', '', el('span', null, 'dot ' + x.level), box('span', '', x.branch ? el('strong', x.branch + ': ') : null, x.text, x.fix ? box('div', 'muted small', x.fix) : null)); if (x.go) li.append(button('افتح', 'q', () => { if (x.branch && x.go === 'orders') Object.assign(scope, { branch: x.branch }); wanted = x.show || null; store.set('central-branch', scope.branch); drawScope(); location.hash === '#' + x.go ? go() : location.hash = x.go; })); ul.append(li); }
  const table = dataTable({ name: 'الفروع', rows: list, columns: [{ key: 'name', title: 'الفرع', get: b => b.name }, { key: 'link', title: 'السيرفر', get: b => LINK[d.links[b.name]][0], show: b => pill(...LINK[d.links[b.name]]) },
    { key: 'orders', title: 'الأوردرات', type: 'num', get: b => b.orders }, { key: 'sales', title: 'المبيعات', type: 'num', get: b => b.sales, show: b => el('span', whole(b.sales)) }, { key: 'share', title: 'من الإجمالي', type: 'num', get: b => t.sales ? Number((b.sales / t.sales * 100).toFixed(1)) : 0, show: b => el('span', (t.sales ? b.sales / t.sales * 100 : 0).toFixed(1) + '%') },
    ...(prev ? [{ key: 'ch', title: 'عن الفترة اللي قبلها', type: 'num', get: b => b.before.sales ? Number(pct(b.sales, b.before.sales).toFixed(1)) : null, show: b => change(pct(b.sales, b.before.sales)) }] : []),
    { key: 'cancels', title: 'الملغي', type: 'num', get: b => b.cancels }, ...(live ? [{ key: 'open', title: 'لسه ماخرجش', type: 'num', get: b => d.now.branches[b.name].open }, { key: 'late', title: 'متأخر', type: 'num', get: b => d.now.branches[b.name].late, show: b => el('span', num(d.now.branches[b.name].late), d.now.branches[b.name].late ? 'bad' : '') }] : [])] });
  table.querySelector('.tools').remove();
  const kinds = {}; for (const b of list) for (const [k, v] of Object.entries(b.kinds)) { const x = kinds[k] ||= { orders: 0, sales: 0 }; x.orders += v.orders; x.sales += v.sales; }
  const top = Math.max(1, ...Object.values(kinds).map(k => k.sales)), bars = el('div', null, 'bars');
  for (const [k, v] of Object.entries(kinds).filter(([, v]) => v.orders).sort((a, b) => b[1].sales - a[1].sales)) { const i = el('i'); i.style.width = (v.sales / top * 100) + '%'; bars.append(box('div', 'row', el('span', k === 'Hotline' ? 'هوتلاين' : k), box('div', 'track', i), box('span', '', el('span', whole(v.sales), 'num'), el('span', ' · ' + num(v.orders) + ' أوردر', 'muted small')))); }
  const out = [strip];
  if (d.missing) out.push(el('p', d.missing + ' يوم من الفترة مفيش له بيانات، والأرقام من غيره.', 'warn'));
  out.push(box('div', 'two', panel('الفروع', null, table), panel('محتاج تدخلك', [needs.length ? pill(num(needs.length), needs.some(x => x.level === 'bad') ? 'bad' : 'warn') : null].filter(Boolean), needs.length ? ul : el('p', 'مفيش حاجة واقفة دلوقتي.', 'empty'))),
    box('div', 'two', d.days.length > 1 ? panel('المبيعات يوم بيوم', null, box('div', 'body', chart(d.days.map(x => ({ label: dm(x.day), value: sumOf(list, b => x.branches[b.name].sales), orders: sumOf(list, b => x.branches[b.name].orders) }))))) : panel('المتأخر دلوقتي', null, lateTable(d)), panel('المنصات', null, box('div', 'body', Object.keys(kinds).length ? bars : el('p', 'مفيش مبيعات في الفترة دي.', 'muted')))));
  if (d.now) out.push(el('p', d.now.readAt ? 'آخر قراءة من أبيكس ' + hm(d.now.readAt) + (d.now.stale ? '، القراءة متأخرة.' : '. بتتحدث لوحدها كل دقيقة.') : 'لسه مفيش قراءة من أبيكس النهارده.', d.now.stale ? 'warn small' : 'muted small'));
  $('view').replaceChildren(...out);
  const bad = $('nav').querySelector('[href="#home"] b'); if (bad) { const n = d.needs.filter(x => x.level === 'bad').length; bad.textContent = n; bad.hidden = !n; }
}
function lateTable(d) {
  const rows = (d.now?.late || []).filter(o => inBranch(o.branch)); if (!rows.length) return el('p', d.now ? 'مفيش أوردر متأخر دلوقتي.' : 'المتأخر اللحظي بيظهر في يوم النهارده.', 'empty');
  const t = dataTable({ name: 'المتأخر دلوقتي', rows, sort: { key: 'wait', down: true }, columns: [{ key: 'sn', title: 'رقم أبيكس', type: 'num', get: o => o.sn ?? o.no }, { key: 'branch', title: 'الفرع', get: o => o.branch }, { key: 'kind', title: 'المنصة', get: o => o.kind === 'Hotline' ? 'هوتلاين' : o.kind }, { key: 'at', title: 'اتسجل', get: o => o.at, show: o => hm(o.at) }, { key: 'wait', title: 'دقايق', type: 'num', get: o => o.wait, show: o => el('span', num(o.wait ?? 0), 'bad') }] }); t.querySelector('.tools').remove(); return t;
}
function chart(points) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), W = 640, H = 190, top = Math.max(1, ...points.map(p => p.value)), step = W / points.length, every = Math.ceil(points.length / 10), mk = (n, a, t) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (t != null) e.textContent = t; return e; };
  s.setAttribute('viewBox', '0 0 ' + W + ' ' + H); s.setAttribute('class', 'chart'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'المبيعات يوم بيوم: ' + points.map(p => p.label + ' ' + whole(p.value)).join('، '));
  s.append(mk('line', { x1: 0, x2: W, y1: H - 24, y2: H - 24 }));
  points.forEach((p, i) => { const h = p.value / top * (H - 48), x = W - (i + 1) * step, r = mk('rect', { x: x + step * .15, y: H - 24 - h, width: step * .7, height: h, rx: 2 }); r.append(mk('title', {}, p.label + ': ' + whole(p.value) + ' ج، ' + num(p.orders) + ' أوردر')); s.append(r); if (i % every === 0) s.append(mk('text', { x: x + step / 2, y: H - 6, 'text-anchor': 'middle' }, p.label)); });
  return s;
}

// ---- الأوردرات ----
const STATE = { open: ['لسه ماخرجش', 'info'], left: ['خرج', 'ok'], cancelled: ['ملغي', 'bad'], void: ['على لاغي', 'bad'] }; let wanted = null;
async function orders(mine) {
  const d = await api(C + '/orders' + span()); if (mine !== turn) return;
  const show = wanted; wanted = null; let rows = d.orders.filter(o => inBranch(o.branch)); if (show === 'late') rows = rows.filter(o => o.late && o.state === 'open'); if (show === 'issue') rows = rows.filter(o => o.issue);
  const runnable = (await ops()).ops.filter(x => x.runnable), head = show ? [pill(show === 'late' ? 'المتأخر بس' : 'اللي عليه ملاحظة بس', 'warn'), button('اعرض الكل', 'q', () => go())] : [];
  if (mine !== turn) return;
  $('view').replaceChildren(panel('أوردرات المنصات والملغي والمتأخر', head, dataTable({ name: 'أوردرات ' + spanText().replace(/\//g, '-'), rows, id: o => o.day + '|' + o.no, search: o => [o.sn, o.no, o.branch, o.kind, o.ref, STATE[o.state][0], o.name, o.phone, o.user, o.pilot, o.issue, o.note].join(' '), sort: { key: 'at', down: true }, empty: 'مفيش أوردرات في الفترة دي.', open: orderSheet, actions: runnable.map(x => ({ label: x.label, run: list => actionSheet(x, list) })),
    columns: [{ key: 'sn', title: 'رقم أبيكس', type: 'num', get: o => o.sn ?? o.no, show: o => el('span', o.sn ?? o.no) }, { key: 'branch', title: 'الفرع', pick: !scope.branch, get: o => o.branch }, { key: 'kind', title: 'المنصة', pick: true, get: o => o.kind }, { key: 'ref', title: 'رقم المنصة', get: o => o.ref ? '#' + o.ref : null, show: o => o.ref ? el('span', '#' + o.ref, 'num') : null },
      { key: 'state', title: 'الحالة', pick: true, get: o => STATE[o.state][0], show: o => pill(...STATE[o.state]) }, { key: 'late', title: 'التأخير', pick: true, get: o => o.late ? 'متأخر' : null, show: o => o.late ? pill(o.wait != null ? 'متأخر ' + num(o.wait) + ' د' : 'متأخر', 'warn') : null }, { key: 'at', title: 'اتسجل', type: 'datetime', get: o => o.at }, { key: 'amount', title: 'القيمة', type: 'num', get: o => o.amount },
      { key: 'name', title: 'العميل', get: o => o.name }, { key: 'phone', title: 'التليفون', get: o => o.phone, show: o => o.phone ? el('span', o.phone, 'num') : null }, { key: 'user', title: 'مين ضربه', pick: true, get: o => o.user }, { key: 'pilot', title: 'الطيار', get: o => o.pilot }, { key: 'note', title: 'ملاحظة', wrap: true, get: o => o.issue || o.note }] })),
    el('p', 'أوردرات الهوتلاين بتظهر هنا لما تكون مفتوحة أو متأخرة أو ملغية.' + (d.truncated ? ' العدد كبير، فقلّل الفترة عشان تشوف الباقي.' : ''), 'muted small'));
}
// The row at once, then everything the Marsad knows about the order (the same «ملف الأوردر»), read only when it is opened.
async function orderSheet(o) {
  const title = 'أوردر ' + (o.sn ?? o.no), cash = v => v == null ? null : num(v) + ' ج', err = el('p', null, 'error'), rest = el('div', null, 'order'), wait = el('p', 'بيجيب باقي التفاصيل…', 'muted');
  const head = d => facts([['الفرع', o.branch], ['المنصة', o.kind + (o.ref ? ' #' + o.ref : '')], ['الحالة', pill(...STATE[o.state])], ['رقم أبيكس الكامل', o.no], ['المطلوب من العميل', cash(o.amount ?? d?.amount)], ['قبل الخصم', cash(d?.money?.before)], ['الدفع', d?.money?.pay], ['المدفوع أونلاين', cash(d?.money?.onlinePaid)],
    ['العميل', d?.customer || o.name], ['التليفون', d?.contact?.phone || o.phone], ['العنوان', d?.contact?.address], ['المنطقة', d?.area], ['اتسجل', o.at ? fmt(o.at) : null], ['خرج', o.out ? fmt(o.out) : null], ['ميعاده', d?.sched ? fmt(d.sched) : null], ['سجله', d?.enteredBy || o.user], ['الطيار', d?.pilot || o.pilot], ['ملاحظة', d?.note || o.note]].filter(([, v]) => v != null && v !== ''));
  let top = head(null); rest.append(wait); sheet(title, err, top, rest);
  const block = (t, list) => list.length ? box('section', '', el('h3', t), box('ul', '', ...list.map(v => v.nodeType ? v : el('li', v)))) : null, dish = i => (i.qty || 1) + '× ' + i.name + (i.options ? ' (' + i.options.join('، ') + ')' : '') + (i.missing ? ' — مش على أبيكس' : '');
  try {
    const d = await api('/api/orders/file?day=' + o.day + '&source=apex&ref=' + encodeURIComponent(o.no)); if (!rest.isConnected) return;
    const fresh = head(d); top.replaceWith(fresh); top = fresh; const site = d.platform === 'talabat' ? 'طلبات' : 'الموقع';
    rest.replaceChildren(...[block('محتاج مراجعة', d.issues), block('الأصناف على أبيكس', d.asked.length ? d.items.map(dish) : []), block(d.asked.length ? 'اللي العميل طلبه على ' + site : 'الأصناف', (d.asked.length ? d.asked : d.items).map(dish)), d.items.length ? null : el('p', 'أصناف الأوردر ده مش بتوصل للمرصد.', 'muted'),
      block('الخصومات', d.discounts.map(l => l.text + ': ' + cash(l.amount) + (l.who ? ' (' + (l.who === 'platform' ? 'على طلبات' : 'على المطعم') + ')' : ''))),
      block('أوردرات تانية لنفس العميل اليوم ده', d.others.map(x => ['#' + (x.sn ?? x.no), x.kind + (x.ref ? ' #' + x.ref : ''), x.at && hm(x.at), cash(x.amount), x.cancelled && 'ملغي'].filter(Boolean).join(' · '))),
      block('خط سير الأوردر', d.events.map(e => box('li', e.tone || '', el('span', hm(e.at), 'num'), ' ', e.text, e.by ? el('small', ' · ' + e.by, 'muted') : null)))].filter(Boolean));
  } catch (e) { if (e.status === 401) return show(e); if (rest.isConnected) rest.replaceChildren(el('p', 'باقي التفاصيل ماتجابتش: ' + words(e), 'warn')); }
}

// ---- مطابقة المنصات ----
const KIND = {
  missing: ['ناقص على أبيكس', 'على المنصة وملوش أوردر على أبيكس'], platform: ['متسجل هوتلاين بدل المنصة', 'موجود على أبيكس برقم المنصة بس من غير نوعها'],
  apexCancelled: ['ملغي على أبيكس وشغال على المنصة', 'المنصة مش ملغياه'], cancelled: ['ملغي على المنصة ولسه على أبيكس', 'اتلغى قبل ما يخرج'],
  cancelledOut: ['اتلغى على المنصة بعد ما خرج', 'لسه محسوب على أبيكس'], twice: ['متكرر على أبيكس', 'نفس رقم المنصة متسجل مرتين'],
  unlinked: ['على أبيكس من غير أوردر مطابق', 'مفيش أوردر على المنصة اتأكد إنه هو'], unsure: ['محتاج مراجعة', 'فيه أوردر قريب منه على أبيكس بس مش مؤكد'],
  value: ['قيمته مختلفة', 'المبلغ على أبيكس غير المطلوب من المنصة'], branch: ['في فرع غير فرع المنصة', 'الإجمالي واحد بس الفرع مختلف'], waiting: ['لسه داخل', 'أقل من 15 دقيقة'],
};
function grid(heads, rows, last) {
  const wrap = el('div', null, 'scroll free'), t = el('table'), h = el('thead'), b = el('tbody'), r = el('tr');
  for (const [x, n] of heads) { const c = el('th', x, n ? 'n' : ''); c.scope = 'col'; r.append(c); } h.append(r);
  rows.forEach((row, i) => { const q = el('tr', null, last && i === rows.length - 1 ? 'sum' : ''); row.forEach((x, k) => { const c = el('td', null, heads[k][1] ? 'n' : ''); c.append(x?.nodeType ? x : heads[k][1] && x != null ? el('span', x) : x ?? '—'); q.append(c); }); b.append(q); });
  t.append(h, b); wrap.append(t); return wrap;
}
const diff = n => el('span', signed(n), n ? 'bad' : 'ok');
function drawCheck(d, typed) {
  const at = $('check'), name = d.source === 'site' ? 'الموقع' : 'طلبات';
  if (!d.hasApex) return at.replaceChildren(el('p', 'مفيش بيانات أبيكس لليوم ده.', 'empty'));
  const rows = d.branches.filter(b => inBranch(b.branch)), items = d.items.filter(x => inBranch(x.branch)), t = { platform: sumOf(rows, b => b.platform), apex: sumOf(rows, b => b.apex), diff: sumOf(rows, b => b.diff), apexValue: sumOf(rows, b => b.apexValue) };
  const out = [box('div', 'top', el('h2', !items.some(x => x.type !== 'waiting') && !t.diff ? 'الاتنين مطابقين' : t.diff ? 'أبيكس ' + (t.diff > 0 ? 'زايد' : 'ناقص') + ' ' + num(Math.abs(t.diff)) + ' عن ' + name : 'العدد واحد، بس فيه أوردرات محتاجة مراجعة'))];
  if (typed != null) out.push(box('div', 'body', el('p', typed === t.platform ? 'إجماليك مطابق للي المرصد قراه من ' + name + '.' : 'إجماليك ' + num(typed) + '، والمرصد قرا ' + num(t.platform) + ' من ' + name + '. الفرق ' + signed(typed - t.platform) + ' ملوش أوردرات عندنا، فراجعه على ' + name + ' نفسها.')));
  out.push(grid([['الفرع'], [name, 1], ['أبيكس', 1], ['الفرق', 1], ['مبيعات أبيكس', 1]], [...rows.map(b => [b.branch, num(b.platform), num(b.apex), diff(b.diff), whole(b.apexValue)]), ...(rows.length > 1 ? [['الكل', num(t.platform), num(t.apex), diff(t.diff), whole(t.apexValue)]] : [])], rows.length > 1));
  out.push(box('div', 'body', el('p', 'الملغي على المنصة مش محسوب. آخر قراءة من أبيكس ' + fmt(d.apexAt) + '.', 'muted small')));
  if (items.length) out.push(dataTable({ name: 'فروقات ' + name + ' ' + d.day, rows: items, sort: null, columns: [{ key: 'type', title: 'السبب', pick: true, get: x => KIND[x.type][0], show: x => pill(KIND[x.type][0], x.type === 'waiting' ? '' : ['branch', 'unsure', 'unlinked'].includes(x.type) ? 'warn' : 'bad') }, { key: 'branch', title: 'الفرع', get: x => x.branch }, { key: 'code', title: 'رقم المنصة', get: x => x.code ? '#' + x.code : x.ref, show: x => x.code || x.ref ? el('span', x.code ? '#' + x.code : x.ref, 'num') : null },
    { key: 'at', title: 'وقته', type: 'datetime', get: x => x.placedAt || x.apexAt }, { key: 'sn', title: 'رقم أبيكس', type: 'num', get: x => x.apexSn ?? x.apexNo, show: x => x.apexNo == null ? null : el('span', x.apexSn ?? x.apexNo) }, { key: 'amount', title: 'القيمة على أبيكس', type: 'num', get: x => x.apexAmount }, { key: 'by', title: 'مين ضربه', get: x => x.by },
    { key: 'why', title: 'التفاصيل', wrap: true, get: x => x.type === 'value' ? 'المطلوب ' + num(x.expected) : x.type === 'branch' ? 'على المنصة: ' + x.platformBranch : x.type === 'twice' ? 'المسجل الأول: ' + (x.firstSn ?? x.firstNo) : KIND[x.type][1] }] }));
  at.replaceChildren(...out);
}
async function match(mine) {
  const f = el('form', null, 'row'), day = Object.assign(el('input'), { type: 'date', id: 'checkDay', max: today(), value: scope.to, required: true }), src = el('select'), total = Object.assign(el('input'), { type: 'number', id: 'checkTotal', min: 0, max: 99999, step: 1, inputMode: 'numeric', placeholder: 'اختياري' }), b = el('button', 'قارن'), at = el('section', null, 'panel');
  src.id = 'checkSource'; src.append(new Option('طلبات', 'talabat'), new Option('الموقع', 'site')); b.id = 'checkButton'; at.id = 'check'; at.setAttribute('aria-live', 'polite');
  const label = (t, i) => { const l = el('label', t); l.append(i); return l; }; f.id = 'checkForm'; f.append(label('اليوم', day), label('المنصة', src), label('إجمالي المنصة عندك (عدد)', total), b);
  let n = 0; f.onsubmit = async e => {
    e.preventDefault(); const me = ++n, raw = total.value.trim(); b.disabled = true; $('error').textContent = ''; at.replaceChildren(el('p', 'بيقارن…', 'empty'));
    try { const d = await api('/api/system/platform-check?day=' + encodeURIComponent(day.value) + '&source=' + encodeURIComponent(src.value)); if (me === n && mine === turn) drawCheck(d, raw === '' ? null : Number(raw)); }
    catch (x) { if (me === n && mine === turn) { at.replaceChildren(el('p', words(x), 'empty error')); if (x.status === 401) show(x); } } finally { b.disabled = false; }
  };
  at.append(el('p', 'اختار اليوم والمنصة ودوس «قارن». هيطلعلك كل أوردر ناقص أو زايد أو مختلف باسمه.', 'empty'));
  $('view').replaceChildren(panel('قارن المنصة بأبيكس', null, box('div', 'body', f)), at);
}

// ---- الإجراءات: the list, and one panel for every action ----
const STAGE = { on: ['شغال', 'ok'], part: ['شغال جزئيًا', 'warn'], next: ['لسه', ''] }, AT = { centre: 'المركز', branch: 'سيرفر الفرع' }, TARGET = { ready: ['جاهز', 'info'], blocked: ['مينفعش', 'warn'], running: ['بيتنفذ', 'info'], done: ['اتنفذ واتأكد', 'ok'], failed: ['ماتنفذش', 'bad'], unknown: ['نتيجته مش مؤكدة', 'bad'] };
let opsList = null; const ops = async () => opsList ||= await api(C + '/ops');
async function actions(mine) {
  opsList = null; const d = await ops(); if (mine !== turn) return; const n = k => d.ops.filter(x => x.stage === k).length;
  $('view').replaceChildren(panel('وظائف الإدارة المركزية', [pill(num(n('on')) + ' شغالة', 'ok'), pill(num(n('part')) + ' جزئيًا', 'warn'), pill(num(n('next')) + ' لسه')], dataTable({ name: 'وظائف الإدارة المركزية', rows: d.ops, open: x => x.runnable ? actionSheet(x, []) : sheet(x.label, el('p', null, 'error'), facts([['القسم', x.group], ['الحالة', pill(...STAGE[x.stage])], ['بتتنفذ على', AT[x.at]], ['ملاحظة', x.note || null]]), el('p', x.stage === 'on' ? 'بتشتغل لوحدها من غير تنفيذ يدوي.' : 'التنفيذ من هنا مقفول لحد ما الإجراء يتجرب على نسخة الاختبار ويتأكد في تقارير أبيكس' + (x.at === 'branch' ? '، وسيرفر الفرع يتربط.' : '.'), 'muted')),
    columns: [{ key: 'label', title: 'الوظيفة', get: x => x.label }, { key: 'group', title: 'القسم', pick: true, get: x => x.group }, { key: 'stage', title: 'الحالة', pick: true, get: x => STAGE[x.stage][0], show: x => pill(...STAGE[x.stage]) }, { key: 'at', title: 'بتتنفذ على', pick: true, get: x => AT[x.at] }, { key: 'note', title: 'ملاحظة', wrap: true, get: x => x.note || null }] })));
}
const brief = v => v == null ? '—' : typeof v === 'object' ? Object.values(v).filter(x => x != null).join(' · ') || '—' : String(v), BNO = n => Number(Object.keys(BRANCH).find(k => BRANCH[k] === n)) || 0;
const targets = list => dataTable({ name: 'نتيجة الإجراء', rows: list, columns: [{ key: 'branch', title: 'الفرع', get: t => BRANCH[t.branch] }, { key: 'ref', title: 'الأوردر', get: t => t.ref }, { key: 'state', title: 'الحالة', pick: true, get: t => TARGET[t.state][0], show: t => pill(...TARGET[t.state]) }, { key: 'before', title: 'قبل', get: t => brief(t.before) }, { key: 'after', title: 'بعد', get: t => brief(t.after) }, { key: 'reason', title: 'السبب', wrap: true, get: t => t.reason }] });
function actionSheet(op, list) {
  const err = el('p', null, 'error'), f = el('form', null, 'form'), reason = Object.assign(el('input'), { maxLength: 300, required: true }), inputs = new Map(), refs = el('textarea'), br = el('select');
  err.setAttribute('role', 'alert'); refs.rows = 3; refs.dir = 'ltr'; for (const n of NAMES) br.append(new Option(n, n)); if (scope.branch) br.value = scope.branch;
  const label = (t, i) => { const l = el('label', t); l.append(i); return l; };
  if (list.length) f.append(el('p', num(list.length) + ' أوردر محدد.')); else f.append(label('الفرع', br), label('أرقام أبيكس (كل رقم في سطر)', refs));
  for (const x of op.fields || []) { const i = el(x.options ? 'select' : 'input'); if (x.options) for (const o of x.options) i.append(new Option(o.label ?? o, o.value ?? o)); i.required = true; inputs.set(x.key, i); f.append(label(x.label, i)); }
  f.append(label('سبب الإجراء', reason), el('button', 'معاينة'));
  f.onsubmit = async e => {
    e.preventDefault(); err.textContent = ''; const b = f.querySelector('button'); b.disabled = true;
    try {
      const input = op.fields?.length ? Object.fromEntries([...inputs].map(([k, i]) => [k, i.value])) : null, to = list.length ? list.map(o => ({ branch: BNO(o.branch), ref: String(o.no), input })) : refs.value.split(/\s+/).filter(Boolean).map(ref => ({ branch: BNO(br.value), ref, input }));
      if (!to.length) throw Error('اكتب رقم أوردر واحد على الأقل');
      const p = await api(C + '/preview', { method: 'POST', body: { op: op.key, reason: reason.value, targets: to } }), n = p.targets.filter(t => t.state === 'ready').length, run = button('نفّذ على ' + num(n), 'danger', async () => { const r = await api(C + '/run', { method: 'POST', body: { id: p.id } }); resultSheet(op.label, r); }); run.disabled = !n;
      sheet(op.label + ': معاينة', err, el('p', 'لسه مفيش حاجة اتغيرت. المعاينة صالحة 10 دقايق.'), targets(p.targets), box('div', 'row', run, button('رجوع', 'q', () => actionSheet(op, list))));
    } catch (x) { if (x.status === 401) show(x); else err.textContent = words(x); } finally { b.disabled = false; }
  };
  sheet(op.label, err, f);
}
const resultSheet = (label, r) => sheet(label + ': النتيجة', el('p', null, 'error'), facts([['نفّذه', r.by], ['الوقت', fmt(r.at)], ['السبب', r.reason]]), box('div', 'row', ...Object.entries(r.counts).map(([k, n]) => pill(TARGET[k][0] + ' ' + num(n), TARGET[k][1]))), targets(r.targets));
async function log(mine) {
  const [a, d] = await Promise.all([api(C + '/log').catch(e => { if (e.status === 503) return { batches: [], off: e.message }; throw e; }), api(DEV + '/audit').catch(e => { if (e.status === 503) return { events: [] }; throw e; })]); if (mine !== turn) return;
  $('view').replaceChildren(panel('الإجراءات المنفذة', null, dataTable({ name: 'سجل الإجراءات', rows: a.batches, empty: a.off ? a.off + '.' : 'لسه مفيش إجراء اتنفذ من هنا.', open: async b => { try { resultSheet(b.label, await api(C + '/log?id=' + encodeURIComponent(b.id))); } catch (e) { show(e); } },
    columns: [{ key: 'at', title: 'الوقت', type: 'datetime', get: b => b.at }, { key: 'label', title: 'الإجراء', pick: true, get: b => b.label }, { key: 'by', title: 'نفّذه', pick: true, get: b => b.by }, { key: 'done', title: 'اتنفذ', type: 'num', get: b => b.done }, { key: 'total', title: 'من', type: 'num', get: b => b.total }, { key: 'reason', title: 'السبب', wrap: true, get: b => b.reason }] })),
    panel('ربط الفروع', null, dataTable({ name: 'سجل الربط', rows: d.events.filter(e => inBranch(BRANCH[e.branch_no])), empty: 'لسه مفيش أي ربط اتعمل.', columns: [{ key: 'at', title: 'الوقت', type: 'datetime', get: e => e.at }, { key: 'branch', title: 'الفرع', get: e => BRANCH[e.branch_no] }, { key: 'event', title: 'اللي حصل', pick: true, get: e => EVENT[e.event] || e.event }] })));
}

// ---- حصر أبيكس: every function Apex has, and whether it is done here. Nothing counts as done without its test. ----
const DONE = { on: ['متنفذة وشغالة', 'ok'], part: ['جزء منها', 'warn'], next: ['لسه', ''], none: ['—', ''] }, TESTED = { on: 'شغالة على الحقيقي', part: 'الجزء الشغال بس؛ المطابقة مع أبيكس لسه', next: 'لا', none: null }, TYPE = { D: 'دليفري', T: 'تيك أواي', S: 'صالة', C: 'كار سيرفيس' }, types = s => [...(s || '')].map(x => TYPE[x]).join('، ') || null;
async function coverage(mine) {
  const d = await api(C + '/coverage'); if (mine !== turn) return; const by = new Map(d.ops.map(x => [x.key, x])), asides = ['نص سبب', 'تنقل', 'خارج النطاق'];
  const make = (id, no, name, screen, type, op, stage, users) => { const o = by.get(op), side = asides.includes(type); return { id, no, name, screen, type, stage, users, op: o?.label || null, group: o?.group || null, at: o && !side ? AT[o.at] : null, types: side ? null : types(o?.types), seen: side ? null : types(o?.seen), state: side || !o ? 'none' : no === 41 || o.stage !== 'on' ? (o.stage === 'on' ? 'part' : o.stage) : 'on' }; };
  const rows = [...d.programs.map(([no, name, form, type, op, st, n]) => make('P' + no, no, name || '(من غير اسم)', form, type, op, st, n)), ...d.screens.map(([no, text, ar, op, st]) => make('L' + no, null, ar, text, 'وظيفة فرعية من الشاشات', op, st, null))], real = rows.filter(r => r.state !== 'none'), n = k => real.filter(r => r.state === k).length;
  const strip = el('dl', null, 'strip'), cell = (k, v, small, tone) => strip.append(box('div', '', el('dt', k), box('dd', tone || '', el('span', v, 'num'), small ? el('small', ' ' + small, 'muted') : null))), share = k => (n(k) / real.length * 100).toFixed(1) + '%';
  cell('المطلوب تغطيته', num(real.length)); cell('متنفذة', num(n('on')), share('on'), n('on') ? 'ok' : ''); cell('جزء منها', num(n('part')), share('part'), 'warn'); cell('لسه', num(n('next')), share('next')); cell('سطور Programs', num(d.programs.length));
  $('view').replaceChildren(strip, panel('كل وظائف أبيكس', null, dataTable({ name: 'حصر وظائف أبيكس', rows, sort: null, open: r => sheet(r.name, facts([['رقمها في أبيكس', r.no], ['الشاشة', r.screen || null], ['النوع', r.type], ['متغطية بـ', r.op], ['الحالة', pill(...DONE[r.state])], ['اتختبرت', TESTED[r.state]], ['أنواع الأوردرات', r.types], ['ظهرت فعلًا في بيانات المركز', r.seen], ['المرحلة', r.stage || null], ['يوزرات معاهم الصلاحية', r.users]])),
    columns: [{ key: 'no', title: 'رقم', type: 'num', get: r => r.no, show: r => r.no == null ? null : el('span', r.no) }, { key: 'name', title: 'الوظيفة', get: r => r.name, show: r => { const s = el('span', r.name); s.dir = 'auto'; return s; } }, { key: 'type', title: 'النوع', pick: true, get: r => r.type }, { key: 'state', title: 'الحالة', pick: true, get: r => DONE[r.state][0], show: r => r.state === 'none' ? null : pill(...DONE[r.state]) }, { key: 'op', title: 'متغطية بـ', wrap: true, get: r => r.op }, { key: 'group', title: 'القسم', pick: true, get: r => r.group },
      { key: 'types', title: 'أنواع الأوردرات', get: r => r.types }, { key: 'stage', title: 'المرحلة', pick: true, get: r => r.stage || null }, { key: 'at', title: 'بتتنفذ على', pick: true, get: r => r.at }, { key: 'users', title: 'يوزرات', type: 'num', get: r => r.users }, { key: 'screen', title: 'الشاشة', get: r => r.screen || null }, { key: 'tested', title: 'اتختبرت', wrap: true, get: r => TESTED[r.state] }] })),
    el('p', 'مقروء من جدول Programs وشاشات أبيكس على السيرفر المركزي يوم 2/1/2027. النوع والمرحلة وأنواع الأوردرات متحددة من اسم الوظيفة وشاشتها، وبتتأكد مع تجربة كل وظيفة.', 'muted small'));
}

// ---- الصلاحيات: what each user may run, by action and branch ----
async function access(mine) {
  const [who, d, g] = await Promise.all([api('/api/admin-access'), ops(), api(C + '/grants').catch(e => { if (e.status === 503) return { grants: [], off: e.message }; throw e; })]); if (mine !== turn) return;
  const users = (who.accounts || []).filter(a => a.active), s = el('select'), at = el('div'), mark = new Map(); s.setAttribute('aria-label', 'المستخدم'); for (const u of users) s.append(new Option(u.name, u.id));
  const draw = () => {
    mark.clear(); const u = users.find(x => String(x.id) === s.value); if (!u) return at.replaceChildren(el('p', 'مفيش مستخدمين غير حساب المدير. ضيفهم من إدارة المرصد.', 'empty'));
    if (u.role === 'admin') return at.replaceChildren(el('p', u.name + ' مدير، فله كل الوظائف في كل الفروع.', 'empty'));
    const has = new Set(g.grants.filter(x => x.accountId === u.id).map(x => x.op + '|' + x.branch)), cell = (op, b, title) => { const c = Object.assign(el('input'), { type: 'checkbox', checked: has.has(op + '|' + b) }); c.setAttribute('aria-label', title); mark.set(op + '|' + b, c); return c; };
    at.replaceChildren(grid([['الوظيفة'], ['القسم'], ['كل الفروع'], ...NAMES.map(n => [n])], d.ops.filter(x => x.kind !== 'report').map(x => [x.label, x.group, cell(x.key, 0, x.label + '، كل الفروع'), ...[1, 2, 3].map(b => cell(x.key, b, x.label + '، ' + BRANCH[b]))])));
  };
  s.onchange = draw; draw();
  const save = button('حفظ الصلاحيات', '', async () => { const id = Number(s.value), grants = [...mark].filter(([, c]) => c.checked).map(([k]) => { const [op, b] = k.split('|'); return { op, branch: Number(b) }; }); if (!mark.size) throw Error('المستخدم ده مدير، صلاحياته كاملة'); await api(C + '/grants', { method: 'PUT', body: { accountId: id, grants } }); g.grants = [...g.grants.filter(x => x.accountId !== id), ...grants.map(x => ({ accountId: id, ...x }))]; save.textContent = 'اتحفظت'; setTimeout(() => { save.textContent = 'حفظ الصلاحيات'; }, 1500); }); save.disabled = !!g.off || !users.length;
  $('view').replaceChildren(panel('مين ينفّذ إيه وفين', [s, save], at), el('p', (g.off ? g.off + '. ' : '') + 'الصلاحية هنا للإجراءات المركزية بس، وصلاحيات المرصد زي ما هي.', 'muted small'));
}

// ---- ربط الفروع ----
const EVENT = { code_issued: 'رمز ربط اتعمل', device_pending: 'السيرفر اتصل أول مرة', approved: 'القراءة اتعتمدت', revoked: 'الربط اتلغى' };
const post = body => api(DEV, { method: 'POST', body });
function state(d) {
  if (!d || d.state === 'revoked') return ['مش مربوط', '', d ? 'الربط القديم اتلغى.' : 'السيرفر لسه ماتثبتش عليه برنامج الربط.'];
  if (d.state === 'issued') return d.issuedExpiresAt > Date.now() ? ['مستني التثبيت', 'warn', 'الرمز شغال لحد ' + fmt(d.issuedExpiresAt) + '.'] : ['الرمز انتهى', 'warn', 'اعمل رمز جديد وقت التثبيت.'];
  if (d.state === 'pending') return ['مستني اعتمادك', 'warn', 'السيرفر اتصل. طابق البصمتين من تقرير الفحص واعتمد.'];
  return d.connectedReadOnly ? ['متصل', 'ok', 'القراءة شغالة.'] : ['القراءة واقفة', 'bad', 'آخر قراءة سليمة عدّى عليها أكتر من 12 دقيقة.'];
}
function card(n, d) {
  const root = el('article', null, 'panel'), [name, tone, note] = state(d), head = el('div', null, 'head');
  root.dataset.branch = n; head.append(el('h2', BRANCH[n]), el('span', name, 'pill ' + tone)); root.append(head, el('p', note, 'muted'));
  if (d && d.state !== 'revoked') {
    const dl = facts([['السيرفر', d.host], ['آخر اتصال', fmt(d.lastPulse)], ['نسخة البرنامج', d.report?.agentVersion], ['نسخة SQL', d.sqlVersion], ['آخر يوم فيه أوردرات', d.observedDataDay]]);
    root.append(dl);
  }
  if (!d || d.state === 'revoked' || d.state === 'issued') {
    const form = el('div', null, 'form'), [l, host] = field('اسم جهاز السيرفر', 63), out = el('div', null, 'form'); host.value = d?.host || '';
    form.append(l, button('اعمل رمز ربط', '', async () => {
      const h = host.value.trim(); if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,62}$/.test(h)) throw Error('اكتب اسم جهاز السيرفر بالإنجليزي زي ما هو على الويندوز');
      const live = d?.state === 'issued' && d.issuedExpiresAt > Date.now();
      if (live && !confirm('الرمز القديم هيبطل. تعمل رمز جديد؟')) return;
      const r = await post({ action: 'issue', branchNo: n, host: h, replaceUnconsumed: live });
      await load();
      const now = document.querySelector('[data-branch="' + n + '"] .out'), code = el('div', r.code, 'code');
      now.replaceChildren(el('p', 'اكتبه في شاشة التثبيت على السيرفر. بيظهر مرة واحدة، وينتهي ' + fmt(r.expiresAt) + '.'), code, button('نسخ الرمز', 'secondary', async () => { await navigator.clipboard.writeText(r.code); }));
    })); out.classList.add('out'); root.append(form, out);
  }
  if (d?.state === 'pending') {
    const form = el('div', null, 'form'), [l1, hash] = field('بصمة القاعدة من تقرير الفحص', 64), [l2, schema] = field('بصمة الجداول من تقرير الفحص', 64), c = el('label', null, 'check'), tick = el('input'); tick.type = 'checkbox';
    c.append(tick, el('span', 'راجعت إن السيرفر والفرع صح'));
    form.append(l1, l2, c, button('اعتماد القراءة', '', async () => {
      if (!tick.checked) throw Error('علّم إنك راجعت السيرفر والفرع');
      if (hash.value.trim() !== d.dbIdentityHash || schema.value.trim() !== d.schemaFingerprint) throw Error('البصمتين مش مطابقين للسيرفر اللي اتصل. ماتعتمدش وراجع تقرير الفحص');
      await post({ action: 'approve', branchNo: n, deviceId: d.deviceId, dbIdentityHash: d.dbIdentityHash, schemaFingerprint: d.schemaFingerprint, reviewConfirmed: true }); await load();
    })); root.append(form);
  }
  if (d && d.state !== 'revoked') root.append(button('إلغاء الربط', 'danger', async () => { if (confirm('إلغاء ربط ' + BRANCH[n] + '؟ عشان يرجع هيحتاج تثبيت من الأول.')) { await post({ action: 'revoke', branchNo: n, deviceId: d.deviceId }); await load(); } }));
  return root;
}
// The call centre's own server (the central Apex, all delivery orders) is linked through the program on its PC, not through a branch code.
function centreCard(w) {
  const at = id => (w?.parts || []).find(p => p.id === id), read = at('monitor'), put = at('writer'), known = read || put, bad = [read, put].filter(p => p && !p.ok);
  const root = el('article', null, 'panel'), head = box('div', 'head', el('h2', 'الكول سنتر'), !w ? pill('الحالة ماتقرتش', 'warn') : !known ? pill('مفيش قراءة') : bad.length ? pill('فيه حاجة واقفة', 'bad') : pill('متصل', 'ok'));
  const part = p => p ? pill(p.ok ? 'شغال' : 'واقف', p.ok ? 'ok' : 'bad') : null; root.dataset.centre = '1';
  root.append(head, el('p', 'السيرفر المركزي: أوردرات الدليفري للفروع التلاتة.', 'muted'), facts([['قراءة الأوردرات', part(read)], ['آخر قراءة', read?.last ? fmt(read.last) : null], ['التسجيل على أبيكس', part(put)], ['آخر اتصال', put?.last ? fmt(put.last) : null]]));
  for (const p of bad) if (p.fix) root.append(el('p', p.fix, 'warn small'));
  return root;
}
async function branches(mine) {
  const [a, w] = await Promise.all([api(DEV), api('/api/system/watch').catch(e => { if (e.status === 401) throw e; return null; })]); if (mine !== turn) return;
  const by = new Map(a.devices.map(d => [d.branchNo, d])), ok = a.devices.filter(d => d.connectedReadOnly).length, old = el('details', null, 'panel'), host = el('div', null, 'body'), sum = el('summary', 'مراجعة ملفات فحص الأجهزة'); sum.style.padding = '8px 16px'; old.id = 'review'; host.id = 'reviewHost'; old.append(sum, host); review?.destroy(); review = null;
  old.ontoggle = async () => { if (!old.open || review) return; const m = await import('./apex-device-inventory.js?v=3'); if (review || !token || mine !== turn) return; review = m.mountApexDeviceInventory(host, { isAdmin: () => !!token }); api('/api/system/watch').then(w => review?.setWatch(w.parts || [])).catch(() => {}); };
  $('view').replaceChildren(el('p', ok ? ok + ' من 3 فروع متصلة' : 'ولا فرع متصل لسه'), box('div', 'links', centreCard(w), ...[1, 2, 3].filter(n => inBranch(BRANCH[n])).map(n => card(n, by.get(n)))), old);
}
const load = () => go();

// ---- the shell ----
// 'soon': lists of what is not built yet. They stay off the menu until the first action really runs from here (Karim 01-02).
const PAGES = [['المتابعة', [['home', 'لوحة التحكم', 'home', home, 'all'], ['orders', 'الأوردرات', 'orders', orders, 'all']]], ['الحسابات', [['match', 'مطابقة المنصات', 'match', match, 'branch']]], ['التشغيل', [['actions', 'الإجراءات', 'ops', actions, '', 'soon'], ['coverage', 'حصر أبيكس', 'match', coverage, '', 'soon'], ['log', 'سجل الإجراءات', 'log', log, 'branch']]], ['الإعداد', [['access', 'الصلاحيات', 'user', access, '', 'soon'], ['branches', 'ربط السيرفرات', 'server', branches, 'branch']]]];
const page = () => PAGES.flatMap(g => g[1]).find(p => '#' + p[0] === location.hash) || PAGES[0][1][0];
function closeMenu() { $('app').classList.remove('open'); $('shade').hidden = true; $('menu').setAttribute('aria-expanded', 'false'); }
async function go({ quiet = false } = {}) {
  if (!token) return; const mine = ++turn, p = page(); clearTimeout(timer); closeMenu(); if (!quiet) $('error').textContent = '';
  if (p[0] !== 'branches') { review?.destroy(); review = null; }
  $('title').textContent = p[1]; document.title = p[1] + ' — الإدارة المركزية'; for (const a of $('nav').querySelectorAll('a')) a.getAttribute('href') === '#' + p[0] ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  $('branch').hidden = !p[4]; $('presets').hidden = $('from').parentElement.hidden = p[4] !== 'all';
  if (!quiet) { $('view').replaceChildren(el('p', 'بيحمّل…', 'empty')); $('view').setAttribute('aria-busy', 'true'); }
  try { await p[3](mine); } catch (e) { if (mine === turn) { if (!quiet) $('view').replaceChildren(box('div', 'empty', el('p', 'الصفحة ماتحملتش.'), button('جرّب تاني', 'q', () => go()))); show(e); } }
  finally { if (mine === turn) { $('view').removeAttribute('aria-busy'); if (token && p[0] === 'home' && scope.to === today()) timer = setTimeout(again, 60000); } }
}
const again = () => { if (document.hidden || $('sheet').open) timer = setTimeout(again, 15000); else go({ quiet: true }); };
function logout() {
  ++turn; clearTimeout(timer); if (token) fetch('/api/admin-access', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-password': token }, body: '{"action":"logout"}', keepalive: true }).catch(() => {});
  keep(''); opsList = null; review?.destroy(); review = null; if ($('sheet').open) $('sheet').close(); $('sheetBody').replaceChildren(); $('view').replaceChildren(); $('error').textContent = ''; closeMenu(); $('app').hidden = true; $('login').hidden = false; document.title = 'الإدارة المركزية';
}
async function enter() {
  const { identity } = await api('/api/admin-access');
  if (identity.role !== 'admin') { logout(); throw Error('الصفحة دي لحساب المدير بس'); }
  $('login').hidden = true; $('app').hidden = false; drawScope(); await go();
  const some = (await ops().catch(() => null))?.ops.some(x => x.runnable); for (const a of $('nav').querySelectorAll('[data-soon]')) a.hidden = !some;
}
for (const [g, list] of PAGES) { const d = el('div'); d.append(el('h3', g)); for (const [id, title, ic, , , soon] of list) { const a = el('a'); if (soon) { a.dataset.soon = ''; a.hidden = true; } a.href = '#' + id; a.append(icon(ic), title); if (id === 'home') { const b = el('b'); b.hidden = true; a.append(b); } a.addEventListener('click', closeMenu); d.append(a); } $('nav').append(d); }
$('branch').append(new Option('كل الفروع', ''), ...NAMES.map(n => new Option(n, n))); $('branch').onchange = () => setScope({ branch: $('branch').value });
for (const p of PRESET) { const b = el('button', p[0]); b.type = 'button'; b.onclick = () => { const [from, to] = range(p); setScope({ from, to }); }; $('presets').append(b); }
for (const k of ['from', 'to']) $(k).onchange = () => { if ($(k).value) setScope({ [k]: $(k).value > today() ? today() : $(k).value }); };
$('menu').onclick = () => { const on = $('app').classList.toggle('open'); $('shade').hidden = !on; $('menu').setAttribute('aria-expanded', String(on)); if (on) $('nav').querySelector('a').focus(); }; $('shade').onclick = closeMenu;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
window.addEventListener('hashchange', () => go()); $('refresh').onclick = () => go(); $('logout').onclick = logout; $('sheetClose').onclick = () => $('sheet').close(); $('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').close(); };
$('loginForm').onsubmit = async e => {
  e.preventDefault(); $('loginError').textContent = ''; $('loginButton').disabled = true;
  try { const d = await api('/api/admin-access', { method: 'POST', body: { action: 'login', password: $('password').value } }); $('password').value = ''; keep(d.token); await enter(); }
  catch (x) { $('loginError').textContent = words(x); } finally { $('loginButton').disabled = false; }
};
if (token) enter().catch(x => { logout(); $('loginError').textContent = x.status === 401 ? '' : words(x); }); else $('login').hidden = false;
