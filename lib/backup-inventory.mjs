import {retention} from './backup-retention.mjs';

const HOUR=3600000;
const key='backup-inventory';
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const validDate=(s,now)=>typeof s==='string'&&Date.parse(s)<=now+60000&&new Date(s).toISOString()===s;
export const filename=at=>'fsl-'+at.slice(0,19).replaceAll(':','-')+'Z.tar.gz.enc';
export const inventoryEnabled=env=>['observe','alert'].includes(env.BACKUP_INVENTORY_MODE);

const critical={
 shared:'Backup sharing is no longer owner-only.',
 missing:'The latest expected recovery point is missing or unverified.',
 integrity:'Backup size or checksum disagrees with a verified receipt.',
 space:'Free storage cannot cover another backup and the upload reserve.',
 folder:'The configured backup folder is invalid or trashed.'
};
const warnings={
 older:'An older expected recovery point is missing.',
 extra:'Unexpected, duplicate or unverified backup files need review.',
 checksum:'Checksum evidence is incomplete.',
 shrink:'The latest verified backup shrank by more than 30%.',
 low:'Less than 2 GB remains in Drive.',
 access:'Drive verification failed. Check authorization and service access.',
 receipt:'Latest successful backup has no matching upload receipt.',
 baseline:'Reviewed backup receipts are required.',
 stale:'No complete inventory check in 36 hours.',
 overdue:'No complete inventory check in 48 hours.'
};

// Replay each upload in order. A missing file must never change the expected set.
export function addReceipt(previous,receipt,now,seed=false){
 const {at,bytes,hash,runId}=receipt;
 if(runId!==undefined&&(!Number.isSafeInteger(runId)||runId<1))throw Error('Invalid run');
 if(!validDate(at,now)||!Number.isSafeInteger(bytes)||bytes<=0||!(sha(hash)||(seed&&hash===undefined)))throw Error('Invalid receipt');
 const latest=previous[0];
 if(latest?.at===at&&latest.bytes===bytes&&latest.hash===hash)return previous;
 if(latest&&at<=latest.at)throw Error('Out of order');
 const rows=[{at,bytes,hash,runId},...previous];
 const remove=retention(rows.map(r=>({id:r.at,name:filename(r.at),appProperties:{fslBackup:'v1',verified:'true',capturedAt:r.at}})));
 return rows.filter(r=>!remove.some(f=>f.id===r.at));
}

export function compareInventory(expected,scan){
 const {files,free,shared,invalidFolder}=scan;
 if(!Array.isArray(files)||files.length>100||typeof shared!=='boolean'||typeof invalidFolder!=='boolean'||!Number.isSafeInteger(free)||free<0)throw Error('Invalid scan');
 const issues=new Set();
 if(invalidFolder)issues.add('folder');
 if(shared)issues.add('shared');
 if(!expected.length)issues.add('baseline');
 const found=new Set();
 for(const file of files){
  const {at,bytes,hash,driveHash,verified}=file;
  if(typeof verified!=='boolean'||!Number.isSafeInteger(bytes)||bytes<0)throw Error('Invalid metadata');
  if(!verified||found.has(at))issues.add('extra');
  if(!verified)continue;
  found.add(at);
  const receipt=expected.find(r=>r.at===at);
  if(!receipt)issues.add('extra');
  if(!sha(hash)||!sha(driveHash))issues.add('checksum');
  if(!bytes||(receipt&&receipt.bytes!==bytes)||(sha(hash)&&sha(driveHash)&&hash!==driveHash)||
    (receipt?.hash&&(receipt.hash!==hash||(sha(driveHash)&&receipt.hash!==driveHash))))issues.add('integrity');
 }
 expected.forEach(({at},i)=>{if(!found.has(at))issues.add(i?'older':'missing');});
 const [latest,prior]=expected;
 if(prior&&latest.bytes<prior.bytes*.7)issues.add('shrink');
 if(free<(latest?.bytes||0)+200000000)issues.add('space');
 else if(free<2000000000)issues.add('low');
 return [...issues].sort();
}

