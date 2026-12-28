import test from 'node:test';
import assert from 'node:assert/strict';
import {raceQueue,raceQueueOrder,raceTargetCurrent} from '../lib/race-queue.mjs';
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
