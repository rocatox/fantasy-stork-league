// Run from the repository root with Node 22.13+. No credentials or external HTTP.
// Shared, isolated process fixture for race capacity and delivery recovery tests.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';


const minute=60000, day=1440, start=Date.parse('2027-03-01T00:00:00Z');
const Clock=Date;
let now=start;
globalThis.Date=class extends Clock {
  constructor(...args){super(...(args.length?args:[now]));}
  static now(){return now;}
};
const config=globalThis.simConfig={
  APP_ORIGIN:'https://storkleague.fans',SYNC_SECRET:'fixture',EMAIL_ENABLED:'true',
  EMAIL_FROM:'updates@notify.storkleague.fans',BREVO_API_KEY:'fixture',CLERK_SECRET_KEY:'fixture'
};
globalThis.fetch=()=>{throw Error('Network forbidden');};
const {outputFiles}=await build({
  entryPoints:['lib/notification-email.ts'],bundle:true,platform:'node',format:'esm',write:false,
  plugins:[{name:'fixtures',setup(b){
    b.onResolve({filter:/^(cloudflare:workers|\.\/standings)$/},a=>({path:a.path,namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='cloudflare:workers'
      ?'export const env=globalThis.simConfig':'export const addStandings=async leagues=>leagues'}));
  }}]
});
const {deliverEmail,pumpEmails,EMAIL_DAILY_CAP:cap,EMAIL_MONTHLY_CAP:rolling}=
  await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));

function database(){
  const sql=new DatabaseSync(':memory:');
  sql.function('unixepoch',()=>Math.floor(now/1000));
  sql.exec('CREATE TABLE sync_state(id TEXT PRIMARY KEY,payload TEXT);CREATE TABLE leagues(id TEXT PRIMARY KEY,state TEXT)');
  for(const migration of ['0007_notifications','0010_notification_email','0011_bug_reports','0012_bug_report_email','0013_email_digest','0018_operations','0022_email_failures'])
    sql.exec(readFileSync('drizzle/'+migration+'.sql','utf8'));
  const statements=new Map();
  function stmt(q){
    if(!statements.has(q))statements.set(q,sql.prepare(q));
    return statements.get(q);
  }
  config.DB={
    prepare(q){
      const s=stmt(q);
      const bind=(...args)=>({
        first:()=>s.get(...args),all:()=>({results:s.all(...args)}),
        run:()=>({meta:s.run(...args)})
      });
      return {...bind(),bind};
    },
    batch(items){
      sql.exec('BEGIN');
      try{const results=items.map(s=>s.run());sql.exec('COMMIT');return results;}
      catch(e){sql.exec('ROLLBACK');throw e;}
    }
  };
  return {sql,stmt};
}

export function setTime(value){now=value;}
export {minute,day,start,now,config,database,deliverEmail,pumpEmails,cap,rolling};
