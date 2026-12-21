import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';

const day=86400000,end=Date.parse('2026-11-20T12:00:00Z'),start=end-30*day;
const ids=Array.from({length:165},(_,i)=>'study:'+i);
ids[0]='212096177:Sample / DER AX123 (eobs 1000)';
ids[1]='173641633:Étoile + Côte & Lac #2';
const stores=ids.slice(0,3).map(()=>new DatabaseSync(':memory:'));
const [main]=stores;
main.exec('CREATE TABLE birds(id TEXT PRIMARY KEY,payload TEXT)');
for(const file of ['0002_history','0017_history_shard_routes'])main.exec(readFileSync('drizzle/'+file+'.sql','utf8'));
for(const db of stores.slice(1))db.exec(readFileSync('drizzle-history/0000_archive.sql','utf8'));
const insert=main.prepare('INSERT INTO birds VALUES(?,?)');
const chunk=stores.map(db=>db.prepare('INSERT INTO history_chunks VALUES(?,?,?,?)'));
const route=main.prepare('INSERT INTO history_shard_routes VALUES(?,?,?)');
const bird=(id,extra={})=>insert.run(id,JSON.stringify({latestValidFixUtc:new Date(end).toISOString(),...extra}));
const put=(shard,id,month,preview)=>chunk[shard].run(id,month,'never read',JSON.stringify({preview}));
for(const [i,id] of ids.entries()){
 bird(id);
 // Screening extends from September through December. Include excluded months,
 // a legacy copy, a routed duplicate, and an unrouted duplicate.
 put(0,id,'2026-08',[[999]]);
 put(0,id,'2026-09',[[i,1,'2026-09-30']]);
 put(1,id,'2026-10',[[i,2,'2026-10-25']]);
 put(2,id,'2026-10',[[999]]);
 route.run(id,'2026-10','history');
 put(0,id,'2026-11',[[999]]);
 put(2,id,'2026-11',Array.from({length:121},(_,j)=>[i,j,new Date(end-j*60000).toISOString()]));
 put(1,id,'2026-12',[[i,3,'2026-12-01']]);
 put(2,id,'2027-01',[[999]]);
}
bird('empty');bird('10449318:1');bird('dead',{recordedDead:true});bird('old',{latestValidFixUtc:'2020-01-01'});
bird('broken');put(1,'broken','2026-11','not an array');
bird('unroutable');route.run('unroutable','2026-11','history3');
for(const db of stores)db.exec('PRAGMA query_only=ON');

let calls=[],fail=-1;
const adapter=index=>({prepare(sql){
 assert.match(sql,/^SELECT /);
 assert.doesNotMatch(sql,/\bdata\b/i);
 const run=(params,one)=>{
  if(index===fail)throw Error('archive offline');
  const rows=stores[index].prepare(sql).all(...params);
  calls.push({index,rows:rows.length});
  return one?rows[0]||null:{results:rows};
 };
 return {bind:(...args)=>({first:async()=>run(args,true),all:async()=>run(args,false)})};
}});
const env={DB:adapter(0),HISTORY_ARCHIVE:adapter(1),HISTORY_ARCHIVE_2:adapter(2),HISTORY_SHARD_COUNT:'2'};
globalThis.batchFixture=env;
const bundle=await build({stdin:{contents:"export {GET as single} from './lib/history-read';export {GET as batch} from './lib/history-batch'",resolveDir:process.cwd()},
 bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'local',setup(b){
  b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'local'}));
  b.onLoad({filter:/.*/,namespace:'local'},()=>({contents:'export const env=globalThis.batchFixture'}));
 }}]});
const {single,batch}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const request=(birds,window='start='+start+'&end='+end)=>new Request('https://test/api/history/batch?'+birds.map(id=>'bird='+encodeURIComponent(id)).join('&')+'&'+window);
async function read(group){
 const response=await batch(request(group));
 assert.equal(response.status,200);
 assert.equal(response.headers.get('Cache-Control'),'no-store');
 const {birds}=await response.json();
 assert.deepEqual(birds.map(b=>b.id),group);
 return birds;
}

test('batch parity, bounds and database work',async t=>{
 t.mock.method(Date,'now',()=>end);
 const totals=()=>({statements:calls.length,returned:calls.reduce((n,c)=>n+c.rows,0)});
 const expected=[];
 for(const id of ids){
  const res=await single(new Request('https://test/api/history?timeline=1&bird='+encodeURIComponent(id)+'&start='+start+'&end='+end));
  assert.equal(res.status,200);
  expected.push({id,...await res.json()});
 }
 assert.equal(expected[0].points.length,124);
 assert.deepEqual(expected[0].points.slice(0,2),[[0,1,'2026-09-30'],[0,2,'2026-10-25']]);
 assert.deepEqual(expected[0].points.at(-1),[0,3,'2026-12-01']);
 assert(!expected[0].points.some(p=>p[0]===999));
 const before=totals();
 assert.equal(before.statements,825);
 for(const size of [1,3,6]){
  calls=[];
  const actual=[];
  for(let i=0;i<ids.length;i+=size)actual.push(...await read(ids.slice(i,i+size)));
  assert.deepEqual(actual,expected);
  assert.equal(calls.length,5*Math.ceil(ids.length/size));
  assert.equal(totals().returned,before.returned);
  console.log({size,requests:Math.ceil(ids.length/size),before,after:totals()});
 }
 calls=[];
 for(const group of [[],[''],[' '],['a\0b'],['a\nb'],['a','a'],['x'.repeat(129)],ids.slice(0,7)]){
  assert.equal((await batch(request(group))).status,400);
 }
 for(const params of ['','start=1','end=2','start=1&end=1','start=3&end=2','start=-1&end=2','start=1&end=Infinity','start=1&end=2&end=3','start=1&end=2&rankings=1','start=1&end='+ (30*day+2),'start='+end+'&end='+(end+day+1)]){
  assert.equal((await batch(request(['a'],params))).status,400);
 }
 assert.equal(calls.length,0);
 const mixed=await read([ids[5],'empty','missing','10449318:1','broken',ids[1]]);
 assert.deepEqual(mixed[0],expected[5]);assert.deepEqual(mixed[5],expected[1]);
 assert.deepEqual(mixed[1].points,[]);
 assert.deepEqual(mixed.slice(2,5).map(b=>b.status),[404,404,503]);
 calls=[];
 assert.deepEqual((await read(['dead','old'])).map(b=>b.status),[404,404]);
 assert.equal(calls.length,1);
 await assert.rejects(read(['unroutable']),/not configured/);
 fail=2;await assert.rejects(read([ids[0]]),/archive offline/);fail=-1;
 for(const count of [1,0]){
  delete env['HISTORY_ARCHIVE'+(count?'_2':'')];
  if(count)env.HISTORY_SHARD_COUNT='1';else delete env.HISTORY_SHARD_COUNT;
  const result=await single(new Request('https://test/api/history?bird='+ids[0]+'&start='+start+'&end='+end));
  assert.deepEqual(await read([ids[0]]),[{id:ids[0],...await result.json()}]);
 }
});
