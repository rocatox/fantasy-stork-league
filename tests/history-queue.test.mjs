import test from 'node:test';
import assert from 'node:assert/strict';
import {pendingHistory} from '../lib/history-queue.mjs';
import {timerDecision} from '../lib/sync-timer.mjs';
import {operationalChecks,STUDY_IDS,HOUR} from '../lib/operational-policy.mjs';
import {syncPolicy} from '../lib/sync-policy.mjs';
test('old tail precedes a refreshed head across slot boundaries; current birds are skipped',()=>{
 const birds=Array.from({length:201},(_,i)=>({id:String(i),archiveState:{complete:true,slot:i<149?'new':'old',cursor:i<149?'2026-11-29T11:00Z':'2026-11-29T05:00Z'}}));
 assert.equal(pendingHistory(birds,'new').length,52);
 const next=pendingHistory(birds,'next');assert.ok(next.slice(0,52).every(b=>Number(b.id)>=149));
 assert.equal(pendingHistory(birds,'new',{verify:true}).length,201);
 assert.equal(pendingHistory(birds,'next',{birdId:'0'}).length,1);
 assert.equal(birds[0].id,'0');
});
test('unfinished histories trigger bounded continuation even after a successful workflow',()=>{
 const now=Date.parse('2026-11-29T16:00Z'),slot=syncPolicy(now).slot;
 const input={now,slot,sources:STUDY_IDS.map(studyId=>({studyId,lastSuccessSlot:slot})),state:{slot,attempts:1,lastAcceptedAt:new Date(now-HOUR).toISOString()},runs:[{status:'completed',conclusion:'success'}],historyPending:52};
 assert.equal(timerDecision(input),'dispatch');
 assert.equal(timerDecision({...input,historyPending:0}),'current');
 assert.equal(timerDecision({...input,state:{...input.state,attempts:3}}),'retry-limit');
 assert.equal(timerDecision({...input,state:{...input.state,lastDispatchAt:new Date(now-1000).toISOString()}}),'cooldown');
 assert.equal(timerDecision({...input,runs:[{status:'in_progress'}]}),'running');
});
test('history warning uses cadence plus grace and never mistakes absent data for recovery',()=>{
 const now=Date.parse('2026-11-29T16:00Z'),sample={now,backup:{},sources:{error:true},databases:{},email:{error:true}};
 const check=history=>operationalChecks({...sample,history}).find(c=>c.id==='history');
 assert.equal(check({values:[{cursor:new Date(now-7*HOUR).toISOString()}]}).level,'ok');
 assert.equal(check({values:[{cursor:new Date(now-8*HOUR).toISOString()}]}).level,'warning');
 assert.equal(check({values:[{queuedAt:new Date(now-HOUR).toISOString()}]}).level,'ok');
 assert.equal(check({values:[{}]}).level,'warning');
 assert.equal(check({error:true}).level,'unknown');
});
