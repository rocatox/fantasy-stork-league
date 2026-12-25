import assert from 'node:assert/strict';

export async function checkLeagueRecovery({page,league,birds,results}){
 const url='http://127.0.0.1:4197/?view=leagues&league='+league.id;
 const state=structuredClone(league),pool=structuredClone(birds),writes=[];
 let interrupt=false,leagueReads=0,birdReads=0,status=409,failRead=false;
 const handle=async route=>{
  const req=route.request();
  if(req.method()==='POST'){
   writes.push(req.postDataJSON().action);
   if(interrupt)return route.abort('failed');
   return route.fulfill({status,json:{error:status===401?'Sign in again':'League changed or its draft deadline passed. Refresh and try again.'}});
  }
  if(new URL(req.url()).pathname==='/api/birds'){
   birdReads++;
   return route.fulfill({json:{birds:pool,asOf:pool[0].latestValidFixUtc,sources:[]}});
  }
  leagueReads++;
  if(failRead)return route.fulfill({status:503,json:{error:'League access is temporarily unavailable. Please retry.'}});
  return route.fulfill({json:{signedIn:true,userId:'audit-alice',leagues:status===404?[]:[state]}});
 };
 const pattern=/\/api\/(birds|leagues)(\?.*)?$/;
 await page.route(pattern,handle);
 const button=name=>page.getByRole('button',{name,exact:true});
 const changed=page.locator('.message').filter({hasText:'Review the updated league'});
 try{
  await page.setViewportSize({width:390,height:850});
  const picks=state.picks;
  state.status='draft';state.picks=[];
  await page.goto(url);
  await page.locator('.draft-bird').filter({hasText:'Research Stork 7'}).click();
  const draft=button('Draft Research Stork 7');
  const before=[leagueReads,birdReads];
  await draft.click();await changed.waitFor();
  assert.deepEqual([leagueReads,birdReads],[before[0]+1,before[1]+1]);
  assert.ok(await draft.isEnabled());
  assert.deepEqual(writes,['pick']);
  // Eligibility can change independently of league ownership.
  pool[6].currentDeployment=false;
  await draft.click();await button('Draft this stork').waitFor();
  assert.equal(await page.locator('.pick-review').count(),0);
  assert.deepEqual(writes,['pick','pick']);
  pool[6].currentDeployment=true;
  state.status='ready';state.picks=picks;
  await page.goto(url);
  const swap=page.locator('.pool-swap-row');
  await swap.locator('.bird-select-trigger').first().click();
  await swap.getByRole('option').first().click();
  await swap.locator('.bird-select-trigger').last().click();
  await swap.getByRole('option',{name:'Research Stork 7',exact:true}).click();
  await swap.locator('.primary').click();
  state.picks[3]={...picks[3],bird:pool[6],birdId:pool[6].id};
  await page.locator('.exchange-review .primary').click();await changed.waitFor();
  assert.match(await swap.innerText(),/Research Stork 1/);
  assert.match(await swap.innerText(),/Choose from the pool/);
  assert.ok(await swap.locator('.primary').isDisabled());
  assert.deepEqual(writes,['pick','pick','swap']);
  await page.setViewportSize({width:1440,height:1000});
  await page.goto(url);
  const form=page.locator('.trade-compose');
  await form.locator('.bird-select-trigger').click();
  await form.getByRole('option',{name:'Bob'}).click();
  for(const id of [1,2,5])await form.locator('.trade-choice').filter({hasText:'Research Stork '+id}).locator('input').check();
  const submit=button('Propose trade'),reads=birdReads;
  state.picks[0].replacementRequired={reason:'inactive'};
  await submit.click();await changed.waitFor();
  assert.equal(birdReads,reads);
  assert.deepEqual(await form.locator('.trade-choice:has(input:checked)').allTextContents(),['Research Stork 2','Research Stork 5']);
  assert.ok(await submit.isEnabled());
  failRead=true;
  await submit.click();await button('Retry league access').waitFor();
  assert.equal(await changed.count(),0);
  assert.equal(await form.locator('input:checked').count(),2);
  failRead=false;await button('Retry league access').click();
  await button('Retry league access').waitFor({state:'detached'});
  status=401;
  await submit.click();await page.locator('.message').filter({hasText:'Sign in again'}).waitFor();
  status=404;
  await submit.click();await page.locator('.league-selection-heading').waitFor();
  assert.deepEqual(writes,['pick','pick','swap',...Array(4).fill('proposeTrade')]);
  results.push({label:'Stale picks, swaps and trades recover without replaying mutations',passed:true});
  // The same network failure can happen before or after a swap commits.
  interrupt=true;status=200;
  await page.setViewportSize({width:390,height:850});
  state.picks=structuredClone(league.picks);
  await page.goto(url);
  await swap.locator('.bird-select-trigger').first().click();
  await swap.getByRole('option').first().click();
  await swap.locator('.bird-select-trigger').last().click();
  await swap.getByRole('option',{name:'Research Stork 7',exact:true}).click();
  for(const saved of [false,true]){
   await swap.locator('.primary').click();
   const counts=[leagueReads,birdReads,writes.length];
   if(saved)state.picks[0]={...state.picks[0],bird:pool[6],birdId:pool[6].id};
   await page.locator('.exchange-review .primary').click();
   await page.locator('.message').filter({hasText:'Check the refreshed league'}).waitFor();
   assert.deepEqual([leagueReads,birdReads,writes.length],counts.map(n=>n+1));
   assert.equal(writes.pop(),'swap');
   assert.equal(await swap.locator('.primary').isDisabled(),saved);
   await swap.locator('.bird-select-trigger').first().click();
   const choices=await swap.getByRole('option').allTextContents();
   assert.equal(choices.includes('Research Stork 7'),saved);
   assert.equal(choices.includes('Research Stork 1'),!saved);
   await page.keyboard.press('Escape');
  }
  // A failed follow-up read must not claim the displayed roster is current.
  state.picks=picks;interrupt=false;status=504;
  await page.goto(url);
  await form.locator('.bird-select-trigger').click();
  await form.getByRole('option',{name:'Bob'}).click();
  for(const id of [2,5])await form.locator('.trade-choice').filter({hasText:'Research Stork '+id}).locator('input').check();
  failRead=true;
  const baseline=[leagueReads,birdReads,writes.length];
  await submit.click();
  await page.locator('.message').filter({hasText:'Reload and check'}).waitFor();
  assert.deepEqual([leagueReads,birdReads,writes.length],[baseline[0]+1,baseline[1],baseline[2]+1]);
  failRead=false;
  await button('Retry league access').click();
  await button('Retry league access').waitFor({state:'detached'});
  assert.equal(writes.pop(),'proposeTrade');
  assert.equal(writes.length,baseline[2]);
  results.push({label:'Interrupted swaps and trade proposals refresh without replay',passed:true});
  // A refresh may remove a selected manager while keeping their anonymized flock.
  status=409;
  const deleted={id:'retired',name:'Deleted manager',deleted:true};
  const carol={id:'audit-carol',name:'Carol'};
  state.members.push(deleted,carol);
  state.picks.push({birdId:pool[8].id,bird:pool[8],userId:carol.id});
  await page.goto(url);
  const picker=form.locator('.bird-select-trigger');
  await picker.click();
  assert.deepEqual(await form.getByRole('option').allTextContents(),['Bob','Carol']);
  await form.getByRole('option',{name:'Bob'}).click();
  for(const id of [2,5])await form.locator('.trade-choice').filter({hasText:'Research Stork '+id}).locator('input').check();
  state.members[1]={...deleted,id:'audit-bob'};
  await submit.click();await changed.waitFor();
  await form.getByText('Choose a player',{exact:true}).waitFor();
  assert.ok(await submit.isDisabled());
  assert.equal(await form.locator('.trade-profiles,.deal-summary').count(),0);
  await picker.click();
  assert.deepEqual(await form.getByRole('option').allTextContents(),['Carol']);
  await form.getByRole('option',{name:'Carol'}).click();
  assert.deepEqual(await form.locator('.trade-choice:has(input:checked)').allTextContents(),['Research Stork 2']);
  assert.ok(await submit.isDisabled());
  await form.locator('.trade-choice').filter({hasText:'Research Stork 9'}).locator('input').check();
  assert.ok(await submit.isEnabled());
  state.members[state.members.length-1]={...deleted,id:carol.id};
  delete state.picks[0].replacementRequired;
  await page.setViewportSize({width:390,height:850});
  await submit.click();await page.getByText(/No other managers are available/).waitFor();
  assert.equal(await form.count(),0);
  assert.equal(await page.locator('.league-team').count(),4);
  await swap.locator('.bird-select-trigger').last().click();
  assert.ok(await swap.getByRole('option').count()>0);
  await page.keyboard.press('Escape');
  await page.goto('http://127.0.0.1:4197/?view=leagues');
  await page.locator('.league-prompt').filter({hasText:'Swap with the pool'}).waitFor();
  assert.deepEqual(writes,['pick','pick','swap',...Array(6).fill('proposeTrade')]);
  results.push({label:'Deleted managers excluded on refresh, remaining choices and pool swaps preserved',passed:true});
 }finally{await page.unroute(pattern,handle);}
}
