import {assignDisplayNames} from './bird-name.mjs';
import {env} from 'cloudflare:workers';
import {reviewDuplicateRings} from './roster-review.mjs';
import {keepBird} from './bird-lifecycle.mjs';
export const database=()=>{const db=(env as any).DB;if(!db)throw new Error('Database unavailable');return db;};
export async function getBirds(){const r=await database().prepare('SELECT payload FROM birds').all();const all:any[]=r.results.map((row:any)=>JSON.parse(row.payload)).filter((b:any)=>keepBird(b));return assignDisplayNames(reviewDuplicateRings(all));}
export async function getRosterFragments(includeHistory=true){
 // Avoid transferring the GPS arrays from D1 to the Worker for summary reads.
 const query=includeHistory
  ? "SELECT id,json_remove(payload,'$.history') payload,json_extract(payload,'$.history') history FROM birds"
  : "SELECT json_remove(payload,'$.history') payload FROM birds";
 const r=await database().prepare(query).all();
 const all:any[]=r.results.map((row:any)=>JSON.parse(row.payload)).filter((b:any)=>keepBird(b));
 return {birds:assignDisplayNames(reviewDuplicateRings(all)),histories:includeHistory?new Map(r.results.map((r:any)=>[r.id,r.history])):null};
}
export function json(data:any,status=200){return Response.json(data,{status,headers:{'Cache-Control':'no-store'}});}
export function safeWrite(req:Request){return req.headers.get('origin')===new URL(req.url).origin&&req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json';}
