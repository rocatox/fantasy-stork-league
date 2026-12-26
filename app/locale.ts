import {useSyncExternalStore} from 'react';
import messages from './translations.json';
import {detectLanguage} from '../lib/language.mjs';
let language=typeof navigator==='undefined'?'en':detectLanguage(navigator.languages?.length?[...navigator.languages]:[navigator.language]);
const listeners=new Set<()=>void>();
const catalog=messages as Record<string,Record<string,string>>;
const originals=new Map<string,string>();
for(const [key,translations] of Object.entries(catalog))for(const text of Object.values(translations))if(!originals.has(text))originals.set(text,key);
export const currentLocale=()=>language;
// Localize only punctuation supplied by the date formatter, never numeric or user text.
export function formatDateParts(formatter:Intl.DateTimeFormat,date:Date){if(language!=='ar')return formatter.format(date);return formatter.formatToParts(date).map(part=>part.type==='literal'?part.value.replace(/,/g,'،'):part.value).join('');}
export function localizedDate(date:Date,options:Intl.DateTimeFormatOptions){return formatDateParts(new Intl.DateTimeFormat(language,options),date);}
export function setLanguage(next:string){document.documentElement.lang=next;document.documentElement.dir=next==='ar'?'rtl':'ltr';if(next===language)return;language=next;listeners.forEach(fn=>fn());}
export function useLocale(){return useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn);},currentLocale,()=> 'en');}
export const sourceMessage=(message:string)=>catalog[message]?message:originals.get(message)||message;
export function t(message:string,values:unknown[]=[]):string{
 const key=sourceMessage(message);
 const translated=catalog[key]?.[language]||key;
 return translated.replace(/\{(\d+)\}/g,(_,i)=>{const text=String(values[Number(i)]??'');return language==='ar'&&text?'\u2068'+text+'\u2069':text;});
}
// Speak the fraction as a ratio, not a date or a run of digits.
export function arrivalRatio(successes:number,attempts:number,includePercent=false){
 const counts=[successes.toLocaleString(language),attempts.toLocaleString(language)];
 if(!includePercent)return t("{0} out of {1}",counts);
 const percent=(successes/attempts).toLocaleString(language,{style:'percent',maximumFractionDigits:0});
 return t("{0} out of {1}, {2}",[...counts,percent]);
}
const patterns=Object.keys(catalog).filter(key=>key.includes('{0}')).sort((a,b)=>b.replace(/\{\d+\}/g,'').length-a.replace(/\{\d+\}/g,'').length).map(key=>({key,pattern:new RegExp('^'+key.split(/\{\d+\}/).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('([\\s\\S]+?)')+'$')}));
// Only call for application-authored messages, never names, league names or user reports.
export function storedMessage(message:string):string{
 if(!message||language==='en')return message;
 if(catalog[message]||originals.has(message))return t(message);
 const memorial=/^On ([A-Za-z]+ \d{1,2}, \d{4}), ([\s\S]+) passed away\. May we keep them in our hearts\.$/.exec(message);
 if(memorial){const date=new Date(memorial[1]);if(Number.isFinite(+date))return t('On {0}, {1} passed away. May we keep them in our hearts.',[date.toLocaleDateString(language,{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'}),memorial[2]]);}
 for(const {key,pattern} of patterns){const match=pattern.exec(message);if(!match)continue;const values=match.slice(1);
  if(key.startsWith('{0} ({1})')){values[1]=values[1]==='your bird'?t('your bird'):values[1].endsWith('’s bird')?t('{0}’s bird',[values[1].slice(0,-7)]):values[1];if(values[3])values[3]=t(values[3]);if(key.includes('Points will update'))values[2]=t(values[2]);}
  if(key.startsWith('{0} is {1}'))values[1]=t(values[1]);
  if(key.startsWith('On {0},')){const date=new Date(values[0]);if(Number.isFinite(+date))values[0]=date.toLocaleDateString(language,{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});}
  if(key==='At least {0} years'||key==='{0} years')values[0]=Number(values[0]).toLocaleString(language,{minimumFractionDigits:1,maximumFractionDigits:1});
  return t(key,values);
 }
 return message;
}
export function countryName(code:string,fallback:string){
 if(language==='en'||!code||!/^[A-Z]{2}$/.test(code))return fallback;
 try{return new Intl.DisplayNames([language],{type:'region'}).of(code)||fallback;}catch{return fallback;}
}
