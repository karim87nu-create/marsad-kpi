// Isolated Phase 0 review module, intentionally not registered in modules.js/app.js.
// No database, network, process, secret, authorization or write side effects.
const BRANCHES = new Map([[1,'التجمع'],[2,'مدينة نصر'],[3,'مدينتي']]);
const SAFE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,39}$/;
const SQLVER = /^\d{1,2}\.\d{1,4}\.\d{1,6}\.\d{1,6}$/;
const HEX = /^[a-f0-9]{64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEYS = new Set(['spec','agentVersion','deviceId','deviceRole','branchNo','posId','dbIdentityHash','schemaFingerprint','sqlProductVersion','monitorVersion','writerVersion','businessDate','shiftState','readStatus','observedAt','observedCounterBranchNo','readBranches','branchReadEvidence','capabilities','elapsedMs','failurePhase','writesEnabled','authorityStatus']);
const ELAPSED = new Set(['connectMs','rightsMs','identityMs','schemaMs','counterMs','ordersReadMs']);
const FAILURES = new Set(['connection','read_only_rights','identity','schema','counter','orders_read']);
function must(ok, code) { if(!ok) throw new TypeError(code); }
function day(v){return typeof v==='string'&&DAY.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;}
function plain(v){return !!v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));}
function owns(v,k){return Object.hasOwn(v,k);}
function finitePos(v){return Number.isSafeInteger(v)&&v>0&&v<=1000000;}
export function parseBranchProbe(p) {
  must(plain(p)&&Object.keys(p).length===KEYS.size&&Object.keys(p).every(k=>KEYS.has(k)),'strict_probe_fields');
  must(p.spec==='marsad.apex.phase0.probe-v2','spec_version');
  must(typeof p.deviceId==='string'&&SAFE.test(p.deviceId),'device_identity');
  must(finitePos(p.posId),'pos_identity');
  must((p.deviceRole==='central'&&p.branchNo===0)||(p.deviceRole==='branch'&&BRANCHES.has(p.branchNo)),'branch_role_mismatch');
  for(const k of ['agentVersion','monitorVersion','writerVersion'])must(typeof p[k]==='string'&&VERSION.test(p[k]),k);
  must(p.writesEnabled===false&&p.authorityStatus==='unverified'&&p.shiftState==='unknown','phase0_readonly');
  must(['ok','blocked'].includes(p.readStatus),'read_status');
  must(Number.isSafeInteger(p.observedAt)&&p.observedAt>0,'observed_at');
  must(plain(p.elapsedMs)&&Object.keys(p.elapsedMs).every(k=>ELAPSED.has(k)&&Number.isSafeInteger(p.elapsedMs[k])&&p.elapsedMs[k]>=0&&p.elapsedMs[k]<=120000),'elapsed');
  must(p.observedCounterBranchNo===null||(Number.isSafeInteger(p.observedCounterBranchNo)&&p.observedCounterBranchNo>=0&&p.observedCounterBranchNo<=1000000),'counter_branch');
  must(p.dbIdentityHash===null||typeof p.dbIdentityHash==='string'&&HEX.test(p.dbIdentityHash),'db_identity');
  must(p.schemaFingerprint===null||typeof p.schemaFingerprint==='string'&&HEX.test(p.schemaFingerprint),'schema_identity');
  must(p.sqlProductVersion===null||typeof p.sqlProductVersion==='string'&&SQLVER.test(p.sqlProductVersion),'sql_identity');
  must(p.businessDate===null||day(p.businessDate),'business_day');
  const scope=p.deviceRole==='central'?[...BRANCHES.keys()]:[p.branchNo];
  must(Array.isArray(p.readBranches)&&p.readBranches.length<=scope.length&&new Set(p.readBranches).size===p.readBranches.length&&p.readBranches.every(b=>scope.includes(b)),'read_branches');
  must(Array.isArray(p.branchReadEvidence)&&p.branchReadEvidence.length===p.readBranches.length,'read_evidence');
  const seen=new Set();
  for(const e of p.branchReadEvidence){
    must(plain(e)&&Object.keys(e).length===3&&['branchNo','day','matchingRowObserved'].every(k=>owns(e,k))&&p.readBranches.includes(e.branchNo)&&!seen.has(e.branchNo)&&day(e.day)&&typeof e.matchingRowObserved==='boolean','read_evidence');
    seen.add(e.branchNo);
  }
  must(Array.isArray(p.capabilities)&&p.capabilities.length<=1&&p.capabilities.every(c=>c==='orders.read'),'read_only_capability');
  if(p.readStatus==='ok'){
    must(p.failurePhase===null&&p.dbIdentityHash&&p.schemaFingerprint&&p.sqlProductVersion&&p.businessDate&&p.observedCounterBranchNo!==null&&p.capabilities.length===1,'ok_missing_evidence');
    must(p.deviceRole==='central'||p.observedCounterBranchNo===p.branchNo,'branch_counter_mismatch');
    must(scope.every(b=>p.readBranches.includes(b))&&p.branchReadEvidence.every(e=>e.day===p.businessDate),'ok_incomplete_scope');
  } else {
    must(FAILURES.has(p.failurePhase)&&p.businessDate===null&&p.capabilities.length===0,'blocked_cannot_claim_readiness');
  }
  return structuredClone(p);
}
// Review applies only to locally obtained JSON with independent operator/device validation.
// An unsigned uploaded JSON is evidence for planning, never an authorization.
export function reviewBranchInventory(raws, {now, freshnessMs=120000, independentlyVerifiedBindings={}, reviewedAuthorities={}}={}) {
  must(Array.isArray(raws)&&raws.length<=100,'inventory_size');
  must(Number.isSafeInteger(now)&&now>0&&Number.isSafeInteger(freshnessMs)&&freshnessMs>=1000&&freshnessMs<=3600000,'review_clock');
  const probes=raws.map(parseBranchProbe), ids=new Set(), pos=new Set();
  const reviewed=probes.map(p=>{
    must(!ids.has(p.deviceId),'duplicate_device_id');ids.add(p.deviceId);
    if(p.dbIdentityHash){const k=p.dbIdentityHash+':'+p.posId;must(!pos.has(k),'duplicate_db_pos');pos.add(k);}
    const reasons=[];
    const binding=owns(independentlyVerifiedBindings,p.deviceId)?independentlyVerifiedBindings[p.deviceId]:null;
    const expectedKeys=['deviceRole','branchNo','posId','dbIdentityHash','schemaFingerprint','sqlProductVersion','monitorVersion','writerVersion'];
    if(!binding||binding.operatorVerified!==true||expectedKeys.some(k=>binding[k]!==p[k]))reasons.push('device_binding_unverified');
    if(p.readStatus!=='ok')reasons.push('read_blocked');
    if(p.observedAt>now||now-p.observedAt>freshnessMs)reasons.push('stale_or_future_observation');
    const a=p.dbIdentityHash&&owns(reviewedAuthorities,p.dbIdentityHash)?reviewedAuthorities[p.dbIdentityHash]:null;
    if(!a||a.reviewed!==true||typeof a.id!=='string'||!SAFE.test(a.id))reasons.push('topology_unverified');
    const scope=p.deviceRole==='central'?[1,2,3]:[p.branchNo];
    if(scope.some(b=>!p.branchReadEvidence.some(e=>e.branchNo===b&&e.matchingRowObserved)))reasons.push('visibility_incomplete');
    return {deviceId:p.deviceId,deviceRole:p.deviceRole,branchNo:p.branchNo,posId:p.posId,dbIdentityHash:p.dbIdentityHash,
      businessDate:p.businessDate,observedAt:p.observedAt,readBranches:[...p.readBranches],
      visibleBranches:p.branchReadEvidence.filter(e=>e.matchingRowObserved).map(e=>e.branchNo),
      probeVerifiedForReview:reasons.length===0, reasons, writesEnabled:false,
      enrollState:'requires_separate_approved_enrollment'};
  });
  const groups=new Map();
  for(const r of reviewed){if(!r.dbIdentityHash)continue; const g=groups.get(r.dbIdentityHash)||{dbIdentityHash:r.dbIdentityHash,deviceIds:[],visibleBranches:new Set()};g.deviceIds.push(r.deviceId);r.visibleBranches.forEach(b=>g.visibleBranches.add(b));groups.set(r.dbIdentityHash,g);}
  return {mode:'phase0_review_only',writesEnabled:false, devices:reviewed,
    branches:[...BRANCHES].map(([branchNo,name])=>({branchNo,name,
      centralVisibility:reviewed.some(r=>r.deviceRole==='central'&&r.visibleBranches.includes(branchNo)),
      physicalDeviceReviewReady:reviewed.some(r=>r.deviceRole==='branch'&&r.branchNo===branchNo&&r.probeVerifiedForReview),
      writesEnabled:false})),
    topologyCandidates:[...groups.values()].map(g=>({...g,visibleBranches:[...g.visibleBranches].sort(),status:'requires_independent_topology_review'}))};
}
export function enrollmentReviewPlan(raw) {
  const p=parseBranchProbe(raw);
  return {state:'review_required',deviceId:p.deviceId,deviceRole:p.deviceRole,branchNo:p.branchNo,posId:p.posId,readStatus:p.readStatus,
    checks:['confirm_physical_device','verify_sql_identity_and_role','prove_data_authority_and_replication','confirm_current_monitor_writer_version','confirm_baseline','approve_enrollment_separately'],
    writesEnabled:false, credentialIssued:false};
}
