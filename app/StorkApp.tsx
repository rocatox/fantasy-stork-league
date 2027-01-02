import {currentRoute,routeTo} from './navigation';
import ConnectionNotice,{ConnectionContext,UpdateNotice,type ConnectionState} from './ConnectionNotice';
import {watchConnection} from '../lib/connection.mjs';
import PhotoAttribution from './PhotoAttribution';
import {quantity,ageLabel,arrivalRatio,localizedDate,t as tr,useLocale,currentLocale,requestError,storedMessage,countryName} from './locale';
import {fetchWithTimeout} from '../lib/request-timeout.mjs';
import {navigationRead} from '../lib/navigation-read.mjs';
import {deferredView} from './DeferredView';
import {NotificationsProvider,NotificationBell,useNotifications} from './Notifications';
import Settings,{PreferencesProvider,usePreferences} from './Preferences';
import FilterMenu,{SortFilter} from './FilterMenu';
import {StarSymbol} from './ListIcon';
'use client';
import {birdName} from '../lib/bird-name.mjs';
import {useEffect,useLayoutEffect,useState,useRef,useMemo,useCallback} from 'react';
import {mapPriority} from '../lib/map-priority.mjs';
import {submitLeagueAction} from '../lib/league-action.mjs';
import {authenticatedFetch} from '../lib/authenticated-fetch.mjs';
import {asOf as initialAsOf,studies,attribution} from '../data/seed.json';
import {loadFullTrail} from '../lib/trail-loader';
import {ScoutListsProvider,ListFilter,useScoutLists,BirdListMarks} from './ScoutLists';
import BirdProfile from './BirdProfile';
import ScoutProfiles from './ScoutProfiles';
import RecentMigrationMap,{useRecentTrails} from './RecentMigrationMap';
import LeagueMap from './LeagueMap';
import {birdStatus} from '../lib/bird-lifecycle.mjs';
import {watchSeasonClock} from '../lib/season-clock.mjs';
import {easternParts,syncPolicy,shouldDisband} from '../lib/sync-policy.mjs';
import {eligible,cutoff,unavailableBirdIds} from '../lib/rules.mjs';
import {explorerBirds,explorerColor,compareBirds,leagueMapBirds} from '../lib/map-birds.mjs';
import Portrait from './Portrait';
const HowToPlay=deferredView(()=>import('./HowToPlay'));
const LeagueHub=deferredView(()=>import('./LeagueHub'));
const colors=['#c29a34','#4278bf','#7956b8','#d94f54','#649d36','#ed7c31','#98704f','#e78eac'];
const short=birdName;
const fmt=(s:string)=>localizedDate(new Date(s),{dateStyle:'medium',timeStyle:'short'});
export default function StorkApp({auth}: {auth?:any}){useLocale();return <PreferencesProvider auth={auth}><NotificationsProvider auth={auth}><ScoutListsProvider auth={auth}><StorkContent auth={auth}/></ScoutListsProvider></NotificationsProvider></PreferencesProvider>;}
// A persistent, polite region avoids reading every keystroke or announcing
// the entire list on background refreshes. Never move keyboard focus.
function ResultStatus({count}:{count:number|null}){
 useLocale();
 const [message,setMessage]=useState('');
 const result=count===null?'':count===0?tr("No storks match these filters."):tr("Matching storks: {0}",[count.toLocaleString(currentLocale())]);
 useEffect(()=>{
  if(!result){setMessage('');return;}
  const timer=setTimeout(()=>setMessage(result),350);
  return ()=>clearTimeout(timer);
 },[result]);
 return <span className="sr-only" role="status" aria-atomic="true">{message}</span>;
}
function StorkContent({auth}: {auth?:any}){useLocale();
 const notifications=useNotifications();
 const scoutLists=useScoutLists();const prefs=usePreferences();
 // Delayed reveals can run after the device motion preference changed.
 const scrollBehavior=useRef<ScrollBehavior>('instant');
 useLayoutEffect(()=>{scrollBehavior.current=prefs.reduced?'instant':'smooth';},[prefs.reduced]);
 const [starred,setStarred]=useState<string[]>(()=>{try{const value=JSON.parse(localStorage.getItem('stork-stars-v1')||'[]');return Array.isArray(value)?value.filter((id:any)=>typeof id==='string'):[];}catch{return [];}});
 const [starredOnly,setStarredOnly]=useState(false);
 function toggleStar(id:string){setStarred(previous=>{const next=previous.includes(id)?previous.filter(x=>x!==id):[...previous,id];try{localStorage.setItem('stork-stars-v1',JSON.stringify(next));}catch{setMessage(tr("Your star is saved for this visit, but browser storage is unavailable."));}return next;});}
 const [timelineTarget,setTimelineTarget]=useState<HTMLDivElement|null>(null);
 const keyboardMap=useRef<SVGSVGElement|null>(null);
 const mapExplorerRef=useRef<HTMLDivElement>(null),showMapRef=useRef(false);
 const scoutingListRef=useRef<HTMLElement>(null),scoutOrderRef=useRef<any>(null);
 const authRef=useRef(auth);authRef.current=auth;
 async function authFetch(url:string,options:RequestInit={}){return authenticatedFetch(authRef.current?.getToken,url,{...options,retryUnauthorized:options.method!=='POST'});}
 const actionPending=useRef(false);const [trackingError,setTrackingError]=useState(false);
 const signedIn=!!auth?.signedIn;const leagueRequest=useRef(0),rosterRequest=useRef(0);const [leagueError,setLeagueError]=useState('');
 const [syncInfo,setSyncInfo]=useState<any>({syncActive:false,sources:[],asOf:initialAsOf}); const profileRef=useRef<HTMLElement>(null); const [trail,setTrail]=useState<any>(null); const [trailStatus,setTrailStatus]=useState(''),[trailRetry,setTrailRetry]=useState(0);
 const [birds,setBirds]=useState<any[]>([]),[view,setView]=useState(()=>currentRoute().view),[selected,setSelected]=useState<any>(null),[query,setQuery]=useState(''),[only,setOnly]=useState(true),[loadedLeagues,setLeagues]=useState<any[]>([]),[leagueId,setLeagueId]=useState(()=>currentRoute().league),[userId,setUserId]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[name,setName]=useState(''),[invite,setInvite]=useState(()=>currentRoute().invite),[now,setNow]=useState(Date.now()),[team,setTeam]=useState('all'),[sort,setSort]=useState('name'),[loaded,setLoaded]=useState(false);
 useEffect(()=>watchSeasonClock(setNow),[]);
 const leagues=useMemo(()=>loadedLeagues.filter(l=>!shouldDisband(l,now)),[loadedLeagues,now]);
 const poolReturnTeam=useRef<{leagueId:string,team:string}|null>(null);
 const settingsReturnView=useRef('map');
 const headerRef=useRef<HTMLElement>(null);
 const resetPage=useRef(()=>{});
 useLayoutEffect(()=>{
  const header=headerRef.current!;
  const root=document.documentElement;
  const restoration=history.scrollRestoration;
  history.scrollRestoration='manual';
  let progress=0,frame=0;
  function measure(){
   const height=header.getBoundingClientRect().height;
   // Keep content in a stable position independently of header layout.
   if(!progress)root.style.setProperty('--expanded-header-height',height+'px');
   root.style.setProperty('--app-header-height',height+'px');
  }
  function render(value:number){
   if(value===progress)return;
   progress=value;
   header.style.setProperty('--shrink',String(value));
   header.style.setProperty('--account-row',(1-value)+'fr');
   header.classList.toggle('is-compact',value===1);
   measure();
  }
  function update(){
   if(frame&&window.scrollY<=0)return;
   cancelAnimationFrame(frame);
   frame=0;
   render(Math.min(1,Math.max(0,window.scrollY)/160));
  }
  function resize(){
   const current=progress;
   render(0);
   measure();
   render(current);
  }
  resetPage.current=()=>{
   window.scrollTo({top:0,left:0,behavior:'instant'});
   cancelAnimationFrame(frame);
   frame=0;
   if(!progress||root.dataset.reducedMotion==='true'||matchMedia('(prefers-reduced-motion: reduce)').matches){
    render(0);
    return;
   }
   const start=performance.now(),from=progress;
   function expand(now:number){
    const t=Math.min(1,Math.max(0,now-start)/260);
    render(from*(1-t)**2);
    frame=t<1?requestAnimationFrame(expand):0;
   }
   frame=requestAnimationFrame(expand);
  };
  const observer=new ResizeObserver(measure);
  observer.observe(header,{box:'border-box'});
  measure();update();
  window.addEventListener('scroll',update,{passive:true});
  window.addEventListener('resize',resize);
  return ()=>{
   history.scrollRestoration=restoration;
   cancelAnimationFrame(frame);
   observer.disconnect();
   window.removeEventListener('scroll',update);
   window.removeEventListener('resize',resize);
   root.style.removeProperty('--app-header-height');
   root.style.removeProperty('--expanded-header-height');
   header.style.removeProperty('--shrink');
   header.style.removeProperty('--account-row');
   header.classList.remove('is-compact');
  };
 },[]);
 const pageKey=view==='leagues'?'leagues/'+leagueId:view;
 const previousPage=useRef(pageKey);
 useLayoutEffect(()=>{
  if(previousPage.current!==pageKey)resetPage.current();
  previousPage.current=pageKey;
 },[pageKey]);
 const previousView=useRef(view);
 useLayoutEffect(()=>{
  if(view==='rules'&&previousView.current==='settings')document.querySelector<HTMLButtonElement>('.rules-back')?.focus();
  if(view==='settings'&&previousView.current==='rules')document.querySelector<HTMLButtonElement>('.settings-rules')?.focus();
  previousView.current=view;
 },[view]);
 useEffect(()=>{if(view!=='settings'&&view!=='rules')settingsReturnView.current=view;},[view]);
 useLayoutEffect(()=>{
  try{sessionStorage.setItem('stork-view',view);}catch{}
  const route=currentRoute();
  routeTo(view,leagueId,route.view===view&&route.league===(view==='leagues'?leagueId:'')?route.bird:'','replace');
 },[view,leagueId]);
 useEffect(()=>{if(!message)return;const timeout=setTimeout(()=>setMessage(''),10000);return()=>clearTimeout(timeout);},[message]);
 const [wideFlocks,setWideFlocks]=useState(()=>window.matchMedia('(min-width:720px)').matches);
 useEffect(()=>{
  const media=window.matchMedia('(min-width:720px)');
  const update=()=>setWideFlocks(media.matches);
  media.addEventListener('change',update);
  return ()=>media.removeEventListener('change',update);
 },[]);
 const [tradeStatsLeague,requestTradeStats]=useState('');
 const needsRankings=['success','arrival','last'].includes(sort)||view==='birds'||(view==='leagues'&&leagues.some(l=>l.id===leagueId&&(l.status==='draft'||((wideFlocks||tradeStatsLeague===l.id)&&l.status==='ready'&&now<cutoff(l.year)&&l.picks.length>0))));
 const [rankings,setRankings]=useState<any>(null),[rankingsLoading,setRankingsLoading]=useState(false),[rankingsError,setRankingsError]=useState(false),[rankingsRetry,setRankingsRetry]=useState(0);
 useEffect(()=>{
  if(!loaded||!needsRankings||(rankings?.request===rankingsRetry&&rankings.asOf===syncInfo.asOf&&(!rankings.pending||Date.now()-rankings.checkedAt<60000)))return;
  const controller=new AbortController();let active=true;setRankingsLoading(true);setRankingsError(false);
  fetch('/api/history?rankings=1',{signal:controller.signal}).then(async r=>{if(!r.ok)throw Error(tr("Rankings unavailable"));const d:any=await r.json();if(!d.rankings)throw Error(tr("Rankings unavailable"));if(active)setRankings({request:rankingsRetry,asOf:syncInfo.asOf,values:d.rankings,checkedAt:Date.now(),pending:Object.values(d.rankings).some((r:any)=>r.pendingYears>0)});}).catch(e=>{if(active&&e.name!=='AbortError')setRankingsError(true);}).finally(()=>{if(active)setRankingsLoading(false);});
  return()=>{active=false;controller.abort();};
 },[needsRankings,loaded,syncInfo.asOf,rankingsRetry,birds]);
 async function loadBirds(){const request=++rosterRequest.current;try{const r=await fetchWithTimeout('/api/birds?view=summary');const d:any=await r.json();if(request!==rosterRequest.current)return null;if(!r.ok||d.notice)throw Error(tr("Tracking is temporarily unavailable. Your picks and leagues are safe."));setBirds(d.birds);setLoaded(true);setTrackingError(false);setSyncInfo(d);setNow(Date.now());setSelected((old:any)=>d.birds.find((b:any)=>b.id===(old?.id||currentRoute().bird))||null);setTrail((old:any)=>old&&d.birds.some((b:any)=>b.id===old.id)?old:null);return d.birds;}catch{if(request===rosterRequest.current)setTrackingError(true);return null;}}
 async function loadLeagues(){const request=++leagueRequest.current;const current=authRef.current;if(!current?.ready||!current.signedIn){setLeagues([]);setUserId('');setLeagueError('');return;}try{const r=await authFetch('/api/leagues');const d:any=await r.json();if(!r.ok)throw Error(d.error||tr("League access is temporarily unavailable. Please retry."));if(request!==leagueRequest.current||current.userId!==authRef.current?.userId)return;if(!d.signedIn)throw Error(tr("You are signed in, but the server could not verify your session. Sign out and sign in again, then retry."));setLeagues(d.leagues);setLeagueId(previous=>d.leagues.some((l:any)=>l.id===previous&&!['disbanded','abandoned'].includes(l.status))?previous:'');setUserId(d.userId||'');setLeagueError('');return true;}catch(e:any){if(request===leagueRequest.current)setLeagueError(requestError(e,'read',"Could not load leagues. Please retry."));}}

 const [checkedLeagueIds,setCheckedLeagueIds]=useState<string[]>([]);
 const filteringAvailability=(view==='birds'||view==='map')&&checkedLeagueIds.length>0;
 const rosterRead=useMemo(()=>navigationRead(loadBirds,60000),[]);
 const leagueRead=useMemo(()=>navigationRead(loadLeagues,20000),[]);
 const refresh=rosterRead.refresh;
 // Email links carry the proposal in the fragment. Wait for authenticated league data.
 function proposalLink(targetView=view,targetLeague=leagueId){
  const id=new URLSearchParams(location.hash.slice(1)).get('proposal');
  return targetView==='leagues'&&targetLeague&&id?.startsWith(targetLeague+':trade:')?{id,leagueId:targetLeague}:null;
 }
 const [leagueNotice,setLeagueNotice]=useState<{id:string,leagueId:string}|null>(proposalLink);
 useEffect(()=>{
  // Following another proposal in the same league may only change the URL fragment.
  function followProposal(){
   const target=proposalLink();
   if(target)void openNotificationLeague(target.leagueId,target.id);
  }
  window.addEventListener('hashchange',followProposal);
  return()=>window.removeEventListener('hashchange',followProposal);
 },[view,leagueId]);
 function clearLeagueNotice(missingTrade=false){
  if(location.hash.startsWith('#proposal='))history.replaceState(history.state,'',location.pathname+location.search);
  setLeagueNotice(null);
  if(missingTrade)setMessage(tr("This trade is no longer pending."));
 }
 useEffect(()=>{
  if(leagueNotice&&(view!=='leagues'||leagueNotice.leagueId!==leagueId))clearLeagueNotice();
 },[view,leagueId,leagueNotice]);
 async function openNotificationLeague(id:string,noticeId?:string){
  navigate('leagues',id);setTeam('all');
  const refreshed=await refreshLeagues();
  if(refreshed&&noticeId&&currentRoute().league===id)setLeagueNotice({id:noticeId,leagueId:id});
 }
 function refreshLeagues(){
  // A GET started before a write or notification may already be obsolete.
  leagueRead.invalidate();
  return leagueRead.refresh();
 }
 useEffect(()=>{
  leagueRequest.current++;
  leagueRead.invalidate();
  setLeagues([]);setUserId('');setLeagueError('');
 },[auth?.ready,auth?.signedIn,auth?.userId]);
 useEffect(()=>{leagueRead.invalidate();},[auth?.displayName]);
 const [connection,setConnection]=useState<ConnectionState>(()=>navigator.onLine===false?'offline':'online');
 const connectionRef=useRef<ReturnType<typeof watchConnection>|null>(null);
 const [refreshing,setRefreshing]=useState(false);
 async function manualRefresh(){
  if(refreshing||busy||paused)return;
  setRefreshing(true);
  window.dispatchEvent(new Event('stork:refresh'));
  try{
   await Promise.all([
    rosterRead.refresh(),
    signedIn&&leagueRead.refresh(),
    signedIn&&notifications.refresh(),
    signedIn&&!scoutLists.loading&&scoutLists.refresh()
   ]);
   setRankingsRetry(v=>v+1);
   if(trailFailed.current)setTrailRetry(v=>v+1);
  }finally{setRefreshing(false);}
 }
 const paused=connection!=='online';
 useEffect(()=>{
  const monitor=watchConnection({
   change:setConnection,
   invalidate(){
    ++rosterRequest.current;
    ++leagueRequest.current;
    rosterRead.invalidate();
    leagueRead.invalidate();
   },
   async refresh(){
    const owner=authRef.current?.userId;
    const [roster,updated]=await Promise.all([
     rosterRead.refresh(),authRef.current?.signedIn?leagueRead.refresh():true
    ]);
    return !!roster&&!!updated&&owner===authRef.current?.userId;
   }
  });
  connectionRef.current=monitor;
  return monitor.stop;
 },[rosterRead,leagueRead]);
 const trailFailed=useRef(false);
 const previousConnection=useRef(connection);
 useEffect(()=>{
  const recovered=connection==='online'&&previousConnection.current!=='online';
  previousConnection.current=connection;
  if(recovered&&trailFailed.current)setTrailRetry(v=>v+1);
 },[connection]);
 const pollInterval=()=>syncPolicy().racing||view==='leagues'||filteringAvailability?60000:300000;
 useEffect(()=>{if(!paused)return rosterRead.watch(pollInterval);},[paused,view,filteringAvailability]);
 useEffect(()=>{
  if(!paused&&auth?.ready&&signedIn)return leagueRead.watch(pollInterval);
 },[paused,view,filteringAvailability,auth?.ready,signedIn,auth?.userId,auth?.displayName]);
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]')){if(profileRef.current?.contains(document.activeElement))returnToMap();dismissProfile();}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[leagueId]);

 useEffect(()=>{
  trailFailed.current=false;setTrail(null);setTrailStatus('');
  if(!selected||view==='leagues')return;
  let active=true;
  setTrailStatus(tr("Loading migration timeline…"));
  loadFullTrail(selected.id)
   .then((d:any)=>{if(!active)return;if(!d.points?.length){setTrailStatus(tr("No migration history is available yet."));return;}setTrail({...selected,history:d.points,prepared:d,replay:true});setTrailStatus('');})
   .catch(e=>{if(active&&e.name!=='AbortError'){trailFailed.current=true;setTrailStatus(tr("Could not load the migration timeline."));}});
  return()=>{active=false;};
 },[selected?.id,trailRetry,view]);
 useEffect(()=>{
  if(!selected)return;
  const profile=profileRef.current;if(!profile)return;
  profile.focus({preventScroll:true});
  if(showMapRef.current||(view==='map'&&window.matchMedia('(max-width:650px)').matches)){mapExplorerRef.current?.scrollIntoView({behavior:scrollBehavior.current,block:'start'});showMapRef.current=false;return;}
  if(view!=='map'){profile.scrollIntoView({behavior:scrollBehavior.current,block:'nearest'});return;}
  // Reveal only the controls, once they exist. Late history must not pull a
  // player back after they have started scrolling or interacting elsewhere.
  let done=false,frame=0;
  const stop=()=>{done=true;observer.disconnect();cancelAnimationFrame(frame);};
  const reveal=()=>{
   if(done)return;
   const controls=profile.querySelector('.migration-timeline.timeline-compact');if(!controls)return;
   const rect=controls.getBoundingClientRect();if(!rect.height)return;
   const top=headerRef.current?.offsetHeight??0;
   const delta=rect.top<top?rect.top-top:rect.bottom>window.innerHeight?rect.bottom-window.innerHeight:0;
   stop();if(delta)window.scrollBy({top:delta,behavior:scrollBehavior.current});
  };
  const observer=new MutationObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(reveal);});
  observer.observe(profile,{childList:true,subtree:true});frame=requestAnimationFrame(reveal);
  window.addEventListener('wheel',stop,{passive:true});window.addEventListener('pointerdown',stop);window.addEventListener('keydown',stop);
  return()=>{stop();window.removeEventListener('wheel',stop);window.removeEventListener('pointerdown',stop);window.removeEventListener('keydown',stop);};
 },[selected?.id]);
 // Only a keyboard-opened map profile can return focus. Never scroll
 // to a marker or re-focus a row during pointer dismissal or filtering.
 function returnToMap(){
  const origin=keyboardMap.current;
  if(origin?.isConnected)origin.focus({preventScroll:true});
 }
 function resetProfile(){keyboardMap.current=null;mapPriority.hold();const previous=poolReturnTeam.current;poolReturnTeam.current=null;if(previous?.leagueId===leagueId)setTeam(previous.team);setSelected(null);setTrail(null);}
 function closeProfile(){resetProfile();routeTo(view,leagueId,'','replace');}
 function dismissProfile(){
  if(currentRoute().bird&&!routeTo(view,leagueId,'','close'))resetProfile();
 }
 function navigate(next:string,id=leagueId,back=false){
  if(routeTo(next,id,'',back?'close':'open'))return;
  resetProfile();setView(next);
  if(next==='leagues'){setLeagueId(id);if(id!==leagueId)setTeam('all');}
 }
 useLayoutEffect(()=>{
  function restore(){
   const route=currentRoute();
   // Re-resolve identifiers against current data, never an old roster snapshot.
   const missingLeague=route.league&&userId&&!leagues.some(l=>l.id===route.league&&!['abandoned','disbanded'].includes(l.status));
   const id=missingLeague?'':route.league;
   const bird=missingLeague?null:birds.find(b=>b.id===route.bird);
   if(missingLeague||(loaded&&route.bird&&!bird))routeTo(route.view,id,'','replace');
   if(!route.bird&&route.view===view&&id===(view==='leagues'?leagueId:''))returnToMap();
   resetProfile();
   setView(route.view);
   if(route.view==='leagues'){
    setLeagueId(id);
    if(route.invite)setInvite(route.invite);
    if(id!==leagueId)setTeam('all');
   }
   setLeagueNotice(proposalLink(route.view,id));
   if(bird){
    if(id)selectFlock(bird,leagues.find(l=>l.id===id),id===leagueId?team:'all');
    setSelected(bird);
   }
  }
  window.addEventListener('popstate',restore);
  return ()=>window.removeEventListener('popstate',restore);
 },[birds,loaded,leagues,userId,view,leagueId,team,now]);


 const racing=syncPolicy(now).racing;const seasonYear=Number(easternParts(now).year)+(Number(easternParts(now).month)>6?1:0);
 const league=leagues.find(l=>l.id===leagueId);

 const availabilityLeagues=useMemo(()=>signedIn&&auth?.userId===userId?leagues.filter(l=>(l.status==='draft'||l.status==='ready')&&now<cutoff(l.year)&&l.members.some((m:any)=>m.id===userId)):[],[leagues,now,userId,signedIn,auth?.userId]);
 useEffect(()=>{setCheckedLeagueIds(ids=>ids.every(id=>availabilityLeagues.some(l=>l.id===id))?ids:ids.filter(id=>availabilityLeagues.some(l=>l.id===id)));},[availabilityLeagues]);
 const taken=useMemo(()=>new Set(availabilityLeagues.filter(l=>checkedLeagueIds.includes(l.id)).flatMap(unavailableBirdIds)),[availabilityLeagues,checkedLeagueIds]);
 useEffect(()=>{if((view==='map'||view==='birds')&&selected&&taken.has(selected.id))closeProfile();},[view,taken,selected?.id]);
 const filtered=useMemo(()=>view==='leagues'?leagueMapBirds(birds,league,team,now):explorerBirds(birds,{only,study:'all',query,now}).filter((b:any)=>!taken.has(b.id)&&(!starredOnly||starred.includes(b.id))&&scoutLists.matches(b.id)).sort((a:any,b:any)=>compareBirds(a,b,sort,rankings?.values,prefs.locale)),[view,birds,league,team,now,only,query,taken,starredOnly,starred,scoutLists,sort,rankings,prefs.locale]);
 const recentTrails=useRecentTrails(birds,filtered,now,syncInfo.asOf,view==='map'&&!selected);
 useEffect(()=>{if(view!=='leagues'||team!=='undrafted')return;if(league&& (league.status!=='ready'||now>=cutoff(league.year))){closeProfile();setTeam('all');}else if(selected&&!filtered.some((b:any)=>b.id===selected.id))closeProfile();},[view,team,league,now,birds,selected?.id]);
 useEffect(()=>{
  const list=scoutingListRef.current,row=list?.querySelector<HTMLElement>('.birdrow-selected');
  if(!list||!row)return;
  const bounds=list.getBoundingClientRect(),item=row.getBoundingClientRect();
  const heading=list.querySelector('.listhead')?.getBoundingClientRect().height||0;
  if(item.top<bounds.top+heading||item.bottom>bounds.bottom)list.scrollTo({top:list.scrollTop+item.top-bounds.top-heading,behavior:scrollBehavior.current});
 },[selected?.id,view,sort,query,only,rankings]);
 async function recoverLeagueAction(action:string,reason?:string){
  // Re-read only. Even when the selection survives, another submission needs a player gesture.
  const needsPool=['start','pick','swap','replace'].includes(action);
  if(needsPool)rosterRead.invalidate();
  const [leagueUpdated,rosterUpdated]=await Promise.all([
   refreshLeagues(),needsPool?rosterRead.refresh():true
  ]);
  if(reason===undefined)return leagueUpdated&&rosterUpdated
   ?tr("We couldn't confirm your change. Check the refreshed league before trying again.")
   :tr("We couldn't confirm your change or refresh the league. Reload and check before trying again.");
  if(!leagueUpdated||!rosterUpdated)return storedMessage(reason);
  if(reason==='League changed or its draft deadline passed. Refresh and try again.')
   return tr("The league changed or the deadline passed. Review the updated league before trying again.");
  if(reason==='Unable to join: limit of 6 active leagues, season closed, or league changed. Refresh and try again.')
   return tr("Unable to join. Check the updated league list, season dates and six-league limit.");
  return storedMessage(reason)+' · '+tr("League refreshed. Review your selections.");
 }
 async function action(action:string,extra:any={}){
  const allowed=connectionRef.current?.writeGuard();
  if(actionPending.current||paused||!allowed?.())return false;
  actionPending.current=true;setBusy(true);setMessage('');
  try{
   const result=await submitLeagueAction(authRef.current?.getToken,{action,id:leagueId,name,invite,...extra},fetch,()=>{
    if(!allowed())throw Error(tr("Connection changed. Review your selection and try again."));
   });
   if(!result){
    if(!allowed()){setMessage(tr("We couldn’t confirm your change. Check the league before trying again."));return false;}
    setMessage(await recoverLeagueAction(action));
    return false;
   }
   const {response:r,data:d}=result;
   if(!r.ok){
   const reason=d.error||tr("Request failed");
   if(r.status===409||(r.status===404&&leagueId&&action!=='join'&&action!=='create')){
    setMessage(await recoverLeagueAction(action,reason));
    return false;
   }
   throw Error(reason);
  }
  // The manager may have navigated away while the request was in flight.
  const route=currentRoute();
  if(route.view==='leagues'&&route.league===leagueId){
   if(['disband','leave'].includes(action))navigate('leagues','',true);
   else if(action==='create'||action==='join')navigate('leagues',d.league.id);
  }
  await refreshLeagues();notifications.refresh();setMessage(action==='leave'?tr("You left the league."):action==='disband'?tr("League disbanded."):action==='swap'?tr("Swap complete."):action==='proposeTrade'?tr("Trade proposal sent."):action==='acceptTrade'?tr("Trade accepted."):action==='cancelTrade'?tr("Trade proposal cancelled."):action==='declineTrade'?tr("Trade declined."):action==='pick'?tr("Signed. Your scouting department approves."):action==='start'?tr("The draft is on. Check whose pick is next."):action==='create'?tr("League created. Copy your invitation and assemble the managers."):action==='join'?tr("You’re in. Welcome to the flock."):tr("League updated."));return true;}catch(e:any){setMessage(requestError(e,'read'));return false;}finally{actionPending.current=false;setBusy(false);}}
 const birdColor=useCallback((b:any)=>{if(birdStatus(b,now)!=='active')return '#858b8a';if(view!=='leagues')return explorerColor(b,now);const p=league?.picks.find((p:any)=>p.birdId===b.id);return p?colors[league.members.findIndex((m:any)=>m.id===p.userId)]: '#c29a34';},[now,view,league]);
 function selectFlock(b:any,currentLeague:any,currentTeam:string){
  if(!currentLeague)return;
  const pick=currentLeague.picks.find((p:any)=>p.birdId===b.id);
  if(pick){
   const previous=poolReturnTeam.current;poolReturnTeam.current=null;
   const target=previous?.leagueId===currentLeague.id?previous.team:currentTeam;
   setTeam(target==='all'||target===pick.userId?target:'all');
  }else if(currentLeague.status==='ready'&&now<cutoff(currentLeague.year)){
   if(poolReturnTeam.current?.leagueId!==currentLeague.id)poolReturnTeam.current={leagueId:currentLeague.id,team:currentTeam};
   setTeam('undrafted');
  }
 }
 function choose(b:any,origin?:SVGSVGElement){
  keyboardMap.current=origin||null;mapPriority.hold();
  if(view==='leagues')selectFlock(b,league,team);
  if(view==='birds'){showMapRef.current=true;setView('map');}
  setSelected(b);routeTo(view==='birds'?'map':view,leagueId,b.id);
 }
 async function openNotificationBird(id:string){
  let bird=birds.find(b=>b.id===id);
  if(!bird){const latest=await refresh();if(!latest)throw Error('Tracking is temporarily unavailable. Your picks and leagues are safe.');bird=latest.find((b:any)=>b.id===id);}
  if(!bird)throw Error('This stork is no longer available.');
  return ()=>{
  mapPriority.hold();poolReturnTeam.current=null;showMapRef.current=true;
  setQuery('');setOnly(false);setCheckedLeagueIds([]);setStarredOnly(false);scoutLists.setFilter('');
  setView('map');setSelected(bird);
  routeTo('map','',id);
  requestAnimationFrame(()=>{showMapRef.current=false;profileRef.current?.focus({preventScroll:true});mapExplorerRef.current?.scrollIntoView({behavior:scrollBehavior.current,block:'start'});});
  };
 }
 function scoutingStat(b:any,mapRow=false){
  if(!['success','arrival','last'].includes(sort))return null;
  const r=rankings?.values?.[b.id];let text='',label='';
  if(!r){text=rankingsError?tr("Unavailable"):tr("Loading…");label=tr("Migration statistic ")+text.toLowerCase();}
  else if(r.pendingYears){text=tr("Pending");label=tr("Historical migration analysis is incomplete");}
  else if(!r.attempts){text=tr("No attempts");label=tr("No recorded spring migration attempts");}
  else if(sort==='success'){text=Math.round(100*r.successes/r.attempts)+'% · '+r.successes+'/'+r.attempts;label=arrivalRatio(r.successes,r.attempts,true);}
  else if(sort==='last'){
   text=r.lastArrival?new Date(r.lastArrival+'T12:00:00Z').toLocaleDateString(currentLocale(),{month:'short',day:'numeric',timeZone:'UTC'}):tr("No successful arrival");
   label=tr("Last arrival")+' · '+text;
  }
  else if(sort==='arrival'&&r.typicalArrival){text=new Date('2000-'+r.typicalArrival+'T12:00:00Z').toLocaleDateString(currentLocale(),{month:'short',day:'numeric',timeZone:'UTC'});label=tr("Typical arrival: ")+text+tr(" (mean recorded date)");}
  else{text=tr("No typical date");label=tr("Not enough confirmed arrivals for a typical date");}
  const metric=sort==='last'?tr("Last arrival"):sort==='arrival'?tr("Typical arrival"):tr("Successful arrivals");
  const hasValue=r&&!r.pendingYears&&r.attempts&&(sort==='success'||(sort==='last'?r.lastArrival:r.typicalArrival));
  const compact=mapRow&&r?.attempts&&!r.pendingYears&&!hasValue?'—':text;
  return <span className="scouting-stat" title={label}><span aria-hidden="true">{mapRow&&!!hasValue&&<span className={sort==='success'?"stat-label stat-success":"stat-label"}>{metric} · </span>}<bdi>{compact}</bdi></span><span className="sr-only">{label}</span></span>;
 }
 const pageName=view==='map'?tr("Migration map"):view==='birds'?tr("Scout storks"):view==='leagues'?tr("My leagues"):view==='settings'?tr("Settings"):tr("How to play");
 useEffect(()=>{document.title=pageName+' · Fantasy Stork League';},[pageName]);
 const visibleTrail=selected?(trail?.id===selected.id?trail:{...selected,history:[],replay:true}):null;
 const map=view==='leagues'?<LeagueMap members={league?.members} teamColors={colors} birds={filtered} selected={selected} color={birdColor} onBird={choose} now={now}/>:<RecentMigrationMap recent={recentTrails} birds={filtered} trail={visibleTrail} color={birdColor} onBird={choose} replayStatus={trailStatus} onRetry={()=>setTrailRetry(v=>v+1)} league={view==='leagues'} externalTimeline={view==='map'} timelineTarget={timelineTarget}/>;
 const deadline=<aside className="season-deadline" aria-label={racing?tr("Race deadline"):tr("Preseason deadline")}><span className="deadline-label">{racing?tr("Race deadline"):tr("Preseason deadline")}</span><strong>{racing?tr("Jun 30"):tr("Jan 15")}<span>{currentLocale()==='ar'?'، ':', '}{seasonYear}</span></strong><span className="deadline-time">{tr("11:59 p.m. Eastern")}</span></aside>;
 const selectedManager=view==='leagues'&&league?.members.find((m:any)=>m.id===league.picks.find((p:any)=>p.birdId===selected?.id)?.userId);
 const profileTeam=view==='leagues'&&league?{result:now>=cutoff(league.year)&&selectedManager?league.standings?.birds?.find((r:any)=>r.birdId===selected?.id&&r.userId===selectedManager.id):undefined,name:selectedManager?selectedManager.name+tr("’s flock")+(selectedManager.id===userId?tr(" (you)"):""):tr("Undrafted in this league"),color:selectedManager?colors[league.members.findIndex((m:any)=>m.id===selectedManager.id)]:undefined}:undefined;
 const profile=selected&&<BirdProfile key={selected.id} bird={selected} now={now} leagueTeam={profileTeam} starred={starred.includes(selected.id)} onStar={()=>toggleStar(selected.id)} profileRef={profileRef} onClose={e=>{if(e.detail===0)returnToMap();dismissProfile();}} timelineRef={view==='map'?setTimelineTarget:undefined}/>;
 return <ConnectionContext.Provider value={{state:connection,retry:()=>connectionRef.current?.retry()}}><header ref={headerRef}><a className="brand" href="/?view=map" aria-label={tr("Fantasy Stork League home")} onClick={e=>{if(e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();navigate('map');}}><img className="brand-mark" src="/spread-wing-96-v1.png" alt="" width={48} height={48}/><span>FANTASY<br/><b>STORK LEAGUE</b></span></a><nav aria-label={tr("Main navigation")}>{[['map',tr("Migration map")],['birds',tr("Scout storks")],['leagues',tr("My leagues")]].map(([key,label])=><button key={key} aria-pressed={view===key} className={view===key?'active':''} onClick={()=>{if(key!==view){navigate(key);}}}>{tr(label)}</button>)}</nav><div className="header-account">
 <button type="button" className="manual-refresh" title={tr("Refresh updates")} aria-label={tr("Refresh updates")} aria-busy={refreshing} aria-disabled={refreshing||busy||paused} onClick={manualRefresh}>
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10a8 8 0 1 0-.7 5M20 4v6h-6"/></svg>
 </button>
 <NotificationBell onBird={openNotificationBird} onLeague={openNotificationLeague}/><button className="settings-toggle" aria-label={tr("Settings")} title={tr("Settings")} aria-pressed={view==='settings'} onClick={()=>{navigate('settings');}}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 17h16M8 4v6M16 14v6"/></svg></button><span className="season">{seasonYear} {tr("SEASON")}</span><div className="accountcontrols">{auth?.ready&&auth?.control}</div></div></header>
 <ConnectionNotice/>
 <UpdateNotice busy={busy}/>
 <main data-recent-trails-cached={Object.keys(recentTrails.histories).length}>
 {view!=='settings'&&view!=='rules'&&<h1 className="sr-only">{pageName}</h1>}
 {(view==='map'||view==='birds')&&<ResultStatus count={loaded?filtered.length:null}/>}
 {!paused&&trackingError&&<div className="notice" role="alert"><span>{tr("Tracking could not be refreshed.")} {loaded?tr("Showing the last loaded birds."):tr("Check your connection and retry.")}</span><button onClick={refresh}>{tr("Retry tracking")}</button></div>}
 {view==='settings'&&<Settings auth={auth} onRules={()=>navigate('rules')} onClose={()=>navigate(settingsReturnView.current,leagueId,true)}/>}
 {(view==='rules'||(view==='leagues'&&(!league||league.year===seasonYear)))&&deadline}
 {loaded&&!!syncInfo.overdueStudies?.length&&<div className="notice" role="status"><span className="dot"/><div><b>{tr("Some tracking updates are delayed.")}</b><span> {tr("Last known positions remain visible. Check each bird’s observation age before drafting.")}</span></div><button onClick={refresh}>{tr("Check again ↻")}</button></div>}
 {message&&<div key={storedMessage(message)} role="status" className="message"><span>{storedMessage(message)}</span><button aria-label={tr("Dismiss message")} onClick={()=>setMessage('')}>×</button><span className="message-countdown" aria-hidden="true"/></div>}
 {(view==='map'||view==='birds')&&<><div className="toolbar"><div className="search-controls"><input dir="auto" aria-label={tr("Search storks")} placeholder={tr("Search name, ring or country…")} value={query} onChange={e=>setQuery(e.target.value)}/><SortFilter value={sort} onChange={setSort}/><ListFilter/>{availabilityLeagues.length>0&&<FilterMenu label={tr("Available in")} className="availability-filter" value="" checked={checkedLeagueIds} options={availabilityLeagues.map(l=>({value:l.id,label:l.name}))} onChange={id=>setCheckedLeagueIds(ids=>ids.includes(id)?ids.filter(x=>x!==id):[...ids,id])} action={{label:tr("Clear"),onClick:()=>setCheckedLeagueIds([])}}/>}{needsRankings&&rankingsLoading&&<span className={view==='birds'?"scout-loading-status":"ranking-status"} role="status">{tr("Loading rankings…")}</span>}{needsRankings&&rankingsError&&<button className="ranking-status" onClick={()=>setRankingsRetry(v=>v+1)}>{tr("Retry rankings")}</button>}<div className="scouting-filters"><label className="check"><input dir="auto" type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)}/>{tr("Eligible")}</label><label className="check starred-filter" title={tr("Starred storks")}><input dir="auto" aria-label={tr("Starred storks")} type="checkbox" checked={starredOnly} onChange={e=>setStarredOnly(e.target.checked)}/><StarSymbol/></label></div></div>{deadline}</div>
 {view==='map'?<div ref={mapExplorerRef} className="explorer interactive-explorer">{map}{profile}<aside ref={scoutingListRef} className="birdlist"><div className="listhead">{tr("SCOUTING REPORT")} <span>{quantity("bird",filtered.length)}</span></div>{filtered.map(b=><button key={b.id} className={selected?.id===b.id?"birdrow birdrow-selected":"birdrow"} aria-pressed={selected?.id===b.id} onClick={()=>choose(b)}><Portrait bird={b}/><span className="birdrow-content"><span className="birdrow-heading"><b><bdi className="birdrow-name">{short(b)}</bdi>{starred.includes(b.id)&&<span className="scouting-star" aria-label={tr("Starred")}> ★</span>}<BirdListMarks birdId={b.id}/></b>{scoutingStat(b,true)}</span><small>{birdStatus(b,now)!=='active'?tr(birdStatus(b,now))+' · ':''}{countryName(b.countryCode,b.country)} · {tr("Seen")} {ageLabel(b.latestValidFixUtc,now)}</small></span><span>›</span></button>)}{!filtered.length&&<p className="empty">{loaded?tr("No birds on this board. Try another search or turn off a filter."):tr("Loading the scouting board…")}</p>}</aside></div>:<ScoutProfiles loading={!loaded&&!trackingError} rankings={rankings?.values} failed={rankingsError} birds={filtered} now={now} revision={syncInfo.asOf} starred={starred} onStar={toggleStar} onMap={choose} orderKey={JSON.stringify([sort,query,only,starredOnly,scoutLists.filter,rankingsRetry,!!rankings])} orderRef={scoutOrderRef} waiting={['success','arrival','last'].includes(sort)&&!rankings&&!rankingsError} loaded={loaded}/>}</>}
 {view==='leagues'&&<LeagueHub requestTradeStats={requestTradeStats} rosterReady={loaded&&!trackingError&&!paused} leagueNotice={leagueNotice} clearLeagueNotice={clearLeagueNotice} selectedBirdId={selected?.id} teamColors={colors} starred={starred} sort={sort} setSort={setSort} rankings={rankings?.values} rankingsLoading={rankingsLoading} rankingsError={rankingsError} onRetryRankings={()=>setRankingsRetry(v=>v+1)} scoutingStat={scoutingStat} auth={auth} signedIn={signedIn} busy={busy||paused} submitting={busy} name={name} setName={setName} invite={invite} setInvite={setInvite} leagues={leagues} leagueId={leagueId} userId={userId} leagueError={paused?'':storedMessage(leagueError)} onRetry={refreshLeagues} onSelectLeague={(id:string)=>navigate('leagues',id,!id)} action={action} birds={birds} now={now} onBird={choose} team={team} setTeam={(id:string)=>{closeProfile();setTeam(id);}} map={map} profile={profile} closeProfile={closeProfile}/>}
 {view==='rules'&&<><button className="rules-back" type="button" onClick={()=>navigate('settings',leagueId,true)}><span aria-hidden="true">{currentLocale()==='ar'?'→':'←'}</span> {tr("Back to settings")}</button><HowToPlay/></>}
 <footer><details id="data-attribution"><summary>{tr("Data sources & attribution")}</summary><ul className="study-attributions">{studies.map(s=><li key={s.studyId}><a href={s.sourceUrl} target="_blank" rel="noreferrer">{s.attribution}</a> · {s.licenseUrl?<a href={s.licenseUrl}>{s.license}</a>:<span>{s.license}</span>}{'citationUrl' in s&&s.citationUrl&&<> · <a href={s.repositoryUrl || s.citationUrl} target="_blank" rel="noreferrer">{tr("Dataset DOI")}{s.repositoryUrl && ' ' + s.citationUrl.replace('https://doi.org/', '')}</a></>}{'acknowledgements' in s&&s.acknowledgements&&<p className="study-acknowledgements">{s.acknowledgements}</p>}</li>)}</ul><p>{tr("Race and distance boundary: ©")} <a href="https://www.bkg.bund.de">BKG</a> (2026), <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. <a href="https://sgx.geodatenzentrum.de/web_public/gdz/datenquellen/datenquellen_vg25.pdf">{tr("Data sources")}</a>{tr(". VG25 features selected and combined without simplification; offshore and technical lake partitions excluded.")}</p><PhotoAttribution/><p>{attribution.changes} {tr("Distances and trails are derived; historical records are retained separately from recent-location snapshots. Sampled trails and available-track distances are not lifetime measurements.")}</p></details><details id="tracking-status" className="tracking-details"><summary>{tr("Tracking & data status")}</summary><p>{syncInfo.sources?.length||0}/{studies.length} {tr("sources connected.")} {syncInfo.sources?.length?tr("Oldest source check: ")+fmt(syncInfo.asOf):tr("Waiting for tracking data.")} {tr("Updates every")} {syncInfo.policy?.intervalHours||6} {tr("hours; new birds checked daily.")}</p></details><a className="privacy-link" href="/?view=settings&section=privacy">{tr("Privacy & account data")}</a></footer></main>

 </ConnectionContext.Provider>;
}






