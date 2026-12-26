import {maintainWorker} from '../lib/app-update.mjs';
import {watchClerkLanguage} from '../lib/clerk-localization.mjs';
import {startConfig} from '../lib/startup.mjs';
import {startupLanguage,watchStartupLanguage} from '../lib/language.mjs';
import {setLanguage,t as tr,useLocale} from '../app/locale';
import {playerUsername} from '../lib/usernames.mjs';
import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ClerkProvider,SignInButton,UserButton,useAuth,useUser,useClerk,useReverification} from '@clerk/react';
import StorkApp from '../app/StorkApp';
import '../app/globals.css';
import './startup.css';
function AuthenticatedApp({accountDeletionEnabled=false}:{accountDeletionEnabled?:boolean}){useLocale();const {getToken,isLoaded,isSignedIn,userId}=useAuth();const {user,isLoaded:userLoaded}=useUser();const clerk=useClerk();const deleteAccount=useReverification(async()=>{const token=await getToken({skipCache:true});return fetch('/api/account',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action:'delete',confirmation:'DELETE'})});});useEffect(()=>{const refresh=()=>{if(document.visibilityState==='visible')user?.reload().catch(()=>{});};window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);const interval=window.setInterval(refresh,60000);return()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);window.clearInterval(interval);};},[user?.id]);return <StorkApp auth={{deleteAccount:accountDeletionEnabled?deleteAccount:undefined,getToken,ready:isLoaded&&userLoaded,signedIn:isSignedIn,userId,displayName:playerUsername(user),email:user?.primaryEmailAddress?.emailAddress,preferences:user?.unsafeMetadata?.storkSettings,savePreferences:async(value:any)=>{if(!user)throw Error('Account is still loading.');await user.update({unsafeMetadata:{...user.unsafeMetadata,storkSettings:value}});},manageAccount:()=>clerk.openUserProfile(),signOut:()=>clerk.signOut(),signIn:()=>clerk.openSignIn(),control:isSignedIn?<UserButton appearance={{elements:{avatarBox:{width:40,height:40},userButtonTrigger:{padding:2,minWidth:44,minHeight:44}}}}/>:<SignInButton mode="modal"><button className="primary" aria-label={tr("Sign in with Google or email")}><span className="signin-full">{tr("Sign in with Google or email")}</span><span className="signin-compact">{tr("Sign in")}</span></button></SignInButton>}}/>;}
type ClerkLabels=NonNullable<React.ComponentProps<typeof ClerkProvider>['localization']>;
declare const __CLERK_FALLBACKS__:Record<string,ClerkLabels>;
const fallbacks=__CLERK_FALLBACKS__;
const loaders={
  en:()=>import('@clerk/localizations/en-US').then(m=>m.enUS),
  es:()=>import('@clerk/localizations/es-ES').then(m=>m.esES),
  de:()=>import('@clerk/localizations/de-DE').then(m=>m.deDE),
  fr:()=>import('@clerk/localizations/fr-FR').then(m=>m.frFR),
  ar:()=>import('@clerk/localizations/ar-SA').then(m=>m.arSA)
};
function LocalizedAuthRoot({publishableKey,accountDeletionEnabled}:any){
  const locale=useLocale() as keyof typeof loaders;
  const [loaded,setLoaded]=useState<{locale:string,labels:ClerkLabels}>();
  const fallback=fallbacks[locale];
  useEffect(()=>watchClerkLanguage(loaders[locale],fallback,
    (labels:ClerkLabels)=>setLoaded({locale,labels})),[locale,fallback]);
  // Select synchronously so a slow download cannot leave the last language visible.
  const localization=loaded?.locale===locale?loaded.labels:fallback;
  return <ClerkProvider publishableKey={publishableKey} localization={localization}>
    <AuthenticatedApp accountDeletionEnabled={accountDeletionEnabled}/>
  </ClerkProvider>;
}

type StartupState =
  | {status:'loading'}
  | {status:'failed', retrying:boolean}
  | {status:'ready', config:{publishableKey:string|null, accountDeletionEnabled:boolean}};

function Startup(){
  const locale=useLocale();
  const [state,setState]=useState<StartupState>({status:'loading'});
  const ready=state.status==='ready';
  React.useLayoutEffect(()=>{if(!ready)return watchStartupLanguage(setLanguage);},[ready]);
  const controller=React.useRef<ReturnType<typeof startConfig>|null>(null);
  useEffect(()=>{
    const task=startConfig(setState);
    controller.current=task;
    return task.stop;
  },[]);
  if(state.status==='ready'){
    if(state.config.publishableKey)return <LocalizedAuthRoot {...state.config}/>;
    return <StorkApp auth={{ready:true,signedIn:false,signIn:()=>location.reload(),
      control:<button onClick={()=>location.reload()}>{tr("Retry sign-in")}</button>}}/>;
  }
  return <main className="app-start" lang={locale} dir={locale==='ar'?'rtl':'ltr'}>
    <div className="start-mark" aria-hidden="true">
      <img src="/spread-wing-96-v1.png" width="84" height="84" alt=""/>
    </div>
    <h1 lang="en" dir="ltr"><span>Fantasy</span> Stork League</h1>
    {state.status==='loading'&&<div className="start-route" aria-hidden="true"/>}
    <p role="status">{state.status==='loading'?tr("Loading…"):state.retrying
      ?tr("We couldn’t load the app. We’ll retry automatically.")
      :tr("We couldn’t load the app. Check your connection and try again.")}</p>
    {state.status==='failed'&&<button className="primary" onClick={()=>controller.current?.retry()}>{tr("Retry")}</button>}
  </main>;
}

setLanguage(startupLanguage());
maintainWorker();
createRoot(document.getElementById('root')!).render(<Startup/>);
