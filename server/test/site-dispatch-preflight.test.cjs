'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/site.js'),'utf8');
const panel=fs.readFileSync(path.join(__dirname,'../../extension-3/site-panel.js'),'utf8');
const piece=(s,a,b)=>{ const start=s.indexOf(a), end=s.indexOf(b,start); assert.ok(start>=0 && end>start); return s.slice(start,end); };
const now=Date.parse('2026-12-06T22:02:00Z'), stamp=mins=>new Date(now+mins*60000).toISOString();
const nasr='nasr-city', mad='madinaty-craft-zone', names={[nasr]:'مدينة نصر',[mad]:'مدينتي'};
const order=(id=101,branchId=nasr,extra={})=>({id,branchId,fulfillment:'delivery',stage:1,createdAt:now/1000-600,...extra});
const pos=(no=700,tag=101,branch=nasr,extra={})=>({no,tag:String(tag),branch:names[branch],kind:'الموقع',at:stamp(-8),out:stamp(-2),pilot:'أحمد محمود',...extra});
const job=(ref=101,orderNo=700,payload={},result={},state='auto_done')=>({ref,state,payload:JSON.stringify({db:'live',branchNo:2,...payload}),result:JSON.stringify({orderNo,...result})});
async function run(orders,{online=[],lateOut=[],manual=[],jobs=[],cancels=[],cancelNotes=[],age=0,driverNames={}}={}) {
 const db={prepare:q=>({all:async(...params)=>{
   if(q.includes('orders_days')) {
     assert.deepEqual(params,['2026-12-07','2026-12-06',now-300000]);
     return now-age>=params[2]?[{data:JSON.stringify({online,lateOut,cancels,cancelNotes})}]:[];
   }
   if(q.includes('site_links')) return manual.filter(r=>params.includes(r.site_id));
   if(q.includes('transfer_jobs')) return jobs.filter(r=>params.includes(String(r.ref)));
   throw Error(q);
 }})};
 const {referenceEvidence}=await import('../src/order-identifiers.js');
 const js=piece(source,'  async function dispatchFromApex(','  async function writeBatches(');
 const ctx={db,referenceEvidence,app:{apexNameMap:async()=>driverNames},APEX_BRANCH_LABELS:{[nasr]:/^مدينة نصر$/,[mad]:/^مدينتي$/},
   SITE_BRANCH_OF_APEX:{2:nasr,3:mad}, SITE_DRIVER_NAMES:new Map(),textOf:v=>String(v??''),
   siteCancelled:s=>s==='cancelled',siteDelivered:(_,s)=>s==='completed',
   businessDay:()=> '2026-12-07',addDays:()=> '2026-12-06', parseJson:(s,d)=>{try{return JSON.parse(s)}catch{return d}},
   westernDigits:v=>String(v??'').replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)),
   PICKUP_PILOT:/^استلام(?: |$)/,GENERIC_SITE_PILOT:/^(?:موقعنا|فيزا|استلام)(?: |$)/};
 const value=await vm.runInNewContext(js+'; dispatchFromApex',ctx)(orders,now);
 return {commands:JSON.parse(JSON.stringify(value)),diag:JSON.parse(JSON.stringify(value.diag))};
}
test('Nasr and Madinaty can receive simultaneous unique delivery commands',async()=>{
 const {commands}=await run([order(),order(102,mad)],{online:[pos(),pos(701,102,mad)]});
 assert.deepEqual(commands,[{orderId:101,driver:'أحمد محمود'},{orderId:102,driver:'أحمد محمود'}]);
});
for (const [label,orders,opts,reason] of [
 ['existing driver', [order(101,nasr,{driver:'محمود'})], {online:[pos()]},'closed'],
 ['already out', [order(101,nasr,{stage:3})], {online:[pos()]},'closed'],
 ['already delivered', [order(101,nasr,{status:'completed'})], {online:[pos()]},'closed'],
 ['website cancellation', [order(101,nasr,{status:'cancelled'})], {online:[pos()]},'closed'],
 ['unknown fulfillment', [order(101,nasr,{fulfillment:'unknown'})], {online:[pos()]},'closed'],
 ['stale Apex snapshot', [order()], {online:[pos()],age:300001},'noApex'],
 ['non-website entry with same tag', [order()], {online:[pos(700,101,nasr,{kind:'طلبات'})]},'noApex'],
 ['wrong branch with same tag', [order()], {online:[pos(700,101,mad)]},'noMatch'],
 ['no exact reference', [order()], {online:[pos(700,999)]},'noMatch'],
 ['two distinct Apex orders with one matching reference', [order()], {online:[pos(),pos(701)]},'many'],
 ['cancellation event', [order()], {online:[pos()],cancels:[{no:700}]},'cancelled'],
 ['cancellation note', [order()], {online:[pos()],cancelNotes:[{no:700}]},'cancelled'],
 ['missing exit time', [order()], {online:[pos(700,101,nasr,{out:''})]},'missingDeparture'],
 ['unparseable exit time', [order()], {online:[pos(700,101,nasr,{out:'unavailable'})]},'missingDeparture'],
 ['exit before entry', [order()], {online:[pos(700,101,nasr,{out:stamp(-9)})]},'departureTime'],
 ['exit unexpectedly in future', [order()], {online:[pos(700,101,nasr,{out:stamp(2)})]},'departureTime'],
 ['exit excessively before website order', [order()], {online:[pos(700,101,nasr,{out:stamp(-191),at:null})]},'departureTime'],
 ['non-driver row', [order()], {online:[pos(700,101,nasr,{pilot:'فيزا'})]},'deliveryPilot'],
 ['unmapped numeric pilot code', [order()], {online:[pos(700,101,nasr,{pilot:'847'})]},'deliveryPilot'],
 ['pickup assigned to delivery name', [order(101,nasr,{fulfillment:'pickup'})], {online:[pos()]},'pickupPilot'],
 ['fallback came from the other branch', [order()], {online:[pos(700,101,nasr,{out:''})],lateOut:[pos(700,101,mad)]},'missingDeparture'],
 ['preview cannot make a dispatch link', [order()], {online:[pos(700,999)],jobs:[job(101,700,{}, {preview:true})]},'noMatch'],
 ['test write cannot make a dispatch link', [order()], {online:[pos(700,999)],jobs:[job(101,700,{db:'test'})]},'noMatch'],
 ['wrong branch writer cannot make a dispatch link', [order()], {online:[pos(700,999)],jobs:[job(101,700,{branchNo:3})]},'noMatch'],
 ['manual link must not fall back on an alternate order', [order()], {online:[pos()],manual:[{site_id:101,apex_no:900}]},'noMatch'],
]){
 test('blocks '+label,async()=>{ const {commands,diag}=await run(orders,opts); assert.deepEqual(commands,[]); assert.equal(reason==='closed'?diag.open:(diag[reason]??diag.blocked[reason]),reason==='closed'?0:1); });
}
test('pickup sends no driver name and is kept separate from delivery',async()=>{
 const {commands}=await run([order(101,nasr,{fulfillment:'pickup'})],{online:[pos(700,101,nasr,{pilot:'استلام الفرع'})]});
 assert.deepEqual(commands,[{orderId:101,pickup:true}]);
});
test('resolves a mapped Apex pilot and Arabic-digit tag',async()=>{
 const {commands}=await run([order()],{online:[pos(700,'#١٠١',nasr,{pilot:'847'})],driverNames:{847:'يوسف ربيع'}});
 assert.deepEqual(commands,[{orderId:101,driver:'يوسف ربيع'}]);
});
test('does not dispatch two website orders mapped to the same Apex order',async()=>{
 const {commands,diag}=await run([order(),order(102)],{online:[pos()],manual:[{site_id:101,apex_no:700},{site_id:102,apex_no:700}]});
 assert.deepEqual(commands,[]);assert.equal(diag.sent,0);
});
test('manual link overrides a different exact reference',async()=>{
 const {commands}=await run([order()],{online:[pos(),pos(701,999,nasr,{pilot:'يوسف ربيع'})],manual:[{site_id:101,apex_no:701}]});
 assert.deepEqual(commands,[{orderId:101,driver:'يوسف ربيع'}]);
});
test('uses an eligible fresh late-out event from the same branch',async()=>{
 const {commands}=await run([order()],{online:[pos(700,101,nasr,{out:''})],lateOut:[pos(700,101,nasr,{pilot:'يوسف ربيع'})],age:300000});
 assert.deepEqual(commands,[{orderId:101,driver:'يوسف ربيع'}]);
});
test('browser lock ignores hidden forms but protects an operator using a visible one',()=>{
 const doc={activeElement:null,querySelectorAll:()=>[]};
 const C={window:{getComputedStyle:x=>x.style||{}},document:doc};
 const {editingBlock,visibleForEditing}=vm.runInNewContext(piece(panel,'  const visibleForEditing','  const isEditing')+'; ({editingBlock,visibleForEditing})',C);
 const make=(style,parentElement=null)=>({style,parentElement,matches:s=>s.startsWith('select')});
 const hidden=make({display:'none'});const hiddenChild=make({},hidden);doc.activeElement=hiddenChild;
 assert.equal(visibleForEditing(hiddenChild),false);assert.equal(editingBlock(null),null);
 doc.activeElement=make({});assert.equal(editingBlock(null),'typing');
});
test('browser lock distinguishes its own dialog from a separate manual edit',()=>{
 const focus={parentElement:null,matches:s=>s.startsWith('select')};
 const make=owner=>({parentElement:null,matches:()=>false,contains:node=>node===owner});
 const doc={activeElement:focus,modals:[make(focus)],querySelectorAll(){return this.modals}};
 const edit=vm.runInNewContext(piece(panel,'  const visibleForEditing','  const isEditing')+'; editingBlock',{document:doc,window:{getComputedStyle:()=>({})}});
 assert.equal(edit(focus),null);doc.modals.push(make(null));assert.equal(edit(focus),'dialog');
});
