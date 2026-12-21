export function createTimelineCache(fetcher=fetch,now=()=>Date.now()){
 const entries=new Map();
 function load(id,start=null,end=null,revision='',missing=null){
  const key=(start===null?id:id+':'+start+':'+end)+':'+revision;
  const cached=entries.get(key);
  if(cached&&now()-cached.created<10*60000){entries.delete(key);entries.set(key,cached);return cached.promise;}
  const entry={created:now(),promise:null};
  const response=missing?missing(id):fetcher('/api/history?bird='+encodeURIComponent(id)+'&timeline=1'+(start===null?'':'&start='+start+'&end='+end)).then(async r=>{if(!r.ok)throw Error('Could not load the migration timeline.');return r.json();});
  entry.promise=response.then(d=>{if(!Array.isArray(d?.points))throw Error('Invalid migration history');return d;}).catch(e=>{if(entries.get(key)===entry)entries.delete(key);throw e;});
  entries.set(key,entry);while(entries.size>64)entries.delete(entries.keys().next().value);
  return entry.promise;
 }
 // Reserve individual cache entries synchronously, then fetch only the misses.
 // Overlapping filters can reuse in-flight work. Rejections evict only failed IDs.
 load.batch=async(ids,start,end,revision='')=>{
  if(!ids.length||ids.length>6||new Set(ids).size!==ids.length)throw Error('Invalid timeline group');
  const pending=[];
  let request;
  function missing(id){
   pending.push(id);
   request??=Promise.resolve().then(async()=>{
    const params=new URLSearchParams({start:String(start),end:String(end)});
    for(const bird of pending)params.append('bird',bird);
    const r=await fetcher('/api/history/batch?'+params,{signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw Error('Could not load recent trails');
    const {birds}=await r.json();
    if(!Array.isArray(birds))throw Error('Invalid batch');
    return birds;
   });
   return request.then(rows=>{
    const matches=rows.filter(row=>row?.id===id);
    if(matches.length!==1||matches[0].error)throw Error('Missing trail');
    return matches[0];
   });
  }
  const results=await Promise.allSettled(ids.map(id=>load(id,start,end,revision,missing)));
  return ids.filter((_,i)=>results[i].status==='fulfilled');
 };
 return load;
}
export const loadTimeline=createTimelineCache();
export const prefetchTimeline=id=>{loadTimeline(id).catch(()=>{});};
