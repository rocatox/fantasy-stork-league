import test from 'node:test';
import assert from 'node:assert/strict';
import {watchSeasonClock} from '../lib/season-clock.mjs';
import {entryOpen,membershipYear} from '../lib/league-membership.mjs';
import {cutoff,DAY} from '../lib/rules.mjs';
import {deadlineReminder} from '../lib/deadline-reminder.mjs';
import {shouldDisband} from '../lib/sync-policy.mjs';

test('a visible clock follows exact Eastern boundaries, tab restoration and late timers without network reads',()=>{
 const doc=new EventTarget(),win=new EventTarget(),pending=new Map(),seen=[];
 let t=cutoff(2027)-2134;
 doc.visibilityState='visible';
 const stop=watchSeasonClock(time=>seen.push(time),{doc,win,now:()=>t,setTimer:(fn,delay)=>{pending.set(fn,delay);return fn;},clearTimer:fn=>pending.delete(fn)});
 const advance=ms=>{t+=ms;assert.equal(pending.size,1);pending.keys().next().value();};
 assert.equal([...pending.values()][0],2134);
 assert(entryOpen(seen.at(-1)));advance(2134);assert(!entryOpen(seen.at(-1)));
 assert(shouldDisband({status:'draft',year:2027},seen.at(-1)));
 advance(91500);assert.deepEqual([...pending.values()],[28500]);
 doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));assert.equal(pending.size,0);
 t=Date.parse('2027-07-01T03:59:59.999Z');
 win.dispatchEvent(new Event('focus'));assert.equal(pending.size,0);
 doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));
 assert.equal(seen.at(-1),t);assert.equal([...pending.values()][0],1);
 t++;win.dispatchEvent(new Event('pageshow'));assert(entryOpen(seen.at(-1)));assert.equal(membershipYear(seen.at(-1)),2028);
 t+=5000;win.dispatchEvent(new Event('focus'));assert.equal(seen.at(-1),t);assert.equal(pending.size,1);
 stop();for(const name of ['focus','pageshow'])win.dispatchEvent(new Event(name));
 doc.dispatchEvent(new Event('visibilitychange'));assert.equal(pending.size,0);
});

test('one deadline tier at a time, with phase-specific guidance and no grace period',()=>{
 const end=cutoff(2027);
 for(const status of ['lobby','draft','ready']){
  const l={year:2027,status};
  assert.equal(deadlineReminder(l,end-DAY-1),null);
  for(const [left,tier] of [[DAY,'24h'],[3600001,'24h'],[3600000,'1h'],[1,'1h']]){
   const current=deadlineReminder(l,end-left);
   assert.equal(current.tier,tier);
   assert.match(current.body,status==='ready'?/trades and swaps/:/Finish drafting/);
  }
  assert.equal(deadlineReminder(l,end),null);
 }
 for(const status of ['disbanded','abandoned'])assert.equal(deadlineReminder({year:2027,status},end-1),null);
});
