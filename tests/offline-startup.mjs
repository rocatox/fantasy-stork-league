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
  if(maintenance&&pathname==='/'){res.writeHead(503);return res.end('Maintenance');}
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
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.url()===base+'/api/birds?view=summary'),
      action()
    ]);
    assert.equal(response.status(),200);
    assert.equal(await response.finished(),null);
    await app.waitFor();
  }
  const retry=page.locator('#offline-retry');
  const routes=['/','/?invite=001234','/?view=leagues&league=sample#proposal=sample:trade:1','/?view=map&bird=audit-2'];
  const firefox=browser.browserType().name()==='firefox';
  await page.goto(base+routes[1]);
  await page.getByRole('status').waitFor();
  const bodyTop=()=>page.evaluate(()=>document.body.getBoundingClientRect().top+scrollY);
  const loadingTop=await bodyTop();
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  assert.equal(redirected,1);
  await page.getByText(/retry automatically/).waitFor();
  stall=false;
  await recover(()=>page.getByRole('button',{name:'Retry',exact:true}).click());
  assert.equal(await bodyTop(),loadingTop,'Startup screen moved the document body');
  await page.setViewportSize({width:320,height:800});
  assert.equal(calls,2);
  assert.equal(new URL(page.url()).searchParams.get('invite'),'001234');
  console.log('PASS worker installation during stalled config, timeout, manual retry');
  failure=1;
  await recover(async()=>{
    await page.reload();
    await page.getByText(/retry automatically/).waitFor();
  });
  assert.equal(calls,4);
  failure=1;
  await page.reload();
  await page.getByText(/retry automatically/).waitFor();
  await ctx.setOffline(true);
  await recover(()=>ctx.setOffline(false));
  assert.equal(calls,6);
  console.log('PASS automatic configuration recovery and reconnect');
  for(const [i,route] of routes.entries()){
    const reconnect=i%2===1;
    down=true;
    if(reconnect&&!firefox)await ctx.setOffline(true);
    const response=await page.goto(base+route);
    await retry.waitFor();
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
    assert.equal(calls,before+1);
    const target=new URL(base+route),actual=new URL(page.url());
    for(const [key,value] of target.searchParams)assert.equal(actual.searchParams.get(key),value);
    assert.equal(actual.hash,target.hash);
    console.log('PASS offline route',route);
  }
  maintenance=true;await page.reload();await retry.waitFor();
  maintenance=false;await recover(()=>retry.click());
  assert.deepEqual(await page.evaluate(async()=>{
    const cache=await caches.open('stork-shell-offline-v2');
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
