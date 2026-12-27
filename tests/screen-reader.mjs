import assert from 'node:assert/strict';

// Verify the browser's accessibility tree and live-region updates. Speech
// output and announcement timing still need a native assistive-tech check.
export async function checkScreenReader(page){
 const heading=async name=>{
  await page.getByRole('heading',{level:1,name,exact:true}).waitFor({state:'attached'});
  assert.equal(await page.getByRole('heading',{level:1}).count(),1);
  await page.waitForFunction(title=>document.title===title,name+' · Fantasy Stork League');
 };
 const result=text=>page.waitForFunction(expected=>
  document.querySelector('main > [role=status][aria-atomic=true]')?.textContent===expected,text);
 await page.goto('http://127.0.0.1:4197/?view=birds');
 await heading('Scout storks');
 const bell=page.getByRole('button',{name:'Notifications, 13 unread',exact:true});
 assert.equal(await bell.innerText(),'13');
 await result('Matching storks: 12');
 const search=page.getByRole('textbox',{name:'Search storks'});
 await search.fill('Research Stork 12');
 await result('Matching storks: 1');
 const row=page.locator('.scout-summary').first();
 await row.locator('.scout-percent').waitFor({state:'attached'});
 const snapshot=await row.ariaSnapshot();
 assert.match(snapshot,/Successful arrivals 2 out of 3, 67%/);
 assert.match(snapshot,/Last arrival Mar 20 2025/);
 assert.doesNotMatch(snapshot,/Spread/);
 assert.doesNotMatch(snapshot,/2\/367%/);
 await search.fill('No matching name');
 await result('No storks match these filters.');
 assert.ok(await search.evaluate(e=>e===document.activeElement));
 await search.fill('');
 await result('Matching storks: 12');
 await row.click();
 // The loading layout is visible but intentionally hidden from screen readers.
 const record=page.locator('.scout-card-slot[aria-busy=false] .migration-highlights').first();
 await record.waitFor();
 assert.match(await record.ariaSnapshot(),/2 out of 3/);
 const history=page.locator('.scout-arrivals').first();
 const spread=await history.locator('.history-spread').boundingBox();
 const date=await history.locator('li span').first().boundingBox();
 assert.ok(Math.abs(spread.x+spread.width-date.x-date.width)<1,'Spread aligns with previous arrival dates');
 assert.match(await page.locator('.scout-arrivals h4').first().ariaSnapshot(),/Spread 4 days/);
 await page.getByRole('button',{name:/^See on map · Research Stork/}).waitFor();
 await page.getByRole('button',{name:'Migration map',exact:true}).click();
 await heading('Migration map');
 await page.locator('.map-interaction-layer[role=group]').waitFor();
 await page.getByRole('checkbox',{name:'Starred storks'}).check();
 await result('No storks match these filters.');
 await page.getByRole('checkbox',{name:'Starred storks'}).uncheck();
 await result('Matching storks: 12');
 for(const name of ['My leagues','Settings','How to play']){
  await page.getByRole('button',{name,exact:true}).click();
  await heading(name);
 }
 assert.equal(await page.locator('.rules-back:focus').count(),1);
 await page.keyboard.press('Enter');
 await heading('Settings');
 assert.equal(await page.locator('.settings-rules:focus').count(),1);
 await page.locator('.settings-close').click();
 await heading('My leagues');
 console.log('Screen reader regression checks passed');
}
