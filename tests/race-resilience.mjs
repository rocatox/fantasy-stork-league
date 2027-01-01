// Local virtual-day rehearsal. Run with Node 22 from the app root.
import './no-network.mjs';
import assert from 'node:assert/strict';
import {readFileSync,mkdirSync} from 'node:fs';
import {build} from 'esbuild';
import {timerDecision} from '../lib/sync-timer.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';
import {syncBudget} from '../scripts/sync-budget.mjs';
import {RACE_VERSION} from '../lib/race.mjs';
import {MIGRATION_START_VERSION} from '../lib/migration-start.mjs';

const read=p=>readFileSync(p,'utf8');
const boundaryVersion=JSON.parse(read('data/boundary-source.json')).version;
const sources=JSON.parse(read('data/seed.json')).studies.map(s=>s.studyId);
// Compile the unmodified runner body once. Each pass gets fresh local variables.
const runner=read('scripts/race-runner.ts');
const cut=runner.indexOf('const budget=');
assert.ok(cut>0);
const dir='.runner/race-resilience';
mkdirSync(dir,{recursive:true});
await build({stdin:{contents:runner.slice(0,cut)+'export async function run(){\n'+runner.slice(cut)+'\n}',
 resolveDir:process.cwd()+'/scripts',loader:'ts'},platform:'node',bundle:true,format:'esm',outfile:dir+'/run.mjs'});
const {run}=await import('../'+dir+'/run.mjs');
Object.assign(process.env,{APP_ORIGIN:'https://race.test',SYNC_SECRET:'fixture',MOVEBANK_API_TOKEN:'fixture',FORCE_RECONCILE:'false'});
const minute=60000,day=Date.parse('2027-06-24T04:00:00Z');
const start=day+240*minute,end=day+600*minute;
const slot=t=>syncPolicy(t).slot;
const iso=t=>new Date(t).toISOString();
// Rounded bytes and parsing milliseconds from the synthetic late-June export profiles.
const profiles={60:[389472,202],15:[1569470,778],10:[2359677,1048],5:[4730311,2053],1:[23924727,10657]};
const cadence=[60,15,10,15,5,15,60,10,15,1];
const current=[1,2,2,2,1,1,1,0,6,1,1,2,3,9,4,0,0,0,7,5,0,3,0,0,10,0,11,0,0,0,8,0,2,7,12,5,0,4,4,13,8,6,3,5];
const log=console.log;
let now,summary;
Date.now=()=>now;
console.log=line=>{if(line.startsWith('{"status":"race-queue-summary"'))summary=JSON.parse(line);};
console.error=line=>{if(!String(line).includes('race-failed'))log(line);};

