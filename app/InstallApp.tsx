import {useSyncExternalStore} from 'react';
import {t as tr,useLocale} from './locale';

type InstallPrompt=Event & {prompt:()=>Promise<unknown>};
const mode=window.matchMedia('(display-mode: standalone), (display-mode: minimal-ui), (display-mode: window-controls-overlay)');
const listeners=new Set<()=>void>();
const notify=()=>listeners.forEach(listener=>listener());
let offer:InstallPrompt|null=null;
let installed=false;
function state(){
 if(installed||mode.matches||(navigator as Navigator & {standalone?:boolean}).standalone)return 'installed';
 return offer?'available':'manual';
}
function subscribe(listener:()=>void){
 listeners.add(listener);
 return ()=>{listeners.delete(listener);};
}

// The browser may offer installation before Settings opens. Keep the
// single-use event in memory only and prompt exclusively from a click.
window.addEventListener('beforeinstallprompt',event=>{
 const prompt=event as InstallPrompt;
 if(typeof prompt.prompt!=='function'||state()==='installed')return;
 event.preventDefault();
 offer=prompt;
 notify();
});
window.addEventListener('appinstalled',()=>{installed=true;offer=null;notify();});
mode.addEventListener('change',notify);
async function install(){
 const event=offer;
 if(!event)return;
 offer=null;
 notify();
 try{await event.prompt();}catch{/* Manual instructions remain available. */}
}

function guide(){
 const ua=navigator.userAgent;
 if(/iPhone|iPad|iPod/.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1)){
  return {device:/iPhone|iPod/.test(ua)?'iPhone · Safari':'iPad · Safari',steps:[
   tr("In Safari, tap Share. You may need to open the page menu first."),
   tr("Scroll down and tap Add to Home Screen."),
   tr("Turn on Open as Web App if shown, then tap Add.")
  ]};
 }
 if(/Android/.test(ua))return {device:'Android · Chrome',steps:[
  tr("Open this site in Chrome and tap the menu (⋮)."),
  tr("Choose Install and create shortcut or Add to Home screen."),
  tr("Tap Install and confirm.")
 ]};
 if(/Macintosh/.test(ua)&&/Safari/.test(ua)&&!/Chrome|Chromium/.test(ua))return {device:'Mac · Safari',steps:[
  tr("In Safari, click Share in the toolbar."),
  tr("Choose Add to Dock, then click Add.")
 ]};
 return {device:'Chrome',steps:[
  tr("In Chrome, open the menu (⋮) and choose Cast, save, and share."),
  tr("Select Install page as app, then confirm.")
 ]};
}

export default function InstallApp(){
 useLocale();
 const status=useSyncExternalStore(subscribe,state);
 if(status==='installed')return null;
 const {device,steps}=guide();
 return <details className="settings-card help-disclosure install-app">
  <summary>
   <img src="/spread-wing-96-v1.png" alt="" width="36" height="36"/>
   <span>{tr("Install app")}<bdi dir="ltr">{device}</bdi></span>
   <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
  </summary>
  {status==='available'&&<button type="button" className="primary" onClick={install}>{tr("Install now")}</button>}
  <ol>{steps.map((step,i)=><li key={i}>{step}</li>)}</ol>
 </details>;
}
