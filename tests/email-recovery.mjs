// Node 22.13+, from repository root. All HTTP terminates in this process.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {newNotificationAccount} from '../lib/notifications.mjs';
import {minute,day,start,now,setTime,config,database,deliverEmail,pumpEmails,cap,rolling} from './local-email-fixture.mjs';

const {outputFiles}=await build({entryPoints:['lib/operational-monitor.ts'],bundle:true,
  write:false,platform:'node',format:'esm'});
const {collectOperations,runOperations}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
import {STUDY_IDS} from '../lib/operational-policy.mjs';
Object.assign(config,{OPERATIONS_ENABLED:'true',BUG_REPORT_EMAIL:'owner@example.test'});
const noon=start+720*minute;
const channels=['player','owner','bug'];
let passed=0;

async function scenario(label,test){
  setTime(noon);
  const {sql,stmt}=database();
  const account=newNotificationAccount(now-minute);
  account.preferences.email_race=true;
  account.emailUnsubscribeToken=crypto.randomUUID()+crypto.randomUUID();
  stmt("INSERT INTO leagues VALUES('L',?)").run(JSON.stringify({
    id:'L',name:'Synthetic league',status:'ready',year:2027,members:[{id:'user'}],picks:[]}));
  const save=()=>stmt("INSERT INTO notification_accounts(user_id,payload) VALUES('user',?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload").run(JSON.stringify(account));
  function enqueue(kind,id='one'){
    if(kind==='player'){
      account.events.push({id,createdAt:now,title:'Arrival confirmed',body:id,category:'race',
        leagueName:'Synthetic league',leagueId:'L',emailSuppressed:false,actionable:false});
      save();
    }else if(kind==='owner'){
      stmt('INSERT INTO operational_email(id,created_at,payload) VALUES(?,?,?)').run(id,now,
        JSON.stringify([{id:'sync',level:'critical',message:'Synthetic alert '+id}]));
    }else{
      assert.equal(kind,'bug');
      stmt("INSERT INTO bug_reports(id,user_id,title,area,description,created_at) VALUES(?,'user','Test','other','Fixture',?)").run(id,now);
    }
  }
  const status=(kind,id='one')=>stmt({
    player:'SELECT status FROM notification_email_queue WHERE event_id=?',
    owner:'SELECT status FROM operational_email WHERE id=?',
    bug:'SELECT status FROM bug_report_email WHERE report_id=?'
  }[kind]).get(id).status;
  function budget(used,previous=0){
    for(let d=-previous;d<=0;d++)if(d||used)
      stmt('INSERT INTO notification_email_budget VALUES(?,?)').run(
        'day:'+new Date(start+d*day*minute).toISOString().slice(0,10),d?cap:used);
  }
  const calls=[],processed=new Map(),faults=[],violations=[];
  let clerkDown=false,outageUntil=0;
  const outageFor=minutes=>{outageUntil=now+minutes*minute;};
  const check=(ok,why)=>{if(!ok){violations.push(why);throw Error(why);}};
  globalThis.fetch=async(url,opts)=>{
    if(url===config.APP_ORIGIN+'/api/notification-jobs'){
      check(JSON.parse(opts.body).action==='email','wrong job');
      try{return Response.json(await deliverEmail(now));}catch{return new Response(null,{status:500});}
    }
    if(url==='https://api.clerk.com/v1/users/user'){
      if(clerkDown)return new Response(null,{status:503});
      return Response.json({primary_email_address_id:'a',email_addresses:[
        {id:'a',email_address:'user@example.test',verification:{status:'verified'}}]});
    }
    check(url==='https://api.brevo.com/v3/smtp/email','unexpected request');
    const body=JSON.parse(opts.body),key=body.headers.idempotencyKey;
    check(body.to.length===1&&body.to[0].email.endsWith('@example.test'),'recipient');
    check(!!key,'no idempotency key');
    const kind=body.to[0].email==='user@example.test'?'player':body.subject.includes('Bug report')?'bug':'owner';
    const previous=calls.find(c=>c.key===key);
    if(previous)check(previous.body===opts.body,'changed retry payload');
    calls.push({kind,key,body:opts.body,t:(now-noon)/minute});
    const fault=(now<outageUntil)?503:faults.shift();
    if(processed.has(key)&&now-processed.get(key)<15*minute)
      return Response.json({code:'duplicate_parameter',message:'Idempotency key already processed'},{status:400});
    if(fault==='timeout')throw new TypeError('Offline');
    if(fault?.conflict){
      return Response.json({code:fault.conflict},{status:409,headers:fault.after?{'Retry-After':fault.after}:{}});
    }
    if(typeof fault==='number')return Response.json({code:'fixture'},{status:fault});
    if(fault?.after)return Response.json({code:'limited'},{status:429,headers:{'Retry-After':fault.after}});
    check(!processed.has(key),'duplicate after deduplication window');
    processed.set(key,now);
    if(fault==='lost-response')throw new TypeError('Accepted but response lost');
    return Response.json({messageId:'fixture-'+calls.length},{status:201});
  };
  async function tick(t){
    assert(noon+t*minute>=now);
    setTime(noon+t*minute);
    return (await pumpEmails(config)).status;
  }
  async function through(t){
    for(let i=(now-noon)/minute+1;i<=t;i++)await tick(i);
  }
  const sample=async()=> (await collectOperations(config,now,()=>{throw Error('No external metrics');})).email;
  try{
    await test({enqueue,status,budget,calls,processed,faults,tick,through,save,sample,stmt,outageFor,
      setClerkDown:v=>{clerkDown=v;}});
    assert.deepEqual(violations,[]);
    assert.equal(stmt('SELECT count(*) n FROM notification_email_lock').get().n,0);
    const charges=stmt("SELECT attempts FROM notification_email_budget WHERE period LIKE 'month:%'").all();
    assert.equal(charges.reduce((n,x)=>n+x.attempts,0),calls.length);
    assert.equal(stmt("SELECT count(*) n FROM notification_email_budget WHERE period LIKE 'day:%' AND attempts>?").get(cap).n,0);
    assert.equal(stmt("SELECT count(*) n FROM notification_email_batches WHERE status!='pending' AND payload!='{}'").get().n,0);
    for(const table of ['operational_email','bug_report_email'])
      assert.equal(stmt("SELECT count(*) n FROM "+table+" WHERE status!='pending' AND message IS NOT NULL").get().n,0);
    console.log('PASS',label,'attempts',calls.length,'processed',processed.size);passed++;
  }catch(e){console.error('FAIL',label,e.message.slice(0,350));throw e;}
  finally{sql.close();}
}

