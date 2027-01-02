import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import {notificationDefaults,emailNotificationEnabled,reconcileNotifications,newNotificationAccount,NOTIFICATION_CATEGORIES} from '../lib/notifications.mjs';
const sql=new DatabaseSync(':memory:');sql.exec(readFileSync('drizzle/0020_stork_notifications.sql','utf8'));sql.exec('CREATE TABLE leagues(id TEXT PRIMARY KEY,state TEXT);CREATE TABLE sync_state(id TEXT PRIMARY KEY,payload TEXT);');
for(const f of ['0004_race','0007_notifications','0010_notification_email','0013_email_digest'])sql.exec(readFileSync(`drizzle/${f}.sql`,'utf8'));
let queries=0;const db={prepare(q){queries++;const s=sql.prepare(q);const bound=(a=[])=>({run:async()=>({meta:{changes:Number(s.run(...a).changes)}}),first:async()=>s.get(...a)||null,all:async()=>({results:s.all(...a)})});return {...bound(),bind:(...a)=>bound(a)};},async batch(stmts){sql.exec('BEGIN');try{const result=[];for(const s of stmts)result.push(await s.run());sql.exec('COMMIT');return result;}catch(e){sql.exec('ROLLBACK');throw e;}}};
globalThis.emailEnv={DB:db,APP_ORIGIN:'https://storkleague.fans',EMAIL_ENABLED:'true',BREVO_API_KEY:'fixture',CLERK_SECRET_KEY:'fixture',EMAIL_FROM:'updates@notify.storkleague.fans'};
await build({entryPoints:['lib/notification-email.ts'],outfile:'.runner/email.mjs',bundle:true,platform:'node',format:'esm',plugins:[{name:'env',setup(b){b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export const env=globalThis.emailEnv',loader:'js'}));}}]});
const {deliverEmail:deliverReadyEmail,unsubscribeEmail,emailMessage,emailConfigured,pumpEmails}=await import('../.runner/email.mjs');
assert.equal(emailConfigured(globalThis.emailEnv),true);
assert.equal(emailConfigured({...globalThis.emailEnv,BREVO_API_KEY:undefined}),false);
const deliverEmail=(time=Date.now())=>deliverReadyEmail(time);
let now=Math.floor(Date.now()/1000)*1000,serial=0,mode='ok',verified=true,calls=[];globalThis.fetch=async(url,o)=>{if(url.includes('clerk.com'))return Response.json({primary_email_address_id:'primary',email_addresses:[{id:'other',email_address:'wrong@example.test',verification:{status:'verified'}},{id:'primary',email_address:'right@example.test',verification:{status:verified?'verified':'unverified'}}]});calls.push({body:o.body,key:JSON.parse(o.body).headers.idempotencyKey});if(mode==='timeout')throw Error('Simulated timeout after provider acceptance');return Response.json({messageId:'provider-id'});};
sql.function('unixepoch',()=>Math.floor(now/1000));
sql.prepare('INSERT INTO leagues VALUES(?,?)').run('l',JSON.stringify({id:'l',name:'League',year:2027,status:'lobby',members:[{id:'u'}],picks:[],trades:[]}));
const token=crypto.randomUUID()+crypto.randomUUID();let account={since:now,preferences:{...notificationDefaults,email_draft:true},events:[],raceSnapshots:{},leagueSnapshots:{},emailUnsubscribeToken:token};
const save=()=>sql.prepare('INSERT INTO notification_accounts(user_id,payload) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload,revision=revision+1').run('u',JSON.stringify(account));
const event=()=>{const e={id:'event'+(++serial),leagueId:'l',leagueName:'League',title:'The draft is open',body:'Fixture <script>bad</script>',category:'draft',createdAt:now,actionable:false,emailSuppressed:false};account.events.push(e);save();return e;};
for(const own of [false,true])for(const other of [false,true]){const p={email_race:own,email_leagueRace:other};assert.equal(emailNotificationEnabled(p,{category:'race',createdAt:now}),own||other);assert.equal(emailNotificationEnabled(p,{category:'leagueRace',createdAt:now}),other);assert.equal(emailNotificationEnabled(p,{category:'race',title:'Final results',createdAt:now}),own);}
assert.equal(emailNotificationEnabled({}, {category:'draft',createdAt:now}),false);assert.equal(emailNotificationEnabled({email_draft:true},{category:'draft',createdAt:now},{draft:now+1}),false);
event();event();queries=0;assert.equal((await deliverEmail(now)).status,'accepted');assert.ok(queries<50);assert.equal(calls.length,1);const msg=JSON.parse(calls[0].body);assert.deepEqual(msg.to,[{email:'right@example.test'}]);assert.ok(msg.htmlContent.includes('&lt;script&gt;'));assert.ok(!msg.htmlContent.includes('<script>'));assert.equal((await deliverEmail(now)).status,'accepted');assert.equal(calls.length,2);save();assert.equal((await deliverEmail(now)).status,'empty');
// Durable ambiguous-send retry uses exactly the same recipient, payload and key.
event();mode='timeout';assert.equal((await deliverEmail(now)).status,'retry-needed');const first=calls.at(-1);now+=60000;mode='ok';assert.equal((await deliverEmail(now)).status,'accepted');assert.deepEqual(calls.at(-1),first);
// Opt-out cancels queued email without changing in-app preferences.
event();const before=account.preferences.draft;assert.equal((await unsubscribeEmail(new Request('https://storkleague.fans/api/email-unsubscribe?token='+token))).status,200);assert.equal(JSON.parse(sql.prepare('SELECT payload FROM notification_accounts').get().payload).preferences.email_draft,true);await unsubscribeEmail(new Request('https://storkleague.fans/api/email-unsubscribe?token='+token,{method:'POST'}));assert.equal((await deliverEmail(now)).status,'skipped');account=JSON.parse(sql.prepare('SELECT payload FROM notification_accounts').get().payload);assert.equal(account.preferences.draft,before);assert.equal(account.preferences.email_draft,false);
account.preferences.email_draft=true;event();verified=false;assert.equal((await deliverEmail(now)).status,'no-verified-email');verified=true;
// Quota stops requests before the external call; overlapping invocations cannot double-send.
event();const day='day:'+new Date(now).toISOString().slice(0,10);sql.prepare('INSERT INTO notification_email_budget VALUES(?,270) ON CONFLICT(period) DO UPDATE SET attempts=270').run(day);const count=calls.length;assert.equal((await deliverEmail(now)).status,'free-limit');assert.equal(calls.length,count);sql.prepare('UPDATE notification_email_budget SET attempts=0').run();const overlapping=await Promise.all([deliverEmail(now),deliverEmail(now)]);assert.ok(overlapping.some(x=>x.status==='busy'));assert.ok(overlapping.some(x=>x.status==='accepted'));
// A billing period can cross a calendar-month boundary; rolling cap still applies.
event();sql.prepare('INSERT INTO notification_email_budget VALUES(?,8100) ON CONFLICT(period) DO UPDATE SET attempts=8100').run('day:'+new Date(now-2*86400000).toISOString().slice(0,10));assert.equal((await deliverEmail(now)).status,'free-limit');sql.prepare('UPDATE notification_email_budget SET attempts=0').run();await deliverEmail(now);
// Do not retry after provider's idempotency retention expires.
event();mode='timeout';await deliverEmail(now);now+=24*3600000;assert.equal((await deliverEmail(now)).status,'uncertain-expired');
console.log('PASS email: channel scopes, defaults, opt-in boundary, atomic capture, verified primary address, individual sends, escaping, duplicate prevention, stable retries, unsubscribe, free caps, lock, retry expiry.');

await build({entryPoints:['app/api/notifications/route.ts'],outfile:'.runner/email-route.mjs',bundle:true,platform:'node',format:'esm',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'fixture'}));b.onResolve({filter:/lib\/auth$/},()=>({path:'auth',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='env'?'export const env=globalThis.emailEnv':'export const getUser=async()=>globalThis.emailUser',loader:'js'}));}}]});
const {POST}=await import('../.runner/email-route.mjs');globalThis.emailUser={userId:'u'};
const testRequest=()=>new Request('https://storkleague.fans/api/notifications',{method:'POST',headers:{origin:'https://storkleague.fans','content-type':'application/json'},body:JSON.stringify({action:'testEmail'})});
mode='ok';const beforeTest=sql.prepare('SELECT count(*) n FROM notification_email_queue').get().n;assert.equal((await POST(testRequest())).status,400);assert.equal(sql.prepare('SELECT count(*) n FROM notification_email_queue').get().n,beforeTest);globalThis.emailUser=null;assert.equal((await POST(testRequest())).status,401);
console.log('PASS: retired test-email action cannot queue mail; signed-out writes rejected.');

