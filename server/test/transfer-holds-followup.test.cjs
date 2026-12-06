'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {start} = require('./helpers.cjs');
const {cairoToUtc} = require('../src/time.js');
const {deliveryAddress} = require('../src/delivery-fields.js');

test('a central correction is only a request until the fresh website snapshot confirms the branch; prepared mismatches remain held', async () => {
  const at=cairoToUtc(2026,11,25,16,0,0), day='2026-11-25';
  const t=await start({at});
  try {
    const admin=await t.admin();
    await t.employee(admin,{name:'Fixture employee',code:'E1',pin:'1111'});
    const s=(await t.call('POST','/api/transfer/login',{body:{pin:'1111'}})).body.token;
    const token=(await admin('POST','/api/talabat/token')).body.token;
    const order=(id,extra={})=>({id,number:String(id),status:'app-new',stage:0,fulfillment:'delivery',createdAt:Math.floor(at/1000)-60,
      branchAssignedAt:Math.floor(at/1000)-45, branchId:'nasr-city',branchName:'مدينة نصر', paymentMethod:'كاش',
      total:200,financial:{due:200,onlinePaid:0,rows:[]},items:[{name:'ورق عنب',quantity:1,total:200}],customer:{name:'عميل تجريبي',phone:'01000000001',address:'التجمع الأول، شارع تجريبي عمارة ٥'},...extra});
    const push=orders=>t.call('POST','/api/site/panel',{headers:{'x-talabat-token':token},body:{board:'central',orders}});
    const read=async()=> (await t.call('GET','/api/transfer/queue?day='+day,{headers:{'x-transfer-session':s}})).body.orders;
    let r=await push([order(87001),order(87002,{stage:2,status:'app-ready'})]);
    assert.equal(r.status,200);
    assert.deepEqual(r.body.assign,[{orderId:87001,branchId:'tagamoa-cloud',change:true}]);
    let rows=await read();
    assert.deepEqual(rows.map(o=>[o.ref,o.apexBranch,o.branchRule]).sort(),[['87001',2,1],['87002',2,1]]);
    t.advance(8000);
    r=await push([order(87001,{branchId:'tagamoa-cloud',branchName:'التجمع'}),order(87002,{stage:2,status:'app-ready'})]);
    assert.deepEqual(r.body.assign,[]);
    rows=await read();
    assert.deepEqual(rows.map(o=>[o.ref,o.apexBranch,o.branchRule]).sort(),[['87001',1,undefined],['87002',2,1]]);
    assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM transfer_jobs').get().n,0);
  } finally { await t.close(); }
});

test('equivalent floor spellings do not conflict; different floors or flats still do',()=>{
  for (const [word,n] of [['التاسع','9'],['الرابع','4'],['الخامس','٥'],['التاني','٢'],['السادس','٦']]) {
    const a=deliveryAddress('شارع تجريبي، عمارة ٥، الدور: '+word+'، الدور: '+n);
    assert.equal(a.conflict,undefined,a.conflictText);
  }
  assert.equal(deliveryAddress('شارع تجريبي، عمارة ٥، الدور: 8، الدور: 9').conflict,true);
  assert.equal(deliveryAddress('شارع تجريبي، عمارة ٥، الشقة: 303address، الشقة: 303').conflict,true);
});

test('explicit basmati liver wording keeps its code, distinct from white liver, plain and nut basmati',()=>{
  const {riceItemNo} = require('../src/items.js');
  for (const x of ['أرز بسمتي مع كبدة','أرز بسمتي مع الكبدة','أرز بسمتي بالكبدة','Basmati Rice with Liver']) assert.equal(riceItemNo(x),'0103013',x);
  assert.equal(riceItemNo('أرز أبيض بالكبدة'),'0103009');
  for (const x of ['أرز بسمتي','أرز بسمتي بالمكسرات']) assert.equal(riceItemNo(x),null,x);
});

test('partial online payment only collects the balance as cash when the source confirms it', async () => {
  const at=cairoToUtc(2026,11,25,16,0,0), day='2026-11-25';
  const t=await start({at});
  try {
    const admin=await t.admin(), raw=t.app.db.raw;
    const token=(await admin('POST','/api/talabat/token')).body.token;
    const o=(id,financial,paymentMethod='Visa / Card')=>({id,number:String(id),stage:1,status:'app-preparing',fulfillment:'delivery',
      createdAt:Math.floor(at/1000)-60,branchId:'nasr-city',branchName:'مدينة نصر',total:200,paymentMethod,financial:{rows:[],...financial},customer:{address:'شارع تجريبي عمارة 5'},items:[]});
    const rr=await t.call('POST','/api/site/panel',{headers:{'x-talabat-token':token},body:{board:'central',orders:[
      o(88101,{due:100,dueLabel:'متبقي للدفع أونلاين',onlinePaid:100}),
      o(88102,{due:100,dueLabel:'المطلوب تحصيله',onlinePaid:100}),
      o(88103,{due:100,onlinePaid:100}),
      o(88104,{dueLabel:'تم الدفع بالكامل',onlinePaid:200}),
      o(88105,{onlinePaid:150}),
      o(88106,{due:0,onlinePaid:200}),
      o(88107,{due:200,dueLabel:'المطلوب تحصيله',onlinePaid:0},''),
    ]}});
    assert.equal(rr.status,200);
    const methods=raw.prepare("SELECT ref,data FROM match_profiles WHERE source='site' ORDER BY ref").all().map(r=>JSON.parse(r.data).payment.method);
    assert.deepEqual(methods,['online-unpaid','mixed','unknown','online','unknown','online','cod']);
  } finally {await t.close();}
});

