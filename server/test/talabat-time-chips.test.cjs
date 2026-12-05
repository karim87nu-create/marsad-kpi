const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom');
const src = fs.readFileSync(path.join(__dirname, '../../extension-3/talabat-monitor.js'), 'utf8');
const code = src.slice(src.indexOf('const deliveryLabel'), src.indexOf('async function pickMinutes'));
const page = `<div id="d"><div data-testid="time-picker"><button id="prev"></button><div><button>60</button><button>65</button><button>70</button></div><button id="next"></button></div>
<button data-testid="base-accept-order-button">Deliver in 60 mins items 4</button></div>`;
function run(html, minutes) {
  const dom = new JSDOM(html, { runScripts: 'outside-only' }), w = dom.window, d = w.document.getElementById('d');
  d.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { const n = /^\d+$/.test(b.textContent) ? b.textContent : null; if (n) w.document.querySelector('[data-testid="base-accept-order-button"]').textContent = 'Deliver in ' + n + ' mins items 4'; }));
  return w.eval('(async()=>{ const sleep=()=>Promise.resolve(); const txtOf=e=>(e.textContent||"").trim().replace(/\\s+/g," "); const minutesOf=v=>{const m=/^(\\d{1,3})$/.exec(v);return m?Number(m[1]):null};' + code + ';return pickChip(document.getElementById("d"), document.querySelector("[data-testid=time-picker]"), ' + minutes + ');})()');
}
test('talabat time chips: picks the branch minutes and checks the green button says the same', async () => {
  assert.equal((await run(page, 70)).ok, true);
  assert.equal((await run(page, 60)).ok, true);
});
test('talabat time chips: a time that is not offered presses nothing and says why', async () => {
  const r = await run(page, 90);
  assert.equal(r.ok, false); assert.match(r.note, /90/);
});
