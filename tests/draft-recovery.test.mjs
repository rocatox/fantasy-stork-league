import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverDraft} from '../lib/draft-recovery.mjs';
import {leagueMapBirds} from '../lib/map-birds.mjs';
import {turn,cutoff,unavailableBirdIds} from '../lib/rules.mjs';
import {newNotificationAccount,reconcileNotifications} from '../lib/notifications.mjs';
import {raceQueue} from '../lib/race-queue.mjs';

const end=cutoff(2027),now=end-1000;
function fixture(n,size,at,removed){
 const members=Array.from({length:n},(_,i)=>({id:String(i),deleted:removed.includes(i),joinedOrder:n-i}));
 const picks=Array.from({length:at},(_,i)=>({birdId:'b'+i,userId:members[turn(i,n)].id}));
 return {id:'test',owner:'0',status:'draft',year:2027,members,picks,size};
}

test('every seat and pick position preserves the remaining snake, fixed size and pick evidence',()=>{
 for(let n=3;n<=8;n++)for(let size=1;size<=6;size++)for(let seat=0;seat<n;seat++)for(let at=0;at<n*size;at++){
  const l=fixture(n,size,at,[seat]),before=structuredClone(l);
  assert(recoverDraft(l,now));
  assert.deepEqual(l.members,before.members.filter(m=>!m.deleted));
  assert.deepEqual(l.picks,before.picks.filter(p=>p.userId!==String(seat)));
  const voluntary=structuredClone(before);
  voluntary.members[seat].deleted=false;
  assert(recoverDraft(voluntary,now,String(seat)));
  assert.deepEqual(voluntary,l);
  assert.deepEqual(l.withdrawnBirdIds,before.picks.filter(p=>p.userId===String(seat)).map(p=>p.birdId));
  assert.equal(l.size,size);
  assert.equal(l.owner,seat===0?String(n-1):'0');
  const expected=Array.from({length:n*size-at},(_,i)=>turn(i+at,n)).filter(j=>j!==seat);
  assert.equal(l.status,expected.length?'draft':'ready');
  assert.deepEqual(expected.map(String),expected.map((_,i)=>l.members[turn(i+l.picks.length,n-1)].id));
  assert(!recoverDraft(l,now));
 }
});

test('multiple deleted seats can finish a draft, but never after cutoff or in a completed league',()=>{
 const l=fixture(4,2,6,[0,1]);
 for(const [status,time] of [['draft',end],['ready',now],['lobby',now],['disbanded',now]]){
  const other=structuredClone({...l,status});assert(!recoverDraft(other,time));assert.deepEqual(other,{...l,status});
 }
 assert(recoverDraft(l,now));assert.equal(l.status,'ready');assert.equal(l.draftCompletedAt,new Date(now).toISOString());
 assert.equal(raceQueue([l],new Map(),end+1,'test').length,4);
});

test('turn IDs do not collide after removing prior picks',()=>{
 const l=fixture(3,2,2,[0]);
 const a=newNotificationAccount(now-100);
 a.events=[{id:'test:turn:1',leagueId:l.id,category:'draft',createdAt:now-10,actionable:true,read:true}];
 recoverDraft(l,now);
 const events=reconcileNotifications(a,[l],'2',now).events;
 assert.equal(events.filter(e=>e.active&&!e.read&&e.title==='Your pick').length,1);
 assert.equal(events.find(e=>e.id==='test:turn:1').active,false);
});

test('league map and scouting exclude withdrawn picks only in the affected league',()=>{
 const l=fixture(3,2,2,[0]);
 recoverDraft(l,now);
 const birds=['b0','b1','b2'].map(id=>({id,currentDeployment:true,countryCode:'ES',distanceToGermanyMiles:900,latestValidFixUtc:new Date(now).toISOString()}));
 assert.deepEqual(unavailableBirdIds(l).sort(),['b0','b1']);
 assert.deepEqual(leagueMapBirds(birds,l,'undrafted',now),[birds[2]]);
 assert.deepEqual(leagueMapBirds(birds,l,'all',now),[birds[1]]);
 assert.deepEqual(leagueMapBirds(birds,{picks:[]},'undrafted',now),birds);
});
