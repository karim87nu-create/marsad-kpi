'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');
const { cairoToUtc } = require('../src/time.js');

// Karim 11-16 «وقف الأصناف … على طلبات وموجوده علي ابيكس أو العكس … والموقع»: the three side by side, differences told.
test('stopped dishes: Apex vs Talabat vs the website, a difference told once after 15 minutes', async () => {
  const site = [{ id: 501, name: 'فتة لحمة', stock_status: 'instock' }, { id: 502, name: 'Feast Platter', stock_status: 'outofstock' }];
  const puts = [];
  const t = await start({ at: cairoToUtc(2026, 11, 16, 14, 0, 0), config: { siteFetch: async (url, o) => {
    if (o?.method === 'PUT') { const b = JSON.parse(o.body); puts.push([url, b]); return new Response(JSON.stringify({ id: 501, name: 'فتة لحمة', stock_status: b.stock_status }), { status: 200 }); }
    if (/\/products\?/.test(url)) return new Response(JSON.stringify(/page=1/.test(url) ? site : []), { status: 200 });
    return new Response('[]', { status: 200 });
  } } });
  try {
    const admin = await t.admin();
    const okey = (await admin('POST', '/api/orders/token')).body.token;
    await admin('POST', '/api/site/config', { url: 'https://eldahan.com.eg', key: 'ck_x', secret: 'cs_x' }).catch(() => {});
    // Talabat (the extension's menu page): «Hakawi Grills Feast Platter» stopped in Tagamoa.
    await admin('POST', '/api/talabat/token').catch(() => {});
    t.app.db.raw.prepare("INSERT INTO settings (key, value) VALUES ('talabat_stock_actual', ?)").run(JSON.stringify({
      'HF_EG;760858': { at: t.clock.now, unavailable: ['3114762219'] }, 'HF_EG;608556': { at: t.clock.now, unavailable: [] }, 'HF_EG;802223': { at: t.clock.now, unavailable: [] } }));
    // Apex: «Feast Platter» (0111006) stopped in Nasr City only; nothing in Tagamoa.
    const push = () => t.call('POST', '/api/apex-stock', { headers: { 'x-orders-token': okey }, body: { stopped: [{ branch: 2, item: '0111006', status: 1, reason: 1, name: 'فيست بلاتر' }], recent: [{ branch: 2, item: '0111006', at: '2026-11-16T13:50:00+02:00', user: 'MARSAD' }] } });
    assert.equal((await t.call('POST', '/api/apex-stock', { body: {} })).status, 401);
    assert.equal((await push()).status, 200);
    const c = (await admin('GET', '/api/stock/compare')).body;
    const tag = c.branches.find(b => b.branch === 1), nasr = c.branches.find(b => b.branch === 2);
    assert.deepEqual(tag.diffs.map(d => [d.dish, d.side]), [['Hakawi Grills Feast Platter', 'talabatOnly']]);
    assert.deepEqual(nasr.diffs.map(d => [d.dish, d.side]), [['Feast Platter', 'apexOnly']]);
    assert.equal(c.recent[0].user, 'MARSAD');
    // Told after 15 minutes, once, to the branch and the online group.
    const told = () => t.app.db.raw.prepare("SELECT target, branch, text FROM telegram_log WHERE kind = 'stockMismatch'").all();
    assert.equal(told().length, 0, 'not at once');
    t.advance(16 * 60000);
    t.app.db.raw.prepare("UPDATE settings SET value = ? WHERE key = 'talabat_stock_actual'").run(JSON.stringify({
      'HF_EG;760858': { at: t.clock.now, unavailable: ['3114762219'] }, 'HF_EG;608556': { at: t.clock.now, unavailable: [] }, 'HF_EG;802223': { at: t.clock.now, unavailable: [] } }));
    await push(); await push();
    const rows = told();
    // 12-26: one message, the online group only, never a branch's group.
    assert.equal(rows.length, 1, JSON.stringify(rows));
    assert.equal(rows[0].target, 'online'); assert.equal(rows[0].branch, null);
    assert.match(rows[0].text, /مدينة نصر — واقف على Apex وشغال على طلبات \(1\):\nFeast Platter/);
    assert.match(rows[0].text, /التجمع — واقف على طلبات وشغال على Apex \(1\):\nHakawi Grills Feast Platter/);
    const read = un => t.app.db.raw.prepare("UPDATE settings SET value = ? WHERE key = 'talabat_stock_actual'").run(JSON.stringify(Object.fromEntries(Object.entries(un).map(([k, v]) => [k, { at: t.clock.now, unavailable: v }]))));
    const all = (tag, nasr = [], mad = []) => ({ 'HF_EG;760858': tag, 'HF_EG;608556': nasr, 'HF_EG;802223': mad });
    // The next day, the same differences: nothing; also after hours without a reading.
    t.advance(5 * 3600000); await push(); t.advance(19 * 3600000); read(all(['3114762219'])); await push(); t.advance(20 * 60000); read(all(['3114762219'])); await push();
    assert.equal(told().length, 1, 'what lasts is not told again');
    // Many new ones at once: still one message.
    const { TALABAT_PRODUCTS } = await import('../src/menu-seed.js'), { knownNos } = await import('../src/items.js');
    const many = TALABAT_PRODUCTS.filter(p => knownNos(p[1]).length).slice(0, 30).map(p => String(p[0]));
    read(all(['3114762219'], many, many)); await push(); t.advance(16 * 60000); read(all(['3114762219'], many, many)); await push(); await push();
    assert.equal(told().length, 2); assert.ok(told()[1].text.length < 3500 && /كمان/.test(told()[1].text));
    // The website buttons are off until admin turns them on.
    const later = await t.admin();   // the first sign-in ended with the day
    assert.equal((await later('POST', '/api/stock/site', { id: 501, stop: true })).status, 409);
    await later('POST', '/api/talabat/stock-config', { action: 'apply', talabat: false, apex: false, site: true });
    assert.equal((await later('GET', '/api/talabat/stock-config')).body.apply.site, true);
  } finally { await t.close(); }
});

