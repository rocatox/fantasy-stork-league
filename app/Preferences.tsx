import InstallApp from './InstallApp';
import {t as tr,useLocale} from './locale';
import {rememberLanguage,resolveLanguage,watchStartupLanguage} from '../lib/language.mjs';
import {setLanguage} from './locale';
import DeleteAccount from './DeleteAccount';
import AccountPrivacy from './AccountPrivacy';
import HelpSettings from './HelpSettings';
import {NotificationSettings} from './Notifications';
import {createContext,useContext,useEffect,useLayoutEffect,useState,useRef} from 'react';
import {defaults,preferences,distanceValue} from '../lib/preferences.mjs';
import './Settings.css';
import {watchDevicePreferences,resolvedPreferences} from '../lib/device-preferences.mjs';
const Context=createContext<any>({...defaults,reduced:false,dark:false,distance:(n:number)=>distanceValue(n,'mi')});
export const usePreferences=()=>useContext(Context);
function readPreferences(auth:any,key:string){let local,guest;try{local=JSON.parse(localStorage.getItem(key)||'null');guest=JSON.parse(localStorage.getItem('stork-preferences:guest')||'null');}catch{}const saved=auth?.preferences||local||{};return preferences({...saved,language:saved.language??guest?.language});}
export function PreferencesProvider({auth,children}:any){useLocale();
 const key='stork-preferences:'+ (auth?.userId||'guest');
 const [value,setValue]=useState(()=>readPreferences(auth,key)),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const [systemDark,setDark]=useState(()=>matchMedia('(prefers-color-scheme: dark)').matches),[systemReduced,setReduced]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches);
 const owner=useRef(key);owner.current=key;
 useEffect(()=>watchDevicePreferences(window,document,({dark,reduced}:any)=>{setDark(dark);setReduced(reduced);}),[]);
 // Reset before committing effects so a newly resolved session never saves the previous language.
 const source=JSON.stringify([key,auth?.preferences||null]);
 const [loadedSource,setLoadedSource]=useState(source);
 if(loadedSource!==source){
  setLoadedSource(source);
  setValue(readPreferences(auth,key));
  setSaving(false);
  setError('');
 }
 const [browserLanguages,setBrowserLanguages]=useState(()=>navigator.languages?.length?[...navigator.languages]:[navigator.language]);
 useEffect(()=>{const change=()=>setBrowserLanguages(navigator.languages?.length?[...navigator.languages]:[navigator.language]);window.addEventListener('languagechange',change);return()=>window.removeEventListener('languagechange',change);},[]);
 const locale=resolveLanguage(value.language,browserLanguages);
 // Apply document direction before the toolbar and results are painted.
 const ready=auth?.ready!==false;
 useLayoutEffect(()=>{
  if(!ready)return watchStartupLanguage(setLanguage);
  setLanguage(locale);
  rememberLanguage(value.language);
 },[ready,locale,value.language]);
 const {dark,reduced}=resolvedPreferences(value,{dark:systemDark,reduced:systemReduced});
 useLayoutEffect(()=>{document.documentElement.dataset.theme=dark?'dark':'light';document.documentElement.dataset.reducedMotion=String(reduced);},[dark,reduced]);
 async function update(patch:any){
  const next=preferences({...value,...patch}),current=key;
  setValue(next);
  setError('');
  let savedLocally=false;
  try{
   localStorage.setItem(key,JSON.stringify(next));
   savedLocally=true;
  }catch{setError('Device storage is unavailable.');}
  if(auth?.signedIn&&auth?.savePreferences){
   setSaving(true);
   try{await auth.savePreferences(next);}
   catch{
    if(owner.current===current)setError(savedLocally
     ?'Saved on this device; account sync failed. Try saving again.'
     :'Device storage is unavailable and account sync failed. Try saving again.');
   }finally{if(owner.current===current)setSaving(false);}
  }
 }
 return <Context.Provider value={{...value,locale,dark,reduced,systemDark,saving,error,update,distance:(n:number)=>distanceValue(n,value.units,locale)}}>{children}</Context.Provider>;
}
export default function Settings({auth,onClose,onRules}:any){useLocale();const p=usePreferences();return <section className="settings-page" aria-labelledby="settings-heading"><div className="settings-heading"><div className="settings-title"><h1 id="settings-heading">{tr("Settings")}</h1><div className="settings-actions"><button type="button" className="settings-rules" onClick={onRules}>{tr("How to play")}</button><button type="button" className="settings-close" onClick={onClose} aria-label={tr("Close settings")} title={tr("Close settings")}>×</button></div></div>{!auth?.signedIn&&<p>{tr("Preferences are saved on this device. Sign in to sync across devices.")}</p>}</div><section className="settings-card"><h2>{tr("Look & feel")}</h2><label className="settings-row"><span><b>{tr("Language")}</b></span><select aria-label={tr("Website language")} value={p.language} disabled={p.saving} onChange={e=>p.update({language:e.target.value})}><option value="auto">{tr("Automatic (browser preference)")}</option><option value="en" lang="en">English</option><option value="es" lang="es">Español</option><option value="de" lang="de">Deutsch</option><option value="fr" lang="fr">Français</option><option value="ar" lang="ar">العربية</option></select></label><fieldset disabled={p.saving}><legend>{tr("Appearance")}</legend><div className="settings-segments">{['light','dark','system'].map(v=><button type="button" key={v} aria-pressed={p.appearance===v} onClick={()=>p.update({appearance:v})}>{tr(v[0].toUpperCase()+v.slice(1))}</button>)}</div></fieldset><label className="settings-row"><span><b>{tr("Motion")}</b><small>{tr("Reduce automatic map zooms and interface animation.")}</small></span><select aria-label={tr("Motion preference")} disabled={p.saving} value={p.motion} onChange={e=>p.update({motion:e.target.value})}><option value="system">{tr("Use device setting")}</option><option value="reduce">{tr("Reduced motion")}</option><option value="full">{tr("Full motion")}</option></select></label><label className="settings-row"><span><b>{tr("Distance units")}</b><small>{tr("Used throughout scouting and bird profiles.")}</small></span><select aria-label={tr("Distance units")} disabled={p.saving} value={p.units} onChange={e=>p.update({units:e.target.value})}><option value="mi">{tr("Miles")}</option><option value="km">{tr("Kilometres")}</option></select></label>{(p.saving||p.error)&&<div className="settings-save" role="status">{p.saving?tr("Saving…"):tr(p.error)}{p.error&&auth?.signedIn&&<button onClick={()=>p.update({})}>{tr("Retry save")}</button>}</div>}</section><InstallApp/><NotificationSettings/><section className="settings-card"><h2>{tr("Account")}</h2>{auth?.signedIn?<div className="settings-account-row"><div className="settings-account"><b>{auth.displayName||tr("Your account")}</b><span>{auth.email}</span></div><div className="settings-account-actions"><button onClick={()=>auth.manageAccount?.()}>{tr("Manage account")}</button><button onClick={()=>auth.signOut?.()}>{tr("Sign out")}</button></div></div>:<><p>{tr("Sign in to manage your account and keep preferences across devices.")}</p><button className="primary" onClick={()=>auth?.signIn?.()} disabled={!auth?.ready}>{tr("Sign in")}</button></>}<AccountPrivacy auth={auth}/>{auth?.signedIn&&auth?.deleteAccount&&<DeleteAccount auth={auth}/>}</section><HelpSettings auth={auth}/></section>;}
