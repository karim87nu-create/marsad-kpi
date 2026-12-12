'use strict';
// Karim 12-11: the call log and the live queue come from the new Arabicss site; its pages are turned into the old report's rows.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const src = fs.readFileSync(path.join(__dirname, '../../extension-3/background.js'), 'utf8');
const block = src.slice(src.indexOf('let newDownUntil = 0;'), src.indexOf('let lastStatusSent'));
const load = () => {
  const ctx = { JSON, Error, String, Number, Array, Map, Math, Date, Object, Promise, IVR_ROOT: 'https://x/', setState() {}, request: async () => { throw Error('no network'); } };
  return vm.runInNewContext(block + ';({ historyRowsFromNew, liveRowsFromNew, scanRows, scanVar, newSiteUp, newSiteDown, clock12 })', ctx);
};
const answered = { id: '1', qnum: '7671', aid: '4346', aname: 'Rawan-Khaled', date: '2026-12-10', enterFull: '2026-12-10 23:54:00', startFull: '2026-12-10 23:54:04', endFull: '2026-12-10 23:54:38', dur: 34, wait: 4, phone: '01061819300', status: 'answered' };
const lost = { id: '2', qnum: '7673', aid: '', aname: '', date: '2026-12-10', enterFull: '2026-12-10 22:43:10', startFull: '', endFull: '2026-12-10 22:43:15', dur: null, wait: 5, phone: '01276849380', status: 'abandoned' };

test('new site call log becomes the old report rows and the server reads them the same way', async () => {
  const { historyRowsFromNew } = load(), A = await import('../src/arabicss.js');
  const t = historyRowsFromNew([answered, lost], '2026-12-10');
  assert.equal(t.count, 2); assert.equal(t.rows.length, 2);
  const map = A.mapHeader(t.header), rec = t.rows.map((r, i) => A.toRecord(r, map, '2026-12-10', i));
  assert.equal(rec[0].queue, '7671'); assert.equal(rec[0].extension, '4346'); assert.equal(rec[0].durationSeconds, 34); assert.equal(rec[0].waitSeconds, 4);
  assert.equal(rec[0].precision, 'second'); assert.equal(A.classify(rec[0]).answered, true);
  assert.equal(rec[1].queue, '7673'); assert.equal(A.classify(rec[1]).answered, false); assert.equal(rec[1].waitSeconds, 5);
  assert.equal(new Date(rec[0].startMs).toISOString(), '2026-12-10T21:54:04.000Z');   // Cairo is UTC+2 in December
  assert.equal(new Date(rec[1].startMs).toISOString(), '2026-12-10T20:43:10.000Z');   // a lost call starts when it entered
});
test('a log that is not the asked day, or has a status it does not know, is an error (the old report then takes over)', () => {
  const { historyRowsFromNew } = load();
  assert.throws(() => historyRowsFromNew([{ ...answered, date: '2026-12-09' }], '2026-12-10'), /لا يطابق/);
  assert.throws(() => historyRowsFromNew([{ ...answered, status: 'transferred' }], '2026-12-10'), /غير معروفة/);
  assert.throws(() => historyRowsFromNew([{ ...answered, qnum: '' }], '2026-12-10'), /ناقص/);
  assert.equal(historyRowsFromNew([], '2026-12-10').count, 0);   // an empty day is a real answer
});
test('the live monitor becomes live rows: talking = Live Call, waiting or ringing = On Wait with its wait time', async () => {
  const { liveRowsFromNew } = load(), A = await import('../src/arabicss.js');
  const j = { ok: true, time: '2026-12-11 16:47:05', agents: [{ ext: 4341, name: 'Donia-Mohamed' }], queues: { 7671: { waiting: 1 }, default: { waiting: 5 } },
    calls: [{ state: 'Talking', dir: 'in', party: '01066626793', agent: '4341', queue: '7671', dur: 62 },
      { state: 'Waiting', dir: 'in', party: '01099999999', agent: '', queue: '7671', dur: 75 },
      { state: 'Talking', dir: 'out', party: '0100', agent: '4341', queue: '', dur: 9 }] };
  const rows = liveRowsFromNew(j);
  assert.equal(rows.length, 2); assert.ok(rows.every(r => r.length === 11 && r.every(v => typeof v === 'string')));
  assert.deepEqual([rows[0][0], rows[0][2], rows[0][9], rows[0][10]], ['7671', 'Donia-Mohamed', '01066626793', 'Live Call']);
  assert.equal(rows[0][4], '04:46:03 PM');
  assert.deepEqual([rows[1][0], rows[1][8], rows[1][9], rows[1][10]], ['7671', '00:01:15', '01099999999', 'On Wait']);
  assert.deepEqual({ ...A.liveSummary(rows) }, { waiting: 1, active: 1, longest: 75 });
});
test('a live answer that may hide a waiting caller is refused so the old report takes over', () => {
  const { liveRowsFromNew } = load();
  const base = { ok: true, time: '2026-12-11 16:47:05', agents: [], queues: {}, calls: [] };
  assert.throws(() => liveRowsFromNew({ ...base, queues: { 7671: { waiting: 2 } } }), /المنتظرين/);
  assert.throws(() => liveRowsFromNew({ ...base, calls: [{ state: 'Hold', dir: 'in', queue: '7671', party: '1', dur: 1 }] }), /غير معروفة/);
  assert.throws(() => liveRowsFromNew({ ok: false }), /غير معروف/);
  assert.deepEqual([...liveRowsFromNew(base)], []);
});
test('after a failure the new site is left alone for 2 minutes', () => {
  const { newSiteUp, newSiteDown } = load();
  assert.equal(newSiteUp(), true); newSiteDown(Error('x')); assert.equal(newSiteUp(), false);
});

