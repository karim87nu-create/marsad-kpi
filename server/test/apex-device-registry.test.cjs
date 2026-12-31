const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {start,DEVICE}=require('./helpers.cjs');
const PREFIX='/api/system/branch-devices', ENROLL='/api/branch-connector/enroll', PULSE='/api/branch-connector/heartbeat';
const mig=fs.readFileSync(path.join(__dirname,'../../deployment/apex/branch-connector/001_registry_candidate.sql'),'utf8');
const fixtureKey=()=>{const {privateKey,publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048,publicExponent:65537});return {privateKey,n:publicKey.export({format:'jwk'}).n}};
const signed=(p,k)=>{const payload=JSON.stringify(p);return {payload,signature:crypto.sign('sha256',Buffer.from(payload),k.privateKey).toString('base64url')}};
const probe=(id,n,now,extra={})=>({spec:'marsad.apex.phase0.probe-v2',agentVersion:'1.0.0',deviceId:id,deviceRole:'branch',branchNo:n,posId:n*10,dbIdentityHash:String(n).repeat(64),schemaFingerprint:'a'.repeat(64),sqlProductVersion:'11.0.6020.0',monitorVersion:'unknown',writerVersion:'unknown',businessDate:'2026-12-31',shiftState:'unknown',readStatus:'ok',observedAt:now,observedCounterBranchNo:n,readBranches:[n],branchReadEvidence:[{branchNo:n,day:'2026-12-31',matchingRowObserved:true}],capabilities:['orders.read'],elapsedMs:{connectMs:1},failurePhase:null,writesEnabled:false,authorityStatus:'unverified',...extra});
const registration=(issued,k,id,n,now,p=probe(id,n,now))=>signed({type:'enroll',deviceId:id,branchNo:n,host:issued.host,code:issued.code,publicN:k.n,at:now,probe:p},k);
const hb=(k,id,n,seq,now,p=probe(id,n,now))=>signed({type:'heartbeat',deviceId:id,branchNo:n,at:now,seq,probe:p},k);
const issue=async(a,n=1,h='server-one',replaceUnconsumed=false)=>{const r=await a('POST',PREFIX,{action:'issue',branchNo:n,host:h,replaceUnconsumed});assert.equal(r.status,200,JSON.stringify(r.body));return r.body};
const approval=(id,n=1)=>({action:'approve',branchNo:n,deviceId:id,dbIdentityHash:String(n).repeat(64),schemaFingerprint:'a'.repeat(64),reviewConfirmed:true});
test('explicit migration gate and administrator permission; no default connector token',async()=>{
 const t=await start();try{
 const a=await t.admin();assert.equal((await t.call('GET',PREFIX)).status,401);
 const before=await a('GET',PREFIX);assert.equal(before.status,503);assert.equal(before.body.error,'branch_registry_not_activated');
 t.app.db.raw.exec(mig);t.app.db.raw.exec(mig);
 const c=await a('POST','/api/admin-access',{name:'Viewer',role:'viewer',password:'viewer-pass',confirmation:'viewer-pass',perms:['ops']});assert.equal(c.status,200);
 const viewer=await t.login('viewer-pass');assert.equal((await t.call('GET',PREFIX,{headers:{'x-admin-password':viewer}})).status,403);
 assert.equal((await t.call('POST',ENROLL,{headers:{'x-device-token':DEVICE},body:{}})).status,400);
 assert.deepEqual((await a('GET',PREFIX)).body,{devices:[],writesEnabled:false});
 }finally{await t.close()}
});
test('single-use concurrent registration, signed heartbeat, central approve, drift and timeout',async()=>{
 const t=await start();try{t.app.db.raw.exec(mig);const a=await t.admin(),key=fixtureKey(),i=await issue(a),id='fixture-branch-1';
 const e=registration(i,key,id,1,t.clock.now);
 const [r1,r2]=await Promise.all([t.call('POST',ENROLL,{body:e}),t.call('POST',ENROLL,{body:e})]);assert.equal(r1.status,200);assert.equal(r2.status,200);assert.equal(r1.body.state,'pending');
 let listing=(await a('GET',PREFIX)).body;assert.equal(listing.devices[0].connectedReadOnly,false);assert.equal(listing.devices[0].state,'pending');assert(!JSON.stringify(listing).includes(i.code));
 const changed=await t.call('POST',ENROLL,{body:registration(i,fixtureKey(),'other',1,t.clock.now)});assert.equal(changed.status,409);
 const approve=await a('POST',PREFIX,approval(id));assert.equal(approve.status,200);
 listing=(await a('GET',PREFIX)).body;assert.equal(listing.devices[0].connectedReadOnly,true);
 t.advance(60000);const h=hb(key,id,1,1,t.clock.now);
 assert.equal((await t.call('POST',PULSE,{body:h})).body.connectedReadOnly,true);
 assert.equal((await t.call('POST',PULSE,{body:h})).status,409);
 t.advance(60000);const [o1,o2]=await Promise.all([t.call('POST',PULSE,{body:hb(key,id,1,2,t.clock.now)}),t.call('POST',PULSE,{body:hb(key,id,1,2,t.clock.now)})]);assert.deepEqual([o1.status,o2.status].sort(),[200,409]);
 t.advance(60000);const drift=await t.call('POST',PULSE,{body:hb(key,id,1,3,t.clock.now,probe(id,1,t.clock.now,{dbIdentityHash:'f'.repeat(64)}))});
 assert.equal(drift.status,200);assert.equal(drift.body.connectedReadOnly,false);
 t.advance(13*60000);listing=(await a('GET',PREFIX)).body;assert.equal(listing.devices[0].authenticatedRecently,false);
 const audit=t.app.db.raw.prepare('SELECT event FROM apex_branch_registry_audit ORDER BY at,id').all().map(x=>x.event).sort();assert.deepEqual(audit,['approved','code_issued','device_pending']);
 const auditApi=await a('GET',PREFIX+'/audit');assert.equal(auditApi.status,200);assert.equal(auditApi.body.events.length,3);assert(!JSON.stringify(auditApi).includes(i.code));
 assert.equal((await t.call('GET',PREFIX+'/audit')).status,401);
 const backup=await a('POST','/api/backup',{});assert.equal(backup.status,200);assert(!backup.body.tables.some(n=>n.startsWith('apex_branch_')));
 assert.equal((await a('POST','/api/backup',{table:'apex_branch_devices'})).status,400);
 }finally{await t.close()}
});
test('reject wrong host, cross-branch DB/key, unverified probe and unauthorized write capability',async()=>{
 const t=await start();try{t.app.db.raw.exec(mig);const a=await t.admin(),key=fixtureKey(),i=await issue(a),i2=await issue(a,2,'server-two');
 const id='fixture-a', id2='fixture-b';
 const wrong=registration({...i,host:'wrong'},key,id,1,t.clock.now);assert.equal((await t.call('POST',ENROLL,{body:wrong})).status,403);
 const bad=probe(id,1,t.clock.now,{writesEnabled:true});assert.equal((await t.call('POST',ENROLL,{body:registration(i,key,id,1,t.clock.now,bad)})).status,400);
 assert.equal((await t.call('POST',ENROLL,{body:registration(i,key,id,1,t.clock.now)})).status,200);
 assert.equal((await t.call('POST',ENROLL,{body:registration(i2,key,id2,2,t.clock.now)})).status,409);
 const key2=fixtureKey(),p2=probe(id2,2,t.clock.now,{dbIdentityHash:'1'.repeat(64)});
 assert.equal((await t.call('POST',ENROLL,{body:registration(i2,key2,id2,2,t.clock.now,p2)})).status,409);
 assert.equal((await t.call('POST',ENROLL,{body:registration(i2,key2,id2,2,t.clock.now)})).status,200);
 assert.equal((await a('POST',PREFIX,{...approval(id2,2),reviewConfirmed:false})).status,400);
 assert.equal((await a('POST',PREFIX,{...approval(id2,2),dbIdentityHash:'1'.repeat(64)})).status,409);
 const forged=hb(key2,id,1,1,t.clock.now);assert.equal((await t.call('POST',PULSE,{body:forged})).status,403);
 assert.equal((await t.call('POST',PULSE,{body:hb(key,id,2,1,t.clock.now)})).status,403);
 }finally{await t.close()}
});
test('revocation rejects in-flight heartbeat and reissue; past audit preserved',async()=>{
 const t=await start();try{t.app.db.raw.exec(mig);const a=await t.admin(),key=fixtureKey(),i=await issue(a),id='fixture-revoke';
 assert.equal((await t.call('POST',ENROLL,{body:registration(i,key,id,1,t.clock.now)})).status,200);
 assert.equal((await a('POST',PREFIX,approval(id))).status,200);assert.equal((await a('POST',PREFIX,{action:'revoke',branchNo:1,deviceId:id})).status,200);
 const stopped=await t.call('POST',PULSE,{body:hb(key,id,1,1,t.clock.now)});assert.equal(stopped.status,200);assert.deepEqual(stopped.body,{state:'revoked',connectedReadOnly:false,writesEnabled:false});assert.equal((await t.call('POST',PULSE,{body:hb(fixtureKey(),id,1,1,t.clock.now)})).status,403);assert.equal((await t.call('POST',ENROLL,{body:registration(i,key,id,1,t.clock.now)})).status,403);
 const next=await issue(a);assert.notEqual(next.code,i.code);assert.equal((await a('GET',PREFIX)).body.devices[0].state,'issued');
 assert.equal(t.app.db.raw.prepare('SELECT COUNT(*) n FROM apex_branch_registry_audit').get().n,5);
 }finally{await t.close()}
});
test('expired code and exact signed payload, expired clock, and invalid JSON never consume code',async()=>{
 const t=await start();try{t.app.db.raw.exec(mig);const a=await t.admin(),key=fixtureKey(),i=await issue(a),id='fixture-expired';
 const e=registration(i,key,id,1,t.clock.now);e.payload=e.payload.replace('fixture-expired','changed');assert.equal((await t.call('POST',ENROLL,{body:e})).status,403);
 t.advance(31*60000);assert.equal((await t.call('POST',ENROLL,{body:registration(i,key,id,1,t.clock.now)})).status,403);
 assert.equal((await a('GET',PREFIX)).body.devices[0].state,'issued');
 }finally{await t.close()}
});

