import assert from 'node:assert/strict';
import fs from 'node:fs';
export async function auditMobile({page,context,league,birds,now,scan,results}){
 const findings=[];
 async function inspect(label){await scan(label);findings.push({label,...await page.evaluate(()=>({smallTargets:[...document.querySelectorAll('button,summary')].filter(e=>e.getClientRects().length&&e.getBoundingClientRect().height<32).map(e=>({text:(e.getAttribute('aria-label')||e.textContent).slice(0,65),height:Math.round(e.getBoundingClientRect().height)})).slice(0,20),smallInputs:[...document.querySelectorAll('input:not([type=checkbox]):not([type=range]),textarea,select')].filter(e=>e.getClientRects().length&&parseFloat(getComputedStyle(e).fontSize)<16).map(e=>({label:e.getAttribute('aria-label')||e.placeholder||e.tagName,size:getComputedStyle(e).fontSize})).slice(0,20)}))});fs.writeFileSync('.runner/mobile-ux-findings.json',JSON.stringify(findings,null,2));await page.screenshot({path:'.runner/mobile-'+label.replaceAll(' ','-')+'.png',fullPage:true});}
 for(const width of [390,320])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:844});await page.emulateMedia({colorScheme:theme,forcedColors:'none'});
  for(const view of ['map','birds','rules','settings','leagues']){
   await page.goto('http://127.0.0.1:4197/?view='+view);await page.waitForTimeout(500);await inspect(`${width} ${theme} ${view}`);
   if(view==='birds'){
    const rows=page.locator('.scout-summary'),first=rows.first();
    assert.equal(await rows.count(),birds.length);
    assert.equal(await page.locator('.scout-card-slot').count(),0);
    await first.locator('.scout-record').waitFor();
    assert.match(await first.innerText(),/2\/3/);
    assert.ok((await first.boundingBox()).height<170,'several storks fit in a phone viewport');
    if(width===390&&theme==='light'){
     await first.tap();
     await page.locator('.scout-card-slot[aria-busy=false]').waitFor();
     assert.equal(await page.locator('.scout-card-slot').count(),1);
     assert.equal(await page.locator('.scout-arrivals li').count(),1);
     assert.equal(await page.locator('.scout-entry details.crossing-history').count(),0);
     assert.equal(await page.locator('.migration-highlights>div:first-child>span').innerText(),'Last arrival');
     await inspect('expanded scout');
     await first.tap();
     assert.equal(await page.locator('.scout-card-slot').count(),0);
     assert.equal(await page.locator('.scout-board .scout-tools').count(),0);
     assert.equal(await page.locator('.scout-board').getByText(/^\d+ birds$/).count(),0);
     assert.equal(await rows.count(),birds.length);
    }
   }
   if(view==='map'){
    const nav=await page.locator('header nav button').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect()));
    assert.equal(nav.length,3);
    assert.ok(nav.every(r=>r.top===nav[0].top&&r.height>=44),'navigation stays on one touch-friendly row');
    assert.ok((await page.locator('.map-interaction-layer').boundingBox()).y<360,'keep the map visible on phones');
   }
  }
  if(width===390&&theme==='light'){
   const filter=page.locator('.availability-filter');
   for(const stage of ['ready','draft']){
    league.status=stage;
    if(stage==='draft')league.picks=league.picks.slice(0,1);
    await page.goto('http://127.0.0.1:4197/?view=birds');
    await filter.click();
    await page.getByRole('menuitemcheckbox',{name:league.name}).click();
    await page.keyboard.press('Escape');
    const remaining=birds.length-league.picks.length;
    assert.equal(await page.locator('.scout-summary').count(),remaining);
    await page.getByRole('button',{name:'Migration map',exact:true}).click();
    await page.locator('.birdrow').first().waitFor();
    assert.equal(await page.locator('.birdrow').count(),remaining);
    await filter.click();
    await page.getByRole('menuitem',{name:'Clear',exact:true}).click();
    assert.equal(await page.locator('.birdrow').count(),birds.length);
   }
   for(const [status,year] of [['lobby',2027],['ready',2026]]){
    league.status=status;league.year=year;
    await page.goto('http://127.0.0.1:4197/?view=leagues');
    await page.getByText(league.name,{exact:true}).first().waitFor({state:'attached'});
    await page.getByRole('button',{name:'Scout storks',exact:true}).click();
    await page.locator('.scout-summary').first().waitFor();
    assert.equal(await filter.count(),0);
   }
  }
  for(const stage of ['lobby','draft','ready','race']){
   league.status=stage==='race'?'ready':stage;league.year=stage==='race'?2026:2027;league.picks=stage==='draft'||stage==='lobby'?[]:birds.slice(0,6).map((b,i)=>({birdId:b.id,bird:b,userId:i<3?'audit-alice':'audit-bob'}));
   league.standings=stage==='race'?{year:2026,status:'complete',teams:league.members.map((m,i)=>({userId:m.id,name:m.name,rank:1,arrivals:1,points:5.5})),birds:league.picks.map((p,i)=>({...p,rank:i<2?1:null,points:i<2?5.5:0,status:i<2?'arrived':'nonfinisher',arrival:i<2?{observedAt:'2026-03-03T12:00:00Z'}:null}))}:undefined;
   await page.goto('http://127.0.0.1:4197/?view=leagues&league=audit-league');
   await page.locator(stage==='race'?'.race-standings':'.league-meta').waitFor();
   assert.equal(await page.locator('.season-deadline').count(),stage==='race'?0:1,'hide current deadlines in past leagues');
   if(stage==='lobby'&&league.owner==='audit-alice'){
    const response=page.waitForEvent('dialog');
    const start=page.getByRole('button',{name:'Start draft',exact:true}).click();
    const dialog=await response;
    const message=dialog.message();await dialog.dismiss();await start;
    assert.match(message,/No more players/);
   }
   if(stage==='draft'){
    await page.locator('.draft-selection .draft-bird').first().click();
    assert.match(await page.locator('.pick-review .primary').innerText(),/^Draft Research Stork/);
    assert.deepEqual(await page.locator('.pick-stats small').allTextContents(),['Last arrival','Typical arrival','Successful arrivals']);
    assert.match(await page.locator('.pick-name small').first().innerText(),/to Germany/);
    assert.equal(await page.locator('.pick-progress span').count(),league.members.length*league.size);
    await page.locator('.close-pick').click();
    assert.equal(await page.locator('.pick-review, .draft-bird[aria-pressed="true"]').count(),0);
    await page.locator('.draft-selection .draft-bird').first().click();
    await page.locator('.snake summary').click();
    assert.equal(await page.locator('.snake td[aria-current]').count(),1);

    const label=page.locator('.draft-filters .sort-filter-trigger > span').first();
    assert.ok(await label.evaluate(el=>el.scrollWidth<=el.clientWidth),'show the full draft sort label');
   }
   if(stage==='ready'){await page.getByRole('button',{name:/Trade with:/}).click();await page.getByRole('listbox',{name:'Trade with'}).getByRole('option',{name:'Bob',exact:true}).click();}
   if(stage==='race'){const summary=page.locator('.race-disclosure summary').filter({hasText:'Bird arrivals'});
    await summary.click();
    assert.equal(await page.locator('.podium-1').count(),2);
    assert.match(await page.locator('.finish-banner').innerText(),/Shared champions/);
    const score=page.locator('.race-disclosure tbody tr').first().locator('td').last();
    assert.equal(await score.innerText(),'5.5');
    assert.equal(await score.locator('button').count(),0);
    assert.equal(await page.locator('.race-feed + .race-disclosure').count(),1);
   }
   await inspect(`${width} ${theme} ${stage}`);
  }
  await page.goto('http://127.0.0.1:4197/?view=map');await page.locator('.birdrow').first().waitFor();
  const markers=page.locator('.map-interaction-layer [data-bird]');
  assert.equal(await markers.count(),birds.length,'each stork has an individual marker');
  const map=page.locator('.map-interaction-layer');await map.scrollIntoViewIfNeeded();
  if(context.browser().browserType().name()==='chromium'){
   const cdp=await context.newCDPSession(page),r=await map.boundingBox(),x=r.x+r.width/2,y=r.y+r.height/2,before=await map.getAttribute('data-camera');
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+45,y:y+25}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(150);
   assert.notEqual(await map.getAttribute('data-camera'),before,'one-finger pan changes map camera');
   const panned=await map.getAttribute('data-camera');await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x-25,y,id:1},{x:x+25,y,id:2}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-60,y,id:1},{x:x+60,y,id:2}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(150);
   assert.notEqual(await map.getAttribute('data-camera'),panned,'two-finger pinch changes zoom');await cdp.detach();
  }else if(context.browser().browserType().name()==='webkit'){
   // CDP touch injection is Chromium-only. Exercise real pointer capture and
   // the touch zoom control separately, without claiming native pinch coverage.
   const rect=await map.boundingBox(),x=rect.x+rect.width*.2,y=rect.y+rect.height*.55;
   const before=await map.getAttribute('data-camera');
   await page.mouse.move(x,y);
   await page.mouse.down();
   await page.mouse.move(x+45,y+25,{steps:5});
   await page.mouse.up();
   const changed=previous=>page.waitForFunction(value=>document.querySelector('.map-interaction-layer')?.getAttribute('data-camera')!==value,previous);
   await changed(before);
   const panned=await map.getAttribute('data-camera');
   await page.getByRole('button',{name:'Zoom in',exact:true}).tap();
   await changed(panned);
  }
  await page.getByRole('button',{name:'Zoom out',exact:true}).tap();
  await page.locator('.birdrow').first().tap();await page.locator('.profile-timeline input[type=range]').waitFor();
  const panel=page.locator('.profile-with-timeline'),details=panel.locator('.spring-scouting');
  assert.equal(await details.isVisible(),false);
  assert.ok((await panel.locator('.timeline-dial').boundingBox()).width>width*.7);
  assert.ok((await panel.boundingBox()).y<(await page.locator('.birdlist').boundingBox()).y);
  await panel.locator('.profile-disclosure').tap();
  assert.ok(await details.isVisible());
  await panel.locator('.profile-disclosure').tap();
  assert.equal(await page.locator('.migration-map > .map-options span').innerText(),'Playback range');
  await page.getByRole('combobox',{name:'Playback range'}).selectOption('days7');
  await inspect(`${width} ${theme} profile`);
  await page.getByRole('button',{name:/Manage lists for/}).tap();await page.locator('.lists-dialog').waitFor();await page.locator('.list-create-disclosure summary').tap();await inspect(`${width} ${theme} lists`);await page.getByRole('button',{name:'Close lists',exact:true}).tap();
  const range=page.locator('.profile-timeline input[type=range]');
  assert.equal(await panel.locator('.timeline-dial button').count(),0);
  assert.ok((await range.boundingBox()).width>width*.7);
  await range.press('ArrowLeft');
  assert.equal(await range.inputValue(),await range.getAttribute('min'));
  await range.press('ArrowRight');
  assert.equal(await range.inputValue(),await range.getAttribute('max'));
  await range.scrollIntoViewIfNeeded();const box=await range.boundingBox();await page.touchscreen.tap(box.x+box.width*.35,box.y+box.height/2);
  assert.ok(Number(await range.inputValue())<Number(await range.getAttribute('max')),'tap scrubber changes replay time');
  assert.ok(await markers.evaluateAll(nodes=>nodes.length>0&&nodes.every(n=>getComputedStyle(n).opacity==='1')));
  const speed=page.getByRole('button',{name:/Playback speed/});
  assert.equal(await speed.innerText(),'7x');
  for(const expected of ['30x','90x','1x','7x','30x','90x','1x']){
   await speed.tap();
   assert.equal(await speed.innerText(),expected);
  }
  await page.getByRole('button',{name:'Play migration playback',exact:true}).tap();
  const pause=page.getByRole('button',{name:'Pause migration playback',exact:true});
  assert.equal(await pause.locator('svg').count(),1);
  await pause.tap();
  await page.getByRole('button',{name:'Follow bird',exact:true}).tap();assert.equal(await page.getByRole('button',{name:'Follow bird',exact:true}).getAttribute('aria-pressed'),'true');
  await page.getByRole('button',{name:'Close bird profile',exact:true}).tap();assert.equal(await page.locator('.profile-inline').count(),0);
  await page.goto('http://127.0.0.1:4197/?view=settings');await page.locator('.account-privacy summary').tap();await page.getByText('Report a bug',{exact:true}).tap();await inspect(`${width} ${theme} expanded-settings`);
  await page.goto('http://127.0.0.1:4197/?view=rules');await page.locator('.how-to-play details summary').first().tap();await inspect(`${width} ${theme} expanded-rules`);
 }
 await page.setViewportSize({width:844,height:390});await page.goto('http://127.0.0.1:4197/?view=map');await page.waitForTimeout(500);await inspect('landscape map');
 fs.writeFileSync('.runner/mobile-ux-findings.json',JSON.stringify(findings,null,2));
}