for(const kind of channels){
  await scenario(kind+' transient 503 and timeout',async({enqueue,status,tick,through,calls,faults})=>{
    enqueue(kind);faults.push(503,'timeout');await tick(0);await through(3);
    assert.deepEqual(calls.map(c=>c.t),[0,1,2]);assert.equal(new Set(calls.map(c=>c.key)).size,1);
    assert.equal(status(kind),'accepted');
  });
  await scenario(kind+' lost acknowledgement',async({enqueue,status,tick,through,calls,processed,faults,save})=>{
    enqueue(kind);faults.push('lost-response');await tick(0);
    if(kind==='player')save();
    await through(16);
    assert.equal(status(kind),'accepted');assert.equal(processed.size,1);assert.equal(calls.length,2);
  });
  await scenario(kind+' 14-minute cutoff',async({enqueue,status,tick,calls,processed,faults})=>{
    enqueue(kind);faults.push('lost-response');await tick(0);await tick(14);await tick(16);
    assert.equal(status(kind),'uncertain-expired');assert.equal(calls.length,1);assert.equal(processed.size,1);
  });
  await scenario(kind+' six-hour outage and fresh mail',async({enqueue,status,tick,through,calls,outageFor,sample})=>{
    enqueue(kind);outageFor(360);await tick(0);await through(15);
    assert.deepEqual(calls.map(c=>c.t),[0,1,2,4,7,11]);
    assert.equal(status(kind),'uncertain-expired');
    const email=await sample(),channel=email[kind==='owner'?'operational':kind];
    assert.equal(email.failed,kind==='owner'?0:1);
    assert.equal(channel.failed,1);assert.equal(channel.uncertain,1);
    assert.equal(channel.lastFailureAt,now);
    assert.deepEqual(channel.reasons,{'uncertain-expired':1});
    await through(360);enqueue(kind,'fresh');await tick(361);
    assert.equal(status(kind,'fresh'),'accepted');assert.equal(status(kind),'uncertain-expired');
  });
  await scenario(kind+' invalid credentials',async({enqueue,status,tick,through,calls,faults})=>{
    enqueue(kind);faults.push(401);await tick(0);await through(3);
    assert.equal(status(kind),'provider-configuration-error');assert.equal(calls.length,1);
  });
  const conflict={conflict:'concurrent_idempotent_requests'};
  await scenario(kind+' concurrent request conflict',async({enqueue,status,tick,through,faults,calls,processed,sample})=>{
    enqueue(kind);faults.push(conflict);await tick(0);
    assert.equal(status(kind),'pending');await through(2);
    assert.equal(status(kind),'accepted');assert.equal(processed.size,1);
    assert.deepEqual(calls.map(c=>c.t),[0,1]);assert.equal(calls[0].key,calls[1].key);
    assert.equal((await sample())[kind==='owner'?'operational':kind].failed,0);
  });
  await scenario(kind+' competing request completes during backoff',async({enqueue,status,tick,through,faults,calls,processed})=>{
    enqueue(kind);faults.push({...conflict,after:'180'});await tick(0);
    // The other in-flight request succeeds before our next attempt.
    processed.set(calls[0].key,now);
    await through(2);assert.equal(status(kind),'pending');assert.equal(calls.length,1);
    await through(16);assert.equal(status(kind),'accepted');
    assert.deepEqual(calls.map(c=>c.t),[0,3]);assert.equal(calls[0].key,calls[1].key);
    assert.equal(processed.size,1);
  });
  await scenario(kind+' conflict delay cannot extend retry window or pause other mail',async({enqueue,status,tick,through,faults,calls})=>{
    enqueue(kind);faults.push({...conflict,after:'840'});await tick(0);
    const other=kind==='owner'?'player':'owner';
    enqueue(other,'other');await tick(1);assert.equal(status(other,'other'),'accepted');
    await through(13);assert.equal(status(kind),'pending');
    await through(16);assert.equal(status(kind),'uncertain-expired');
    assert.deepEqual(calls.map(c=>c.kind),[kind,other]);
  });
  await scenario(kind+' unrelated conflict is terminal',async({enqueue,status,tick,through,faults,calls,processed})=>{
    enqueue(kind);faults.push(409);await tick(0);await through(16);
    assert.equal(status(kind),'provider-rejected');assert.equal(calls.length,1);assert.equal(processed.size,0);
  });
  await scenario(kind+' persistent conflict stops safely',async({enqueue,status,tick,through,faults,calls,processed})=>{
    enqueue(kind);faults.push(...Array(7).fill(conflict));await tick(0);await through(20);
    assert.deepEqual(calls.map(c=>c.t),[0,1,2,4,7,11]);
    assert.equal(new Set(calls.map(c=>c.key)).size,1);assert.equal(processed.size,0);
    assert.equal(status(kind),'uncertain-expired');
  });
}

