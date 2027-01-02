// The branches' central page (/central/): its own sign-in, admin only, and no Marsad screen shows or links to it.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const {JSDOM}=require('jsdom');const {start}=require('./helpers.cjs');
const pub=path.resolve(__dirname,'../../sites/public'),root=path.join(pub,'central'),tick=ms=>new Promise(r=>setTimeout(r,ms));
test('Marsad screens carry no trace of the central page',()=>{
 for(const d of ['admin','transfer'])for(const f of fs.readdirSync(path.join(pub,d)).filter(f=>/\.(html|js)$/.test(f)))
  assert.doesNotMatch(fs.readFileSync(path.join(pub,d,f),'utf8'),/apexDevice|apex-device|branch-devices|\/central|مراجعة الأجهزة والفروع/,d+'/'+f);
});
test('central page: sign-in, code, approval, revoke, log, file review (JSDOM, real API)',{timeout:60000},async()=>{
 const t=await start({at:Date.now()}),requests=[];let dom;
 try{
 const admin=await t.admin();
 t.app.db.raw.exec(fs.readFileSync(path.resolve(__dirname,'../../deployment/apex/branch-connector/001_registry_candidate.sql'),'utf8'));
 await admin('POST','/api/admin-access',{name:'Viewer',role:'viewer',password:'0987654321',confirmation:'0987654321',perms:['live']});
 dom=new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'),{url:'http://localhost/central/',runScripts:'outside-only',pretendToBeVisual:true});
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true};dom.window.HTMLDialogElement.prototype.close=function(){this.open=false};
 const w=dom.window,context=dom.getInternalVMContext(),$=id=>w.document.getElementById(id),modules=new Map();
 w.confirm=()=>true;w.eval('window.structuredClone = x => JSON.parse(JSON.stringify(x));');
 w.fetch=async(u,o={})=>{const p=new URL(u,'http://localhost/').pathname,method=o.method||'GET';requests.push(method+' '+p);const r=await t.call(method,p,{headers:o.headers||{},body:o.body?JSON.parse(o.body):undefined});return {ok:r.status<400,status:r.status,json:async()=>r.body};};
 const mod=async(s,parent)=>{const u=new URL(s,parent||'http://localhost/central/'),name=path.basename(u.pathname);if(!modules.has(name)){const m=new vm.SourceTextModule(fs.readFileSync(path.join(root,name),'utf8'),{context,identifier:u.href,importModuleDynamically:(s,m)=>mod(s,m.identifier)});modules.set(name,m);await m.link((s,m)=>mod(s,m.identifier));await m.evaluate();}return modules.get(name);};
 const until=async f=>{for(let i=0;i<500;i++){if(f())return;await tick(10);}throw Error('UI did not finish: '+w.document.body.textContent.replace(/\s+/g,' ').slice(0,900));};
 const goTo=async(h,f)=>{w.location.hash='#'+h;await until(f);},there=()=>w.document.querySelector('[data-branch="1"]'),card=()=>there()||w.document.createElement('i'),btn=(x,box=card())=>[...box.querySelectorAll('button')].find(b=>b.textContent===x);
 await mod('app.js');assert.equal($('app').hidden,true);assert.equal($('login').hidden,false);assert.equal(requests.length,0);
 const signIn=async p=>{$('password').value=p;$('loginForm').dispatchEvent(new w.Event('submit',{cancelable:true}));};
 await signIn('0987654321');await until(()=>/لحساب المدير بس/.test($('loginError').textContent));assert.equal($('app').hidden,true);
 assert.ok(!requests.some(r=>r.includes('branch-devices')));
 await until(()=>!$('loginButton').disabled);
 await signIn('master-pass');await until(()=>!$('app').hidden&&w.document.querySelector('.strip'));
 assert.ok(!requests.some(r=>r.includes('branch-devices')),'the dashboard does not open the registry');await goTo('branches',there);
 assert.match($('view').textContent,/ولا فرع متصل/);assert.equal(w.document.querySelectorAll('[data-branch]').length,3);assert.match(w.document.querySelector('[data-centre]').textContent,/الكول سنتر/);
 assert.deepEqual([...$('nav').querySelectorAll('a')].filter(a=>!a.hidden).map(a=>a.getAttribute('href')),['#home','#orders','#match','#log','#branches'],'no page that does nothing yet');
 card().querySelector('input').value='fixture-host';btn('اعمل رمز ربط').click();await until(()=>card().querySelector('.code'));
 const code=card().querySelector('.code').textContent;assert.match(code,/^[a-f0-9]{64}$/);
 const {privateKey,publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048,publicExponent:65537}),day='2026-12-30';
 const probe={spec:'marsad.apex.phase0.probe-v2',deviceId:'branch-device',deviceRole:'branch',branchNo:1,posId:22,dbIdentityHash:'a'.repeat(64),schemaFingerprint:'b'.repeat(64),sqlProductVersion:'9.0.5000.0',agentVersion:'0.2.0',monitorVersion:'1',writerVersion:'1',businessDate:day,shiftState:'unknown',readStatus:'ok',observedAt:t.clock.now,observedCounterBranchNo:1,readBranches:[1],branchReadEvidence:[{branchNo:1,day,matchingRowObserved:true}],capabilities:['orders.read'],elapsedMs:{connectMs:1},failurePhase:null,writesEnabled:false,authorityStatus:'unverified'};
 const payload=JSON.stringify({type:'enroll',deviceId:'branch-device',branchNo:1,host:'fixture-host',code,publicN:publicKey.export({format:'jwk'}).n,at:t.clock.now,probe});
 assert.equal((await t.call('POST','/api/branch-connector/enroll',{body:{payload,signature:crypto.sign('sha256',Buffer.from(payload),privateKey).toString('base64url')}})).status,200);
 $('refresh').click();await until(()=>/مستني اعتمادك/.test(card().textContent));assert.equal(card().querySelector('.code'),null);
 const [h1,h2,chk]=card().querySelectorAll('input');chk.checked=true;h1.value='c'.repeat(64);h2.value='b'.repeat(64);btn('اعتماد القراءة').click();
 await until(()=>/مش مطابقين/.test($('error').textContent));assert.equal((await admin('GET','/api/system/branch-devices')).body.devices[0].state,'pending');
 h1.value='a'.repeat(64);btn('اعتماد القراءة').click();await until(()=>/1 من 3/.test($('view').textContent));
 btn('إلغاء الربط').click();await until(()=>/مش مربوط/.test(card().textContent));
 await goTo('log',()=>/الربط اتلغى/.test($('view').textContent));assert.match($('view').textContent,/القراءة اتعتمدت/);
 await goTo('actions',()=>/وظائف الإدارة المركزية/.test($('view').textContent));w.document.querySelector('#view tbody tr').click();assert.ok($('sheet').open);$('sheetClose').click();
 await goTo('branches',there);
 $('review').open=true;await until(()=>$('reviewHost').querySelector('input[type=file]'));
 const host=$('reviewHost'),input=host.querySelector('input[type=file]'),load=btn('مراجعة الملفات المختارة',host);
 const choose=o=>Object.defineProperty(input,'files',{value:[{size:500,text:async()=>JSON.stringify(o)}],configurable:true});
 choose({...probe,deviceId:'<img src=x>',writesEnabled:true});load.click();await until(()=>/ملف غير صالح/.test(host.textContent));assert.equal(host.querySelectorAll('img').length,0);
 choose(probe);load.click();await until(()=>host.textContent.includes('branch-device'));
 $('logout').click();assert.equal($('app').hidden,true);assert.equal($('view').children.length,0);assert.equal(host.innerHTML,'');
 await tick(300);
 }finally{dom?.window.close();await t.close();}
});
