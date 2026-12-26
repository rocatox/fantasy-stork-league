// Run after npm run build and npx playwright install webkit.
import {spawnSync} from 'node:child_process';
import {appendFileSync,existsSync} from 'node:fs';
import {webkit} from 'playwright';

if(!existsSync(webkit.executablePath()))throw Error('Install WebKit with npx playwright install webkit');
if(!existsSync('dist/client/app-version.json'))throw Error('Run npm run build before testing WebKit');
const suites={
  startup:'startup-bundle',
  offline:'offline-startup',
  mobile:'desktop-accessibility',
  desktop:'desktop-accessibility',
  onboarding:'new-player-walkthrough',
  arabic:'arabic-settings-invites',
  languages:'translated-leagues'
};
const requested=process.argv.slice(2);
// Do not inherit focused-run flags that skip checks in the underlying suites.
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('AUDIT_')));
const failures=[];
const summary=process.env.GITHUB_STEP_SUMMARY;
if(summary)appendFileSync(summary,'## WebKit compatibility\n\n| Suite | Result | Seconds |\n| --- | --- | ---: |\n');
for(const name of requested.length?requested:Object.keys(suites)){
  if(!Object.hasOwn(suites,name))throw Error('Unknown suite: '+name);
  console.log('WebKit starting',name);
  const start=performance.now();
  const result=spawnSync(process.execPath,['tests/'+suites[name]+'.mjs'],{
    stdio:'inherit',timeout:900000,
    env:{...env,AUDIT_BROWSER:'webkit',AUDIT_MOBILE:String(name==='mobile')}
  });
  if(result.error)console.error(result.error.message);
  if(result.status!==0)failures.push(name);
  const outcome=result.status===0?'passed':'failed';
  const seconds=((performance.now()-start)/1000).toFixed(1);
  console.log('WebKit',name,outcome,seconds+'s');
  if(summary)appendFileSync(summary,`| ${name} | ${outcome} | ${seconds} |\n`);
}
if(failures.length)throw Error('Failed WebKit suites: '+failures.join(', '));
