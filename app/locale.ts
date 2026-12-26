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
const pluralRules=new Map<string,Intl.PluralRules>();
export function pluralForm(value:number){
 let rules=pluralRules.get(language);
 if(!rules){rules=new Intl.PluralRules(language);pluralRules.set(language,rules);}
 return rules.select(value);
}

// Arabic singular and dual phrases already express the count.
const counts={
 bird:['{0} bird','{0} birds','طائر واحد','طائران','{0} طيور'],
 stork:['{0} stork','{0} storks','لقلق واحد','لقلقان','{0} لقالق'],
 player:['{0} player','{0} players','لاعب واحد','لاعبان','{0} لاعبين'],
 pick:['{0} pick','{0} picks','دور واحد','دوران','{0} أدوار'],
 each:['{0} stork each','{0} storks each','لقلق واحد لكل لاعب','لقلقان لكل لاعب','{0} لقالق لكل لاعب'],
 drafted:['{0} stork drafted per player','{0} storks drafted per player','لقلق واحد مختار لكل لاعب','لقلقان مختاران لكل لاعب','{0} لقالق مختارة لكل لاعب'],
 history:['{0} year of recorded movement to scout','{0} years of recorded movement to scout','سنة واحدة من الحركة المسجّلة للاستكشاف','سنتان من الحركة المسجّلة للاستكشاف','{0} سنوات من الحركة المسجّلة للاستكشاف']
} as const;
export function quantity(kind:keyof typeof counts,value:number){
 const [one,other,arabicOne,two,few]=counts[kind],form=pluralForm(value);
 const phrase=language==='ar'?({one:arabicOne,two,few,zero:one,many:other,other:one})[form]:form==='one'?one:other;
 return t(phrase,[value.toLocaleString(language)]);
}

export function ageLabel(stamp:string,now:number){
 const hours=Math.max(0,Math.floor((now-Date.parse(stamp))/3600000));
 if(!Number.isFinite(hours))return t("Unknown");
 if(hours<1)return t("Under 1h");
 const days=Math.floor(hours/24);
 if(language==='ar'||language==='de')return new Intl.RelativeTimeFormat(language,{style:'short'}).format(-(days||hours),days?'day':'hour');
 return days?days+t("d ago"):hours+t("h ago");
}

export function spreadLabel(days:number){
 if(language==='ar')return days.toLocaleString(language,{style:'unit',unit:'day',unitDisplay:'long',maximumFractionDigits:1});
 return days.toLocaleString(language,{maximumFractionDigits:1})+' '+t('d');
}

export function shortPoints(value:number){
 const form=pluralForm(value);
 return language==='ar'&&form==='few'?'نقاط':t(form==='one'?'pt':'pts');
}

// Speak the fraction as a ratio, not a date or a run of digits.
export function arrivalRatio(successes:number,attempts:number,includePercent=false){
 const counts=[successes.toLocaleString(language),attempts.toLocaleString(language)];
 if(!includePercent)return t("{0} out of {1}",counts);
 const percent=(successes/attempts).toLocaleString(language,{style:'percent',maximumFractionDigits:0});
 return t("{0} out of {1}, {2}",[...counts,percent]);
}
const patterns=Object.keys(catalog).filter(key=>key.includes('{0}')).sort((a,b)=>b.replace(/\{\d+\}/g,'').length-a.replace(/\{\d+\}/g,'').length).map(key=>({key,pattern:new RegExp('^'+key.split(/\{\d+\}/).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('([\\s\\S]+?)')+'$')}));
const managerLabel=(value:string)=>value==='A manager'||value==='Deleted manager'?t(value):value;
const scoreNumber=(value:string)=>Number(value).toLocaleString(language,{maximumFractionDigits:10});

