// Local, read-only review of completed sync runs. Never run inside the sync job.
import {execFileSync} from 'node:child_process';
import {review} from './allocation-observation.mjs';

const gh=(...args)=>execFileSync('gh',args,{encoding:'utf8',timeout:30000,
 stdio:['ignore','pipe','ignore'],maxBuffer:32*1024*1024});
try{
 const runs=JSON.parse(gh('run','list','--workflow','sync.yml','--branch','main','--limit','30',
  '--json','databaseId,createdAt,displayTitle,event,conclusion,attempt,status'));
 const report=review(runs,process.argv[2],id=>gh('run','view',String(id),'--log'));
 console.log(JSON.stringify(report));
}catch{
 console.error('Unable to read completed sync metadata. Check GitHub CLI access and the selected run.');
 process.exitCode=1;
}
