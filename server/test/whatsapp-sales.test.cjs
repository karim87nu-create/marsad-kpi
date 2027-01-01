'use strict';
// Karim 01-01: WhatsApp orders apart from the phone's, count and money, for the website's daily entry.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { JSDOM } = require('jsdom');
const { start } = require('./helpers.cjs'), { cairoToUtc } = require('../src/time.js');
const DAYS = require('./fixtures/report-days-2026-11-14.json');
const DAY = '2026-11-14';

test('WhatsApp money of a closed day: kept by branch, the day\'s report built again, and taken out of the phone', async () => {
  const t = await start({ at: cairoToUtc(2026, 11, 16, 12, 0) });
  try {
    t.app.db.raw.prepare('INSERT INTO orders_days (day, data, received_at) VALUES (?,?,?)').run(DAY, JSON.stringify(DAYS[DAY].full), t.clock.now);
    t.app.day = async d => DAYS[d] ? { history: { report: DAYS[d].report, queues: DAYS[d].queues } } : null;
    const admin = await t.admin(), token = (await admin('POST', '/api/orders/token')).body.token;
    const get = async () => (await admin('GET', `/api/reports/days?from=${DAY}&to=${DAY}`)).body.days;
    const before = await get();
    const send = (sources, k = token) => t.call('POST', '/api/orders/tags', { headers: { 'x-orders-token': k }, body: { day: DAY, sources } });
    assert.equal((await send([], 'wrong')).status, 401);
    const good = { whatsapp: 4, page: 1, whatsappSales: 1000.5, pageSales: 200, waNotes: 2 };
    assert.equal((await send([{ branch: 'مدينة نصر', sources: { whatsapp: -1 } }, { branch: 'مش موجود', sources: good }])).body.updated, 0);
    assert.equal((await send([{ branch: 'مدينة نصر', sources: good }])).body.updated, 1);
    assert.equal((await send([{ branch: 'مدينة نصر', sources: good }])).body.updated, 0, 'the same again changes nothing');
    const after = await get();
    assert.deepEqual(after[0].branches.find(b => b.name === 'مدينة نصر').sources, good);
    assert.deepEqual(after[0].calls, before[0].calls); assert.equal(after[0].sales, before[0].sales);
    const html = fs.readFileSync(path.join(__dirname, '../../sites/public/admin/index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    dom.window.eval(fs.readFileSync(path.join(__dirname, '../../sites/public/admin/exports.js'), 'utf8'));
    const doc = dom.window.document, h = (tag, p, ...kids) => { const e = Object.assign(doc.createElement(tag), p); e.append(...kids); return e; };
    const E = dom.window.MarsadExports({ api: async () => ({ days: after }), h, $: id => doc.getElementById(id), state: { day: DAY, to: DAY }, showError: e => { throw e; } });
    const b0 = E.siteEntry(before)[0], a0 = E.siteEntry(after)[0];
    assert.equal(a0.phone, b0.phone - 5); assert.equal(a0.wa, 4); assert.equal(a0.waSales, 1000.5);
    assert.equal(a0.phoneSales, Math.round((b0.phoneSales - 1200.5) * 100) / 100);
    const old = structuredClone(after); delete old[0].branches.find(b => b.name === 'مدينة نصر').sources.whatsappSales;
    assert.equal(E.siteEntry(old)[0].phoneSales, null, 'counted but no money yet: never shown as the phone\'s');
    await E.showSiteEntry();
    assert.equal(doc.querySelectorAll('#siteEntry tbody tr').length, 4);
    assert.match(doc.getElementById('siteEntry').textContent, /735/);
    dom.window.close();
  } finally { await t.close(); }
});
