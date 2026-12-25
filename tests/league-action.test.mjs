import test from 'node:test';
import assert from 'node:assert/strict';
import {submitLeagueAction} from '../lib/league-action.mjs';

const token=async()=> 'fixture';
async function once(reply,action='pick'){
 const calls=[];
 const result=await submitLeagueAction(token,{action,id:'example'},async(url,request)=>{
  calls.push([url,request.method,JSON.parse(request.body)]);
  return reply(request);
 });
 assert.deepEqual(calls,[['/api/leagues','POST',{action,id:'example'}]]);
 return result;
}

test('lost responses, partial success and gateway errors require a read, never replay',async()=>{
 for(const reply of [
  ()=>{throw new TypeError('Failed to fetch')},
  ()=>new Response('{"league":'),
  ()=>Response.json({}),
  ()=>new Response(null,{status:204}),
  ...[408,500,502,503,504].map(status=>()=>Response.json({error:'Unavailable'},{status}))
 ])assert.equal(await once(reply),null);
});

test('timeout while receiving a league response is also uncertain',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const result=await once(({signal})=>new Response(new ReadableStream({
  start(controller){
   signal.addEventListener('abort',()=>controller.error(signal.reason));
   queueMicrotask(()=>t.mock.timers.tick(20001));
  }
 })));
 assert.equal(result,null);
});

test('confirmed results and definite rejections stay distinct from interrupted writes',async()=>{
 for(const status of [400,401,403,404,409,429]){
  const result=await once(()=>Response.json({error:'Rejected'},{status}));
  assert.equal(result.response.status,status);
  assert.equal(result.data.error,'Rejected');
 }
 assert.equal((await once(()=>Response.json({league:{id:'example'}}))).data.league.id,'example');
 assert.equal((await once(()=>Response.json({left:true}),'leave')).data.left,true);
 let calls=0;
 await assert.rejects(submitLeagueAction(async()=>null,{action:'join'},()=>calls++),/not ready/);
 assert.equal(calls,0);
});
