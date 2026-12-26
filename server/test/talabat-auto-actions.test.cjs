'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { JSDOM } = require('jsdom');
const { start, DEVICE } = require('./helpers.cjs');
const src = readFileSync(join(__dirname, '../../extension-3/talabat-monitor.js'),'utf8');
const code = src.slice(src.indexOf('    const txtOf'), src.indexOf('    let lastDiag'));
const id = '4901234567', other = '4901234568', phone = '01000000001';
const store = 'El Dahan, Makram Ebeid', config = { 'الدهان سيتي ستار مول، مكرم عبيد': 65 };
const row = (id, state='NEW') => ({ externalId:id, vendorName:store, shortCode:'7512', state });
function fixture(html, live) {
  const d = new JSDOM(html, { runScripts:'outside-only' }), w = d.window;
  Object.defineProperty(w.HTMLElement.prototype, 'innerText', { get(){ return this.textContent; } });
  w.data = live;
  const f = w.eval('(()=>{ const stateOrders=()=>window.data,T=id=>document.querySelector(\'[data-testid="\'+id+\'"]\'),sleep=async()=>{},sendUi=()=>{},uiSent={},tried=new Map(),ACTION=/^accept$/i;'+code+
    ';return {acceptTimeFor,acceptFromCard,acceptNew,wayCardButton,pressOnTheWay,pickMinutes};})()');
  return { w, f, close:()=>w.close() };
}
const picker = '<div data-testid="time-picker"><button id="prev">‹</button><button id="sixty">60</button><button id="sixtyfive">65</button></div>';
const acceptCard = '<article><span>Order '+id+'</span>'+picker+'<button data-testid="base-accept-order-button" id="go">Deliver in 60 mins</button><button id="reject">Reject</button></article>';
const way = n => '<article><h2>Order '+n+'</h2><p>Phone '+phone+'</p><button data-testid="order-list-item-order-on-its-way-button">On the way</button></article>';

test('accepts the correct branch under English/Arabic aliases at the exact configured minutes after React replaces the button', async()=> {
  const x=fixture(acceptCard,[row(id)]);
  try {
    const doc=x.w.document; let clicked=0, rejects=0;
    assert.equal(x.f.acceptTimeFor(config,store),65);
    assert.equal(x.f.acceptTimeFor(config,'Other Cafe, Makram Ebeid'),null);
    assert.equal(x.f.acceptTimeFor({...config,[store]:40},store),null);
    doc.querySelector('#reject').onclick=()=>rejects++;
    doc.querySelector('#sixtyfive').onclick=()=>{
      const next=doc.querySelector('#go').cloneNode(true); next.textContent='Deliver in 65 mins';
      next.onclick=()=>{clicked++;x.w.data=[row(id,'ACCEPTED')];}; doc.querySelector('#go').replaceWith(next);
    };
    const out=await x.f.acceptFromCard(x.w.data,config);
    assert.equal(out.id,id);assert.equal(out.ok,true);assert.equal(clicked,1);assert.equal(rejects,0);
  }finally{x.close();}
});

test('a missing or unchanged time never clicks accept or reject',async()=>{
  const x=fixture(acceptCard,[row(id)]);
  try {
    const doc=x.w.document; let clicks=0;
    doc.querySelector('#go').onclick=doc.querySelector('#reject').onclick=()=>clicks++;
    assert.equal((await x.f.acceptFromCard(x.w.data,config)).ok,false);
    const r=await x.f.pickMinutes(doc.querySelector('article'),90);
    assert.equal(r.ok,false);assert.equal(clicks,0);
  }finally{x.close();}
});

