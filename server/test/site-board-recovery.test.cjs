'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../extension-3/background.js'),'utf8');
function harness({extra=false}={}) {
 let tabs=[{id:1,url:'https://eldahan.com.eg/eldahan-operations-central/',windowId:1}], created=[];
 const ctx={URL,Set,Promise,TALABAT:'link',store:{get:async k=>k==='link'?{token:'test',extra}:false,set:async()=>{}},
 browser:{tabs:{query:async()=>tabs,create:async spec=>{const tab={...spec,id:tabs.length+10};tabs.push(tab);created.push(tab);return tab;}}}};
 vm.createContext(ctx);
 vm.runInContext(source.slice(source.indexOf('const SITE_BOARDS ='),source.indexOf('const openSiteBoards =')),ctx);
 return {run:()=>vm.runInContext('ensureSiteBoards()',ctx),created,close:branch=>{tabs=tabs.filter(t=>!t.url.includes('branch='+branch));}};
}
test('closing a branch board is recovered without duplicating surviving boards',async()=>{
 const h=harness(); await h.run(); assert.equal(h.created.length,3);
 h.close('tagamoa-cloud'); await h.run();
 assert.equal(h.created.length,4,'closed branch must be opened again');
 assert.match(h.created[3].url,/branch=tagamoa-cloud/);
 await h.run(); assert.equal(h.created.length,4);
});
test('concurrent recovery opens one board per branch',async()=>{
 const h=harness(); await Promise.all([h.run(),h.run()]); assert.equal(h.created.length,3);
});
test('extra collector does not open boards',async()=>{
 const h=harness({extra:true});await h.run();assert.equal(h.created.length,0);
});

test('an empty signed-in Madinaty branch snapshot carries its branch without an event-only envelope', async()=>{
 const bodies=[];
 const ctx={URL,TALABAT:'link',SITE_BRANCHES:['madinaty-craft-zone','nasr-city'],
   MARSAD:{DEVICE_TOKEN:'test'},store:{get:async()=>null},
   api:async(path,request)=>{bodies.push(JSON.parse(request.body));return {ok:true,json:()=>({})};}};
 vm.createContext(ctx);
 vm.runInContext(source.slice(source.indexOf('let siteRejectedLink ='),source.indexOf('browser.tabs.onRemoved.addListener',source.indexOf('let siteRejectedLink ='))),ctx);
 const push=vm.runInContext('siteMessage',ctx);
 await push({board:'branch',dispatchFromApex:true,orders:[]},
   {tab:{},url:'https://eldahan.com.eg/eldahan-branch-board?branch=madinaty-craft-zone'});
 assert.equal(bodies[0].branch,'madinaty-craft-zone');
 assert.equal(Object.hasOwn(bodies[0],'dispatchEvents'),false);
 assert.deepEqual(bodies[0].orders,[]);
});