// Generated league events -> persisted account -> SQL trigger -> production sender.
// Only Clerk and the provider HTTP boundary are mocked; no real managers receive fixtures.
now=Date.parse('2027-01-15T18:00:00Z');mode='ok';
const fixtureLeague={id:'l',name:'Fixture league',year:2027,status:'ready',owner:'u',size:1,draftCompletedBy:'v',members:[{id:'u',name:'You'},{id:'v',name:'Other manager'}],draftCompletedAt:new Date(now).toISOString(),picks:[{userId:'u',birdId:'own',pickedAt:now-1000,bird:{name:'Own bird'},replacementRequired:{reason:'inactive'}}],trades:[{id:'t',from:'u',to:'v',status:'accepted',resolvedAt:new Date(now).toISOString()}]};
const reset=()=>{sql.exec('DELETE FROM notification_email_queue;DELETE FROM notification_email_batches;DELETE FROM notification_email_budget;DELETE FROM notification_email_lock;DELETE FROM notification_accounts;DELETE FROM leagues;');sql.prepare('INSERT INTO leagues VALUES(?,?)').run('l',JSON.stringify(fixtureLeague));calls=[];};
const generate=(prefs)=>{
 let a={...newNotificationAccount(now-1000),preferences:prefs,emailUnsubscribeToken:token};
 const birds=[{birdId:'own',userId:'u',bird:{name:'Own bird'},points:0},{birdId:'other',userId:'v',bird:{name:'Other bird'},points:0}];
 const standings={status:'racing',birds,teams:[{userId:'u',rank:1,points:2}]};
 a=reconcileNotifications(a,[{...fixtureLeague,standings}],'u',now);
 const migrating=birds.map(b=>({...b,migrationStart:{confirmedAt:new Date(now).toISOString()}}));
 a=reconcileNotifications(a,[{...fixtureLeague,standings:{...standings,birds:migrating}}],'u',now);
 const arrived=migrating.map(b=>({...b,points:1,arrival:{observedAt:new Date(now).toISOString()}}));
 a=reconcileNotifications(a,[{...fixtureLeague,standings:{...standings,birds:arrived}}],'u',now);
 const corrected={...fixtureLeague,standings:{...standings,birds:arrived.map(b=>({...b,points:2}))}};
 a=reconcileNotifications(a,[corrected],'u',now);
 const count=a.events.length;a=reconcileNotifications(a,[corrected],'u',now);assert.equal(a.events.length,count,'Repeated source snapshots cannot duplicate events');
 return a;
};
// Own resolutions never enter the durable email queue, even with both channels enabled.
reset();
account=reconcileNotifications({...newNotificationAccount(now-1000),preferences:{...notificationDefaults,email_trades:true},emailUnsubscribeToken:token},[{...fixtureLeague,draftCompletedAt:null,picks:[],trades:[{id:'self',from:'v',to:'u',status:'accepted',resolvedBy:'u',resolvedAt:new Date(now).toISOString()}]}],'u',now);
account.events=account.events.filter(e=>e.category==='trades');save();assert.equal(account.events.length,0);assert.equal(sql.prepare('SELECT count(*) n FROM notification_email_queue').get().n,0);assert.equal((await deliverEmail(now)).status,'empty');assert.equal(calls.length,0);
// Unsubscribe preserves all six mixed in-app choices and exact event read/visibility states.
reset();const mixed={...notificationDefaults};NOTIFICATION_CATEGORIES.forEach(([k],i)=>{mixed[k]=i%2===0;mixed['email_'+k]=true;});account=generate(mixed);account.events[0].read=true;save();
const beforeUnsubscribe=JSON.parse(sql.prepare('SELECT payload FROM notification_accounts').get().payload);
const unsubscribeRequest=method=>new Request('https://storkleague.fans/api/email-unsubscribe?token='+token,{method});
await unsubscribeEmail(unsubscribeRequest('GET'));assert.deepEqual(JSON.parse(sql.prepare('SELECT payload FROM notification_accounts').get().payload),beforeUnsubscribe);
await unsubscribeEmail(unsubscribeRequest('POST'));await unsubscribeEmail(unsubscribeRequest('POST'));
const afterUnsubscribe=JSON.parse(sql.prepare('SELECT payload FROM notification_accounts').get().payload);
for(const [key] of NOTIFICATION_CATEGORIES){assert.equal(afterUnsubscribe.preferences[key],beforeUnsubscribe.preferences[key]);assert.equal(afterUnsubscribe.preferences['email_'+key],false);}
assert.deepEqual(afterUnsubscribe.events.map(({emailSuppressed,...e})=>e),beforeUnsubscribe.events.map(({emailSuppressed,...e})=>e));
for(let i=0;i<beforeUnsubscribe.events.length;i++)assert.ok(['skipped','empty'].includes((await deliverEmail(now)).status));assert.equal(calls.length,0);
console.log('PASS unsubscribe preserves all in-app preferences and event states.');

