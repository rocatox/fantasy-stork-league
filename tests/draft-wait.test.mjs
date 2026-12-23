import test from 'node:test';
import assert from 'node:assert/strict';
import {DAY,cutoff} from '../lib/rules.mjs';
import {draftWait} from '../lib/draft-wait.mjs';
import {newNotificationAccount,reconcileNotifications} from '../lib/notifications.mjs';
import {recoverDraft} from '../lib/draft-recovery.mjs';

const now=cutoff(2027)-5*DAY,iso=t=>new Date(t).toISOString();
const draft=()=>({id:'x',year:2027,status:'draft',owner:'a',draftStartedAt:iso(now),size:3,members:[{id:'a'},{id:'b'}],picks:[]});
const events=(s,l,user,time)=>reconcileNotifications(s,[l],user,time);
const reminders=s=>s.events.filter(e=>e.title==='Draft reminder'&&e.active);

test('first turn starts at draft opening, never at league creation or a missing timestamp',()=>{
 const l=draft();
 assert.equal(draftWait(l,now+DAY-1),null);
 assert.equal(draftWait(l,now+DAY).hours,24);
 assert.equal(draftWait(l,now+DAY).manager,'a');
 for(const stamp of [undefined,'invalid',iso(now+2*DAY)])assert.equal(draftWait({...l,draftStartedAt:stamp},now+DAY),null);
 assert.equal(draftWait({...l,picks:[{userId:'a'}]},now+DAY),null);
 assert.equal(draftWait({...l,members:[{id:'a',deleted:true},{id:'b'}]},now+DAY),null);
 for(const status of ['ready','lobby','disbanded'])assert.equal(draftWait({...l,status},now+DAY),null);
});

test('each snake turn gets one reminder, including a consecutive turn, respecting preferences',()=>{
 const l=draft(),a=newNotificationAccount(now);
 l.picks.push({userId:'a',pickedAt:iso(now)});
 assert.equal(reminders(events(a,l,'a',now+DAY)).length,0);
 let b=events(a,l,'b',now);
 assert.equal(b.events.filter(e=>e.title==='Your pick').length,1);
 b=events(b,l,'b',now+DAY);
 assert.equal(reminders(b).length,1);assert.equal(reminders(b)[0].emailSuppressed,true);
 assert.equal(b.events.find(e=>e.title==='Your pick').active,false);
 const first=reminders(b)[0];first.read=true;
 b=events(b,l,'b',now+DAY+1);
 assert.deepEqual(reminders(b),[first]);
 assert.equal(reminders(events({...b,events:[]},l,'b',now+DAY+2)).length,0);
 l.picks.push({userId:'b',pickedAt:iso(now+DAY)});
 b=events(b,l,'b',now+DAY+3);
 assert.equal(reminders(b).length,0);
 b.preferences.email_draft=true;b.preferences.draft=false;
 b=events(b,l,'b',now+2*DAY);
 assert.notEqual(reminders(b)[0].id,first.id);
 assert.equal(reminders(b)[0].suppressed,true);assert.equal(reminders(b)[0].emailSuppressed,false);
 assert.equal(reminders(events(b,{...l,status:'ready'},'b',now+2*DAY)).length,0);
});

test('deadline prompts take over on the last day and the cutoff clears all actions',()=>{
 const l=draft(),end=cutoff(l.year);
 let s=events(newNotificationAccount(now),l,'a',end-DAY-1);
 assert.equal(reminders(s).length,1);
 for(const t of [end-DAY,end-3600000]){
  s=events(s,l,'a',t);
  assert.equal(reminders(s).length,0);assert.equal(s.events.filter(e=>e.category==='deadlines'&&e.active).length,1);
  assert.equal(s.events.filter(e=>e.category==='draft'&&e.actionable&&e.active).length,0);
 }
 assert.equal(draftWait(l,end),null);
 assert.equal(events(s,l,'a',end).events.filter(e=>e.actionable&&e.active).length,0);
});

test('seat recovery starts a new wait even when earlier picks are retained',()=>{
 const l=draft();l.members.splice(1,0,{id:'removed',deleted:true});
 l.picks.push({userId:'a',pickedAt:iso(now)});
 assert(recoverDraft(l,now+DAY));assert.equal(draftWait(l,now+DAY),null);
 assert.equal(draftWait(l,now+2*DAY).manager,'b');
});
