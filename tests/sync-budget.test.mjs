import {test} from 'node:test';
import assert from 'node:assert/strict';
import {syncBudget,BudgetReached} from '../scripts/sync-budget.mjs';
import {statisticsStamp,statisticsVersion} from '../lib/statistics-queue.mjs';
import boundary from '../data/boundary-source.json' with {type:'json'};
import {MIGRATION_STATS_VERSION} from '../lib/migration-stats.mjs';

const start=Date.parse('2026-12-19T05:11:40Z'),minute=60000;
test('midnight rehearsal leaves time for statistics and capacity even after a long discovery',()=>{
 let now=start;
 const stage=name=>syncBudget(name,{start:String(start),clock:()=>now});
 const studies=stage('studies');
 now+=38*minute+37000;
 assert.ok(studies.canStart());
 const race=stage('race');
 assert.equal(race.deadline,start+49*minute);
 now+=1000;
 const history=stage('history');
 assert.equal(history.deadline,start+53*minute);
 now=history.deadline-30000;
 assert.equal(history.canStart(),false);
 now+=30000;
 assert.throws(()=>history.signal(),BudgetReached);
 assert.ok(history.exhausted(new DOMException('aborted','TimeoutError')));
 assert.ok(!history.exhausted(Error('Invalid migration summary')));
 const stats=stage('statistics');
 assert.equal(stats.remaining(),3*minute);
 assert.equal(start+60*minute-stats.deadline,4*minute);
});
test('short runs retain per-stage caps and malformed clocks fail closed',()=>{
 for(const [name,minutes] of [['history',22],['statistics',22],['race',20]]){
  const budget=syncBudget(name,{start,clock:()=>start+minute});
  assert.equal(budget.remaining(),minutes*minute);
  assert.equal(budget.exhausted(new DOMException('request timeout','TimeoutError')),false);
 }
 for(const value of ['',0,'bad',start+1])assert.throws(()=>syncBudget('history',{start:value,clock:()=>start}));
});
test('all months must match both the statistics and boundary versions',()=>{
 const migration={version:MIGRATION_STATS_VERSION,boundaryVersion:boundary.version};
 assert.equal(statisticsStamp([{migration}]),statisticsVersion);
 for(const change of [null,{...migration,version:0},{...migration,boundaryVersion:'obsolete'}]){
  assert.equal(statisticsStamp([{migration},{migration:change}]),null);
 }
});
