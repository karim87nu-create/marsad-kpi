const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');const {start}=require('./helpers.cjs');
test('admin from/to selection loads the selected period in summary and followup',async()=>{
 const t=await start({at:Date.now()}),requests=[];let dom;
 try {
  const admin=await t.admin(); const employee=await t.employee(admin); const session=await t.session(); await t.event(session.token,'heartbeat',{state:'ready'});
  const sid=t.app.db.raw.prepare('SELECT id FROM employee_sessions ORDER BY id DESC LIMIT 1').get().id;
  const requestId='break-request:'+crypto.randomUUID();
  t.app.db.raw.prepare("INSERT INTO break_requests (id,employee_id,session_id,extension,reason_id,reason,request_kind,requested_minutes,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(requestId,employee.id,sid,'101','2','Extra','additional',15,'pending',t.clock.now);
  const token=await t.login();const root=path.join(__dirname,'../../sites/public/admin');
  dom=new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'),{url:'http://localhost/admin/',runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window;w.sessionStorage.setItem('marsadAdminToken',token);w.MARSAD_API=t.base;w.fetch=(url,opts)=>{requests.push(String(url));return fetch(url,opts)};
  w.confirm=()=>false;w.alert=x=>{throw Error(x)};
  for(const f of ['charts.js','xlsx.js','page-head.js','orders.js','site.js','insights.js','kpi.js','bot.js','roster.js','users.js','imports.js','qa.js','cs.js','complaints-sheet.js','reasons.js','ivr.js','agents.js','follow.js','exports.js','xlsx-read.js','forecast.js','arabicss-data.js','transfer-live.js','home.js','daily.js','trend.js','performance.js','app.js'])w.eval(fs.readFileSync(path.join(root,f),'utf8'));
  const until=async f=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,10));}throw Error('UI did not finish: '+w.document.getElementById('error').textContent)};
  await until(()=>!w.document.getElementById('app').hidden && requests.some(x=>x.endsWith('/api/live'))); await new Promise(r=>setTimeout(r,150));
  assert.equal(w.document.getElementById('breakRequests').closest('.view'),null,'pending banner is visible across sections');
  w.document.querySelector('[data-view="breaks"]').click();
  await until(()=>[...w.document.querySelectorAll('#pendingRequests button')].some(b=>b.textContent==='قبول البريك'));
  assert.match(w.document.getElementById('pendingRequests').textContent,/البريك رقم1.*متاحين بعد الموافقة0/s,'the facts are next to the decision');
  [...w.document.querySelectorAll('#pendingRequests button')].find(b=>b.textContent==='قبول البريك').click();
  await until(()=>t.app.db.raw.prepare('SELECT status FROM break_requests WHERE id=?').get(requestId).status==='approved');
  await until(()=>w.document.getElementById('breakRequestHistory').textContent.includes('موافق عليه'));
  w.document.querySelector('[data-view="day"]').click();
  w.document.getElementById('day').value='2026-10-20';w.document.getElementById('dayTo').value='2026-10-21';w.document.getElementById('applyRange').click();
  await until(()=>requests.some(x=>x.endsWith('/api/day?from=2026-10-20&to=2026-10-21')));
  await until(()=>w.document.getElementById('sync').textContent.includes('آخر تحديث'));
  assert.equal(w.document.getElementById('error').hidden,true,w.document.getElementById('error').textContent);
  w.document.querySelector('[data-view="followup"]').click();
  await until(()=>requests.some(x=>x.endsWith('/api/reviews?from=2026-10-20&to=2026-10-21')));
  w.document.getElementById('dayTo').value='2026-10-19';w.document.getElementById('applyRange').click();assert.equal(w.document.getElementById('error').hidden,false);
  // مؤشرات الأداء: its own section, the period presets, the scorecards and both tables.
  w.document.querySelector('[data-view="kpi"]').click();
  await until(()=>requests.some(x=>x.includes('/api/kpi?from=')) && w.document.querySelector('#kpiEmployees table') && w.document.querySelector('#kpiBranches table'));
  assert.equal(w.document.querySelector('#nav .tabset[data-sec="team"]').hidden,false);
  assert.match(w.document.getElementById('kpiTeamCards').textContent,/الرد خلال 10 ثواني/);
  // تصدير Excel وطباعة في رأس كل صفحة: الجداول الظاهرة بس، من غير شرح.
  assert.ok(w.document.querySelectorAll('.pghead .pghead-tools button').length>=40,'every page has export + print');
  let blobs=[];w.URL.createObjectURL=b=>{blobs.push(b);return 'blob:x'};w.URL.revokeObjectURL=()=>{};w.HTMLAnchorElement.prototype.click=function(){};
  w.document.querySelector('#view-kpi .pghead-tools button').click();
  assert.equal(blobs.length,1,'kpi page exported one workbook');assert.ok(blobs[0].size>500);
  // Percent cells stay in percent (35% is 35, not 0.35), mixed columns keep their text, and the file name carries the chosen period.
  { const v=w.document.getElementById('view-kpi'),tb=w.document.createElement('table');tb.innerHTML='<tr><th>أ</th><th>ب</th></tr><tr><td>35%</td><td>٧٥٪</td></tr><tr><td>40%</td><td>—</td></tr>';
    v.append(tb);const got=[];const old=w.MarsadXlsx.download;w.MarsadXlsx.download=(n,sh)=>got.push([n,sh]);
    w.document.getElementById('day').value='2026-10-20';w.document.getElementById('dayTo').value='2026-10-21';
    w.document.querySelector('#view-kpi .pghead-tools button').click();w.MarsadXlsx.download=old;tb.remove();
    const sh=got[0][1].find(x=>x.rows.length===2&&x.columns[0].type==='percent');
    assert.ok(sh,'percent column typed');assert.equal(JSON.stringify(sh.rows.map(r=>r[0])),"[35,40]");assert.match(got[0][0],/2026-10-20 إلى 2026-10-21/); }
  // The customer-service page header must use the full workbook, not the generic paginated table export.
  await admin('POST', '/api/cs', { day: '2026-10-20', platform: 'الكول سنتر', branch: 'التجمع', complaint: 'تأخير' });
  await admin('POST', '/api/cs', { day: '2026-10-21', platform: 'وفرها', branch: 'التجمع', rating: 5 });
  w.document.querySelector('[data-view="cs"]').click();
  await until(()=>!w.document.getElementById('view-cs').hidden && w.document.querySelector('#csTable table'));
  const csFiles=[]; const grid=w.MarsadXlsx.grid; w.MarsadXlsx.grid=(name,sheets)=>csFiles.push({name,sheets});
  const csButton=w.document.querySelector('#view-cs .pghead-tools button');
  assert.match(csButton.textContent,/الشكاوى والتقييمات/);
  csButton.click(); await until(()=>csFiles.length===1 && !csButton.disabled);w.MarsadXlsx.grid=grid;
  assert.match(csFiles[0].name,/2026-10-20_2026-10-21/);
  assert.equal(csFiles[0].sheets.find(s=>s.name==='الشكاوى').rows[1][6], 'تأخير');
  assert.equal(csFiles[0].sheets.find(s=>s.name==='التقييمات').rows[1][6], 5);
  w.document.querySelector('[data-view="kpi"]').click();
  w.document.querySelector('[data-range="week"]').click();
  await until(()=>/آخر|الفترة/.test(w.document.getElementById('kpiPeriod').textContent) && w.document.getElementById('day').value!==w.document.getElementById('dayTo').value);
  // التشغيل الآلي: the Talabat screens, the Apex writer and the stops moved out of «الإدارة».
  w.document.querySelector('[data-view="auto"]').click();
  await until(()=>!w.document.getElementById('view-auto').hidden
    && w.document.getElementById('apexCancelStatus').textContent
    && w.document.getElementById('apexAreasTable').textContent);
  assert.equal(w.document.getElementById('autoWatch'), null, 'the parts\' status is on «حالة النظام» only');
  assert.ok(w.document.getElementById('view-auto').contains(w.document.getElementById('apexWriterPanel')));
  assert.ok(w.document.getElementById('view-auto').contains(w.document.getElementById('stockPanel')));
 }finally{await new Promise(r=>setTimeout(r,150));dom?.window.close();await t.close();}
});
