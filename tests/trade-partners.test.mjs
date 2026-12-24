import test from 'node:test';
import assert from 'node:assert/strict';
import {applyTrade,tradePartners} from '../lib/trades.mjs';
import {anonymizeLeague} from '../lib/account-deletion-policy.mjs';

test('completed flocks retain deleted seats without making them trade partners',()=>{
 const now=Date.parse('2026-12-24T12:00:00Z');
 const members=[{id:'a',name:'Alice'},{id:'b',name:'Bob'},{id:'c',name:'Deleted manager'}];
 const picks=members.map(m=>({userId:m.id,birdId:'bird-'+m.id}));
 const league={status:'ready',owner:'a',year:2027,members,picks,trades:[]};
 const after=anonymizeLeague(league,{user_id:'b',alias:'former',requested_at:now});
 assert.deepEqual(tradePartners(after,'a'),[members[2]]);
 assert.equal(after.picks[1].userId,'former');
 const propose=to=>applyTrade(after,'a','proposeTrade',{to,offer:['bird-a'],request:['bird-b']},now);
 for(const id of ['b','former'])assert.throws(()=>propose(id),/no longer available/);
 assert.equal(after.trades.length,0);
 const alone=anonymizeLeague(after,{user_id:'c',alias:'former2',requested_at:now});
 assert.deepEqual(tradePartners(alone,'a'),[]);
 assert.equal(alone.picks.length,3);
});
