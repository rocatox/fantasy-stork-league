import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {addReceipt,compareInventory,filename,inventoryCheck,inventoryRequest} from '../lib/backup-inventory.mjs';
import {audit,scanDrive} from '../scripts/drive-inventory.mjs';
import {alertTransition,HOUR} from '../lib/operational-policy.mjs';
const now=Date.parse('2026-12-19T20:00:00Z'),hash='a'.repeat(64);
const receipt=(days=0,bytes=225000000)=>({at:new Date(now-days*24*HOUR).toISOString(),bytes,hash,runId:100-days});
const latest=receipt(),old=receipt(1);
const item=r=>({...r,verified:true,driveHash:hash});
const scan={free:3000000000,shared:false,invalidFolder:false,files:[item(latest),item(old)]};
const cfg={clientId:'fixture',clientSecret:'private-client',refreshToken:'private-token',folderId:'folder'};
function fixture(t){
 const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
 sql.exec('CREATE TABLE sync_state(id TEXT PRIMARY KEY,payload TEXT)');
 const DB={prepare:q=>({bind:(...a)=>({first:async()=>sql.prepare(q).get(...a),run:async()=>({meta:sql.prepare(q).run(...a)})})})};
 const env={DB,BACKUP_INVENTORY_MODE:'observe',SYNC_SECRET:'secret',DRIVE_BACKUP_CONFIG:JSON.stringify(cfg)};
 const call=(body,time=now)=>inventoryRequest(new Request('https://test/api/backup-inventory',{method:body?'POST':'GET',headers:{authorization:'Bearer secret'},body:JSON.stringify(body)}),env,time);
 const report=async(data,time=now)=>{const generation=(await (await call()).json()).generation;return (await call({kind:'audit',generation,scan:data},time)).json();};
 return {sql,DB,env,call,report};
}
test('replay 60 days, same-day replacement and Monday UTC weekly buckets without rebaselining from Drive',()=>{
 let ledger=[];
 for(let i=59;i>=0;i--)ledger=addReceipt(ledger,receipt(i),now);
 assert.deepEqual(ledger.map(r=>r.at),[0,1,2,3,4,5,6,7,13,20,27].map(i=>receipt(i).at));
 const next=addReceipt(ledger,{...receipt(-.01),runId:101},now+HOUR);
 assert.equal(next.length,11);assert.equal(next[1].at,old.at);
 assert.equal(addReceipt(next,next[0],now+HOUR),next);
 assert.throws(()=>addReceipt(next,old,now+HOUR));
 assert.throws(()=>addReceipt([], {...latest,hash:undefined},now));
 assert.throws(()=>addReceipt([],receipt(-1),now));
});
test('missing, duplicate, altered, unverified, shared, low storage and size anomalies',()=>{
 const check=(changes,expected=[latest,old])=>compareInventory(expected,{...scan,...changes});
 assert.deepEqual(check({}),[]);
 assert.deepEqual(check({files:[item(old)]}),['missing']);
 assert.deepEqual(check({files:[item(latest)]}),['older']);
 assert.deepEqual(check({files:[...scan.files,item(old)]}),['extra']);
 assert.deepEqual(check({files:[item(old),{...item(latest),verified:false}]}),['extra','missing']);
 for(const change of [{driveHash:'b'.repeat(64)},{bytes:1},{hash:'b'.repeat(64),driveHash:'b'.repeat(64)}])
  assert.deepEqual(check({files:[{...item(latest),...change},item(old)]}),['integrity']);
 assert.deepEqual(check({files:[{...item(latest),driveHash:null},item(old)]}),['checksum']);
 assert.deepEqual(check({free:424999999,shared:true,invalidFolder:true}),['folder','shared','space']);
 assert.deepEqual(check({free:425000000}),['low']);
 for(const [bytes,issues] of [[157499999,['shrink']],[157500000,[]],[500000000,[]]]){
  const r=receipt(0,bytes);assert.deepEqual(check({files:[item(r),item(old)]},[r,old]),issues);
 }
});
test('disabled and unauthenticated requests cannot write, seeding is explicit and concurrent updates cannot overwrite receipts',async t=>{
 const {env,call,sql}=fixture(t);
 assert.equal((await inventoryRequest(new Request('https://test'),env)).status,401);
 env.BACKUP_INVENTORY_MODE='off';assert.equal((await call()).status,404);
 env.BACKUP_INVENTORY_MODE='observe';
 const seed={kind:'seed',receipts:[{at:old.at,bytes:old.bytes}]};
 assert.equal((await call(seed)).status,200);assert.equal((await call(seed)).status,409);
 assert.equal((await call({kind:'receipt',receipt:{...latest,hash:'private'}})).status,400);
 const result=await Promise.all([call({kind:'receipt',receipt:latest}),call({kind:'receipt',receipt:latest})]);
 assert.ok(result.some(r=>r.ok));
 assert.equal((await call({kind:'audit',generation:1,scan})).status,409);
 assert.equal((await (await call()).json()).expected,2);
 assert.doesNotMatch(sql.prepare('SELECT payload FROM sync_state').get().payload,/private|secret/);
});
test('watchdog polls cannot confirm warnings, failed reads never clear critical alerts, stale checks escalate',async t=>{
 const {DB,call,report}=fixture(t);
 await call({kind:'seed',receipts:[old,latest]});
 const gap=await inventoryCheck(DB,now+HOUR,{runId:101,completedAt:latest.at});
 assert.equal(gap.level,'warning');assert.match(gap.message,/receipt/);
 const level=async h=>(await inventoryCheck(DB,now+h*HOUR)).level;
 assert.equal(await level(0),'pending');assert.equal(await level(36),'warning');assert.equal(await level(48),'critical');
 await report({...scan,free:900000000});assert.equal(await level(0),'pending');assert.equal(await level(1),'pending');
 await report({...scan,free:900000000});assert.equal(await level(1),'warning');
 await report({...scan,shared:true});
 const critical=await inventoryCheck(DB,now);
 const first=alertTransition(null,critical,now);assert.equal(first.notice.level,'critical');
 assert.equal(alertTransition(first.state,critical,now+HOUR).notice,null);
 assert.equal(alertTransition(first.state,critical,now+24*HOUR).notice.level,'critical');
 await call({kind:'audit',generation:4,unavailable:true},now+HOUR);
 assert.equal(await level(1),'critical');
 await report(scan,now+2*HOUR);
 const good=await inventoryCheck(DB,now+2*HOUR),one=alertTransition(first.state,good,now+2*HOUR);
 assert.equal(one.notice,null);assert.equal(alertTransition(one.state,good,now+3*HOUR).notice.level,'recovered');
});
function drive(t,env,{shared=false,incomplete=false,transient=false}={}){
 const calls=[];
 const fetcher=async(url,options)=>{
  const u=new URL(url);calls.push(u.pathname);
  assert.equal(options.redirect,'error');
  if(u.hostname==='storkleague.fans'){
   assert.equal(options.headers.Authorization,'Bearer secret');
   assert.doesNotMatch(options.body||'',/private|\.enc|folder/);
   return inventoryRequest(new Request(url,options),env,now);
  }
  if(u.hostname==='oauth2.googleapis.com')return Response.json({access_token:'private-access'});
  assert.equal(u.hostname,'www.googleapis.com');assert.equal(options.method,'GET');assert.equal(options.headers.Authorization,'Bearer private-access');
  assert.equal(u.searchParams.has('alt'),false);
  if(u.pathname.endsWith('/about'))return Response.json({storageQuota:{usage:'10',limit:'8000000000'}});
  if(u.pathname.endsWith('/permissions'))return Response.json({permissions:[{role:shared&&u.pathname.includes('private-file')?'reader':'owner'}]});
  if(u.pathname.endsWith('/folder'))return Response.json({mimeType:'application/vnd.google-apps.folder',trashed:false,appProperties:{fslBackupFolder:'v1'}});
  if(transient){transient=false;return new Response(null,{status:503});}
  if(!u.searchParams.has('pageToken'))return Response.json({files:[{name:'unrelated'}],incompleteSearch:incomplete,nextPageToken:'next'});
  return Response.json({files:[{id:'private-file',name:filename(latest.at),size:String(latest.bytes),sha256Checksum:hash,appProperties:{sha256:hash,capturedAt:latest.at,verified:'true',fslBackup:'v1'}}]});
 };
 return {fetcher,calls};
}
test('metadata-only collection, pagination, temporary retry, per-file sharing and sanitized reports',async t=>{
 const {env,call,sql}=fixture(t);await call({kind:'receipt',receipt:latest});
 const {fetcher,calls}=drive(t,env,{transient:true});
 const delays=[];assert.deepEqual((await audit(env,fetcher,async ms=>delays.push(ms))).issues,[]);
 assert.deepEqual(delays,[2000]);assert.equal(calls.filter(x=>x.endsWith('/files')).length,3);
 assert.deepEqual((await audit(env,drive(t,env,{shared:true}).fetcher)).confirmed,['shared']);
 assert.doesNotMatch(sql.prepare('SELECT payload FROM sync_state').get().payload,/private|\.enc|folder/);
});
test('incomplete listings and OAuth errors produce an access alert without false loss claims',async t=>{
 const {env,call}=fixture(t);await call({kind:'receipt',receipt:latest});
 const f=drive(t,env,{incomplete:true}).fetcher;
 const result=await audit(env,f,async()=>{});assert.deepEqual(result.confirmed,['access']);
 await assert.rejects(scanDrive(cfg,async()=>Response.json({error:'invalid_grant',error_description:'private'},{status:400})),/^Error: Authorization$/);
});
