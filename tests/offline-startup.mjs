// Run after npm run build. Use a fresh browser profile and loopback fixtures only.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {launchBrowser} from './launch-browser.mjs';

const root=path.resolve('dist/client');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'};
let down=false, failure=0, stall=true, calls=0, writes=0, redirected=0, maintenance=false;
const {version}=JSON.parse(fs.readFileSync(path.join(root,'app-version.json'),'utf8'));
assert.match(version,/^[a-f0-9]{20}$/);
assert.ok(html.includes(`name="app-version" content="${version}"`),'Release marker must match built HTML');
let unavailableShells=0,shellAttempts=0;
let stalledShells=[];
let release=version,checks=0,navigations=0;
let workerRevision=0;
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(req.method!=='GET'){writes++;return res.destroy();}
  if(down)return res.destroy();
  res.setHeader('Cache-Control','public, max-age=0, must-revalidate');
  if(pathname==='/app-version.json'){
    checks++;
    res.setHeader('Content-Type','application/json');
    return res.end(JSON.stringify({version:release}));
  }
  if(pathname==='/offline.html'){
    redirected++;
    res.writeHead(307,{Location:'/offline'});
    return res.end();
  }
  if(pathname==='/'){
    shellAttempts++;
    if(stalledShells.length){
      if(stalledShells.shift()==='body'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        res.write('<!doctype html><title>Incomplete</title>');
      }
      return;
    }
    if(maintenance||unavailableShells>0){
      if(unavailableShells>0)unavailableShells--;
      res.writeHead(503);
      return res.end('Maintenance');
    }
  }
  if(pathname.startsWith('/api/')){
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Type','application/json');
    if(pathname==='/api/config'){
      calls++;
      if(stall)return;
      if(failure>0){failure--;res.writeHead(503);return res.end('{}');}
      return res.end(JSON.stringify({clerkPublishableKey:null}));
    }
    return res.end(JSON.stringify({birds:[],sources:[],rankings:{},points:[],asOf:new Date().toISOString()}));
  }
  const file=path.join(root,pathname==='/'?'index.html':pathname==='/offline'?'offline.html':pathname);
  if(!file.startsWith(root+path.sep)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){
    res.writeHead(404);return res.end();
  }
  res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');
  if(pathname==='/sw.js')return res.end(fs.readFileSync(file,'utf8')+'\n// revision '+workerRevision);
  if(pathname==='/offline'&&workerRevision===1)return res.end('<html>Bad release</html>');
  if(pathname==='/'){
    navigations++;
    return res.end(html.replace(version,release));
  }
  res.end(fs.readFileSync(file));
});
const browser=await launchBrowser();
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const ctx=await browser.newContext({viewport:{width:1440,height:900},locale:'en-US'});
  const page=await ctx.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push({route:page.url(),calls,down,message:error.message}));
  page.setDefaultTimeout(13000);
  const app=page.locator('header').first();
  // The header mounts before the roster fetch. Finish that request before
  // the next simulated network cut or navigation.
  async function recover(action){
    const previous={calls,navigations,shellAttempts};
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url()===base+'/api/birds?view=summary'),
      action()
    ]).catch(async error=>{
      const state=await page.evaluate(()=>({
        online:navigator.onLine, fallback:!!document.getElementById('offline-retry'),
        language:document.documentElement.lang
      })).catch(()=>null);
      console.error('Recovery failed',{previous,calls,navigations,shellAttempts,state,errors});
      throw error;
    });
    assert.equal(response.status(),200);
    assert.equal(await response.finished(),null);
    await app.waitFor();
  }
  const translations=JSON.parse(fs.readFileSync('app/translations.json','utf8'));
  const translated=(key,lang)=>translations[key]?.[lang]||key;
  async function checkLanguage(lang){
    await page.waitForFunction(expected=>document.documentElement.lang===expected,lang);
    assert.equal(await page.locator('html').getAttribute('dir'),lang==='ar'?'rtl':'ltr');
  }
  async function choose(lang){
    await page.locator('.settings-toggle').click();
    await page.locator('.settings-row select').first().selectOption(lang);
    await checkLanguage(lang==='auto'?'en':lang);
    assert.equal(await page.evaluate(()=>localStorage.getItem('stork-startup-language')),lang);
  }
  const offlineLabels={es:'Volver a intentar',de:'Erneut versuchen',fr:'Réessayer',ar:'إعادة المحاولة',en:'Try again'};
  const retry=page.locator('#offline-retry');
  const routes=['/','/?invite=001234','/?view=leagues&league=sample#proposal=sample:trade:1','/?view=map&bird=audit-2'];
  const firefox=browser.browserType().name()==='firefox';
  // Simulate an installation with a guest preference from before the language hint.
  await page.goto(base+'/offline');
  await page.evaluate(()=>localStorage.setItem('stork-preferences:guest',JSON.stringify({language:'ar'})));
  await page.goto(base+routes[1]);
  await checkLanguage('ar');
  await page.getByText(translated('Loading…','ar'),{exact:true}).waitFor();
  await page.getByRole('status').waitFor();
  const bodyTop=()=>page.evaluate(()=>document.body.getBoundingClientRect().top+scrollY);
  const loadingTop=await bodyTop();
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  assert.equal(redirected,1);
  await page.getByText(translated('We couldn’t load the app. We’ll retry automatically.','ar'),{exact:true}).waitFor();
  stall=false;
  await recover(()=>page.getByRole('button',{name:translated('Retry','ar'),exact:true}).click());
  await checkLanguage('ar');
  assert.equal(await bodyTop(),loadingTop,'Startup screen moved the document body');
  await page.setViewportSize({width:320,height:800});
  assert.equal(calls,2);
  assert.equal(new URL(page.url()).searchParams.get('invite'),'001234');
  console.log('PASS worker installation during stalled config, timeout, manual retry');
  await choose('fr');
  failure=1;
  await recover(async()=>{
    await page.reload();
    await page.getByText(translated('We couldn’t load the app. We’ll retry automatically.','fr'),{exact:true}).waitFor();
  });
  await checkLanguage('fr');
  await choose('de');
  assert.equal(calls,4);
  failure=1;
  await page.reload();
  await page.getByText(translated('We couldn’t load the app. We’ll retry automatically.','de'),{exact:true}).waitFor();
  await ctx.setOffline(true);
  await recover(()=>ctx.setOffline(false));
  await checkLanguage('de');
  assert.equal(calls,6);
  console.log('PASS automatic configuration recovery and reconnect');
  for(const [i,route] of routes.entries()){
    const lang=['es','ar','de','fr'][i];
    await choose(lang);
    const reconnect=i%2===1;
    down=true;
    if(reconnect&&!firefox)await ctx.setOffline(true);
    const response=await page.goto(base+route);
    await retry.waitFor();
    await checkLanguage(lang);
    assert.equal(await retry.innerText(),offlineLabels[lang]);
    assert.equal(response.status(),200);
    assert.equal(page.url(),base+route);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const before=calls;
    if(reconnect){
      // Playwright Firefox restores navigator.onLine without an online event
      // across documents. The server outage above exercises real fallback
      // navigation. Start Firefox's network transition on that fallback page.
      if(firefox)await ctx.setOffline(true);
      await page.waitForFunction(()=>!navigator.onLine);
      down=false;
      await recover(()=>ctx.setOffline(false));
      assert.equal(await page.evaluate(()=>navigator.onLine),true);
    }else{
      // Connection returns at the server without an online event.
      await Promise.all([page.waitForEvent('domcontentloaded'),retry.click()]);
      await retry.waitFor();
      down=false;
      await recover(()=>retry.click());
    }
    await checkLanguage(lang);
    assert.equal(calls,before+1);
    const target=new URL(base+route),actual=new URL(page.url());
    for(const [key,value] of target.searchParams)assert.equal(actual.searchParams.get(key),value);
    assert.equal(actual.hash,target.hash);
    console.log('PASS offline route',route);
  }
  // Reproduce an online event arriving before the shell is reachable.
  // Keep this deterministic alongside the real browser transitions above.
  await choose('de');
  const startAttempts=shellAttempts,startCalls=calls;
  maintenance=true;
  await page.goto(base+routes[1]);
  await retry.waitFor();
  assert.equal(shellAttempts,startAttempts+2,'Persistent outage must stop after one retry');
  assert.equal(await retry.isEnabled(),true);
  assert.equal(calls,startCalls);
  maintenance=false;
  unavailableShells=1;
  await recover(()=>page.evaluate(()=>window.dispatchEvent(new Event('online'))));
  assert.equal(shellAttempts,startAttempts+4);
  assert.equal(calls,startCalls+1);
  assert.equal(new URL(page.url()).searchParams.get('invite'),'001234');
  await checkLanguage('de');
  assert.equal(writes,0);
  console.log('PASS bounded shell retry, delayed connectivity and preserved invitation');
  // Hang before headers, then after partial HTML. Neither request may
  // strand the user or replace the fallback with an incomplete document.
  const stalledAt=shellAttempts,initialCalls=calls;
  stalledShells=['headers','body'];
  await page.goto(base+routes[2],{timeout:20000});
  await retry.waitFor();
  assert.equal(shellAttempts,stalledAt+2);
  assert.equal(calls,initialCalls);
  assert.equal(page.url(),base+routes[2]);
  await checkLanguage('de');
  // Simulate a phone returning from suspension while the server is still down.
  maintenance=true;
  const visibility=hidden=>page.evaluate(value=>{
    Object.defineProperty(document,'hidden',{configurable:true,value});
    document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  await visibility(true);
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  assert.equal(await retry.isEnabled(),true,'Do not reload a background page');
  await Promise.all([page.waitForEvent('domcontentloaded'),visibility(false)]);
  await retry.waitFor();
  await visibility(false);
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:false})));
  assert.equal(await retry.isEnabled(),true);
  assert.equal(shellAttempts,stalledAt+4,'No automatic loop during maintenance');
  assert.equal(calls,initialCalls);
  maintenance=false;
  await visibility(true);
  await recover(()=>visibility(false));
  assert.equal(new URL(page.url()).hash,'#proposal=sample:trade:1');
  assert.equal(calls,initialCalls+1);
  await checkLanguage('de');
  // A back/forward cache restore can arrive without a visibility transition.
  maintenance=true;
  await page.goto(base+routes[1]);
  await retry.waitFor();
  maintenance=false;
  await recover(()=>page.evaluate(()=>{
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
    window.dispatchEvent(new Event('online'));
  }));
  assert.equal(shellAttempts,stalledAt+8,'Coalesce overlapping resume signals');
  assert.equal(new URL(page.url()).searchParams.get('invite'),'001234');
  assert.equal(writes,0);
  console.log('PASS stalled headers/body, background suppression, foreground and restored-page recovery');
  // "Automatic" must follow browser changes, including when the fallback is already open.
  await choose('auto');
  maintenance=true;await page.reload();await retry.waitFor();
  // A suspended offline page can return after preferences change in another tab.
  await page.evaluate(()=>{
    localStorage.setItem('stork-startup-language','ar');
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('languagechange'));
  });
  await checkLanguage('ar');
  assert.equal(await retry.innerText(),offlineLabels.ar);
  await page.evaluate(()=>{
    localStorage.setItem('stork-startup-language','auto');
    window.dispatchEvent(new Event('storage'));
  });
  await checkLanguage('en');
  for(const [languages,lang] of [[['it','ar-EG'],'ar'],[['fr_CA'],'fr'],[['ja'],'en']]){
    await page.evaluate(tags=>{
      Object.defineProperty(navigator,'languages',{configurable:true,value:tags});
      window.dispatchEvent(new Event('languagechange'));
    },languages);
    await checkLanguage(lang);
    assert.equal(await retry.innerText(),offlineLabels[lang]);
  }
  maintenance=false;await recover(()=>retry.click());
  await checkLanguage('en');
  assert.deepEqual(await page.evaluate(async()=>{
    const cache=await caches.open('stork-shell-offline-v3');
    return (await cache.keys()).map(r=>new URL(r.url).pathname);
  }),['/offline.html']);
  assert.equal(writes,0);
  console.log('PASS temporary outage, fallback-only cache and zero writes');
  const reload=page.getByRole('button',{name:'Reload app',exact:true});
  const later=page.getByRole('button',{name:'Later',exact:true});
  const before=navigations,route=page.url();
  assert.equal(await reload.count(),0);
  // A failed worker replacement must leave both the active worker and its
  // validated offline page intact. A successful replacement must not reload.
  const replaceWorker=async revision=>{
    workerRevision=revision;
    return page.evaluate(async()=>{
      const sw=navigator.serviceWorker,previous=sw.controller;
      const registration=await sw.ready;
      const outcome=new Promise((resolve,reject)=>{
        setTimeout(()=>reject(Error('Worker replacement timed out')),10000);
        sw.addEventListener('controllerchange',()=>resolve('activated'),{once:true});
        registration.addEventListener('updatefound',()=>{
          const installing=registration.installing;
          installing.addEventListener('statechange',()=>{
            if(installing.state==='redundant'&&previous===sw.controller)resolve('rejected');
          });
        },{once:true});
      });
      await registration.update();
      return outcome;
    });
  };
  assert.equal(await replaceWorker(1),'rejected');
  assert.ok(await page.evaluate(async()=>(await (await caches.match('/offline.html')).text()).includes('id="offline-retry"')));
  assert.equal(await replaceWorker(2),'activated');
  assert.equal(navigations,before);
  assert.equal(await reload.count(),0);
  console.log('PASS failed and successful worker replacements without reload or fallback loss');
  release='1'.repeat(20);
  await ctx.setOffline(true);
  await page.locator('#root > .connection-notice').waitFor();
  await ctx.setOffline(false);
  await reload.waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await later.click();
  await reload.waitFor({state:'detached'});
  const count=checks;
  const probe=async()=>{
    const response=page.waitForResponse(r=>r.url()===base+'/app-version.json');
    await page.evaluate(()=>window.dispatchEvent(new Event('vite:preloadError')));
    const marker=await response;
    assert.equal(marker.status(),200);
    assert.deepEqual(await marker.json(),{version:release});
    // Let the client consume the marker and render before checking dismissal
    // or starting a second probe that could coalesce with the first.
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  };
  await probe();
  assert.equal(checks,count+1);
  assert.equal(await reload.count(),0);
  release='2'.repeat(20);
  await probe();
  await reload.waitFor();
  assert.equal(navigations,before);
  await recover(()=>Promise.all([page.waitForEvent('domcontentloaded'),reload.click()]));
  assert.equal(page.url(),route);
  assert.equal(navigations,before+1);
  assert.equal(await page.locator('meta[name="app-version"]').getAttribute('content'),release);
  await probe();
  assert.equal(await reload.count(),0);
  assert.equal(navigations,before+1);
  assert.equal(writes,0);
  assert.deepEqual(errors,[]);
  console.log('PASS new release on reconnect, later, replacement release, one explicit reload preserving route, zero writes');
}finally{
  await browser.close();server.closeAllConnections();server.close();
}
