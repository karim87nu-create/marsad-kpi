'use strict';
// Tagamoa's server is SQL Server 2005: its survey has no SHA-256, so the centre works out the identity from the database id.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process'), { createHash } = require('node:crypto');
const dir = path.join(__dirname, '../../deployment/apex/branch-connector'), GUID = '0A1B2C3D-1111-2222-3333-44445555ABCD';
const S = [['Counter', 'num'], ['Counter', 'BranchNo'], ['Counter', 'OrderDate'], ['Counter', 'ShiftNo'], ['Orders_M_Daily', 'BranchNo'], ['Orders_M_Daily', 'OrderDate']].map(([t, c], i) => `S|dbo|${t}|${i + 1}|${c}|int|4|10|0|True`);
function provision(body, end = body.length) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'survey-')), f = path.join(tmp, 's.txt'), out = path.join(tmp, 'o.json');
  fs.writeFileSync(f, ['MarsadSurvey', ...body, 'END|' + end].join('\r\n'));
  const r = spawnSync('python3', [path.join(dir, 'make-provision.py'), f, '--branch', '1', '--signer-thumbprint', 'a'.repeat(40), '--output', out], { encoding: 'utf8' });
  return r.status ? { error: r.stderr } : JSON.parse(fs.readFileSync(out, 'utf8'));
}
const body = ['MARSAD-SURVEY-2005|1', 'V|Microsoft SQL Server 2005', 'I|TAG-SRV|TAG-SRV|Resturant|9.00.5000.00', 'G|' + GUID, 'R 0 0 0 0 0 0', 'O 1 120', ...S];

test('the 2005 survey gives the same identity the local reader works out, and a cut copy is refused', () => {
  const p = provision(body);
  assert.equal(p.dbIdentityHash, createHash('sha256').update('tag-srv|tag-srv|resturant|' + GUID.toLowerCase()).digest('hex'));
  assert.equal(p.schemaFingerprint, createHash('sha256').update(S.map(x => x.slice(2)).join('\n')).digest('hex'));
  assert.deepEqual([p.instance, p.host, p.surveyReadOnlyAccount], ['MSSQLSERVER', 'TAG-SRV', true]);
  assert.match(provision(body, body.length + 3).error, /copied incompletely/);
  assert.match(provision(body.map(x => x.startsWith('G|') ? 'G|0' : x)).error, /GUID not reported/);
  assert.match(provision(body.map(x => x.startsWith('R ') ? 'R 1 0 0 0 0 0' : x)).error, /dedicated reader/);
});

test('the 2005 survey only reads, and uses nothing newer than SQL 2005', () => {
  const sql = fs.readFileSync(path.join(dir, 'Marsad-Branch-Survey-2005.sql'), 'latin1').replace(/\/\*[\s\S]*?\*\//g, '').replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /\b(UPDATE|DELETE|MERGE|ALTER|CREATE|DROP|GRANT|TRUNCATE|SELECT\s+INTO|xp_\w+|sp_configure)\b/i);
  for (const m of sql.matchAll(/INSERT\s+(\S+)/gi)) assert.equal(m[1], '@o(line)');
  assert.doesNotMatch(sql, /CONNECTIONPROPERTY|SHA2_|\bCONCAT\(|TRY_|datetime2|\b(AS|CONVERT\()\s*date\b|DECLARE @\w+ \w+(\(\d+\))? *=|STRING_AGG/i);
  assert.match(fs.readFileSync(path.join(dir, 'Read-LocalApex.ps1'), 'utf8'), /\$t,\$x\.ordinal,\$col,\$x\.typ,\$x\.maxlen,\$x\.prec,\$x\.scale,\$x\.nullable/);
});

test('the local reader uses nothing SQL 2005 lacks outside its 2012 transport check, and only signed files are run', () => {
  const ps = fs.readFileSync(path.join(dir, 'Read-LocalApex.ps1'), 'utf8');
  const slots = Object.fromEntries([...ps.matchAll(/^ (\w+) = @'\r?\n([\s\S]*?)\r?\n'@/gm)].map(m => [m[1], m[2]]));
  assert.deepEqual(Object.keys(slots), ['transport', 'transport2005', 'identity', 'rights', 'schema', 'orders']);
  for (const [name, sql] of Object.entries(slots)) { assert.match(sql, /^SELECT\b/); if (name !== 'transport') assert.doesNotMatch(sql, /CONNECTIONPROPERTY|IS_ROLEMEMBER|CONVERT\(date,/, name); }
  assert.match(ps, /'lpc:\.'/);
  for (const f of ['Setup-MarsadBranch.cmd', 'Setup-MarsadBranch.ps1']) { const t = fs.readFileSync(path.join(dir, f), 'utf8'); assert.match(t, /-ExecutionPolicy AllSigned/); assert.doesNotMatch(t, /Bypass|Unrestricted/); }
});

test('the branch setup: reads the operating tables without customer data, no way to write; the updater is small and fixed', () => {
  const ps = fs.readFileSync(path.join(dir, 'Setup-MarsadBranch.ps1'), 'utf8'), up = fs.readFileSync(path.join(dir, 'Update-MarsadBranch.ps1'), 'utf8');
  assert.deepEqual([...new Set([...ps.matchAll(/GRANT ([A-Z ]+) ON/g)].map(m => m[1]))].sort(), ['SELECT', 'VIEW DEFINITION']);
  assert.doesNotMatch(ps, /sp_addsrvrolemember|sp_addrolemember|ALTER ROLE|db_\w+|GRANT (CONTROL|ALTER|INSERT|UPDATE|DELETE|EXEC)/);
  const sql = ps.slice(ps.indexOf("$grantColumns=@'"), ps.indexOf("'@", ps.indexOf("$grantColumns=@'")));
  for (const w of ['name', 'phone', 'mobile', 'address', 'building', 'flat', 'floor', 'sign', 'mail', 'pass', 'token', 'secret']) assert.ok(sql.includes("NOT LIKE '%" + w + "%'"), w);
  assert.doesNotMatch(sql, /'Customers'|'Branches'|STRING_AGG|CONCAT\(|DECLARE @\w+ \w+(\(\w+\))? *=/);
  assert.match(ps, /RunLevel Limited/); assert.doesNotMatch(ps, /Write-Host[^\n]*\$secret|RunLevel Highest/);
  // It checks the signer, the number inside the signed text, and writes only its two files; it never runs a download or replaces itself.
  assert.match(up, /Status -ne 'Valid'[^\n]*Thumbprint -ine \$thumb/); assert.match(up, /\$names=@\('Marsad-BranchConnector\.ps1','Read-LocalApex\.ps1'\)/);
  assert.doesNotMatch(up, /Invoke-Expression|\biex\b|Start-Process|Register-ScheduledTask|SqlConnection|&\s*\$|Bypass/);
  const rel = f => fs.readFileSync(path.join(dir, f), 'utf8').match(/^# MarsadRelease: (\d+)\r?$/m)[1]; assert.equal(rel('Read-LocalApex.ps1'), rel('Marsad-BranchConnector.ps1'));
});
