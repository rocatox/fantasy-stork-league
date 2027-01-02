import {screenPoints,evidenceAt} from './gps-quality.mjs';
export const MIGRATION_STATS_VERSION=4;

export function currentMigration(summary,boundaryVersion){
 return summary?.version===MIGRATION_STATS_VERSION&&summary.boundaryVersion===boundaryVersion;
}

// A cached month belongs to the same archive rows (chunk replacement drops it).
// If every valid source point counted before and survived screening again, only
// the first and last points can gain or lose evidence from another month.
function reusable(summary,points,suspect,excluded){
 if(summary.valid!==points.length||points.some(p=>suspect.has(p)||excluded.has(p)))return false;
 if(!points.length)return !summary.first&&!summary.last&&!summary.inside;
 const {first,last,inside}=summary;
 const matches=(fix,p)=>fix?.at===p[2]&&fix.longitude===p[0]&&fix.latitude===p[1];
 if(!matches(first,points[0])||!matches(last,points.at(-1)))return false;
 // A repeat confirmed within this month cannot depend on an earlier neighbour.
 if(first.position==='inside')return inside?.at===first.at&&inside.support==='repeat-inside'&&inside.confirmedAt<=last.at&&first.at<last.at;
 if(first.position!=='outside')return false;
 return last.position==='outside'||(inside&&inside.at<last.at);
}

// Screen the full season even when only one summary needs replacing. Sparse
// corroboration and spike detection can cross empty months and year boundaries.
export function migrationMonths(monthRows,classify,boundaryVersion,context=[],interior=(lon,lat)=>false,cached={}){
 const owners=new Map(),all=[],summaries={},candidates=new Map();
 for(const [month,rows] of Object.entries(monthRows)){
  summaries[month]={version:MIGRATION_STATS_VERSION,boundaryVersion,valid:0,first:null,last:null,inside:null};
  const points=[];
  for(const r of rows)if(r[6]){
   const point=[Number(r[2]),Number(r[3]),r[0],r];
   owners.set(r,month);all.push(point);points.push(point);
  }
  if(currentMigration(cached[month],boundaryVersion))candidates.set(month,points);
 }
 for(const r of context)if(r[6])all.push([Number(r[2]),Number(r[3]),r[0],r]);
 const {clean,suspect,excluded}=screenPoints(all);
 for(const [month,points] of candidates){
  if(reusable(cached[month],points,suspect,excluded))summaries[month]=cached[month];
 }
 for(let i=0;i<clean.length;i++){const p=clean[i],month=owners.get(p[3]);if(month===undefined||suspect.has(p)||summaries[month]===cached[month])continue;
  const s=summaries[month],position=classify(p[0],p[1]);if(position==='boundary')continue;
  const fix={at:p[2],longitude:p[0],latitude:p[1],position};s.valid++;if(!s.first)s.first=fix;s.last=fix;
  if(!s.inside&&position==='inside'){const e=evidenceAt(clean,i,suspect,classify,p=>p[3][4],interior);if(e)s.inside={...fix,confirmedAt:e.confirmation[2],support:e.support};}
 }
 return summaries;
}
export function migrationMonth(rows,classify,boundaryVersion,context=[],interior=(lon,lat)=>false){return migrationMonths({own:rows},classify,boundaryVersion,context,interior).own;}
// Midnight Eastern after June 30. Keep live race evidence separate from scouting.
export const springEnd=year=>Date.parse(year+'-07-01T04:00:00Z');
export function migrationSeasons(months,now=Date.now()){
 const groups=new Map();
 for(const m of months){const year=m.month.slice(0,4);if(!groups.has(year))groups.set(year,[]);groups.get(year).push(m);}
 const seasons=[];let pending=0;
 for(const [year,group] of [...groups].sort((a,b)=>a[0].localeCompare(b[0]))){
  const spring=group.filter(m=>Number(m.month.slice(5,7))<=6);
  const end=springEnd(year);
  if(!spring.length||now<end)continue;
  if(spring.some(m=>m.migration?.version!==MIGRATION_STATS_VERSION)){pending++;continue;}
  const summaries=group.filter(m=>m.migration?.version===MIGRATION_STATS_VERSION).map(m=>m.migration),first=spring.map(m=>m.migration).map(s=>s.first).filter(Boolean).sort((a,b)=>a.at.localeCompare(b.at))[0];
  if(!first)continue;
  if(first.position!=='outside'){seasons.push({year:Number(year),attempt:false,status:'first-seen-inside'});continue;}
  const inside=summaries.map(s=>s.inside).filter(f=>f&&f.at>first.at&&Date.parse(f.at)<=now).sort((a,b)=>a.at.localeCompare(b.at));
  const arrival=inside.find(f=>Date.parse(f.at)<end)||null;
  const lateArrival=arrival?null:inside.find(f=>Date.parse(f.at)>=end)||null;
  seasons.push({year:Number(year),attempt:true,firstOutside:first.at,arrival:arrival?.at||null,lateArrival:lateArrival?.at||null,status:arrival?'confirmed':lateArrival?'late-arrival':'not-confirmed',sampled:group.some(m=>m.sampled)});
 }
 const attempts=seasons.filter(s=>s.attempt),arrivals=attempts.filter(s=>s.arrival);
 const dates=attempts.filter(s=>s.arrival||s.lateArrival).map(s=>Date.parse('2000-'+(s.arrival||s.lateArrival).slice(5,10)+'T12:00:00Z')).sort((a,b)=>a-b);
 const day=86400000,epoch=Date.parse('2000-01-01T12:00:00Z');
 const meanDay=dates.length?dates.reduce((sum,date)=>sum+(date-epoch)/day,0)/dates.length:null;
 const typicalArrival=meanDay===null?null:new Date(epoch+Math.round(meanDay)*day).toISOString().slice(5,10);
 // Compare calendar days in a common leap year; retain the lower-median reference for the unchanged spread statistic.
 const deviations=dates.map(d=>Math.abs(d-dates[Math.floor((dates.length-1)/2)])/86400000).sort((a,b)=>a-b);
 const arrivalSpreadDays=dates.length<2?null:(deviations[Math.floor((deviations.length-1)/2)]+deviations[Math.floor(deviations.length/2)])/2;
 // Only completed spring seasons count. Keep the year so a missed return is visible.
 const lastArrival=arrivals.at(-1)?.arrival?.slice(0,10)??null;
 return {lastArrival,arrivalSpreadDays,seasons,attempts:attempts.length,successes:arrivals.length,pendingYears:pending,typicalArrival,method:'First valid non-boundary fix outside Germany in January–June; later quality-screened fix inside Germany supported by a later consistent inside fix or plausible surrounding observations for a brief crossing. Dates are UTC first retained inside fixes, not interpolated crossing times.'};
}
