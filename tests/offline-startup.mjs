// Run after npm run build. Use a fresh browser profile and loopback fixtures only.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {chromium,firefox} from 'playwright';

const root=path.resolve('dist/client');
assert.ok(fs.existsSync(path.join(root,'index.html')),'Build the client first');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'};
let down=false, failure=0, stall=true, calls=0, writes=0, redirected=0, maintenance=false;
const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(req.method!=='GET'){writes++;return res.destroy();}
  if(down)return res.destroy();
  res.setHeader('Cache-Control','public, max-age=0, must-revalidate');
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
  res.end(fs.readFileSync(file));
});
const browser=await (process.env.AUDIT_BROWSER==='firefox'?firefox.launch():chromium.launch(
  process.platform==='win32'&&process.env.AUDIT_BROWSER!=='chromium'?{channel:'msedge'}:{}
));
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const ctx=await browser.newContext({viewport:{width:320,height:800},locale:'en-US'});
  const page=await ctx.newPage();
  page.setDefaultTimeout(13000);
  const app=page.locator('header').first();
  const retry=page.locator('#offline-retry');
  const routes=['/','/?invite=001234','/?view=leagues&league=sample#proposal=sample:trade:1','/?view=map&bird=audit-2'];
  await page.goto(base+routes[1]);
  await page.getByRole('status').waitFor();
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  assert.equal(redirected,1);
  await page.getByText(/retry automatically/).waitFor();
  stall=false;
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await app.waitFor();
  assert.equal(calls,2);
  assert.equal(new URL(page.url()).searchParams.get('invite'),'001234');
  console.log('PASS worker installation during stalled config, timeout, manual retry');
  failure=1;
  await page.reload();
  await page.getByText(/retry automatically/).waitFor();
  await app.waitFor();
  assert.equal(calls,4);
  failure=1;
  await page.reload();
  await page.getByText(/retry automatically/).waitFor();
  await ctx.setOffline(true);
  await ctx.setOffline(false);
  await app.waitFor();
  assert.equal(calls,6);
  console.log('PASS automatic configuration recovery and reconnect');
  for(const [i,route] of routes.entries()){
    down=true;
    if(i%2)await ctx.setOffline(true);
    const response=await page.goto(base+route);
    await retry.waitFor();
    assert.equal(response.status(),200);
    assert.equal(page.url(),base+route);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const before=calls;
    if(i%2){
      down=false;
      await ctx.setOffline(false);
    }else{
      // Connection returns at the server without an online event.
      await retry.click();
      await retry.waitFor();
      down=false;
      await retry.click();
    }
    await app.waitFor();
    assert.equal(calls,before+1);
    const target=new URL(base+route),actual=new URL(page.url());
    for(const [key,value] of target.searchParams)assert.equal(actual.searchParams.get(key),value);
    assert.equal(actual.hash,target.hash);
    console.log('PASS offline route',route);
  }
  maintenance=true;await page.reload();await retry.waitFor();
  maintenance=false;await retry.click();await app.waitFor();
  assert.deepEqual(await page.evaluate(async()=>{
    const cache=await caches.open('stork-shell-offline-v2');
    return (await cache.keys()).map(r=>new URL(r.url).pathname);
  }),['/offline.html']);
  assert.equal(writes,0);
  console.log('PASS temporary outage, fallback-only cache and zero writes');
}finally{
  await browser.close();server.closeAllConnections();server.close();
}