test('stopped dishes: a dish stopped on Apex in every branch and still on sale on the website', () => {
  return import('../src/stock.js').then(({ compare }) => {
    const now = Date.now();
    const apex = { at: now, stopped: [1, 2, 3].map(b => ({ branch: b, item: '0105001', status: 1, name: 'فتة لحمة' })) };
    const r = compare({ apex, talabat: {}, site: { at: now, products: [{ id: 501, name: 'فتة لحمه', stock: 'instock' }, { id: 502, name: 'كشري', stock: 'outofstock' }] } }, now);
    assert.deepEqual(r.site.diffs.map(d => [d.siteId, d.side]), [[501, 'siteOn']]);
    assert.deepEqual(r.site.outOfStock.map(p => p.name), ['كشري']);
    // Stopped in two branches only: the website keeps it.
    const r2 = compare({ apex: { at: now, stopped: apex.stopped.slice(0, 2) }, talabat: {}, site: { at: now, products: [{ id: 501, name: 'فتة لحمة', stock: 'instock' }] } }, now);
    assert.equal(r2.site.diffs.length, 0);
  });
});

test('12-26: what the old way already told is not told again after the update', async () => {
  const t = await start({ at: cairoToUtc(2026, 12, 26, 12, 0, 0) });
  try {
    const admin = await t.admin(), okey = (await admin('POST', '/api/orders/token')).body.token, raw = t.app.db.raw;
    raw.prepare("INSERT INTO telegram_log (key, kind, text, created_at, target) VALUES ('stock:2026-12-26:1|t:3114762219:online', 'stockMismatch', 'x', ?, 'online')").run(t.clock.now - 60000);
    const push = () => { raw.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('talabat_stock_actual', ?)").run(JSON.stringify({ 'HF_EG;760858': { at: t.clock.now, unavailable: ['3114762219'] } })); return t.call('POST', '/api/apex-stock', { headers: { 'x-orders-token': okey }, body: { stopped: [] } }); };
    await push(); t.advance(16 * 60000); await push();
    assert.equal(raw.prepare("SELECT COUNT(*) n FROM telegram_log WHERE key LIKE 'stockAll:%'").get().n, 0);
  } finally { await t.close(); }
});
