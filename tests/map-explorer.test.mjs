import test from 'node:test';
import assert from 'node:assert/strict';
import {clusterMarkers,playbackRanges} from '../lib/map-explorer.mjs';

test('zoom separates nearby birds but identical positions stay selectable',()=>{
 const markers=[2,1,1,6].map((x,id)=>({x,y:0,bird:{id}}));
 const groups=clusterMarkers(markers,2);
 assert.equal(groups.length,2);
 assert.deepEqual(groups[0].bird.members.map(b=>b.id),[1,2,0]);
 assert.equal(groups[0].x,4/3);
 const zoomed=clusterMarkers(markers,.01);
 assert.equal(zoomed.length,3);
 assert.deepEqual(zoomed[0].bird.members.map(b=>b.id),[1,2]);
 assert.equal(markers[0].x,2);
});

test('ranges use the last observation and half-open race boundaries',()=>{
 const dates=['2025-12-29','2026-01-16T04:59:59Z','2026-01-16T05:00:00Z','2026-06-24T04:00:00Z','2026-07-01T03:59:59Z','2026-07-01T04:00:00Z'];
 const ranges=playbackRanges(dates.map(date=>[1,2,date]));
 const indexes=Object.fromEntries(ranges.map(r=>[r.id,[r.from,r.to]]));
 assert.deepEqual(indexes,{days7:[3,6],days30:[3,6],year2026:[1,6],season2026:[2,5]});
 assert.deepEqual(playbackRanges([]),[]);
 assert.deepEqual(playbackRanges([[0,0,dates[0]]]),[]);
});
