'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { advanceWaitState, unpackWaitState, waitsForDay } = require('../src/queue-wait.js');
const { cairoToUtc, businessDay } = require('../src/time.js');
const { summarize } = require('../src/arabicss.js');
const { setup } = require('../src/dashboard.js');

const H = cairoToUtc(2026, 12, 5, 9, 0);
const row = (seconds, { queue='2001', phone='01000001111', status='On Wait' }={}) =>
  [queue,'','','','','','','',seconds == null ? '' : String(seconds),phone,status];
function feed() {
  let records = [], prevAt = null;
  return (at, ...rows) => {
    records = advanceWaitState(records, prevAt, rows, at); prevAt = at;
    return { tracks: records, ...waitsForDay(records, at) };
  };
}

test('normal waiting uses its first entry; readings do not add or reset the caller', () => {
  const push = feed(), at = H + 60000;
  const a = push(at,row(5)), b = push(at+10000,row(15)), c = push(at+20000,row(25));
  for (const shot of [a,b,c]) {
    assert.equal(shot.waiting.length,1);
    assert.equal(shot.waiting[0].enteredAt,at-5000);
  }
  assert.equal(push(at+23000,row(1,{status:'Live Call'})).tracks.length,0);
});

test('frozen wait moves out of confirmed count after 20 seconds; its original start is retained', () => {
  const push = feed(), at = H + 60000;
  push(at,row(5)); push(at+10000,row(5));
  const q = push(at+20000,row(5));
  assert.equal(q.waiting.length,0);
  assert.equal(q.uncertain[0].enteredAt,at-5000);
  assert.equal(push(at+30000,row(5)).uncertain[0].enteredAt,at-5000);
});

test('an old unresolved call stays on its original operating day after 09:00 and subsequent days', () => {
  const push = feed();
  const yesterday = push(H-25000,row(5));
  assert.equal(businessDay(yesterday.waiting[0].enteredAt),'2026-12-04');
  const before = push(H-5000,row(5));
  assert.equal(before.uncertain.length,1);
  const next = push(H+5000,row(5),row(3,{phone:'01000002222'}));
  assert.equal(next.uncertain.length,0);
  assert.equal(next.waiting.length,1);
  assert.equal(next.waiting[0].phone,'01000002222');
  assert.equal(businessDay(next.tracks[0].enteredAt),'2026-12-04');
  assert.equal(push(H+86400000,row(5)).waiting.length,0);
});

test('one timer reset is not a redial; a fresh advancing new call on the same number is counted', () => {
  const push = feed(), at = H+120000;
  const a = push(at,row(35));
  const b = push(at+3000,row(1));
  assert.equal(b.waiting.length,0);
  assert.equal(b.uncertain[0].enteredAt,a.waiting[0].enteredAt);
  const c = push(at+13000,row(11));
  assert.equal(c.waiting.length,1);
  assert.equal(c.waiting[0].enteredAt,at+2000);
});

test('ambiguous or invalid rows are never silently turned into completed calls', () => {
  const push = feed(), at = H+60000;
  const q = push(at,row(5),row(5),row(null,{phone:'01000002222'}));
  assert.equal(q.waiting.length,0);
  assert.equal(q.uncertain.length,3);
  assert.equal(push(at+3000,row(8),row(8,{status:'Live Call'})).uncertain.length,1);
});

test('the live route restores state from stored snapshots and excludes yesterday at 09:00 even before a new snapshot', async () => {
  const at=H-1000, rows=[row(5)];
  const saved={ observed_at:at, active:0, rows:JSON.stringify(rows), wait_state:JSON.stringify(advanceWaitState([],null,rows,at)) };
  assert.equal(unpackWaitState(saved)[0].enteredAt,H-6000);
  assert.equal(unpackWaitState({...saved,wait_state:null})[0].enteredAt,H-6000);
  const routes=new Map();
  setup({ requireAdmin:async()=>{},latestLive:async()=>saved,live:async()=>[],db:{prepare:()=>({get:async()=>({n:0})})},route:(_m,p,f)=>routes.set(p,f) });
  const read=now=>routes.get('/api/live')({now});
  assert.equal((await read(at)).queue.waiting.length,1);
  assert.deepEqual((await read(H)).queue.waiting,[]);
  assert.deepEqual((await read(H)).queue.uncertain,[]);
});

test('open rows in the original period do not enter finished-call KPI or become missed; ordinary unknown rows remain flagged', () => {
  const rec=(status, startMs=H+10000)=>({queue:'2001',startMs,status,waitSeconds:5,durationSeconds:30});
  let r=summarize([rec('On Wait'),rec('Waiting'),rec('Live Call'),rec('Success')]).report;
  assert.deepEqual([r.pendingCalls,r.calls,r.answered,r.abandoned,r.sla],[3,1,1,0,100]);
  r=summarize([rec('unknown'),rec('Success')]).report;
  assert.deepEqual([r.calls,r.unknownStatuses,r.sla],[2,1,null]);
});

test('pre-upgrade waiting rows need a new advancing sample before they count', () => {
  const at = H+60000, rows=[row(5)], prior=unpackWaitState({observed_at:at,rows:JSON.stringify(rows)});
  assert.equal(waitsForDay(prior,at).waiting.length,0);
  assert.equal(waitsForDay(advanceWaitState(prior,at,[row(5)],at+10000),at+10000).waiting.length,0);
  assert.equal(waitsForDay(advanceWaitState(prior,at,[row(15)],at+10000),at+10000).waiting.length,1);
});
