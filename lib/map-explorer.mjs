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
 }
 return ranges;
}
