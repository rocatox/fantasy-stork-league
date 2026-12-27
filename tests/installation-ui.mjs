import assert from 'node:assert/strict';

export async function checkInstallation(browser,origin,translations){
 const page=await browser.newPage({viewport:{width:320,height:840},serviceWorkers:'block',locale:'en-US'});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin||req.method()!=='GET'){errors.push(url.pathname);return route.abort();}
  if(url.pathname==='/api/birds')return route.fulfill({json:{birds:[],sources:[],asOf:new Date().toISOString()}});
  return route.continue();
 });
 await page.addInitScript(()=>{
  const device=new URLSearchParams(location.search).get('device');
  Object.defineProperties(navigator,{
   userAgent:{value:device==='iPad'||device==='Mac'?'Macintosh Safari':device},
   maxTouchPoints:{value:device==='iPad'?5:0},
   standalone:{value:device==='standalone'}
  });
  const match=window.matchMedia.bind(window);
  window.matchMedia=q=>device==='installed'&&q.includes('display-mode: standalone')?match('all'):match(q);
 });
 const card=page.locator('.install-app');
 const visit=async device=>{
  await page.goto(origin+'/?view=settings&device='+device);
  await page.locator('.settings-title').waitFor();
 };
 for(const device of ['standalone','installed']){
  await visit(device);
  assert.equal(await card.count(),0);
 }
 for(const [device,label,keyword] of [['iPhone','iPhone · Safari','Open as Web App'],['iPad','iPad · Safari','Open as Web App'],['Mac','Mac · Safari','Add to Dock'],['Desktop','Chrome','Install page as app'],['Android','Android · Chrome','Install and create shortcut']]){
  await visit(device);
  assert.equal(await card.locator('bdi').innerText(),label);
  assert.equal(await card.evaluate(e=>e.open),false);
  await card.locator('summary').click();
  const steps=await card.locator('li').allTextContents();
  assert.ok(steps.join(' ').includes(keyword));
  for(const lang of ['de','es','fr','ar','en']){
   await page.locator('.settings-row select').first().selectOption(lang);
   await page.waitForFunction(value=>document.documentElement.lang===value,lang);
   assert.deepEqual(await card.locator('li').allTextContents(),steps.map(text=>lang==='en'?text:translations[text][lang]));
   const rules=await page.locator('.settings-rules').boundingBox(),close=await page.locator('.settings-close').boundingBox();
   const gap=lang==='ar'?rules.x-close.x-close.width:close.x-rules.x-rules.width;
   assert.ok(gap>=6&&gap<=18&&Math.abs(rules.y+rules.height/2-close.y-close.height/2)<2);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
 }
 const offer=()=>page.evaluate(()=>{
  const event=new Event('beforeinstallprompt',{cancelable:true});
  event.prompt=async()=>{window.prompts=(window.prompts||0)+1;return {outcome:'dismissed'};};
  window.dispatchEvent(event);
  return event.defaultPrevented;
 });
 const install=card.locator('button');
 await page.getByRole('button',{name:'How to play',exact:true}).click();
 await page.locator('.rules-back').waitFor();
 assert.ok(await offer());
 await page.locator('.rules-back').click();
 await card.locator('summary').click();
 assert.equal(await page.evaluate(()=>window.prompts||0),0);
 await install.click();
 assert.equal(await page.evaluate(()=>window.prompts),1);
 assert.equal(await install.count(),0);
 assert.ok(await card.locator('ol').isVisible());
 await offer();
 await install.waitFor();
 await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));
 await card.waitFor({state:'detached'});
 assert.deepEqual(errors,[]);
 await page.close();
 console.log('PASS device guides, five languages, RTL, close alignment, prompt lifecycle and installed mode');
}
