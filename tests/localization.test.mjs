import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';
import ts from 'typescript';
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
test('every catalog message has all four translations and preserves interpolation slots',()=>{
 assert.ok(Object.keys(catalog).length>600);
 for(const [key,locales] of Object.entries(catalog))for(const language of ['es','de','fr','ar']){
  assert.ok(locales[language]?.trim(),language+': '+key);
  assert.deepEqual([...key.matchAll(/\{\d+\}/g)].map(x=>x[0]).sort(),[...locales[language].matchAll(/\{\d+\}/g)].map(x=>x[0]).sort(),language+': '+key);
 }
});
test('player-facing API and trade errors have catalog entries',()=>{
 const errors=new Set();
 const collect=node=>{
  if(ts.isStringLiteralLike(node))errors.add(node.text);
  if(ts.isConditionalExpression(node)){collect(node.whenTrue);collect(node.whenFalse);}
 };
 const paths=['account','bug-reports','leagues','lists','notifications'].map(name=>'app/api/'+name+'/route.ts');
 const helpers=['lib/trades.mjs','lib/authenticated-fetch.mjs','lib/league-invites.ts'];
 for(const file of [...paths,...helpers,'lib/bounded-json.ts','lib/auth.ts']){
  const source=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
  function visit(node){
   if(ts.isPropertyAssignment(node)&&node.name.getText()==='error')collect(node.initializer);
   if(helpers.includes(file)&&ts.isCallExpression(node)&&node.expression.getText()==='Error')collect(node.arguments[0]);
   if(ts.isNewExpression(node)&&['RequestBodyError','SessionError'].includes(node.expression.getText()))collect(node.arguments[1]);
   ts.forEachChild(node,visit);
  }
  visit(source);
 }
 assert.ok(errors.has('It is another player’s turn'));
 assert.ok(errors.has('You already have three pending trade proposals'));
 for(const message of errors)assert.ok(Object.hasOwn(catalog,message),message);
});

test('translated messages retain interpolated names and no scoring or preference data changes',async()=>{
 await build({entryPoints:['app/locale.ts'],outfile:'.runner/test-locale.mjs',bundle:true,format:'esm',platform:'node',external:['react']});
 const {setLanguage,t,storedMessage,formatDateParts}=await import('../.runner/test-locale.mjs');
 const previous=globalThis.document;globalThis.document={documentElement:{lang:'en'}};
 try{
  for(const lang of ['en','es','de','fr','ar']){
   setLanguage(lang);
   const points=(1.5).toLocaleString(lang);
   const code='Your session is not active. Please sign in again.';
   assert.equal(storedMessage(code+' (session-inactive)'),t(code)+' (session-inactive)');
   assert.equal(storedMessage('A manager joined your league.'),t('{0} joined your league.',[t('A manager')]));
   assert.equal(storedMessage('Draft → Trade. Cancelled by proposer.'),'Draft → Trade. '+t('Cancelled by proposer')+'.');
   assert.equal(storedMessage('Your flock finished the race with 1 points.'),t('Your flock finished the race with {0} point.',[(1).toLocaleString(lang)]));
   assert.equal(storedMessage('Your flock finished #2 with 1.5 points.'),t('Your flock finished {0} with {1} points.',['#'+(2).toLocaleString(lang),points]));
   const score=storedMessage('Luna (Marc’s bird): 1.5 points. Standings are provisional.');
   for(const part of ['Luna','Marc',points,t('Standings are provisional.')])assert.ok(score.includes(part),lang+' '+score);
   for(const reason of ['Manager deleted their account','Trading window closed','Roster changed or a stork requires replacement']){
    assert.equal(storedMessage('Eva → Noor. '+reason+'.'),'Eva → Noor. '+t(reason)+'.');
   }
  }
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
