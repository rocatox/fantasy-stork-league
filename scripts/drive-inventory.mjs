import {authorizeDrive} from './drive-authorization.mjs';
import {filename} from '../lib/backup-inventory.mjs';

const drive='https://www.googleapis.com/drive/v3/';
const endpoint='https://storkleague.fans/api/backup-inventory';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function scanDrive(cfg,fetcher=fetch,sleep=pause){
 if(!cfg?.clientId||!cfg.clientSecret||!cfg.refreshToken||!/^[-\w]+$/.test(cfg.folderId))throw Error('Configuration');
 const auth=await authorizeDrive(cfg,fetcher,{sleep});
 if(!auth.ok)throw Error('Authorization');
 async function get(path,query){
  const url=drive+path+'?'+new URLSearchParams(query);
  for(let i=0;i<3;i++){
   let r;
   try{
    r=await fetcher(url,{method:'GET',headers:{Authorization:'Bearer '+auth.accessToken},redirect:'error',signal:AbortSignal.timeout(30000)});
    if(r.ok)return await r.json();
   }catch{r=null;}
   if(i===2||r&&(r.status!==429&&r.status<500))throw Error('Drive read failed');
   const after=r?.headers.get('retry-after');
   const delay=Math.max(2000*2**i,after?(/^\d+$/.test(after)?Number(after)*1000:Date.parse(after)-Date.now()):0);
   if(!Number.isFinite(delay)||delay>60000)throw Error('Deferred');
   await sleep(delay);
  }
 }
 async function pages(path,field,fields,q){
  const items=[],seen=new Set();
  let token;
  do{
   const result=await get(path,{fields:'nextPageToken,'+(q?'incompleteSearch,':'')+field+'('+fields+')',...(q?{q}:{}),...(token?{pageToken:token}:{})});
   if(result.incompleteSearch||!Array.isArray(result[field])||seen.has(result.nextPageToken)||seen.size>=25)throw Error('Incomplete listing');
   items.push(...result[field]);
   token=result.nextPageToken;
   seen.add(token);
  }while(token);
  return items;
 }
 async function shared(id){
  if(!/^[-\w]+$/.test(id))throw Error('Invalid ID');
  const permissions=await pages('files/'+id+'/permissions','permissions','role,type');
  if(!permissions.length||permissions.some(p=>!p.role))throw Error('Missing permissions');
  return permissions.some(p=>p.role!=='owner');
 }
 const folder=await get('files/'+cfg.folderId,{fields:'mimeType,trashed,appProperties'});
 const {storageQuota:q}=await get('about',{fields:'storageQuota'});
 if(!/^\d+$/.test(q?.limit)||!/^\d+$/.test(q.usage))throw Error('Missing quota');
 const result={free:Math.max(0,Number(q.limit)-Number(q.usage)),files:[],shared:await shared(cfg.folderId),
  invalidFolder:folder.trashed!==false||folder.mimeType!=='application/vnd.google-apps.folder'||folder.appProperties?.fslBackupFolder!=='v1'};
 const files=await pages('files','files','id,name,size,sha256Checksum,appProperties',"'"+cfg.folderId+"' in parents and trashed = false");
 for(const file of files){
  const props=file.appProperties||{};
  if(props.fslBackup!=='v1'&&!/^fsl-.*\.tar\.gz\.enc$/.test(file.name))continue;
  if(result.files.length>=100)throw Error('Inventory too large');
  if(await shared(file.id))result.shared=true;
  const at=props.capturedAt;
  const verified=props.fslBackup==='v1'&&props.verified==='true'&&Number.isFinite(Date.parse(at))&&filename(at)===file.name;
  const checksum=s=>/^[a-f0-9]{64}$/.test(s)?s:null;
  result.files.push({verified,at:verified?new Date(at).toISOString():null,bytes:Number(file.size??0),hash:checksum(props.sha256),driveHash:checksum(file.sha256Checksum)});
 }
 return result;
}

export async function inventoryClient(secret,body,fetcher=fetch){
 if(!secret)throw Error('Missing reporting credentials');
 const response=await fetcher(endpoint,{redirect:'error',signal:AbortSignal.timeout(20000),
  headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
  ...(body?{method:'POST',body:JSON.stringify(body)}:{method:'GET'})});
 if(!response.ok)throw Error('Report rejected');
 return response.json();
}

export async function audit(env,fetcher=fetch,sleep=pause){
 const send=body=>inventoryClient(env.SYNC_SECRET,body,fetcher);
 for(let pass=0;pass<2;pass++){
  const {generation}=await send();
  let scan;
  try{scan=await scanDrive(JSON.parse(env.DRIVE_BACKUP_CONFIG),fetcher,sleep);}catch{/* Never forward provider diagnostics. */}
  const result=await send({kind:'audit',generation,...(scan?{scan}:{unavailable:true})});
  if(!result.issues.length||result.issues.every(i=>result.confirmed.includes(i))||pass)return result;
  await sleep(30000);
 }
}
