import React from 'react';import {createRoot} from 'react-dom/client';import StorkApp from '../../app/StorkApp';import '../../app/globals.css';
const auth={deleteAccount:async()=>fetch('/api/account',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'delete',confirmation:'DELETE'})}),ready:true,signedIn:true,userId:'audit-alice',displayName:new URLSearchParams(location.search).has('longAccount')?'LongUsername123':'Alice',email:new URLSearchParams(location.search).has('longAccount')?'a'.repeat(64)+'@'+'b'.repeat(63)+'.'+'c'.repeat(50)+'.example.test':'alice@example.test',getToken:async()=> 'synthetic-local-only',savePreferences:async(p:any)=>{if((window as any).failPreference)throw Error('Could not save preferences. Retry.');},manageAccount:()=>{},signOut:()=>{},control:<button>Audit account</button>};
const root=createRoot(document.getElementById('root')!);
root.render(<StorkApp auth={auth}/>);
window.addEventListener('fixture-account',event=>{
  const userId=(event as CustomEvent<string>).detail;
  root.render(<StorkApp auth={{...auth,userId,signedIn:!!userId}}/>);
});
