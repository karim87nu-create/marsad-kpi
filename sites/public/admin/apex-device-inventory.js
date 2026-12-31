import { parseBranchProbe, reviewBranchInventory } from './apex-device-review.js';
const WATCH = [
 ['monitor','مرصد أبيكس المركزي','إشارة القراءة المركزية وليست إثبات اتصال كل جهاز'],
 ['writer','كاتب أبيكس المركزي','إشارة عامة للكاتب الحالي، ليست صلاحية كتابة أخرى'],
 ['siteBoard-tagamoa-cloud','التجمع','لوحة الموقع فقط'],
 ['siteBoard-nasr-city','مدينة نصر','لوحة الموقع فقط'],
 ['siteBoard-madinaty-craft-zone','مدينتي','لوحة الموقع فقط']
];
const REASON = {
 device_binding_unverified:'هوية الجهاز تحتاج تحقق', topology_unverified:'مصدر قاعدة البيانات يحتاج تحقق',
 read_blocked:'الفحص متوقف', stale_or_future_observation:'الفحص قديم أو وقت الجهاز غير مطابق',
 visibility_incomplete:'الرؤية غير مكتملة'
};
const FAILURE = {
 connection:'اتصال أو TLS أو تسجيل دخول',read_only_rights:'صلاحية قراءة غير مؤكدة',identity:'هوية القاعدة',
 schema:'مخطط قاعدة البيانات',counter:'تحديد نقطة البيع والفرع',orders_read:'قراءة بيانات الأوردرات'
};
const BRANCH = { 0:'الكول سنتر / مركزي',1:'التجمع',2:'مدينة نصر',3:'مدينتي' };
const fmt = x => x ? new Date(x).toLocaleString('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'}) : 'غير متاح';
function el(tag,text,cls){const n=document.createElement(tag);if(text!=null)n.textContent=String(text);if(cls)n.className=cls;return n;}
function table(parent, headers, rows) {
 const scroll=el('div');scroll.style.overflowX='auto';const t=el('table'); const head=el('thead'), body=el('tbody'), h=el('tr');
 headers.forEach(x=>h.append(el('th',x)));head.append(h);
 rows.forEach(row=>{const r=el('tr');for(const x of row)r.append(el('td',x));body.append(r);});t.append(head,body);scroll.append(t);parent.append(scroll);
}
export function mountApexDeviceInventory(host, { isAdmin, watchParts=[] }) {
 if(!isAdmin()) return null;
 let disposed=false, imported=[], watch=[], turn=0, selected='all';
 host.replaceChildren();
 const summary=el('div',null,'muted'), live=el('div'), probe=el('div'), note=el('p','','muted'); note.setAttribute('role','status');
 const filters=el('div',null,'filters'), picker=el('select');picker.setAttribute('aria-label','الفرع');
 for(const [v,title] of [['all','كل الفروع'],[0,BRANCH[0]],[1,BRANCH[1]],[2,BRANCH[2]],[3,BRANCH[3]]]){const o=el('option',title);o.value=String(v);picker.append(o);}
 const label=el('label','ملفات فحص الأجهزة (JSON) '), f=el('input');f.type='file';f.accept='.json,application/json';f.multiple=true;label.append(f);
 const load=el('button','مراجعة الملفات المختارة','secondary');load.type='button';
 const clear=el('button','إفراغ المراجعة','ghost small');clear.type='button';
 filters.append(picker,label,load,clear); host.append(summary,live,el('h3','مراجعة هوية أجهزة أبيكس'),el('p','الملفات بتتراجع داخل المتصفح فقط، لا تُرفع للسيرفر ولا تُحفظ. اختر ملفات الفحص الحديثة من الأجهزة.','muted'),filters,note,probe);
 function allowed(){return !disposed&&isAdmin();}
 function renderWatch(){
   live.replaceChildren(el('h3','الإشارات الحالية من حالة النظام'));
   table(live,['الجزء','الحالة','آخر إشارة','الدلالة'],WATCH.map(([id,name,desc])=>{
      const r=watch.find(x=>x.id===id);
      const status=!r||!r.last?'غير متاح':r.ok?'وصلت إشارة':'الإشارة قديمة';
      return [name,status,fmt(r?.last),desc];
   }));
 }
 function render(){
   if(!allowed())return;
   summary.textContent='قراءة ومراجعة فقط • الكتابة مقفولة • الربط الفعلي غير مؤكد';
   renderWatch();
   probe.replaceChildren();
   if(!imported.length){probe.append(el('p','لم يتم اختيار أي تقارير فحص. ظهور لوحة فرع لا يعني أن جهاز SQL في الفرع متصل.','muted'));return;}
   const review=reviewBranchInventory(imported,{now:Date.now()});
   const visible=review.devices.filter(d=>selected==='all'||String(d.branchNo)===selected);
   probe.append(el('h4','رؤية المركز مقابل الجهاز الفعلي'));
   table(probe,['الفرع','المركز يرى بيانات','جهاز الفرع','جاهزية الكتابة'],review.branches.filter(b=>selected==='all'||selected==='0'||String(b.branchNo)===selected).map(b=>[b.name,b.centralVisibility?'مرصودة بملف':'غير مثبتة',review.devices.some(d=>d.deviceRole==='branch'&&d.branchNo===b.branchNo)?'ملف موجود — يحتاج تحقق':'غير مثبت','مقفولة']));
   probe.append(el('h4','ملفات الفحص'));
   if(!visible.length){probe.append(el('p','لا توجد ملفات لهذا الاختيار.','muted'));return;}
   table(probe,['الجهاز','الفرع/الدور','POS','آخر فحص','القراءة','SQL','المرصد/الكاتب','سبب المراجعة'],visible.map(d=>{
     const p=imported.find(x=>x.deviceId===d.deviceId);
     return [d.deviceId,BRANCH[d.branchNo],d.posId,fmt(d.observedAt),p.readStatus==='ok'?'قرأ (حسب الملف)':'متعطل: '+(FAILURE[p.failurePhase]||'غير محدد'),p.sqlProductVersion||'—',p.monitorVersion+' / '+p.writerVersion,d.reasons.map(x=>REASON[x]||'تحقق مطلوب').join('، ')||'مراجعة مستقلة مطلوبة'];
   }));
   probe.append(el('p','مرشحات قواعد البيانات المشتركة: '+review.topologyCandidates.length+' (ليست إثباتًا لسلطة الكتابة). لا يُعد أي جهاز متصلًا فعليًا من هذا الملف وحده.','muted'));
 }
 function setWatch(parts){
  if(!allowed())return;
  watch=Array.isArray(parts)?parts.filter(p=>p&&WATCH.some(x=>x[0]===p.id)).map(p=>({id:p.id,ok:p.ok===true,last:typeof p.last==='string'&&Number.isFinite(Date.parse(p.last))?p.last:null})):[];render();
 }
 function doClear(){++turn;imported=[];f.value='';note.textContent='تم إفراغ المراجعة المحلية.';render();}
 load.onclick=async()=>{
    if(!allowed())return;
    const run=++turn, files=[...(f.files||[])]; load.disabled=true;
    try{
      if(!files.length||files.length>30||files.some(x=>x.size>65536)) throw Error('file_limit');
      const proposed=[];
      for(const file of files){const raw=JSON.parse(await file.text());proposed.push(parseBranchProbe(raw));}
      reviewBranchInventory(proposed,{now:Date.now()}); // catches duplicates+invalid batch before replacing.
      if(!allowed()||run!==turn)return;
      imported=proposed;note.textContent='تمت مراجعة '+imported.length+' ملف. لا يوجد اعتماد أو تسجيل أجهزة.';render();
    }catch(e){if(!allowed()||run!==turn)return;note.textContent=e.message==='file_limit'?'اختار من 1 إلى 30 ملف JSON، بحد أقصى 64 كيلوبايت للملف.':'ملف غير صالح أو هوية مكررة. لم تتغير المراجعة السابقة.';}
    finally{if(allowed())load.disabled=false;}
 };
 clear.onclick=()=>{if(allowed())doClear();};picker.onchange=()=>{if(allowed()){selected=picker.value;render();}};
 setWatch(watchParts);
 return {setWatch,destroy(){disposed=true;++turn;imported=[];watch=[];f.value='';host.replaceChildren();}};
}
