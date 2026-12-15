'use strict';
// مرصد الدهان — المستخدمين (Karim 12-15): قايمة واحدة للناس. كل شخص ممكن يبقى عليه باسورد مكالمات (الإضافة) وباسورد دخول للإدارة،
// وصلاحياته هي اللي بتحدد يشوف ويعدّل إيه. مفيش «موظفين لوحدهم ومشرفين لوحدهم».
window.MarsadUsers = function MarsadUsers(ctx) {
  const { api, h, $, table, pill, btn, askPasswords, loadEmployees, state, say, who } = ctx;
  let catalog = [], presets = [];

  const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
  const presetOf = perms => presets.find(p => sameSet(p.perms, perms || []));
  const summary = perms => { const p = presetOf(perms); return p ? p.label : (perms || []).length ? 'مخصص (' + perms.length + ' صلاحية)' : 'من غير دخول للإدارة'; };

  // The permission boxes: a view box and an edit box for page groups (edit includes view), one box for single keys.
  function openPerms(person, reload) {
    const chosen = new Set(person.acc?.perms || []);
    const boxes = new Map();
    const box = (key, text) => { const c = h('input', { type: 'checkbox', checked: chosen.has(key) }); boxes.set(key, c); return h('label', { className: 'inline' }, c, ' ' + text); };
    const sync = key => {
      const base = key.replace(/\.edit$/, ''), v = boxes.get(base), e = boxes.get(base + '.edit');
      if (!e) return;
      if (key.endsWith('.edit') && e.checked) v.checked = true;
      if (!key.endsWith('.edit') && !v.checked) e.checked = false;
    };
    const rows = [];
    let group = '';
    for (const c of catalog) {
      if (c.group !== group) { group = c.group; rows.push(h('h3', { textContent: group })); }
      const line = c.single ? h('div', { className: 'inline' }, box(c.key, c.label))
        : h('div', { className: 'inline' }, box(c.key, c.label), box(c.key + '.edit', 'يعدّل: ' + c.edit));
      rows.push(line);
    }
    for (const [k, c] of boxes) c.onchange = () => sync(k);
    const fill = perms => { for (const [k, c] of boxes) c.checked = perms.includes(k); };
    const presetBar = h('div', { className: 'inline' }, ...presets.map(p => btn(p.label, () => fill(p.perms))));
    const err = h('p', { className: 'error', role: 'status' });
    const save = h('button', { type: 'submit', textContent: 'حفظ' }), cancel = h('button', { type: 'button', className: 'ghost', textContent: 'إلغاء' });
    const form = h('form', { className: 'stack' }, h('h2', { textContent: 'صلاحيات ' + person.name }), h('p', { className: 'muted', textContent: 'اختار دور جاهز وعدّل عليه، أو علّم الصلاحيات واحدة واحدة.' }), presetBar, ...rows, err, h('div', { className: 'inline' }, save, cancel));
    const dlg = h('dialog', {}, form); document.body.append(dlg); dlg.showModal();
    const close = () => { dlg.close(); dlg.remove(); };
    cancel.onclick = close;
    form.onsubmit = async e => {
      e.preventDefault(); err.textContent = '';
      const perms = [...boxes].filter(([, c]) => c.checked).map(([k]) => k);
      try {
        if (person.acc) await api('/api/admin-access', { method: 'PATCH', body: { id: person.acc.id, perms, employeeId: person.emp?.id ?? null } });
        else if (perms.length) {
          close();
          const p = await askPasswords('باسورد دخول الإدارة لـ ' + person.name, { minLength: 6, digits: false });
          if (p == null) return;
          await api('/api/admin-access', { method: 'POST', body: { name: person.name, password: p, confirmation: p, perms, employeeId: person.emp?.id } });
          return reload('اتعمل دخول للإدارة وصلاحياته');
        }
        close(); reload('اتحفظت الصلاحيات');
      } catch (ex) { err.textContent = ex.message; }
    };
  }

  async function render() {
    await loadEmployees();
    const [pm, ac] = await Promise.all([api('/api/permissions'), api('/api/admin-access')]);
    catalog = pm.catalog; presets = pm.presets;
    const accounts = ac.accounts || [], emps = state.employees;
    const used = new Set(), people = [];
    for (const e of emps) {
      const a = accounts.find(x => x.employeeId === e.id) || accounts.find(x => x.employeeId == null && !used.has(x.id) && x.name === e.name);
      if (a) used.add(a.id);
      people.push({ name: e.name, emp: e, acc: a });
    }
    for (const a of accounts) if (!used.has(a.id) && !people.some(p => p.acc?.id === a.id)) people.push({ name: a.name, acc: a });
    const reload = note => { say('usersNote', note || ''); render().catch(e => say('usersNote', e.message)); };
    const run = async (fn, note) => { try { await fn(); reload(note); } catch (e) { say('usersNote', e.message); } };

    $('usersCards').replaceChildren(
      ctx.kpi('الناس', people.length, 'info'),
      ctx.kpi('بيردوا على المكالمات', people.filter(p => p.emp?.active).length, 'good'),
      ctx.kpi('ليهم دخول للإدارة', people.filter(p => p.acc?.active).length, 'info'));

    table('usersTable', [
      { title: 'الاسم', get: p => p.name },
      { title: 'الكود', get: p => p.emp?.employeeCode || '' },
      { title: 'المكالمات (الإضافة)', get: p => p.emp ? (p.emp.active ? 'نشط' : 'موقوف') : '—', show: p => p.emp ? pill(p.emp.active ? 'نشط' : 'موقوف', p.emp.active ? 'ok' : 'warn') : '—' },
      { title: 'دخول الإدارة', get: p => p.acc ? (p.acc.active ? 'مفعّل' : 'موقوف') : '—', show: p => p.acc ? pill(p.acc.active ? 'مفعّل' : 'موقوف', p.acc.active ? 'ok' : 'warn') : '—' },
      { title: 'الصلاحيات', get: p => p.acc ? summary(p.acc.perms) : 'من غير دخول للإدارة' },
      // Karim 11-16: a management user takes calls; no break requests, never picked for QA.
      { title: 'إداري', get: p => p.emp?.manager ? 'إداري' : '', show: p => { if (!p.emp) return ''; const c = h('input', { type: 'checkbox', checked: !!p.emp.manager, title: 'بياخد مكالمات من غير طلبات بريك ولا تقييم جودة' });
        c.onchange = () => run(() => api('/api/employees', { method: 'PATCH', body: { id: p.emp.id, manager: c.checked } }), c.checked ? 'بقى إداري: بياخد مكالمات من غير طلبات بريك ولا جودة' : 'رجع موظف عادي'); return c; } },
      { title: '', get: () => '', show: p => h('span', { className: 'inline' },
        btn('الصلاحيات', () => openPerms(p, reload)),
        p.emp ? btn('باسورد المكالمات', async () => { const pin = await askPasswords('باسورد مكالمات جديد لـ ' + p.name); if (pin == null) return; run(() => api('/api/employees', { method: 'PATCH', body: { id: p.emp.id, pin, pinConfirmation: pin } }), 'اتغير الباسورد وانتهت جلسته الحالية'); }) : null,
        p.acc ? btn('باسورد الإدارة', async () => { const pw = await askPasswords('باسورد دخول الإدارة لـ ' + p.name, { minLength: 6, digits: false }); if (pw == null) return; run(() => api('/api/admin-access', { method: 'PATCH', body: { id: p.acc.id, password: pw, confirmation: pw } }), 'اتغير'); }) : null,
        p.emp ? btn(p.emp.active ? 'إيقاف المكالمات' : 'تفعيل المكالمات', () => run(() => api('/api/employees', { method: 'PATCH', body: { id: p.emp.id, active: !p.emp.active } }), 'اتحفظ')) : null,
        p.acc && p.acc.id !== who()?.id ? btn(p.acc.active ? 'إيقاف الدخول' : 'تفعيل الدخول', () => run(() => api('/api/admin-access', { method: 'PATCH', body: { id: p.acc.id, active: !p.acc.active } }), 'اتحفظ')) : null) },
    ], people, { empty: 'مفيش مستخدمين' });

    const sel = $('usersPreset'); if (!sel.options.length) sel.replaceChildren(...presets.filter(p => p.id !== 'agent').map(p => h('option', { value: p.id, textContent: p.label, selected: p.id === 'viewer' })));
  }

  // Add one person: a calls password and/or an admin-page password, plus the preset he starts from.
  function bind() {
    $('addUser').onsubmit = async e => {
      e.preventDefault(); const f = e.target.elements;
      const name = f.name.value.trim(), code = f.code.value.trim(), pin = f.pin.value, pw = f.password.value;
      const fail = t => say('usersNote', t);
      if (!name) return fail('اكتب الاسم');
      if (!pin && !pw) return fail('اكتب باسورد المكالمات أو باسورد دخول الإدارة (أو الاتنين)');
      if (pin && (!code || !/^\d+$/.test(pin))) return fail('باسورد المكالمات أرقام بس ومعاه كود');
      if (pw && pw.length < 6) return fail('باسورد الإدارة 6 حروف أو أكتر');
      try {
        let empId;
        if (pin) {
          await api('/api/employees', { method: 'POST', body: { name, employeeCode: code, pin, pinConfirmation: pin } });
          await loadEmployees(); empId = state.employees.find(x => x.employeeCode === code)?.id;
        }
        if (pw) await api('/api/admin-access', { method: 'POST', body: { name, password: pw, confirmation: pw, preset: f.preset.value, employeeId: empId } });
        e.target.reset(); say('usersNote', 'اتضاف'); await render();
      } catch (ex) { fail(ex.message); }
    };
  }

  return { render, bind };
};
