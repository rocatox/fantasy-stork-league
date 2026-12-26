import assert from 'node:assert/strict';

export async function checkMapKeyboard({page,birds}){
 const count=birds.length;
 const map=page.locator('.map-interaction-layer');
 const status=page.locator('.map-keyboard-status');
 const press=key=>page.keyboard.press(key);
 const focused=()=>map.evaluate(node=>document.activeElement===node);
 const open=async()=>{
  await page.goto('http://127.0.0.1:4197/?view=map');
  await map.locator('[data-bird]').first().waitFor();
  // Wait for ResizeObserver and the initial fit, not just the first SVG paint.
  await page.waitForFunction(()=>{
   const svg=document.querySelector('.map-interaction-layer');
   return svg&&Math.abs(svg.viewBox.baseVal.width-svg.getBoundingClientRect().width)<1&&
    ![...document.querySelectorAll('.maptools button')].some(b=>b.textContent==='Reset view');
  });
  await map.focus();
 };
 try{
  await page.emulateMedia({reducedMotion:'reduce'});
  for(let i=count;i<180;i++)birds.push({...birds[0],name:'Twin '+i,id:'twin-'+i});
  await open();
  assert.equal(await map.locator('[data-bird]').count(),180);
  assert.equal(await map.locator('[tabindex="0"]').count(),0);
  await press('Tab');
  assert.ok(await page.getByRole('button',{name:'Zoom in',exact:true}).evaluate(b=>b===document.activeElement));
  await press('Shift+Tab');
  assert.ok(await focused());
  await press('Enter');
  const first=await status.textContent();
  assert.ok(first.startsWith('Research Stork'),first);
  await press('ArrowRight');
  assert.notEqual(await status.textContent(),first);
  await press('ArrowLeft');
  assert.equal(await status.textContent(),first);
  await press('End');
  const last=await status.textContent();
  assert.ok(last.startsWith('Twin'),last);
  await press('ArrowLeft');
  assert.notEqual(await status.textContent(),last,'overlapping birds remain individually selectable');
  await press('Home');
  assert.equal(await status.textContent(),first);
  await press('Escape');
  assert.ok(await focused());
  assert.equal(await status.textContent(),'');
  const before=await map.getAttribute('data-camera');
  await press('ArrowRight');
  assert.notEqual(await map.getAttribute('data-camera'),before);
  for(let i=0;i<5;i++)await press('+');
  await press('Enter');
  assert.match(await status.textContent(),/No visible storks/);
  assert.ok(await focused());
  await press('Tab');
  assert.equal(await status.textContent(),'');
  birds.length=count;
  for(const dismissal of ['Escape','button']){
   await open();
   await press('Space');
   const name=await status.textContent();
   assert.ok(name.startsWith('Research Stork'),name);
   await press('Enter');
   const profile=page.locator('.profile-inline');
   await profile.waitFor();
   assert.equal(await profile.getAttribute('aria-label'),name);
   if(dismissal==='Escape')await press('Escape');
   else{
    await page.getByRole('button',{name:'Close bird profile'}).focus();
    await press('Enter');
   }
   await profile.waitFor({state:'detached'});
   assert.ok(await focused(),'keyboard dismissal returns to the map');
  }
  console.log('Map keyboard navigation passed');
 }finally{
  birds.length=count;
  await page.emulateMedia({reducedMotion:null});
 }
}