// Owner bug-report mail shares the real sender lock, budget and retry path.
reset();sql.exec(readFileSync('drizzle/0011_bug_reports.sql','utf8'));sql.exec(readFileSync('drizzle/0012_bug_report_email.sql','utf8'));
globalThis.emailEnv.BUG_REPORT_EMAIL='owner@example.test';
const makeReport=()=>{const id=crypto.randomUUID();sql.prepare('INSERT INTO bug_reports(id,user_id,title,area,description,created_at) VALUES(?,?,?,?,?,?)').run(id,'reporter','A <script>title</script>\r\nExtra','map','Full report <b>details</b>\n'+'x'.repeat(3900)+' END',now);return id;};
let reportId=makeReport();assert.equal((await deliverEmail(now)).status,'accepted');assert.equal(calls.length,1);
let reportMessage=JSON.parse(calls[0].body);assert.deepEqual(reportMessage.to,[{email:'owner@example.test'}]);assert.ok(reportMessage.textContent.endsWith(' END'));assert.ok(reportMessage.htmlContent.includes('&lt;b&gt;details&lt;/b&gt;'));assert.ok(!reportMessage.htmlContent.includes('<script>'));assert.ok(!/[\r\n]/.test(reportMessage.subject));assert.equal(sql.prepare('SELECT message FROM bug_report_email WHERE report_id=?').get(reportId).message,null);
assert.equal((await deliverEmail(now)).status,'empty');assert.equal(calls.length,1);
reportId=makeReport();mode='timeout';assert.equal((await deliverEmail(now)).status,'retry-needed');const reportAttempt=calls.at(-1);now+=60000;mode='ok';assert.equal((await deliverEmail(now)).status,'accepted');assert.deepEqual(calls.at(-1),reportAttempt);
// Ordinary notifications and report emails consume one combined daily allowance.
makeReport();sql.prepare('INSERT INTO notification_email_budget VALUES(?,270) ON CONFLICT(period) DO UPDATE SET attempts=270').run('day:'+new Date(now).toISOString().slice(0,10));const sentBeforeLimit=calls.length;assert.equal((await deliverEmail(now)).status,'free-limit');assert.equal(calls.length,sentBeforeLimit);
sql.prepare('UPDATE notification_email_budget SET attempts=0').run();sql.prepare('INSERT INTO notification_email_budget VALUES(?,8100) ON CONFLICT(period) DO UPDATE SET attempts=8100').run('day:'+new Date(now-86400000).toISOString().slice(0,10));assert.equal((await deliverEmail(now)).status,'free-limit');sql.prepare('UPDATE notification_email_budget SET attempts=0').run();
const reportConcurrent=await Promise.all([deliverEmail(now),deliverEmail(now)]);assert.ok(reportConcurrent.some(r=>r.status==='busy'));assert.ok(reportConcurrent.some(r=>r.status==='accepted'));
makeReport();mode='timeout';await deliverEmail(now);now+=24*3600000;assert.equal((await deliverEmail(now)).status,'uncertain-expired');
assert.ok(sql.prepare('SELECT count(*) n FROM bug_reports').get().n>0,'Report remains available even if mail fails');
console.log('PASS owner report email: atomic queue, full details, escaping, fixed recipient, shared daily/rolling budget, lease, stable retries, single delivery and retained reports.');

