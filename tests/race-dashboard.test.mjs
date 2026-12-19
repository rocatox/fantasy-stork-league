import test from 'node:test';
import assert from 'node:assert/strict';
import {raceSummary,raceActivity} from '../lib/race-dashboard.mjs';
import {standings,RACE_VERSION,seasonWindow} from '../lib/race.mjs';

const year=2027,now=seasonWindow(year).start+86400000;
const members=['A','B','C'].map(id=>({id,name:id}));
const owners=['A','B','C','C','A','B','B','B','C'];
function board(offsets){
 const picks=owners.map((userId,i)=>({userId,birdId:String(i)}));
 const results=picks.map(({birdId},i)=>{
  const fix=diff=>({eventId:String(diff),tagId:'t',latitude:51,longitude:10,observedAt:new Date(now-7200000+offsets[i]+diff).toISOString()});
  return {year,birdId,checkedAt:new Date(now).toISOString(),changedAt:new Date(now).toISOString(),version:RACE_VERSION,
   arrival:i<offsets.length?{...fix(0),qualityVersion:4,support:'repeat-inside',confirmation:fix(3600000)}:null};
 });
 return standings({members,picks,year,status:'ready',size:3},results,now);
}
test('dashboard counts traded rosters and separates same-second arrivals',()=>{
 const race=board([0,1,2,3]);
 const own=raceSummary(race,'B');
 assert.equal(own.rosterSize,4);
 assert.equal(own.gap,5);
 assert.equal(own.mine.points,8);
 assert.equal(own.latest[0].birdId,'1');
 assert.equal(own.first.length,1);
 assert.equal(own.mostArrivals[0].userId,'C');
});
test('tied arrivals share the same points and produce one lead change',()=>{
 const race=board([0,0,0,0]);
 const events=raceActivity(race,'league');
 assert.equal(events.length,1);
 assert.deepEqual(events[0].leaders.map(t=>t.userId),['C']);
 assert.equal(race.birds[0].points,7.5);
 assert.equal(raceSummary(race,'C').latest.length,2);
 const tied=board([0,0]);
 assert.equal(raceSummary(tied,'B').leaders.length,2);
 assert.equal(raceActivity(tied,'league')[0].leaders.length,2);
});
test('empty races, migration estimates and league-scoped score updates',()=>{
 const race=board([]);
 assert.equal(raceSummary(race,'A').mostArrivals.length,0);
 assert.deepEqual(raceActivity(race,'one'),[]);
 race.birds[0].migrationStart={observedAt:new Date(now-5000).toISOString()};
 const notice={category:'race',title:'Race score updated',createdAt:now,body:'Updated',leagueId:'one'};
 assert.deepEqual(raceActivity(race,'one',[notice,{...notice,leagueId:'two'},{...notice,title:'Arrival confirmed'}]).map(e=>e.kind),['update','migration']);
});
