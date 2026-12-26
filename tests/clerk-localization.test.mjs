import test from 'node:test';
import assert from 'node:assert/strict';
import {getEventListeners} from 'node:events';
import {setImmediate as settle} from 'node:timers/promises';
import {clerkFallbacks} from '../lib/clerk-fallbacks.mjs';
import {withClerkLabels,watchClerkLanguage} from '../lib/clerk-localization.mjs';

function leaves(resource,prefix=''){
  return Object.entries(resource ?? {}).flatMap(([key,value])=>typeof value==='string'
    ? [[prefix+key,value]] : leaves(value,prefix+key+'.'));
}
test('all five compact packs cover the same active flows, with provider placeholders intact',async()=>{
  const english=new Map(leaves(clerkFallbacks.en));
  for(const [lang,labels] of Object.entries(clerkFallbacks)){
    const tag=labels.locale;
    assert.equal(tag.slice(0,2),lang);
    const full=(await import('@clerk/localizations/'+tag))[tag.replace('-','')];
    const original=JSON.stringify(full);
    const merged=withClerkLabels(full,labels);
    const fields=new Map(leaves(merged));
    assert.deepEqual(leaves(labels).map(([key])=>key),[...english.keys()]);
    for(const [key,text] of leaves(labels)){
      assert.ok(text.trim(),lang+' '+key);
      assert.equal(fields.get(key),text);
      if(lang!=='en'&&key!=='socialButtonsBlockButtonManyInView')assert.notEqual(text,english.get(key),key);
    }
    assert.match(labels.socialButtonsBlockButton,/\{\{provider\|titleize\}\}/);
    assert.match(labels.signIn.start.titleCombined,/\{\{applicationName\}\}/);
    assert.match(labels.unstable__errors.form_username_invalid_length,/\{\{min_length\}\}.*\{\{max_length\}\}/);
    assert.equal(merged.signIn.password.title,full.signIn.password.title);
    assert.equal(JSON.stringify(full),original);
  }
  assert.equal(clerkFallbacks.ar.userProfile.emailAddressPage.verifyTitle,'تحقّق من عنوان بريدك الإلكتروني');
  assert.match(clerkFallbacks.ar.reverification.alternativeMethods.blockButton__emailCode,/\{\{identifier\}\}/);
});

function fixture(){
  const win=new EventTarget(), timers=new Set();
  win.setTimeout=fn=>{timers.add(fn);return fn;};
  win.clearTimeout=fn=>timers.delete(fn);
  return {win,timers,online:()=>win.dispatchEvent(new Event('online'))};
}
test('one delayed retry, then reconnect restores the full requested language and removes listeners',async()=>{
  const {win,timers,online}=fixture();
  let calls=0, result;
  const load=async()=>{
    calls++;
    if(calls<3)throw Error('offline');
    return {locale:'ar-SA',additional:true};
  };
  const stop=watchClerkLanguage(load,clerkFallbacks.ar,value=>{result=value;},win);
  await settle();
  assert.equal(timers.size,1);
  [...timers][0]();
  await settle();
  assert.equal(timers.size,0);
  assert.equal(calls,2);
  assert.equal(result,undefined);
  online();online();
  await settle();
  assert.equal(result.additional,true);
  assert.equal(result.reverification.emailCode.title,clerkFallbacks.ar.reverification.emailCode.title);
  assert.equal(calls,3);
  assert.equal(getEventListeners(win,'online').length,0);
  stop();
});
test('switching language cancels retries and ignores late or mismatched downloads',async()=>{
  const {win,timers,online}=fixture();
  const late=Promise.withResolvers(),seen=[];
  const stop=watchClerkLanguage(()=>late.promise,clerkFallbacks.fr,v=>seen.push(v.locale),win);
  stop();
  const cancel=watchClerkLanguage(async()=>clerkFallbacks.de,clerkFallbacks.ar,v=>seen.push(v.locale),win);
  late.resolve(clerkFallbacks.fr);
  await settle();
  assert.deepEqual(seen,[]);
  assert.equal(timers.size,1);
  cancel();
  online();
  assert.equal(timers.size,0);
  assert.equal(getEventListeners(win,'online').length,0);
});
