import { randomToken, sha256, createLimiter } from './security.js';
import { parseBranchProbe } from './apex-device-probe.js';

const TTL = 30 * 60000, FRESH = 12 * 60000, REPORT_FRESH = 2 * 60000, MIN_PULSE = 30 * 1000;
const SAFE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const HOST = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,62}$/;
const HEX = /^[a-f0-9]{64}$/;
const B64 = /^[A-Za-z0-9_-]+$/;
const enc = new TextEncoder();
const branch = n => Number.isSafeInteger(n) && n >= 1 && n <= 3;
const validHost = s => typeof s === 'string' && HOST.test(s);
const plain = v => v && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) => plain(v) && Object.keys(v).length === keys.length && keys.every(k=>Object.hasOwn(v,k));
const fresh = (at,now) => Number.isSafeInteger(at) && at <= now + 15000 && at >= now - REPORT_FRESH;
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
function decode(s) {
  if(typeof s !== 'string' || !B64.test(s) || s.length !== 342) throw new Error('invalid_encoding');
  const p = s.replace(/-/g,'+').replace(/_/g,'/') + '==';
  const b = Uint8Array.from(atob(p), c=>c.charCodeAt(0));
  if(b.length !== 256 || b64url(b) !== s) throw new Error('invalid_encoding');
  return b;
}
async function verify(n, payload, sig) {
  try {
    const bytes=decode(n), signature=decode(sig);
    if(!(bytes[0]&128)) return false; // exactly a 2048-bit RSA modulus
    const key=await crypto.subtle.importKey('jwk', {kty:'RSA',n,e:'AQAB',alg:'RS256',ext:true,key_ops:['verify']},
      {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'}, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,signature,enc.encode(payload));
  } catch { return false; }
}
// Branch SQL-server telemetry is independent of a POS/Counter binding. This does not assert a business day.
function parseRegistryProbe(p) {
  if(p?.spec==='marsad.apex.phase0.probe-v2') return parseBranchProbe(p);
  const fields=['spec','agentVersion','deviceId','deviceRole','branchNo','posId','dbIdentityHash','schemaFingerprint','sqlProductVersion','monitorVersion','writerVersion','businessDate','shiftState','readStatus','observedAt','observedCounterBranchNo','readBranches','branchReadEvidence','capabilities','elapsedMs','failurePhase','writesEnabled','authorityStatus'];
  const valid=(x)=>{if(!x)throw new Error('invalid_branch_server_probe')};
  valid(exact(p,fields)&&p.spec==='marsad.apex.branch-read-v1'&&p.deviceRole==='branch'&&branch(p.branchNo)&&typeof p.deviceId==='string'&&SAFE.test(p.deviceId));
  valid(p.posId===null&&p.businessDate===null&&p.observedCounterBranchNo===null&&p.shiftState==='unknown'&&p.writesEnabled===false&&p.authorityStatus==='unverified');
  const version=/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,39}$/;
  valid(['agentVersion','monitorVersion','writerVersion'].every(k=>typeof p[k]==='string'&&version.test(p[k]))&&Number.isSafeInteger(p.observedAt)&&p.observedAt>0);
  valid(p.dbIdentityHash===null||typeof p.dbIdentityHash==='string'&&HEX.test(p.dbIdentityHash));valid(p.schemaFingerprint===null||typeof p.schemaFingerprint==='string'&&HEX.test(p.schemaFingerprint));
  valid(p.sqlProductVersion===null||typeof p.sqlProductVersion==='string'&&/^\d{1,2}\.\d{1,4}\.\d{1,6}\.\d{1,6}$/.test(p.sqlProductVersion));
  const times=['connectMs','rightsMs','identityMs','schemaMs','ordersReadMs'];valid(plain(p.elapsedMs)&&Object.keys(p.elapsedMs).every(k=>times.includes(k)&&Number.isSafeInteger(p.elapsedMs[k])&&p.elapsedMs[k]>=0&&p.elapsedMs[k]<=120000));
  valid(Array.isArray(p.readBranches)&&Array.isArray(p.branchReadEvidence)&&Array.isArray(p.capabilities));
  if(p.readStatus==='ok'){
    valid(p.failurePhase===null&&p.dbIdentityHash&&p.schemaFingerprint&&p.sqlProductVersion&&p.capabilities.length===1&&p.capabilities[0]==='branch.order-readiness'&&p.readBranches.length===1&&p.readBranches[0]===p.branchNo&&p.branchReadEvidence.length===1);
    const e=p.branchReadEvidence[0];valid(exact(e,['branchNo','observedDataDay','matchingRowObserved'])&&e.branchNo===p.branchNo&&typeof e.matchingRowObserved==='boolean');
    valid(e.matchingRowObserved ? typeof e.observedDataDay==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(e.observedDataDay)&&Number.isFinite(Date.parse(e.observedDataDay+'T00:00:00Z'))&&new Date(e.observedDataDay+'T00:00:00Z').toISOString().slice(0,10)===e.observedDataDay : e.observedDataDay===null);
  }else valid(p.readStatus==='blocked'&&['connection','read_only_rights','identity','schema','orders_read'].includes(p.failurePhase)&&p.capabilities.length===0&&p.readBranches.length===0&&p.branchReadEvidence.length===0);
  return structuredClone(p);
}
function setup(app) {
  const {db,fail}=app, prefix='/api/system/branch-devices', device='/api/branch-connector';
  const limiter=createLimiter({limit:15,windowMs:60000});
  const options={limit:16384,isolated:true};
  const check=(v,c='bad_request',s=400)=>{if(!v)fail(s,c)};
  async function ready() {
    const r=await db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE (type='table' AND name IN ('apex_branch_devices','apex_branch_registry_audit')) OR (type='index' AND name='apex_branch_registry_audit_branch_at' AND tbl_name='apex_branch_registry_audit')").get();
    check(r?.n===3,'branch_registry_not_activated',503);
  }
  const get=n=>db.prepare('SELECT * FROM apex_branch_devices WHERE branch_no=?').get(n);
  const byDevice=id=>db.prepare('SELECT * FROM apex_branch_devices WHERE device_id=?').get(id);
  const readReport=(input,b,now)=>{
    let p;try{p=parseRegistryProbe(input)}catch{fail(400,'invalid_probe')}
    check(p.deviceRole==='branch'&&p.deviceId===b.deviceId&&p.branchNo===b.branchNo&&fresh(p.observedAt,now),'probe_identity_or_time');
    return p;
  };
  function envelope(ctx,kind,fields) {
    check(exact(ctx.body,['payload','signature'])&&typeof ctx.body.payload==='string'&&ctx.body.payload.length<=12000&&typeof ctx.body.signature==='string'&&ctx.body.signature.length===342);
    let b;try{b=JSON.parse(ctx.body.payload)}catch{fail(400,'invalid_payload')}
    check(exact(b,fields)&&b.type===kind&&SAFE.test(typeof b.deviceId==='string'?b.deviceId:'')&&fresh(b.at,ctx.now));
    return b;
  }
  const audit=(id,actor,at,n,event)=>db.prepare("INSERT INTO apex_branch_registry_audit(id,at,actor_id,branch_no,device_id,event) SELECT ?,?,?,branch_no,device_id,? FROM apex_branch_devices WHERE branch_no=? AND transition_id=?")
    .bind(id,at,actor,event,n,id);
  const listRow=(r,now)=>{
    const p=r.report_json?JSON.parse(r.report_json):null;
    const active=r.state==='approved'&&r.last_pulse!=null&&now-r.last_pulse<=FRESH;
    const connected=active&&r.last_verified!=null&&now-r.last_verified<=FRESH;
    return {branchNo:r.branch_no,host:r.expected_host,deviceId:r.device_id,posId:r.pos_id,state:r.state,
      authenticatedRecently:['pending','approved'].includes(r.state)&&r.last_pulse!=null&&now-r.last_pulse<=FRESH,
      connectedReadOnly:!!connected,dbIdentityHash:r.db_identity_hash,schemaFingerprint:r.schema_fingerprint,
      lastPulse:r.last_pulse,sqlState:p?.readStatus||'unavailable',sqlVersion:p?.sqlProductVersion||null,
      lastBusinessDate:p?.businessDate||null,observedDataDay:p?.branchReadEvidence?.[0]?.observedDataDay||null,issuedExpiresAt:r.state==='issued'?r.expires_at:null,
      report:p,writesEnabled:false};
  };
  app.route('GET',prefix,async ctx=>{
    await app.requireAdmin(ctx,'admin');await ready();
    const rows=await db.prepare('SELECT * FROM apex_branch_devices ORDER BY branch_no').all();
    return {devices:rows.map(r=>listRow(r,ctx.now)),writesEnabled:false};
  },options);
  app.route('GET',prefix+'/audit',async ctx=>{
    await app.requireAdmin(ctx,'admin');await ready();
    const rows=await db.prepare('SELECT id,at,actor_id,branch_no,device_id,event FROM apex_branch_registry_audit ORDER BY at DESC,id DESC LIMIT 200').all();
    return {events:rows,writesEnabled:false};
  },options);
  app.route('POST',prefix,async ctx=>{
    const who=await app.requireAdmin(ctx,'admin');await ready();const b=ctx.body;
    check(branch(b.branchNo));const n=b.branchNo,id=randomToken(24),old=await get(n);
    if(b.action==='issue'){
      check(exact(b,['action','branchNo','host','replaceUnconsumed'])&&validHost(b.host)&&typeof b.replaceUnconsumed==='boolean');
      if(old?.state==='issued'&&old.expires_at>ctx.now)check(b.replaceUnconsumed,'code_exists',409);
      check(!old||['issued','revoked'].includes(old.state),'branch_already_registered',409);
      const code=randomToken(32),expires=ctx.now+TTL,host=b.host.toLowerCase();
      const r=await db.batch([
        db.prepare(`INSERT INTO apex_branch_devices(branch_no,state,expected_host,code_hash,issued_at,expires_at,transition_id)
          VALUES(?,'issued',?,?,?,?,?) ON CONFLICT(branch_no) DO UPDATE SET state='issued',expected_host=excluded.expected_host,
          code_hash=excluded.code_hash,issued_at=excluded.issued_at,expires_at=excluded.expires_at,device_id=NULL,public_n=NULL,pos_id=NULL,
          db_identity_hash=NULL,schema_fingerprint=NULL,register_hash=NULL,configured_at=NULL,approved_at=NULL,revoked_at=NULL,
          last_seq=0,last_pulse=NULL,last_verified=NULL,report_json=NULL,transition_id=excluded.transition_id
          WHERE apex_branch_devices.state='revoked' OR (apex_branch_devices.state='issued' AND apex_branch_devices.transition_id=?)`)
          .bind(n,host,sha256(code),ctx.now,expires,id,old?.transition_id||'none'),
        audit(id,who.id,ctx.now,n,'code_issued')
      ]);
      check(r[0].changes===1,'branch_state_changed',409);
      return {branchNo:n,host,code,expiresAt:expires,writesEnabled:false};
    }
    check(old,'branch_not_found',404);check(b.deviceId===old.device_id,'device_changed',409);
    if(b.action==='approve'){
      check(exact(b,['action','branchNo','deviceId','dbIdentityHash','schemaFingerprint','reviewConfirmed'])&&b.reviewConfirmed===true&&HEX.test(b.dbIdentityHash||'')&&HEX.test(b.schemaFingerprint||''));
      check(old.state==='pending'&&old.db_identity_hash===b.dbIdentityHash&&old.schema_fingerprint===b.schemaFingerprint&&old.last_verified===old.last_pulse&&old.last_verified!=null&&ctx.now-old.last_verified<=FRESH,'approval_requires_recent_matching_probe',409);
      const r=await db.batch([
        db.prepare("UPDATE apex_branch_devices SET state='approved',approved_at=?,transition_id=? WHERE branch_no=? AND state='pending' AND device_id=? AND transition_id=? AND last_verified=last_pulse AND last_verified>=?")
          .bind(ctx.now,id,n,b.deviceId,old.transition_id,ctx.now-FRESH),audit(id,who.id,ctx.now,n,'approved')
      ]);check(r[0].changes===1,'branch_state_changed',409);
      return {approved:true,writesEnabled:false};
    }
    if(b.action==='revoke'){
      check(exact(b,['action','branchNo','deviceId'])&&['issued','pending','approved'].includes(old.state));
      const r=await db.batch([
        db.prepare("UPDATE apex_branch_devices SET state='revoked',revoked_at=?,last_verified=NULL,code_hash=NULL,transition_id=? WHERE branch_no=? AND state=? AND transition_id=?")
          .bind(ctx.now,id,n,old.state,old.transition_id),audit(id,who.id,ctx.now,n,'revoked')
      ]);check(r[0].changes===1,'branch_state_changed',409);return {revoked:true,writesEnabled:false};
    }
    fail(400,'unknown_action');
  },options);
  app.route('POST',device+'/enroll',async ctx=>{
    await ready();check(!limiter.blocked(ctx.ip,ctx.now),'try_later',429);
    const b=envelope(ctx,'enroll',['type','deviceId','branchNo','host','code','publicN','at','probe']);
    check(branch(b.branchNo)&&validHost(b.host)&&HEX.test(typeof b.code==='string'?b.code:''));
    const old=await get(b.branchNo), hash=sha256(b.code), requestHash=sha256(ctx.body.payload);
    if(!old||old.code_hash!==hash||old.expected_host!==b.host.toLowerCase()||ctx.now>=old.expires_at||old.state==='revoked'){
      limiter.fail(ctx.ip,ctx.now);fail(403,'invalid_or_expired_enrollment');
    }
    check(await verify(b.publicN,ctx.body.payload,ctx.body.signature),'invalid_signature',403);
    if(['pending','approved'].includes(old.state)){
      check(old.register_hash===requestHash&&old.device_id===b.deviceId&&old.public_n===b.publicN,'code_already_used',409);
      return {registered:true,state:old.state,deviceId:b.deviceId,writesEnabled:false};
    }
    check(old.state==='issued','code_already_used',409);
    const p=readReport(b.probe,b,ctx.now);
    check(p.readStatus==='ok'&&(p.posId>0||p.spec==='marsad.apex.branch-read-v1'&&p.posId===null)&&p.dbIdentityHash&&p.schemaFingerprint,'requires_local_read_only_probe',409);
    const id=randomToken(24);
    // Distinct branch slots, device key and database identity. Never use another branch as fallback.
    const r=await db.batch([
      db.prepare(`UPDATE OR IGNORE apex_branch_devices SET state='pending',device_id=?,public_n=?,pos_id=?,db_identity_hash=?,
        schema_fingerprint=?,register_hash=?,configured_at=?,last_pulse=?,last_verified=?,report_json=?,transition_id=?
        WHERE branch_no=? AND state='issued' AND code_hash=? AND transition_id=? AND expires_at>?`)
        .bind(b.deviceId,b.publicN,p.posId,p.dbIdentityHash,p.schemaFingerprint,requestHash,ctx.now,ctx.now,ctx.now,JSON.stringify(p),id,b.branchNo,hash,old.transition_id,ctx.now),
      audit(id,null,ctx.now,b.branchNo,'device_pending')
    ]);
    if(!r[0].changes) {
      const current=await get(b.branchNo);
      check(current?.state==='pending'&&current.register_hash===requestHash&&current.device_id===b.deviceId&&current.public_n===b.publicN,'branch_or_identity_conflict',409);
    }
    limiter.reset(ctx.ip);
    return {registered:true,state:'pending',deviceId:b.deviceId,writesEnabled:false};
  },options);
  app.route('POST',device+'/heartbeat',async ctx=>{
    await ready();check(!limiter.blocked(ctx.ip,ctx.now),'try_later',429);
    const b=envelope(ctx,'heartbeat',['type','deviceId','branchNo','at','seq','probe']);
    check(branch(b.branchNo)&&Number.isSafeInteger(b.seq)&&b.seq>=1);
    const old=await byDevice(b.deviceId);
    if(!old||!['pending','approved','revoked'].includes(old.state)||old.branch_no!==b.branchNo||!await verify(old.public_n,ctx.body.payload,ctx.body.signature)){
      limiter.fail(ctx.ip,ctx.now);fail(403,'device_not_authorized');
    }
    // Signed, revoked identity receives only a notice to stop its own local heartbeat task.
    // It cannot update any row, approval or audit event.
    if(old.state==='revoked') return {state:'revoked',connectedReadOnly:false,writesEnabled:false};
    check(b.seq>old.last_seq,'sequence_replayed',409);check(old.last_seq===0||ctx.now-old.last_pulse>=MIN_PULSE,'pulse_too_frequent',429);
    const p=readReport(b.probe,b,ctx.now);
    check(p.posId===old.pos_id,'pos_mismatch',409);
    const isVerified=p.readStatus==='ok'&&p.dbIdentityHash===old.db_identity_hash&&p.schemaFingerprint===old.schema_fingerprint;
    const r=await db.prepare(`UPDATE apex_branch_devices SET last_seq=?,last_pulse=?,last_verified=?,report_json=?
      WHERE branch_no=? AND device_id=? AND public_n=? AND state IN ('pending','approved')
      AND last_seq<? AND (last_seq=0 OR last_pulse<=?)`)
      .run(b.seq,ctx.now,isVerified?ctx.now:null,JSON.stringify(p),b.branchNo,b.deviceId,old.public_n,b.seq,ctx.now-MIN_PULSE);
    check(r.changes===1,'heartbeat_race_or_revoked',409);
    limiter.reset(ctx.ip);
    const current=await get(b.branchNo);
    return {state:current?.state||'revoked',connectedReadOnly:current?.state==='approved'&&isVerified,writesEnabled:false};
  },options);
}
export {setup};
