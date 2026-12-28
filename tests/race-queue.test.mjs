import test from 'node:test';
import assert from 'node:assert/strict';
import {racePass,raceQueue,raceQueueOrder,raceTargetCurrent} from '../lib/race-queue.mjs';
import {RACE_VERSION,seasonWindow,PROVISIONAL_MS} from '../lib/race.mjs';
import {MIGRATION_START_VERSION} from '../lib/migration-start.mjs';

const hour=3600000,day=24*hour,{end,start}=seasonWindow(2026);
const iso=t=>new Date(t).toISOString();
test('only valid, gap-free checks in the current slot can be counted as complete',()=>{
 const slot='2027-04-10:12';
 const current={slot,version:RACE_VERSION,migrationStartVersion:MIGRATION_START_VERSION,boundaryVersion:'v'};
 assert.equal(raceTargetCurrent(current,slot,'v'),true);
 assert.equal(raceTargetCurrent(current,slot,'v',true),false);
 assert.equal(raceTargetCurrent(null,slot,'v'),false);
 for(const change of [{slot:'2027-04-10:10'},{checkGap:'failed'},{checkGap:'deferred'},
  {version:0},{migrationStartVersion:0},{boundaryVersion:'old'}]){
  assert.equal(raceTargetCurrent({...current,...change},slot,'v'),false);
 }
});

function league(year=2026,ids=['a','b']){
 return {year,status:'ready',size:1,members:ids.map(id=>({id})),picks:ids.map(id=>({userId:id,birdId:id}))};
}
function results(time){
 return new Map(['a','b'].map(birdId=>['2026:'+birdId,{birdId,year:2026,arrival:null,version:RACE_VERSION,
  migrationStartVersion:MIGRATION_START_VERSION,boundaryVersion:'v',startedAt:iso(time),checkedAt:iso(time),changedAt:iso(end)}]));
}
const due=(now,states,leagues=[league()],force=false)=>raceQueue(leagues,states,now,'v',force).sort(raceQueueOrder).map(t=>t.year+':'+t.birdId);
const both=['2026:a','2026:b'];

test('never schedules future, incomplete or disbanded rosters, even when forced',()=>{
 assert.deepEqual(due(start-1,new Map(),[league()],true),[]);
 assert.deepEqual(due(start,new Map(),[{...league(),size:2},{...league(),status:'disbanded'}],true),[]);
 assert.deepEqual(due(start,new Map()),both);
 assert.deepEqual(due(end,results(end-1)),both);
});
test('post-race coverage and review use six-hour Eastern windows, with a check after review',()=>{
 assert.deepEqual(due(end+6*hour-1,results(end)),[]);
 assert.deepEqual(due(end+6*hour,results(end)),both);
 assert.deepEqual(due(end+PROVISIONAL_MS,results(end+PROVISIONAL_MS-1)),both);
 const checked=results(end+PROVISIONAL_MS);
 assert.deepEqual(due(end+4*day-1,checked),[]);
 assert.deepEqual(due(end+4*day,checked),both);
});
test('August starts monthly checks, missed runs catch up, DST and export start determine the month',()=>{
 assert.deepEqual(due(end+31*day,results(end+31*day-1)),both);
 assert.deepEqual(due(end+61*day,results(end+31*day)),[]);
 const november=results(Date.parse('2026-11-02T12:00Z')),dec=Date.parse('2026-12-01T05:00Z');
 assert.deepEqual(due(dec-1,november),[]);
 assert.deepEqual(due(dec+4*day,november),both);
 const crossing=results(dec-1);
 crossing.get('2026:a').checkedAt=iso(dec+1);
 assert.deepEqual(due(dec+10,crossing),['2026:b','2026:a']);
 assert.deepEqual(due(dec+10,results(dec),[league()],true),both);
});
test('a correction reopens six-hour checks even during another live season',()=>{
 const t=Date.parse('2027-03-10T05:00Z'),states=results(t);
 states.get('2026:a').changedAt=iso(t);
 assert.deepEqual(due(t+2*hour,states),[]);
 assert.deepEqual(due(t+6*hour,states,[league(),league(2027)]),['2027:a','2027:b',...both]);
});
test('shared birds follow the shortest cadence in either league order, without duplicate work',()=>{
 const t=end+40*day,states=results(t);
 const pending=league(2026,['a','c']);
 for(const list of [[league(),pending],[pending,league()]]){
  assert.deepEqual(due(t+6*hour,states,list),['2026:c','2026:a']);
  assert.deepEqual(due(t+6*hour,states,list,true),['2026:c','2026:a','2026:b']);
 }
});
test('missing coverage or outdated rules cannot hide behind a recent monthly check',()=>{
 const t=end+40*day;
 for(const patch of [{version:0},{migrationStartVersion:0},{boundaryVersion:'old'},{checkedAt:null},{startedAt:null}]){
  const states=results(t);
  Object.assign(states.get('2026:a'),patch);
  assert.ok(due(t+hour,states).includes('2026:a'));
 }
});