test('dispatch finds a rendered card by its exact full ID with no hashtag and never another button',async()=>{
  const x=fixture(way(id)+way(other),[row(id,'PREPARING'),row(other,'PREPARING')]);
  try {
    const [a,b]=x.w.document.querySelectorAll('button'); const clicks=[];
    a.onclick=()=>{clicks.push(id);x.w.data=[row(id,'PICKED_UP'),row(other,'PREPARING')];};
    b.onclick=()=>clicks.push(other);
    const result=await x.f.pressOnTheWay(id,x.w.data,[]);
    assert.equal(result.ok,true); assert.deepEqual(clicks,[id]);
    assert.equal((await x.f.pressOnTheWay(id,x.w.data,[])).attempted,undefined);
    assert.equal((await x.f.pressOnTheWay('901234568',x.w.data,[])).attempted,undefined);
    assert.deepEqual(clicks,[id]);
  }finally{x.close();}
});

test('dispatch refuses to confirm an unrelated dialog and does not report success from clicking alone',async()=>{
  const x=fixture(way(id),[row(id,'PREPARING'),row(other,'PREPARING')]);
  try {
    let clicks=0;
    x.w.document.querySelector('button').onclick=()=>{
      x.w.document.body.insertAdjacentHTML('beforeend','<div role="dialog">Cancel order '+other+'?<button id="confirm">Confirm</button></div>');
      x.w.document.querySelector('#confirm').onclick=()=>clicks++;
    };
    const r=await x.f.pressOnTheWay(id,x.w.data,[]);
    assert.equal(r.ok,false);assert.equal(clicks,0);
  }finally{x.close();}
});

test('accept settings return without calling Apex; cancelled or unverified matches never dispatch', async()=>{
  const t=await start();
  try {
    const admin=await t.admin(), at=t.clock.now, day='2026-10-22';
    await admin('POST','/api/talabat/actions-config',{branches:{[store]:{accept:true,minutes:65,onTheWay:true}}});
    assert.equal((await admin('GET','/api/talabat/actions-config')).body.acceptReady,true);
    const get=mode=>t.call('GET','/api/talabat/actions'+(mode?'?mode='+mode:''),{headers:{'x-device-token':DEVICE}});
    let called=0;
    t.app.talabat.matchDay=async()=>{called++;throw Error('isolated match failure');};
    assert.deepEqual((await get('accept')).body.accept,config);
    assert.equal(called,0);
    const future = '4901234569', terminal = '4901234570', missing = '4901234571', out=new Date(at-1000).toISOString();
    const orders=[id,other,future,terminal,missing].map(z=>({id:z,store,status:z===terminal?'ON_THE_WAY':'PREPARING'}));
    for (const o of orders) t.app.db.raw.prepare('INSERT INTO talabat_orders (id,day,store,status,first_seen,updated_at) VALUES (?,?,?,?,1,1)').run(o.id,day,o.store,o.status);
    t.app.db.raw.prepare('INSERT INTO settings(key,value) VALUES (?,?)').run('talabat_live_now',JSON.stringify(Object.fromEntries(orders.map(o=>[o.id,at]))));
    const legacy=await get('');
    assert.equal(legacy.status,200);assert.deepEqual(legacy.body.accept,config);assert.deepEqual(legacy.body.onTheWay,[]);
    const yes={no:1,out}, cancelled={no:2,out,cancelled:true}, ahead={no:3,out:new Date(at+60000).toISOString()};
    t.app.talabat.matchDay=async()=>({rows:orders,matches:new Map([[id,yes],[other,cancelled],[future,ahead],[terminal,yes]])});
    const cmd=await get('onTheWay'); assert.equal(cmd.status,200);
    assert.deepEqual(cmd.body.onTheWay,[{id,code:null,out}]);
    assert.equal((await t.call('GET','/api/talabat/actions?mode=accept')).status,401);
  }finally{await t.close();}
});

