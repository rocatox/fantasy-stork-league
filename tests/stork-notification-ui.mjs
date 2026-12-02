import assert from 'node:assert/strict';
export async function checkStorkNotifications({page,now,setItems,hideBirdOnce,scan,results}){
 const longName='Frensdorf North Meadow Riverside Wanderer 123';
 const fixtures=[
  {id:'memorial',title:'Remembering '+longName,body:`On November 2, 2026, ${longName} passed away. May we keep them in our hearts.`},
  {id:'discovery',birdId:'audit-7',title:'A new stork to scout',body:'Moenchsambach Faraway Winter Wanderer 987 has joined the app. Explore their profile and migration history.'},
  {id:'unknown-date',title:'Remembering VeryLongUnbrokenSyntheticStorkNameForWrappingChecks12345',body:'We learned that VeryLongUnbrokenSyntheticStorkNameForWrappingChecks12345 passed away. May we keep them in our hearts.'}
 ].map(e=>({...e,category:'storks',createdAt:now,read:false,active:true,actionable:false,emailSuppressed:true}));
 for(const width of process.env.AUDIT_STORK_NAV_ONLY==='true'?[]:[1440,390,320])for(const theme of ['light','dark']){
  setItems(structuredClone(fixtures));await page.setViewportSize({width,height:900});await page.emulateMedia({colorScheme:theme,forcedColors:'none'});
  await page.goto('http://127.0.0.1:4197/?view=settings');await page.waitForTimeout(300);
  await page.getByRole('button',{name:/^Notifications/}).click();
  const dialog=page.locator('.notifications-dialog');await dialog.getByText('Remembering '+longName,{exact:true}).waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
  await scan(`stork inbox ${theme} ${width}`);
  assert.equal(await dialog.locator('.notification-meta').filter({hasText:'Stork updates'}).count(),3);
  assert.equal(await dialog.getByText('View league →',{exact:true}).count(),0);
  const layout=await dialog.evaluate(d=>({overflow:d.scrollWidth>d.clientWidth+1,clipped:[...d.querySelectorAll('.notification-title-row,.notification-body')].some(e=>e.scrollWidth>e.clientWidth+1)}));
  results.push({label:`long stork messages ${theme} ${width}`,passed:!layout.overflow&&!layout.clipped});
  await page.screenshot({path:`.runner/stork-inbox-${theme}-${width}.png`});
  await dialog.locator('.notifications-pagination').scrollIntoViewIfNeeded();
  assert.ok(await dialog.locator('.notifications-pagination').evaluate(e=>{const a=e.getBoundingClientRect(),d=e.closest('dialog').getBoundingClientRect();return a.top>=d.top&&a.bottom<=d.bottom+1;}),'bottom of inbox remains reachable');
  await page.mouse.click(2,2);assert.equal(await dialog.evaluate(d=>d.open),false,'outside tap closes inbox');
  await page.getByRole('button',{name:/^Notifications/}).click();
  await dialog.locator('.notification-item').first().click();await dialog.waitFor({state:'hidden'});
  assert.ok(page.url().includes('view=settings'),'global stork notice does not navigate to a missing league');
  await page.getByRole('button',{name:/^Notifications/}).click();assert.equal(await dialog.locator('.notification-item').count(),2);
  await dialog.getByRole('button',{name:'Mark all read',exact:true}).click();await dialog.getByText('You’re all caught up.').waitFor();
  await dialog.getByRole('button',{name:'Show read',exact:true}).click();assert.equal(await dialog.locator('.notification-item').count(),3);
  // Read notices remain navigable too, from a different app section.
  await dialog.getByRole('button').filter({hasText:'A new stork to scout'}).click();
  await page.getByRole('button',{name:'Close bird profile',exact:true}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('view'),'map');
  assert.equal(new URL(page.url()).searchParams.get('bird'),'audit-7');
  await page.locator('.selected-portrait-marker').first().waitFor();
  assert.ok(await page.locator('.profile').innerText().then(text=>text.includes('Research Stork 8')));
  await scan(`notification opens stork profile ${theme} ${width}`);
  results.push({label:`stork inbox dismiss/read ${theme} ${width}`,passed:true});
 }
 // Open by keyboard from a league while explorer filters would hide the target.
 await page.setViewportSize({width:1440,height:1000});
 setItems([structuredClone(fixtures[1])]);
 await page.goto('http://127.0.0.1:4197/?view=map');
 await page.getByRole('textbox',{name:'Search storks',exact:true}).fill('does-not-match');
 await page.getByRole('checkbox',{name:'Starred storks',exact:true}).check();
 await page.getByRole('button',{name:'My leagues',exact:true}).click();
 await page.getByRole('button',{name:/^Notifications/}).click();
 await page.locator('.notification-item').focus();await page.keyboard.press('Enter');
 await page.getByRole('button',{name:'Close bird profile',exact:true}).waitFor();
 assert.equal(await page.getByRole('textbox',{name:'Search storks',exact:true}).inputValue(),'');
 assert.equal(await page.getByRole('checkbox',{name:'Starred storks',exact:true}).isChecked(),false);
 await page.waitForFunction(()=>document.activeElement?.classList.contains('profile'));
 assert.equal(new URL(page.url()).searchParams.get('view'),'map');
 assert.equal(new URL(page.url()).searchParams.get('bird'),'audit-7');
 await page.screenshot({path:'.runner/stork-notification-profile.png'});
 // A newly announced bird may not be in the browser's cached roster yet.
 setItems([structuredClone(fixtures[1])]);
 hideBirdOnce();
 await page.goto('http://127.0.0.1:4197/?view=rules');
 await page.getByRole('button',{name:/^Notifications/}).click();
 await page.locator('.notification-item').click();
 await page.getByRole('button',{name:'Close bird profile',exact:true}).waitFor();
 assert.equal(new URL(page.url()).searchParams.get('bird'),'audit-7');
 // A removed bird stays in the inbox with a clear explanation, not a wrong profile.
 setItems([{...fixtures[1],id:'removed',birdId:'missing-bird',read:false}]);
 await page.goto('http://127.0.0.1:4197/?view=settings');
 await page.getByRole('button',{name:/^Notifications/}).click();await page.locator('.notification-item').click();
 await page.getByRole('alert').filter({hasText:'This stork is no longer available.'}).waitFor();
 assert.equal(await page.locator('.notifications-dialog').evaluate(d=>d.open),true);
 assert.equal(new URL(page.url()).searchParams.get('view'),'settings');
 await page.getByRole('button',{name:'Close notifications',exact:true}).click();
 await page.setViewportSize({width:1440,height:1000});await page.emulateMedia({colorScheme:'light'});
}