test('12-12: the «Agent Data» pages are read as text: AD_ROWS cells, a changed or broken page is an error', () => {
  const { scanVar } = load();
  const page = '<script>var AD_COLS = ["Date","Agent"];\nvar AD_ROWS = [{"k":"a","cells":["2026-12-10","Rawan [x]"],"agg":{}},{"k":"b","cells":["2026-12-10","Ahmed"],"agg":{}}];\nvar AD_FOOT = {"name":"x"};</script>';
  const rows = scanVar(page, 'AD_ROWS', 'بيانات الموظفين');
  assert.equal(rows.length, 2); assert.equal(rows[0].cells[1], 'Rawan [x]');
  assert.equal(scanVar('<script>var AD_ROWS = [];</script>', 'AD_ROWS', 'x').length, 0);
  // The real Agent Data pages pad the name: «var AD_ROWS     = [» (12-12: that made every employee look «not in Arabicss»).
  assert.equal(scanVar('<script>var AD_COLS     = ["a"];\nvar AD_ROWS     = [{"k":"0","cells":["2026-12-12","X","4337"],"agg":{}}];</script>', 'AD_ROWS', 'x')[0].cells[2], '4337');
  assert.equal(scanVar('<script>var ROWS=[{"a":1}];</script>', 'ROWS', 'x').length, 1);
  assert.throws(() => scanVar('<script>var AD_ROWS = [];</script>', 'ROWS', 'x'), /اتغير/);   // «ROWS» is not the end of «AD_ROWS»
  assert.throws(() => scanVar('<html>nothing</html>', 'AD_ROWS', 'بيانات الموظفين'), /اتغير/);
  assert.throws(() => scanVar('<script>var AD_ROWS = [{"k":</script>', 'AD_ROWS', 'بيانات الموظفين'), /مش مقروءة/);
});
test('an agent whose phone is ringing becomes a «Ringing» row; waiting counts stay the same', () => {
  const { liveRowsFromNew } = load();
  const j = { ok: true, time: '2026-12-12 23:00:10', calls: [{ dir: 'in', queue: '7671', state: 'Waiting', dur: 4, party: '01030236900' }], agents: [{ ext: 4344, name: 'Abdelrahman', activity: 'ringing', dur: 3, party: '01030236900' }, { ext: 4346, name: 'Nour', activity: 'idle', dur: 0, party: '' }], queues: { 7671: { waiting: 1 } } };
  const rows = liveRowsFromNew(j);
  assert.equal(rows.length, 2); assert.equal(rows.filter(r => r[10] === 'On Wait').length, 1);
  const r = rows.find(x => x[10] === 'Ringing'); assert.equal(r.length, 11); assert.equal(r[1], '4344'); assert.equal(r[8], '00:00:03');
});
test('a «Ringing» call that names its agent also gives a Ringing row (once per extension)', () => {
  const { liveRowsFromNew } = load();
  const j = { ok: true, time: '2026-12-12 23:00:10', calls: [{ dir: 'in', queue: '7671', state: 'Ringing', agent: '4344', dur: 3, party: '0103' }], agents: [{ ext: 4344, name: 'Abdelrahman', activity: 'ringing', dur: 3, party: '0103' }], queues: { 7671: { waiting: 1 } } };
  const rows = liveRowsFromNew(j);
  assert.equal(rows.filter(r => r[10] === 'Ringing').length, 1); assert.equal(rows.filter(r => r[10] === 'On Wait').length, 1);
});