// Resolve the existing wire format without changing stored events or player names.
function finalResult(message:string){
 const result=/^Your flock finished (#\d+|the race) with (\d+(?:\.\d+)?) points?\.$/.exec(message);
 if(!result)return null;
 const [,place,points]=result,single=pluralForm(Number(points))==='one';
 const total=scoreNumber(points);
 if(language==='ar'&&pluralForm(Number(points))==='few'){
  return place==='the race'?t('أنهى سربك السباق بمجموع {0} نقاط.',[total]):t('أنهى سربك في المركز {0} بمجموع {1} نقاط.',['#'+scoreNumber(place.slice(1)),total]);
 }
 if(place==='the race')return single?t('Your flock finished the race with {0} point.',[total]):t('Your flock finished the race with {0} points.',[total]);
 const rank='#'+scoreNumber(place.slice(1));
 return single?t('Your flock finished {0} with {1} point.',[rank,total]):t('Your flock finished {0} with {1} points.',[rank,total]);
}


// Keep the message key in state so a language change also updates open errors.
// A connection failure during a write cannot tell us whether it committed.
export function requestError(error:unknown,operation:'read'|'write',fallback='Unavailable'){
 const message=typeof error==='string'?error:
  error&&typeof error==='object'&&'message' in error&&typeof error.message==='string'?error.message:'';
 if(/^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource|Network request failed|The Internet connection appears to be offline|The network connection was lost)\.?$/i.test(message)){
  return operation==='write'
   ?'The connection was interrupted. Refresh to check whether your change was saved before trying again.'
   :'Check your connection and retry.';
 }
 return message||fallback;
}

// Only call for application-authored messages, never names, league names or user reports.
export function storedMessage(message:string):string{
 if(!message)return message;
 if(message.startsWith('Your flock finished ')){
  const result=finalResult(message);
  if(result)return result;
 }
 const age=/^(At least )?(\d+(?:\.\d+)?) years?$/.exec(message);
 if(age){
  const n=Number(age[2]),form=pluralForm(n);
  const value=n.toLocaleString(language,{minimumFractionDigits:1,maximumFractionDigits:1});
  if(language==='ar'&&form==='few')return t(age[1]?'{0} سنوات على الأقل':'{0} سنوات',[value]);
  return t(age[1]?(form==='one'?'At least {0} year':'At least {0} years'):(form==='one'?'{0} year':'{0} years'),[value]);
 }
 if(language==='en'&&!/\): \d+(?:\.\d+)? points?\. /.test(message))return message;
 // The API appends a diagnostic code to session errors. Keep it intact.
 const session=/^(.+\.) (\([a-zA-Z0-9-]{1,80}\))$/.exec(message);
 if(session&&catalog[session[1]])return t(session[1])+' '+session[2];
 const trade=/^(.+?) → (.+?)\.(?: (.+)\.)?$/.exec(message);
 if(trade)return managerLabel(trade[1])+' → '+managerLabel(trade[2])+'.'+(trade[3]?' '+t(trade[3])+'.':'');
 if(catalog[message]||originals.has(message))return t(message);
 const memorial=/^On ([A-Za-z]+ \d{1,2}, \d{4}), ([\s\S]+) passed away\. May we keep them in our hearts\.$/.exec(message);
 if(memorial){const date=new Date(memorial[1]);if(Number.isFinite(+date))return t('On {0}, {1} passed away. May we keep them in our hearts.',[date.toLocaleDateString(language,{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'}),memorial[2]]);}
 for(const {key,pattern} of patterns){const match=pattern.exec(message);if(!match)continue;const values=match.slice(1);
  if(key==='{0} joined your league.'||key==='{0} offered a trade. Review the birds in your league.')values[0]=managerLabel(values[0]);
  if(key.startsWith('{0} ({1})')){
   if(values[1]==='your bird')values[1]=t('your bird');
   else if(values[1].endsWith('’s bird'))values[1]=t('{0}’s bird',[managerLabel(values[1].slice(0,-7))]);
   if(values[3]){
    values[3]=t(values[3]);
    if(/^\d+(?:\.\d+)?$/.test(values[2])&&/ points?\./.test(key)){
     const form=pluralForm(Number(values[2]));
     values[2]=scoreNumber(values[2]);
     if(language==='ar'&&form==='few')return t('{0} ({1}): {2} نقاط. {3}',values);
     return t(form==='one'?'{0} ({1}): {2} point. {3}':'{0} ({1}): {2} points. {3}',values);
    }
   }
   if(key.includes('Points will update'))values[2]=t(values[2]);
  }
  if(key.startsWith('{0} is {1}'))values[1]=t(values[1]);
  if(key.startsWith('On {0},')){const date=new Date(values[0]);if(Number.isFinite(+date))values[0]=date.toLocaleDateString(language,{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});}
  return t(key,values);
 }
 return message;
}
export function countryName(code:string,fallback:string){
 if(language==='en'||!code||!/^[A-Z]{2}$/.test(code))return fallback;
 try{return new Intl.DisplayNames([language],{type:'region'}).of(code)||fallback;}catch{return fallback;}
}
