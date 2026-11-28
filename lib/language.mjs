export const languages=['en','es','de','fr','ar'];
export function detectLanguage(preferred=[]){
 for(const tag of preferred){const base=String(tag).toLowerCase().split(/[-_]/)[0];if(languages.includes(base))return base;}
 return 'en';
}
export function resolveLanguage(choice,preferred=[]){return languages.includes(choice)?choice:detectLanguage(preferred);}
