import {useRetryOnReconnect} from './ConnectionNotice';
import {t as tr,useLocale} from './locale';
import {mapPriority} from '../lib/map-priority.mjs';
import {useEffect,useMemo,useRef,useState} from 'react';
import {DeferredMap as MigrationMap} from './DeferredView';
import {loadRecentTrail,preloadRecentTrails} from '../lib/trail-loader';
const NO_TRACKS:any[]=[];
export function useRecentTrails(birds:any[],filtered:any[],now:number,revision:string,enabled:boolean){
 const [histories,setHistories]=useState<Record<string,any>>({}),[loading,setLoading]=useState(false),[failed,setFailed]=useState(false),[retry,setRetry]=useState(0);
 const key=useMemo(()=>birds.map(b=>b.id+':'+b.latestValidFixUtc).sort().join('|'),[birds]);
 // Membership changes restart the queue, but sorting and rerenders must not.
 // Keep completed trails across filters until the roster or time window changes.
 const membership=enabled?JSON.stringify(filtered.map(b=>b.id).sort()):'';
 const refresh=Math.floor(now/600000);
 // The worker caches only 64 raw responses. Keep finished geometry for the current
 // window here so returning to a large map doesn't download the roster again.
 const cache=useRef({key,refresh,revision,finished:new Map<string,any>()});
 useEffect(()=>{
  const previous=cache.current;
  const changed=previous.key!==key||previous.refresh!==refresh||previous.revision!==revision;
  if(changed){
   cache.current={key,refresh,revision,finished:new Map()};
   // Keep existing lines visible during an active refresh, but release stale
   // data when the overview is hidden.
   const ids=new Set(birds.map(b=>b.id));
   setHistories(h=>enabled?Object.fromEntries(Object.entries(h).filter(([id])=>ids.has(id))):{});
  }
  if(!enabled)return;
  const {finished}=cache.current;
  const remaining=filtered.filter(b=>!finished.has(b.id));
  if(!changed)setHistories(Object.fromEntries(finished));
  setFailed(false);
  setLoading(remaining.length>0);
  if(!remaining.length)return;
  let active=true;
  const controller=new AbortController();
  let pending:Record<string,any>={},flushing:Promise<void>|null=null;
  const flush=async()=>{try{await new Promise(r=>setTimeout(r,100));await mapPriority.wait(controller.signal);if(active){const batch=pending;pending={};setHistories(h=>({...h,...batch}));}}catch{}finally{flushing=null;}};
  const enqueue=(id:string,trail:any)=>{pending[id]=trail;if(!flushing)flushing=flush();};
  const start=refresh*600000-30*86400000,end=refresh*600000;
  async function prepare(batch:any[]){
   const queue=[...batch];
   async function worker(){
    while(queue.length&&active){
     const bird=queue.shift();
     try{
      const prepared=await loadRecentTrail({...bird,revision},start,end,controller.signal);
      if(!active)return;
      finished.set(bird.id,prepared);
      enqueue(bird.id,prepared);
     }catch(e:any){if(active&&e.name!=='AbortError')setFailed(true);}
    }
   }
   await Promise.all(Array.from({length:Math.min(3,queue.length)},worker));
  }
  // Overlap one network request with geometry processing. Each small group
  // can go straight to full detail without screening and drawing it twice.
  async function preload(offset:number){
   const group=remaining.slice(offset,offset+6);
   if(!group.length||!active)return [];
   try{
    const ready=await preloadRecentTrails(group.map(b=>b.id),revision,start,end,controller.signal);
    if(active&&ready.length!==group.length)setFailed(true);
    return group.filter(b=>ready.includes(b.id));
   }catch{
    if(active)setFailed(true);
    return [];
   }
  }
  void (async()=>{
   let next=preload(0);
   for(let i=0;i<remaining.length&&active;i+=6){
    const group=await next;
    if(!active)break;
    next=preload(i+6);
    await prepare(group);
   }
   await flushing;
   if(active)setLoading(false);
  })();
  return()=>{active=false;controller.abort();};
 },[enabled,key,membership,refresh,retry,revision]);

 return {histories,loading:enabled&&loading,failed:enabled&&failed,retry:()=>setRetry(v=>v+1)};
}
export default function RecentMigrationMap({recent,...props}:any){useLocale();
 const {birds}=props;const {histories,loading,failed,retry}=recent;
 useRetryOnReconnect(failed,retry);
 // Always rolling 30 days, independent of the racing calendar. Screen before clipping.
 const tracks=useMemo(()=>birds.filter((bird:any)=>histories[bird.id]).map((bird:any)=>({bird,...histories[bird.id]})),[birds,histories]);
 return <MigrationMap {...props} backgroundTracks={props.trail?.id?NO_TRACKS:tracks} backgroundStatus={loading?tr("Loading 30-day trails…"):failed?tr("Some recent trails could not load."):''} backgroundFailed={failed&&!loading} onRetryBackground={retry}/>;
}
