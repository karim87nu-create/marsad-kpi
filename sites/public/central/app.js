// الإدارة المركزية للفروع — a page of its own at /central/, on the same server and sign-in. No Marsad screen links to it.
// Admin only. It reads when opened or refreshed, never on a timer, so it adds no load on the calls and transfer pages.
const $ = id => document.getElementById(id), KEY = 'marsad-central-token', PATH = '/api/system/branch-devices';
const BRANCH = { 1: 'التجمع', 2: 'مدينة نصر', 3: 'مدينتي' };
const EVENT = { code_issued: 'رمز ربط اتعمل', device_pending: 'السيرفر اتصل أول مرة', approved: 'القراءة اتعتمدت', revoked: 'الربط اتلغى' };
const ERR = { code_exists: 'فيه رمز لسه شغال للفرع ده', branch_state_changed: 'الحالة اتغيرت، دوس تحديث', approval_requires_recent_matching_probe: 'لازم السيرفر يكون بعت قراءة سليمة في آخر 12 دقيقة، والبصمتين متطابقتين',
  device_changed: 'الجهاز اتغير، دوس تحديث', branch_already_registered: 'الفرع مربوط بالفعل', branch_registry_not_activated: 'سجل ربط الفروع مش متفعل على السيرفر' };
let token = ''; try { token = sessionStorage.getItem(KEY) || ''; } catch { /* private window */ }
let review = null, turn = 0;
const keep = v => { token = v; try { v ? sessionStorage.setItem(KEY, v) : sessionStorage.removeItem(KEY); } catch { /* same */ } };
const fmt = x => x ? new Date(x).toLocaleString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }) : '—';
function el(tag, text, cls) { const n = document.createElement(tag); if (text != null) n.textContent = String(text); if (cls) n.className = cls; return n; }
function button(text, cls, run) { const b = el('button', text, cls); b.type = 'button'; b.onclick = async () => { b.disabled = true; $('error').textContent = ''; try { await run(); } catch (e) { show(e); } finally { b.disabled = false; } }; return b; }
function field(text, max) { const l = el('label', text), i = el('input'); i.maxLength = max; i.dir = 'ltr'; i.autocomplete = 'off'; l.append(i); return [l, i]; }
function show(e) { if (e.status === 401) { logout(); $('loginError').textContent = 'الدخول انتهى، ادخل تاني'; } else $('error').textContent = ERR[e.message] || (/[\u0600-\u06ff]/.test(e.message) ? e.message : 'ماتمش. جرّب تاني'); }
async function api(path, { method = 'GET', body } = {}) {
  let r; try { r = await fetch(path, { method, cache: 'no-store', headers: { 'x-admin-password': token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); } catch { throw Error('السيرفر مش متاح دلوقتي'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(Error(d.error || 'failed'), { status: r.status });
  return d;
}
const post = body => api(PATH, { method: 'POST', body });

function state(d) {
  if (!d || d.state === 'revoked') return ['مش مربوط', '', d ? 'الربط القديم اتلغى.' : 'السيرفر لسه ماتثبتش عليه برنامج الربط.'];
  if (d.state === 'issued') return d.issuedExpiresAt > Date.now() ? ['مستني التثبيت', 'warn', 'الرمز شغال لحد ' + fmt(d.issuedExpiresAt) + '.'] : ['الرمز انتهى', 'warn', 'اعمل رمز جديد وقت التثبيت.'];
  if (d.state === 'pending') return ['مستني اعتمادك', 'warn', 'السيرفر اتصل. طابق البصمتين من تقرير الفحص واعتمد.'];
  return d.connectedReadOnly ? ['متصل', 'ok', 'القراءة شغالة.'] : ['القراءة واقفة', 'bad', 'آخر قراءة سليمة عدّى عليها أكتر من 12 دقيقة.'];
}
function card(n, d) {
  const box = el('article', null, 'card'), [name, tone, note] = state(d), head = el('div', null, 'head');
  box.dataset.branch = n; head.append(el('h2', BRANCH[n]), el('span', name, 'pill ' + tone)); box.append(head, el('p', note, 'muted'));
  if (d && d.state !== 'revoked') {
    const dl = el('dl');
    for (const [k, v] of [['السيرفر', d.host], ['آخر اتصال', fmt(d.lastPulse)], ['نسخة SQL', d.sqlVersion || '—'], ['آخر يوم فيه أوردرات', d.observedDataDay || '—']]) dl.append(el('dt', k), el('dd', v));
    box.append(dl);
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
    })); out.classList.add('out'); box.append(form, out);
  }
  if (d?.state === 'pending') {
    const form = el('div', null, 'form'), [l1, hash] = field('بصمة القاعدة من تقرير الفحص', 64), [l2, schema] = field('بصمة الجداول من تقرير الفحص', 64), c = el('label', null, 'check'), tick = el('input'); tick.type = 'checkbox';
    c.append(tick, el('span', 'راجعت إن السيرفر والفرع صح'));
    form.append(l1, l2, c, button('اعتماد القراءة', '', async () => {
      if (!tick.checked) throw Error('علّم إنك راجعت السيرفر والفرع');
      if (hash.value.trim() !== d.dbIdentityHash || schema.value.trim() !== d.schemaFingerprint) throw Error('البصمتين مش مطابقين للسيرفر اللي اتصل. ماتعتمدش وراجع تقرير الفحص');
      await post({ action: 'approve', branchNo: n, deviceId: d.deviceId, dbIdentityHash: d.dbIdentityHash, schemaFingerprint: d.schemaFingerprint, reviewConfirmed: true }); await load();
    })); box.append(form);
  }
  if (d && d.state !== 'revoked') box.append(button('إلغاء الربط', 'danger', async () => { if (confirm('إلغاء ربط ' + BRANCH[n] + '؟ عشان يرجع هيحتاج تثبيت من الأول.')) { await post({ action: 'revoke', branchNo: n, deviceId: d.deviceId }); await load(); } }));
  return box;
}
// ---- مقارنة المنصات بأبيكس: reads only when asked. What it lists are real orders; a difference without one is shown as it is. ----
const KIND = {
  missing: ['ناقص على أبيكس', 'على المنصة وملوش أوردر على أبيكس'], platform: ['متسجل هوتلاين بدل المنصة', 'موجود على أبيكس برقم المنصة بس من غير نوعها'],
  apexCancelled: ['ملغي على أبيكس وشغال على المنصة', 'المنصة مش ملغياه'], cancelled: ['ملغي على المنصة ولسه على أبيكس', 'اتلغى قبل ما يخرج'],
  cancelledOut: ['اتلغى على المنصة بعد ما خرج', 'لسه محسوب على أبيكس'], twice: ['متكرر على أبيكس', 'نفس رقم المنصة متسجل مرتين'],
  unlinked: ['على أبيكس من غير أوردر مطابق', 'مفيش أوردر على المنصة اتأكد إنه هو'], unsure: ['محتاج مراجعة', 'فيه أوردر قريب منه على أبيكس بس مش مؤكد'],
  value: ['قيمته مختلفة', 'المبلغ على أبيكس غير المطلوب من المنصة'], branch: ['في فرع غير فرع المنصة', 'الإجمالي واحد بس الفرع مختلف'], waiting: ['لسه داخل', 'أقل من 15 دقيقة'],
};
const num = n => Number(n).toLocaleString('en-US'), signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + num(Math.abs(n)), hm = x => x ? new Date(x).toLocaleTimeString('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }) : '—';
function grid(heads, rows, last) {
  const wrap = el('div', null, 'scroll'), t = el('table'), h = el('thead'), b = el('tbody'), r = el('tr');
  for (const [x, n] of heads) { const c = el('th', x, n ? 'num' : ''); c.scope = 'col'; r.append(c); } h.append(r);
  rows.forEach((row, i) => { const q = el('tr', null, last && i === rows.length - 1 ? 'sum' : ''); row.forEach((x, k) => q.append(el('td', x ?? '—', heads[k][1] ? 'num' : ''))); b.append(q); });
  t.append(h, b); wrap.append(t); return wrap;
}
function drawCheck(d, typed) {
  const box = $('check'), name = d.source === 'site' ? 'الموقع' : 'طلبات';
  if (!d.hasApex) return box.replaceChildren(el('p', 'مفيش بيانات أبيكس لليوم ده.', 'muted'));
  const out = [], t = d.total;
  out.push(el('h3', !d.items.filter(x => x.type !== 'waiting').length && !t.diff ? 'الاتنين مطابقين' : t.diff ? 'أبيكس ' + (t.diff > 0 ? 'زايد' : 'ناقص') + ' ' + num(Math.abs(t.diff)) + ' عن ' + name : 'العدد واحد، بس فيه أوردرات محتاجة مراجعة'));
  if (typed != null) out.push(el('p', typed === t.platform ? 'إجماليك مطابق للي المرصد قراه من ' + name + '.' : 'إجماليك ' + num(typed) + '، والمرصد قرا ' + num(t.platform) + ' من ' + name + '. الفرق ' + signed(typed - t.platform) + ' ملوش أوردرات عندنا، فراجعه على ' + name + ' نفسها.'));
  out.push(grid([['الفرع'], [name, 1], ['أبيكس', 1], ['الفرق', 1], ['مبيعات أبيكس', 1]], [...d.branches.map(b => [b.branch, num(b.platform), num(b.apex), signed(b.diff), num(b.apexValue)]), ['الكل', num(t.platform), num(t.apex), signed(t.diff), num(t.apexValue)]], true));
  out.push(el('p', 'الملغي على المنصة مش محسوب. آخر قراءة من أبيكس ' + fmt(d.apexAt) + '.', 'muted'));
  for (const [k, [title, why]] of Object.entries(KIND)) {
    const list = d.items.filter(x => x.type === k); if (!list.length) continue;
    const g = el('details', null, 'group'), s = el('summary', title + ' (' + num(list.length) + ')'); g.append(s, el('p', why, 'muted'));
    const heads = [['الفرع'], ['رقم المنصة', 1], ['وقته'], ['رقم أبيكس', 1], ['القيمة على أبيكس', 1], ...(k === 'value' ? [['المطلوب', 1]] : k === 'branch' ? [['فرع المنصة']] : k === 'twice' ? [['المسجل الأول', 1]] : []), ['مين ضربه']];
    g.append(grid(heads, list.map(x => [x.branch, x.code ? '#' + x.code : x.ref, hm(x.placedAt || x.apexAt), x.apexSn ?? x.apexNo, x.apexAmount == null ? null : num(x.apexAmount), ...(k === 'value' ? [num(x.expected)] : k === 'branch' ? [x.platformBranch] : k === 'twice' ? [x.firstSn ?? x.firstNo] : []), x.by])));
    out.push(g);
  }
  box.replaceChildren(...out);
}
let checkTurn = 0;
$('checkForm').onsubmit = async e => {
  e.preventDefault(); const mine = ++checkTurn, raw = $('checkTotal').value.trim(), typed = raw === '' ? null : Number(raw);
  $('checkButton').disabled = true; $('error').textContent = ''; $('check').replaceChildren(el('p', 'بيقارن…', 'muted'));
  try { const d = await api('/api/system/platform-check?day=' + encodeURIComponent($('checkDay').value) + '&source=' + encodeURIComponent($('checkSource').value)); if (mine === checkTurn && token) drawCheck(d, typed); }
  catch (x) { if (mine === checkTurn) { $('check').replaceChildren(el('p', /[\u0600-\u06ff]/.test(x.message) ? x.message : 'المقارنة ماتمتش. جرّب تاني', 'error')); if (x.status === 401) show(x); } } finally { $('checkButton').disabled = false; }
};
$('checkDay').value = $('checkDay').max = new Date(Date.now() - 9 * 3600000).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });   // the work day starts at 9

