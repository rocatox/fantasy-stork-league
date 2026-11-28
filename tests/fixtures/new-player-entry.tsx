import React,{useState} from 'react';
import {t,useLocale} from '../../app/locale';
import{createRoot}from'react-dom/client';
import StorkApp from '../../app/StorkApp';
import{playerUsername}from'../../lib/usernames.mjs';
import '../../app/globals.css';
// Simulate only the external identity-provider boundary, never a real account.
function Fixture(){
 useLocale();
 const [signedIn,setSignedIn]=useState(false),[username,setUsername]=useState('');
 (window as any).setFixtureUsername=setUsername;
 const signIn=()=>setSignedIn(true);
 const auth={ready:true,signedIn,userId:signedIn?'new-player':null,displayName:playerUsername({username}),email:'player@example.test',getToken:async()=>signedIn?'isolated-player-token':null,signIn,signOut:()=>setSignedIn(false),manageAccount:()=>{},deleteAccount:async()=>{(window as any).fixtureDeleteCalls=((window as any).fixtureDeleteCalls||0)+1;return new Response(JSON.stringify({accepted:true}),{status:200});},savePreferences:async()=>{},control:<button onClick={signIn} aria-label={signedIn?'Isolated account':'Sign in with Google or email'}>{signedIn?'NP':t('Sign in')}</button>};
 return <StorkApp auth={auth}/>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