async function replay(n,{policy,reserve,continuation,cleanup=1,missMinutes=[],discovery=1787,name,slow=false,delay=0,seconds=0,meta=0,gps=0,burst=false,offset=0}){
 const width=n===current.length?14:sources.length;
 const birds=Array.from({length:n},(_,i)=>{
  const source=((current[i]??(i-current.length))+width-offset)%width;
  const study={studyId:String(1000+source),license:'CC BY 4.0'};
  return {birdId:study.studyId+':Bird'+i,individualId:String(i+1),name:'Bird'+i,study,year:2027,priority:0,
   affected:source<meta+gps,source,i,checks:[]};
 });
 const index=new Map(birds.map(b=>[b.birdId,b]));
 let cached=0,timer={},busy=0,pending=false,deadline,attempts=0,limited=0,archives=0,stats=0,maintenance;
 const studies=sources.map(studyId=>({studyId}));
 const maintained=new Set(),leases=new Set();
 let discoveryLeft=discovery*1000,discoveryEnd=0,firstChecks=0;
 let dense,resumed=0,cuts=0;
 let fresh=0,failed=false,yields=0,runtime=0,missedDispatches=0;
 const sealed=new Set(),recentDelays=[];
 let seen,unexpected,metadataRequests,blocked;
 const incident=()=>now>=start&&now<end;
 function advance(ms){
  now+=Math.round(ms);
  if(now>=deadline){now=deadline;throw new DOMException('budget','TimeoutError');}
 }
 function timeout(){advance(180000);throw new DOMException('timeout','TimeoutError');}
 function api(a){
  const b=index.get(a.birdId);
  switch(a.action){
   case 'queue':
    advance(1000);
    return {version:RACE_VERSION,migrationStartVersion:MIGRATION_START_VERSION,boundaryVersion,
     targets:birds.map(({checks,...t})=>({...t,state:t.state?{...t.state,checkGap:t.reason}:null}))};
   case 'cycle-begin':return {cycleId:'fixture'};
   case 'claim':
    assert.ok(!leases.has(b));leases.add(b);return {lease:b.birdId,state:b.state};
   case 'release':assert.ok(leases.delete(b));return {};
   case 'commit':{
    assert.ok(leases.delete(b));
    const began=Date.parse(a.result.startedAt);
    assert.ok(!b.checks.some(c=>c.slot===slot(began)),'duplicate successful download');
    fresh++;
    b.checks.push({at:now,began,slot:slot(began)});
    b.state={version:RACE_VERSION,migrationStartVersion:MIGRATION_START_VERSION,boundaryVersion,checkedAt:iso(now),slot:slot(began)};
    delete b.failedAt;delete b.reason;return {status:'succeeded'};
   }
   case 'cycle-end':
    assert.equal(a.remaining,a.gaps.length);
    assert.equal(new Set(a.gaps.map(g=>g[1])).size,a.remaining);
    assert.equal(leases.size,0);
    for(const [,id,reason] of a.gaps){
     const t=index.get(id);
     if(reason==='failed'){failed=true;t.failedAt=now;t.reason=reason;}
     else t.reason??=reason;
    }
    pending=a.remaining>0;
    return {};
   default:throw Error('Unknown API call');
  }
 }
 function feed(u){
  assert.equal(u.origin+u.pathname,'https://www.movebank.org/movebank/service/direct-read');
  const get=k=>u.searchParams.get(k),source=Number(get('study_id'))-1000;
  const kind=get('entity_type');
  if(kind==='event'){
   const b=birds[Number(get('individual_id'))-1];
   assert.equal(b.source,source);
   assert.equal(get('timestamp_start'),'20261216050000000');
   assert.ok(!seen.has(b));seen.add(b);
   if(incident()&&source<meta){
    // A pass crossing 04:00 may already have valid metadata.
    assert.ok(metadataRequests.get(source)<start);
    cached++;
   }
   if(incident()&&source>=meta&&source<meta+gps){
    const count=(blocked.get(source)||0)+1;blocked.set(source,count);assert.ok(count<=2);
    timeout();
   }
   const [bytes,parse]=profiles[cadence[b.i%10]];
   advance(seconds&&(!burst||incident())?seconds*1000:400+parse+(slow?8000:1500)+1000*bytes/(slow?500000:2000000));
   return new Response('event_id,timestamp,location_long,location_lat,visible\n');
  }
  if(kind==='study'){
   assert.ok(!metadataRequests.has(source));metadataRequests.set(source,now);
   if(incident()&&source<meta)timeout();
  }
  advance(slow?2000:500);
  const members=birds.filter(b=>b.source===source);
  const csv=(header,row)=>new Response(header+'\n'+members.map(b=>row(b.individualId,b.name)).join('\n')+'\n');
  switch(kind){
   case 'study':return new Response('i_have_download_access,license_type\ntrue,CC_BY\n');
   case 'individual':return csv('id,local_identifier,taxon_canonical_name',(i,name)=>i+','+name+',Ciconia ciconia');
   case 'tag':return csv('id,local_identifier',i=>i+',tag'+i);
   case 'deployment':return csv('id,individual_id,tag_id,deploy_on_timestamp,deploy_off_timestamp',i=>[i,i,i,'2026-01-01',''].join(','));
   default:throw Error('Unknown feed request');
  }
 }
 globalThis.fetch=async(url,o)=>{
  try{return String(url)==='https://race.test/api/race'?Response.json(api(JSON.parse(o.body))):feed(new URL(url));}
  catch(e){if(e.name!=='TimeoutError')unexpected??=e;throw e;}
 };
 // Cloudflare dispatch path only. Busy includes startup delay and teardown.
 for(let tick=day+11*minute+(continuation?34000:0);tick<day+1440*minute;tick+=15*minute){
  const {slot:key,maintenanceSlot}=syncPolicy(tick);
  const decision=timerDecision({now:tick,slot:key,state:timer,sources:studies,
   runs:tick<busy?[{status:'in_progress'}]:[],otherPending:pending||!maintained.has(maintenanceSlot)});
  if(decision!=='dispatch')continue;
  if(missMinutes.includes(Math.floor((tick-day)/minute))){missedDispatches++;continue;}
  timer={slot:key,attempts:timer.slot===key?timer.attempts+1:1,lastAcceptedAt:iso(tick),lastDispatchAt:iso(tick)};
  assert.ok(timer.attempts<=3);attempts++;
  const lag=Array.isArray(delay)?delay[(attempts-1)%delay.length]:delay;
  recentDelays.push(lag*minute);
  if(recentDelays.length>4)recentDelays.shift();
  const origin=tick+lag*minute;
  now=origin+20000;
  const budget=stage=>syncBudget(stage,{start:origin,clock:()=>now});
  const currentSlot=slot(now);
  const studySeconds=currentSlot.endsWith(':00')?discovery:slow?224:209;
  if(continuation&&!discoveryEnd){
   const stage=budget('studies');
   if(attempts===1){
    stage.protectRace();
    now=origin+23*minute; // previous studies plus setup
    dense=continuation.discovery({advance,failSave:continuation.failSave});
   }
   deadline=stage.deadline;
   const protect=continuation.protect&&timer.attempts>1&&pending&&slot(now)===key;
   const stop=protect?continuation.stop(now,deadline):deadline;
   if(continuation.protect==='early')deadline=stop;
   if(!dense.finished&&deadline-now>30000){
    // Shift only the simulated study clock so signal and exhausted share its cutoff.
    const capped=deadline===stage.deadline?stage:syncBudget('studies',{start:deadline-42*minute,clock:()=>now});
    const result=await dense.pass(capped,attempts===1);
    if(result){
     resumed=result.resumed;
     if(continuation.protect==='selective'&&resumed&&timer.attempts===2&&pending&&
        fresh>0&&!failed&&stage.protectContinuation(key))deadline=stage.deadline;
    }
   }
   if(dense.finished){
    if(continuation.protect==='finish')deadline=Math.max(now,stop);
    const used=Math.min(discoveryLeft,Math.max(0,deadline-now));
    discoveryLeft-=used;now+=used;
    if(!discoveryLeft)discoveryEnd=Math.ceil((now-day)/minute);
   }
   if(!discoveryEnd){
    if(attempts>1&&deadline<origin+42*minute)cuts++;
    now+=30000;
   }
  }else if(reserve!==undefined&&discoveryLeft){
   // Synthetic discovery workload, with the production clock and stage limits.
   // Model a resumable tail. The separate runner test covers real checkpoints.
   const stage=budget('studies');
   if(reserve&&attempts===1)stage.protectRace();
   const used=Math.min(discoveryLeft,stage.remaining());
   discoveryLeft-=used;now+=used;
   if(discoveryLeft)now+=30000; // checkpoint, release, handoff
   else discoveryEnd=Math.ceil((now-day)/minute);
  }else now+=studies[0].lastSuccessSlot===currentSlot?5100:studySeconds*1000;
  if(continuation?discoveryEnd:(!discoveryLeft||reserve===undefined))for(const s of studies)s.lastSuccessSlot=currentSlot;
  const raceStart=now;fresh=0;failed=false;
  deadline=budget('race').deadline;
  summary=null;seen=new Set();metadataRequests=new Map();blocked=new Map();
  process.env.SYNC_STARTED_MS=String(origin);
  await run();
  if(unexpected)throw unexpected;
  assert.equal(summary.queued,n);
  if(attempts===1)firstChecks=fresh;
  assert.equal(summary.fresh,fresh);
  assert.equal(summary.cached,summary.completed-fresh);
  assert.equal(summary.failedChecks>0,failed);
  assert.equal(summary.liveOnly,true);
  assert.equal(summary.workflowStartMs,origin);
  assert.equal(summary.remaining>0,pending);
  assert.ok(now<=deadline);
  if(summary.reason==='budget')limited++;
  process.exitCode=0;
  now+=1000;
  // Model the shared history and statistics stages at slow maintenance costs.
  const window=syncPolicy(now).maintenanceSlot;
  if(window!==maintenance){maintenance=window;archives=191;stats=0;}
  // This June day has no daylight saving transition. Count only the four
  // original batches completed before their own deadlines.
  const windowEnd=day+(Math.floor((now-day)/(360*minute))+1)*360*minute;
  const raceEnd=day+(Math.floor((tick-day)/(120*minute))+1)*120*minute;
  const cutoff=policy?.({recentDelays,tick,origin,now,raceEnd,windowEnd,attempt:timer.attempts,
   studiesComplete:studies.every(s=>s.lastSuccessSlot===key),
   remaining:summary.remaining,reason:summary.reason,fresh,failed,elapsed:now-raceStart,
   work:archives*10760+(stats+Math.max(0,archives-55))*9333})??Infinity;
  if(cutoff<Infinity)yields++;
  const history=budget('history');
  while(archives&&now<cutoff&&history.canStart()){
   now+=10760;archives--;if(archives>=55)stats++;
  }
  const statistics=budget('statistics');
  while(stats&&now<cutoff&&statistics.canStart()){now+=9333;stats--;}
  if(!archives&&!stats&&statistics.canStart()){
   maintained.add(window);
   if(now<windowEnd&&windowEnd<=day+1440*minute)sealed.add(window);
  }
  runtime+=now-origin+cleanup*minute;
  assert.ok(now-origin<=56*minute);
  busy=now+cleanup*minute;
 }
 assert.equal(new Set(birds.filter(b=>b.affected).map(b=>b.source)).size,meta+gps);
 const healthy=birds.filter(b=>!b.affected);
 const coverage=Array.from({length:12},(_,i)=>{
  const begin=day+i*120*minute;
  const due=b=>!b.checks.some(c=>c.began>=begin&&c.at<begin+120*minute);
  return {missing:birds.filter(due).length,healthyMiss:healthy.filter(due).length};
 });
 const worst=group=>Math.ceil(Math.max(...group.map(b=>{
  const times=[day,...b.checks.map(c=>c.at).filter(t=>t<day+1440*minute),day+1440*minute];
  return Math.max(...times.slice(1).map((t,i)=>t-times[i]));
 }))/minute);
 const refresh=birds.map(b=>b.checks.find(c=>c.began>=end)?.at??Infinity);
 const recovery=Math.ceil((Math.max(...refresh)-end)/minute);
 const missed=coverage.slice(2,5).map(c=>c.healthyMiss);
 const full=coverage.filter(c=>!c.missing).length;
 assert.ok(!birds.some(b=>b.affected&&b.source>=meta&&b.checks.some(c=>c.began>=start&&c.began<end)));
 if(continuation){
  assert.ok(discoveryEnd&&dense.finished);
  return {...(policy?{yields,minutes:Math.ceil(runtime/minute),missedDispatches}:{}),first:n-coverage[0].missing,full,misses:coverage.reduce((s,c)=>s+c.healthyMiss,0),
   gap:worst(healthy),discoveryEnd,resumed,cuts,attempts,maintenance:sealed.size};
 }
 if(reserve!==undefined){
  assert.equal(sealed.size,4);
  assert.ok(discoveryEnd>0&&discoveryEnd<120,'discovery must finish before checkpoint expiry');
  return {firstChecks,firstWindow:n-coverage[0].missing,discoveryEnd,full,attempts,maintenance:sealed.size};
 }
 if(policy)return {full,gap:worst(healthy),allGap:worst(birds),attempts,yields,
  minutes:Math.ceil(runtime/minute),maintenance:sealed.size,misses:coverage.reduce((sum,c)=>sum+c.healthyMiss,0)};
 if(name==='normal'||(name==='slow'&&n<=96))assert.equal(full,12);
 if(name==='2meta+1gps'||(gps&&n<=96))assert.deepEqual(missed,[0,0,0]);
 if((meta||gps)&&!slow)assert.ok(recovery<=35);
 assert.equal(maintained.size,4);
 assert.ok(Number.isFinite(recovery));
 return {name,n,attempts,limited,full,healthy:healthy.length,missed,gap:worst(healthy),allGap:worst(birds),recovery,maintenance:maintained.size,cached,missByWindow:coverage.map(c=>c.missing)};
}
if(process.argv.includes('--cutoff-safety')){
 const {compareSafety}=await import('./maintenance-allocation.mjs');
 await compareSafety(replay,log);
}else if(process.argv.includes('--continuation')){
 const {compare}=await import('./continuation-discovery.mjs');
 await compare(replay,t=>{now=t;},log);
}else if(process.argv.includes('--reserve')){
 log('birds case | current / reserved: first checks, checks by 02:00, discovery end minute, full windows, jobs, maintenance');
 for(const n of [44,96,144])for(const scenario of [
  {name:'ordinary',discovery:1787},{name:'prolonged',discovery:2500},
  {name:'delayed',discovery:2500,delay:15},{name:'extended',discovery:4200},
  {name:'mixed',discovery:2500,delay:15,meta:2,gps:1}
 ]){
  const rows=[];
  for(const reserve of [false,true])rows.push(await replay(n,{...scenario,reserve,slow:true}));
  const [base,protectedRun]=rows;
  log([n,scenario.name,...rows.map(row=>Object.values(row).join(','))].join(' '));
  if(scenario.name==='ordinary')assert.deepEqual(protectedRun,base);
  else assert.ok(protectedRun.firstChecks>base.firstChecks);
  if(n===44)assert.equal(protectedRun.firstChecks,n);
  if(n<=96)assert.ok(protectedRun.full>=base.full);
  if(n===96&&scenario.name==='prolonged')assert.equal(protectedRun.firstWindow,n);
 }
}else if(process.argv.includes('--allocation')){
 const {compare}=await import('./maintenance-allocation.mjs');
 await compare(replay,log);
}else{
const sweep=process.argv.includes('--sweep');
const scenarios=sweep?[3,4,5,6,7].flatMap(gps=>[0,4,8,12].map(offset=>({name:gps+'gps@'+offset,gps,offset}))):[
 {name:'normal'},{name:'slow',slow:true},{name:'slow+15',slow:true,delay:15},
 {name:'30s',seconds:30},{name:'60s',seconds:60},{name:'120s-burst',seconds:120,burst:true},
 {name:'2meta+1gps',meta:2,gps:1},{name:'2meta+1gps-slow',meta:2,gps:1,slow:true,delay:15},
 {name:'7gps',gps:7},{name:'7gps-slow',gps:7,slow:true,delay:15}
];
log('scenario birds runs budgetStops fullWindows healthy missedHealthyAt06/08/10 maxHealthyGap maxAllGap refreshAfter10 maintenance preloadedMetadataExports missingPerWindow');
for(const n of (sweep?[44,96]:[44,96,144,191]))for(const scenario of scenarios){
 const row=await replay(n,scenario);
 log(Object.values(row).join(' '));
}
}
