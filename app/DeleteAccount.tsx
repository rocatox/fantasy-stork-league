import {startupLanguageKey} from '../lib/language.mjs';
import {t as tr,useLocale,requestError,storedMessage} from './locale';
import {useRef,useState} from 'react';
export default function DeleteAccount({auth}:any){useLocale();
 const [confirmation,setConfirmation]=useState(''),[busy,setBusy]=useState(false),[accepted,setAccepted]=useState(false),[error,setError]=useState('');
 const sending=useRef(false);
 async function submit(e:React.FormEvent){
  e.preventDefault();if(sending.current||confirmation!=='DELETE')return;sending.current=true;setBusy(true);setError('');
  try{
   const response=await auth.deleteAccount();if(!response)return;
   const result=await response.json();if(!response.ok||!result.accepted)throw Error(result.error||tr("Deletion could not be started. Please try again."));
   setAccepted(true);
   // Browser-local data is separate from Clerk/database storage. Other
   // devices cannot have their local browser storage erased remotely.
   try{localStorage.removeItem(startupLanguageKey);localStorage.removeItem('stork-preferences:'+auth.userId);localStorage.removeItem('stork-stars-v1');sessionStorage.removeItem('stork-view');}catch{}
   await auth.signOut?.();
  }catch(e:any){setError(requestError(e,'write',"Deletion could not be started. Please try again."));}
  finally{sending.current=false;setBusy(false);}
 }
 return <details className="help-disclosure account-delete"><summary>{tr("Delete account")} <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7 5 5 5-5"/></svg></summary>
  {accepted?<p role="status">{tr("Deletion has started. Account access and future app email are blocked; cleanup will continue automatically. You can close this page.")}</p>:<form className="bug-form" onSubmit={submit}>
   <p>{tr("This permanently deletes your account, private lists, preferences, notifications and reports. Invite-stage membership is removed. Hosting passes to the longest-standing remaining manager, or the first remaining manager in stored order for older leagues without join-order records. An empty league is disbanded.")}</p>
   <p>{tr("During a draft, your seat and picks are removed. Other managers keep their picks and order. The league closes if fewer than two remain. After the draft, your roster and results stay under")} <b>{tr("Deleted manager")}</b>{tr(". Pending trades involving you are cancelled. An unfinished draft still expires at the normal deadline. Encrypted backup copies expire through backup rotation; already delivered emails cannot be recalled.")}</p>
   <p>{tr("If you delete your account during the draft, your storks stay unavailable in that league and do not score.")}</p>
   <p>{tr("You will be signed out. Cleanup runs automatically and retries temporary failures. This cannot be undone.")}</p>
   <label className="deletion-confirmation">{tr("Type DELETE to confirm")}<input dir="auto" value={confirmation} onChange={e=>setConfirmation(e.target.value)} autoComplete="off" spellCheck={false} maxLength={6} disabled={busy} required/></label>
   {error&&<p className="bug-error" role="alert">{storedMessage(error)}</p>}<div className="bug-actions"><button type="submit" disabled={busy||confirmation!=='DELETE'||!auth?.deleteAccount}>{busy?tr("Starting deletion…"):tr("Permanently delete my account")}</button></div>
  </form>}
 </details>;
}
