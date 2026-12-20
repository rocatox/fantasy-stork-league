import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {backupFallback,shouldCapture} from '../lib/backup-fallback.mjs';

const H=3600000,now=Date.parse('2026-12-20T12:00:00Z');
const iso=h=>new Date(now-h*H).toISOString();
const sample={now,backup:{completedAt:iso(25),runId:123}};
function fixture(t){
 const sql=new DatabaseSync(':memory:');
 t.after(()=>sql.close());
 sql.exec('CREATE TABLE sync_state(id TEXT PRIMARY KEY,payload TEXT)');
 const DB={prepare:q=>({bind:(...args)=>({
  first:async()=>sql.prepare(q).get(...args),
  run:async()=>({meta:sql.prepare(q).run(...args)})
 })})};
 const config={DB,OPERATIONS_ENABLED:'true',SYNC_ENABLED:'true',BACKUP_FALLBACK_ENABLED:'true',GITHUB_SYNC_TOKEN:'fixture'};
 const posts=[];
 const fetcher=async(url,opts)=>{
  if(opts.method==='POST'){
   posts.push({url,opts});
   return new Response(null,{status:204});
  }
  return Response.json({workflow_runs:[{status:'completed'}]});
 };
 const tick=h=>backupFallback(config,{...sample,now:now+h*H},fetcher);
 return {config,sql,posts,fetcher,tick};
}

test('early, disabled or unverifiable samples never initiate workflow requests',async t=>{
 const {config}=fixture(t);
 let requests=0;
 const fail=async()=>{requests++;throw Error()};
 for(const key of ['SYNC_ENABLED','OPERATIONS_ENABLED','BACKUP_FALLBACK_ENABLED'])
  assert.equal(await backupFallback({...config,[key]:'false'},sample,fail),'disabled');
 for(const backup of [{error:true},{completedAt:null},{completedAt:'invalid'}])
  assert.equal(await backupFallback(config,{now,backup},fail),'unknown');
 assert.equal(await backupFallback(config,{...sample,now:now-1},fail),'current');
 assert.equal(requests,0);
});

test('claim is atomic, dispatch is scoped, two attempts per rolling day',async t=>{
 const {posts,tick,sql}=fixture(t);
 assert.deepEqual((await Promise.all([tick(0),tick(0)])).sort(),['contended','dispatched']);
 assert.equal(posts.length,1);
 const {url,opts}=posts[0];
 assert.equal(url,'https://api.github.com/repos/rocatox/fantasy-stork-league/actions/workflows/backup.yml/dispatches');
 assert.deepEqual(JSON.parse(opts.body),{ref:'main',inputs:{freshness_fallback:true}});
 assert.equal(opts.redirect,'manual');
 assert.equal(await tick(1.99),'cooldown');
 assert.equal(await tick(2),'dispatched');
 assert.equal(await tick(23.99),'daily-limit');
 assert.equal(await tick(24),'dispatched');
 assert.equal(posts.length,3);
 assert.doesNotMatch(sql.prepare('SELECT payload FROM sync_state').get().payload,/fixture/);
});

test('busy workflows, timer leases, recent sync dispatches and missing status defer safely',async t=>{
 const {config,sql,fetcher,posts,tick}=fixture(t);
 for(const workflow of ['sync','backup'])for(const status of ['pending','waiting','requested','queued','in_progress']){
  const busy=async(url,opts)=>url.includes('/'+workflow+'.yml/runs')?Response.json({workflow_runs:[{status}]}):fetcher(url,opts);
  assert.equal(await backupFallback(config,sample,busy),'busy');
 }
 assert.equal(await backupFallback(config,sample,async()=>new Response(null,{status:302})),'preflight-failed');
 assert.equal(await backupFallback(config,sample,async()=>Response.json({workflow_runs:[]})),'unknown');
 for(const state of [{leaseUntil:now+5000},{lastDispatchAt:iso(.1)}]){
  sql.prepare('INSERT OR REPLACE INTO sync_state VALUES(?,?)').run('cloudflare-sync-timer',JSON.stringify(state));
  assert.equal(await tick(0),'busy');
 }
 assert.equal(posts.length,0);
 assert.equal(await tick(.25),'dispatched');
});

test('ambiguous POST failure consumes an attempt and never exposes provider details',async t=>{
 const {config,fetcher,tick}=fixture(t);
 const timeout=async(url,opts)=>{if(opts.method==='POST')throw Error('private');return fetcher(url,opts);};
 assert.equal(await backupFallback(config,sample,timeout),'dispatch-failed');
 assert.equal(await tick(.25),'cooldown');
});

test('queue recheck ignores skipped captures, preserves normal schedule during outages',async()=>{
 const config={GITHUB_SYNC_TOKEN:'fixture'};
 function history(age){
  return async url=>Response.json(url.includes('/jobs')?{jobs:[{conclusion:'success',steps:[{
   name:'Capture, restore-check, encrypt and upload privately',conclusion:url.includes('/1/')?'skipped':'success',completed_at:iso(age)
  }]}]}:{workflow_runs:[1,2].map(id=>({id,conclusion:'success',status:'completed'}))});
 }
 for(const [age,daily,fallback] of [[0,false,false],[5,false,false],[6,true,false],[24,true,false],[25,true,true]]){
  assert.equal(await shouldCapture(config,false,now,history(age)),daily);
  assert.equal(await shouldCapture(config,true,now,history(age)),fallback);
 }
 for(const unavailable of [async()=>Response.json({workflow_runs:[]}),async()=>{throw Error()}]){
  for(const fallback of [true,false])assert.equal(await shouldCapture(config,fallback,now,unavailable),!fallback);
 }
});

test('shared queue protects pending jobs, automation honors schedule pause and manual backups bypass freshness',()=>{
 const workflow=name=>readFileSync('.github/workflows/'+name+'.yml','utf8').replaceAll('\r','');
 for(const name of ['sync','backup'])assert.match(workflow(name),/group: movebank-sync\n  queue: max\n  cancel-in-progress: false/);
 const backup=workflow('backup');
 assert.match(backup,/!inputs.freshness_fallback\) \|\| vars.BACKUP_SCHEDULE_ENABLED == 'true'/);
 assert.match(backup,/if: github.event_name == 'schedule' \|\| inputs.freshness_fallback/);
 assert.match(backup,/inputs.authorization_only != true && steps.freshness.outputs.capture != 'false'/);
});
