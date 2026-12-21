import test from 'node:test';
import assert from 'node:assert/strict';
import {createTimelineCache} from '../lib/timeline-cache.mjs';

test('overlapping batches share pending work and supply both passes by ID',async()=>{
 const calls=[];
 let now=0;
 const load=createTimelineCache(async url=>{
  const query=new URL(url,'https://test').searchParams,ids=query.getAll('bird');
  calls.push(ids);
  return Response.json({birds:ids.toReversed().map(id=>({id,points:[[id]]}))});
 },()=>now);
 const pairs=await Promise.all([load.batch(['a','b'],1,2,'r'),load.batch(['b','c'],1,2,'r')]);
 assert.deepEqual(pairs,[['a','b'],['b','c']]);
 for(let i=0;i<2;i++)assert.deepEqual((await load('b',1,2,'r')).points,[['b']]);
 assert.deepEqual(calls,[['a','b'],['c']]);
 await load.batch(['a'],1,2,'new');
 await load.batch(['a'],2,3,'new');
 now=600001;
 await load.batch(['c'],1,2,'r');
 assert.equal(calls.length,5);
});

test('missing, duplicate, invalid and failed responses are retriable independently',async()=>{
 let calls=0;
 const load=createTimelineCache(async url=>{
  const ids=new URL(url,'https://test').searchParams.getAll('bird');
  calls++;
  if(calls===1)return Response.json({birds:[{id:'a',points:[]},{id:'b',points:[]},{id:'b',points:[]},{id:'d',error:'unavailable'},{id:'e',points:null}]});
  assert.deepEqual(ids,['b','c','d','e']);
  if(calls===2)throw Error('offline');
  if(calls===3)return Response.json({});
  return Response.json({birds:ids.map(id=>({id,points:[]}))});
 });
 const group=['a','b','c','d','e'];
 for(let i=0;i<3;i++)assert.deepEqual(await load.batch(group,1,2),['a']);
 assert.deepEqual(await load.batch(group,1,2),group);
 await assert.rejects(load.batch([...group,'f','g'],1,2));
 assert.equal(calls,4);
});
