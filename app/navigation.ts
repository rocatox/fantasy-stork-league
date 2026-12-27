import {useEffect,useRef} from 'react';

const views=['map','birds','leagues','settings','rules'];
export function currentRoute(){
 const params=new URLSearchParams(location.search);
 const explicit=params.get('view');
 const invite=params.get('invite')||'';
 let view=explicit;
 if(invite)view='leagues';
 else if(!views.includes(view)){
  if(params.has('league'))view='leagues';
  else if(params.has('bird'))view='map';
  else {
   try{view=sessionStorage.getItem('stork-view');}catch{}
   if(!views.includes(view))view='map';
  }
 }
 const league=view==='leagues'&&!invite?params.get('league')||'':'';
 const bird=view==='map'||league?params.get('bird')||'':'';
 return {view,league,bird,invite};
}

// Only explicit navigation pushes. Keep the browser's first entry intact so
// Back from a direct link can leave the app. Never serialize gameplay state.
export function routeTo(view:string,league='',bird='',mode:'open'|'replace'|'close'='open'){
 const current=currentRoute();
 const url=new URL(location.href);
 const p=url.searchParams;
 if(view!=='leagues')league='';
 p.set('view',view);
 if(league)p.set('league',league);else p.delete('league');
 if(bird)p.set('bird',bird);else p.delete('bird');
 if(view!=='leagues'||league)p.delete('invite');
 if(league!==current.league&&url.hash.startsWith('#proposal='))url.hash='';
 const state=history.state;
 if(mode==='close'&&state?.storkParent===JSON.stringify([view,league,bird])){
  history.back();
  return true;
 }
 if(url.href===location.href)return false;
 const switchingBird=current.bird&&bird&&current.view===view&&current.league===league;
 if(mode==='open'&&!switchingBird)history.pushState({storkParent:JSON.stringify([current.view,current.league,current.bird])},'',url);
 else history.replaceState(state,'',url);
 return false;
}

// Android routes system Back to close requests before traversing history.
// Native modal dialogs already participate in that stack.
export function useBackDismiss(open:boolean,dismiss:()=>void){
 const latest=useRef(dismiss);
 latest.current=dismiss;
 useEffect(()=>{
  if(!open||!('CloseWatcher' in window))return;
  const watcher=new (window.CloseWatcher as new()=>EventTarget & {destroy():void})();
  watcher.addEventListener('close',()=>latest.current());
  return ()=>watcher.destroy();
 },[open]);
}