test('continuations rotate first-time failures across studies without treating them as successes',()=>{
 const birds=Array.from({length:18},(_,id)=>({id,priority:0,state:null,study:{studyId:id%9}}));
 for(let attempt=0;attempt<6;attempt++){
  const next=[...birds].sort(raceQueueOrder).slice(0,6);
  const offset=attempt%3*6;
  assert.deepEqual(next.map(t=>t.id),birds.slice(offset,offset+6).map(t=>t.id));
  for(const t of next){
   t.failedAt=start+attempt*1800000;
   assert.equal(raceTargetCurrent(t.state,'2026:00','v'),false);
  }
 }
});

test('failure order respects season priority, successful checks, deferrals and legacy gaps',()=>{
 const checkedAt=iso(start+1000);
 const targets=[
  {id:'older season',priority:1},
  {id:'recent failure',state:{checkedAt:iso(start),checkGap:'failed'},failedAt:start+2000},
  {id:'first failure',failedAt:start+500},
  {id:'deferred',state:{checkedAt,checkGap:'deferred'}},
  {id:'missing'},
  {id:'legacy',state:{checkedAt:iso(start),checkGap:'failed'},failedAt:null},
  {id:'newer success',state:{checkedAt:iso(start+3000)},failedAt:start}
 ];
 assert.deepEqual(targets.sort(raceQueueOrder).map(t=>t.id),
  ['missing','legacy','first failure','deferred','recent failure','newer success','older season']);
});

const target=(studyId,failedAt,priority=0)=>({study:{studyId},failedAt,priority});
const passFor=birds=>racePass(birds,20*60000,t=>t.current);

test('rotate one early probe across studies even if each pass only has time for one',()=>{
 const birds=[target('large',100),target('large',101),target('small',103),target('third',102),target('healthy')];
 const order=[];
 for(let i=0;i<6;i++){
  const {queue}=passFor(birds);
  order.push(queue[0].study.studyId);
  assert.equal(queue[1].study.studyId,'healthy');
  queue[0].failedAt=200+i;
 }
 assert.deepEqual(order,['large','third','small','large','third','small']);
});

test('shared slow failure allowance protects new work and never spends a successful check',()=>{
 const early=target('a',10),late=target('b',11),sibling=target('b'),fresh=target('c');
 const older=target('old',1,1),many=[target('d',15),target('d',20),target('d')];
 const pass=passFor([late,older,sibling,fresh,early,...many]);
 assert.deepEqual(pass.queue.slice(0,3),[early,fresh,sibling]);
 assert.equal(pass.queue.at(-1),older);
 pass.failed(180000);pass.failed(180000);
 assert.equal(pass.defer(late),false);
 pass.failed(180000);
 assert.equal(pass.defer(late),true);
 assert.equal(pass.defer(older),false);
 assert.equal(pass.defer(sibling),false);
 assert.equal(pass.defer(target('new')),false);
 assert.equal(pass.defer(fresh),false);
 assert.equal(pass.defer(many[2]),true);
 pass.verified('d',2);
 assert.equal(pass.defer(many[2]),false);
 assert.equal(pass.defer(many[0]),true);
 const short=racePass([late],7*60000,()=>false);
 short.failed(180000);
 assert.equal(short.defer(late),false);
 short.failed(60000);
 assert.equal(short.defer(late),true);
});

test('a recovered probe restores attempt order exactly once and current siblings cannot take the probe',()=>{
 const current={...target('a'),current:true},first=target('a',10),second=target('a',11);
 const old=target('b',12),recent={...target('c'),state:{checkedAt:iso(start)}};
 const pass=passFor([recent,current,old,second,first]);
 assert.equal(pass.queue[0],first);
 pass.verified('a',0);
 assert.deepEqual(pass.queue,[first,current,second,old,recent]);
 assert.equal(new Set(pass.queue).size,5);
});
