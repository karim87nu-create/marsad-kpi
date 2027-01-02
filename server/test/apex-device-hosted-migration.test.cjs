const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {buildApp}=require('../src/index.js');
const Database=require('better-sqlite3');
const legacy=path.join(__dirname,'../../sites/drizzle/0000_telegram_log_branch.sql');
const migration=path.join(__dirname,'../../sites/drizzle/0001_apex_branch_registry.sql');
const source=path.join(__dirname,'../../deployment/apex/branch-connector/001_registry_candidate.sql');
const statements=s=>s.split('\n').filter(l=>!l.trimStart().startsWith('--')).join('\n').split(';').map(s=>s.trim()).filter(Boolean);
const baselineSchema=(db)=>db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE 'apex_branch_%' ORDER BY type,name").all();
const snapshot=(db)=>{
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'apex_branch_%' ORDER BY name").all().map(r=>r.name);
 return tables.map(n=>[n,db.prepare('SELECT * FROM "'+n.replace(/"/g,'""')+'" ORDER BY rowid').all()]);
};
test('hosted migration is exactly the authorized 3 additive statements, preserving historical journal',()=>{
 const sql=statements(fs.readFileSync(migration,'utf8')),original=statements(fs.readFileSync(source,'utf8'));
 assert.deepEqual(sql,original);
 assert.deepEqual(sql.map(x=>x.match(/^CREATE (TABLE|INDEX) IF NOT EXISTS ([a-z_]+)/)?.slice(1)),[
 ['TABLE','apex_branch_devices'],['TABLE','apex_branch_registry_audit'],['INDEX','apex_branch_registry_audit_branch_at']]);
 assert.equal(fs.readFileSync(legacy,'utf8'),'ALTER TABLE telegram_log ADD COLUMN branch TEXT;\n');
 const j=JSON.parse(fs.readFileSync(path.join(__dirname,'../../sites/drizzle/meta/_journal.json'),'utf8'));
 assert.deepEqual(j.entries.map(e=>e.tag),['0000_telegram_log_branch','0001_apex_branch_registry','0002_central_ops']);assert.equal(j.entries[0].tag,'0000_telegram_log_branch');assert.equal(j.entries[1].tag,'0001_apex_branch_registry');
});
test('isolated existing DB backup/restore, schema/data preservation, idempotence and zero initial enrollment',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'marsad-registry-test-')), file=path.join(temp,'existing.db'), backup=path.join(temp,'pre-migration.db');
 let app,restored;
 try{
 app=await buildApp({databasePath:file,secret:'fixture',adminPassword:'fixture-master',telegramTimer:false,systemMorning:false,shadow:true});
 const db=app.db.raw;db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('synthetic_sentinel','keep-me')").run();
 db.prepare("INSERT INTO audit(occurred_at,action,employee_id,details) VALUES(1,'fixture',NULL,'{}')").run();
 const beforeSchema=baselineSchema(db),beforeData=snapshot(db);
 await db.backup(backup);
 restored=new Database(backup,{readonly:true});assert.deepEqual(baselineSchema(restored),beforeSchema);assert.deepEqual(snapshot(restored),beforeData);
 const ddl=fs.readFileSync(migration,'utf8');db.exec(ddl);db.exec(ddl);
 assert.deepEqual(baselineSchema(db),beforeSchema);assert.deepEqual(snapshot(db),beforeData);
 assert.deepEqual(db.prepare("SELECT name,type FROM sqlite_master WHERE name LIKE 'apex_branch_%' ORDER BY name").all(),[
 {name:'apex_branch_devices',type:'table'},{name:'apex_branch_registry_audit',type:'table'},{name:'apex_branch_registry_audit_branch_at',type:'index'}]);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM apex_branch_devices').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM apex_branch_registry_audit').get().n,0);
 assert.deepEqual(baselineSchema(restored),beforeSchema);assert.deepEqual(snapshot(restored),beforeData);
 assert.equal(restored.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'apex_branch_%'").get().n,0);
 }finally{restored?.close();app?.db.raw.close();for(const name of fs.readdirSync(temp))fs.unlinkSync(path.join(temp,name));fs.rmdirSync(temp)}
});
