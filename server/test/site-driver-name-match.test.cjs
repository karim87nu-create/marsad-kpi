'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../../extension-3/site-panel.js'),'utf8');
function pick(driver,names,branch='nasr-city'){
 const ctx={URLSearchParams,location:{search:'?branch='+branch}};
 vm.createContext(ctx);
 vm.runInContext(src.slice(src.indexOf('  const driverName ='),src.indexOf('  const isEditing =')),ctx);
 ctx.driver=driver;ctx.input={list:{options:names.map(value=>({value}))}};
 return vm.runInContext('selectDriver(input,driver)?.value ?? null',ctx);
}
test('abbreviated first and family names match one live full name',()=>{
 assert.equal(pick('عامر خميس',['عامر محمد خميس حسن','احمد خميس علي']),'عامر محمد خميس حسن');
 assert.equal(pick('عبدالله ذكي',['عبد الله ربيع ذكي عثمان']),'عبد الله ربيع ذكي عثمان');
});
test('two possible full names are not selected',()=>{
 assert.equal(pick('عامر خميس',['عامر محمد خميس حسن','عامر علي خميس']),null);
 assert.equal(pick('عامر خميس',['عامر خميس','عامر محمد خميس حسن']),null);
});
test('does not search for a first name inside another name or reorder tokens',()=>{
 assert.equal(pick('عامر خميس',['محمد عامر خميس']),null);
 assert.equal(pick('عامر خميس',['خميس عامر']),null);
 assert.equal(pick('عامر خميس',['عمار خميس']),null);
});
test('normalization and suffix are branch scoped',()=>{
 assert.equal(pick('مصطفي حمدي مدينتي',['مصطفى احمد حمدى حسن'],'madinaty-craft-zone'),'مصطفى احمد حمدى حسن');
 assert.equal(pick('مصطفي حمدي مدينتي',['مصطفى احمد حمدى حسن'],'nasr-city'),null);
 assert.equal(pick('عمر عبد الرحمن التجمع',['عمر عبدالرحمن محمد'],'tagamoa-cloud'),'عمر عبدالرحمن محمد');
});
test('duplicate options and missing names remain unselected',()=>{
 assert.equal(pick('عامر خميس',['عامر محمد خميس','عامر محمد خميس']),null);
 assert.equal(pick('عامر خميس',[]),null);
 assert.equal(pick('', ['عامر خميس']),null);
});
test('single first name still needs one prefix choice',()=>{
 assert.equal(pick('رامي',['رامي رمضان ابراهيم']),'رامي رمضان ابراهيم');
 assert.equal(pick('رامي',['رامي رمضان ابراهيم','رامي علي']),null);
 assert.equal(pick('زياد',['احمد علي زياد']),null);
});
test('full exact name keeps precedence over longer candidates',()=>{
 assert.equal(pick('عامر محمد خميس',['عامر محمد خميس','عامر محمد خميس حسن']),'عامر محمد خميس');
});

test('dispatch is confirmed only when the same driver is observed after departure',()=>{
 const ctx={rosterName:v=>String(v || '').trim()}; vm.createContext(ctx);
 vm.runInContext(src.slice(src.indexOf('  const confirmedDriver ='),src.indexOf('  const dispatchOrder =')),ctx);
 const confirmed=vm.runInContext('confirmedDriver',ctx);
 assert.equal(confirmed(undefined,'أحمد'),false,'a disappeared order is not proof');
 assert.equal(confirmed({stage:4,status:'cancelled',driver:'أحمد'},'أحمد'),false);
 assert.equal(confirmed({stage:3,driver:{name:'محمد'}},'أحمد'),false);
 assert.equal(confirmed({stage:2,status:'app-preparing',driver:'أحمد'},'أحمد'),false);
 assert.equal(confirmed({stage:3,status:'app-delivering',driver:{name:'أحمد'}},'أحمد'),true);
});
