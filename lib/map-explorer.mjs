import {seasonWindow} from './race.mjs';

// Work in projected coordinates so panning never changes group membership.
export function clusterMarkers(markers,radius){
 const groups=[];
 for(const marker of [...markers].sort((a,b)=>a.x-b.x||a.y-b.y)){
  const group=groups.find(g=>(g.x-marker.x)**2+(g.y-marker.y)**2<radius**2);
  if(!group){groups.push({...marker,members:[marker.bird]});continue;}
  const count=group.members.push(marker.bird);
  group.x+=(marker.x-group.x)/count;
  group.y+=(marker.y-group.y)/count;
 }
 return groups.map(({x,y,bird,members})=>({x,y,bird:members.length===1?bird:{
  id:'cluster:'+bird.id,x,y,members
 }}));
}

// Points are sorted. Store slice boundaries instead of duplicating long histories.
export function playbackRanges(points){
 if(points.length<2)return [];
 const times=points.map(p=>Date.parse(p[2])),latest=times.at(-1);
 function lowerBound(time){
  let lo=0,hi=times.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(times[mid]<time)lo=mid+1;else hi=mid;}
  return lo;
 }
 const ranges=[];
 function add(kind,value,start,end){
  const from=lowerBound(start),to=lowerBound(end);
  if(to-from>=2)ranges.push({id:kind+value,kind,value,from,to});
 }
 for(const days of [7,30])add('days',days,latest-days*86400000,Infinity);
 const firstYear=new Date(times[0]).getUTCFullYear();
 for(let year=new Date(latest).getUTCFullYear();year>=firstYear;year--){
  add('year',year,Date.UTC(year,0,1),Date.UTC(year+1,0,1));
  if(year>=2026&&year<=2100){
   const {start,end}=seasonWindow(year);
   add('season',year,start,end);
  }
 }
 return ranges;
}
