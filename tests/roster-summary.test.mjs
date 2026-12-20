import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';

test('Worker isolates summary and full rosters without reading GPS arrays for summary',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-20T12:00:00Z')});
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE birds(id TEXT PRIMARY KEY,payload TEXT);
    CREATE TABLE bird_portraits(bird_id TEXT,portrait_id INTEGER);
    CREATE TABLE sync_runs(id INTEGER,payload TEXT);
    CREATE TABLE sync_state(id TEXT,payload TEXT);`);
  const now=new Date().toISOString();
  for(let i=1;i<=3;i++){
    const id='bird-'+i;
    const bird={id,name:'Old '+i,sourceName:'Élise',ringId:'AB'+i,studyId:'study',
      latestValidFixUtc:now,longitude:12,latitude:37,country:'Spain',history:[[1,2,now],[12,37,now]]};
    db.prepare('INSERT INTO birds VALUES(?,?)').run(id,JSON.stringify(bird));
    db.prepare('INSERT INTO bird_portraits VALUES(?,?)').run(id,i);
  }
  db.prepare('INSERT INTO sync_state VALUES(?,?)').run('study:study',JSON.stringify({lastSuccessAt:now}));
  db.exec("INSERT INTO sync_runs VALUES(1,'{}')");
  const reads=[],values=new Map(),pending=[];
  let offline=false;
  globalThis.rosterEnv={SYNC_ENABLED:'true',DB:{prepare(query){return {async all(){
    if(offline)throw Error('offline');
    const results=db.prepare(query).all();
    if(query.includes('FROM birds'))reads.push({query,results});
    return {results};
  }}}}};
  globalThis.caches={default:{
    async match(key){return values.get(key.url)?.clone()},
    async put(key,response){values.set(key.url,response)}
  }};
  await build({entryPoints:['worker/index.ts'],outdir:'.runner/roster-summary',entryNames:'index',
    outExtension:{'.js':'.mjs'},bundle:true,splitting:true,format:'esm',platform:'node',packages:'external',
    plugins:[{name:'fixture',setup(b){
      b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const env=globalThis.rosterEnv;'}));
    }}]});
  const {default:worker}=await import('../.runner/roster-summary/index.mjs');
  async function request(query,status,cache){
    const req=new Request('https://fixture.test/api/birds'+query);
    const response=await worker.fetch(req,globalThis.rosterEnv,{waitUntil:p=>pending.push(p)});
    await Promise.all(pending);
    assert.equal(response.status,status);
    assert.equal(response.headers.get('X-Public-Cache'),cache);
    assert.equal(response.headers.get('Cache-Control'),'no-store');
    return response.json();
  }
  const summary=await request('?view=summary',200,'MISS');
  assert.equal(reads.length,1);
  assert.doesNotMatch(reads[0].query,/json_extract/i);
  for(const row of reads[0].results){
    assert.deepEqual(Object.keys(row),['payload']);
    assert(!('history' in JSON.parse(row.payload)));
  }
  const full=await request('',200,'MISS');
  assert.equal(full.birds.length,3);
  assert.equal(full.birds.find(b=>b.id==='bird-1').portraitId,1);
  assert.equal(full.birds[0].history.length,2);
  assert.deepEqual(summary,{...full,birds:full.birds.map(({history,...bird})=>bird)});
  assert.deepEqual(await request('?view=summary&extra=1',200,'HIT'),summary);
  assert.deepEqual(await request('?view=unknown',200,'HIT'),full);
  assert.deepEqual(await request('',200,'HIT'),full);
  assert.equal(values.size,2);
  assert.equal(reads.length,2);
  values.clear();
  offline=true;
  assert.ok((await request('?view=summary',503,null)).notice);
  assert.equal(values.size,0);
  offline=false;
  assert.deepEqual(await request('',200,'MISS'),full);
  assert.deepEqual(await request('?view=summary',200,'MISS'),summary);
});
