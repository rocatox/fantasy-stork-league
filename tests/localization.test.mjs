import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {build} from 'esbuild';
import ts from 'typescript';
import {detectLanguage,resolveLanguage,startupChoice,rememberLanguage,startupLanguageKey} from '../lib/language.mjs';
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
 const {setLanguage,t,storedMessage,requestError,formatDateParts,shortPoints,quantity}=await import('../.runner/test-locale.mjs');
 const previous=globalThis.document;globalThis.document={documentElement:{lang:'en'}};
 try{
  for(const lang of ['en','es','de','fr','ar']){
   setLanguage(lang);
   const translated=key=>lang==='en'?key:catalog[key][lang];
   for(const raw of ['Failed to fetch','NetworkError when attempting to fetch resource.','Load failed','Network request failed','The Internet connection appears to be offline.','The network connection was lost.']){
    const error=new TypeError(raw);
    assert.equal(storedMessage(requestError(error,'read')),translated('Check your connection and retry.'));
    assert.equal(storedMessage(requestError(error,'write')),translated('The connection was interrupted. Refresh to check whether your change was saved before trying again.'));
   }
   assert.equal(requestError(Error('It is another player’s turn'),'write'),'It is another player’s turn');
   for(const key of ['The request timed out. Please retry.','The request timed out. Refresh to check whether your change was saved before trying again.']){
    assert.equal(storedMessage(key),translated(key));
   }
   const expected={
    en:['0 birds','1 bird','2 birds','1 stork','1 player','1 pick','1.0 year'],
    es:['0 aves','1 ave','2 aves','1 cigüeña','1 jugador','1 turno','1,0 año'],
    de:['0 Vögel','1 Vogel','2 Vögel','1 Storch','1 Spieler','1 Zug','1,0 Jahr'],
    fr:['0 oiseau','1 oiseau','2 oiseaux','1 cigogne','1 joueur','1 choix','1,0 an'],
    ar:[t('{0} طائر',[(0).toLocaleString(lang)]),'طائر واحد','طائران','لقلق واحد','لاعب واحد','دور واحد',t('{0} سنة',[(1).toLocaleString(lang,{minimumFractionDigits:1})])]
   };
   assert.deepEqual([quantity('bird',0),quantity('bird',1),quantity('bird',2),quantity('stork',1),quantity('player',1),quantity('pick',1),storedMessage('1.0 years')],expected[lang]);
   for(const kind of ['history','each','drafted']){
    assert.notEqual(quantity(kind,1),quantity(kind,2));
    assert.doesNotMatch(quantity(kind,3),/\{\d+\}|undefined/);
   }
   assert.equal(shortPoints(1.5),lang==='fr'?'pt':t('pts'));
   assert.ok(storedMessage('Luna (your bird): 1 points. Standings are provisional.').includes(t('{0} ({1}): {2} point. {3}',['Luna',t('your bird'),(1).toLocaleString(lang),t('Standings are provisional.')])));
   if(lang==='ar'){
    assert.match(quantity('stork',3),/لقالق/);
    assert.match(quantity('stork',11),/لقلقًا/);
    assert.match(storedMessage('Your flock finished #2 with 3 points.'),/نقاط/);
    assert.match(storedMessage('At least 3.0 years'),/سنوات على الأقل/);
   }
   assert.equal(storedMessage('Corrected final results'),t('Corrected final results'));
   const points=(1.5).toLocaleString(lang);
   const code='Your session is not active. Please sign in again.';
   assert.equal(storedMessage(code+' (session-inactive)'),t(code)+' (session-inactive)');
   assert.equal(storedMessage('A manager joined your league.'),t('{0} joined your league.',[t('A manager')]));
   assert.equal(storedMessage('Draft → Trade. Cancelled by proposer.'),'Draft → Trade. '+t('Cancelled by proposer')+'.');
   assert.equal(storedMessage('Your flock finished the race with 1 points.'),t('Your flock finished the race with {0} point.',[(1).toLocaleString(lang)]));
   assert.equal(storedMessage('Your flock finished #2 with 1.5 points.'),t(lang==='fr'?'Your flock finished {0} with {1} point.':'Your flock finished {0} with {1} points.',['#'+(2).toLocaleString(lang),points]));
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

test('startup remembers only the language and tolerates damaged or blocked storage',()=>{
 const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 const guest='stork-preferences:guest';
 const data=new Map([[guest,JSON.stringify({language:'es'})]]);
 try{
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
   getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)
  }});
  assert.equal(startupChoice(),'es');
  rememberLanguage('ar');
  assert.equal(startupChoice(),'ar');
  rememberLanguage('auto');
  assert.equal(startupChoice(),'auto');
  data.set(startupLanguageKey,'constructor');
  assert.equal(startupChoice(),'es');
  data.set(guest,'{');
  assert.equal(startupChoice(),'auto');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw Error('blocked');}});
  rememberLanguage('de');
  assert.equal(startupChoice(),'auto');
 }finally{
  if(original)Object.defineProperty(globalThis,'localStorage',original);
  else delete globalThis.localStorage;
 }
});
