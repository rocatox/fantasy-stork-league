import test from 'node:test';
import assert from 'node:assert/strict';
import {readIdentityCheckedEvents} from '../lib/history-identity.mjs';
import {retryHistory} from '../lib/history-retry.mjs';
const original={id:'123',local_identifier:'Friedel 12369'};
const renamed={id:'123',local_identifier:'Friedel + 12369'};
function fixture(extra={}){
 let rows=[],reads=0,refreshes=0;
 return {options:{individual:original,reset:()=>{rows=[];},onRow:e=>rows.push(e),read:async accept=>{reads++;accept({individual_local_identifier:renamed.local_identifier,event_id:'new'});return 1;},refresh:async()=>{refreshes++;return [renamed];},...extra},state:()=>({rows,reads,refreshes})};
}
test('rename refresh preserves stable identity and discards partial rejected stream',async()=>{
 let attempt=0;const f=fixture({read:async accept=>{if(!attempt++){accept({individual_local_identifier:original.local_identifier,event_id:'discard'});}accept({individual_local_identifier:renamed.local_identifier,event_id:'keep'});return 1;}});
 const result=await readIdentityCheckedEvents(f.options);
 assert.equal(result.individual.id,'123');assert.equal(result.count,1);
 assert.deepEqual(f.state().rows.map(e=>e.event_id),['keep']);assert.equal(f.state().refreshes,1);assert.equal(attempt,2);
});
test('matching cached labels need no metadata refresh',async()=>{
 const f=fixture({individual:renamed});await readIdentityCheckedEvents(f.options);
 assert.equal(f.state().reads,1);assert.equal(f.state().refreshes,0);
});
test('wrong individual, reused names and ambiguous stable IDs remain failures',async()=>{
 for(const metadata of [[original],[{...renamed,id:'456'}],[renamed,renamed],[]]){
  const f=fixture({refresh:async()=>metadata});await assert.rejects(readIdentityCheckedEvents(f.options),/filter mismatch|Ambiguous/);
  assert.equal(f.state().reads,1);
 }
});
test('a persistent mismatch cannot trigger unbounded refresh or accept a third label',async()=>{
 const f=fixture({read:async accept=>{accept({individual_local_identifier:'Unrelated'});return 1;}});
 await assert.rejects(readIdentityCheckedEvents(f.options),/filter mismatch/);assert.equal(f.state().refreshes,1);assert.deepEqual(f.state().rows,[]);
});
test('transient stream retries reset collected rows without refreshing identity',async()=>{
 let attempts=0;const f=fixture({individual:renamed,read:async accept=>{accept({individual_local_identifier:renamed.local_identifier,event_id:String(++attempts)});if(attempts===1)throw Error('terminated');return 1;},retry:run=>retryHistory(run,{sleep:async()=>{}})});
 await readIdentityCheckedEvents(f.options);assert.deepEqual(f.state().rows.map(e=>e.event_id),['2']);assert.equal(f.state().refreshes,0);
});
test('access failures do not retry by refreshing metadata',async()=>{
 const f=fixture({read:async()=>{throw Error('Movebank returned HTTP 403');}});
 await assert.rejects(readIdentityCheckedEvents(f.options),/403/);assert.equal(f.state().refreshes,0);
});