// Brevo cutover: individual events, no digest wait, existing settings and opt-out semantics.
reset();account={...newNotificationAccount(now-1000),preferences:{...notificationDefaults,email_draft:true},emailUnsubscribeToken:token};globalThis.emailEnv.BREVO_API_KEY='fixture';delete globalThis.emailEnv.BUG_REPORT_EMAIL;
const legacyFetch=globalThis.fetch;let brevoMode='ok';
globalThis.fetch=async(url,o)=>{
 if(!url.includes('api.brevo.com'))return legacyFetch(url,o); assert.equal(o.redirect,'manual'); assert.match(JSON.parse(o.body).headers.idempotencyKey,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
 calls.push({body:o.body,key:JSON.parse(o.body).headers.idempotencyKey});
 if(brevoMode==='timeout')throw Error('Simulated ambiguous send');
 if(brevoMode==='rate-limit')return Response.json({code:'too_many_requests'},{status:429,headers:{'retry-after':'120'}});
 if(brevoMode==='duplicate')return Response.json({code:'duplicate_parameter',message:'Email for the idempotency key has already been processed'},{status:400});
 return Response.json({messageId:'brevo-fixture'},{status:201});
};
account.preferences.email_draft=true;event();event();
assert.equal((await deliverReadyEmail(now)).status,'accepted');assert.equal(calls.length,1);
const brevoMessage=JSON.parse(calls[0].body);assert.deepEqual(brevoMessage.to,[{email:'right@example.test'}]);assert.match(brevoMessage.htmlContent,/&lt;script&gt;/);assert.ok(!brevoMessage.htmlContent.includes('<script>'));assert.match(brevoMessage.htmlContent,/Stop email notifications/);
assert.equal(sql.prepare("SELECT count(*) n FROM notification_email_queue WHERE status='pending'").get().n,1);
assert.equal((await deliverReadyEmail(now)).status,'accepted');assert.equal(calls.length,2);
save();assert.equal((await deliverReadyEmail(now)).status,'empty');assert.equal(calls.length,2);
event();brevoMode='timeout';assert.equal((await deliverReadyEmail(now)).status,'retry-needed');const ambiguous=calls.at(-1);brevoMode='duplicate';assert.equal((await deliverReadyEmail(now+60000)).status,'accepted');assert.deepEqual(calls.at(-1),ambiguous);
event();brevoMode='timeout';await deliverReadyEmail(now);const countBefore=calls.length;assert.equal((await deliverReadyEmail(now+15*60000)).status,'uncertain-expired');assert.equal(calls.length,countBefore);
brevoMode='ok';event();const prefsBefore={...account.preferences};await unsubscribeEmail(new Request('https://storkleague.fans/api/email-unsubscribe?token='+account.emailUnsubscribeToken,{method:'POST'}));
const optedOut=JSON.parse(sql.prepare('SELECT payload FROM notification_accounts WHERE user_id=?').get('u').payload);
for(const [key] of NOTIFICATION_CATEGORIES){assert.equal(optedOut.preferences[key],prefsBefore[key]);assert.equal(optedOut.preferences['email_'+key],false);}
assert.equal((await deliverReadyEmail(now)).status,'skipped');assert.equal(calls.length,countBefore);
// Legacy durable messages must never be resent through the new provider.
for(const provider of [undefined,'retired']){
 reset();account={...newNotificationAccount(now-1000),preferences:{...notificationDefaults,email_draft:true},emailUnsubscribeToken:token};event();brevoMode='timeout';await deliverReadyEmail(now);
 const row=sql.prepare("SELECT id,payload FROM notification_email_batches WHERE status='pending'").get();const payload=JSON.parse(row.payload);payload.provider=provider;sql.prepare('UPDATE notification_email_batches SET payload=? WHERE id=?').run(JSON.stringify(payload),row.id);const before=calls.length;brevoMode='ok';assert.equal((await deliverReadyEmail(now+60000)).status,'retired-provider');assert.equal(calls.length,before);
}
console.log('PASS Brevo individual sends, stable retries, unsubscribe, and retired-provider replay protection.');

// Race revisions share a manager, league and exact bird ID (including colons).
{
 const score=(rev,bird='42:tag',title='Race score updated',leagueId='l')=>({
  id:leagueId+':race:'+bird+':'+rev,leagueId,leagueName:'Fixture',title,body:'revision '+rev,
  category:'race',createdAt:now,emailSuppressed:false
 });
 const queue=(...events)=>{
  reset();brevoMode='ok';
  account={...newNotificationAccount(now-1000),preferences:{...notificationDefaults,email_race:true},emailUnsubscribeToken:token,events};
  save();
 };
 const status=e=>sql.prepare("SELECT status FROM notification_email_queue WHERE user_id='u' AND event_id=?").get(e.id).status;
 const arrival=score(1,'42:tag','Arrival confirmed'),old=score(9),latest=score(10);
 const sibling=score(2,'42:tag:extra'),other=score(3,'42:tag','Race score updated','second');
 queue(old,score(8),arrival,sibling,other,latest,{...score(11),emailSuppressed:true});
 sql.prepare('INSERT INTO leagues VALUES(?,?)').run('second',JSON.stringify({...fixtureLeague,id:'second'}));
 for(let i=0;i<7;i++)await deliverReadyEmail(now);
 assert.equal(status(old),'superseded');assert.equal(status(score(8)),'superseded');
 for(const e of [arrival,latest,sibling,other])assert.equal(status(e),'accepted');
 save();assert.equal((await deliverReadyEmail(now)).status,'empty');assert.equal(calls.length,4);
 assert.equal(sql.prepare('SELECT sum(attempts) n FROM notification_email_batches').get().n,4);
 // A batch created while the budget is exhausted has never touched the provider.
 queue(old);
 sql.prepare('INSERT INTO notification_email_budget VALUES(?,264)').run('day:'+new Date(now).toISOString().slice(0,10));
 assert.equal((await deliverReadyEmail(now)).status,'free-limit');
 account.events.push(latest);save();sql.exec('DELETE FROM notification_email_budget');
 assert.equal((await deliverReadyEmail(now)).status,'skipped');assert.equal(status(old),'superseded');
 assert.equal((await deliverReadyEmail(now)).status,'accepted');assert.equal(calls.length,1);
 assert.match(JSON.parse(calls[0].body).textContent,/revision 10/);
 // A correction arriving during Clerk lookup still prevents the stale first send.
 queue(old);
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(url,o)=>{
  if(url.includes('clerk.com')){account.events.push(latest);save();}
  return originalFetch(url,o);
 };
 try{assert.equal((await deliverReadyEmail(now)).status,'skipped');}finally{globalThis.fetch=originalFetch;}
 assert.equal(status(old),'superseded');assert.equal(calls.length,0);
 // An ambiguous first attempt may already have been delivered.
 queue(old);brevoMode='timeout';
 assert.equal((await deliverReadyEmail(now)).status,'retry-needed');
 account.events.push(latest);save();brevoMode='duplicate';
 assert.equal((await deliverReadyEmail(now+60000)).status,'accepted');
 assert.deepEqual(calls[0],calls[1]);brevoMode='ok';
 assert.equal((await deliverReadyEmail(now+60000)).status,'accepted');
 assert.notEqual(calls[2].key,calls[0].key);
 assert.equal((await deliverReadyEmail(now+60000)).status,'empty');
 console.log('PASS: race consolidation, preserved arrivals, quota holds, lookup races and immutable retries.');
}
// Run the complete category/channel matrix through the actual Brevo serialization path.
brevoMode='ok';mode='ok';
now=Date.parse('2027-01-15T18:00:00Z'); let brevoCategoryCases=0;
for(const [category] of NOTIFICATION_CATEGORIES)for(const inApp of [false,true])for(const email of [false,true]){
 reset();const prefs=Object.fromEntries(Object.keys(notificationDefaults).map(k=>[k,false]));prefs[category]=inApp;prefs['email_'+category]=email;
 account=generate(prefs);if(category==='storks')account.events.push({id:'stork:fixture',category,createdAt:now,title:'Remembering Stork',body:'Memorial',read:false,suppressed:!inApp,emailSuppressed:true});account.events=account.events.filter(e=>e.category===category);assert.ok(account.events.length);
 const originalEvents=structuredClone(account.events);save();save();const expected=email&&category!=='storks'?account.events.length:0;
 assert.equal(sql.prepare('SELECT count(*) n FROM notification_email_queue').get().n,expected);
 for(let i=0;i<expected;i++)assert.equal((await deliverReadyEmail(now)).status,'accepted');
 assert.equal(calls.length,expected);assert.equal((await deliverReadyEmail(now)).status,'empty');
 assert.ok(account.events.every(e=>e.suppressed===!inApp));assert.deepEqual(JSON.parse(sql.prepare('SELECT payload FROM notification_accounts').get().payload).events,originalEvents);
 save();assert.equal((await deliverReadyEmail(now)).status,'empty');assert.equal(calls.length,expected);
 assert.equal(new Set(calls.map(c=>c.key)).size,expected);
 for(const row of sql.prepare("SELECT count(*) n FROM notification_email_queue WHERE status='accepted' GROUP BY batch_id").all())assert.equal(row.n,1,'One event per Brevo message');
 brevoCategoryCases++;
}
for(const own of [false,true])for(const league of [false,true]){
 reset();account=generate({...notificationDefaults,email_race:own,email_leagueRace:league});account.events=account.events.filter(e=>['race','leagueRace'].includes(e.category));save();save();
 const expected=3*(Number(own||league)+Number(league));assert.equal(sql.prepare('SELECT count(*) n FROM notification_email_queue').get().n,expected);
 for(let i=0;i<expected;i++)assert.equal((await deliverReadyEmail(now)).status,'accepted');
 assert.equal((await deliverReadyEmail(now)).status,'empty');assert.equal(calls.length,expected);
 const text=calls.map(c=>JSON.parse(c.body).textContent).join('\n');assert.equal(text.split('Own Bird').length-1,3*Number(own||league));assert.equal(text.split('Other Bird').length-1,3*Number(league));
 reset();account={...newNotificationAccount(now-1000),preferences:{...notificationDefaults,email_race:own,email_leagueRace:league},emailUnsubscribeToken:token,raceSnapshots:{l:{birds:[],status:'reconciling',revision:0}}};
 // The sender rechecks the stored standings even before the outbox catches up.
 const finished={...fixtureLeague,year:2026,picks:[...fixtureLeague.picks,{userId:'v',birdId:'other'}]};
 sql.prepare('UPDATE leagues SET state=? WHERE id=?').run(JSON.stringify(finished),'l');
 const checkedAt='2026-07-05T12:00:00.000Z';
 for(const {birdId} of finished.picks)sql.prepare('INSERT OR REPLACE INTO race_results VALUES(?,?,?)').run(birdId,2026,JSON.stringify({
  birdId,year:2026,version:4,arrival:null,startedAt:checkedAt,checkedAt,changedAt:'2026-03-01T00:00:00.000Z'
 }));
 account=reconcileNotifications(account,[{...finished,standings:{status:'complete',birds:[],teams:[{userId:'u',rank:1,points:0}]}}],'u',now);
 account.events=account.events.filter(e=>e.title==='Final results');save();
 const realClock=Date.now;Date.now=()=>now;
 try{
  if(own&&league){
   brevoMode='timeout';assert.equal((await deliverReadyEmail(now)).status,'retry-needed');brevoMode='ok';now+=60000;
  }
  if(league)sql.prepare('DELETE FROM race_results WHERE bird_id=?').run('other');
  assert.equal((await deliverReadyEmail(now)).status,!own?'empty':league?'cancelled':'accepted');
  assert.equal(calls.length,Number(own));
 }finally{Date.now=realClock;sql.exec('DELETE FROM race_results');}
}
console.log(`PASS Brevo setting matrix: ${brevoCategoryCases} category/channel combinations, all four race combinations, final-result routing, one event per message, no digest delay and repeated-state deduplication.`);

// Settings changed after capture are rechecked before a Brevo delivery.
reset();account=generate({...notificationDefaults,email_race:true,email_trades:true});account.events=account.events.filter(e=>['race','trades'].includes(e.category));save();
const raceCount=account.events.filter(e=>e.category==='race').length;assert.ok(raceCount>0);account.preferences.email_trades=false;save();
for(let i=0;i<account.events.length;i++){const result=await deliverReadyEmail(now);assert.ok(['accepted','skipped','empty'].includes(result.status));}
assert.equal(calls.length,raceCount);assert.ok(calls.every(c=>!JSON.parse(c.body).subject.includes('Trade')));
// Acting managers still receive no self-action alerts through Brevo.
reset();account=reconcileNotifications({...newNotificationAccount(now-1000),preferences:{...notificationDefaults,email_trades:true},emailUnsubscribeToken:token},[{...fixtureLeague,draftCompletedAt:null,picks:[],trades:[{id:'self-brevo',from:'v',to:'u',status:'accepted',resolvedBy:'u',resolvedAt:new Date(now).toISOString()}]}],'u',now);account.events=account.events.filter(e=>e.category==='trades');save();assert.equal(account.events.length,0);assert.equal((await deliverReadyEmail(now)).status,'empty');assert.equal(calls.length,0);
console.log('PASS Brevo: queued category opt-out is rechecked; own trade action creates no email.');

// Minute scheduler + actual queue/sender integration; all external delivery remains mocked.
const actualNow=Date.now,providerFetch=globalThis.fetch;let jobCalls=0;
Date.now=()=>now;
globalThis.fetch=async(url,o)=>{
 if(url==='https://storkleague.fans/api/notification-jobs'){
  assert.equal(JSON.parse(o.body).action,'email');jobCalls++;queries=0;
  const result=await deliverReadyEmail(now);assert.ok(queries<50,`Free D1 query budget: ${queries}`);return Response.json(result);
 }
 return providerFetch(url,o);
};
const seed=()=>{reset();sql.exec("DELETE FROM sync_state WHERE id IN ('email-provider-cooldown','email-timer')");account={...newNotificationAccount(now-1000),preferences:{...notificationDefaults,email_draft:true},emailUnsubscribeToken:token};jobCalls=0;brevoMode='ok';};
try{
 // Reproduce delayed deadline delivery, including quota-held batches and
 // ambiguous retries. The provider is mocked and Date.now follows the fixture.
 const savedNow=now;
 for(const scenario of ['queued','held','attempted','hour','cutoff','unchanged']){
  seed();now=Date.parse('2027-01-15T06:00:00Z');
  const draft={id:'l',name:'Fixture',owner:'u',size:2,year:2027,status:'draft',members:fixtureLeague.members,picks:[]};
  const publish=()=>sql.prepare('UPDATE leagues SET state=? WHERE id=?').run(JSON.stringify(draft),'l');
  publish();account=newNotificationAccount(now-1);account.emailUnsubscribeToken=token;account.preferences.email_deadlines=true;
  account=reconcileNotifications(account,[draft],'u',now);save();
  if(scenario==='held'){
   sql.prepare('INSERT INTO notification_email_budget VALUES(?,264)').run('day:2027-01-15');
   assert.equal((await deliverReadyEmail(now)).status,'free-limit');
   sql.exec('DELETE FROM notification_email_budget');
  }
  if(['attempted','unchanged'].includes(scenario)){
   brevoMode='timeout';assert.equal((await deliverReadyEmail(now)).status,'retry-needed');
   assert.match(JSON.parse(calls[0].body).textContent,/Finish drafting/);
   brevoMode='ok';now+=60000;
  }
  if(scenario==='hour')now=Date.parse('2027-01-16T04:00:00Z');
  else if(scenario==='cutoff')now=Date.parse('2027-01-16T05:00:00Z');
  else if(scenario!=='unchanged'){draft.status='ready';publish();}
  const result=await deliverReadyEmail(now);
  if(scenario==='attempted'){assert.equal(result.status,'cancelled');assert.equal(calls.length,1);}
  else if(scenario==='unchanged'){assert.equal(result.status,'accepted');assert.deepEqual(calls[0],calls[1]);}
  else if(scenario==='hour'||scenario==='cutoff'){assert.equal(result.status,'skipped');assert.equal(calls.length,0);}
  else{
   assert.equal(result.status,'accepted');assert.equal(calls.length,1);
   const msg=JSON.parse(calls[0].body);
   for(const content of [msg.textContent,msg.htmlContent]){assert.match(content,/Finish trades and swaps/);assert.doesNotMatch(content,/disbanded/);}
  }
  assert.equal((await deliverReadyEmail(now)).status,'empty');
 }
 now=savedNow;
 console.log('PASS deadline email refresh, quota hold, stable retries, stale cancellation, final hour and exact cutoff.');
 // The real queue and sender must revalidate a stalled turn before mailing.
 for(const picked of [false,true]){
  seed();
  const draft={id:'l',name:'Fixture',owner:'u',size:2,year:new Date(now).getUTCFullYear()+1,
   status:'draft',members:fixtureLeague.members,picks:[],draftStartedAt:new Date(now-86400000).toISOString()};
  account=reconcileNotifications(account,[draft],'u',now);save();
  if(picked)draft.picks.push({birdId:'test',userId:'u',pickedAt:new Date(now).toISOString()});
  sql.prepare('UPDATE leagues SET state=? WHERE id=?').run(JSON.stringify(draft),'l');
  assert.equal((await deliverReadyEmail(now)).status,picked?'skipped':'accepted');
  assert.equal(calls.length,picked?0:1);
  if(!picked)assert.match(JSON.parse(calls[0].body).subject,/Draft reminder/);
  assert.equal((await deliverReadyEmail(now)).status,'empty');
 }
 seed();assert.equal((await pumpEmails(globalThis.emailEnv)).status,'idle');assert.equal(jobCalls,0);assert.equal(calls.length,0);
 for(let i=0;i<100;i++)event();
 let ticks=0;while(sql.prepare("SELECT count(*) n FROM notification_email_queue WHERE status='pending'").get().n){const before=jobCalls;await pumpEmails(globalThis.emailEnv);assert.ok(jobCalls-before<=6);ticks++;assert.ok(ticks<=17);now+=60000;}
 assert.equal(ticks,17);assert.equal(calls.length,100);assert.equal(new Set(calls.map(c=>c.key)).size,100);
 save();await pumpEmails(globalThis.emailEnv);assert.equal(calls.length,100);
 seed();event();brevoMode='timeout';assert.equal((await pumpEmails(globalThis.emailEnv)).status,'retry-needed');const first=calls[0];
 now+=30000;assert.equal((await pumpEmails(globalThis.emailEnv)).status,'idle');assert.equal(calls.length,1);
 now+=30000;brevoMode='duplicate';await pumpEmails(globalThis.emailEnv);assert.equal(calls.length,2);assert.deepEqual(calls[1],first);assert.equal(sql.prepare("SELECT status FROM notification_email_queue").get().status,'accepted');
 await pumpEmails(globalThis.emailEnv);assert.equal(calls.length,2);
 // A changed preference cancels the retry without altering its in-app choice.
 seed();event();brevoMode='timeout';await pumpEmails(globalThis.emailEnv);account.preferences.email_draft=false;save();now+=60000;brevoMode='ok';await pumpEmails(globalThis.emailEnv);assert.equal(calls.length,1);assert.equal(sql.prepare('SELECT status FROM notification_email_queue').get().status,'cancelled');assert.equal(JSON.parse(sql.prepare('SELECT payload FROM notification_accounts').get().payload).preferences.draft,notificationDefaults.draft);
 // Provider cooldown applies to fresh messages as well as the failed message.
 seed();event();event();brevoMode='rate-limit';await pumpEmails(globalThis.emailEnv);const rateKey=calls[0];now+=60000;assert.equal((await pumpEmails(globalThis.emailEnv)).status,'cooldown');assert.equal((await deliverReadyEmail(now)).status,'cooldown');assert.equal(calls.length,1);
 now+=60000;brevoMode='ok';await pumpEmails(globalThis.emailEnv);assert.equal(calls.length,3);assert.deepEqual(calls[1],rateKey);assert.equal(new Set(calls.map(c=>c.key)).size,2);
 // Overlapping pumps share the last standard attempt and leave six for operations.
 seed();event();event();sql.prepare('INSERT INTO notification_email_budget VALUES(?,263)').run('day:'+new Date(now).toISOString().slice(0,10));await Promise.all([pumpEmails(globalThis.emailEnv),pumpEmails(globalThis.emailEnv)]);assert.equal(calls.length,1);assert.equal(sql.prepare('SELECT attempts FROM notification_email_budget WHERE period=?').get('day:'+new Date(now).toISOString().slice(0,10)).attempts,264);assert.equal((await pumpEmails(globalThis.emailEnv)).status,'free-limit');
 console.log('PASS minute email pump: 100 messages/17 ticks, idle no-fetch, safe same-key timeout recovery, queued opt-out, provider cooldown, concurrent pumps and hard shared budget.');
}finally{Date.now=actualNow;globalThis.fetch=providerFetch;}
