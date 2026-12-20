// Run locally with Node 22.13+ from the repository root.
import assert from 'node:assert/strict';
import {newNotificationAccount,reconcileNotifications} from '../lib/notifications.mjs';
import {minute,day,start,now,setTime,config,database,deliverEmail,pumpEmails,cap,rolling} from './local-email-fixture.mjs';

// Counts are per population. League-wide subscribers also opt into own results.
// Rotate the owners across leagues to avoid favoring subscribers in the surge.
async function simulate({name,leagues=5,players=6,own=10,wide=6,burst=12,
  used=0,priorDays=0,season=false,stall=0,throttle=false,minuteOfDay=12*60,pool=0,wideOnly=0,wavesPerDay=1}){
  setTime(start);
  const {sql,stmt}=database();
  const total=leagues*players, birds=players*6;
  assert(wideOnly<=wide&&wide-wideOnly<=own&&own+wideOnly<=total&&burst<=birds);
  assert(!pool||(!season&&pool>=birds));
  const ownOn=n=>n>=wideOnly&&n<own+wideOnly;
  const accepted=new Set(),delays=[];
  let attempts=0,jobs=0,peak=0,limited=0,peakDay=0,visible=0;
  const perDay=new Map();
  globalThis.fetch=async(url,options)=>{
    if(url===config.APP_ORIGIN+'/api/notification-jobs'){
      assert.equal(JSON.parse(options.body).action,'email');jobs++;
      return Response.json(await deliverEmail(now));
    }
    if(url.startsWith('https://api.clerk.com/v1/users/'))
      return Response.json({primary_email_address_id:'x',email_addresses:[
        {id:'x',email_address:url.split('/').pop()+'@example.test',verification:{status:'verified'}}]});
    assert.equal(url,'https://api.brevo.com/v3/smtp/email');
    const body=JSON.parse(options.body), key=body.headers.idempotencyKey;
    assert.equal(body.to.length,1);assert.match(body.to[0].email,/@example\.test$/);
    attempts++;
    const d=Math.floor((now-start)/(minute*day));
    perDay.set(d,(perDay.get(d)??(d===0?used:0))+1);
    assert(perDay.get(d)<=cap);
    if(throttle&&attempts===1)return Response.json({code:'rate_limit'},{status:429,headers:{'Retry-After':'300'}});
    assert(key&&!accepted.has(key));accepted.add(key);
    return Response.json({messageId:String(now)},{status:201});
  };
  for(let i=-priorDays;i<=0;i++)if(i||used)
    stmt('INSERT INTO notification_email_budget VALUES(?,?)').run('day:'+new Date(start+i*day*minute).toISOString().slice(0,10),i?cap:used);
  const groups=Array.from({length:leagues},(_,n)=>{
    const members=Array.from({length:players},(_,i)=>({id:'u'+(i*leagues+n),name:'Player '+i}));
    const picks=Array.from({length:birds},(_,i)=>({
      birdId:'bird'+(pool?(i*37+17*n)%pool:i),userId:members[(i+n)%players].id
    }));
    assert.equal(new Set(picks.map(p=>p.birdId)).size,birds);
    const league={id:'L'+n,name:'League '+n,year:2027,status:'ready',size:6,members,picks,
      owner:members[0].id,standings:{status:'racing',provisional:true,birds:picks.map(p=>({...p,points:0}))}};
    const accounts=members.map(({id},i)=>{
      const a=newNotificationAccount(start-minute);
      a.preferences.email_race=ownOn(i*leagues+n);
      a.preferences.email_leagueRace=i*leagues+n<wide;
      a.emailUnsubscribeToken=crypto.randomUUID()+crypto.randomUUID();
      return reconcileNotifications(a,[league],id,start);
    });
    return {league,accounts};
  });
  const waves=new Map();
  function wave(t,change){
    if(!waves.has(t))waves.set(t,[]);
    waves.get(t).push(change);
  }
  const arrive=(t,i)=>wave(t,s=>{s.birds[i].arrival={observedAt:new Date(now).toISOString()};s.birds[i].points=birds-i;});
  if(season){
    // Two-hour sync slots, a common wave on day 16 and a later points revision.
    for(let i=0;i<birds;i++){
      wave((i%10)*day+120*(i%12),s=>{s.birds[i].migrationStart={confirmedAt:new Date(now).toISOString()};});
      arrive(i<burst?15*day+minuteOfDay:(16+i%12)*day+120*(i%12),i);
    }
    wave(28*day,s=>{s.birds[0].points--;s.birds[1].points++;});
    wave(35*day,s=>{s.status='complete';s.teams=[];});
  }else if(pool){
    wave(minuteOfDay,s=>s.birds.forEach(b=>{
      if(Number(b.birdId.slice(4))<burst){
        b.arrival={observedAt:new Date(now).toISOString()};b.points=1;
      }
    }));
  }else for(let i=0;i<burst;i++)arrive(minuteOfDay+(i%wavesPerDay)*120,i);
  const pending=()=>stmt("SELECT count(*) n FROM notification_email_queue WHERE status='pending'").get().n;
  const schedule=[...waves.keys()].sort((a,b)=>a-b);
  let t=schedule[0],last=schedule.at(-1);
  while(t<=last||pending()){
    assert(t<last+5*day,'queue failed to settle');
    setTime(start+t*minute);
    if(waves.has(t)){
      for(const {league:l,accounts} of groups){
        for(const change of waves.get(t))change(l.standings);
        stmt('INSERT OR REPLACE INTO leagues VALUES(?,?)').run(l.id,JSON.stringify(l));
        l.members.forEach(({id},i)=>{
          const a=accounts[i]=reconcileNotifications(accounts[i],[l],id,now);
          assert.equal(a.events.length,new Set(a.events.map(e=>e.id)).size);
          visible+=a.events.filter(e=>e.createdAt===now&&!e.suppressed).length;
          stmt('INSERT INTO notification_accounts(user_id,payload) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload').run(id,JSON.stringify(a));
        });
      }
      peak=Math.max(peak,pending());
    }
    if(t>=schedule[0]+stall){
      jobs=0;
      const result=await pumpEmails(config);
      assert.notEqual(result.status,'error');assert(jobs<=6);
      if(result.status==='free-limit')limited++;
    }
    if(pending())t++;
    else if(t>=last)break;
    else t=schedule.find(x=>x>t);
  }
  const rows=stmt('SELECT q.status,q.created_at,b.provider_id FROM notification_email_queue q LEFT JOIN notification_email_batches b ON b.id=q.batch_id').all();
  for(const r of rows){
    assert(['accepted','expired'].includes(r.status),r.status);
    if(r.status==='accepted')delays.push((Number(r.provider_id)-r.created_at)/minute);
  }
  delays.sort((a,b)=>a-b);
  const expired=rows.length-delays.length;
  assert.equal(accepted.size,delays.length);
  assert.equal(attempts,accepted.size+Number(throttle));
  let expected=0,inbox=0;
  for(const {league:l} of groups){
    const updates=l.picks.filter(p=>Number(p.birdId.slice(4))<(season?2:burst));
    inbox+=players*(season?birds*2+3:updates.length);
    for(const {id} of l.members){
      const n=Number(id.slice(1));
      const copies=updates.filter(p=>n<wide||(p.userId===id&&ownOn(n))).length;
      expected+=copies;
      if(season)expected+=(n<wide?2*birds:ownOn(n)?12:0)+Number(ownOn(n));
    }
  }
  assert.equal(visible,inbox);
  assert.equal(rows.length,expected);
  const budgets=stmt("SELECT period,attempts FROM notification_email_budget WHERE period LIKE 'day:%' ORDER BY period").all();
  assert.equal(budgets.reduce((n,r)=>n+r.attempts,0),priorDays*cap+used+attempts);
  for(const r of budgets){
    const end=Date.parse(r.period.slice(4));
    const window=budgets.filter(x=>{const age=end-Date.parse(x.period.slice(4));return age>=0&&age<=31*day*minute;});
    assert(window.reduce((n,x)=>n+x.attempts,0)<=rolling);
  }
  peakDay=Math.max(0,...perDay.values());
  const report={name,visible,emails:rows.length,accepted:delays.length,expired,peak,peakDay,limited,
    p95:delays[Math.ceil(delays.length*.95)-1]??null,max:delays.at(-1)??null,
    over60:delays.filter(d=>d>60).length};
  sql.close();
  console.log(JSON.stringify(report));
  return report;
}

