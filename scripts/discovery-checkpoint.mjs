import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {usableCheckpoint} from '../lib/discovery-checkpoint.mjs';
import {timestamp,validEvent} from '../lib/feed.mjs';

const maxOutputLength=12*1024*1024;
export function discoveryKey(study,slot,state,metadata){
 // Exclude volatile individual summary fields such as last event time.
 const identities=metadata.individuals.map(a=>[a.id,a.local_identifier,a.taxon_canonical_name,
  a.individual_taxon_canonical_name,a.mortality_date,a.ring_id,a.sex,a.latest_date_born,a.exact_date_of_birth]);
 return createHash('sha256').update(JSON.stringify([1,study.studyId,study.license,slot,
  state?.lastSuccessAt,metadata.importerVersion,identities,metadata.deployments])).digest('hex');
}

export function packDiscovery(key,started,completed,rows,valid,hourly){
 // The newest fix is always one of the hourly winners. No raw exports or tokens.
 const tracks=Array.from(hourly,([name,slots])=>[name,Array.from(slots.values(),e=>
  [e.timestamp,e.location_long,e.location_lat,e.tag_local_identifier??null])]);
 const bytes=Buffer.from(JSON.stringify({key,started,completed,rows,valid,tracks}));
 if(bytes.length>maxOutputLength)return null;
 const data=gzipSync(bytes,{level:1}).toString('base64');
 return {started,data};
}

export function unpackDiscovery(saved,key,total,now){
 if(!usableCheckpoint(saved,now))return null;
 try{
  const x=JSON.parse(gunzipSync(Buffer.from(saved.data,'base64'),{maxOutputLength}).toString());
  if(x.key!==key||x.started!==saved.started||![x.completed,x.rows,x.valid].every(Number.isSafeInteger)
   ||x.completed<1||x.completed>=total||x.valid<0||x.rows<x.valid)return null;
  const hourly=new Map(),latest=new Map();
  let count=0;
  for(const [name,points] of x.tracks){
   if(typeof name!=='string'||!Array.isArray(points)||hourly.has(name))return null;
   const slots=new Map();
   for(const [time,lon,lat,tag] of points){
    const e={timestamp:time,location_long:lon,location_lat:lat,tag_local_identifier:tag??undefined,
     individual_local_identifier:name,visible:'true',individual_taxon_canonical_name:'Ciconia ciconia'};
    const t=timestamp(time),bucket=Math.floor(t/3600000);
    if(!validEvent(e,now)){
     // A saved hour may have aged out of the moving 30-day window.
     if(t<now-30*86400000)continue;
     return null;
    }
    if(slots.has(bucket)||++count>x.valid)return null;
    slots.set(bucket,e);
    if(!latest.has(name)||t>timestamp(latest.get(name).timestamp))latest.set(name,e);
   }
   if(slots.size)hourly.set(name,slots);
  }
  return {started:x.started,completed:x.completed,rows:x.rows,valid:x.valid,hourly,latest};
 }catch{return null;}
}
