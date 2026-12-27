import test from 'node:test';import assert from 'node:assert/strict';import {compareBirds} from '../lib/map-birds.mjs';
const birds=['a','b','c','d','e'].map(id=>({id,name:id}));
const ranks={a:{successes:1,attempts:1,pendingYears:0,typicalArrival:null},b:{successes:7,attempts:7,pendingYears:0,typicalArrival:'03-09'},c:{successes:11,attempts:12,pendingYears:0,typicalArrival:'02-26'},d:{successes:0,attempts:0,pendingYears:0},e:{successes:2,attempts:2,pendingYears:1,typicalArrival:'02-01'}};
test('success ranks ratios descending, evidence breaks ties, unknowns last',()=>{assert.deepEqual([...birds].sort((a,b)=>compareBirds(a,b,'success',ranks)).map(b=>b.id),['b','a','c','d','e']);});
test('typical arrival ranks calendar dates earliest first and missing/partial data last',()=>{assert.deepEqual([...birds].sort((a,b)=>compareBirds(a,b,'arrival',ranks)).map(b=>b.id),['c','b','a','d','e']);});
test('no history yields a stable name order',()=>{assert.deepEqual([...birds].reverse().sort((a,b)=>compareBirds(a,b,'success')).map(b=>b.id),['a','b','c','d','e']);});
test('default order is alphabetical rather than distance, with explicit locale collation',()=>{
 const input=[{id:'z',name:'Zelda',distanceToGermanyMiles:500},{id:'a',name:'Alice',distanceToGermanyMiles:900}];
 assert.deepEqual([...input].sort(compareBirds).map(b=>b.id),['a','z']);
 assert.deepEqual([...input].sort((a,b)=>compareBirds(a,b,'distance')).map(b=>b.id),['z','a']);
 const mixed=['ليلى','آدم','Éloïse-Anne','Zelda'].map((name,i)=>({name,id:String(i)}));
 assert.deepEqual([...mixed].sort((a,b)=>compareBirds(a,b,'name',{},'ar')).map(b=>b.name),mixed.map(b=>b.name).sort((a,b)=>a.localeCompare(b,'ar',{numeric:true})));
});

test('last arrival compares month and day, prefers recent ties, and places incomplete results last',()=>{
 const dates=['2025-03-06','2024-02-29','2026-03-06',null,'2026-01-02'];
 const stats=Object.fromEntries(birds.map(({id},i)=>[id,{...ranks[id],lastArrival:dates[i]}]));
 assert.deepEqual([...birds].reverse().sort((a,b)=>compareBirds(a,b,'last',stats)).map(b=>b.id),['b','c','a','d','e']);
});
