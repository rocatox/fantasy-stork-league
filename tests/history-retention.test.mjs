import test from 'node:test';import assert from 'node:assert/strict';import {gzipSync} from 'node:zlib';
import {retainHistory,DAY} from '../lib/history-retention.mjs';import {encodeHistory,decodeHistory} from '../lib/history-codec.mjs';import {mergeRecords} from '../lib/history.mjs';
import {writeArchive} from '../lib/history-transfer.mjs';
const row=(date,id,valid=true,tag='a')=>[date,id,'10.00000001','50.123456789',tag,valid?'true':'false',valid];
test('column gzip preserves exact values and reads legacy archives',()=>{const rows=[row('2026-03-01T00:00:00.000Z','1'),row('2026-03-01T00:00:01.000Z','2',false)];assert.deepEqual(decodeHistory(encodeHistory(rows)),rows);assert.deepEqual(decodeHistory(gzipSync(JSON.stringify(rows))),rows);assert.deepEqual(decodeHistory(encodeHistory([])),[]);});
test('cold archives keep earliest valid fix in each five-minute bucket and tag',()=>{const rows=[row('2025-03-01T00:00:00.000Z','1',false),row('2025-03-01T00:00:01.000Z','2'),row('2025-03-01T00:00:02.000Z','3'),row('2025-03-01T00:05:00.000Z','4'),row('2025-03-01T00:00:03.000Z','5',true,'b')];const r=retainHistory(mergeRecords([],rows),{now:Date.parse('2026-10-01')});assert.deepEqual(r.rows.map(r=>r[1]),['2','5','4']);assert.equal(r.compactAfter,null);assert.deepEqual(retainHistory(r.rows,{now:Date.parse('2026-10-02')}).rows,r.rows);});
test('latest 30 days inclusive retain invalid and sub-second source observations',()=>{const now=Date.parse('2026-10-31T00:00:00Z'),rows=[row(new Date(now-30*DAY).toISOString(),'1',false),row(new Date(now-1).toISOString(),'2')];assert.deepEqual(retainHistory(rows,{now}).rows,rows);});
test('whole racing season stays full through July 31 grace, longer while unresolved',()=>{const rows=[row('2027-01-16T05:00:00.000Z','1'),row('2027-01-16T05:00:01.000Z','2',false)];for(const date of ['2027-02-01','2027-07-15','2027-07-31T04:00:00Z'])assert.deepEqual(retainHistory(rows,{now:Date.parse(date)}).rows,rows);const now=Date.parse('2027-08-15');assert.equal(retainHistory(rows,{now}).rows.length,1);assert.deepEqual(retainHistory(rows,{now,heldYears:[2027]}).rows,rows);});
test('arrival and correction event IDs remain exact even outside retention windows',()=>{const rows=[row('2025-03-01T00:00:00.000Z','1'),row('2025-03-01T00:00:01.000Z','2',false),row('2025-03-01T00:00:02.000Z','3')];assert.deepEqual(retainHistory(rows,{now:Date.parse('2026-10-01'),pinnedIds:['2','3']}).rows,rows);});
test('failed readback never prunes the recovery source',async()=>{const calls=[];const api=async b=>{calls.push(b.action);return b.action==='read'?{data:encodeHistory([]).toString('base64')}:{stored:true};};await assert.rejects(writeArchive(api,'bird','lease','2025-03',[row('2025-03-01T00:00:00.000Z','1')],{}),/verification failed/);assert.deepEqual(calls,['chunk','read']);});

import {readArchiveMonth,unchangedMonth} from '../lib/history-transfer.mjs';
import {summarizeRecords} from '../lib/history.mjs';
test('reuse requires stored binary data, exact records, retention metadata and no outstanding migration',async()=>{
 const month='2025-03',rows=[row('2025-03-01T00:00:00.000Z','1'),row('2025-03-01T00:00:01.000Z','2',false)];
 const summary={...summarizeRecords(rows),sampled:false,compactAfter:null,retentionVersion:1,resolution:'full'};
 const context={legacyMonths:[],summaries:{[month]:{...summary,migration:{valid:1}}}};
 const archive={rows,reusable:true};
 const same=(next=rows,meta=summary,claim=context)=>unchangedMonth(archive,claim,month,next,meta);
 assert.equal(same(structuredClone(rows)),true);
 assert.equal(same(rows,summary,{...context,legacyMonths:[month]}),false);
 assert.equal(same(rows,summary,{...context,summaries:{}}),false);
 for(const change of [{sampled:true},{compactAfter:1},{retentionVersion:2},{resolution:'sampled'},{preview:[]}]){
  assert.equal(same(rows,{...summary,...change}),false);
 }
 for(let i=0;i<7;i++){
  const next=structuredClone(rows);
  next[1][i]=i===6?true:'changed';
  assert.equal(same(next),false);
 }
 const data=encodeHistory([]).toString('base64');
 for(const response of [{data:null,binary:true,atDestination:true},{data},{data,binary:false,atDestination:true},{data,binary:true,atDestination:false}]){
  assert.equal((await readArchiveMonth(async()=>response,'id','lease',month)).reusable,false);
 }
});