'use strict';
// Karim 12-24 (Talabat #3848): «ساندويتش طرب كومبو» was written on Apex as «ساندوتش كفتة كومبو».
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('«Tarab Sandwich Combo» is Apex tarb combo, and no menu entry is another dish', async () => {
  const { itemRule } = await import('../src/transfer-rules.js'), { knownNos, SEED, otherDish, compareItems } = await import('../src/items.js');
  for (const n of ['Tarab Sandwich Combo', 'Tarb Sandwich Combo', 'ساندويتش طرب كومبو']) assert.equal(itemRule({ name: n }, 'talabat'), '0104024', n);
  assert.deepEqual(knownNos('Tarab Sandwich Combo', new Map([['tarab sandwich combo', new Map([['0104003', 9]])]])), ['0104024'], 'what was learned wrongly is dropped');
  assert.deepEqual(knownNos('Lamb Shank'), ['0105001']); assert.deepEqual(knownNos('Plain Fattah'), ['0103006']); assert.deepEqual(knownNos('Yogurt Salad'), ['0101010']);
  for (const [n, nos] of Object.entries(SEED)) for (const no of nos) assert.equal(otherDish(n, no), false, n + ' ' + no);
  assert.equal(otherDish('Lamb Kebab and Kofta', '0108009'), false); assert.equal(otherDish('Large mixed grill platter', '0109020'), false);
  assert.equal(compareItems([{ name: 'Tarab Sandwich Combo', qty: 2, price: 398 }], [{ no: '0104003', name: 'ساندوتش كفتة كومبو', qty: 2 }]).ok, false, 'the wrong dish is reported');
});

test('transfer page: a wrong dish learned from staff is not offered, and cannot be chosen', async () => {
  const time = Date.parse('2026-12-23T19:35:00Z'), t = await start({ at: time });
  try {
    const admin = await t.admin(); await t.employee(admin, { name: 'عبده', code: 'E1', pin: '1111' });
    const session = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const { token } = (await admin('POST', '/api/talabat/token')).body, id = '394211378080392704', store = 'الدهان، التجمع الخامس - البنفسج 9,10,11,12';
    await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { codes: [{ id, code: '3848', store }],
      orders: [{ id, store, status: 'ACCEPTED', placedAt: new Date(time).toISOString(), total: 782, detail: { subtotal: 774, items: [{ name: 'Tarab Sandwich Combo', nameShown: 'ساندويتش طرب كومبو', qty: 2, price: 398 }] } }] } });
    const headers = { 'x-transfer-session': session };
    const line = async () => (await t.call('GET', '/api/transfer/queue?day=2026-12-23', { headers })).body.orders.find(o => o.ref === id).items[0];
    t.advance(9000);
    const l = await line(); assert.deepEqual(l.apex.map(a => a.no), ['0104024']);
    const bad = await t.call('POST', '/api/transfer/selection', { headers, body: { source: 'talabat', ref: id, line: 0, choiceKey: l.choiceKey, itemNo: '0104003' } });
    assert.equal(bad.status, 409); assert.match(bad.body.error, /طبق تاني/);
  } finally { await t.close(); }
});

// Karim 12-24 «لازم تراجع كل الشغل وكل النقط»: the whole Talabat menu through the real transfer page, with each bread and each weight.
test('every Talabat sandwich follows the bread the customer chose, every weight its own item, every combo stays a combo', async () => {
  const { TALABAT_PRODUCTS, APEX_NAMES } = await import('../src/menu-seed.js'), { otherDish } = await import('../src/items.js');
  const time = Date.parse('2026-12-23T19:35:00Z'), t = await start({ at: time });
  try {
    const admin = await t.admin(); await t.employee(admin, { name: 'عبده', code: 'E1', pin: '1111' });
    const session = (await t.call('POST', '/api/transfer/login', { body: { pin: '1111' } })).body.token;
    const { token } = (await admin('POST', '/api/talabat/token')).body, store = 'الدهان، التجمع الخامس - البنفسج 9,10,11,12';
    const names = [...new Set(TALABAT_PRODUCTS.map(x => x[1]))], cases = [];
    for (const n of names) {
      if (/sandwich/i.test(n)) for (const b of /roll/i.test(n) ? ['رول', null] : ['بلدي', 'رول', 'عيش بلدي', null]) cases.push([n, b, 0]);
      else if (TALABAT_PRODUCTS.some(x => x[1] === n && /Grilled Meat|By Kilo/.test(x[2])) && !/steak/i.test(n)) for (const w of ['1 كيلو', 'نصف كيلو', 'ثلث كيلو', 'ربع كيلو']) cases.push([n, w, 300]);
      else cases.push([n, null, 0]);
    }
    const id = i => String(394211378080000000n + BigInt(i));
    for (let i = 0; i < cases.length; i += 40) {
      const part = cases.slice(i, i + 40);
      const r = await t.call('POST', '/api/talabat/push', { headers: { 'x-talabat-token': token }, body: { codes: part.map((_, k) => ({ id: id(i + k), code: String(4000 + i + k), store })),
        orders: part.map(([n, o, p], k) => ({ id: id(i + k), store, status: 'ACCEPTED', placedAt: new Date(time).toISOString(), total: 300, detail: { subtotal: 300, items: [{ name: n, qty: 1, price: 300, options: o ? [{ name: o, price: p }] : [], modifiers: o ? [o] : [] }] } })) } });
      assert.equal(r.status, 200);
    }
    t.advance(9000);
    const orders = new Map((await t.call('GET', '/api/transfer/queue?day=2026-12-23', { headers: { 'x-transfer-session': session } })).body.orders.map(o => [o.ref, o]));
    const wrong = [];
    cases.forEach(([n, o, p], i) => {
      const l = orders.get(id(i))?.items[0], nos = (l?.apex || []).map(a => a.no), nm = nos.map(x => APEX_NAMES[x]).join(' / ');
      const bad = why => wrong.push([n, o, nm, why].join(' | '));
      if (!nos.length) return bad('no item');
      if (nos.some(x => otherDish(n, x))) bad('other dish');
      if (/combo/i.test(n) !== /كومبو/.test(nm)) bad('combo');
      if (/sandwich/i.test(n) && !/combo/i.test(n) && /بلدي/.test(o || '') && (nos.length !== 1 || /ملفوف/.test(nm))) bad('baladi');
      if (/sandwich/i.test(n) && !/combo/i.test(n) && o === 'رول' && (nos.length !== 1 || !/ملفوف/.test(nm))) bad('roll');
      if (p) { const want = { '1 كيلو': /^(?:كيلو|ك )/, 'نصف كيلو': /^1\/2/, 'ثلث كيلو': /^1\/3/, 'ربع كيلو': /^1\/4/ }[o]; if (nos.length !== 1 || !want.test(nm)) bad('weight'); }
    });
    assert.deepEqual(wrong, []);
    assert.ok(cases.length > 200, String(cases.length));
  } finally { await t.close(); }
});

