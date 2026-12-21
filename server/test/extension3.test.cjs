'use strict';
// Runs the new connector (extension-3: background + Arabicss page scripts) against this server.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { start } = require('./helpers.cjs');

let JSDOM, VirtualConsole;
try { ({ JSDOM, VirtualConsole } = require('jsdom')); } catch {}
const EXT = path.join(__dirname, '..', '..', 'extension-3');
const settle = ms => new Promise(r => setTimeout(r, ms));

const PAGES = {
  mainLogin: ['/index.php', '<div class="login-form"><form method="post"><input name="input_user" type="text"><input name="input_pass" type="password"><button name="submit_login" type="submit">Login</button></form></div>'],
  signedIn: ['/index.php', '<div id="issabel_framework_module_id"></div><a href="?logout=yes">Logout</a>'],
  agentLogin: ['/index.php?menu=agent_console', '<h1>Agent Console</h1><label>Callback Extension</label><input type="text" name="ext"><input type="password" name="pass"><button>Log in</button>'],
  console: ['/index.php?menu=agent_console', '<div id="issabel-callcenter-titulo-consola">Agent Console - SIP/101</div><div id="issabel-callcenter-cronometro">00:00:00</div><select id="break_select"><option value="2">Break</option></select><button id="btn_togglebreak">Break</button>'],
};

// The break part needs operating hours (9am–3am Cairo): outside them the whole test runs on a clock moved to 12:00 Cairo,
// and the server's Date header (which the connector syncs to) follows that clock.
function middayShift() {
  const { cairoParts, cairoToUtc } = require('../src/time.js');
  const p = cairoParts(Date.now());
  return p.hour >= 10 && p.hour < 22 ? 0 : cairoToUtc(p.year, p.month, p.day, 12, 0, 0) - Date.now();
}

async function harness(t, shift = 0, wrap = null, switchTo = null) {
  const read = f => fs.readFileSync(path.join(EXT, f), 'utf8').replace("API: 'https://marsad-v2.karim87nu.chatgpt.site'", "API: '" + t.base + "'");
  const store = {}, listeners = [], pageListeners = [];
  let current = '', w = null;
  const browser = {
    storage: { local: { get: async k => ({ [k]: structuredClone(store[k]) }), set: async o => { Object.assign(store, structuredClone(o)); } } },
    runtime: { onMessage: { addListener: f => listeners.push(f) }, onInstalled: { addListener: () => {} }, getURL: x => 'moz-extension://x/' + x },
    tabs: { query: async () => [{ id: 7 }], onRemoved: { addListener() {} }, sendMessage: async (id, m) => { for (const f of pageListeners) f(structuredClone(m)); }, create() {} },
    browserAction: { onClicked: { addListener() {} } }, notifications: { create: async () => {} },
  };
  const bg = { console, URL, URLSearchParams, AbortController, AbortSignal, setTimeout, clearTimeout, setInterval, performance, crypto: globalThis.crypto,
    Intl, Date, JSON, Math, Promise, Error, Number, String, Array, Object, Map, Set, structuredClone, DOMParser: class {}, browser,
    fetch: !shift ? fetch : async (...a) => { const r = await fetch(...a); const hd = new Headers(r.headers); hd.set('date', new Date(Date.now() + shift).toUTCString()); return new Response(r.body, { status: r.status, headers: hd }); } };
  bg.globalThis = bg;
  { const f = bg.fetch; bg.fetch = async (url, o) => /server\.json/.test(String(url)) ? (switchTo ? new Response(JSON.stringify({ api: switchTo }), { status: 200 }) : new Response('', { status: 404 })) : f(url, o); }
  if (wrap) bg.fetch = wrap(bg.fetch);
  vm.createContext(bg);
  for (const f of ['config.js', 'background.js']) vm.runInContext(read(f), bg, { filename: f });
  const toBackground = async m => { const sender = { tab: { id: 7 }, url: current }; for (const f of listeners) { const r = await f(structuredClone(m), sender); if (r !== undefined) return structuredClone(r); } };
  const es = { listeners: {} };
  async function open(name, { idle = true, callid = '1' } = {}) {
    w?.close(); pageListeners.length = 0;
    const [route, body] = PAGES[name];
    current = 'https://41.38.207.218' + route;
    const dom = new JSDOM('<!doctype html><html><head></head><body>' + body + '</body></html>', { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole(), url: current });
    w = dom.window;
    // The page's own messages, delivered a moment later — never to a window the test already closed (the timing failure seen 11-19).
    { const win = w; win.postMessage = (data, target) => { if (target === win.location.origin) setTimeout(() => { if (w === win && win.document) win.dispatchEvent(new win.MessageEvent('message', { data, origin: win.location.origin, source: win })); }, 0); }; }
    w.browser = { runtime: { sendMessage: toBackground, getURL: x => 'moz-extension://x/' + x, onMessage: { addListener: f => pageListeners.push(f) } } };
    es.listeners = {};
    w.EventSource = class { constructor(url) { this.url = url; this.readyState = 1; } addEventListener(type, fn) { (es.listeners[type] ||= []).push(fn); } close() { this.readyState = 2; } };
    if (name === 'console') { w.evtSource = new w.EventSource('index.php?menu=agent_console&action=checkStatus'); w.estadoCliente = { break_id: null, callid: idle ? null : callid, calltype: null, waitingcall: false, onhold: false }; }
    // Scripts appended by the content script run in the page.
    const append = w.Node.prototype.appendChild, run = n => { if (n.tagName === 'SCRIPT') { w.eval(read('hook.js')); n.onload?.(); return true; } return false; };
    w.document.head.append = function (...n) { if (!run(n[0])) return w.Element.prototype.append.apply(this, n); };
    void append;
    for (const f of ['config.js', 'agent.js']) w.eval(read(f));
    await settle(1500);
    return w;
  }
  const sse = record => { for (const f of es.listeners.message || []) f({ data: JSON.stringify(record) }); };
  return { open, sse, store, toBackground, get w() { return w; }, close: () => { pageListeners.length = 0; w?.close(); w = null; } };
}