test('central reroute never requests moving an order with a confirmed Apex source reference',async()=>{
  const at=cairoToUtc(2026,11,25,16,0,0),day='2026-11-25';
  const t=await start({at});
  try {
    const admin=await t.admin(), raw=t.app.db.raw;
    const token=(await admin('POST','/api/talabat/token')).body.token;
    raw.prepare('INSERT INTO orders_days(day,data,received_at) VALUES(?,?,?)').run(day,JSON.stringify({
      online:[{kind:'الموقع',no:'99200',sourceRefs:{site:{orderId:'88001'}}},{kind:'الموقع',no:'88002',sn:88002}]}),at);
    const o=id=>({id,stage:1,status:'app-preparing',fulfillment:'delivery',createdAt:Math.floor(at/1000)-60,
      branchId:'nasr-city',branchName:'مدينة نصر',total:200,paymentMethod:'كاش',financial:{rows:[],due:200},customer:{address:'التجمع الأول، عمارة ٥'},items:[]});
    const r=await t.call('POST','/api/site/panel',{headers:{'x-talabat-token':token},body:{board:'central',orders:[o(88001),o(88002)]}});
    assert.equal(r.status,200);
    assert.deepEqual(r.body.assign,[{orderId:88002,branchId:'tagamoa-cloud',change:true}]);
    // load: the day's snapshot is read once a minute, not on every push — the Apex row going away between two pushes is not seen inside the minute
    raw.prepare('DELETE FROM orders_days WHERE day = ?').run(day);
    const again=await t.call('POST','/api/site/panel',{headers:{'x-talabat-token':token},body:{board:'central',orders:[o(88001),o(88002)]}});
    assert.deepEqual(again.body.assign,[{orderId:88002,branchId:'tagamoa-cloud',change:true}]);
  } finally {await t.close();}
});

test('writer excludes mode-mismatched and cancelled resumes without losing their reconciliation state', async () => {
  const at=cairoToUtc(2026,11,25,16,0,0), day='2026-11-25';
  const t=await start({at});
  try {
    const admin=await t.admin(), raw=t.app.db.raw, token=(await admin('POST','/api/apex-writer',{action:'token'})).body.token;
    assert.equal((await admin('POST','/api/apex-writer',{action:'mode',mode:'live',confirm:'LIVE'})).status,200);
    const w=(path,body={})=>t.call('POST','/api/apex-writer/'+path,{body,headers:{'x-apex-writer':token}});
    const add=raw.prepare('INSERT INTO talabat_orders (id,day,status,first_seen,updated_at) VALUES (?,?,?,?,?)');
    const job=raw.prepare("INSERT INTO transfer_jobs(source,ref,day,state,employee_name,at,payload) VALUES ('talabat',?,?,?,'المرصد آلي',?,?)");
    for(const [ref,status,mode,state,offset] of [['92001','ACCEPTED','test','auto_sending',-30000],['92002','CANCELLED','live','auto_sending',-20000],['92003','ACCEPTED','live','auto_pending',-5000]]) {
      add.run(ref,day,status,at,at);job.run(ref,day,state,at+offset,JSON.stringify({source:'talabat',ref,db:mode}));
    }
    const got=await w('next');
    assert.deepEqual([got.body.mode,got.body.job.ref,got.body.job.db],['live','92003','live']);
    const wrong=await w('result',{source:'talabat',ref:'92001',db:'live',ok:true,orderNo:777});
    assert.equal(wrong.status,409);
    for(const ref of ['92001','92002']) assert.equal(raw.prepare('SELECT state FROM transfer_jobs WHERE ref=?').get(ref).state,'auto_sending');
  } finally {await t.close();}
});

test('already queued orders do not hide an older unread card',async()=>{
  const at=cairoToUtc(2026,11,25,16,0,0),day='2026-11-25';
  const t=await start({at});
  try {
    const admin=await t.admin(), raw=t.app.db.raw, token=(await admin('POST','/api/apex-writer',{action:'token'})).body.token;
    const add=raw.prepare('INSERT INTO talabat_orders (id,day,status,first_seen,updated_at) VALUES (?,?,?,?,?)');
    const prof=raw.prepare("INSERT INTO match_profiles(source,ref,data) VALUES ('talabat',?,?)");
    const job=raw.prepare("INSERT INTO transfer_jobs(source,ref,day,state,employee_name,at,payload) VALUES ('talabat',?,?,'auto_pending','المرصد آلي',?,'{}')");
    for(let i=0;i<55;i++){
      const id=String(95000+i);add.run(id,day,'ACCEPTED',at,at);prof.run(id,JSON.stringify({phone:'01000000001'}));if(i)job.run(id,day,at);
    }
    const q=await t.call('POST','/api/apex-writer/customer-notes/pending',{body:{},headers:{'x-apex-writer':token}});
    assert.equal(q.status,200); assert.deepEqual(q.body.pending.map(x=>x.ref),['95000']);
  }finally{await t.close();}
});
