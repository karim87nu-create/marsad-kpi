const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers.cjs');

test('Apex durable replay acknowledges only persisted batch, preserves snapshot/freshness and deduplicates restart', async () => {
  const t = await start();
  try {
    const admin = await t.admin(), token = (await admin('POST','/api/orders/token')).body.token;
    const push = body => t.call('POST','/api/orders/push',{headers:{'x-orders-token':token},body:{day:'2026-10-22',...body}});
    assert.equal((await push({replayAlerts:true,alerts:[]})).status,409);
    await push({generatedAt:new Date(t.clock.now).toISOString(),online:[{no:1,items:[]} ]});
    const snapshot = t.app.db.raw.prepare('SELECT * FROM orders_days').get();
    const freshness = t.app.db.raw.prepare("SELECT value FROM settings WHERE key='orders_last_push'").get().value;
    t.advance(60000);
    const alerts=Array.from({length:401},(_,i)=>({key:'pay:'+(i+1),kind:'ordersEntry',text:'fixture '+i,branch:'Test'}));
    const result = await push({replayAlerts:true,alerts});
    assert.equal(result.status,200);
    assert.equal(result.body.acknowledgedAlerts.length,400);
    await push({replayAlerts:true,alerts});
    assert.equal(t.app.db.raw.prepare("SELECT COUNT(*) n FROM telegram_log WHERE kind='ordersEntry'").get().n,400);
    assert.deepEqual(t.app.db.raw.prepare('SELECT * FROM orders_days').get(),snapshot);
    assert.equal(t.app.db.raw.prepare("SELECT value FROM settings WHERE key='orders_last_push'").get().value,freshness);
    await push({replayAlerts:true,alerts:alerts.slice(400)});
    assert.equal(t.app.db.raw.prepare("SELECT COUNT(*) n FROM telegram_log WHERE kind='ordersEntry'").get().n,401);
  } finally { await t.close(); }
});

test('Apex rejects old snapshots, preserves omitted baskets, accepts explicit empty baskets', async () => {
  const t = await start();
  try {
    const admin = await t.admin(), token = (await admin('POST','/api/orders/token')).body.token;
    const push = body => t.call('POST','/api/orders/push',{headers:{'x-orders-token':token},body:{day:'2026-10-22',...body}});
    const at = n => new Date(t.clock.now+n).toISOString();
    await push({generatedAt:at(0), online:[{no:1,items:[{name:'rice',qty:2,price:10}]}]});
    assert.equal((await push({generatedAt:at(-1000),online:[]})).body.ignored,'older_snapshot');
    await push({generatedAt:at(1000),online:[{no:1}]});
    const read = () => JSON.parse(t.app.db.raw.prepare('SELECT data FROM orders_days').get().data);
    assert.equal(read().online[0].items.length,1);
    await push({generatedAt:at(2000),online:[{no:1,items:[]}]});
    assert.deepEqual(read().online[0].items,[]);
    assert.equal((await push({online:[]})).body.ignored,'older_snapshot');
  } finally { await t.close(); }
});
