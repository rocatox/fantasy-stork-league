export const languages=['en','es','de','fr','ar'];
export function detectLanguage(preferred=[]){
 for(const tag of preferred){const base=String(tag).toLowerCase().split(/[-_]/)[0];if(languages.includes(base))return base;}
 return 'en';
}
export function resolveLanguage(choice,preferred=[]){return languages.includes(choice)?choice:detectLanguage(preferred);}

// Before sign-in resolves, use only a device language hint, never account keys.
// Keep the standalone offline page in sync with these rules.
export const startupLanguageKey='stork-startup-language';
export function startupChoice(){
 try{
  const hint=localStorage.getItem(startupLanguageKey);
  if(hint==='auto'||languages.includes(hint))return hint;
  const guest=JSON.parse(localStorage.getItem('stork-preferences:guest')||'null');
  if(languages.includes(guest?.language))return guest.language;
 }catch{/* Storage can be blocked or contain invalid JSON. */}
 return 'auto';
}
export function rememberLanguage(choice){
 try{localStorage.setItem(startupLanguageKey,languages.includes(choice)?choice:'auto');}catch{}
}
export function startupLanguage(){
 return resolveLanguage(startupChoice(),navigator.languages?.length?navigator.languages:[navigator.language]);
}

export function watchStartupLanguage(apply){
 const refresh=()=>apply(startupLanguage());
 refresh();
 window.addEventListener('languagechange',refresh);
 window.addEventListener('storage',refresh);
 window.addEventListener('pageshow',refresh);
 return ()=>{
  window.removeEventListener('languagechange',refresh);
  window.removeEventListener('storage',refresh);
  window.removeEventListener('pageshow',refresh);
 };
}
