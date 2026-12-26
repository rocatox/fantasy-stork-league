import assert from 'node:assert/strict';

// Sample the actual rendered colors rather than comparing CSS tokens.
// These controls sit on opaque, solid surfaces. Skip transparent ancestors.
async function checkControl(locator,{field=false,inset=false,focus=true}={}){
 if(focus)await locator.focus();
 const colors=await locator.evaluate(el=>{
  function surface(node){
   for(let n=node;n;n=n.parentElement){
    const bg=getComputedStyle(n).backgroundColor;
    if(bg.startsWith('rgb('))return bg;
   }
   throw Error('No opaque background for '+el.outerHTML.slice(0,90));
  }
  const s=getComputedStyle(el);
  return {inside:surface(el),outside:surface(el.parentElement),edge:s.borderTopColor,
   border:parseFloat(s.borderTopWidth),ring:s.outlineColor,width:parseFloat(s.outlineWidth),
   offset:parseFloat(s.outlineOffset),style:s.outlineStyle};
 });
 const luminance=rgb=>rgb.match(/[0-9.]+/g).map(Number).map(v=>v/255)
  .map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
  .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
 function contrast(fg,bg){
  assert.match(fg,/^rgb\(/);
  const a=luminance(fg),b=luminance(bg);
  const ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  assert.ok(ratio>=3,locator+' '+fg+' on '+bg+' measured '+ratio.toFixed(2));
 }
 if(field){
  assert.ok(colors.border>=1);
  contrast(colors.edge,colors.inside);
  contrast(colors.edge,colors.outside);
 }
 assert.notEqual(colors.style,'none',String(locator));
 assert.ok(colors.width>=2,String(locator));
 if(inset)assert.ok(colors.offset<=-colors.width,'Clipped outline on '+locator);
 contrast(colors.ring,colors.offset<0?colors.inside:colors.outside);
}

export async function checkContrast(page){
 const viewport=page.viewportSize();
 const visit=async(view,selector)=>{
  await page.goto('http://127.0.0.1:4197/?view='+view);
  await page.locator(selector).first().waitFor();
  await page.keyboard.press('Tab');
 };
 const first=selector=>page.locator(selector).first();
 try{
  for(const colorScheme of ['light','dark']){
   await page.emulateMedia({colorScheme,forcedColors:'none'});
   await visit('birds','.scout-summary');
   await page.waitForFunction(theme=>document.documentElement.dataset.theme===theme,colorScheme);
   await checkControl(first('.notification-bell'));
   await checkControl(first('.toolbar input'),{field:true});
   for(const trigger of await page.locator('.toolbar .list-filter-trigger').all())await checkControl(trigger,{field:true});
   await first('.availability-filter').press('Enter');
   await checkControl(first('[role=menuitemcheckbox]'),{focus:false,inset:true});
   await page.keyboard.press('Escape');
   await first('.starred-filter input').focus();
   await checkControl(first('.starred-filter'),{focus:false,inset:true});
   await checkControl(first('.scout-summary'),{inset:true});
   await page.setViewportSize({width:320,height:800});
   await checkControl(first('.scout-favorite'),{inset:true});
   await checkControl(first('.toolbar input'),{field:true});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.setViewportSize(viewport);
   await visit('map','.birdrow');
   await checkControl(first('.birdrow'),{inset:true});
   await visit('settings','.settings-row select');
   await checkControl(first('.settings-row select'),{field:true});
   await visit('leagues&league=audit-league','.league-teams');
   const picker=page.getByRole('button',{name:/Stork to swap in:/});
   await checkControl(picker,{field:true});
   await picker.press('Enter');
   const search=page.getByRole('combobox',{name:'Search available stork'});
   await search.press('ArrowDown');
   await checkControl(first('[role=option][data-active=true]'),{focus:false,inset:true});
   assert.ok(await search.evaluate(el=>document.activeElement===el));
  }
  // A pressed control already has an outline in forced colors. Keyboard
  // focus must remain distinguishable from that persistent selection.
  if(page.context().browser().browserType().name()==='chromium'){
   await page.emulateMedia({forcedColors:'active'});
   await visit('birds','.scout-summary');
   const active=first('header nav button.active');
   const selectedStyle=await active.evaluate(el=>getComputedStyle(el).outlineStyle);
   await active.focus();
   const focusedStyle=await active.evaluate(el=>getComputedStyle(el).outlineStyle);
   assert.notEqual(focusedStyle,'none');
   assert.notEqual(focusedStyle,selectedStyle);
  }
  console.log('Control boundaries and keyboard focus passed in both themes');
 }finally{
  await page.setViewportSize(viewport);
  await page.emulateMedia({colorScheme:null,forcedColors:null});
 }
}
