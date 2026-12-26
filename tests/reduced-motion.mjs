import assert from 'node:assert/strict';

export async function checkMotion(page){
 const visit=view=>page.goto('http://127.0.0.1:4197/?view='+view);
 const resolved=value=>page.waitForFunction(v=>document.documentElement.dataset.reducedMotion===String(v),value);
 const select=async(value,reduced)=>{
  await visit('settings');
  await page.getByLabel('Motion preference').selectOption(value);
  await resolved(reduced);
 };
 const map=page.locator('.map-interaction-layer');
 const camera=()=>map.getAttribute('data-camera');
 const sameCamera=(a,b)=>a.split(' ').every((v,i)=>Math.abs(Number(v)-Number(b.split(' ')[i]))<1e-9);
 const button=name=>page.getByRole('button',{name,exact:true});
 const frames=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))));
 // Probe transient UI styles without racing the fixture's history response.
 async function styles(reduced){
  const actual=await page.evaluate(()=>{
   const probe=document.createElement('div');
   probe.innerHTML='<span class="replay-spinner"></span><span class="message-countdown"></span><button class="league-chip"></button>';
   document.body.append(probe);
   const [spinner,countdown,chip]=[...probe.children].map(e=>getComputedStyle(e));
   const values=[spinner.animationName,countdown.display==='none',chip.transitionDuration.split(',').some(t=>parseFloat(t)>0)];
   probe.remove();
   return values;
  });
  assert.deepEqual(actual,reduced?['none',true,false]:['replay-loading',false,true]);
 }
 const viewport=page.viewportSize();
 await visit('settings');
 const key='stork-preferences:audit-alice';
 const saved=await page.evaluate(k=>localStorage.getItem(k),key);
 try{
  await page.emulateMedia({reducedMotion:'reduce'});
  await select('full',false);
  await visit('map');
  await map.waitFor();
  await resolved(false);
  await styles(false);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await select('reduce',true);
  await page.setViewportSize({width:390,height:844});
  await visit('map');
  await map.locator('[data-bird]').first().waitFor();
  await resolved(true);
  await styles(true);
  await page.evaluate(()=>{
   window.reveals=[];
   const original=Element.prototype.scrollIntoView;
   Element.prototype.scrollIntoView=function(options){
    window.reveals.push(options?.behavior);
    return original.call(this,options);
   };
  });
  await page.locator('.birdrow').first().click();
  const slider=page.getByRole('slider',{name:'Migration timeline'});
  await slider.waitFor();
  assert.ok(await page.evaluate(()=>window.reveals.includes('instant')&&!window.reveals.includes('smooth')));
  await button('Follow bird').click();
  await frames();
  const end=await camera();
  await slider.press('Home');
  await frames();
  assert.notEqual(await camera(),end);
  const start=await camera();
  await frames();
  assert.equal(await camera(),start);
  await button('Play migration playback').click();
  await button('Pause migration playback').click();

  await page.setViewportSize(viewport);
  await select('system',false);
  await visit('map');
  await map.locator('[data-bird]').first().waitFor();
  await page.waitForFunction(()=>![...document.querySelectorAll('.maptools button')].some(b=>b.textContent==='Reset view'));
  await frames();
  const original=await camera();
  await button('Zoom in').click();
  const zoomed=await camera();
  assert.notEqual(zoomed,original);
  await button('Reset view').click();
  await page.waitForFunction(z=>document.querySelector('.map-interaction-layer').dataset.camera!==z,zoomed);
  await page.emulateMedia({reducedMotion:'reduce'});
  await resolved(true);
  await frames();
  assert.ok(sameCamera(await camera(),original),'finish the in-flight reset');
  await styles(true);
  await button('Zoom in').click();
  await button('Reset view').click();
  await frames();
  assert.ok(sameCamera(await camera(),original),'reset immediately with reduced motion');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await resolved(false);
  await styles(false);
  console.log('Motion overrides, live map reset, mobile follow and playback passed');
 }finally{
  await page.evaluate(([k,v])=>v===null?localStorage.removeItem(k):localStorage.setItem(k,v),[key,saved]);
  await page.setViewportSize(viewport);
  await page.emulateMedia({reducedMotion:null});
 }
}