await scenario('owner gets last available attempt',async({budget,enqueue,tick,status,calls})=>{
  budget(cap-1);enqueue('player');enqueue('owner');await tick(0);
  assert.equal(status('owner'),'accepted');assert.equal(status('player'),'pending');
  await tick(719);await tick(720);assert.deepEqual(calls.map(c=>[c.kind,c.t]),[['owner',0],['player',720]]);
});
await scenario('owner arrives after exhaustion',async({budget,enqueue,tick,status,sample,calls})=>{
  budget(cap-1);enqueue('owner','first');await tick(0);enqueue('owner');
  assert.equal(await tick(1),'free-limit');await tick(719);
  const email=await sample();
  assert.equal(status('owner'),'pending');assert.equal(email.pending,0);
  assert.equal(email.operational.pending,1);assert.equal(email.operational.oldest,noon);
  await tick(720);assert.equal(status('owner'),'accepted');assert.equal(calls[1].t,720);
});
await scenario('last attempt fails before reset',async({budget,enqueue,tick,status,faults,calls})=>{
  budget(cap-1);enqueue('owner');faults.push(503);await tick(0);
  assert.equal(await tick(1),'free-limit');await tick(720);
  assert.equal(status('owner'),'uncertain-expired');assert.equal(calls.length,1);
});
await scenario('six available attempts without competing traffic',async({budget,enqueue,tick,status,faults,through,calls})=>{
  budget(cap-6);enqueue('owner');faults.push(...Array(5).fill(503));await tick(0);await through(11);
  assert.equal(status('owner'),'accepted');assert.equal(calls.length,6);
});
await scenario('rolling exhaustion persists beyond midnight',async({budget,enqueue,tick,status,calls})=>{
  budget(0,rolling/cap);enqueue('owner');
  for(const t of [0,720,2159])assert.equal(await tick(t),'free-limit');
  await tick(2160);assert.equal(status('owner'),'accepted');assert.equal(calls[0].t,2160);
});
await scenario('expiry before batching',async({enqueue,tick,status,sample,calls,stmt})=>{
  for(const kind of channels)enqueue(kind);
  await tick(2*day+1);
  assert.equal(status('player'),'expired');assert.equal(status('owner'),'expired');
  assert.equal(status('bug'),'accepted');assert.deepEqual(calls.map(c=>c.kind),['bug']);
  assert.equal(stmt('SELECT count(*) n FROM notification_email_batches').get().n,0);
  const email=await sample();
  assert.equal(email.failed,1);assert.equal(email.player.expired,1);
  assert.equal(email.operational.expired,1);assert.equal(email.bug.failed,0);
  assert.equal(email.player.lastFailureAt,now);
  await tick(3*day);assert.equal((await sample()).failed,1);
  await tick(3*day+1);assert.equal((await sample()).failed,0);
  assert.equal((await sample()).operational.failed,0);
});
await scenario('exactly 48 hours',async({enqueue,tick,status})=>{
  for(const kind of channels)enqueue(kind);
  await tick(2*day);
  for(const kind of channels)assert.equal(status(kind),'accepted');
});
await scenario('shared throttling blocks owner too',async({enqueue,tick,status,faults,calls})=>{
  faults.push({after:'3600'});enqueue('player');await tick(0);enqueue('owner');
  assert.equal(await tick(59),'cooldown');await tick(60);
  assert.equal(status('owner'),'accepted');assert.equal(status('player'),'uncertain-expired');
  assert.deepEqual(calls.map(c=>c.t),[0,60]);
});
await scenario('concurrent senders and replay',async({enqueue,tick,save,calls})=>{
  enqueue('player');
  const results=await Promise.all([deliverEmail(now),deliverEmail(now)]);
  assert.deepEqual(results.map(r=>r.status).sort(),['accepted','busy']);
  save();await tick(1);assert.equal(calls.length,1);
});
await scenario('identity lookup recovers independently',async({enqueue,tick,status,setClerkDown,calls})=>{
  setClerkDown(true);enqueue('player');await assert.rejects(tick(0));
  assert.equal(calls.length,0);enqueue('owner');await assert.rejects(tick(1));
  assert.equal(status('owner'),'accepted');setClerkDown(false);await tick(2);
  assert.equal(status('player'),'accepted');
});

