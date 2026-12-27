// Exercise the real language handoff without contacting Clerk or signing in.
import {checkSession} from './session-continuity-ui.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import {build} from 'esbuild';
import {launchBrowser} from './launch-browser.mjs';
import {clerkFallbacks} from '../lib/clerk-fallbacks.mjs';

const origin='http://127.0.0.1:4393';
const output=await build({
  stdin:{contents:"import './src/main';import {setLanguage} from './app/locale';window.choose=setLanguage;",resolveDir:process.cwd()},
  bundle:true,format:'esm',splitting:true,outdir:'.runner/auth-language',write:false,
  define:{__CLERK_FALLBACKS__:JSON.stringify(clerkFallbacks),'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'isolated-auth',setup(b){
    b.onResolve({filter:/^@clerk\/react$/},()=>({path:'provider',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'jsx',resolveDir:process.cwd(),contents:`
      import React from 'react';
      export const UserButton=()=>null,useReverification=fn=>fn;
      const clerk={openSignIn:props=>{window.destination=props;}};
      export const useClerk=()=>clerk;
      export const useAuth=()=>({
        isLoaded:!window.pendingSession,isSignedIn:!!clerk.user,userId:clerk.user?.id,sessionId:clerk.session?.id,
        getToken:async options=>{
          if(options?.skipCache){window.verifications++;if(window.failVerification)return null;}
          return clerk.user?.id;
        }
      });
      export const useUser=()=>({user:clerk.user,isLoaded:true});
      export function ClerkProvider({localization:labels,children}){
        const [,render]=React.useReducer(n=>n+1,0);
        if(window.sessionFixture){
          window.switchUser=id=>{
            window.pendingSession=false;
            clerk.session=id?{id:'session-'+id}:null;
            clerk.user=id?{id,username:id,reload:async()=>{window.refreshes++;}}:null;
            render();
          };
          return React.cloneElement(children);
        }
        return <main lang={labels.locale} data-full={!!labels.signIn.password}>
          <label>{labels.signIn.start.title}<input /></label>
          <span>{labels.userProfile.emailAddressPage.verifyTitle}</span>
        </main>;
      }`}));
  }}]
});
const assets=new Map(output.outputFiles.map(f=>['/'+path.basename(f.path),f.text]));
const browser=await launchBrowser();
try{
  const page=await browser.newPage({locale:'en-US',serviceWorkers:'block'});
  const unexpected=[];
  let blocked=true, attempts=0;
  await page.route('**/*',route=>{
    const request=route.request(),url=new URL(request.url()),file=url.pathname;
    if(url.origin!==origin||request.method()!=='GET'){
      unexpected.push(request.url());
      return route.abort();
    }
    if(file==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/stdin.js"></script>'});
    if(file==='/api/config')return route.fulfill({json:{clerkPublishableKey:'synthetic'}});
    if(file.startsWith('/ar-SA-')){
      attempts++;
      if(blocked)return route.abort('failed');
    }
    if(assets.has(file))return route.fulfill({contentType:'text/javascript',body:assets.get(file)});
    return route.fulfill({status:404});
  });
  await page.goto(origin);
  const form=page.locator('main');
  async function check(lang,full){
    const labels=clerkFallbacks[lang];
    await page.locator('main[lang="'+labels.locale+'"][data-full="'+full+'"]').waitFor({timeout:6000});
    assert.equal(await form.locator('label').innerText(),labels.signIn.start.title);
    assert.equal(await form.locator('span').innerText(),labels.userProfile.emailAddressPage.verifyTitle);
    assert.equal(await page.locator('html').getAttribute('dir'),lang==='ar'?'rtl':'ltr');
  }
  await check('en',true);
  await page.locator('input').fill('player@example.test');
  for(const lang of ['es','de','fr','ar']){
    await page.evaluate(l=>window.choose(l),lang);
    await check(lang,lang!=='ar');
  }
  // Observe the actual retry, rather than racing a fixed delay on busy runners.
  if(attempts<2)await page.waitForEvent('requestfailed',{
    predicate:req=>new URL(req.url()).pathname.startsWith('/ar-SA-')&&attempts===2,
    timeout:10000
  });
  assert.equal(attempts,2);
  await check('ar',false);
  blocked=false;
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await check('ar',true);
  await page.evaluate(()=>window.choose('en'));
  await check('en',true);
  assert.equal(await page.locator('input').inputValue(),'player@example.test');
  assert.deepEqual(unexpected,[]);
  console.log('PASS language switches, offline fallback, recovery and preserved form');
  await checkSession(browser,origin,assets);
}finally{await browser.close();}
