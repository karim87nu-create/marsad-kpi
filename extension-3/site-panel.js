// The website's central panel / branch boards: passes what the panel itself loaded to the Marsad (through background.js).
// Uses the panel's own controls to send orders to branches and mirror confirmed Apex driver assignments.
(() => {
  // Put back after an update (background.js): never two copies in one page (two «إرسال للفرع» presses).
  if (window.__marsadSitePanel === globalThis.MARSAD?.VERSION) return; window.__marsadSitePanel = globalThis.MARSAD?.VERSION;
  const injectHook = () => {
    const parent = document.head || document.documentElement;
    if (!parent) return false;
    const script = document.createElement('script');
    script.src = browser.runtime.getURL('site-hook.js');
    script.onload = () => script.remove();
    parent.append(script);
    return true;
  };
  if (!injectHook()) {
    const documentReady = new MutationObserver(() => { if (injectHook()) documentReady.disconnect(); });
    documentReady.observe(document, { childList: true });
  }
  const board = /eldahan-operations-central/.test(location.pathname) ? 'central' : 'branch';
  let last = '', lastAt = 0, seenAt = Date.now(), assignedAt = 0;
  // Each order at most 3 tries, 90 s apart; never when the panel shows it already has a branch.
  const tries = new Map();
  const assign = (a, orders) => {
    const id = Number(a.orderId), o = orders.find(x => Number(x.id) === id);
    // 12-05: «change» = the address names another branch than the panel's (server checked); only before the kitchen opens it.
    if (!o || (o.branchId && !(a.change === true && o.branchId !== a.branchId && (Number(o.stage) || 0) <= 1 && !(typeof o.driver === 'string' ? o.driver.trim() : o.driver?.name)))) return;
    const t = tries.get(id) || { n: 0, at: 0 }, now = Date.now();
    if (t.n >= 3 || now - t.at < 90000) return;
    const select = document.querySelector('[data-branch-select="' + id + '"]');
    const button = document.querySelector('button[data-action="assign"][data-order="' + id + '"]');
    if (!select || !button || button.disabled || ![...select.options].some(x => x.value === a.branchId)) return;
    tries.set(id, { n: t.n + 1, at: now });
    select.value = a.branchId;
    select.dispatchEvent(new Event('input', { bubbles: true })); select.dispatchEvent(new Event('change', { bubbles: true }));
    // The panel may redraw on «change»: press the button that is on the page now, with the branch still picked.
    const s2 = document.querySelector('[data-branch-select="' + id + '"]'), b2 = document.querySelector('button[data-action="assign"][data-order="' + id + '"]');
    if (s2 && b2 && !b2.disabled) { if (s2.value !== a.branchId) s2.value = a.branchId; assignedAt = Date.now(); b2.click(); }
  };
  const driverName = name => String(name || '').normalize('NFKC').replace(/[\p{M}ـ\u200e\u200f]/gu, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
  const branchNameFromUrl = {
    'tagamoa-cloud': / (?:فرع )?التجمع(?: الخامس)?$/,
    'nasr-city': / (?:فرع )?مدينه نصر$/,
    'madinaty-craft-zone': / (?:فرع )?مد(?:ي)?نتي$/,
  };
  const branchId = new URLSearchParams(location.search).get('branch');
  const branchSuffix = branchNameFromUrl[branchId];
  const rosterName = value => driverName(String(value || '').replace(/\s+-\s+\+?[\d٠-٩۰-۹][\d٠-٩۰-۹\s()-]*$/, ''))
    .replace(/(^| )عبد +(?=\p{Script=Arabic})/gu, '$1عبد');
  function selectDriver(input, driver) {
    const wanted = rosterName(driver);
    if (!wanted) return null;
    const options = [...(input.list?.options || [])].map(option => ({ option, name: rosterName(option.value) }));
    const exact = options.filter(e => e.name === wanted);
    if (exact.length > 1) return null;
    // A full exact name is stronger than a longer entry with the same initial words.
    if (exact.length === 1 && wanted.split(' ').length >= 3) return exact[0].option;
    const prefix = branchSuffix ? wanted.replace(branchSuffix, '') : wanted;
    const parts = prefix.split(' ').filter(Boolean);
    // Use only this board's live choices. An abbreviated name may omit middle names,
    // but every supplied word must match in order, starting with the first name.
    // Count all possible choices before selecting; never learn identity from order history.
    const matches = options.filter(e => {
      if (e.name === wanted || e.name === prefix || e.name.startsWith(prefix + ' ')) return true;
      const full = e.name.split(' ');
      if (parts.length < 2 || full[0] !== parts[0]) return false;
      let next = 1;
      for (const part of parts.slice(1)) {
        next = full.indexOf(part, next);
        if (next < 0) return false;
        next++;
      }
      return true;
    });
    return matches.length === 1 ? matches[0].option : null;
  }
  // The board keeps closed dialogs mounted. Presence in the DOM is not an edit lock.
  const visibleForEditing = el => {
    for (let node = el; node; node = node.parentElement) {
      if (node.matches('[hidden],[inert],[aria-hidden="true"]')) return false;
      const style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    }
    return true;
  };
  let lastOperatorAt = 0;
  const editingBlock = except => {
    const active = document.activeElement;
    // 12-06: a field that merely kept the focus (the board's search box, a dropdown nobody is touching) is not someone typing —
    // it blocked every automatic load for hours (data-quality: «typing 1407»). Typing = a real key/click of the employee in the last 20 s.
    if (active && active !== except && active.matches('select,input,textarea,[contenteditable="true"]') && visibleForEditing(active) &&
      Date.now() - lastOperatorAt < 20000) return 'typing';
    for (const modal of document.querySelectorAll('[role="dialog"],.eldahan-ops-modal.show,dialog[open]')) {
      if (!modal.matches('dialog:not([open]),.eldahan-ops-modal:not(.show)') && visibleForEditing(modal)) return 'dialog';
    }
    return null;
  };
  const isEditing = except => !!editingBlock(except);
  const dispatchTries = new Map();
  // 12-05: why an automatic driver load did not happen, sent with the next push so Marsad shows it (data-quality centre).
  const skips = {}; const skip = k => { skips[k] = (skips[k] || 0) + 1; };
  const EVENT_KEY = 'marsadSiteDispatchEvents';
  const savedEvents = () => {
    try { const saved = JSON.parse(sessionStorage.getItem(EVENT_KEY) || '[]'); return Array.isArray(saved) ? saved : []; } catch { return []; }
  };
  let dispatchEvents = savedEvents(), sendingEvents = false;
  const saveEvents = () => { try { sessionStorage.setItem(EVENT_KEY, JSON.stringify(dispatchEvents)); } catch {} };
  const sendEvents = async () => {
    if (board !== 'branch' || !branchSuffix || sendingEvents) return;
    dispatchEvents = dispatchEvents.filter(e => Date.now() - e.at <= 3 * 60000);
    if (!dispatchEvents.length) return;
    const events = dispatchEvents.slice();
    sendingEvents = true;
    try {
      const result = await browser.runtime.sendMessage({ type: 'SITE_PANEL', board, dispatchFromApex: true, dispatchEvents: events });
      if (result?.dispatchEventAck) {
        dispatchEvents = dispatchEvents.filter(e => !events.includes(e));
        saveEvents();
      }
    } catch {} finally { sendingEvents = false; }
  };
  const recordDispatch = (id, actor, driver) => {
    if (!Number.isSafeInteger(id) || id <= 0 || !branchSuffix || !rosterName(driver)) return;
    dispatchEvents = [...dispatchEvents.slice(-19), { id, actor, driver: String(driver).slice(0, 120), at: Date.now() }];
    saveEvents();
    sendEvents();
  };
  const openedDriverForms = new WeakSet(), operatorDriverForms = new WeakSet();
  let dispatching = false, operatorActions = 0, currentOrders = new Map();
  for (const event of ['pointerdown', 'keydown']) {
    document.addEventListener(event, e => {
      if (!e.isTrusted) return;
      operatorActions++; lastOperatorAt = Date.now();
      if (e.target?.matches?.('input[data-driver-search]')) operatorDriverForms.add(e.target);
    }, true);
  }
  const stillOpen = id => {
    const o = currentOrders.get(id);
    return o && !(Number(o.stage) >= 3) && !o.driver?.name &&
      !(typeof o.driver === 'string' && o.driver.trim()) && !/cancel|refund|failed|deliver(?:ed|ing)/i.test(o.status || '');
  };
  document.addEventListener('click', e => {
    const button = e.target?.closest?.('button[data-order][data-action="dispatch-submit"]');
    if (board !== 'branch' || !e.isTrusted || !button || button.disabled) return;
    const id = Number(button.dataset.order), input = document.querySelector('input[data-driver-search="' + id + '"]');
    if (input?.value.trim() && (!currentOrders.has(id) || stillOpen(id))) recordDispatch(id, 'branch', input.value);
  }, true);
  const dispatchOrder = async ({ orderId, driver }) => {
    const focus = document.activeElement;
    const ownFocus = openedDriverForms.has(focus) && !operatorDriverForms.has(focus) ? focus : null;
    if (dispatching) return skip('busy');
    const block = editingBlock(ownFocus);
    if (block) return skip(block);
    if (!stillOpen(orderId)) return skip('notOpen');
    if (Date.now() - (dispatchTries.get(orderId) || 0) < 25000) return;
    const button = action => {
      const b = document.querySelector('button[data-order="' + orderId + '"][data-action="' + action + '"]');
      return b && !b.disabled ? b : null;
    };
    const form = () => document.querySelector('input[data-driver-search="' + orderId + '"]');
    // Karim 12-21 (the boards showed «otherForm» 1282 times, nothing loaded for hours): a driver form somebody opened and walked away
    // from blocked every automatic load for good. A foreign form only blocks while it is in use: focused, with something chosen,
    // or touched by the operator in the last 20 s. An empty idle one is not an edit in progress.
    const unownedForm = () => [...document.querySelectorAll('input[data-driver-search]')].some(input => (!openedDriverForms.has(input) || operatorDriverForms.has(input)) &&
      (document.activeElement === input || input.value.trim() || Date.now() - lastOperatorAt < 20000));
    if (unownedForm()) return skip('otherForm');
    if (!['prepare', 'ready-pickup', 'dispatch'].some(button) && !form()) return skip('noButton');
    const waitFor = async lookup => {
      for (let i = 0; i < 40; i++) {
        const value = lookup();
        if (value) return value;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      return null;
    };
    const click = b => { assignedAt = Date.now(); b.click(); };
    const started = operatorActions;
    let input = null;
    const interrupted = () => !stillOpen(orderId) || started !== operatorActions || isEditing(input || ownFocus) || unownedForm();
    dispatching = true;
    dispatchTries.set(orderId, Date.now());
    try {
      let dispatch = button('dispatch');
      if (!dispatch && !form()) {
        let ready = button('ready-pickup');
        if (!ready) {
          const prepare = button('prepare');
          if (!prepare) return skip('noPrepare');
          click(prepare);
          ready = await waitFor(() => button('ready-pickup'));
        }
        if (!ready) return skip('noReadyBtn');
        if (interrupted()) return skip('interrupted');
        click(ready);
        dispatch = await waitFor(() => button('dispatch'));
      }
      input = form();
      if (!input) {
        if (!dispatch) return skip('noDispatchBtn');
        if (interrupted()) return skip('interrupted');
        click(dispatch);
        input = await waitFor(form);
        if (input) openedDriverForms.add(input);
      }
      if (!input || !openedDriverForms.has(input)) return skip('noForm');
      if (interrupted()) return skip('interrupted');
      if (!input.list?.options.length) await waitFor(() => input.list?.options.length || interrupted());
      if (interrupted()) return skip('interrupted');
      const selected = selectDriver(input, driver);
      if (!selected) {
        if (document.activeElement === input) input.blur();
        return skip('noDriverMatch');
      }
      const value = selected.value;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const submit = await waitFor(() => form()?.value === value && button('dispatch-submit'));
      if (submit && !interrupted()) {
        if (document.activeElement === input) input.blur();
        if (form()?.value !== value || interrupted()) return skip('interrupted');
        const confirm = button('dispatch-submit');
        if (!confirm) return skip('noSubmit');
        dispatchTries.set(orderId, Date.now());
        recordDispatch(orderId, 'extension', value);
        click(confirm);
        // A disabled submit button can just mean the request is in flight. Check the refreshed order.
        if (await waitFor(() => !stillOpen(orderId))) skip('done'); else skip('notConfirmed');
      } else skip('noSubmit');
    } finally {
      dispatching = false;
    }
  };
  // Karim 30-11: the extension presses «فتحت الطلب» itself as soon as an order is on the branch board. «تم تجهيز الطلب» and
  // «خروج للتوصيل» stay with the employee, or with the Apex loading below. Never while someone is typing or choosing.
  const openTries = new Map();
  const autoOpen = async () => {
    if (board !== 'branch' || dispatching || isEditing()) return;
    const started = operatorActions;
    for (const [id, o] of currentOrders) {
      if ((Number(o.stage) || 0) >= 1 || /cancel|refund|failed|deliver(?:ed|ing)/i.test(o.status || '')) continue;
      if (Date.now() - (openTries.get(id) || 0) < 30000) continue;
      const b = document.querySelector('button[data-order="' + id + '"][data-action="prepare"]');
      if (!b || b.disabled) continue;
      if (started !== operatorActions || isEditing()) return;
      openTries.set(id, Date.now());
      b.click();
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  };
  // A pickup order loaded on Apex as «استلام فرع»: open, ready, then «تأكيد استلام العميل». Only the buttons that are enabled.
  const pickupOrder = async ({ orderId }) => {
    if (dispatching || isEditing() || Date.now() - (dispatchTries.get(orderId) || 0) < 25000) return;
    const button = action => {
      const b = document.querySelector('button[data-order="' + orderId + '"][data-action="' + action + '"]');
      return b && !b.disabled ? b : null;
    };
    const waitFor = async lookup => {
      for (let i = 0; i < 40; i++) { const v = lookup(); if (v) return v; await new Promise(resolve => setTimeout(resolve, 200)); }
      return null;
    };
    const started = operatorActions;
    dispatching = true;
    dispatchTries.set(orderId, Date.now());
    try {
      const o = currentOrders.get(orderId);
      if (!o || Number(o.stage) >= 3 || /cancel|refund|failed/i.test(o.status || '')) return;
      if (button('prepare')) { button('prepare').click(); if (!await waitFor(() => button('ready-pickup'))) return; }
      if (started !== operatorActions || isEditing()) return;
      if (button('ready-pickup')) { button('ready-pickup').click(); if (!await waitFor(() => button('confirm-delivery'))) return; }
      if (started !== operatorActions || isEditing()) return;
      const confirm = button('confirm-delivery');
      if (confirm) confirm.click();
    } finally { dispatching = false; }
  };
  // Karim 12-18 (#34434): the appointment of an app order is only in the order's internal WordPress note («ملاحظات التطبيق: موعد التوصيل: ...»).
  // From this signed-in page, the order's own admin page is read (same site, same login, nothing sent anywhere else) for the not-yet-started
  // orders, one at a time and once per order (3 tries when the page could not be read); the answer rides with the order as appNote.
  const appNotes = new Map(), appTries = new Map();
  let appBusy = false;
  const readAppNote = async id => {
    for (const url of ['/wp-admin/post.php?post=' + id + '&action=edit', '/wp-admin/admin.php?page=wc-orders&action=edit&id=' + id]) {
      try {
        const r = await fetch(url, { credentials: 'same-origin' });
        if (!r.ok) continue;
        const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
        const list = doc.querySelector('.order_notes');
        if (!list) continue;
        const hit = [...list.querySelectorAll('.note_content')].map(n => n.textContent.replace(/\s+/g, ' ').trim()).find(t => /موعد\s*التوصيل/.test(t));
        return hit ? hit.slice(0, 200) : '';
      } catch {}
    }
    return null;
  };
  const wantNotes = orders => {
    if (appBusy || board !== 'central') return;
    const next = orders.find(o => (Number(o.stage) || 0) <= 1 && !appNotes.has(Number(o.id)) && (appTries.get(Number(o.id)) || 0) < 3 && Number(o.createdAt) * 1000 > Date.now() - 12 * 3600000);
    if (!next) return;
    appBusy = true;
    const id = Number(next.id);
    readAppNote(id).then(text => {
      if (text === null) appTries.set(id, (appTries.get(id) || 0) + 1); else { appNotes.set(id, text); if (text) { last = ''; lastAt = 0; } }
    }).finally(() => setTimeout(() => { appBusy = false; wantNotes([...currentOrders.values()]); }, 2000));
  };
  window.addEventListener('message', e => {
    if (e.source !== window || !e.data || e.data.__marsadSite !== 1 || !Array.isArray(e.data.data?.orders)) return;
    seenAt = Date.now();
    const orders = e.data.data.orders.slice(0, 300);
    for (const o of orders) { const n = appNotes.get(Number(o.id)); if (n) o.appNote = n; }
    setTimeout(() => wantNotes(orders), 1500);
    currentOrders = new Map(orders.map(o => [Number(o.id), o]));
    const now = Date.now();
    sendEvents();
    setTimeout(() => autoOpen().catch(() => {}), 800);
    const key = JSON.stringify(orders.map(o => [o.id, o.stage, o.status, o.branchId, o.lastActionAt, o.driver?.name || o.driver || null, o.total, o.appNote || null]));
    // Every change at once; the same picture again at most once a minute (so delivered = gone from the board stays fresh).
    if (key === last && now - lastAt < 60000) return;
    last = key; lastAt = now;
    // Karim 11-19 «اوردرات الويب سايت بتتأخر … وساعات مش بتظهر»: a picture the Marsad did not take (server busy) used
    // to count as sent, so the same orders waited a minute or more. Now it is sent again with the panel's next refresh.
    const forget = () => { if (last === key) { last = ''; lastAt = 0; } };
    browser.runtime.sendMessage({ type: 'SITE_PANEL', board, dispatchFromApex: board === 'branch', dispatchSkips: { ...skips }, orders, serverTime: e.data.data.serverTime || null })
      .then(async r => {
        if (!r?.ok) return forget();
        if (board === 'central' && Array.isArray(r.assign)) r.assign.forEach(a => assign(a, orders));
        if (board !== 'branch' || !Array.isArray(r.dispatch)) return;
        for (const a of r.dispatch) {
          const run = a.pickup === true ? pickupOrder : dispatchOrder;
          if (navigator.locks) await navigator.locks.request('marsad-site-dispatch-' + a.orderId, { ifAvailable: true }, lock => lock && run(a));
          else await run(a);
        }
      }).catch(forget);
  });
  // Karim 11-19 «الاضافه تعمل ريفرش لصفحات اللايف للموقع … وميقصرش علي التحويل للفرع»: the panel refreshes itself every
  // 10 s, but after failures it waits up to a minute, and a tab left behind can stop. When no fresh list came for 25 s,
  // the panel's own «تحديث الآن» is pressed; after 2 minutes with nothing, the page is reloaded. Never within 10 s of a
  // «إرسال للفرع» press, and never while someone is choosing or typing on the page.
  // Backoff (11-19, the website refused every device on the network): the extra pushes only happen while the panel is
  // really silent, and each one that brings no list makes the next wait twice as long (reload: 2 min → 4 → … → 30 min;
  // button: 25 s → … → 5 min). The reload step is kept in sessionStorage because a reload restarts this script. A list
  // that arrives puts everything back to the start. A page that is an error page never runs this script at all.
  const KEY = 'marsadSiteBackoff';
  const load = () => { try { const v = JSON.parse(sessionStorage.getItem(KEY) || '{}'); return { reloads: Math.min(Number(v.reloads) || 0, 4), lastReload: Number(v.lastReload) || 0 }; } catch { return { reloads: 0, lastReload: 0 }; } };
  const save = v => { try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch {} };
  let pushes = 0, nextPushAt = 0, authExpired = false;
  const AUTH_RELOAD = 'marsadSiteAuthReloadAt';
  const lastAuthReload = () => { try { return Number(sessionStorage.getItem(AUTH_RELOAD)) || 0; } catch { return 0; } };
  window.addEventListener('message', e => {
    if (e.source !== window || e.data?.__marsadSite !== 1) return;
    if (e.data.authExpired === true) { authExpired = true; return; }
    if (!Array.isArray(e.data.data?.orders)) return;
    authExpired = false;
    pushes = 0; nextPushAt = 0; save({ reloads: 0, lastReload: 0 });
  });
  setInterval(() => {
    sendEvents();
    const now = Date.now(), quiet = now - seenAt;
    if (dispatching || now - assignedAt < 10000 || isEditing()) return;
    // A fresh page requests a new WordPress nonce while its login session is still valid.
    if (authExpired && now - lastAuthReload() >= 5 * 60000) {
      try { sessionStorage.setItem(AUTH_RELOAD, String(now)); } catch {}
      save({ reloads: 1, lastReload: now });
      location.reload();
      return;
    }
    if (quiet < 25000) return;
    const st = load(), gap = Math.min(120000 * 2 ** st.reloads, 30 * 60000);
    if (quiet > gap && now - st.lastReload > gap) { save({ reloads: st.reloads + 1, lastReload: now }); location.reload(); return; }
    if (now < nextPushAt) return;
    const btn = [...document.querySelectorAll('button[data-action="refresh"]')].find(b => !b.disabled);
    if (btn) { pushes++; nextPushAt = now + Math.min(25000 * 2 ** pushes, 300000); btn.click(); }
  }, 5000);
})();
