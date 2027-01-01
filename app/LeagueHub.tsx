import {quantity,t as tr,useLocale,currentLocale,localizedDate,storedMessage,countryName} from './locale';
import ScrollFade from './ScrollFade';
import SearchableBirdSelect from './SearchableBirdSelect';
import {SortFilter} from './FilterMenu';
import {StarSymbol} from './ListIcon';
import {ListFilter,useScoutLists,BirdListMarks} from './ScoutLists';
import {draftWait} from '../lib/draft-wait.mjs';
import {DraftGuide,DraftPreview,leaguePrompt,lobbySummary} from './DraftGuide';
import ExchangeReview from './ExchangeReview';
import {TradeRankings,TradeStats} from './TradeStats';
import RaceResult from './RaceResult';
import TradePanel from './TradePanel';
import {activeMembership,entryOpen as canEnter,MAX_LEAGUES} from '../lib/league-membership.mjs';
import {birdName} from '../lib/bird-name.mjs';
import Portrait from './Portrait';
import {explorerBirds,compareBirds} from '../lib/map-birds.mjs';
import {useEffect,useImperativeHandle,useRef,useState} from 'react';
import {unavailableBirdIds,eligible,teamSize,turn,cutoff} from '../lib/rules.mjs';
import {inviteCode} from '../lib/invite.mjs';
import RaceStandings from './RaceStandings';
import './LeagueHub.css';
const short=birdName;
function FlockArrival({rank}:{rank?:{lastArrival?:string|null,pendingYears?:number}}){
 if(!rank||rank.pendingYears)return null;
 const value=rank.lastArrival?localizedDate(new Date(rank.lastArrival+'T12:00:00Z'),{month:'short',day:'numeric',timeZone:'UTC'}):'—';
 return <span className="flock-arrival-slot"><span className="flock-arrival">{tr("Last arrival")} <bdi>{value}</bdi></span></span>;
}
const statusLabel:any={lobby:'Gathering players',draft:'Draft in progress',ready:'Draft complete',disbanded:'Disbanded'};
function PoolSwap({replaceRef,league,userId,birds,pool,busy,action,incoming,setIncoming}:any){useLocale();
 const [review,setReview]=useState(false);
 const [outgoing,setOutgoing]=useState('');
 const mine=league.picks.filter((p:any)=>p.userId===userId),validOut=mine.some((p:any)=>p.birdId===outgoing),validIn=pool.some((b:any)=>b.id===incoming);
 useEffect(()=>{
  if(outgoing&&!validOut)setOutgoing('');
  if(incoming&&!validIn)setIncoming('');
  if(!validOut||!validIn)setReview(false);
 },[outgoing,incoming,validOut,validIn,setIncoming]);
 const replacements=mine.filter((p:any)=>p.replacementRequired);
 const openPool=useRef<()=>void>(null),emptyPool=useRef<HTMLParagraphElement>(null);
 function replace(id:string){
  if(busy||review||!replacements.some((p:any)=>p.birdId===id))return;
  setOutgoing(id);
  setIncoming('');
  if(pool.length)openPool.current?.();
  else emptyPool.current?.focus();
 }
 useImperativeHandle(replaceRef,()=>replace);
 return <section className="pool-swaps"><h4>{tr("Swap with the pool")}</h4>{replacements.length>0&&<div className="swap-replacement-alert" role="status"><svg className="swap-alert-icon" viewBox="0 0 12 18" aria-hidden="true"><path d="M4.5 3h3l-.5 8H5zM4.5 13h3v3h-3z"/></svg><div><b>{replacements.length===1?tr("Replacement available"):tr("Replacements available")}</b><div className="swap-affected-birds">{replacements.map((p:any)=><button type="button" key={p.birdId} disabled={busy} onClick={()=>replace(p.birdId)} aria-label={tr("Select ")+short(p.bird||p.birdId)+tr(" for replacement")}>{short(p.bird||p.birdId)} · {tr(p.replacementRequired.reason)}</button>)}</div><small>{tr("Swap before January 15, 11:59 p.m. Eastern. Recovered birds can still score with a confirmed arrival.")}</small></div></div>}<form className="pool-swap-row" onSubmit={e=>{
  e.preventDefault();
  if(!busy&&validOut&&validIn)setReview(true);
 }}><SearchableBirdSelect fieldLabel={tr("Your stork")} searchable={false} label={tr("Stork to swap out")} disabled={busy} value={validOut?outgoing:''} onChange={setOutgoing} placeholder={tr("Choose your stork")} options={mine.map((p:any)=>({value:p.birdId,label:short(p.bird||p.birdId)+(p.replacementRequired?' ('+tr(p.replacementRequired.reason)+')':''),search:p.bird?.name}))}/><SearchableBirdSelect openRef={openPool} fieldLabel={tr("Available stork")} label={tr("Stork to swap in")} disabled={busy||!pool.length} value={validIn?incoming:''} onChange={setIncoming} placeholder={tr("Choose from the pool")} options={pool.map((b:any)=>({value:b.id,label:short(b),search:b.name+' '+b.country+' '+(b.ringId||'')}))}/>
 {(validOut||validIn)&&<div className="swap-stats">
  {validOut&&<div><b>{tr("You give ·")} <bdi>{short(mine.find((p:any)=>p.birdId===outgoing)?.bird||outgoing)}</bdi></b><TradeStats id={outgoing}/></div>}
  {validIn&&<div><b>{tr("You receive ·")} <bdi>{short(pool.find((b:any)=>b.id===incoming))}</bdi></b><TradeStats id={incoming}/></div>}
 </div>}
 <button className="primary" aria-haspopup="dialog" disabled={busy||!validOut||!validIn}>{tr("Swap storks")}</button></form>
 {review&&validOut&&validIn&&<ExchangeReview league={league} userId={userId} birds={birds} give={[outgoing]} receive={[incoming]} busy={busy} dismiss={()=>setReview(false)} confirm={async reviewedConflicts=>{
  if(await action('swap',{originalBirdId:outgoing,birdId:incoming,reviewedConflicts})){setOutgoing('');setIncoming('');}
 }}/>}
 {!pool.length&&<p ref={emptyPool} tabIndex={-1} role="status">{tr("No eligible, unclaimed storks are available right now.")}</p>}</section>;
}
function flockSize(league:any,id:string){
 const count=league.picks.filter((p:any)=>p.userId===id).length;
 return league.status==='draft'?count+'/'+league.size:quantity('stork',count);
}
function ManagerAvatar({member,color}:{member:{imageUrl?:string,name:string},color:string}){
 const [failed,setFailed]=useState<string>();
 return <span className="team-manager-avatar" style={{borderColor:color}}>
  {member.imageUrl&&failed!==member.imageUrl
   ?<img src={member.imageUrl} alt="" width={28} height={28} referrerPolicy="no-referrer" onError={()=>setFailed(member.imageUrl)}/>
   :<span className="member-avatar-fallback" aria-hidden="true">{(member.name||'?').slice(0,1).toUpperCase()}</span>}
 </span>;
}