async function read(db){
 return (await db.prepare('SELECT payload FROM sync_state WHERE id=?').bind(key).first())?.payload??null;
}
async function save(db,raw,state){
 const result=await db.prepare('INSERT INTO sync_state(id,payload) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload WHERE sync_state.payload=?').bind(key,JSON.stringify(state),raw).run();
 return !!result.meta.changes;
}
const empty=now=>({since:now,expected:[],generation:0});
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});

export async function inventoryRequest(req,env,now=Date.now()){
 if(!env.SYNC_SECRET||req.headers.get('authorization')!=='Bearer '+env.SYNC_SECRET)return reply({},401);
 if(!inventoryEnabled(env))return reply({},404);
 const raw=await read(env.DB),state=raw?JSON.parse(raw):empty(now);
 if(req.method==='GET')return reply({generation:state.generation,expected:state.expected.length});
 if(req.method!=='POST')return reply({},405);
 if(Number(req.headers.get('content-length'))>48000)return reply({},413);
 try{
  const body=await req.json();
  if(body.kind==='seed'){
   if(env.BACKUP_INVENTORY_MODE!=='observe'||state.expected.length||!Array.isArray(body.receipts)||!body.receipts.length||body.receipts.length>120)return reply({},409);
   for(const r of body.receipts)state.expected=addReceipt(state.expected,r,now,true);
  }else if(body.kind==='receipt'){
   if(!Number.isSafeInteger(body.receipt?.runId))return reply({},400);
   const next=addReceipt(state.expected,body.receipt,now);
   if(next===state.expected)return reply({ok:true});
   state.expected=next;
  }else if(body.kind==='audit'){
   if(body.generation!==state.generation)return reply({},409);
   const failed=body.unavailable===true;
   const issues=failed?['access']:compareInventory(state.expected,body.scan);
   const prior=state.last;
   // A second distinct Drive observation confirms warnings. Repeated
   // watchdog polls and resubmission of the same generation cannot confirm.
   const confirmed=issues.filter(i=>critical[i]||prior?.issues.includes(i));
   if(!failed)state.lastComplete=now;
   state.last={at:now,issues,confirmed,count:failed?null:body.scan.files.length,free:failed?null:body.scan.free};
   if(issues.length===0)state.active=[];
   else state.active=[...new Set([...(failed?state.active||[]:[]),...confirmed])];
  }else return reply({},400);
  state.generation++;
 }catch{return reply({},400);}
 if(!await save(env.DB,raw,state))return reply({},409);
 return reply({ok:true,issues:state.last?.issues||[],confirmed:state.last?.confirmed||[]});
}

export async function inventoryCheck(db,now,backup={}){
 const raw=await read(db);
 const state=raw?JSON.parse(raw):empty(now);
 if(!raw)await save(db,null,state);
 const age=now-(state.lastComplete??state.since);
 const issues=[...(state.active||[])];
 // Allow time for the independent reporting step and Actions metadata to settle.
 const latest=state.expected[0],completion=Date.parse(backup.completedAt);
 if(backup.runId&&now-completion>30*60000&&(!latest||
    (latest.runId?backup.runId>latest.runId:completion-Date.parse(latest.at)>75*60000)))issues.push('receipt');
 if(age>=48*HOUR)issues.push('overdue');
 else if(age>=36*HOUR)issues.push('stale');
 const pending=state.last?.issues.length&&!issues.length;
 const level=issues.some(i=>critical[i]||i==='overdue')?'critical':issues.length?'warning':pending||!state.last?'pending':'ok';
 return {id:key,level,message:issues.length?issues.map(i=>critical[i]||warnings[i]).join(' '):level==='ok'?'Drive inventory matches the expected recovery points.':'Awaiting inventory verification.',lastCheck:state.last?.at??null,lastComplete:state.lastComplete??null,expected:state.expected.length,count:state.last?.count??null,free:state.last?.free??null};
}
