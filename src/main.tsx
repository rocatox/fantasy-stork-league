import {currentRoute} from '../app/navigation';
import {scopedToken,signInDestination,watchSession} from '../lib/session-continuity.mjs';
import {maintainWorker} from '../lib/app-update.mjs';
import {watchClerkLanguage} from '../lib/clerk-localization.mjs';
import {startConfig} from '../lib/startup.mjs';
import {startupLanguage,watchStartupLanguage} from '../lib/language.mjs';
import {setLanguage,t as tr,useLocale} from '../app/locale';
import {playerUsername} from '../lib/usernames.mjs';
import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ClerkProvider,UserButton,useAuth,useUser,useClerk,useReverification} from '@clerk/react';
import StorkApp from '../app/StorkApp';
import '../app/globals.css';
import './startup.css';

function AuthenticatedApp({accountDeletionEnabled=false}:{accountDeletionEnabled?:boolean}){
 useLocale();
 const {getToken,isLoaded,isSignedIn,userId,sessionId}=useAuth();
 const {user,isLoaded:userLoaded}=useUser();
 const clerk=useClerk();
 const ready=isLoaded&&userLoaded&&(!isSignedIn||!!sessionId&&user?.id===userId);
 const signedIn=!!(ready&&isSignedIn);
 const owner=signedIn?sessionId:null;
 const monitor=React.useRef<ReturnType<typeof watchSession>|null>(null);
 const [failed,setFailed]=useState(false);
 const [slow,setSlow]=useState(false);
 const current=()=>!!owner&&clerk.session?.id===owner&&clerk.user?.id===userId;
 const token=scopedToken(getToken,current);
 const deleteAccount=useReverification(async()=>{
  const fresh=await token({skipCache:true});
  if(!fresh)throw Error('Your sign-in session is not ready. Finish signing in, then retry.');
  return fetch('/api/account',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+fresh},body:JSON.stringify({action:'delete',confirmation:'DELETE'})});
 });
 useEffect(()=>{
  if(ready){setSlow(false);return;}
  const timeout=setTimeout(()=>setSlow(true),15000);
  return ()=>clearTimeout(timeout);
 },[ready]);
 useEffect(()=>{
  setFailed(false);
  if(!owner)return;
  const task=watchSession({
   verify:()=>token({skipCache:true}),
   refresh:async()=>{if(current())await clerk.user?.reload().catch(()=>{});},
   failed:setFailed
  });
  monitor.current=task;
  return ()=>{task.stop();monitor.current=null;};
 },[owner,userId]);
 function signIn(){
  const destination=signInDestination(currentRoute(),location.hash);
  clerk.openSignIn({forceRedirectUrl:destination,signUpForceRedirectUrl:destination});
 }
 const control=signedIn
  ?<UserButton appearance={{elements:{avatarBox:{width:40,height:40},userButtonTrigger:{padding:2,minWidth:44,minHeight:44}}}}/>
  :<button className="primary" onClick={signIn} aria-label={tr("Sign in with Google or email")}><span className="signin-full">{tr("Sign in with Google or email")}</span><span className="signin-compact">{tr("Sign in")}</span></button>;
 return <>
  {((!ready&&slow)||(signedIn&&failed))&&<div className="connection-notice app-update" role="status">
   <span>{tr("We couldn’t verify your session. Reloading will discard unsaved changes.")}</span>
   <div>
    {signedIn&&<button onClick={()=>monitor.current?.retry()}>{tr("Retry")}</button>}
    <button onClick={()=>location.reload()}>{tr("Reload app")}</button>
   </div>
  </div>}
  <StorkApp key={owner||'guest'} auth={{
   deleteAccount:accountDeletionEnabled?deleteAccount:undefined,getToken:token,ready,signedIn,
   userId:signedIn?userId:null,displayName:signedIn?playerUsername(user):'',
   email:signedIn?user?.primaryEmailAddress?.emailAddress:undefined,
   preferences:signedIn?user?.unsafeMetadata?.storkSettings:undefined,
   savePreferences:async(value:any)=>{
    if(!user||!current())throw Error('Account is still loading.');
    await user.update({unsafeMetadata:{...user.unsafeMetadata,storkSettings:value}});
   },
   manageAccount:()=>clerk.openUserProfile(),signOut:()=>clerk.signOut(),signIn,control
  }}/>
 </>;
}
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
