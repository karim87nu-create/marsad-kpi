// Test runner only: the real Marsad server with an empty database on this computer, plus a folder served as /central/connector/.
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {start}=require('../../../../server/test/helpers.cjs');
const port=Number(process.argv[2]),folder=process.argv[3];
(async()=>{
 const t=await start({at:Date.now()});setInterval(()=>{t.clock.now=Date.now()},200);
 t.app.db.raw.exec(fs.readFileSync(path.join(__dirname,'../001_registry_candidate.sql'),'utf8'));
 http.createServer(async(q,s)=>{
  const u=new URL(q.url,'http://x');
  if(u.pathname.startsWith('/central/connector/')){const f=path.join(folder,path.normalize(u.pathname.slice(19)));if(fs.existsSync(f)&&fs.statSync(f).isFile()){s.writeHead(200);s.end(fs.readFileSync(f));}else{s.writeHead(404);s.end();}return;}
  const c=[];for await(const x of q)c.push(x);
  const r=await fetch(t.base+q.url,{method:q.method,headers:{'content-type':q.headers['content-type']||'application/json',...(q.headers['x-admin-password']?{'x-admin-password':q.headers['x-admin-password']}:{})},body:c.length?Buffer.concat(c):undefined});
  s.writeHead(r.status,{'content-type':'application/json'});s.end(await r.text());
 }).listen(port,'127.0.0.1',()=>console.log('ready'));
})();
