import assert from 'node:assert/strict';
import test from 'node:test';
import {applyTrade,hasPendingExchange} from '../lib/trades.mjs';

const now=Date.parse('2026-12-15T12:00:00Z');
const offer=['a1','a2'],request=['b1','b2'];
function fixture(){
 const members=['a','b','c'].map(id=>({id}));
 const picks=members.flatMap(({id})=>[1,2,3].map(i=>({userId:id,birdId:id+i})));
 return {members,picks,year:2027,status:'ready',trades:[]};
}
function propose(league,from='a',to='b',give=offer,receive=request){
 applyTrade(league,from,'proposeTrade',{to,offer:give,request:receive},now);
}

test('pending exchanges are unique in either direction regardless of selection order',()=>{
 const league=fixture();
 propose(league);
 const before=structuredClone(league);
 for(const send of [
  ()=>propose(league),
  ()=>propose(league,'a','b',['a2','a1'],['b2','b1']),
  ()=>propose(league,'b','a',request,offer)
 ]){
  assert.throws(send,/already pending/);
  assert.deepEqual(league,before);
 }
 assert.equal(hasPendingExchange(league.trades,'a','c',offer,request),false);
 assert.equal(hasPendingExchange(league.trades,'a','b',[],request),false);

});

test('partial overlaps and counteroffers remain valid, with three outgoing slots per manager',()=>{
 const league=fixture();
 propose(league);
 propose(league,'a','b',offer,['b1']);
 propose(league,'a','b',['a1','a3'],request);
 assert.throws(()=>propose(league),/already pending/);
 assert.throws(()=>propose(league,'a','c',offer,['c1']),/three pending/);
 propose(league,'b','a',['b3'],offer);
 assert.equal(league.trades.length,4);
});

test('resolved offers do not block new proposals',()=>{
 const league=fixture();
 propose(league);
 for(const [user,action] of [['a','cancelTrade'],['b','declineTrade']]){
  applyTrade(league,user,action,{tradeId:league.trades.at(-1).id},now);
  propose(league);
 }
 applyTrade(league,'b','acceptTrade',{tradeId:league.trades.at(-1).id},now);
 assert.equal(hasPendingExchange(league.trades,'a','b',offer,request),false);
 assert.deepEqual(league.trades.map(t=>t.status),['cancelled','declined','accepted']);
});