test('extension 3: one password through the Arabicss logins, calls, breaks, messages, logout', { skip: !JSDOM && 'jsdom not installed' }, async () => {
  const shift = middayShift();
  const t = await start({ at: Date.now() + shift });
  Object.defineProperty(t.clock, 'now', { get: () => Date.now() + shift, set() {} });
  const h = await harness(t, shift);
  try {
    const admin = await t.admin();
    const emp = await t.employee(admin);
    const sessions = () => t.app.db.raw.prepare('SELECT * FROM employee_sessions ORDER BY id').all();
    const events = () => t.app.db.raw.prepare('SELECT event_type, state, phone, duration_seconds FROM events ORDER BY id').all();

    // Password on the Arabicss sign-in page, submitted with Enter (form submit).
    let w = await h.open('mainLogin');
    const gate = w.document.getElementById('marsad-gate');
    assert.ok(gate, 'gate shown');
    assert.equal(gate.querySelector('button.secondary'), null, 'no "continue without registering" button');
    gate.querySelector('input').value = '1234';
    gate.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await settle(1500);
    assert.equal(w.document.getElementById('marsad-gate'), null);
    assert.match(w.document.getElementById('marsad-box').textContent, /Ahmed/);

    await admin('POST', '/api/messages', { id: require('node:crypto').randomUUID(), title: 'تنبيه', message: 'اجتماع الساعة 3', recipients: 'all', hours: 4 });
    for (const page of ['signedIn', 'agentLogin']) {
      w = await h.open(page);
      assert.match(w.document.getElementById('marsad-box')?.textContent || '', /Ahmed/, 'still signed in on ' + page);
    }
    w = await h.open('console');
    await settle(2500);
    assert.equal(sessions().length, 1);
    assert.equal(sessions()[0].extension, '101');
    let live = (await admin('GET', '/api/live')).body.employees.find(p => p.employeeId === emp.id);
    assert.equal(live.state, 'ready');

    // Message shown once, acknowledged.
    await settle(500);
    const box = w.document.getElementById('marsad-messages');
    assert.match(box?.textContent || '', /اجتماع/);
    box.querySelector('button').click();
    await settle(800);
    assert.equal(w.document.getElementById('marsad-messages'), null);
    assert.ok(t.app.db.raw.prepare('SELECT acknowledged_at FROM message_recipients').get().acknowledged_at);

    // A call.
    w.estadoCliente.callid = '555';
    h.sse({ event: 'agentlinked', callid: '555', calltype: 'incoming', txt_contacto_telefono: '01001234567', queue: '2001' });
    await settle(2500);
    live = (await admin('GET', '/api/live')).body.employees.find(p => p.employeeId === emp.id);
    assert.equal(live.state, 'on_call');
    assert.equal(live.phone, '01001234567');
    w.estadoCliente.callid = null;
    h.sse({ event: 'agentunlinked', callid: '555' });
    await settle(2500);
    const day = require('../src/time.js').businessDay(Date.now() + shift);
    const d = (await admin('GET', '/api/day?date=' + day)).body;
    assert.equal(d.calls.length, 1);
    assert.equal(d.calls[0].complete, true);
    assert.equal(d.calls[0].phone, '01001234567');

    // A console reload (or a connector update) in the middle of a call keeps the call's exact start.
    w.estadoCliente.callid = '556';
    h.sse({ event: 'agentlinked', callid: '556', calltype: 'incoming', txt_contacto_telefono: '01009999999', queue: '2001' });
    await settle(3000);
    w = await h.open('console', { idle: false, callid: '556' });
    await settle(2500);
    w.estadoCliente.callid = null;
    h.sse({ event: 'agentunlinked', callid: '556' });
    await settle(2500);
    const after = events();
    assert.ok(!after.some(e => e.event_type === 'call_observed'), 'no observed call after reload: ' + after.map(e => e.event_type).join(','));
    const ended = after.filter(e => e.event_type === 'agentunlinked').pop();
    assert.ok(ended.duration_seconds >= 5, 'exact duration across the reload: ' + ended.duration_seconds);

    // Karim 12-05: every finished call gets a reason from the employee; the break waits until they all have one. A call is never blocked.
    await settle(2000);
    const sec = () => w.document.querySelector('#marsad-box [data-reasons]');
    assert.match(sec().textContent, /سجّل سبب المكالمة \(2 متبقية\)/, 'both finished calls wait for a reason: ' + sec().textContent);
    await settle(3500);                                      // break policy loads
    const held = [...w.document.querySelectorAll('#marsad-box [data-actions] button')].find(b => /بدء البريك/.test(b.textContent));
    assert.ok(!held || held.disabled, 'break button held while calls have no reason');
    assert.match(w.document.querySelector('[data-break-note]').textContent, /سجّل سبب المكالمات/);
    const pickReason = label => { const b = [...sec().querySelectorAll('button')].find(x => x.textContent === label); assert.ok(b, 'reason button ' + label); b.click(); };
    pickReason('أوردر تجمع'); await settle(2000);
    assert.match(sec().textContent, /سجّل سبب المكالمة/);
    pickReason('أوت زون (برة النطاق)'); await settle(500);
    const input = sec().querySelector('input'); assert.ok(input, 'the area is asked for');
    input.value = 'x'; [...sec().querySelectorAll('button')].find(x => x.textContent === 'حفظ').click(); await settle(500);
    assert.match(sec().textContent, /اكتب المنطقة/, 'a one-letter area is refused');
    sec().querySelector('input').value = 'اكتوبر'; [...sec().querySelectorAll('button')].find(x => x.textContent === 'حفظ').click(); await settle(2500);
    assert.match(sec().textContent, /آخر مكالمة اتسجلت: أوت زون/);
    const rows = t.app.db.raw.prepare('SELECT reason, branch, detail, source FROM call_reasons ORDER BY id').all();
    assert.deepEqual(rows.map(r => [r.reason, r.branch, r.detail, r.source]), [['أوردر', 'التجمع', null, 'live'], ['خارج نطاق التوصيل', null, 'اكتوبر', 'live']]);

    // Arabicss's own break button is held until the server gives a permission.
    let nativeClicks = 0;
    w.document.getElementById('btn_togglebreak').addEventListener('click', () => { nativeClicks++; });
    w.document.getElementById('btn_togglebreak').click();
    assert.equal(nativeClicks, 0, 'native break blocked without permission');
    await settle(5500);                                      // break policy loads
    const startBtn = [...w.document.querySelectorAll('#marsad-box [data-actions] button')].find(b => /بدء البريك/.test(b.textContent));
    assert.ok(startBtn, 'break button shown: ' + w.document.getElementById('marsad-box').textContent);
    startBtn.click();
    await settle(3000);
    assert.equal(nativeClicks, 1, 'native break opened with permission: ' + w.document.querySelector('[data-break-note]').textContent);
    const resume = [...w.document.querySelectorAll('#marsad-box [data-actions] button')].find(b => b.textContent === 'تأكيد بدء البريك');
    assert.ok(resume); resume.click(); await settle(1500); assert.equal(nativeClicks, 2, 'unused permission reopens native dialog');
    const cancel = [...w.document.querySelectorAll('#marsad-box [data-actions] button')].find(b => b.textContent === 'إلغاء السماح');
    assert.ok(cancel); cancel.click(); await settle(1500);
    assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM break_permissions WHERE used_at IS NOT NULL').get().n, 0, 'unused reservation never consumes a break');
    const retry = [...w.document.querySelectorAll('#marsad-box [data-actions] button')].find(b => b.textContent === 'بدء البريك');
    assert.ok(retry); retry.click(); await settle(1500); assert.equal(nativeClicks, 3, 'new permission after cancel');
    w.estadoCliente.break_id = '2';
    h.sse({ event: 'breakenter', break_id: '2' });
    await settle(2500);
    live = (await admin('GET', '/api/live')).body.employees.find(p => p.employeeId === emp.id);
    assert.equal(live.state, 'break');
    w.estadoCliente.break_id = null;
    h.sse({ event: 'breakexit' });
    await settle(2500);
    const types = events().map(e => e.event_type);
    assert.ok(types.includes('break_start') && types.includes('break_end'), types.join(','));
    assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM break_permissions WHERE used_at IS NOT NULL').get().n, 1);

    // Logging out of the extension ends the shift; the password is asked again.
    h.sse({ event: 'agentloggedout' });
    await settle(2500);
    assert.equal(sessions()[0].revoke_reason, 'extension_logout');
    assert.ok(w.document.getElementById('marsad-gate'), 'gate back after logout');
    // A tab Firefox restores with the old page state (browser closed and reopened) cannot bring the ended session back.
    const old = h.store.endedTokens?.[0];
    assert.ok(old, 'ended session remembered');
    assert.deepEqual(await h.toBackground({ type: 'REGISTER', token: old, identity: {} }), { ok: false, closed: true });
    assert.equal(h.store.outbox.length, 0, 'outbox empty');
    assert.deepEqual(h.store.rejected || [], []);
  } finally { h.close(); await t.close(); }
});

