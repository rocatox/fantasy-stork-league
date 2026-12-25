import {boundedJson,RequestBodyError} from '../../../lib/bounded-json';
import {env} from 'cloudflare:workers';
import {availableInvite,ensureInvite,allowJoinAttempt} from '../../../lib/league-invites';
import {inviteCode} from '../../../lib/invite.mjs';
import {applyTrade,cleanTrades,TRADE_ACTIONS} from '../../../lib/trades.mjs';
import {membershipYear,entryOpen} from '../../../lib/league-membership.mjs';
import {birdRecord} from '../../../lib/bird-lifecycle.mjs';
import boundary from '../../../data/boundary-source.json';
import {addStandings} from '../../../lib/standings';
import {nameLeagues} from '../../../lib/profiles';
import {getUser} from '../../../lib/auth';
import {database,getBirds,json,safeWrite} from '../../../lib/store';
import {recoverDraft} from '../../../lib/draft-recovery.mjs';
import {unavailableBirdIds,eligible,teamSize,turn,cutoff} from '../../../lib/rules.mjs';
import {disbandExpired} from '../../../lib/disband';
export const dynamic='force-dynamic';
export async function GET(req:Request){
 const start=Date.now(),u=await getUser(req),authenticated=Date.now();if(!u)return json({leagues:[],signedIn:false});
 await disbandExpired(Date.now(),u.userId);const maintained=Date.now();
 const rows=await database().prepare("SELECT state FROM leagues WHERE json_extract(state,'$.status') NOT IN ('disbanded','abandoned') AND EXISTS (SELECT 1 FROM json_each(leagues.state,'$.members') WHERE json_extract(value,'$.id')=?)").bind(u.userId).all();
 const own=rows.results.map((r:any)=>JSON.parse(r.state));
 const invited=await Promise.all(own.map((l:any)=>ensureInvite(database(),l))),loaded=Date.now();
 const named=await nameLeagues(invited),profiled=Date.now();
 const leagues=await addStandings(named),finished=Date.now();
 // Optional aggregate wall timings only: no identity, token, league or GPS data.
 if((env as any).PROFILE_REQUESTS==='true')console.log('request-profile',JSON.stringify({route:'leagues',authMs:authenticated-start,maintenanceMs:maintained-authenticated,loadMs:loaded-maintained,profilesMs:profiled-loaded,standingsMs:finished-profiled}));
 return json({signedIn:true,userId:u.userId,leagues});
}
export async function POST(req:Request){
 if(!safeWrite(req))return json({error:'Same-origin JSON required'},403);
 const u=await getUser(req,true);if(!u)return json({error:'Sign in to manage leagues'},401);
 let b:any;try{b=await boundedJson(req);}catch(e){return json({error:e instanceof RequestBodyError?e.message:'Invalid request'},e instanceof RequestBodyError?e.status:400);}
 if(!b||typeof b!=='object'||Array.isArray(b)||typeof b.action!=='string')return json({error:'Invalid request'},400);
 const db=database();const now=Date.now();
 await disbandExpired(now,u.userId);
 const entering=b.action==='create'||b.action==='join';
 if(entering&&!entryOpen(now))return json({error:'Creating and joining leagues opens after June 30 Eastern'},409);
 const year=membershipYear(now),seasonStart=cutoff(year)/1000,seasonEnd=Date.parse(`${year}-07-01T04:00:00Z`)/1000;
 const membershipGuard="(SELECT COUNT(*) FROM leagues AS owned WHERE json_extract(owned.state,'$.status') NOT IN ('disbanded','abandoned') AND CAST(json_extract(owned.state,'$.year') AS INTEGER)>=? AND EXISTS (SELECT 1 FROM json_each(owned.state,'$.members') AS member WHERE json_extract(member.value,'$.id')=?))<6";
 const entryGuard=membershipGuard+" AND (unixepoch('now')<? OR unixepoch('now')>=?)";
 if(b.action==='create'){
  const name=String(b.name||'').trim().slice(0,60),displayName=u.displayName;
  if(!name)return json({error:'Enter a league name'},400);if(!displayName)return json({error:'Set a username of 15 characters or fewer through your account avatar before creating a league'},400);

  const id=crypto.randomUUID(),invite=await availableInvite(db);const y=new Date().getUTCFullYear();
  const s={id,name,owner:u.userId,invite,year:y+(now>=cutoff(y)?1:0),status:'lobby',members:[{id:u.userId,name:displayName,joinedOrder:0}],picks:[],size:0,createdAt:new Date().toISOString()};
  const created=await db.prepare(`INSERT OR IGNORE INTO leagues(id,invite,state) SELECT ?,?,? WHERE ${entryGuard}`).bind(id,invite,JSON.stringify(s),year,u.userId,seasonStart,seasonEnd).run();if(!created.meta.changes)return json({error:'You can belong to at most 6 active leagues; creating and joining is closed during the season'},409);return json({league:(await nameLeagues([s]))[0]});
 }
 if(b.action==='join'){if(!await allowJoinAttempt(db,u.userId,now,req.headers.get('cf-connecting-ip')))return json({error:'Too many join attempts. Please try again in 10 minutes.'},429);if(!inviteCode(b.invite))return json({error:'Enter a six-digit invite code'},400);}
 const row=await db.prepare(b.action==='join'?'SELECT * FROM leagues WHERE invite=?':'SELECT * FROM leagues WHERE id=?').bind(String(b.action==='join'?b.invite:b.id).trim()).first();
 if(!row)return json({error:'League unavailable'},404);const s=JSON.parse(row.state);const member=s.members.find((m:any)=>m.id===u.userId);
 if(b.action!=='join'&&!member)return json({error:'League unavailable'},404);
 if(['disbanded','abandoned'].includes(s.status))return json({error:'This league has been disbanded'},409);
 if(b.action==='join'){
  if(member)return json({league:(await nameLeagues([s]))[0]});if(s.status!=='lobby'||s.members.length>=8)return json({error:'League is full or draft has started'},409);
  const name=u.displayName;if(!name)return json({error:'Set a username of 15 characters or fewer through your account avatar before joining a league'},400);s.members.push({id:u.userId,name,joinedOrder:1+Math.max(-1,...s.members.map((m:any,i:number)=>Number.isFinite(m.joinedOrder)?m.joinedOrder:i))});
 }else{
  if(!member)return json({error:'League unavailable'},404);
  if(TRADE_ACTIONS.includes(b.action)){try{applyTrade(s,u.userId,b.action,b,now);}catch(e:any){return json({error:e.message},409);}}
  else if(b.action==='disband'){
   if(s.owner!==u.userId)return json({error:'Host only'},403);
   if(!['lobby','draft'].includes(s.status))return json({error:'A league can only be disbanded before its draft is complete'},409);
   s.status='disbanded';s.disbandedAt=new Date(now).toISOString();s.disbandReason='Disbanded by host';s.invite=crypto.randomUUID().replaceAll('-','');
  }else if(b.action==='leave'){
   if(s.status==='lobby'&&b.draftRevision===undefined){
    if(s.owner===u.userId)return json({error:'The host must disband the league instead of leaving'},403);
    s.members=s.members.filter((m:any)=>m.id!==u.userId);
   }else if(s.status!=='draft'||b.draftRevision!==(s.draftRevision||0)||!recoverDraft(s,now,u.userId)){
    // An old lobby confirmation or another departure must never silently end a draft.
    return json({error:'League changed or its draft deadline passed. Refresh and try again.'},409);
   }
  }
  else if(b.action==='start'){
   if(s.owner!==u.userId||s.status!=='lobby'||s.members.length<2)return json({error:'Owner may start with at least 2 players'},409);
   if(now>=cutoff(s.year))return json({error:'January 15 deadline has passed'},409);
   s.size=teamSize((await getBirds()).filter((b:any)=>eligible(b,now)).length,s.members.length);if(s.size<1)return json({error:'Not enough eligible birds'},409);
   s.members=s.members.map((m:any,i:number)=>({...m,joinedOrder:Number.isFinite(m.joinedOrder)?m.joinedOrder:i}));
   for(let i=s.members.length-1;i>0;i--){const a=new Uint32Array(1);crypto.getRandomValues(a);const j=a[0]%(i+1);[s.members[i],s.members[j]]=[s.members[j],s.members[i]];}
   s.status='draft';s.draftStartedBy=u.userId;s.draftStartedAt=new Date(now).toISOString();s.raceRulesVersion=1;s.raceBoundaryVersion=boundary.version;
  }else if(b.action==='pick'||b.action==='replace'||b.action==='swap'){
   const swapping=b.action==='swap',replacing=b.action==='replace'||swapping;
   const original=replacing?s.picks.find((p:any)=>p.birdId===b.originalBirdId&&p.userId===u.userId):null;
   if(swapping&&(!original||s.status!=='ready'))return json({error:'Swaps are available for your own storks during the trade phase'},409);
   if(replacing&&!swapping&&(!original?.replacementRequired||s.status!=='ready'))return json({error:'Replacements are available for affected picks during the trade phase only'},409);
   if((!replacing&&s.status!=='draft')||now>=cutoff(s.year))return json({error:'Draft is closed'},409);
   if(!replacing&&s.members[turn(s.picks.length,s.members.length)].id!==u.userId)return json({error:'It is another playerâ€™s turn'},409);
   const bird=(await getBirds()).find((x:any)=>x.id===b.birdId);
   if(!bird||!eligible(bird,now)||unavailableBirdIds(s).includes(bird.id))return json({error:'Bird is not available or eligible'},409);
   if(bird.boundaryVersion!==boundary.version)return json({error:'Waiting for the updated boundary check; retry after the next sync'},409);
   const metadataRow=await db.prepare('SELECT payload FROM sync_state WHERE id=?').bind('metadata:'+bird.studyId).first();
   const animal=metadataRow?JSON.parse(metadataRow.payload).individuals.find((a:any)=>a.local_identifier===bird.name):null;
   if(!animal?.id)return json({error:'Bird identity has not been verified; wait for the next discovery sync'},409);
   const pick={bird:birdRecord(bird),birdId:bird.id,individualId:String(animal.id),userId:u.userId,pickedAt:new Date(now).toISOString(),observationAt:bird.latestValidFixUtc};
   if(swapping){s.swaps=[...(s.swaps||[]),{original,replacement:pick,swappedAt:new Date(now).toISOString()}];s.picks[s.picks.indexOf(original)]=pick;}
   else if(replacing){s.replacements=[...(s.replacements||[]),{original,replacementBirdId:bird.id,replacedAt:new Date(now).toISOString()}];s.picks[s.picks.indexOf(original)]=pick;}
   else s.picks.push(pick);
   if(s.status==='draft'&&s.picks.length===s.members.length*s.size){s.status='ready';s.draftCompletedBy=u.userId;s.draftCompletedAt=new Date(now).toISOString();}
  }else return json({error:'Unknown action'},400);
 }
 // Async bird/identity reads may cross midnight; never commit that late pick.
 const unfinished=['lobby','draft'].includes(JSON.parse(row.state).status);
 const deadlineGuard=unfinished||b.action==='replace'||b.action==='swap'||TRADE_ACTIONS.includes(b.action);
 cleanTrades(s,now,['swap','replace'].includes(b.action)?u.userId:null);
 // Compare the reviewed proposals with actual cancellations before saving.
 if((b.action==='acceptTrade'||b.action==='swap')&&b.reviewedConflicts!==undefined){
  const pending=new Set((JSON.parse(row.state).trades||[]).filter((t:any)=>t.status==='pending'&&(t.from===u.userId||t.to===u.userId)).map((t:any)=>t.id));
  const cancelled=(s.trades||[]).filter((t:any)=>pending.has(t.id)&&t.status==='cancelled').map((t:any)=>t.id).sort();
  if(JSON.stringify(cancelled)!==JSON.stringify(b.reviewedConflicts))return json({error:'Pending proposals changed. Review the exchange again.'},409);
 }
 if(deadlineGuard&&Date.now()>=cutoff(s.year)){
  await disbandExpired(Date.now(),u.userId);return json({error:unfinished?'League disbanded: its draft was unfinished at the January 15 deadline':'The preseason roster window is closed'},409);
 }
 const update=await db.prepare("UPDATE OR IGNORE leagues SET state=?,invite=?,revision=revision+1 WHERE id=? AND revision=? AND (?=0 OR unixepoch('now')<?)"+(b.action==='join'?` AND ${entryGuard}`:'')).bind(JSON.stringify(s),s.invite,s.id,row.revision,deadlineGuard?1:0,cutoff(s.year)/1000,...(b.action==='join'?[year,u.userId,seasonStart,seasonEnd]:[])).run();
 if(!update.meta.changes){await disbandExpired(Date.now(),u.userId);return json({error:b.action==='join'?'Unable to join: limit of 6 active leagues, season closed, or league changed. Refresh and try again.':'League changed or its draft deadline passed. Refresh and try again.'},409);}if(b.action==='leave')return json({left:true});return json({league:(await nameLeagues([s]))[0]});
}
