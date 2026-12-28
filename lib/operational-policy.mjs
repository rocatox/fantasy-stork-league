import {raceHealthCheck} from './race-health.mjs';
import {maintenanceHours,syncPolicy} from './sync-policy.mjs';
export const STUDY_IDS=["24442409","21231406","76367850","212096177","173641633","864730855","4809963363","247772625","8740141174","8739749420","8702046608","8739832651","3883692006","1176017658","8732924035","927364554","2204484313"];
export const HOUR=3600000;
export function operationalChecks(sample){
 const {now}=sample,checks=[];
 const add=(id,level,message)=>checks.push({id,level,message});
 if(sample.backup.error)add('backup','unknown','Backup verification status unavailable; inspect GitHub backup workflow access.');
 else if(!sample.backup.completedAt||now-Date.parse(sample.backup.completedAt)>30*HOUR)add('backup','critical','No verified backup workflow completed within 30 hours. Inspect backup.yml and the private Drive backup folder.');
 else add('backup','ok','A verified backup workflow completed within 30 hours.');
 if(sample.sources.error)add('sync','unknown','Study sync state could not be read.');
 else {
  const limit=(syncPolicy(now).intervalHours+1.5)*HOUR;
  const overdue=STUDY_IDS.filter(id=>{const t=Date.parse(sample.sources.values.find(s=>s.studyId===id)?.lastSuccessAt);return !Number.isFinite(t)||t>now+300000||now-t>limit;});
  add('sync',overdue.length?'critical':'ok',overdue.length?`${overdue.length} of ${STUDY_IDS.length} study imports are overdue.`:`All ${STUDY_IDS.length} study imports are current.`);
 }
 if(sample.race)checks.push(raceHealthCheck(sample.race,now));
 if(sample.history){
  if(sample.history.error)add('history','unknown','History freshness could not be read.');
  else {
   const limit=(maintenanceHours+1.5)*HOUR;
   const overdue=sample.history.values.filter(s=>{const t=Date.parse(s.cursor||s.queuedAt);return !Number.isFinite(t)||t>now+300000||now-t>limit;});
   add('history',overdue.length?'warning':'ok',overdue.length?`${overdue.length} archived birds have overdue history checks. Inspect the history queue summary in sync.yml; successful study imports do not guarantee history catch-up.`:'Archived bird history checks are current.');
  }
 }
 if(sample.statistics){
  const {error,blocked,oldest}=sample.statistics;
  if(error||(blocked&&(!Number.isFinite(oldest)||oldest>now)))add('statistics','unknown','Statistics lock deferrals could not be verified.');
  else if(blocked&&now-oldest>=1.5*HOUR)add('statistics','warning','Migration statistics have been waiting at least 90 minutes after a lock conflict. Check sync.yml for statistics-lock-deferred and STATISTICS_LOCK_PERSISTENT.');
  else add('statistics','ok','No overdue statistics lock deferrals.');
 }
 for(const [key,size] of Object.entries(sample.databases)){
  const level=!Number.isFinite(size)||size<=0?'unknown':size>=450000000?'critical':size>=400000000?'warning-expand':size>=350000000?'warning':'ok';
  add('storage:'+key,level,level==='unknown'?`${key}: database size unavailable.`:`${key}: ${(size/1000000).toFixed(1)} MB. ${size>=400000000?'Provision and verify additional free archive capacity.':size>=350000000?'Prepare archive expansion.':'Below storage warning threshold.'}`);
 }
 const e=sample.email;
 if(e.error)add('email','unknown','Email queue telemetry unavailable.');
 else {const age=e.oldest?now-e.oldest:0,level=e.pending>=500||age>=24*HOUR||e.failed>0?'critical':e.pending>=100||age>=HOUR?'warning':'ok';
  add('email',level,`${e.pending} pending player/bug-report emails.${e.pastExpiry?` ${e.pastExpiry} player messages are past the 48-hour cutoff and awaiting cleanup.`:""} Oldest age ${(age/HOUR).toFixed(1)} hours. In the last 24 hours, ${e.failed} failed or uncertain deliveries, including ${e.expired||0} expired and ${e.uncertain||0} with unconfirmed delivery. Check sender health and free-plan allowance.`);}
 const owner=e.operational;
 if(e.error||!owner)add('operational-email','unknown','Operational delivery telemetry unavailable.');
 else {
  const age=owner.oldest==null?0:Math.max(0,now-owner.oldest);
  const level=owner.failed||age>=24*HOUR?'critical':age>=HOUR?'warning':'ok';
  add('operational-email',level,`${owner.pending} pending operational emails. Oldest age ${(age/HOUR).toFixed(1)} hours. In the last 24 hours, ${owner.failed} failed or uncertain deliveries, including ${owner.expired} expired and ${owner.uncertain} with unconfirmed delivery.`);
 }
 if(sample.deletions){const d=sample.deletions,late=d.pending>0&&now-d.oldest>HOUR;add('account-deletion',d.error?'unknown':late?'critical':d.discoveryStatus==='retry-needed'?'warning':'ok',d.error?'Account cleanup status unavailable.':late?'Account cleanup has been pending for over an hour. Inspect the private deletion job ledger and Clerk configuration.':d.discoveryStatus==='retry-needed'?'Identity reconciliation could not verify the account list. Inspect Clerk configuration; no unverified identities are deleted.':'Account cleanup is current.');}
 return checks;
}
// The timer's retry allowance resets every slot. Keep the highest confirmed
// race severity until recovery, even if a daily reminder reports a lower level.
const raceSeverity=['unknown','warning','critical'];

// Require two consecutive abnormal samples; notify on escalation, daily reminder,
// or two healthy samples after an alerted incident. Unknown is not recovery.
export function alertTransition(previous,check,now){
 const old=previous||{},bad=check.level!=='ok',same=old.level===check.level;
 const state={...old,...check,checkedAt:now,abnormalSince:bad?(old.abnormalSince??now):undefined,streak:same?(old.streak||0)+1:1};
 let notice=null;
 // Inventory warnings already require distinct scans. Never delay a confirmed
 // checksum, privacy or missing-latest incident for another watchdog tick.
 const confirmed=check.id==='backup-inventory'&&['warning','critical'].includes(check.level);
 const notifyChange=check.id==='race'
  ?raceSeverity.indexOf(check.level)>raceSeverity.indexOf(old.notifiedLevel)
  :old.notifiedLevel!==check.level;
 if(bad&&(confirmed||state.streak>=2)&&(!old.alerted||notifyChange||now-(old.lastNotifiedAt||0)>=24*HOUR))notice=check;
 if(!bad&&state.streak>=2&&old.alerted)notice={...check,level:'recovered'};
 if(notice){
  state.alerted=bad;
  if(!bad||!old.alerted||notifyChange)state.notifiedLevel=check.level;
  state.lastNotifiedAt=now;
 }
 return {state,notice};
}