// 24 December, the live portal: every press was «In delivery» on Talabat in the same minute, and all of them were written here as errors.
test('on the way: the page answers late, or the order leaves the live list; an order of another branch is no error', async()=>{
  const live18='394482247012816640', near='394482280328077824';
  for (const after of ['late','gone','stuck','switched']) {
    const x=fixture(way(live18)+way(near),[row(live18,'ACCEPTED'),row(near,'ACCEPTED')]);
    try {
      let reads=0, pressed=false;
      Object.defineProperty(x.w,'data',{get(){ if(pressed)reads++; const late=reads>12;
        if(!pressed||after==='stuck'||!late) return [row(live18,'ACCEPTED'),row(near,'ACCEPTED')];
        return after==='late'?[row(live18,'PICKED_UP'),row(near,'ACCEPTED')]:after==='gone'?[row(near,'ACCEPTED')]:[row('394480000000000000','ACCEPTED')]; }});
      x.w.document.querySelector('button').onclick=()=>{pressed=true;};
      const r=await x.f.pressOnTheWay(live18,x.w.data,[]);
      assert.deepEqual([r.ok,r.attempted],[after==='late'||after==='gone',true],after);
    }finally{x.close();}
  }
  const x=fixture(way(live18),[row(live18,'CANCELLED_BY_PLATFORM')]);
  try { let n=0; x.w.document.querySelector('button').onclick=()=>n++; assert.equal((await x.f.pressOnTheWay(live18,x.w.data,[])).ok,false); assert.equal(n,0); } finally { x.close(); }
  assert.match(src, /if \(!\(live \|\| \[\]\)\.some\(x => String\(x\.externalId\) === o\.id\) && !codes\.some\(c => c\.id === o\.id\)\) continue;/);
});
test('on the way confirmed by Talabat: the order is marked out and offered to no screen again', async()=>{
  const t=await start();
  try {
    t.app.db.raw.prepare("INSERT INTO talabat_orders (id, day, store, status, first_seen, updated_at) VALUES (?,?,?,?,1,1)").run('394482247012816640','2026-10-22',store,'ACCEPTED');
    const post=body=>t.call('POST','/api/talabat/actions/result',{headers:{'x-device-token':DEVICE},body});
    await post({id:'394482247012816640',action:'onTheWay',ok:false,note:'x'});
    const get=()=>t.app.db.raw.prepare('SELECT status, picked_up_at FROM talabat_orders').get();
    assert.equal(get().status,'ACCEPTED');
    await post({id:'394482247012816640',action:'onTheWay',ok:true,note:'طلبات أكد خروج الأوردر'});
    assert.deepEqual({...get()},{status:'PICKED UP',picked_up_at:t.clock.now});
  }finally{await t.close();}
});

test('the admin log: accept and on-the-way apart, with what became of each order',async()=>{
  const t=await start();
  try {
    const admin=await t.admin(),post=body=>t.call('POST','/api/talabat/actions/result',{headers:{'x-device-token':DEVICE},body});
    const add=(id,code,status,a,p)=>t.app.db.raw.prepare("INSERT INTO talabat_orders (id,day,code,store,status,accepted_at,picked_up_at,first_seen,updated_at) VALUES (?,'2026-10-22',?,?,?,?,?,1,1)").run(id,code,store,status,a,p);
    add('394482247012816640','11','ACCEPTED',5000,null); add('394482247012816641','12','CANCELLED',null,null);
    await post({id:'394482247012816640',action:'accept',ok:false,note:'n'}); await post({id:'394482247012816641',action:'accept',ok:false,note:'n'});
    for(let i=0;i<70;i++) await post({id:'394482247012816640',action:'onTheWay',ok:false,note:'x'});
    const log=(await admin('GET','/api/talabat/actions-config')).body.log;
    assert.deepEqual(log.filter(l=>l.action==='accept').map(l=>[l.code,l.done,l.cancelled]),[['12',false,true],['11',true,false]],'on-the-way lines do not push the accept ones out');
    assert.equal(log.filter(l=>l.action==='onTheWay').length,30); assert.equal(log.find(l=>l.action==='onTheWay').done,false);
    await post({id:'394482247012816640',action:'onTheWay',ok:true,note:'كان خارج على طلبات من قبلها'});
    assert.deepEqual({...t.app.db.raw.prepare("SELECT status,picked_up_at FROM talabat_orders WHERE code='11'").get()},{status:'PICKED UP',picked_up_at:null});
  }finally{await t.close();}
});
