import {env} from 'cloudflare:workers';
import {deletionMaintenance} from './account-deletion-state';
import {expireRaceNotificationCycle} from './race-notification-cycles';
import {cycleStandings} from './cycle-standings.mjs';
import {database} from './store';
import {standings} from './race.mjs';
import {deadlineReminder} from './deadline-reminder.mjs';
import {DAY} from './rules.mjs';
import {newNotificationAccount,reconcileNotifications} from './notifications.mjs';
import {draftWait} from './draft-wait.mjs';
import {disbandExpired} from './disband';

// One source event per invocation: <=8 recipients, comfortably below Free D1's 50-query limit.
// Source triggers commit the queue entry atomically with the league/race write.
export async function deliverNotificationEvent(now=Date.now()){
 const db=database(),token=crypto.randomUUID();
 await expireRaceNotificationCycle(db,now);
 // Empty callbacks must not acquire/delete a lock on every successful import.
 // A concurrently inserted event remains durable for another callback or timer.
 const eligibleQuery=`SELECT o.id,o.created_at,o.payload FROM notification_outbox o
   WHERE NOT EXISTS(SELECT 1 FROM race_notification_cycles c WHERE c.id=json_extract(o.payload,'$.cycleId') AND c.closed_at IS NULL)
   AND NOT EXISTS(SELECT 1 FROM notification_outbox prior WHERE prior.id<o.id AND json_extract(prior.payload,'$.league.id')=json_extract(o.payload,'$.league.id'))
   ORDER BY o.id LIMIT 1`;
 if(!await db.prepare(eligibleQuery).first())return {status:'empty'};
 const claim=await db.prepare('INSERT INTO notification_delivery_lock(id,token,expires_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at WHERE expires_at<?').bind(token,now+60000,now).run();
 if(!claim.meta.changes)return {status:'busy'};
 try{
  if(await deletionMaintenance(env))return {status:'account-cleanup'};
  const event=await db.prepare(eligibleQuery).first();
  if(!event)return {status:'empty'};
  const payload=JSON.parse(event.payload),league=payload.league;
  // A queued reminder can outlive the turn. Check current state before
  // writing the inbox, in addition to the email sender's actionability check.
  if(payload.draftReminder){
   const row=await db.prepare('SELECT state FROM leagues WHERE id=?').bind(league.id).first();
   const wait=row&&draftWait(JSON.parse(row.state),now);
   if(wait?.reminder!==payload.draftReminder||wait.manager!==payload.recipient){
    await db.prepare('DELETE FROM notification_outbox WHERE id=? AND EXISTS(SELECT 1 FROM notification_delivery_lock WHERE id=1 AND token=? AND expires_at>?)').bind(event.id,token,Date.now()).run();
    return {status:'delivered',eventId:event.id};
   }
  }
  // Replay other events at their original time, but never issue a deadline
  // warning for an elapsed window or a draft that has already finished.
  const captured=deadlineReminder(league,event.created_at);
  let deadlineSource;
  if(captured){
   const row=await db.prepare('SELECT state FROM leagues WHERE id=?').bind(league.id).first();
   const live=row&&JSON.parse(row.state);
   deadlineSource=deadlineReminder(live,now)?.tier===captured.tier?live:null;
  }
  // SQLite triggers store whole seconds. Recover the precise time from checks
  // already in this snapshot, never from later imports or the delivery clock.
  let snapshotAt=event.created_at;
  if(snapshotAt%1000===0)for(const result of payload.results||[]){
   const checked=Date.parse(result.checkedAt);
   if(checked>snapshotAt&&checked<event.created_at+1000&&checked<=now)snapshotAt=checked;
  }
  if(payload.cycleId){
   const snapshot=await db.prepare('SELECT l.payload,c.closed_at FROM race_notification_cycle_leagues l JOIN race_notification_cycles c ON c.id=l.cycle_id WHERE l.cycle_id=? AND l.league_id=?').bind(payload.cycleId,league.id).first();
   if(!snapshot)throw Error('Cycle snapshot missing; retaining notification');
   league.standings=cycleStandings(payload,JSON.parse(snapshot.payload),snapshotAt,snapshot.closed_at);
  }else league.standings=standings(league,payload.results,snapshotAt);
  for(const member of league.members){
   if(member.deleted||(payload.draftReminder&&member.id!==payload.recipient))continue;
   let saved=false;
   for(let attempt=0;attempt<2;attempt++){
    const row=await db.prepare('SELECT revision,payload FROM notification_accounts WHERE user_id=?').bind(member.id).first();
    const state=row?JSON.parse(row.payload):newNotificationAccount(event.created_at);
    if((state.sourceCursors?.[league.id]||0)>=event.id){saved=true;break;}
    const scoped={...state,events:state.events.filter((e:any)=>e.leagueId===league.id)};
    const next=reconcileNotifications(scoped,[league],member.id,event.created_at,{createDraftReminder:!!payload.draftReminder,deadlineSource});
    next.events=[...state.events.filter((e:any)=>e.leagueId!==league.id),...next.events].filter((e:any)=>e.createdAt>=now-90*DAY).sort((a:any,b:any)=>b.createdAt-a.createdAt).slice(0,200);
    next.raceSnapshots={...state.raceSnapshots,...next.raceSnapshots};
    next.sourceCursors={...state.sourceCursors,[league.id]:event.id};
    const serialized=JSON.stringify(next);
    const result=row?await db.prepare('UPDATE notification_accounts SET payload=?,revision=revision+1 WHERE user_id=? AND revision=? AND EXISTS(SELECT 1 FROM notification_delivery_lock WHERE id=1 AND token=? AND expires_at>?)').bind(serialized,member.id,row.revision,token,Date.now()).run():await db.prepare('INSERT OR IGNORE INTO notification_accounts(user_id,payload) SELECT ?,? WHERE EXISTS(SELECT 1 FROM notification_delivery_lock WHERE id=1 AND token=? AND expires_at>?)').bind(member.id,serialized,token,Date.now()).run();
    if(result.meta.changes){saved=true;break;}
   }
   if(!saved)throw Error('Notification delivery needs retry');
  }
  await db.prepare('DELETE FROM notification_outbox WHERE id=? AND EXISTS(SELECT 1 FROM notification_delivery_lock WHERE id=1 AND token=? AND expires_at>?)').bind(event.id,token,Date.now()).run();
  return {status:'delivered',eventId:event.id};
 }finally{await db.prepare('DELETE FROM notification_delivery_lock WHERE id=1 AND token=?').bind(token).run();}
}

