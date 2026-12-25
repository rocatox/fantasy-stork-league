import {createContext,useContext,useEffect,useRef} from 'react';
import {t as tr,useLocale} from './locale';
import './ConnectionNotice.css';

export type ConnectionState='online'|'offline'|'checking'|'failed';
export const ConnectionContext=createContext<{state:ConnectionState,retry:()=>void}>({state:'online',retry:()=>{}});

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