function FlockViews({league,team,setTeam,closed,racePhase,selectedBirdId,closeProfile,map,profile,children}:any){
 const [mapChosen,setMapChosen]=useState(racePhase);
 const showMap=mapChosen||!!selectedBirdId;
 if(league.status==='disbanded')return <section className="league-panel"><h4>{tr("Flocks")}</h4>{children}</section>;
 return <section className="league-panel flock-views">
  <div className="entry-switch flock-toggle" role="group" aria-label={tr("Follow your flocks")}>
   <button type="button" aria-pressed={!showMap} onClick={()=>{if(selectedBirdId)closeProfile();setMapChosen(false);}}>
    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11"/></svg>{tr("Flocks")}
   </button>
   <button type="button" aria-pressed={showMap} onClick={()=>setMapChosen(true)}>
    <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m2 6 7-3 6 3 7-3v15l-7 3-6-3-7 3zM9 3v15m6-12v15"/></svg><span className="long-label">{tr("League map")}</span><span className="short-label">{tr("Map")}</span>
   </button>
  </div>
  {showMap&&<div className="team-map-heading"><select aria-label={tr("Select flock")} value={team} onChange={e=>setTeam(e.target.value)}><option value="all">{tr("All flocks")}</option>{league.status==='ready'&&!closed&&<option value="undrafted">{tr("Undrafted")}</option>}{league.members.map((m:any)=><option value={m.id} key={m.id}>{m.name}</option>)}</select></div>}
  <div className="flock-list" hidden={showMap}>{children}</div>
  {showMap&&<div className="teammapping">
   {league.picks.length?<div className="team-explorer">{map}{profile}</div>:<p>{tr("No picks yet.")}</p>}
  </div>}
 </section>;
}

