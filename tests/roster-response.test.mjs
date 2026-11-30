import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
import {rosterResponse} from '../lib/roster-response.mjs';
import {assignDisplayNames} from '../lib/bird-name.mjs';
import {explorerBirds} from '../lib/map-birds.mjs';
test('source rename updates presentation, preserves identity and old-name search, and disambiguates',()=>{
 const birds=assignDisplayNames([{id:'1:Old',name:'Old',sourceName:'ÉLISE',ringId:'AB12'},{id:'2:Other',name:'Other',sourceName:'Élise',ringId:'CD34'}]);
 assert.deepEqual(birds.map(b=>b.displayName),['Élise (AB12)','Élise (CD34)']);
 assert.equal(explorerBirds(birds,{only:false,query:'Old'})[0].id,'1:Old');
 assert.equal(explorerBirds(birds,{only:false,query:'Élise'}).length,2);
});
test('roster fragments preserve every coordinate and field through actual SQLite extraction',async()=>{
 const sql=new DatabaseSync(':memory:');sql.exec('CREATE TABLE birds(id TEXT PRIMARY KEY,payload TEXT)');
 const now=new Date().toISOString();
 for(let i=0;i<204;i++)sql.prepare('INSERT INTO birds VALUES(?,?)').run(String(i),JSON.stringify({id:String(i),name:'Bird '+i,latestValidFixUtc:now,history:Array.from({length:240},(_,j)=>[1.123456789+j,2.987654321,now,'quoted " \\ العربية']),ringId:null}));
 const queries=[];globalThis.rosterTestEnv={DB:{prepare(q){queries.push(q);return {all:async()=>({results:sql.prepare(q).all()})};}}};
 await build({entryPoints:['lib/store.ts'],outfile:'.runner/roster-store-test.mjs',bundle:true,platform:'node',format:'esm',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const env=globalThis.rosterTestEnv;',loader:'js'}));}}]});
 const {getBirds,getRosterFragments}=await import('../.runner/roster-store-test.mjs');
 const expected=await getBirds();queries.length=0;
 const result=await getRosterFragments();assert.ok(result.birds.every(b=>!('history' in b)));
 assert.ok(queries.every(q=>q.includes('json_remove')));
 const response=rosterResponse({asOf:now},result.birds,result.histories);
 assert.deepEqual(await response.json(),{asOf:now,birds:expected});
 assert.equal(response.headers.get('Cache-Control'),'no-store');sql.close();
});
