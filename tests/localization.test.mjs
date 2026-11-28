import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';
import {detectLanguage,resolveLanguage} from '../lib/language.mjs';
import {preferences} from '../lib/preferences.mjs';
const catalog=JSON.parse(fs.readFileSync(new URL('../app/translations.json',import.meta.url)));
test('language detection honors ordered browser preferences and regional variants',()=>{
 assert.equal(detectLanguage(['it-IT','fr-CA','de-DE']),'fr');
 assert.equal(detectLanguage(['de-CH','es-MX']),'de');
 assert.equal(detectLanguage(['es-AR','en-US']),'es');
 assert.equal(detectLanguage(['ja-JP']),'en');
 assert.equal(detectLanguage([]),'en');assert.equal(detectLanguage(['ar-EG','en-US']),'ar');assert.equal(preferences({language:'ar'}).language,'ar');
 assert.equal(resolveLanguage('en',['fr-FR']),'en');
 assert.equal(resolveLanguage('auto',['fr-FR']),'fr');
 assert.equal(preferences({language:'javascript:evil'}).language,'auto');
 assert.equal(preferences({language:'de'}).language,'de');
});
test('every catalog message has all three translations and preserves interpolation slots',()=>{
 assert.ok(Object.keys(catalog).length>600);
 for(const [key,locales] of Object.entries(catalog))for(const language of ['es','de','fr','ar']){
  assert.ok(locales[language]?.trim(),language+': '+key);
  assert.deepEqual([...key.matchAll(/\{\d+\}/g)].map(x=>x[0]).sort(),[...locales[language].matchAll(/\{\d+\}/g)].map(x=>x[0]).sort(),language+': '+key);
 }
});
test('translated messages retain interpolated names and no scoring or preference data changes',async()=>{
 await build({entryPoints:['app/locale.ts'],outfile:'.runner/test-locale.mjs',bundle:true,format:'esm',platform:'node',external:['react']});
 const {setLanguage,t,storedMessage,formatDateParts}=await import('../.runner/test-locale.mjs');
 const previous=globalThis.document;globalThis.document={documentElement:{lang:'en'}};
 try{
  setLanguage('de');assert.equal(globalThis.document.documentElement.lang,'de');
  assert.equal(t('Waiting for {0}',['Éloïse-Anne']),'Warten auf Éloïse-Anne');
  assert.equal(storedMessage('Éloïse-Anne joined your league.'),'Éloïse-Anne ist deiner Liga beigetreten.');
  assert.equal(storedMessage('Unknown application message'),'Unknown application message');
  setLanguage('es');assert.equal(storedMessage('At least 2.5 years'),'Al menos 2,5 años');
  assert.equal(storedMessage('Remembering Dr. Funk'),'En recuerdo de Dr. Funk');
  assert.equal(t('Invite link copied.'),'Enlace de invitación copiado.');
  setLanguage('ar');assert.equal(globalThis.document.documentElement.dir,'rtl');
  const parts={formatToParts:()=>[{type:'day',value:'1,234'},{type:'literal',value:', '},{type:'year',value:'2026'}]};
  assert.equal(formatDateParts(parts,new Date()),'1,234، 2026');
  assert.ok(t('Waiting for {0}',['Name, 1,234']).includes('Name, 1,234'));
  assert.ok(t('Waiting for {0}',['Éloïse-Anne']).includes('\u2068Éloïse-Anne\u2069'));
  const memorial=storedMessage('On November 2, 2026, ليلى, North passed away. May we keep them in our hearts.');assert.ok(memorial.includes('ليلى, North'));assert.ok(!memorial.includes('2001'));
  setLanguage('en');assert.equal(globalThis.document.documentElement.dir,'ltr');
  for(const lang of ['es','de','fr']){setLanguage(lang);const name='Éloïse-Anne, North';const date=new Date('2026-11-02T12:00:00Z').toLocaleDateString(lang,{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});assert.equal(storedMessage(`On November 2, 2026, ${name} passed away. May we keep them in our hearts.`),t('On {0}, {1} passed away. May we keep them in our hearts.',[date,name]));}
 }finally{setLanguage('en');globalThis.document=previous;}
});
