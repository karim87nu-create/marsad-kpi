'use strict';
// Karim 12-24 «القبول مش شغال احنا الي بنقبل»: the order's window as Talabat really shows it (sample of 10 December, button names from the live page).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), { JSDOM } = require('jsdom');
const src = fs.readFileSync(path.join(__dirname, '../../extension-3/talabat-monitor.js'), 'utf8');
const code = src.slice(src.indexOf('    const uiSent = {}'), src.indexOf('    const drawer = () =>')), ACTION = /const ACTION = .*/.exec(src)[0];
const ID = '394482247012816640', OTHER = '394482280328077824', STORE = 'الدهان، التجمع الخامس - البنفسج 9,10,11,12';
const drawer = (time, says = 60) => `<div data-testid="side-drawer-layout-content"><div data-testid="order-details-header"><button>close</button></div><h3 data-testid="new-order-short-code">#3771</h3><div data-testid="prep-time">${time}</div><div data-testid="side-drawer-footer"><div data-testid="accept-order-button"><button data-testid="base-accept-order-button">Deliver in ${says} mins 1 عنصر</button></div></div></div>`;
async function run({ open, time, says, state = 'NEW', extra = '', late }) {
  const dom = new JSDOM('<main><article><p>#3771</p><p id="no">' + ID + '</p></article><article><p>#3772</p><p>' + OTHER + '</p></article></main><div id="side"></div>' + extra, { runScripts: 'outside-only' }), w = dom.window, d = w.document, log = [];
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get() { const k = n => n.nodeType === 3 ? n.data : [...n.childNodes].map(k).join('\n'); return k(this); } });
  w.__o = [{ externalId: OTHER, shortCode: '3772', vendorName: STORE, state: 'ACCEPTED' }, { externalId: ID, shortCode: '3771', vendorName: STORE, state }];
  const wire = () => { const b = d.querySelector('[data-testid="base-accept-order-button"]');
    b.onclick = () => { log.push('accept ' + /\d+/.exec(b.textContent)[0]); w.__o[1].state = 'ACCEPTED'; };
    const chips = () => { for (const c of d.querySelectorAll('.chip')) c.onclick = () => { log.push('chip ' + c.textContent); b.textContent = 'Deliver in ' + c.textContent + ' mins 1 عنصر'; }; }; chips();
    if (late) d.querySelector('[data-testid="prep-time"]').onclick = () => { d.querySelector('[data-testid="prep-time"]').onclick = null; d.querySelector('[data-testid="prep-time"]').innerHTML += late; chips(); }; };
  const closing = () => { d.querySelector('[data-testid="order-details-header"] button').onclick = () => { log.push('close'); d.getElementById('side').innerHTML = ''; }; };
  const show = () => { d.getElementById('side').innerHTML = drawer(time, says); wire(); closing(); };
  if (open) show(); else d.getElementById('no').onclick = () => { log.push('open'); show(); };
  const go = () => w.eval('(async()=>{const sleep=()=>Promise.resolve();const T=id=>document.querySelector(\'[data-testid="\'+id+\'"]\');const tried=window.__t||(window.__t=new Map());const bg=async()=>({});const controlsOf=()=>[];const stateOrders=()=>__o;' + ACTION + ';' + code + ';return acceptFromCard(__o,{' + JSON.stringify(STORE) + ':70})})()');
  const r = await go(); dom.window.close(); return { r, log };
}
const chips = [60, 65, 70].map(n => '<div class="chip">' + n + '</div>').join('');
test('a waiting order is opened by its number, its time chosen and accepted', async () => {
  const { r, log } = await run({ open: false, time: chips }); assert.equal(r.ok, true, r.note); assert.deepEqual(log, ['open', 'chip 70', 'accept 70', 'close']);
});
test('the button already says the branch time: accepted as it is', async () => {
  const { r, log } = await run({ open: true, time: '<p>70 min</p>', says: 70 }); assert.equal(r.ok, true); assert.deepEqual(log, ['accept 70']);
});
test('the choices open when the time is pressed', async () => {
  const { r, log } = await run({ open: true, time: '<p>60 min</p>', late: '<div data-testid="time-picker">' + chips + '</div>' }); assert.equal(r.ok, true, r.note); assert.deepEqual(log, ['chip 70', 'accept 70']);
});
test('never accepted on another time, never opened over someone\'s window, never an order already accepted', async () => {
  const shut = await run({ open: false, time: '<p>60 min</p>' }); assert.equal(shut.r.ok, false); assert.deepEqual(shut.log, ['open', 'close']);
  for (const state of ['PLACED', 'RECEIVED', 'PENDING_ACCEPTANCE']) { const x = await run({ open: false, time: chips, state }); assert.equal(x.r.ok, true, state); }
  const none = await run({ open: true, time: '<p>60 min</p>' }); assert.equal(none.r.ok, false); assert.deepEqual(none.log, []);
  const busy = await run({ open: false, time: chips, extra: '<div role="dialog">x</div>' }); assert.equal(busy.r, null); assert.deepEqual(busy.log, []);
  for (const state of ['ACCEPTED', 'PREORDER_ACCEPTED', 'READY_FOR_PICKUP', 'CANCELLED']) { const x = await run({ open: false, time: chips, state }); assert.equal(x.r, null); assert.deepEqual(x.log, [], state); }
});
