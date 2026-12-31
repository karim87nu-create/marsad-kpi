'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {replayRings} = require('../src/ring-evidence.js');
const {advanceWaitState} = require('../src/queue-wait.js');
const {setup} = require('../src/dashboard.js');
const {cairoToUtc} = require('../src/time.js');
const at = cairoToUtc(2026,12,31,17,10);
const iso = n => new Date(n).toISOString();
const span = (id, ext, a, b, state='ready') => ({employeeId:id, extension:ext, startedAt:iso(at+a), endedAt:iso(at+b),state});
const row = (ext, phone, status='Ringing') => ['2001',ext,'','','','','','','00:00:05',phone,status];
const sample = (ms,...rows) => ({observed_at:at+ms,rows:JSON.stringify(rows)});
test('pulse resolves who held shared extension at exact evidence time, not now; ambiguous/missing never guessed', ()=>{
  const states=[span(1,'4344',0,20000),span(2,'4344',20000,60000),span(3,'4040',0,60000),span(4,'4040',5000,15000)];
  const people=new Map([[1,{name:'First'}],[2,{name:'Second'}],[3,{name:'Third'}],[4,{name:'Fourth'}]]);
  const {ring,ringEvidence}=replayRings([sample(1000,row('4344','01000001111')),sample(9000,row('4040','01000002222')),sample(25000,row('4344','01000003333'),row('9999','01000004444')),sample(28000,row('4344','01000003333'))],states,people,at,60000,2);
  assert.deepEqual(ring,[['4344','4040','9999'],null]);
  assert.deepEqual(ringEvidence[0].map(x=>[x.ext,x.employeeId,x.phone]),[['4344',1,'01000001111'],['4040',null,'01000002222'],['4344',2,'01000003333'],['9999',null,'01000004444']]);
});
test('live API clears confirmed waits and rings when source data is stale or future; unique evidenced owner only', async()=>{
  const rows=[row('','01000001111','On Wait'),row('4344','01000001111')];
  const snap={observed_at:at,active:0,rows:JSON.stringify(rows),wait_state:JSON.stringify(advanceWaitState([],null,rows,at))};
  let employees=[{employeeId:1,name:'First',extension:'4344',state:'ready',since:iso(at-5000)},{employeeId:2,name:'Second',extension:'4344',state:'logged_out',since:iso(at-3000)}];
  const routes=new Map();
  setup({requireAdmin:async()=>{},latestLive:async()=>snap,live:async()=>employees,db:{prepare:()=>({get:async()=>({n:0})})},route:(_m,p,f)=>routes.set(p,f)});
  const read=now=>routes.get('/api/live')({now});
  let d=await read(at+11000);assert.equal(d.queue.waiting.length,1);assert.equal(d.ringing[0].employeeId,1);
  employees[1].state='ready';d=await read(at+11000);assert.equal(d.ringing[0].employeeId,null);
  for (const t of [at-1000, at-5000]) {d=await read(t);assert.equal(d.queue.stale,false);assert.equal(d.queue.waiting.length,1);assert.equal(d.ringing[0].ext,'4344');}
  for(const t of [at+12000,at-5001]){d=await read(t);assert.equal(d.queue.stale,true);assert.equal(d.queue.waiting.length,0);assert.equal(d.queue.uncertain.length,1);assert.equal(d.ringing.length,0);}
});
test('live cards match full caller number, no global single-wait fallback or duplicate caller inference',()=>{
  const s=fs.readFileSync(path.join(__dirname,'../../sites/public/admin/now-arc.js'),'utf8');
  const get=new Function(s.slice(s.indexOf('  const ringLabel'),s.indexOf('  // ---------- who is on the arc'))+';return ringFor;')();
  const a={phone:'01000001111'}, b={phone:'01000002222'}, c={phone:'01000003333'};
  const rings=[{phone:'00201000001111',name:'First',ext:'11'},{phone:'201000002222',name:'Second',ext:'12'}];
  assert.equal(get(a,[a,b],rings),'First');assert.equal(get(b,[a,b],rings),'Second');assert.equal(get(c,[c],rings),'');assert.equal(get(a,[a,a],rings),'');
  assert.equal(get(a,[a],[{phone:'',name:'Unknown link',ext:'11'}]),'');
  assert.doesNotMatch(s,/ext: lp.extension/);assert.match(s,/S.pulseBusy/);assert.match(s,/!live.queue.stale/);
});
test('actual local /api/pulse and /api/live route return time-valid ring owner and preserved call key',async()=>{
  const {start}=require('./helpers.cjs');
  const t=await start({at});
  try {
    const admin=await t.admin(), e=await t.employee(admin), s=await t.session('1234','101');
    await t.event(s.token,'session_login',{state:'bound'});
    await t.tick(s.token,30000,'ready');
    const obs=t.clock.now, rows=[row('','01000001111','On Wait'),row('101','01000001111')];
    t.app.db.raw.prepare('INSERT INTO live_snapshots(capture_id,observed_at,received_at,changed,rows,waiting,active,longest_wait,wait_state) VALUES (?,?,?,?,?,?,?,?,?)').run('fixture',obs,obs,1,JSON.stringify(rows),1,0,5,JSON.stringify(advanceWaitState([],null,rows,obs)));
    t.advance(5000);
    const l=await admin('GET','/api/live');
    await t.tick(s.token,60000,'ready');
    const p=await admin('GET','/api/pulse?minutes=30');
    assert.equal(l.status,200);assert.equal(p.status,200);assert.equal(l.body.ringing[0].employeeId,e.id);
    const recorded=p.body.ringEvidence.flatMap(x=>x||[]);assert.equal(recorded.length,1);assert.equal(recorded[0].employeeId,e.id);assert.equal(recorded[0].phone,'01000001111');
    assert.equal(p.body.people.find(x=>x.employeeId===e.id).extensions.length,30);
  } finally {await t.close();}
});

test('browser accepts only the ingestion clock-skew tolerance and clamps age for display',()=>{
  const s=fs.readFileSync(path.join(__dirname,'../../sites/public/admin/app.js'),'utf8');
  const line=s.split('\n').find(l=>l.includes('const q = state.queue, rawAge'));
  const fn=new Function('state','serverNow','stale',line+';return {qAge,qFresh};');
  const state={queue:{observedAt:iso(at),stale:false,freshForSeconds:12}};
  for(const t of [at-1000,at-5000]) assert.deepEqual(fn(state,()=>t,false),{qAge:0,qFresh:true});
  assert.deepEqual(fn(state,()=>at-5001,false),{qAge:null,qFresh:false});
  assert.deepEqual(fn(state,()=>at+12000,false),{qAge:12,qFresh:false});
  assert.deepEqual(fn(state,()=>at+1000,true),{qAge:1,qFresh:false});
});
