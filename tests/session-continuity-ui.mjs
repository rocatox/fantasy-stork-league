import assert from 'node:assert/strict';

export async function checkSession(browser,origin,assets){
 const page=await browser.newPage({viewport:{width:390,height:844},locale:'en-US',serviceWorkers:'block'});
 page.setDefaultTimeout(10000);
 const errors=[],unexpected=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.addInitScript(()=>{
  window.sessionFixture=true;
  window.pendingSession=location.search==='?view=leagues&invite=001234';
  window.verifications=window.refreshes=0;
 });
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname;
  if(url.origin!==origin||req.method()!=='GET'){
   unexpected.push(req.method()+' '+path);
   return route.abort();
  }
  if(path==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/stdin.js"></script>'});
  if(assets.has(path))return route.fulfill({contentType:'text/javascript',body:assets.get(path)});
  if(path==='/api/config')return route.fulfill({json:{clerkPublishableKey:'synthetic'}});
  if(path==='/api/birds')return route.fulfill({json:{birds:[],sources:[],asOf:new Date().toISOString()}});
  if(path==='/api/leagues'){
   const userId=req.headers().authorization?.split(' ')[1];
   return route.fulfill({json:{signedIn:true,userId,leagues:[
    {id:userId,name:userId+' flock',owner:userId,year:2099,status:'lobby',members:[{id:userId,name:userId}],picks:[],trades:[]}
   ]}});
  }
  if(path==='/api/lists')return route.fulfill({json:{lists:[]}});
  if(path==='/api/notifications')return route.fulfill({json:{items:[],unread:0,preferences:{}}});
  return route.fulfill({status:404});
 });
 await page.goto(origin+'/?invite=001234&redirect_url=https://example.invalid/#access_token=ignore');
 const signIn=page.locator('header .primary').first();
 await signIn.click();
 const target=await page.evaluate(()=>window.destination);
 assert.equal(target.forceRedirectUrl,'/?view=leagues&invite=001234');
 assert.equal(target.signUpForceRedirectUrl,target.forceRedirectUrl);
 await page.goto(origin+target.forceRedirectUrl);
 const reload=page.getByRole('button',{name:'Reload app',exact:true});
 await reload.waitFor({timeout:22000});
 assert.equal(await signIn.count(),0);
 assert.equal(page.url(),origin+target.forceRedirectUrl);
 await page.evaluate(()=>window.switchUser('Alice'));
 await reload.waitFor({state:'detached'});
 const code=page.getByLabel('Invite code',{exact:true});
 await code.waitFor();
 assert.equal(await code.inputValue(),'001234');
 await page.getByText('Alice flock',{exact:true}).waitFor();
 await code.fill('001235');
 await page.evaluate(()=>{
  window.failVerification=true;
  window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
  window.dispatchEvent(new Event('focus'));
 });
 const retry=page.locator('.connection-notice').getByRole('button',{name:'Retry',exact:true});
 await retry.waitFor();
 assert.equal(await page.evaluate(()=>window.verifications),2);
 assert.equal(await code.inputValue(),'001235');
 await page.evaluate(()=>{window.failVerification=false;});
 await retry.click();
 await retry.waitFor({state:'detached'});
 await page.waitForFunction(()=>window.refreshes===1);
 assert.equal(await code.inputValue(),'001235');
 await page.evaluate(()=>window.switchUser('Bob'));
 await page.getByText('Bob flock',{exact:true}).waitFor();
 assert.equal(await page.getByText('Alice flock',{exact:true}).count(),0);
 assert.equal(await code.inputValue(),'001234');
 await page.evaluate(()=>window.switchUser(null));
 await signIn.waitFor();
 assert.equal(await page.locator('.league-chip').count(),0);
 await page.locator('.settings-toggle').click();
 await signIn.click();
 assert.equal(await page.evaluate(()=>window.destination.forceRedirectUrl),'/?view=settings');
 assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
 await page.close();
 console.log('PASS sign-in return, session recovery, account switch and zero writes');
}