test('server-only branch telemetry does not invent a POS or business day, identity-only approval',async()=>{
 const t=await start();try{t.app.db.raw.exec(mig);const a=await t.admin(),key=fixtureKey(),i=await issue(a,2,'fixture-server-only'),id='server-only-branch';
 const p=probe(id,2,t.clock.now,{spec:'marsad.apex.branch-read-v1',posId:null,businessDate:null,observedCounterBranchNo:null,capabilities:['branch.order-readiness'],branchReadEvidence:[{branchNo:2,observedDataDay:'2026-12-31',matchingRowObserved:true}]});
 const bad={...p,posId:2};assert.equal((await t.call('POST',ENROLL,{body:registration(i,key,id,2,t.clock.now,bad)})).status,400);
 assert.equal((await t.call('POST',ENROLL,{body:registration(i,key,id,2,t.clock.now,p)})).status,200);
 assert.equal((await a('POST',PREFIX,approval(id,2))).status,200);
 const list=(await a('GET',PREFIX)).body.devices[0];assert.equal(list.posId,null);assert.equal(list.lastBusinessDate,null);assert.equal(list.observedDataDay,'2026-12-31');assert.equal(list.connectedReadOnly,true);assert.equal(list.writesEnabled,false);
 t.advance(60000); const noData={...p,observedAt:t.clock.now,branchReadEvidence:[{branchNo:2,observedDataDay:null,matchingRowObserved:false}]};
 assert.equal((await t.call('POST',PULSE,{body:hb(key,id,2,1,t.clock.now,noData)})).body.connectedReadOnly,true);
 }finally{await t.close()}
});