const cases=[
  {name:'pilot',players:5,leagues:3,own:5,wide:3,burst:12},
  {name:'pilot less overlap',players:5,leagues:3,own:5,wide:3,wideOnly:1,burst:12},
  {name:'small',leagues:3,players:4,own:4,wide:2,burst:8},
  {name:'typical'},
  {name:'typical season',season:true},
  {name:'large season',players:8,leagues:10,own:27,wide:16,season:true,burst:20},
  {name:'large',players:8,leagues:10,own:27,wide:16,burst:20},
  {name:'four syncs',players:8,leagues:10,own:27,wide:16,burst:20,wavesPerDay:4},
  {name:'distributed',players:8,leagues:10,own:27,wide:16,burst:20,pool:191},
  {name:'mixed opt-in',players:8,leagues:10,own:27,wide:16,wideOnly:5,burst:20},
  {name:'moderate',players:8,leagues:8,own:21,wide:13,burst:20},
  {name:'high interest',own:15,wide:12,burst:12},
  {name:'own only',players:8,leagues:10,own:27,wide:0,burst:20},
  {name:'full opt-in',players:8,leagues:5,own:40,wide:40,burst:24},
  {name:'limited',used:250},
  {name:'midnight',used:250,minuteOfDay:23*60+50},
  {name:'timer gap',stall:30},
  {name:'429',throttle:true},
  {name:'rolling',priorDays:30}
];
const results={};
for(const c of cases)results[c.name]=await simulate(c);
assert.equal(results.typical.expired,0);
assert.equal(results['timer gap'].max,results.typical.max+30);
assert(results['429'].max>=results.typical.max+5);
assert(results.limited.max>results.midnight.max);
assert.equal(results['full opt-in'].expired,960-3*(cap-6));
assert.equal(results.rolling.limited,36*60);
assert.equal(results.rolling.accepted,results.typical.emails);
assert.equal(results.large.over60,results.large.emails-(cap-6));
assert.equal(results['four syncs'].emails,results.large.emails);
assert.equal(results['four syncs'].over60,results.large.over60);
assert.equal(results['four syncs'].expired,0);
assert.equal(results.distributed.over60,0);
assert.equal(results['own only'].over60,0);