test('extension 3 collector: linked from the admin page, sends the day history and the live queue', { skip: !JSDOM && 'jsdom not installed' }, async () => {
  const http = require('node:http');
  const t = await start({ at: Date.now() });
  Object.defineProperty(t.clock, 'now', { get: () => Date.now(), set() {} });
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const reports = http.createServer(async (req, res) => {
    if (req.url.includes('get_inbound_calls_real_time')) return res.end('<tr>' + ['2001', '', 'Agent', '', '', '', '', '', '0:00:09', '0100', 'On Wait'].map(v => '<td>' + v + '</td>').join('') + '</tr>');
    const requested = new URLSearchParams(await new Promise(resolve => { let b = ''; req.on('data', c => b += c); req.on('end', () => resolve(b)); })).get('start_date');
    const parts = requested?.split('/'); const reportDate = parts ? parts[2] + '-' + parts[0] + '-' + parts[1] : date;
    const rows = [['2001', 'SIP/101', reportDate, '10:00:00', '10:02:00', '00:02:00', '00:00:04', '0111', 'Success', 'T']];
    res.end('<h6>1</h6><h5>All Inbound Calls</h5><table id="example23"><thead><tr>' + ['Queue', 'Agent', 'Call Date', 'Start Time', 'End Time', 'Duration', 'Wait Time', 'Caller ID', 'Status', 'Trunk', 'Recording'].map(v => '<th>' + v + '</th>').join('') + '</tr></thead><tbody>'
      + rows.map(r => '<tr>' + r.map(v => '<td>' + v + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
  });
  await new Promise(r => reports.listen(0, r));
  const root = 'http://127.0.0.1:' + reports.address().port + '/';
  try {
    const admin = await t.admin();
    const newRoot = '';   // this test is the old report path: the new site is not asked (its own test is below)
    const read = f => fs.readFileSync(path.join(EXT, f), 'utf8').replace("API: 'https://marsad-v2.karim87nu.chatgpt.site'", "API: '" + t.base + "'").replace(/SWITCH_URL: '[^']*'/, "SWITCH_URL: '" + t.base + "/no-switch.json'").replace("REPORTS_ROOT: 'https://41.38.207.218:11594/themes/arabicssReportsInclude/dark/'", "REPORTS_ROOT: '" + root + "'").replace(/IVR_ROOT: '[^']*'/, "IVR_ROOT: '" + (newRoot || '') + "'");
    const store = {}, listeners = [];
    const browser = { storage: { local: { get: async k => ({ [k]: structuredClone(store[k]) }), set: async o => { Object.assign(store, structuredClone(o)); } } },
      runtime: { onMessage: { addListener: f => listeners.push(f) }, onInstalled: { addListener: () => {} }, getURL: x => 'moz-extension://x/' + x },
      tabs: { query: async () => [], onRemoved: { addListener() {} }, sendMessage: async () => {} }, browserAction: { onClicked: { addListener() {} } }, notifications: { create: async () => {} } };
    const { JSDOM: J } = require('jsdom'), parser = new J('').window.DOMParser;
    const bg = { console, URL, URLSearchParams, AbortController, AbortSignal, setTimeout, clearTimeout, setInterval, performance, crypto: globalThis.crypto, Intl, Date, JSON, Math, Promise, Error, Number, String, Array, Object, Map, Set, structuredClone, DOMParser: parser, fetch, browser };
    bg.globalThis = bg; vm.createContext(bg);
    for (const f of ['config.js', 'background.js']) vm.runInContext(read(f), bg, { filename: f });
    const tok = (await admin('POST', '/api/history', { action: 'token' })).body;
    const send = async (m, url) => { for (const f of listeners) { const r = await f(m, { url }); if (r !== undefined) return r; } };
    assert.equal((await send({ type: 'COLLECTOR_LINK', ...tok }, 'https://karim87nu-create.github.io/marsad-kpi/v2/')).ok, true);
    for (let i = 0; i < 400; i++) { const status = await send({ type: 'COLLECTOR_STATUS' }, 'moz-extension://x/collector.html'); if (status.lastHistory && status.lastLive) break; await settle(100); }
    const h = (await admin('GET', '/api/history?date=' + require('../src/time.js').businessDay(Date.now()))).body;
    assert.equal(h.live.records.length, 1);
    assert.equal(h.live.stale, false);
    const status = await send({ type: 'COLLECTOR_STATUS' }, 'moz-extension://x/collector.html');
    assert.equal(status.linked, true, JSON.stringify(status));
    assert.ok(status.lastHistory, JSON.stringify(status));
    assert.ok(t.app.db.raw.prepare('SELECT COUNT(*) n FROM history_reports').get().n >= 1, 'an extra header cell does not drop the day');
    for (let i = 0; i < 700 && !t.app.db.raw.prepare("SELECT 1 FROM settings WHERE key = 'collector_status'").get(); i++) await settle(100);
    const reported = JSON.parse(t.app.db.raw.prepare("SELECT value FROM settings WHERE key = 'collector_status'").get().value);
    assert.equal(reported.historyError, null);
    assert.equal((await admin('GET', '/api/system')).body.collector.report.version, reported.version);
    // Another site cannot link a collector.
    await assert.rejects(send({ type: 'COLLECTOR_LINK', ...tok }, 'https://evil.example/'));
  } finally { reports.close(); await t.close(); }
});


test('extension 3 collector: the new Arabicss site is the main source (Karim 12-11); the old report is not asked', { skip: !JSDOM && 'jsdom not installed' }, async () => {
  const http = require('node:http');
  const t = await start({ at: Date.now() });
  Object.defineProperty(t.clock, 'now', { get: () => Date.now(), set() {} });
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  let oldHits = 0;
  const reports = http.createServer((req, res) => { oldHits++; res.statusCode = 500; res.end('old report must not be asked'); });
  const site = http.createServer((req, res) => {
    if (req.url.includes('livemon.php')) {
      const hms = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date());
      return res.end(JSON.stringify({ ok: true, time: date + ' ' + hms, agents: [{ ext: 2001, name: 'Agent-One' }], queues: { 7671: { waiting: 0 } }, calls: [{ state: 'Talking', dir: 'in', party: '0100', agent: '2001', queue: '7671', dur: 9 }] }));
    }
    const m = /from=(\d{4}-\d{2}-\d{2})/.exec(req.url), d = m ? m[1] : date;
    const rows = [{ id: '1', qnum: '7671', aid: '2001', aname: 'Agent-One', date: d, enterFull: d + ' 10:00:00', startFull: d + ' 10:00:04', endFull: d + ' 10:02:00', dur: 116, wait: 4, phone: '0111', status: 'answered' },
      { id: '2', qnum: '7671', aid: '', aname: '', date: d, enterFull: d + ' 11:00:00', startFull: '', endFull: d + ' 11:00:06', dur: null, wait: 6, phone: '0112', status: 'abandoned' }];
    res.end('<html><script>var ROWS = ' + JSON.stringify(rows) + ';</script></html>');
  });
  await new Promise(r => site.listen(0, r));
  await new Promise(r => reports.listen(0, r));
  const root = 'http://127.0.0.1:' + reports.address().port + '/', siteRoot = 'http://127.0.0.1:' + site.address().port + '/';
  try {
    const admin = await t.admin();
    const newRoot = siteRoot;
    const read = f => fs.readFileSync(path.join(EXT, f), 'utf8').replace("API: 'https://marsad-v2.karim87nu.chatgpt.site'", "API: '" + t.base + "'").replace(/SWITCH_URL: '[^']*'/, "SWITCH_URL: '" + t.base + "/no-switch.json'").replace("REPORTS_ROOT: 'https://41.38.207.218:11594/themes/arabicssReportsInclude/dark/'", "REPORTS_ROOT: '" + root + "'").replace(/IVR_ROOT: '[^']*'/, "IVR_ROOT: '" + (newRoot || '') + "'");
    const store = {}, listeners = [];
    const browser = { storage: { local: { get: async k => ({ [k]: structuredClone(store[k]) }), set: async o => { Object.assign(store, structuredClone(o)); } } },
      runtime: { onMessage: { addListener: f => listeners.push(f) }, onInstalled: { addListener: () => {} }, getURL: x => 'moz-extension://x/' + x },
      tabs: { query: async () => [], onRemoved: { addListener() {} }, sendMessage: async () => {} }, browserAction: { onClicked: { addListener() {} } }, notifications: { create: async () => {} } };
    const { JSDOM: J } = require('jsdom'), parser = new J('').window.DOMParser;
    const bg = { console, URL, URLSearchParams, AbortController, AbortSignal, setTimeout, clearTimeout, setInterval, performance, crypto: globalThis.crypto, Intl, Date, JSON, Math, Promise, Error, Number, String, Array, Object, Map, Set, structuredClone, DOMParser: parser, fetch, browser };
    bg.globalThis = bg; vm.createContext(bg);
    for (const f of ['config.js', 'background.js']) vm.runInContext(read(f), bg, { filename: f });
    const tok = (await admin('POST', '/api/history', { action: 'token' })).body;
    assert.ok(tok && tok.token && tok.refreshToken, 'the admin did not issue a collector token: ' + JSON.stringify(tok));
    const send = async (m, url) => { for (const f of listeners) { const r = await f(m, { url }); if (r !== undefined) return r; } };
    assert.equal((await send({ type: 'COLLECTOR_LINK', ...tok }, 'https://karim87nu-create.github.io/marsad-kpi/v2/')).ok, true);
    for (let i = 0; i < 400; i++) { const status = await send({ type: 'COLLECTOR_STATUS' }, 'moz-extension://x/collector.html'); if (status.lastHistory && status.lastLive) break; await settle(100); }
    // The status flags can come a moment before the server answers the day's read: wait for the live snapshot itself, and show the collector's state if it never comes.
    let h = null;
    for (let i = 0; i < 300; i++) { h = (await admin('GET', '/api/history?date=' + require('../src/time.js').businessDay(Date.now()))).body; if (h && h.live) break; await settle(100); }
    assert.ok(h && h.live, 'no live snapshot reached the server: ' + JSON.stringify(await send({ type: 'COLLECTOR_STATUS' }, 'moz-extension://x/collector.html')));
    assert.equal(h.live.records.length, 1);
    assert.equal(h.live.records[0][10], 'Live Call');
    assert.equal(h.live.records[0][2], 'Agent-One');
    assert.equal(h.live.stale, false);
    const status = await send({ type: 'COLLECTOR_STATUS' }, 'moz-extension://x/collector.html');
    assert.equal(status.linked, true, JSON.stringify(status));
    assert.ok(status.lastHistory, JSON.stringify(status));
    assert.ok(t.app.db.raw.prepare('SELECT COUNT(*) n FROM history_reports').get().n >= 1);
    assert.equal(oldHits, 0, 'the old report is not asked while the new site answers');
    // The business day (it starts at 09:00): between midnight and 09:00 it is yesterday's date, not the calendar date.
    let day = null;
    for (let i = 0; i < 100; i++) { day = (await admin('GET', '/api/history?date=' + require('../src/time.js').businessDay(Date.now()) + '&all=1')).body; if (day.records.length >= 2) break; await settle(100); }
    assert.deepEqual(day.records.map(r => r.status).sort(), ['Abandoned', 'Success']);
    for (let i = 0; i < 700 && !t.app.db.raw.prepare("SELECT 1 FROM settings WHERE key = 'collector_status'").get(); i++) await settle(100);
    const reported = JSON.parse(t.app.db.raw.prepare("SELECT value FROM settings WHERE key = 'collector_status'").get().value);
    assert.equal(reported.historyError, null);
    assert.equal((await admin('GET', '/api/system')).body.collector.report.version, reported.version);
    // Another site cannot link a collector.
    await assert.rejects(send({ type: 'COLLECTOR_LINK', ...tok }, 'https://evil.example/'));
  } finally { reports.close(); site.close(); await t.close(); }
});


// Karim 11-17 «مش عايزين خطأ يحصل والشغل يقف»: the server down must not lock Arabicss behind the password screen.
test('extension 3: the server down — no password screen; the shift starts when it answers', { skip: !JSDOM && 'jsdom not installed' }, async () => {
  const shift = middayShift();
  const t = await start({ at: Date.now() + shift });
  Object.defineProperty(t.clock, 'now', { get: () => Date.now() + shift, set() {} });
  let down = true;
  const h = await harness(t, shift, f => async (url, o) => down && /session\/start/.test(String(url)) ? new Response('{"error":"server_error"}', { status: 503 }) : f(url, o));
  try {
    const admin = await t.admin();
    await t.employee(admin);
    const w = await h.open('mainLogin');
    const gate = w.document.getElementById('marsad-gate');
    gate.querySelector('input').value = '1234';
    gate.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await settle(1500);
    assert.equal(w.document.getElementById('marsad-gate'), null, 'no password screen while the server is down');
    assert.match(w.document.getElementById('marsad-offline')?.textContent || '', /المرصد مش متاح/);
    assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM employee_sessions').get().n, 0);
    down = false;
    w.dispatchEvent(new w.Event('online'));
    await settle(1500);
    assert.equal(w.document.getElementById('marsad-offline'), null);
    assert.match(w.document.getElementById('marsad-box')?.textContent || '', /Ahmed/);
    assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM employee_sessions').get().n, 1);
    // A wrong password still gets nothing.
  } finally { h.close(); await t.close(); }
});

test('extension 3: a wrong password while the server answers — the screen stays', { skip: !JSDOM && 'jsdom not installed' }, async () => {
  const shift = middayShift();
  const t = await start({ at: Date.now() + shift });
  Object.defineProperty(t.clock, 'now', { get: () => Date.now() + shift, set() {} });
  const h = await harness(t, shift);
  try {
    const admin = await t.admin();
    await t.employee(admin);
    const w = await h.open('mainLogin');
    const gate = w.document.getElementById('marsad-gate');
    gate.querySelector('input').value = '9999';
    gate.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await settle(1500);
    assert.ok(w.document.getElementById('marsad-gate'), 'screen stays');
    assert.equal(w.document.getElementById('marsad-offline'), null);
  } finally { h.close(); await t.close(); }
});

// Karim 11-17 (the move to Cloudflare): every PC follows server.json, and only to a Marsad address.
test('extension 3: the server address follows server.json, only Marsad addresses', { skip: !JSDOM && 'jsdom not installed' }, async () => {
  for (const [to, want] of [['https://marsad.eldahan.workers.dev', 'https://marsad.eldahan.workers.dev'], ['https://evil.example.com', undefined], ['https://marsad.x.workers.dev/steal', undefined]]) {
    const t = await start();
    const h = await harness(t, 0, null, to);
    try { await settle(300); assert.equal(h.store.marsadApi, want, to); } finally { h.close(); await t.close(); }
  }
});
