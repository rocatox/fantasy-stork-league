import {test} from 'node:test';
import assert from 'node:assert/strict';
import {completedRuns,observeRuns,failureCause,syncNotices} from '../lib/sync-incidents.mjs';
import {alertTransition,HOUR,STUDY_IDS} from '../lib/operational-policy.mjs';
import {diagnosticLabel} from '../scripts/sync-diagnostic.mjs';

test('race retries preserve the highest notified severity across daily reminders until recovery',()=>{
 let state=null;
 const check=(level,hours)=>{
  const result=alertTransition(state,{id:'race',level},hours*HOUR);
  state=result.state;
  assert.equal(state.level,level);
  return result.notice?.level;
 };
 assert.equal(check('warning',0),undefined);
 assert.equal(check('warning',0.25),'warning');
 assert.equal(check('critical',0.5),undefined);
 assert.equal(check('critical',0.75),'critical');
 for(const [i,level] of ['warning','warning','critical','critical','unknown','unknown','warning','warning'].entries()){
  assert.equal(check(level,1+i/4),undefined);
 }
 assert.equal(check('warning',24.5),undefined);
 assert.equal(check('warning',24.75),'warning');
 assert.equal(check('critical',25),undefined);
 assert.equal(check('critical',25.25),undefined);
 assert.equal(check('critical',48.75),'critical');
 assert.equal(check('ok',49),undefined);
 assert.equal(check('ok',49.25),'recovered');
 assert.equal(check('warning',50),undefined);
 assert.equal(check('warning',50.25),'warning');
});

const base=Date.parse('2026-12-19T18:00:00Z'),slot='2026-12-19:12';
const run=(id,conclusion,minute)=>({id,status:'completed',conclusion,event:'schedule',
 created_at:new Date(base).toISOString(),updated_at:new Date(base+minute*60000).toISOString()});
const baseline=observeRuns(null,completedRuns([run(1,'failure',0)]));
const poll=(state,...runs)=>observeRuns(state,completedRuns(runs));
const failed=run(2,'failure',1),success=run(3,'success',13);
const sample={now:base+900000,runsKnown:true,queuesKnown:true,
 sources:{values:STUDY_IDS.map(studyId=>({studyId,lastSuccessSlot:slot}))},
 history:{values:[{slot}]},pendingStatistics:0,pendingRace:0,statistics:{blocked:0}};
const notify=(state,overrides={},alerts=[],active=false)=>syncNotices(state,{...sample,...overrides},[{level:'ok'}],alerts,active);

test('first poll is silent, quick recovery between polls is reported once in completion order',()=>{
 assert.equal(baseline.incident,undefined);
 const state=poll(baseline,success,failed);
 const [mail]=notify(state);
 assert.equal(mail.automatic,true);
 assert.match(mail.message,/after 12 min/);
 assert.match(mail.message,/17\/17 studies/);
 assert.deepEqual(notify(poll(state,success,failed)),[]);
 assert.deepEqual(notify(poll(state,run(4,'success',14))),[]);
});
test('multiple failures survive polling and a later failure invalidates provisional success',()=>{
 let state=poll(baseline,failed,success,run(4,'cancelled',14));
 assert.deepEqual(notify(state),[]);
 state=poll(state,run(4,'cancelled',14),{...run(5,'success',20),event:'workflow_dispatch'});
 const [mail]=notify(state,{now:base+21*60000});
 assert.equal(mail.automatic,false);
 assert.match(mail.message,/2 unsuccessful runs/);
 assert.match(mail.message,/cancelled/);
});
test('unknown telemetry, active work, unresolved alerts and every outstanding queue prevent premature recovery',()=>{
 const state=poll(baseline,failed,success);
 for(const override of [{runsKnown:false},{queuesKnown:false},{active:true},{sources:{values:[]}},
  {history:{values:[]}},{history:{values:[{slot:'2026-12-19:06'}]}},{pendingRace:1},{race:{blocked:true}},{race:{error:true}},{pendingStatistics:1},{statistics:{blocked:1}}]){
  assert.deepEqual(notify(state,override),[]);
 }
 assert.deepEqual(notify(state,{},[],true),[]);
 assert.deepEqual(syncNotices(state,sample,[{level:'unknown'}],[],false),[]);
 assert.equal(notify(state).length,1);
});
test('alerts include elapsed time, backlog and guidance without promising retries',()=>{
 const state=poll(baseline,failed);
 const alerts=[{id:'history',level:'warning',message:'History overdue'},{id:'sync',level:'critical',message:'Studies overdue'}];
 const [mail]=notify(state,{timer:'retry-limit',pendingStatistics:3},alerts,true);
 assert.equal(mail.level,'critical');
 assert.match(mail.message,/14 min since first failure/);
 assert.match(mail.message,/3 statistics updates pending/);
 assert.match(mail.message,/exhausted/);
 assert.match(mail.message,/History overdue/);
 assert.match(mail.message,/Studies overdue/);
 assert.match(notify(state,{timer:'running'},alerts,true)[0].message,/running/);
 assert.match(notify(state,{queuesKnown:false},alerts,true)[0].message,/unavailable/);
});
test('only fixed categories and HTTP codes pass from diagnostics to mail',()=>{
 assert.equal(diagnosticLabel({operation:'events',httpStatus:503,reason:'sensitive'}),'Movebank HTTP 503');
 assert.equal(diagnosticLabel({operation:'events',networkCodes:['secret']}),'Movebank connection failed');
 assert.equal(diagnosticLabel({operation:'claim',httpStatus:503}),undefined);
 assert.equal(diagnosticLabel({code:'STATISTICS_LOCK_PERSISTENT'}),'Persistent statistics lock');
 assert.equal(failureCause(failed,[{name:'Sync diagnostic Movebank HTTP 503 secret',conclusion:'success'}]),'Sync workflow failed');
 assert.equal(failureCause(failed,[{name:'Sync diagnostic Movebank HTTP 503',conclusion:'skipped'}]),'Sync workflow failed');
 assert.throws(()=>completedRuns([{...failed,updated_at:'bad'}]));
});

test('a 10 AM live recovery accepts the 6 AM maintenance pass but rejects midnight history',()=>{
 const now=Date.parse('2027-02-03T15:15Z'),slot='2027-02-03:10';
 const state={incident:{since:now-600000,count:1,last:{slot,id:22},success:{ended:now,id:23,automatic:true}}};
 const sources={values:STUDY_IDS.map(studyId=>({studyId,lastSuccessSlot:slot}))};
 const result=hour=>notify(state,{now,sources,history:{values:[{slot:'2027-02-03:'+hour}]}});
 assert.deepEqual(result('00'),[]);
 assert.match(result('06')[0].message,/1\/1 histories current/);
});