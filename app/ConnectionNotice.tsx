import {createContext,useContext,useEffect,useRef,useState} from 'react';
import {watchUpdates} from '../lib/app-update.mjs';
import {t as tr,useLocale} from './locale';
import './ConnectionNotice.css';

export type ConnectionState='online'|'offline'|'checking'|'failed';
export const ConnectionContext=createContext<{state:ConnectionState,retry:()=>void}>({state:'online',retry:()=>{}});

export function UpdateNotice({busy}:{busy:boolean}){
 useLocale();
 const {state}=useContext(ConnectionContext);
 const [available,setAvailable]=useState<string|null>(null);
 const [dismissed,setDismissed]=useState<string|null>(null);
 useEffect(()=>watchUpdates(document.querySelector<HTMLMetaElement>('meta[name="app-version"]')?.content,setAvailable),[]);
  if(state!=='online'||!available||available===dismissed||busy)return null;
  return <div className="connection-notice app-update" role="status">
   <span>{tr("An update is available. Reload when you’re ready. Unsaved changes will be lost.")}</span>
   <div>
    <button onClick={()=>{if(navigator.onLine!==false)location.reload();}}>{tr("Reload app")}</button>
    <button onClick={()=>setDismissed(available)}>{tr("Later")}</button>
   </div>
  </div>;
}

export default function ConnectionNotice(){
 useLocale();
 const {state,retry}=useContext(ConnectionContext);
 if(state==='online')return null;
 return <div className="connection-notice" role="status">
  <span>{state==='offline'?tr("You’re offline. League actions are paused."):
   state==='checking'?tr("Reconnected. Checking for updates…"):
   tr("Couldn’t refresh. League actions are still paused.")}</span>
  {state==='failed'&&<button type="button" onClick={retry}>{tr("Retry")}</button>}
 </div>;
}

export function useRetryOnReconnect(failed:boolean,retry:()=>void){
 const {state}=useContext(ConnectionContext);
 const previous=useRef(state);
 useEffect(()=>{
  const recovered=state==='online'&&previous.current!=='online';
  previous.current=state;
  if(recovered&&failed)retry();
 },[state,failed,retry]);
}