export async function notificationTick(now=Date.now()){
 const db=database();
 await disbandExpired(now); // Persist newly inactive picks and close expired leagues/trades even with no visitors.
 const rows=await db.prepare("SELECT state,revision FROM leagues WHERE json_extract(state,'$.status') IN ('lobby','draft','ready')").all();
 const reminders=[],deadlines=[];
 for(const row of rows.results){
  const l=JSON.parse(row.state),deadline=deadlineReminder(l,now),raceEnd=Date.parse(`${l.year}-07-01T04:00:00Z`);
  const wait=draftWait(l,now);
  if(wait?.reminder){
   reminders.push({id:l.id,revision:row.revision,key:wait.reminder,recipient:wait.manager});
   continue;
  }
  let key='';
  if(deadline)deadlines.push({id:l.id,revision:row.revision,tier:deadline.tier});
  else if(l.status==='ready'&&now>=raceEnd&&now<raceEnd+90*DAY)key=`settlement:${l.id}:${Math.floor(now/900000)}`;
  if(!key)continue;
  await db.prepare("INSERT OR IGNORE INTO notification_outbox(event_key,created_at,payload) SELECT ?,?,json_object('league',json_remove(state,'$.invite'),'results',json(COALESCE((SELECT json_group_array(json(payload)) FROM race_results WHERE year=json_extract(leagues.state,'$.year') AND bird_id IN (SELECT json_extract(value,'$.birdId') FROM json_each(leagues.state,'$.picks'))),'[]'))) FROM leagues WHERE id=?").bind(key,now,l.id).run();
 }
 // The outbox key only deduplicates until the job drains. Check the durable
 // recipient snapshots too, so each window does not rewrite every inbox on
 // every 15-minute tick. League edits have their own transactional triggers.
 if(deadlines.length)await db.prepare(`WITH due AS (
  SELECT json_extract(value,'$.id') leagueId,json_extract(value,'$.revision') expected,
         json_extract(value,'$.tier') tier FROM json_each(?)
 )
 INSERT OR IGNORE INTO notification_outbox(event_key,created_at,payload)
 SELECT 'deadline:'||l.id||':'||due.tier,?,json_object('league',json_remove(l.state,'$.invite'),'results',json('[]'),'deadline',due.tier)
 FROM due JOIN leagues l ON l.id=due.leagueId AND l.revision=due.expected
 WHERE EXISTS(
  SELECT 1 FROM json_each(l.state,'$.members') m WHERE json_extract(m.value,'$.deleted') IS NOT 1 AND NOT EXISTS(
   SELECT 1 FROM notification_accounts a,json_each(a.payload,'$.leagueSnapshots') s
   WHERE a.user_id=json_extract(m.value,'$.id') AND s.key=l.id AND json_extract(s.value,'$.deadline')=due.tier
  )
 )`).bind(JSON.stringify(deadlines),now).run();
 // One statement for all stalled drafts. Parallel ticks share a unique outbox
 // key. Once delivered, the manager's snapshot prevents requeueing even if
 // their reminder is later evicted from the inbox. No league writes required.
 if(reminders.length)await db.prepare(`WITH due AS (
  SELECT json_extract(value,'$.id') leagueId,json_extract(value,'$.revision') expected,
         json_extract(value,'$.recipient') recipient,json_extract(value,'$.key') reminder
  FROM json_each(?)
 )
 INSERT OR IGNORE INTO notification_outbox(event_key,created_at,payload)
 SELECT l.id||':'||due.reminder,?,json_object('league',json_remove(l.state,'$.invite'),
         'results',json('[]'),'draftReminder',due.reminder,'recipient',due.recipient)
 FROM due JOIN leagues l ON l.id=due.leagueId AND l.revision=due.expected
 WHERE NOT EXISTS(
  SELECT 1 FROM notification_accounts a,json_each(a.payload,'$.leagueSnapshots') s
  WHERE a.user_id=due.recipient AND s.key=l.id AND json_extract(s.value,'$.draftReminder')=due.reminder
 )`).bind(JSON.stringify(reminders),now).run();
 return {status:'checked'};
}

// Separate HTTP invocations keep delivery CPU/query budgets independent from imports and timer dispatch.
export async function pumpNotifications(env:any,tick=false,limit=12){
 if(!env.SYNC_SECRET||!env.APP_ORIGIN)throw Error('Notification processor configuration missing');
 const send=async(action:string)=>{
  const r=await fetch(env.APP_ORIGIN+'/api/notification-jobs',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${env.SYNC_SECRET}`},body:JSON.stringify({action}),redirect:'manual',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('Notification processor HTTP '+r.status);
  return r.json() as Promise<any>;
 };
 const finish=async(status:string)=>{if(tick)await env.DB.prepare("INSERT INTO sync_state(id,payload) VALUES('notification-processor',?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload").bind(JSON.stringify({lastCheckedAt:new Date().toISOString(),status})).run();return {status};};
 try{
  if(tick)await send('tick');
  for(let i=0;i<limit;i++){const result=await send('deliver');if(result.status!=='delivered')return await finish(result.status);}
  return await finish('more');
 }catch(e){await finish('retry-needed');throw e;}
}