await scenario('race mail waits during owner backoff',async({budget,enqueue,tick,through,status,calls,faults})=>{
  budget(cap-6);enqueue('owner');faults.push(...Array(5).fill(503));
  for(let i=0;i<3;i++)enqueue('player','arrival-'+i);
  await tick(0);await through(11);
  assert.deepEqual(calls.map(c=>c.kind),Array(6).fill('owner'));
  assert.equal(status('owner'),'accepted');
  await tick(720);assert.deepEqual(calls.slice(6).map(c=>c.kind),Array(3).fill('player'));
});
for(const window of ['daily','rolling']){
  for(const kind of ['player','bug']){
    await scenario(window+' reserve protects alerts from '+kind,async({budget,enqueue,tick,status,calls,stmt})=>{
      if(window==='daily')budget(cap-7);
      else{
        budget(0,29);
        stmt('INSERT INTO notification_email_budget VALUES(?,?)').run(
          'day:'+new Date(start-30*day*minute).toISOString().slice(0,10),cap-7);
      }
      enqueue(kind);enqueue(kind,'second');await tick(0);
      assert.equal(calls.length,1);
      assert.equal(await tick(1),'free-limit');
      assert.equal((await deliverEmail(now)).status,'free-limit');
      for(let i=0;i<7;i++)enqueue('owner','alert-'+i);
      await tick(2);assert.equal(await tick(3),'free-limit');
      assert.equal((await deliverEmail(now)).status,'free-limit');
      assert.deepEqual(calls.map(c=>c.kind),[kind,...Array(6).fill('owner')]);
      const reset=window==='daily'?720:2160;
      assert.equal(await tick(reset-1),'free-limit');await tick(reset);
      assert.deepEqual(calls.slice(7).map(c=>c.kind),['owner',kind]);
      for(const id of ['one','second'])assert.equal(status(kind,id),'accepted');
    });
  }
}
await scenario('three race waves during sustained outage',async({enqueue,tick,status,through,calls,outageFor,processed})=>{
  outageFor(360);
  for(const t of [0,120,240]){
    if(t)await through(t-1);
    setTime(noon+t*minute);enqueue('player','wave-'+t);
    await tick(t);await through(t+15);
    assert.equal(status('player','wave-'+t),'uncertain-expired');
    assert.equal(processed.size,0);
  }
  await through(359);assert.equal(calls.length,18);
  enqueue('player','new');await tick(360);
  assert.equal(status('player','new'),'accepted');assert.equal(processed.size,1);
});
await scenario('late failures use terminal time across channels',async({enqueue,tick,faults,sample,stmt})=>{
  for(const kind of channels)enqueue(kind);
  faults.push(401,403,400);
  for(const t of [1500,1501,1502])await tick(t);
  const email=await sample();
  assert.equal(email.failed,2);assert.equal(email.operational.failed,1);
  assert.deepEqual(email.operational.reasons,{'provider-configuration-error':1});
  assert.deepEqual(email.player.reasons,{'provider-configuration-error':1});
  assert.deepEqual(email.bug.reasons,{'provider-rejected':1});
  stmt('UPDATE operational_email SET status=status').run();
  assert.equal(stmt('SELECT count(*) n FROM email_failures').get().n,3);
  assert.deepEqual(stmt('PRAGMA table_info(email_failures)').all().map(r=>r.name),['failed_at','channel','reason']);
});
async function monitor(sample){
  return runOperations(config,{now,fetcher:async()=>Response.json({workflow_runs:[]}),
    collect:async()=>({now,email:await sample(),backup:{completedAt:new Date(now-minute).toISOString()},
      sources:{values:STUDY_IDS.map(studyId=>({studyId,lastSuccessAt:new Date(now-minute).toISOString()}))},
      databases:{main:1000000}})});
}
await scenario('operational expiry is visible without recursive alerts',async({enqueue,sample,stmt,status})=>{
  enqueue('owner');
  for(const [t,level] of [[60,'warning'],[75,'warning'],[2881,'critical'],[2896,'critical'],[4321,'ok'],[4336,'ok']]){
    setTime(noon+t*minute);
    const result=await monitor(sample);
    assert.equal(result.checks.find(c=>c.id==='operational-email').level,level);
    assert.equal(result.alerts,0);
    if(level==='critical'){
      const snapshot=JSON.parse(stmt("SELECT payload FROM sync_state WHERE id='operational-monitor'").get().payload);
      assert.equal(snapshot.sample.email.operational.expired,1);
      assert.equal(snapshot.sample.email.operational.pending,0);
    }
  }
  assert.equal(status('owner'),'expired');
  assert.equal(stmt('SELECT count(*) n FROM operational_email').get().n,1);
  assert.equal(stmt('SELECT count(*) n FROM email_failures').get().n,0);
});
await scenario('overdue player mail during quota hold',async({enqueue,budget,tick,sample})=>{
  budget(cap,rolling/cap-1);enqueue('player');
  for(const t of [0,day,2*day+1])assert.equal(await tick(t),'free-limit');
  const pending=await sample();assert.equal(pending.pastExpiry,1);assert.equal(pending.failed,0);
  await tick(2*day+720);
  assert.equal((await sample()).pastExpiry,0);
  assert.equal((await monitor(sample)).alerts,0);
  setTime(now+15*minute);
  const result=await monitor(sample);
  assert.equal(result.alerts,1);
  assert.match(result.checks.find(c=>c.id==='email').message,/1 expired/);
});
console.log(passed,'delivery recovery scenarios passed');
