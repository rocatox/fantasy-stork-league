import test from 'node:test';
import assert from 'node:assert/strict';
import {birdStatus,keepBird,seasonProtected,retentionDecision} from '../lib/bird-lifecycle.mjs';
import {eligible,DAY} from '../lib/rules.mjs';
import {explorerColor,explorerBirds,RESEARCH_COLOR} from '../lib/map-birds.mjs';
const now=Date.parse('2027-04-01T12:00:00Z');
test('inactivity cleanup requires a recent full check that began after expiry and included this bird',()=>{
 const time=Date.parse('2026-12-21T17:00:00Z'),iso=delta=>new Date(time+delta).toISOString();
 const stale={studyId:'123',individualId:'22',latestValidFixUtc:iso(-31*DAY),syncedAt:iso(-1000)};
 const report={studyId:'123',startedAt:iso(-60000),lastSuccessAt:iso(-500),status:'succeeded',metadataRefreshed:true,validEventRows:10};
 assert.equal(retentionDecision(stale,report,time),'remove');
 for(const change of [{studyId:'999'},{startedAt:'bad'},{status:'failed'},{lastSuccessAt:iso(1)},
  {metadataRefreshed:false},{validEventRows:0},{resumedPartitions:20},{startedAt:iso(-8*3600000)}]){
  assert.equal(retentionDecision(stale,{...report,...change},time),'hold');
 }
 assert.equal(retentionDecision({...stale,syncedAt:iso(-DAY)},report,time),'hold');
 assert.equal(retentionDecision({...stale,latestValidFixUtc:iso(-30*DAY)},report,time),'keep');
 const recent={...stale,latestValidFixUtc:iso(-30*DAY-90000)};
 assert.equal(retentionDecision(recent,{...report,resumedPartitions:10,discoveryStartedAt:iso(-90000)},time),'hold');
 assert.equal(retentionDecision(recent,{...report,resumedPartitions:10,discoveryStartedAt:iso(-89999)},time),'remove');
 assert.equal(retentionDecision(stale,null,now),'keep');
});
const bird={id:'test',name:'Test',latestValidFixUtc:new Date(now).toISOString(),distanceToGermanyMiles:400,countryCode:'FR',currentDeployment:true};
test('eligibility transitions update drafting, map color, and toggle in both directions',()=>{
 const far={...bird,distanceToGermanyMiles:500};
 assert(!eligible(bird,now));assert.equal(explorerColor(bird,now),RESEARCH_COLOR);
 assert(eligible(far,now));assert.notEqual(explorerColor(far,now),RESEARCH_COLOR);
 assert.equal(explorerBirds([far],{now}).length,1);assert.equal(explorerBirds([bird],{now}).length,0);
 for(const b of [{...far,recordedDead:true},{...far,latestValidFixUtc:new Date(now-31*DAY).toISOString()}]){assert(!eligible(b,now));assert.equal(explorerColor(b,now),RESEARCH_COLOR);}
});
test('deceased takes precedence; inactivity is strictly older than 30 observation days',()=>{
 assert.equal(birdStatus({...bird,latestValidFixUtc:new Date(now-30*DAY).toISOString()},now),'active');
 const stale={...bird,latestValidFixUtc:new Date(now-30*DAY-1).toISOString()};
 assert.equal(birdStatus(stale,now),'inactive');assert.equal(birdStatus({...stale,recordedDead:true},now),'deceased');
 assert.equal(birdStatus({...stale,latestValidFixUtc:bird.latestValidFixUtc},now),'active');
});
test('season and grace use exact Eastern boundaries, with offseason deletion',()=>{
 const dead={...bird,recordedDead:true};
 for(const t of ['2027-01-16T04:59:59.999Z','2027-07-31T04:00:00Z','2027-12-31T23:00:00Z']){assert(!seasonProtected(Date.parse(t)));assert(!keepBird(dead,Date.parse(t)));}
 for(const t of ['2027-01-16T05:00:00Z','2027-07-01T04:00:00Z','2027-07-31T03:59:59.999Z']){assert(seasonProtected(Date.parse(t)));assert(keepBird(dead,Date.parse(t)));}
});