export default function LeagueHub({requestTradeStats,rosterReady,leagueNotice,clearLeagueNotice,auth,signedIn,busy,submitting=busy,name,setName,invite,setInvite,leagues,leagueId,userId,leagueError,onRetry,onSelectLeague,action,birds,now,onBird,team,setTeam,map,profile,closeProfile,teamColors,starred=[],sort,setSort,rankings,rankingsLoading,rankingsError,onRetryRankings,scoutingStat,selectedBirdId}:any){useLocale();
 const [swapIncoming,setSwapIncoming]=useState('');
 useEffect(()=>{setSwapIncoming('');},[leagueId,userId]);
 const scoutLists=useScoutLists();
 const league=leagues.find((l:any)=>l.id===leagueId&&!['disbanded','abandoned'].includes(l.status));
 const replaceRef=useRef<(id:string)=>void>(null);
 const proposalRef=useRef<HTMLElement>(null);
 useEffect(()=>{
  if(!leagueNotice||!league||leagueNotice.leagueId!==league.id)return;
  if(leagueNotice.id.startsWith(league.id+':trade:')){
   const card=proposalRef.current;
   if(card){
    card.focus({preventScroll:true});
    card.scrollIntoView({block:card.offsetHeight>window.innerHeight?'start':'center'});
   }
   clearLeagueNotice(!card);
   return;
  }
  // Match the exact pick, including its timestamp, even if the same bird was drafted again.
  const pick=league?.picks.find((p:any)=>p.userId===userId&&p.replacementRequired&&
   leagueNotice.id===league.id+':replacement:'+p.birdId+':'+p.pickedAt);
  if(pick)replaceRef.current?.(pick.birdId);
  clearLeagueNotice();
 },[leagueNotice,league?.id]);
 const stageLabel=(l:any)=>l.status==='ready'?(now<cutoff(l.year)?tr("Trading open"):l.standings?.status==='reconciling'?tr("Season ended · reconciling results"):now<Date.parse(`${l.year}-07-01T04:00:00Z`)?tr("Racing"):tr("Season complete")):tr(statusLabel[l.status]||l.status);
 const [mode,setMode]=useState(invite?'join':'create'),[joinError,setJoinError]=useState(''),[copyStatus,setCopyStatus]=useState(''),[draftBird,setDraftBird]=useState('');
 useEffect(()=>{if(invite){setMode('join');}},[invite]);
 useEffect(()=>{setDraftBird('');setCopyStatus('');},[leagueId]);
 const [draftQuery,setDraftQuery]=useState(''),[draftStarredOnly,setDraftStarredOnly]=useState(false);
 const entryAllowed=canEnter(now),activeCount=leagues.filter((l:any)=>activeMembership(l,now)).length,atLimit=activeCount>=MAX_LEAGUES;
 const taken=new Set(unavailableBirdIds(league));
 const available=birds.filter((b:any)=>eligible(b,now)),pool=available.filter((b:any)=>!taken.has(b.id));
 // Filters may hide a choice temporarily. Only discard it if it actually leaves the pool.
 const pickAvailable=pool.some((b:any)=>b.id===draftBird);
 useEffect(()=>{if(draftBird&&!pickAvailable)setDraftBird('');},[draftBird,pickAvailable]);
 const draftPool=explorerBirds(pool,{only:true,query:draftQuery.trim(),now}).filter((b:any)=>(!draftStarredOnly||starred.includes(b.id))&&scoutLists.matches(b.id)).sort((a:any,b:any)=>compareBirds(a,b,sort,rankings,currentLocale()));
 const waitLabel=(l:any)=>{const wait=draftWait(l,now);return wait?tr("Turn open for {0} h",[wait.hours]):'';};
 const waiting=waitLabel(league);
 const current=league?.status==='draft'?league.members[turn(league.picks.length,league.members.length)]:null;
 const myTurn=current?.id===userId,closed=league&&now>=cutoff(league.year),validPick=draftPool.find((b:any)=>b.id===draftBird);
 const showPickHint=myTurn&&!closed&&!validPick&&draftPool.length>0;
 const pickButton=<button type="button" className="primary" aria-describedby={showPickHint?"draft-pick-hint":undefined} disabled={busy||!myTurn||!validPick||closed} onClick={()=>action('pick',{birdId:draftBird})}>{submitting?tr("Working…"):validPick?tr("Draft {0}",[short(validPick)]):myTurn?tr("Draft this stork"):tr("Waiting for your turn")}</button>;

 const phase=league?.status==='lobby'?0:league?.status==='draft'?1:!closed?2:3;
 const total=league?league.size*league.members.length:0;
 const invitationUrl=league?new URL('/?invite='+encodeURIComponent(league.invite),location.origin).href:'';
 async function copyInvite(kind:'code'|'link'='code'){try{await navigator.clipboard.writeText(kind==='link'?invitationUrl:league.invite);setCopyStatus(kind==='link'?tr("Invite link copied."):tr("Invite code copied."));}catch{setCopyStatus(kind==='link'?tr("Copy the invite link using Show invite link below."):tr("Copy the code shown above."));}}
 function leaveDraft(){
  const outcome=league.members.length===2
   ?tr("This will end the league for both players.")
   :league.owner===userId?tr("The longest-standing remaining player will become host."):null;
  const prompt=tr("Leave “{0}”? You cannot rejoin. Your storks will stay unavailable in this league and will not score.",[league.name]);
  if(window.confirm(outcome?prompt+'\n\n'+outcome:prompt))action('leave',{draftRevision:league.draftRevision||0});
 }
 function join(e:any){e.preventDefault();const code=inviteCode(invite);if(!code){setJoinError(tr("Enter the six-digit code from your league’s host."));return;}setJoinError('');action('join',{invite:code});}
 const undraftedBank=<details className="undrafted-bank activity-stream"><summary>{tr("Undrafted storks")}</summary><div className="draft-filters"><input dir="auto" type="search" aria-label={tr("Search undrafted storks")} placeholder={tr("Search name, ring or country…")} value={draftQuery} onChange={e=>{setDraftQuery(e.target.value);setDraftBird('');}}/><SortFilter value={sort} onChange={setSort} draft/><ListFilter/><label className="draft-starred-filter starred-filter" title={tr("Starred storks")}><input dir="auto" aria-label={tr("Starred storks")} type="checkbox" checked={draftStarredOnly} onChange={e=>{setDraftStarredOnly(e.target.checked);setDraftBird('');}}/><StarSymbol/></label></div>{['success','arrival','last'].includes(sort)&&rankingsLoading&&<p role="status">{tr("Loading rankings…")}</p>}{['success','arrival','last'].includes(sort)&&rankingsError&&<button type="button" onClick={onRetryRankings}>{tr("Retry rankings")}</button>}<div className="draft-selection"><ScrollFade className="draft-board" role="group" aria-label={tr("Undrafted storks available for swaps")}>{draftPool.map((b:any)=><button type="button" key={b.id} className="draft-bird" aria-pressed={selectedBirdId===b.id} aria-label={tr("View ")+short(b)+tr(" on map")} onClick={()=>{setSwapIncoming(b.id);onBird(b);}}><Portrait bird={b} className="league-portrait"/><span><b className="draft-bird-name"><span>{short(b)}</span>{starred.includes(b.id)&&<span className="draft-star" aria-label={tr("Starred")}> ★</span>}<BirdListMarks birdId={b.id}/></b><small>{countryName(b.countryCode,b.country)}</small></span>{scoutingStat(b)}</button>)}</ScrollFade></div>{!draftPool.length&&<p role="status">{pool.length?tr("No available storks match your filters."):tr("No eligible, unclaimed storks are available right now.")}</p>}</details>;
 const leagueChip=(l:any)=>{const prompt=leaguePrompt(l,userId,now,available.length),delay=waitLabel(l);return <button key={l.id} className="league-chip" onClick={()=>onSelectLeague(l.id)}><b>{l.name}</b><span>{l.year} · {stageLabel(l)}</span><small>{l.members.length}{tr("/8 players")}</small>{prompt&&<strong className="league-prompt">{prompt}{delay&&<small className="draft-wait">{delay}</small>}</strong>}</button>;};
 const activeLeagues=leagues.filter((l:any)=>activeMembership(l,now)),pastLeagues=leagues.filter((l:any)=>l.status==='ready'&&!activeMembership(l,now));
 const entry=<div className="league-entry-body"><div className="entry-switch" role="group" aria-label={tr("Create or join")}><button type="button" aria-pressed={mode==='create'} onClick={()=>setMode('create')}>{tr("Create league")}</button><button type="button" aria-pressed={mode==='join'} onClick={()=>setMode('join')}>{tr("Join league")}</button></div>{mode==='create'?<form onSubmit={e=>{e.preventDefault();if(name.trim())action('create');}}><label>{tr("League name")}<input dir="auto" required maxLength={60} value={name} onChange={e=>setName(e.target.value)} placeholder="The Early Birds"/></label><button className="primary" disabled={atLimit||busy||!name.trim()||!auth?.displayName}>{submitting?tr("Working…"):tr("Create league")}</button></form>:<form onSubmit={join}><label>{tr("Invite code")}<input dir="auto" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={invite} onChange={e=>{setInvite(e.target.value);setJoinError('');}} placeholder="000000" autoCapitalize="none" autoCorrect="off" spellCheck={false}/></label>{joinError&&<p role="alert" className="field-error">{storedMessage(joinError)}</p>}<button className="primary" disabled={atLimit||busy||!invite.trim()||!auth?.displayName}>{submitting?tr("Working…"):tr("Join league")}</button></form>}{!auth?.displayName&&<p className="league-help">{tr("Set your username using the account button before creating or joining.")}</p>}</div>;
 const racePhase=league?.status==='ready'&&closed;
 return <section className="league-hub" aria-label={tr("My leagues")}>
 {!auth?.ready?<div className="league-panel">{tr("Loading your account…")}</div>:!signedIn?<div className="league-panel league-welcome"><h3 aria-level={2}>{tr("Your flock starts here.")}</h3><p>{tr("Sign in to create a league or join friends with an invite.")}</p>{auth?.control}</div>:<div className={"league-workspace"+(!entryAllowed?" season-in-progress":"")}>

 <div className="league-panel league-main">{leagueError&&<div role="alert"><p className="field-error">{storedMessage(leagueError)}</p><button onClick={onRetry}>{tr("Retry league access")}</button></div>}{!league&&<><div className="league-selection-heading"><h3 aria-level={2}>{tr("Your leagues")}</h3><span className="league-help">{activeCount}/{MAX_LEAGUES} {tr("active leagues")}</span></div>{activeLeagues.length>0&&<div className="league-picker" aria-label={tr("Your leagues")}>{activeLeagues.map(leagueChip)}</div>}{pastLeagues.length>0&&<details className="league-history"><summary>{tr("League History")} <span>({pastLeagues.length})</span></summary><div className="league-picker" aria-label={tr("Past leagues")}>{pastLeagues.map(leagueChip)}</div></details>}</>}{!league?<>{!activeLeagues.length&&<p className="league-help">{entryAllowed?tr("No active leagues yet. Create one or join with an invitation."):tr("No active leagues. Creating and joining reopens July 1 Eastern.")}</p>}{entryAllowed&&<section className="league-entry-section"><h3 aria-level={2}>{tr("Create or join a league")}</h3>{atLimit&&<p className="league-callout">{tr("You’re in six active leagues. A slot opens when a league ends or is disbanded.")}</p>}{entry}</section>}</>:<><div className="league-navigation"><button className="league-back" onClick={()=>onSelectLeague('')}>{tr("← Back to leagues")}</button><div className="league-exit-actions">{league.owner===userId&&['lobby','draft'].includes(league.status)&&!closed&&<div className="disband-control"><button type="button" disabled={busy} onClick={()=>{if(window.confirm(tr("Are you sure you want to disband “{0}”?\n\nThis ends the league for every player, disables its invitation, and removes it from your league list. This cannot be undone in the app.",[league.name])))action('disband');}}>{tr("Disband league")}</button></div>}{league.status==='draft'&&!closed&&<div className="disband-control"><button type="button" disabled={busy} onClick={leaveDraft}>{tr("Leave league")}</button></div>}{league.owner!==userId&&league.status==='lobby'&&!closed&&<div className="disband-control"><button type="button" disabled={busy} onClick={()=>{if(window.confirm(tr("Leave “{0}”?\n\nYou’ll be removed from this league. You can rejoin with its invite code while the invite phase is still open and there is room.",[league.name])))action('leave');}}>{tr("Leave league")}</button></div>}</div></div><h2 className="sr-only">{league.year} {tr("season")}</h2><div className="league-title"><h3>{league.name}</h3></div><ol className="league-steps" aria-label={tr("League progress")}>{[tr("Invite"),tr("Draft"),tr("Trade"),tr("Race")].map((label,i)=><li key={label} className={i<phase?'phase-complete':i===phase?'phase-current':'phase-next'} aria-current={i===phase?'step':undefined}><span aria-hidden="true">{i<phase?'✓':i+1}</span><b>{tr(label)}</b></li>)}</ol>
 <div className="league-meta"><span>{league.members.length}{tr("/8 players")}</span><span>{quantity(league.status==="ready"?"drafted":"each",league.size||teamSize(available.length,league.members.length))}</span><span>{league.year} {tr("season")}</span></div>
 {league.status==='disbanded'?<p className="league-callout">{tr("This league’s draft was unfinished at the January 15 deadline. Create a new league for the next season.")}</p>:league.status==='lobby'?<><section className="league-section"><h4>{tr("Invite your friends")}</h4><p>{tr("Joining closes when the draft starts. Get everyone in first.")}</p><div className="invite-code-row"><label>{tr("Invite code")}<input dir="auto" className="invite-code" aria-label={tr("League invite code")} readOnly value={league.invite} onFocus={e=>e.target.select()}/></label><button className="invite-copy" onClick={()=>copyInvite('code')} aria-label={tr("Copy invite code")} title={tr("Copy invite code")}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button><button type="button" onClick={()=>copyInvite('link')}>{tr("Copy invite link")}</button></div><details className="invite-link-details"><summary>{tr("Show invite link")}</summary><label>{tr("Invite link")}<input dir="auto" aria-label={tr("League invite link")} readOnly value={invitationUrl}/></label></details><p className="copy-status" role="status">{storedMessage(copyStatus)}</p></section><section className="league-section"><h4>{tr("Players ·")} {league.members.length}/8</h4><div className="member-chips">{league.members.map((m:any)=><span key={m.id} className="member-chip">{m.imageUrl?<img className="member-avatar" src={m.imageUrl} alt="" width={28} height={28} referrerPolicy="no-referrer"/>:<span className="member-avatar member-avatar-fallback" aria-hidden="true">{(m.name||'?').slice(0,1).toUpperCase()}</span>}<span>{m.name}{m.id===userId?tr(" (you)"):''}{m.id===league.owner?tr(" · host"):''}</span></span>)}</div><p className="league-help">{tr("Starting locks initial draft sizes and randomly sets the snake draft order.")}</p><div className="lobby-summary"><b>{lobbySummary(league.members.length,available.length)}</b><div>{tr("Available storks")} · {available.length}</div></div>{league.owner===userId?<><button className="primary" disabled={busy||league.members.length<2||available.length<league.members.length||closed} onClick={()=>{if(confirm([tr("Start draft"),lobbySummary(league.members.length,available.length),tr("No more players can join once drafting starts.")].join('\n')))action('start');}}>{tr("Start draft")}</button>{league.members.length<2&&<p className="league-help">{tr("Invite at least one friend to start.")}</p>}{available.length<league.members.length&&<p className="league-help">{tr("Not enough eligible storks for every player yet.")}</p>}</>:<p className="league-callout">{tr("Waiting for the host to start the draft.")}</p>}</section></>:league.status==='draft'?<section className="draft-turn"><div className="draft-turn-heading"><h4>{myTurn?tr("You’re on the clock."):tr("Waiting for {0}",[current.name])}</h4><span>{waiting&&<span className="draft-wait">{waiting} · </span>}{tr("Pick")} {league.picks.length+1}/{total} {tr("· Round")} {Math.floor(league.picks.length/league.members.length)+1}</span></div><p className="draft-trade-hint"><svg className="draft-hint-icon" viewBox="0 0 12 18" aria-hidden="true"><path d="M4.5 3h3l-.5 8H5zM4.5 13h3v3h-3z"/></svg><span>{tr("Finish early to leave time for trades before the season starts. Snake order reverses each round. Finish by January 15, 11:59 p.m. Eastern.")}</span></p><DraftGuide league={league} userId={userId}/><div className="draft-filters"><input dir="auto" type="search" aria-label={tr("Search draftable storks")} placeholder={tr("Search name, ring or country…")} value={draftQuery} onChange={e=>{setDraftQuery(e.target.value);setDraftBird('');}}/><SortFilter value={sort} onChange={setSort} draft/><ListFilter/><label className="draft-starred-filter starred-filter" title={tr("Starred storks")}><input dir="auto" aria-label={tr("Starred storks")} type="checkbox" checked={draftStarredOnly} onChange={e=>{setDraftStarredOnly(e.target.checked);setDraftBird('');}}/><StarSymbol/></label></div>{['success','arrival','last'].includes(sort)&&rankingsLoading&&<p role="status">{tr("Loading rankings…")}</p>}{['success','arrival','last'].includes(sort)&&rankingsError&&<button type="button" onClick={onRetryRankings}>{tr("Retry rankings")}</button>}<div className="draft-selection"><ScrollFade className="draft-board" role="group" aria-label={tr("Available storks")}>{draftPool.map((b:any)=><button type="button" key={b.id} className="draft-bird" aria-pressed={draftBird===b.id} onClick={()=>setDraftBird(b.id)}><Portrait bird={b} className="league-portrait"/><span><b className="draft-bird-name"><span>{short(b)}</span>{starred.includes(b.id)&&<span className="draft-star" aria-label={tr("Starred")}> ★</span>}<BirdListMarks birdId={b.id}/></b><small>{countryName(b.countryCode,b.country)}</small></span>{scoutingStat(b)}</button>)}</ScrollFade>{showPickHint&&<span className="league-help" id="draft-pick-hint">{tr("Select a stork above to enable drafting.")}</span>}{validPick?<DraftPreview failed={rankingsError} onClose={()=>setDraftBird('')} key={validPick.id} bird={validPick} rank={rankings?.[validPick.id]} now={now}>{pickButton}</DraftPreview>:pickButton}</div>{!draftPool.length&&<p role="status">{pool.length?tr("No available storks match your filters."):tr("No eligible, unclaimed storks are available right now.")}</p>}</section>:null}

 {league.status==='ready'&&!closed&&<TradeRankings.Provider value={{leagueId:league.id,request:requestTradeStats,rankings,failed:rankingsError}}><TradePanel noticeId={leagueNotice?.id} proposalRef={proposalRef} key={league.id+':'+userId} league={league} userId={userId} birds={birds} busy={busy} action={action} onBird={onBird} swapPicker={<PoolSwap replaceRef={replaceRef} birds={birds} incoming={swapIncoming} setIncoming={setSwapIncoming} league={league} userId={userId} pool={pool} busy={busy} action={action}/>}/></TradeRankings.Provider>}

 {league.status==='ready'&&closed&&<RaceStandings key={'standings:'+league.id} leagueId={league.id} userId={userId} race={league.standings} birds={birds} onBird={onBird} members={league.members} teamColors={teamColors}/>}

 </> }</div>
 {league&&league.status!=='lobby'&&<FlockViews key={league.id+":"+(racePhase?"race":league.status)} league={league} team={team} setTeam={setTeam} closed={closed} racePhase={racePhase} selectedBirdId={selectedBirdId} closeProfile={closeProfile} map={map} profile={profile}>
 <div className="league-teams">{league.members.map((m:any,i:number)=><div className="league-team" key={m.id} style={{borderTopColor:teamColors[i]}}><div><b className="team-name"><ManagerAvatar member={m} color={teamColors[i]}/><span>{m.name}{m.id===userId?tr(" (you)"):''}</span></b><span>{flockSize(league,m.id)}</span></div><ul>{league.picks.filter((p:any)=>p.userId===m.id).map((p:any)=>{const bird=birds.find((b:any)=>b.id===p.birdId);
 const result=racePhase&&league.standings?.birds?.find((r:any)=>r.birdId===p.birdId&&r.userId===m.id);
 return <li key={p.birdId}>{bird?<button className="roster-bird" onClick={()=>onBird(bird)}><Portrait bird={bird} className="league-portrait"/><span>{short(bird)} ↗{result&&<RaceResult result={result}/>}</span>{!racePhase&&<FlockArrival rank={rankings?.[bird.id]}/>}</button>:<span>{short(p.bird||p.birdId)}{result&&<RaceResult result={result}/>}</span>}
 {rosterReady&&!bird&&!p.replacementRequired&&!closed&&['draft','ready'].includes(league.status)&&
  <small>{tr("Tracking status under review")}</small>}
 {p.replacementRequired&&(league.status==='ready'&&!closed&&m.id===userId?
 <button type="button" className="replace-pick" disabled={busy} aria-label={tr("Select ")+short(p.bird||p.birdId)+tr(" for replacement")} onClick={()=>replaceRef.current?.(p.birdId)}>{tr("Replacement available")}</button>
 :<small>{closed?tr("Tracking unavailable"):league.status==='draft'?tr("Replacement opens after drafting"):tr("Replacement available")}</small>)}</li>;})}</ul>{!league.picks.some((p:any)=>p.userId===m.id)&&<p>{tr("No picks yet.")}</p>}</div>)}</div>{league.status==='ready'&&!closed&&undraftedBank}
 </FlockViews>}
</div>}</section>;
}