async function load() {
  const mine = ++turn, [a, b] = await Promise.all([api(PATH), api(PATH + '/audit')]);
  if (mine !== turn || !token) return;
  const by = new Map(a.devices.map(d => [d.branchNo, d])), ok = a.devices.filter(d => d.connectedReadOnly).length;
  $('summary').textContent = ok ? ok + ' من 3 فروع متصلة' : 'ولا فرع متصل لسه';
  $('branches').replaceChildren(...[1, 2, 3].map(n => card(n, by.get(n))));
  if (!b.events.length) { $('audit').replaceChildren(el('p', 'لسه مفيش أي ربط اتعمل.', 'muted')); return; }
  const wrap = el('div', null, 'scroll'), t = el('table'), h = el('thead'), body = el('tbody'), r = el('tr');
  for (const x of ['الوقت', 'الفرع', 'اللي حصل']) r.append(el('th', x)); h.append(r);
  for (const e of b.events) { const q = el('tr'); for (const x of [fmt(e.at), BRANCH[e.branch_no], EVENT[e.event] || e.event]) q.append(el('td', x)); body.append(q); }
  t.append(h, body); wrap.append(t); $('audit').replaceChildren(wrap);
}
function logout() {
  ++turn; if (token) fetch('/api/admin-access', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-password': token }, body: '{"action":"logout"}', keepalive: true }).catch(() => {});
  keep(''); review?.destroy(); review = null; $('review').open = false; $('opsBox').open = false; $('ops').replaceChildren(); $('branches').replaceChildren(); $('audit').replaceChildren(); ++checkTurn; $('check').replaceChildren(); $('checkTotal').value = ''; $('summary').textContent = $('error').textContent = ''; $('app').hidden = true; $('login').hidden = false;
}
async function enter() {
  const { identity } = await api('/api/admin-access');
  if (identity.role !== 'admin') { logout(); throw Error('الصفحة دي لحساب المدير بس'); }
  $('login').hidden = true; $('app').hidden = false; await load().catch(show);
}
$('loginForm').onsubmit = async e => {
  e.preventDefault(); $('loginError').textContent = ''; $('loginButton').disabled = true;
  try { const d = await api('/api/admin-access', { method: 'POST', body: { action: 'login', password: $('password').value } }); $('password').value = ''; keep(d.token); await enter(); }
  catch (x) { $('loginError').textContent = x.message; } finally { $('loginButton').disabled = false; }
};
$('logout').onclick = logout;
// The list of what the centre is to run, and how far each one is. «شغال» only for what really works today.
const STAGE = { on: 'شغال', part: 'شغال جزئيًا', next: 'لسه' }, AT = { centre: 'المركز', branch: 'سيرفر الفرع' };
$('opsBox').ontoggle = async () => {
  if (!$('opsBox').open || $('ops').childElementCount) return;
  try {
    const d = await api('/api/system/central/ops'), n = k => d.ops.filter(x => x.stage === k).length, out = [el('p', num(d.ops.length) + ' وظيفة: ' + num(n('on')) + ' شغالة، ' + num(n('part')) + ' جزئيًا، ' + num(n('next')) + ' لسه.')];
    for (const g of new Set(d.ops.map(x => x.group))) out.push(el('h3', g), grid([['الوظيفة'], ['الحالة'], ['بتتنفذ على'], ['ملاحظة']], d.ops.filter(x => x.group === g).map(x => [x.label, STAGE[x.stage], AT[x.at], x.note || null])));
    if (token) $('ops').replaceChildren(...out);
  } catch (e) { show(e); }
};
$('refresh').onclick = async () => { $('refresh').disabled = true; $('error').textContent = ''; try { await load(); } catch (e) { show(e); } finally { $('refresh').disabled = false; } };
$('review').ontoggle = async () => {
  if (!$('review').open || review) return;
  const m = await import('./apex-device-inventory.js?v=3'); if (review || !token) return;
  review = m.mountApexDeviceInventory($('reviewHost'), { isAdmin: () => !!token });
  api('/api/system/watch').then(w => review?.setWatch(w.parts || [])).catch(() => {});
};
if (token) enter().catch(x => { logout(); $('loginError').textContent = x.status === 401 ? '' : x.message; }); else $('login').hidden = false;
