'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require('node:path').join(__dirname, '../../sites/public/admin/exports.js'), 'utf8');
const dates = ['2026-12-12', '2026-12-13'];
const branches = ['مدينة نصر', 'التجمع', 'مدينتي'];
const plats = ['Talabat','WEB','APP','Hotline','Whatsapp','Page'];
const col = i => String.fromCharCode(65 + i);
async function workbook({m = [], cancels = dates, zero = false, dup = false} = {}) {
  const platformTotals = dates.flatMap(day => branches.flatMap(branch => plats.map(platform => ({
    day, branch, platform, orders: !zero && branch === branches[0] && platform === 'Talabat' ? 100 : 0
  })))).filter(o => !m.some(filter => filter(o)));
  if (dup) platformTotals.push(platformTotals[0]);
  const list = cancels.map((day, i) => ({day, branch:branches[0], platform:'Talabat', owner:'Vendor', orderNo:String(i)}));
  let sheets;
  const window = {MarsadXlsx:{col, grid(_name, data){sheets=data}}};
  vm.runInNewContext(src, {window});
  const note = await window.MarsadExports({state:{day:dates[0],to:dates[1]}, api:async url => url.startsWith('/api/cs') ? {} : {days:dates.map(day=>({day,closedMin:{}})),list,platformTotals}}).RUN.cancels();
  return {sheets,note,ratio:sheets.find(x=>x.name==='نسبه الالغاءات').rows,summary:sheets.find(x=>x.name==='اجمالي').rows};
}
test('both Apex days, no cancellations and valid denominators', async () => {
  const {ratio,summary,sheets} = await workbook();
  assert.equal(sheets.length,6); assert.equal(sheets[0].hidden,true);
  assert.equal(ratio[2][5].v,.01); assert.equal(ratio[2][6].v,.01); assert.equal(summary[5][7].v,.01);
  assert.match(summary[5][7].f,/COUNT\(/);
  assert.equal((await workbook({cancels:[]})).ratio[2][5].v,0);
});
test('one missing day, one missing branch, or duplicate data do not produce partial rates', async () => {
  for (const options of [{m:[o=>o.day===dates[1]]},{m:[o=>o.day===dates[1]&&o.branch===branches[0]]},{dup:true},{m:[()=>true]}]) {
    const {ratio,summary,sheets,note}=await workbook(options);
    assert.equal(ratio[2][3].v,2);
    assert.equal(ratio[2][4],null); assert.equal(ratio[2][5].v,null); assert.equal(ratio[2][6].v,null);
    assert.match(ratio[2][5].f,/COUNT\(E3\)/);
    assert.equal(summary[5][4].v,null); assert.equal(summary[5][7].v,null); assert.equal(summary[14][14].v,null);
    assert.equal(sheets[1].rows.length,4); assert.match(note,/Apex ناقصة/);
  }
});
test('Apex says zero orders: the rate is 0 (Karim 12-16), only a missing reading stays empty', async () => {
  const {ratio,summary}=await workbook({zero:true});
  assert.equal(ratio[2][4],0); assert.equal(ratio[2][5].v,0); assert.equal(summary[5][7].v,0);
  assert.match(ratio[2][5].f,/IFERROR\([^,]+,0\)/);
});
