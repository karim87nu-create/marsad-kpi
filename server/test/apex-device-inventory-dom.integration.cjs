const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {JSDOM}=require('jsdom');const {start}=require('./helpers.cjs');
const htmlRoot=path.resolve(__dirname,'../../sites/public/admin');
const tick=ms=>new Promise(r=>setTimeout(r,ms));
test('phase-0 panel through exact admin entry scripts and actual in-memory API (JSDOM)',{timeout:60000},async()=>{
 const t=await start({at:Date.now()}),requests=[];let dom,restrictedDom;
 try{
 const admin=await t.admin(),token=await t.login();
 const anon=await t.call('GET','/api/system/watch');assert.equal(anon.status,401);
 const created=await admin('POST','/api/admin-access',{name:'Fixture viewer',role:'viewer',password:'0987654321',confirmation:'0987654321',perms:['live']});assert.equal(created.status,200);
 const viewer=await t.login('0987654321');assert.equal((await t.call('GET','/api/system/watch',{headers:{'x-admin-password':viewer}})).status,403);
 for(const k of ['orders_alive_at','apex_writer_seen','site_panel_at','site_board_tagamoa-cloud_at','site_board_nasr-city_at'])t.app.db.raw.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run(k,String(t.clock.now-5000));
 function startDOM(token){
   const d=new JSDOM(fs.readFileSync(path.join(htmlRoot,'index.html'),'utf8'),{url:'http://localhost/admin/#system',runScripts:'outside-only',pretendToBeVisual:true});
   const w=d.window,context=d.getInternalVMContext(),modules=new Map();w.sessionStorage.setItem('marsadAdminToken',token);w.MARSAD_API=t.base;
   const timers=new Set(),pending=new Set(),nativeInterval=w.setInterval.bind(w);
   w.setInterval=(...args)=>{const id=nativeInterval(...args);timers.add(id);return id;};
   w.fetch=(url,opts={})=>{
     requests.push({path:new URL(url).pathname,method:opts.method||'GET'});
     const r=(async()=>{const response=await fetch(url,opts);const payload=await response.text();return new Response(payload,{status:response.status,headers:response.headers});})();
     pending.add(r);r.finally(()=>pending.delete(r)).catch(()=>{});return r;
   };
   d.cleanup=async()=>{for(const id of timers)w.clearInterval(id);for(let i=0;i<10&&pending.size;i++){await Promise.allSettled([...pending]);await tick(10);}await tick(100);w.close();};
   w.eval('window.structuredClone = x => JSON.parse(JSON.stringify(x));'); w.confirm=()=>false;w.alert=()=>{};w.HTMLElement.prototype.scrollIntoView=function(){};
   async function resolveModule(specifier,parent){
     const u=new URL(specifier,parent||'http://localhost/admin/');
     const name=u.pathname.split('/').pop();assert.ok(['apex-device-review.js','apex-device-inventory.js'].includes(name),'dynamic imports restricted to phase0 test assets');
     if(!modules.has(name)){
       const m=new vm.SourceTextModule(fs.readFileSync(path.join(htmlRoot,name),'utf8'),{context,identifier:u.href,importModuleDynamically:(s,m)=>resolveModule(s,m.identifier)});
       modules.set(name,m);await m.link((s,m)=>resolveModule(s,m.identifier));await m.evaluate();
     }
     return modules.get(name);
   }
   const files=[...w.document.querySelectorAll('script[src]')].map(n=>n.getAttribute('src').split('?')[0]).filter(n=>n!=='config.js');
   for(const f of files){const script=new vm.Script(fs.readFileSync(path.join(htmlRoot,f),'utf8'),{filename:f,importModuleDynamically:s=>resolveModule(s)});script.runInContext(context);}
   return d;
 }
 dom=startDOM(token);const w=dom.window,$=id=>w.document.getElementById(id);
 const until=async f=>{for(let i=0;i<300;i++){if(f())return;await tick(10);}throw Error('UI did not finish: '+$('error').textContent+' / '+$('apexDeviceInventoryHost').textContent);};
 await until(()=>!$('app').hidden&&!$('apexDeviceInventoryPanel').hidden&&$('sysWatch').querySelector('table'));
 assert.equal(requests.filter(r=>r.path==='/api/system/watch').length,1);
 const before=requests.filter(r=>r.method!=='GET').length;
 $('apexDeviceInventoryOpen').click();const host=$('apexDeviceInventoryHost');await until(()=>host.querySelector('input[type=file]'));
 assert.match(host.textContent,/قراءة ومراجعة فقط/);assert.match(host.textContent,/إشارة القراءة المركزية وليست إثبات اتصال كل جهاز/);
 const day='2026-12-30',fixture={spec:'marsad.apex.phase0.probe-v2',deviceId:'fixture-central',deviceRole:'central',branchNo:0,posId:22,dbIdentityHash:'a'.repeat(64),schemaFingerprint:'b'.repeat(64),sqlProductVersion:'11.0.6020.0',agentVersion:'0.2.0',monitorVersion:'1',writerVersion:'1',businessDate:day,shiftState:'unknown',readStatus:'ok',observedAt:Date.now()-1000,observedCounterBranchNo:1,readBranches:[1,2,3],branchReadEvidence:[1,2,3].map(branchNo=>({branchNo,day,matchingRowObserved:true})),capabilities:['orders.read'],elapsedMs:{connectMs:5},failurePhase:null,writesEnabled:false,authorityStatus:'unverified'};
 const input=host.querySelector('input[type=file]'),load=[...host.querySelectorAll('button')].find(x=>x.textContent==='مراجعة الملفات المختارة');
 const choose=obj=>Object.defineProperty(input,'files',{value:[{size:500,text:async()=>JSON.stringify(obj)}],configurable:true});
 choose(fixture);load.click();await until(()=>host.textContent.includes('fixture-central'));
 assert.equal([...host.querySelectorAll('td')].filter(x=>x.textContent==='مرصودة بملف').length,3);
 assert.equal([...host.querySelectorAll('td')].filter(x=>x.textContent==='غير مثبت').length,3);
 assert.match(host.textContent,/لا يُعد أي جهاز متصلًا فعليًا/);
 choose({...fixture,deviceId:'<img src=x onerror=alert(1)>',writesEnabled:true});load.click();await until(()=>host.textContent.includes('ملف غير صالح'));
 assert.equal(host.querySelectorAll('img').length,0);assert.match(host.textContent,/fixture-central/);
 assert.equal(requests.filter(r=>r.path==='/api/system/watch').length,1);
 assert.equal(requests.filter(r=>r.method!=='GET').length,before);
 assert.equal(requests.filter(r=>r.path==='/api/system/branch-devices').length,0);
 // The registry is only read when the administrator explicitly opens it.
 t.app.db.raw.exec(fs.readFileSync(path.resolve(__dirname,'../../deployment/apex/branch-connector/001_registry_candidate.sql'),'utf8'));
 const findButton=text=>[...host.querySelectorAll('button')].find(x=>x.textContent===text);
 findButton('ربط أجهزة الفروع للقراءة فقط').click();
 await until(()=>host.textContent.includes('لم يصدر رمز ربط'));
 const hname=host.querySelector('input[aria-label="اسم جهاز سيرفر SQL"]');hname.value='fixture-actual-host';
 findButton('إصدار رمز ربط لمرة واحدة').click();
 await until(()=>host.querySelector('code')&&host.textContent.includes('الرمز صادر'));
 const code=host.querySelector('code').textContent;assert.match(code,/^[a-f0-9]{64}$/);
 const crypto=require('node:crypto'),{privateKey,publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048,publicExponent:65537});
 const branchProbe={...fixture,deviceId:'branch-device',deviceRole:'branch',branchNo:1,observedCounterBranchNo:1,readBranches:[1],branchReadEvidence:[{branchNo:1,day,matchingRowObserved:true}],observedAt:t.clock.now};
 const payload=JSON.stringify({type:'enroll',deviceId:'branch-device',branchNo:1,host:'fixture-actual-host',code,publicN:publicKey.export({format:'jwk'}).n,at:t.clock.now,probe:branchProbe});
 const response=await t.call('POST','/api/branch-connector/enroll',{body:{payload,signature:crypto.sign('sha256',Buffer.from(payload),privateKey).toString('base64url')}});
 assert.equal(response.status,200);
 findButton('تحديث حالة الربط').click();await until(()=>host.textContent.includes('ينتظر اعتماد القراءة'));assert.equal(host.querySelector('code'),null);
 const hash=host.querySelector('input[placeholder="DbIdentityHash من التقرير المستقل"]'), schema=host.querySelector('input[placeholder="SchemaFingerprint من التقرير المستقل"]');
 findButton('اعتماد القراءة').click();assert.match(host.textContent,/لازم تطابق/);
 hash.value=branchProbe.dbIdentityHash;schema.value=branchProbe.schemaFingerprint;host.querySelector('input[type="checkbox"]').checked=true;
 findButton('اعتماد القراءة').click();await until(()=>host.textContent.includes('متصل للقراءة فقط'));
 assert.equal((await admin('GET','/api/system/branch-devices')).body.devices[0].connectedReadOnly,true);
 $('logout').click();await until(()=>$('app').hidden);assert.equal(host.innerHTML,'');
 restrictedDom=startDOM(viewer);const rw=restrictedDom.window;
 for(let i=0;i<200&&rw.document.getElementById('app').hidden;i++)await tick(10);
 assert.equal(rw.document.getElementById('app').hidden,false);
 assert.equal(rw.document.getElementById('apexDeviceInventoryPanel').hidden,true);
 await tick(600);
 }finally{await dom?.cleanup();await restrictedDom?.cleanup();await t.close();}
});
