import {keepBird,retiredStudyBird} from './bird-lifecycle.mjs';
import {archiveEntries,mergeHistoryRows} from './history-shards';
import {historyBody,historyMonths} from './history-response.mjs';
import {database,json} from './store';

const DAY=86400000;
const placeholders=(ids:string[])=>ids.map(()=>'?').join(',');

// GET /api/history/batch?bird=...&bird=...&start=...&end=...
// Only bounded map windows. Full replay and rankings use the original endpoint.
export async function GET(req:Request){
 const params=new URL(req.url).searchParams;
 const ids=params.getAll('bird'),now=Date.now();
 if(!ids.length||ids.length>6||new Set(ids).size!==ids.length||
    // Movebank identifiers include spaces and punctuation. Bind them verbatim.
    ids.some(id=>!id.trim()||id.length>128||/[\x00-\x1f\x7f]/.test(id))||
    [...params.keys()].some(k=>!['bird','start','end'].includes(k))){
  return json({error:'Invalid timeline batch'},400);
 }
 const timestamps=['start','end'].map(k=>params.getAll(k));
 if(timestamps.some(values=>values.length!==1||!/^\d{1,13}$/.test(values[0])))return json({error:'Invalid history window'},400);
 const [start,end]=timestamps.map(([v])=>Number(v));
 if(start>=end||end-start>30*DAY||end>now+DAY)return json({error:'Invalid history window'},400);

 const db=database();
 const roster=await db.prepare(`SELECT id,json_extract(payload,'$.latestValidFixUtc') AS latestValidFixUtc,
   json_extract(payload,'$.recordedDead') AS recordedDead FROM birds WHERE id IN (${placeholders(ids)})`).bind(...ids).all();
 const live=roster.results.filter((b:any)=>keepBird(b,now)).map((b:any)=>b.id);
 const results=new Map<string,string>();
 if(live.length){
  const stores=archiveEntries(),months=historyMonths(start,end);
  const where=`WHERE bird_id IN (${placeholders(live)}) AND month BETWEEN ? AND ?`;
  const read=async(store:any,sql:string)=>(await store.prepare(sql+' '+where).bind(...live,...months).all()).results;
  // Read each store once, including legacy main copies. A store failure must
  // fail the request rather than returning an apparently complete partial trail.
  const [routes,...sources]=await Promise.all([
   stores.length>2?read(db,'SELECT bird_id,month,shard FROM history_shard_routes'):[],
   ...stores.map(s=>read(s.store,`SELECT bird_id,month,CASE
    WHEN NOT json_valid(summary) THEN 'invalid'
    WHEN json_type(summary,'$.preview')='array' THEN json_extract(summary,'$.preview')
    WHEN json_type(summary,'$.preview') IS NULL OR json_type(summary,'$.preview')='null' THEN NULL
    ELSE 'invalid' END AS preview FROM history_chunks`))
  ]);
  for(const id of live){
   const matches=(row:any)=>row.bird_id===id;
   const assigned=new Map<string,string>(routes.filter(matches).map((r:any)=>[r.month,r.shard]));
   if([...assigned.values()].some(key=>!stores.some(s=>s.key===key)))throw Error('Required history shard is not configured');
   const rows=mergeHistoryRows(stores,assigned,sources.map(rows=>rows.filter(matches)));
   try{
    results.set(id,historyBody({id},rows.map(r=>r.preview)));
   }catch{
    results.set(id,JSON.stringify({id,status:503,error:'History unavailable'}));
   }
  }
 }
 const items=ids.map(id=>results.get(id)??JSON.stringify({id,status:404,error:retiredStudyBird({id})?'Study is no longer available':'Bird is no longer in the live roster'}));
 return new Response('{"birds":['+items.join(',')+']}',{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
}