// The daily false «صنف مختلف» (real orders of 12-23: #946, #939, #931, #927, #945) and the real one (#3848).
test('the comparison of a Talabat order with Apex goes by the same confirmed rules, and still names a wrong dish', async () => {
  const { compareItems } = await import('../src/items.js');
  const T = (name, qty = 1, modifiers = []) => ({ name, qty, modifiers, modifierRead: true, modifierComplete: true }), A = (no, name, qty = 1) => ({ no, name, qty });
  const ok = (t, a) => assert.equal(compareItems(t, a).ok, true, JSON.stringify(compareItems(t, a)));
  ok([T('عرض وجبة كفته'), T('Pepsi Can')], [A('0116001', 'عرض وجبه كفتة طلبات'), A('0202001', 'بيبسى')]);
  ok([T('عرض الحواوشى'), T('White Rice', 2)], [A('111', 'عرض حواوشي طلبات'), A('0103007', 'ارز سادة', 2)]);
  ok([T('Stuffed Pigeon with Rice - Piece', 2, ['2× محشي مشكل']), T('Mixed Stuffed Vegetables')], [A('0107006', 'فرد حمام محشى', 2), A('0103004', 'محاشى مشكل', 2), A('0103004', 'محاشى مشكل')]);
  ok([T('Spaghetti Bolognese with minced meat', 1, ['بيبسي علب'])], [A('0103015', 'اسباجتي بلونيز'), A('0202001', 'بيبسى')]);
  ok([T('Small Mixed Grill Offer')], [A('0116002', 'عرض وجبة ميكس جريل صغير طلبات')]);
  // Real orders of 12-23 still marked «صنف مختلف» on 12-24: bottled water, a tomato-salad add-on, and add-ons counted per dish.
  const { perDish } = await import('../src/transfer.js');
  ok([{ ...T('Mineral water', 2), price: 40 }], [{ ...A('0202005', 'مياة صغيرة', 2), price: 8 }]);
  ok([T('Grape Leaves', 1, ['1× طماطم متبلة'])], [A('0110001', 'ورق عنب'), A('0101003', 'سلطة طماطم متبلة')]);
  ok(perDish([{ ...T('Half Shish Chicken', 2, ['1× أرز بالخلطة']), price: 600, options: [{ name: 'أرز بالخلطة', qty: 1, price: 50 }] }], 700), [A('0106003', 'نصف فرخة شيش', 2), A('0103011', 'ارز بالخلطة', 2)]);
  ok([{ ...T('White Rice', 2, ['1× طماطم متبلة']), options: [{ name: 'طماطم متبلة', qty: 1, price: 70 }] }], [A('0103007', 'ارز سادة', 2), { ...A('0101003', 'سلطة طماطم متبلة', 2), price: 31 }]);
  // The add-on written twice though the price is of one: still named.
  assert.equal(compareItems([{ ...T('White Rice', 2, ['1× طماطم متبلة']), options: [{ name: 'طماطم متبلة', qty: 1, price: 35 }] }], [A('0103007', 'ارز سادة', 2), { ...A('0101003', 'سلطة طماطم متبلة', 2), price: 31 }]).ok, false);
  const r = compareItems([T('Tarab Sandwich Combo', 2), T('Kebab Sandwich', 2, ['رول'])], [A('0104003', 'ساندوتش كفتة كومبو', 2), A('0104011', 'ساندوتش كباب ملفوف', 2)]);
  assert.equal(r.ok, false); assert.deepEqual(r.missingOnApex, ['2× Tarab Sandwich Combo']); assert.deepEqual(r.extraOnApex, ['2× ساندوتش كفتة كومبو']); assert.equal(r.uncertain, false);
});
