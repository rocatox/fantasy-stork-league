import test from 'node:test';
import assert from 'node:assert/strict';
import {standings,seasonWindow,RACE_VERSION,PROVISIONAL_MS} from '../lib/race.mjs';
import {cycleStandings} from '../lib/cycle-standings.mjs';
import {newNotificationAccount,reconcileNotifications} from '../lib/notifications.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';

const minute=60000,year=2027,base=Date.parse('2027-03-11T15:25:00Z');
const iso=t=>new Date(t).toISOString();
const members=Array.from({length:8},(_,i)=>({id:'m'+i,name:'Player '+i}));
const picks=Array.from({length:24},(_,i)=>({birdId:'b'+i,userId:members[i%8].id,bird:{name:'Bird '+i}}));
const league={id:'l',name:'League',year,status:'ready',members,picks,size:3,trades:[]};
function arrival(t){
 const fix=at=>({eventId:String(at),observedAt:iso(at),tagId:'1',longitude:10,latitude:51});
 return {...fix(t),confirmation:fix(t+minute),qualityVersion:4,support:'repeat-inside'};
}
function row(i,t,at=null){
 return {birdId:'b'+i,version:RACE_VERSION,year,arrival:at,startedAt:iso(t-minute),
  changedAt:iso(t),checkedAt:iso(t),slot:syncPolicy(t-minute).slot};
}
const results=t=>picks.map((_,i)=>row(i,t));
const notify=(state,t,s)=>reconcileNotifications(state,[{...league,standings:s}],'m0',t);
const initial=notify(newNotificationAccount(base-minute),base,standings(league,results(base),base));

test('live grace changes the warning only, including a midnight discovery delay and tied arrivals',()=>{
 const t=Date.parse('2027-04-01T02:17:00Z'),rows=results(t);
 rows[0].arrival=rows[1].arrival=arrival(t-5*minute);
 const before=standings(league,rows,t);
 for(const age of [119*minute,120*minute,120*minute+1,129*minute,150*minute,150*minute+1,360*minute]){
  const s=standings(league,rows,t+age);
  assert.equal(s.dataStale,age>120*minute);
  assert.equal(s.warningOverdue,age>150*minute);
  assert.equal(s.birds[2].status,age>120*minute?'awaiting-data':'racing');
  assert.equal(s.birds[0].points,23.5);
  assert.deepEqual(s.teams,before.teams);
 }
 assert.ok(standings(league,rows.slice(1),t).dataPending);
 assert.ok(standings(league,[{...rows[0],checkedAt:iso(t+1)},...rows.slice(1)],t).dataPending);
});

test('mixed export slots hold point totals even before two hours, then reconcile an earlier arrival once',()=>{
 for(const age of [115,120,121,135,150,151]){
  const t=base+age*minute,rows=results(t);
  rows[0].arrival=arrival(base+40*minute);
  rows[1]=row(1,base);
  const closed={league,results:rows};
  const event={league,results:rows.map((r,i)=>i===1?row(i,t):r)};
  for(const cycleFinal of [false,true]){
   const s=cycleStandings({...event,cycleFinal},closed,t,t);
   assert.ok(s.checksIncomplete);
   const state=notify(initial,t,s);
   assert.match(state.events[0].body,/Points will update/);
   assert.equal(state.raceSnapshots.l.birds.find(b=>b.id==='b0').points,0);
   const fixed=rows.map((r,i)=>i===1?row(i,t+minute,arrival(base+25*minute)):r);
   const fresh=standings(league,fixed,t+minute);
   const after=notify(state,t+minute,fresh);
   assert.equal(fresh.checksIncomplete,false);
   assert.equal(fresh.birds[0].points,24);
   assert.equal(fresh.birds[1].points,23);
   assert.equal(after.events.filter(e=>e.title==='Race score updated'&&e.body.includes('23 points')).length,1);
   assert.deepEqual(notify(after,t+2*minute,fresh).events,after.events);
  }
 }
});

test('known failures bypass grace, budget deferral holds points silently and unrelated leagues remain current',()=>{
 const t=base+20*minute,rows=results(t);
 rows[0].arrival=arrival(base+minute);
 for(const checkGap of ['failed','deferred']){
  rows[1].checkGap=checkGap;
  const s=standings(league,rows,t);
  assert.equal(s.checkFailed,checkGap==='failed');
  assert.equal(s.dataStale,checkGap==='failed');
  assert.match(notify(initial,t,s).events[0].body,/Points will update/);
  const other=standings({...league,size:1,picks:picks.slice(8,16)},rows,t);
  assert.ok(!other.checkFailed&&!other.checksIncomplete&&!other.dataStale);
 }
});

test('no live grace leaks into season close, twelve-hour checks or the 72-hour verification deadline',()=>{
 const {end}=seasonWindow(year),rows=results(end+minute);
 assert.equal(standings(league,results(end-1),end).dataPending,true);
 const late=standings(league,rows,end+721*minute+1);
 assert.ok(late.dataStale&&late.warningOverdue);
 const deadline=end+minute+PROVISIONAL_MS;
 const final=results(deadline+minute).map(r=>({...r,changedAt:iso(end+minute)}));
 final[0].startedAt=iso(deadline-1);
 assert.equal(standings(league,final,deadline+minute).status,'reconciling');
 final[0].startedAt=iso(deadline);
 assert.equal(standings(league,final,deadline+minute).status,'complete');
 final[0].changedAt=iso(deadline+minute);
 assert.equal(standings(league,final,deadline+minute).status,'reconciling');
});
