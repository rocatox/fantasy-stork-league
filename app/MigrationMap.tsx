import {t as tr,useLocale,currentLocale,sourceMessage,storedMessage,formatDateParts} from './locale';
import {usePreferences} from './Preferences';
import {mapScale} from '../lib/map-scale.mjs';
import {zoomAt,wheelDelta} from '../lib/map-camera.mjs';
import {mapPriority} from '../lib/map-priority.mjs';
import GeographyCanvas from './GeographyCanvas';
import TrailCanvas from './TrailCanvas';
import {birdName} from '../lib/bird-name.mjs';
import {createPortal} from 'react-dom';
import {playbackRanges} from '../lib/map-explorer.mjs';
import {nearbyMarkers} from '../lib/marker-hit.mjs';
import {useEffect,useLayoutEffect,useMemo,useRef,useState,useId,memo} from 'react';
import countries from './display-map';
import {portraitSource} from '../lib/portrait-source.mjs';
import {mercator,fitCamera,trackPoints,observationIndex,trailSegments,replayPosition} from '../lib/map-geometry.mjs';
import './MigrationMap.css';
const EMPTY_POINTS:any[]=[];
const germany=countries.filter((c:any)=>c.code==='DE').flatMap((c:any)=>c.rings.flat());
const scaleFormats=new Map<string,Intl.NumberFormat>();
const scaleFormat={format:(n:number)=>{const locale=currentLocale();if(!scaleFormats.has(locale))scaleFormats.set(locale,new Intl.NumberFormat(locale,{maximumSignificantDigits:3}));return scaleFormats.get(locale)!.format(n);}};
const replayFormats=new Map<string,Intl.DateTimeFormat>();
const replayDateFormat={format:(date:Date)=>{const locale=currentLocale();if(!replayFormats.has(locale))replayFormats.set(locale,new Intl.DateTimeFormat(locale,{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'}));return formatDateParts(replayFormats.get(locale)!,date);}};
const date=(s:string|number)=>replayDateFormat.format(new Date(s))+' UTC';
export function SelectedMarker({bird,x,y}:{bird:any,x:number,y:number}){useLocale();
 const clip=useId().replace(/:/g,'');const r=18;
 const [failed,setFailed]=useState<string|null>(null);
 const preferred=portraitSource(bird),portrait=preferred?.src===failed?portraitSource(bird,{generatedOnly:true}):preferred;
 const [cx,cy,sourceRadius]=portrait?.circle||[128,128,128];
 const scale=r/sourceRadius*1.02;
 // Keep image and clip geometry at CSS-pixel scale. Tiny world-space image
 // bounds lose raster detail in browsers at the map's maximum zoom.
 return <g className="selected-portrait-marker" pointerEvents="none" transform={`translate(${x} ${y})`}><defs><clipPath id={clip} clipPathUnits="userSpaceOnUse"><circle cx="0" cy="0" r={r}/></clipPath></defs><circle cx="0" cy="0" r="23" fill="#202b4d" fillOpacity=".22"/><circle cx="0" cy="0" r={r} fill="#202b4d"/>{portrait&&<image href={portrait.src} onError={()=>{if(portrait.photo)setFailed(portrait.src);}} x={-cx*scale} y={-cy*scale} width={256*scale} height={256*scale} preserveAspectRatio="xMidYMid slice" clipPath={'url(#'+clip+')'}/>}<circle cx="0" cy="0" r={r} fill="none" stroke="#202b4d" strokeWidth="3" vectorEffect="non-scaling-stroke"/></g>;
}
function MigrationMap({birds,trail,color,onBird,replayStatus,onRetry,league=false,legend,timelineTarget,externalTimeline=false,leagueTracks,leagueWindow,leagueLoading=false,leagueFailed=false,backgroundTracks=[],backgroundStatus='',backgroundFailed=false,onRetryBackground}:{birds:any[],trail:any,color:(b:any)=>string,onBird:(b:any,origin?:SVGSVGElement)=>void,replayStatus:string,onRetry:()=>void,league?:boolean,legend?:React.ReactNode,timelineTarget?:HTMLElement|null,externalTimeline?:boolean,leagueTracks?:any[],leagueWindow?:{start:number,end:number},leagueLoading?:boolean,leagueFailed?:boolean,backgroundTracks?:any[],backgroundStatus?:string,backgroundFailed?:boolean,onRetryBackground?:()=>void}){useLocale();
 const prefs=usePreferences();
 const tools=useRef<HTMLDivElement>(null);
 const host=useRef<HTMLDivElement>(null),svg=useRef<SVGSVGElement>(null),pointers=useRef(new Map<number,{x:number,y:number}>()),gesture=useRef<any>(null),didDrag=useRef(false),tapBird=useRef<any>(null),suppressClick=useRef(false);
 const [size,setSize]=useState({w:800,h:610,top:0}),[camera,setCamera]=useState(()=>fitCamera(germany,800,610)),[time,setTime]=useState(0),[playing,setPlaying]=useState(false),[speed,setSpeed]=useState(7);
 const [browsing,setBrowsing]=useState<{id:string|null}|null>(null);
 const [follow,setFollow]=useState(false);
 const [finePointer,setFinePointer]=useState(()=>window.matchMedia('(pointer: fine)').matches);
 useEffect(()=>{const media=window.matchMedia('(pointer: fine)'),update=()=>setFinePointer(media.matches);media.addEventListener('change',update);return()=>media.removeEventListener('change',update);},[]);
 useEffect(()=>{if(!playing)return;return mapPriority.begin();},[playing]);
 const hitRadius=!league&&finePointer?10:22;
 const group=!!leagueTracks;
 // Late history must not take the camera back after a user gesture or playback.
 // A new selection resets this guard; Fit route explicitly opts back into fitting.
 const manualView=useRef(false);
 const wheelCancel=useRef(()=>{});
 const zoomFrame=useRef(0),panFrame=useRef(0),pendingPan=useRef<typeof camera|null>(null);
 function panTo(target:typeof camera){pendingPan.current=target;if(!panFrame.current)panFrame.current=requestAnimationFrame(()=>{panFrame.current=0;if(pendingPan.current){setCamera(pendingPan.current);pendingPan.current=null;}});}

 const reducedMotion=useRef(prefs.reduced);
 const zoomTarget=useRef<typeof camera|null>(null);
 function stopZoom(cancelWheel=true){zoomTarget.current=null;cancelAnimationFrame(zoomFrame.current);zoomFrame.current=0;if(cancelWheel)wheelCancel.current();}
 useEffect(()=>()=>{stopZoom();cancelAnimationFrame(panFrame.current);},[]);
 // Finish an in-flight route fit or reset immediately if motion is reduced.
 useLayoutEffect(()=>{
  reducedMotion.current=prefs.reduced;
  const target=zoomTarget.current;
  if(prefs.reduced&&target){stopZoom();setCamera(target);}
 },[prefs.reduced]);
 function animateCamera(target:typeof camera,duration=480,automatic=false){
  if(automatic)mapPriority.fit(prefs.reduced?0:duration+100);
  else mapPriority.hold(duration+1200);
  stopZoom();
  if(prefs.reduced){setCamera(target);return;}
  zoomTarget.current=target;
  const start=camera,began=performance.now();
  function tick(now:number){
   const t=Math.min(1,(now-began)/duration),ease=t*t*(3-2*t);
   setCamera({x:start.x+(target.x-start.x)*ease,y:start.y+(target.y-start.y)*ease,units:start.units*Math.pow(target.units/start.units,ease)});
   if(t<1)zoomFrame.current=requestAnimationFrame(tick);else {zoomFrame.current=0;zoomTarget.current=null;}
  }
  zoomFrame.current=requestAnimationFrame(tick);
 }
 const fullPoints=useMemo(()=>group?[...new Map(leagueTracks!.flatMap(t=>t.points.length?[t.points[0],t.points.at(-1)]:[]).map(p=>[p[2],p])).values()].sort((a:any,b:any)=>Date.parse(a[2])-Date.parse(b[2])) as any[]:trail?.prepared?.points||trackPoints(trail?.history||[]),[trail?.history,trail?.prepared,leagueTracks]);
 const [windowId,setWindowId]=useState('');
 useEffect(()=>setWindowId(''),[trail?.id]);
 const ranges=useMemo(()=>externalTimeline?playbackRanges(fullPoints):[],[externalTimeline,fullPoints]);
 const range=ranges.find(r=>r.id===windowId);
 const points=useMemo(()=>range?fullPoints.slice(range.from,range.to):fullPoints,[range,fullPoints]);
 const prepared=range?undefined:trail?.prepared;
 const boundsKey=useMemo(()=>JSON.stringify(birds.map(b=>[b.longitude,b.latitude]).sort((a,b)=>a[0]-b[0]||a[1]-b[1])),[birds]);
 const defaultBounds=useMemo(()=>[...germany,...JSON.parse(boundsKey).filter((p:any)=>Number.isFinite(p[0])&&Number.isFinite(p[1]))],[boundsKey]);
 const replay=group||!!trail?.replay&&points.length>0;
 const first=group?leagueWindow!.start:points.length?Date.parse(points[0][2]):0,last=group?leagueWindow!.end:points.length?Date.parse(points.at(-1)[2]):0;
 const cursor=Math.max(first,Math.min(last,time||last)),index=observationIndex(points,cursor),point=points[index];
 const selectedPoints=group?leagueTracks!.find(t=>t.bird.id===trail?.id)?.points||EMPTY_POINTS:points;
 const position=useMemo(()=>replayPosition(selectedPoints,cursor),[selectedPoints,cursor]);
 const teamSegments=useMemo(()=>(leagueTracks||(trail?.id?[]:backgroundTracks)).map(t=>({...t,segments:t.segments||trailSegments(t.points)})),[leagueTracks,backgroundTracks,trail?.id,replay]);
 const fadingCursor=group?cursor:Infinity;
 const displayedBirds=useMemo(()=>group?leagueTracks!.flatMap(t=>{if(!t.points.length||cursor<Date.parse(t.points[0][2]))return [];const p=replayPosition(t.points,cursor);return p?[{...t.bird,longitude:p.longitude,latitude:p.latitude,replayGap:p.gap}]:[];}).concat(trail?.id?birds.filter(b=>b.id!==trail.id):[]):birds.filter(b=>!replay||b.id!==trail?.id),[group,leagueTracks,cursor,trail?.id,birds,replay]);
 const markers=useMemo(()=>displayedBirds.map(bird=>{const [x,y]=mercator([bird.longitude,bird.latitude]);return {bird,x,y};}),[displayedBirds]);
 const anyGap=group?displayedBirds.some(b=>b.replayGap):position?.gap;
 const segments=useMemo(()=>group?[]:prepared?.segments||trailSegments(points),[points,group,prepared]);
 const routeBounds=useMemo(()=>group?[...(!trail?.id?germany:[]),...leagueTracks!.flatMap(t=>t.bounds||t.points)]:prepared?.bounds||points,[leagueTracks,trail?.id,points,group,prepared]);
 useLayoutEffect(()=>{
  const el=host.current,controls=tools.current;
  if(!el||!controls)return;
  const measure=()=>{
   const w=el.clientWidth,h=el.clientHeight;
   // Reserve the actual control rows above the route, including wrapped labels.
   const top=trail?.id?controls.offsetTop+controls.offsetHeight:0;
   setSize(old=>old.w===w&&old.h===h&&old.top===top?old:{w,h,top});
  };
  const observer=new ResizeObserver(measure);
  observer.observe(el);observer.observe(controls);measure();
  return()=>observer.disconnect();
 },[trail?.id]);
 // Fit a newly chosen track; scrubbing moves the camera only when Follow bird is on.
 const trackKey=group?'league:'+String(trail?.id||'all'):trail?.id+':'+Boolean(trail?.replay)+':'+(range?.id||'all');
 useEffect(()=>{manualView.current=false;setTime(last);setPlaying(false);},[trackKey]);
 const previousLast=useRef(last);
 useEffect(()=>{const oldLast=previousLast.current;previousLast.current=last;setTime(t=>!t||t>=oldLast?last:Math.max(first,Math.min(last,t)));},[first,last]);
 useEffect(()=>{if(!trail?.id)setFollow(false);},[trail?.id]);
 // Chase a moving target without restarting an animation on every playback frame.
 const followTarget=useRef<number[]|null>(null);
 followTarget.current=position&&cursor>=Date.parse(selectedPoints[0]?.[2])?position.xy:null;
 useEffect(()=>{
  if(!follow||playing)return;
  stopZoom();
  if(prefs.reduced)return;
  let frame=0,previous=performance.now();

  function tick(now:number){
   const elapsed=Math.min(64,now-previous);previous=now;const target=followTarget.current;
   if(target&&!document.hidden)setCamera(c=>{
    const dx=target[0]-c.x,dy=target[1]-c.y;if(dx===0&&dy===0)return c;
    const settled=Math.hypot(dx,dy)<c.units*.1,weight=settled?1:1-Math.exp(-elapsed/180);
    return {...c,x:c.x+dx*weight,y:c.y+dy*weight};
   });
   frame=requestAnimationFrame(tick);
  }
  frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame);
 },[follow,playing,prefs.reduced]);
 // With reduced motion, paused Follow only needs an update when the position changes.
 const [followX,followY]=followTarget.current||[];
 useEffect(()=>{
  if(prefs.reduced&&follow&&!playing&&followX!=null&&followY!=null)
   setCamera(c=>c.x===followX&&c.y===followY?c:{...c,x:followX,y:followY});
 },[prefs.reduced,follow,playing,followX,followY]);
 useEffect(()=>{
  if(!playing||!replay||first===last)return;
  let cursor=Math.max(first,Math.min(last,time||last)),previous=performance.now(),frame=0;
  function tick(now:number){
   if(document.hidden){setPlaying(false);return;}
   const elapsed=Math.min(100,now-previous);previous=now;
   cursor=Math.min(last,cursor+elapsed*speed*86400);setTime(cursor);
   // Playback and follow share one animation frame and one React commit.
   const target=follow?replayPosition(selectedPoints,cursor)?.xy:null;
   if(target)setCamera(c=>{const weight=prefs.reduced?1:1-Math.exp(-elapsed/180);return {...c,x:c.x+(target[0]-c.x)*weight,y:c.y+(target[1]-c.y)*weight};});
   if(cursor>=last){setPlaying(false);return;}frame=requestAnimationFrame(tick);
  }
  frame=requestAnimationFrame(tick);
  const hidden=()=>{if(document.hidden)setPlaying(false);};document.addEventListener('visibilitychange',hidden);
  return()=>{cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',hidden);};
 },[playing,speed,replay,first,last,points,follow,prefs.reduced,selectedPoints]);
 function seek(t:number){mapPriority.hold();setPlaying(false);setTime(t);}
 function togglePlay(){manualView.current=true;if(playing){setPlaying(false);return;}if(cursor>=last)setTime(first);setPlaying(true);}
 // Hold the current view while history loads, then ease into the complete trail.
 const resetCamera=useMemo(()=>{
  const top=points.length?size.top:0;
  const fit=fitCamera(points.length?routeBounds:defaultBounds,size.w,size.h-top);
  return {...fit,y:fit.y-top*fit.units/2};
 },[points.length,routeBounds,defaultBounds,size]);
 const fittedOnce=useRef(false);
 useEffect(()=>{if(manualView.current||playing||follow&&trail?.id)return;stopZoom();if(!group&&trail?.replay&&!points.length)return;const target=resetCamera;if(fittedOnce.current)animateCamera(target,750,!league&&!trail);else {setCamera(target);fittedOnce.current=true;}},[trackKey,group?points.length:last,size.w,size.h,size.top,defaultBounds]);
 const atResetView=Math.abs(camera.x-resetCamera.x)<=resetCamera.units&&Math.abs(camera.y-resetCamera.y)<=resetCamera.units&&Math.abs(camera.units/resetCamera.units-1)<.001;
 function reset(){manualView.current=false;setFollow(false);setPlaying(false);animateCamera(resetCamera,750);}
 function zoom(factor:number){setBrowsing(null);manualView.current=true;mapPriority.hold();stopZoom();setFollow(false);setCamera(c=>({...c,units:Math.max(.00001,Math.min(3,c.units*factor))}));}
 // Coalesce high-frequency wheel/trackpad events into one camera update per frame.
 const cameraRef=useRef(camera);cameraRef.current=camera;
 useEffect(()=>{
  const el=svg.current;if(!el)return;let frame=0,pending:typeof camera|null=null;
  function cancel(){cancelAnimationFrame(frame);frame=0;pending=null;}
  wheelCancel.current=cancel;
  function tick(){
   frame=0;if(!pending)return;
   const base=cameraRef.current,target=pending,weight=reducedMotion.current?1:.4;
   const settled=Math.abs(target.units-base.units)<base.units*.001;
   const next=settled||weight===1?target:{x:base.x+(target.x-base.x)*weight,y:base.y+(target.y-base.y)*weight,units:base.units+(target.units-base.units)*weight};
   cameraRef.current=next;setCamera(next);
   if(settled||weight===1)pending=null;else frame=requestAnimationFrame(tick);
  }
  function wheel(e:WheelEvent){
   if(!e.deltaY)return;setBrowsing(null);manualView.current=true;e.preventDefault();stopZoom(false);setFollow(false);mapPriority.hold();
   const rect=el!.getBoundingClientRect(),base=pending||cameraRef.current;
   pending=zoomAt(base,Math.exp(wheelDelta(e.deltaY,e.deltaMode,rect.height)*(e.ctrlKey ? .01 : .002)),e.clientX-rect.left-rect.width/2,e.clientY-rect.top-rect.height/2);
   if(!frame)frame=requestAnimationFrame(tick);
  }
  el.addEventListener('wheel',wheel,{passive:false});el.addEventListener('pointerdown',cancel);
  return()=>{el.removeEventListener('wheel',wheel);el.removeEventListener('pointerdown',cancel);cancel();};
 },[]);
 function startGesture(){const p=[...pointers.current.values()];gesture.current={camera:pendingPan.current||camera,center:p.length===2?{x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2}:p[0],distance:p.length===2?Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y):0};}
 function chooseMarker(b:any,origin?:SVGSVGElement){
  mapPriority.hold();
  onBird(birds.find(original=>original.id===b.id)||b,origin);}
 function birdAt(clientX:number,clientY:number,radius=hitRadius){
  const rect=svg.current?.getBoundingClientRect();if(!rect)return [];
  const x=camera.x+(clientX-rect.left-size.w/2)*camera.units,y=camera.y+(clientY-rect.top-size.h/2)*camera.units;
  return nearbyMarkers(markers,x,y,radius*camera.units);
 }
 function selectAt(x:number,y:number,radius=hitRadius){
  const choices=birdAt(x,y,radius);if(!choices.length)return;
  if(choices.length>1&&camera.units>.00001){
   const rect=svg.current!.getBoundingClientRect();setFollow(false);setPlaying(false);
   animateCamera({x:camera.x+(x-rect.left-size.w/2)*camera.units,y:camera.y+(y-rect.top-size.h/2)*camera.units,units:Math.max(.00001,camera.units*.3)});
  }else chooseMarker(choices[0]);
 }
 function down(e:React.PointerEvent<SVGSVGElement>){setBrowsing(null);mapPriority.hold();
  if(e.button!==0)return;
  stopZoom();
  if(!pointers.current.size){didDrag.current=false;suppressClick.current=false;}
  const target=(e.target as Element).closest('[data-bird]');
  tapBird.current=birdAt(e.clientX,e.clientY,e.pointerType==='mouse'?hitRadius:22)[0]||null;
  if(target&&e.pointerType==='mouse')return;
  pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(pointers.current.size>1){didDrag.current=true;tapBird.current=null;}
  e.currentTarget.setPointerCapture(e.pointerId);startGesture();
 }
 function move(e:React.PointerEvent<SVGSVGElement>){if(!pointers.current.has(e.pointerId)||!gesture.current)return;mapPriority.hold();pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});const p=[...pointers.current.values()],g=gesture.current,center=p.length===2?{x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2}:p[0];const dx=center.x-g.center.x,dy=center.y-g.center.y;if(Math.abs(dx)+Math.abs(dy)>4||p.length>1){didDrag.current=true;manualView.current=true;setFollow(false);setPlaying(false);}const distance=p.length===2?Math.hypot(p[1].x-p[0].x,p[1].y-p[0].y):0,units=g.distance&&distance?Math.max(.00001,Math.min(3,g.camera.units*g.distance/distance)):g.camera.units;const rect=e.currentTarget.getBoundingClientRect();panTo({x:g.camera.x+(g.center.x-rect.left-size.w/2)*g.camera.units-(center.x-rect.left-size.w/2)*units,y:Math.max(0,Math.min(1024,g.camera.y+(g.center.y-rect.top-size.h/2)*g.camera.units-(center.y-rect.top-size.h/2)*units)),units});}
 function up(e:React.PointerEvent<SVGSVGElement>){if(!pointers.current.has(e.pointerId))return;if(e.pointerType!=='mouse')suppressClick.current=true;if(e.type==='pointerup'&&e.pointerType!=='mouse'&&!didDrag.current&&tapBird.current&&pointers.current.size===1)selectAt(e.clientX,e.clientY,22);tapBird.current=null;pointers.current.delete(e.pointerId);if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);if(pointers.current.size)startGesture();else gesture.current=null;}
 // Render marker images in screen space; extreme SVG viewBox magnification
 // otherwise destroys raster sampling precision even with a local transform.
 const box=[0,0,size.w,size.h].join(' ');
 const screenX=(x:number)=>(x-camera.x)/camera.units+size.w/2;
 const screenY=(y:number)=>(y-camera.y)/camera.units+size.h/2;
 const markerRadius=7;
 // Keep DOM focus on the map. A virtual cursor avoids scrolling to SVG
 // nodes, including markers clipped by the camera or covered by a control.
 const browseHint=tr("Enter to browse visible storks. Use arrows to move, Enter to open, Escape to exit.");

 function inBounds(x:number,y:number){
  return x>=markerRadius&&x<=size.w-markerRadius&&y>=markerRadius&&y<=size.h-markerRadius;
 }
 const browsingHere=browsing!==null;
 const activeMarker=browsingHere?markers.find(m=>m.bird.id===browsing.id&&inBounds(screenX(m.x),screenY(m.y))):undefined;
 function mapKey(e:React.KeyboardEvent<SVGSVGElement>){
  if(e.target!==e.currentTarget||e.altKey||e.metaKey||e.ctrlKey)return;
  const shifts:Record<string,number[]>={ArrowLeft:[-60,0],ArrowRight:[60,0],ArrowUp:[0,-60],ArrowDown:[0,60]};
  if(e.key==='Escape'&&browsingHere){
   e.preventDefault();e.stopPropagation();setBrowsing(null);return;
  }
  const activate=e.key==='Enter'||e.key===' ';
  if(activate||e.key==='Home'||e.key==='End'||(browsingHere&&shifts[e.key])){
   e.preventDefault();
   if(activate&&e.repeat)return;
   stopZoom();setPlaying(false);setFollow(false);manualView.current=true;
   const rect=e.currentTarget.getBoundingClientRect();
   const obstacles=Array.from(host.current!.querySelectorAll('.maptools button,.map-distance-scale,.map-trail-status,.flock-legend'),node=>node.getBoundingClientRect());
   const visible=markers.filter(m=>{
    const x=screenX(m.x),y=screenY(m.y);
    return inBounds(x,y)&&
     !obstacles.some(r=>x+rect.left>=r.left&&x+rect.left<=r.right&&y+rect.top>=r.top&&y+rect.top<=r.bottom);
   });
   const current=activeMarker?visible.indexOf(activeMarker):-1;
   if(activate&&current>=0){setBrowsing(null);chooseMarker(activeMarker!.bird,e.currentTarget);return;}
   const last=visible.length-1;
   const backwards=e.key==='ArrowLeft'||e.key==='ArrowUp';
   const index=e.key==='End'?last:e.key==='Home'?0:backwards?(current<=0?last:current-1):(current===last?0:current+1);
   setBrowsing({id:visible[index]?.bird.id??null});
   return;
  }
  if(shifts[e.key]){manualView.current=true;mapPriority.hold();e.preventDefault();stopZoom();setFollow(false);setPlaying(false);const [x,y]=shifts[e.key];setCamera(c=>({...c,x:c.x+x*c.units,y:c.y+y*c.units}));}else if(e.key==='+'||e.key==='='){e.preventDefault();zoom(.7);}else if(e.key==='-'){e.preventDefault();zoom(1.4);}
 }
 const scale=mapScale(camera,size.h,prefs.units);
 const scaleLabel=scale?scaleFormat.format(scale.distance)+' '+scale.units:'';
 function step(delta:number){if(!points.length)return;const candidates=[first,last];for(const track of group?leagueTracks!:[{points}]){const p=track.points,i=observationIndex(p,cursor);if(i<0)continue;for(const j of [i-1,i,i+1])if(p[j])candidates.push(Date.parse(p[j][2]));}seek(delta<0?Math.max(first,...candidates.filter(t=>t<cursor)):Math.min(last,...candidates.filter(t=>t>cursor)));}

 const speeds=[1,7,30,90];
 const speedLabel=tr("Playback speed")+" · "+speed+"x";
 const [wideTimeline,setWideTimeline]=useState(()=>window.matchMedia('(min-width:901px)').matches);
 useEffect(()=>{
  const media=window.matchMedia('(min-width:901px)');
  const update=()=>setWideTimeline(media.matches);
  media.addEventListener('change',update);
  return()=>media.removeEventListener('change',update);
 },[]);
 const rangeControl=externalTimeline&&trail?.id&&ranges.length>0&&<label className="map-options">
  <span>{tr("Playback range")}</span>
  <select aria-label={tr("Playback range")} value={range?.id||''} onChange={e=>{setPlaying(false);setFollow(false);setWindowId(e.target.value);}}>
    <option value="">{tr("Full history")}</option>
    {ranges.map(r=><option key={r.id} value={r.id}>{r.kind==='days'?(r.value===7?tr("Last 7 days"):tr("Last 30 days")):r.value}</option>)}
   </select>
 </label>;
 const timeline=<>
 {!group&&trail?.replay&&!replay&&<div className="migration-timeline replay-load" role="status" aria-live="polite" aria-busy={!replayStatus||sourceMessage(replayStatus).startsWith('Loading')}>
 {(!replayStatus||sourceMessage(replayStatus).startsWith('Loading'))&&<span className="replay-spinner" aria-hidden="true"/>}
 <span>{storedMessage(replayStatus)||tr("Loading migration timeline…")}</span>
 {sourceMessage(replayStatus).startsWith('Could not')&&<button onClick={onRetry}>{tr("Retry timeline")}</button>}
 </div>}
 {replay&&<div className="migration-timeline timeline-compact"><div className="playback-controls"><button className="primary" onClick={togglePlay} disabled={points.length<2} aria-label={playing?tr("Pause migration playback"):tr("Play migration playback")}>{playing?<span><svg aria-hidden="true" width="10" height="12" viewBox="0 0 10 12" fill="currentColor" style={{verticalAlign:"-1px"}}><path d="M0 0h3.5v12H0zM6.5 0H10v12H6.5z"/></svg> {tr("Pause")}</span>:tr("▶ Play")}</button>
 <button type="button" className="playback-speed" aria-label={speedLabel} title={speedLabel} onClick={()=>setSpeed(current=>speeds[(speeds.indexOf(current)+1)%speeds.length])}><bdi dir="ltr">{speed}x</bdi></button>
 {wideTimeline&&rangeControl}
 <div className="replay-date-actions"><time className="playback-time" dateTime={new Date(cursor).toISOString()}>{date(cursor)}</time></div>{anyGap&&<span className="tracking-gap">{tr("Tracking gap — holding position")}</span>}</div><div className="timeline-dial"><input dir="ltr" type="range" aria-label={tr("Migration timeline")} aria-valuetext={tr("Timeline ")+date(cursor)+(anyGap?tr(". Tracking gap."):'')} min={first} max={Math.max(first+1,last)} step="1" value={cursor} disabled={points.length<2} onChange={e=>seek(Number(e.target.value))} onPointerDown={()=>setPlaying(false)} onKeyDown={e=>{setPlaying(false);if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1);}}}/></div><div className="timeline-dates"><span>{new Date(first).toISOString().slice(0,10)}</span><span>{new Date(last).toISOString().slice(0,10)}</span></div></div>}
 </>;
 return <section className={'migration-map'+((group||trail?.replay)&&!externalTimeline?' has-replay':'')} aria-label={tr("Interactive migration map")}>
 <div ref={host} className="map mercator-map" data-background-trails={teamSegments.filter(t=>t.points.length>1).length} data-selected-bird={trail?.id||''}><GeographyCanvas camera={camera} size={size} dark={prefs.dark}/><TrailCanvas camera={camera} size={size} segments={segments} prepared={prepared} points={points} index={index} replay={!group&&replay} position={position} tracks={teamSegments} cursor={fadingCursor} color={color}/><svg className="map-interaction-layer" ref={svg} viewBox={box} data-camera={[camera.x,camera.y,camera.units].join(' ')} role="group" aria-label={tr("Migration map. Drag to pan; scroll or pinch to zoom. Use arrow keys to pan and plus or minus to zoom.")+" "+browseHint} tabIndex={0} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onBlur={()=>setBrowsing(null)} onKeyDown={mapKey}>
 <text x={screenX(mercator([10.5,53.8])[0])} y={screenY(mercator([10.5,53.8])[1])} textAnchor="middle" fontSize={10} fill={prefs.dark?'#e3c771':'#202b4d'} fontWeight="bold">{tr("GERMANY · FINISH")}</text>

 {markers.map(({bird:b,x:worldX,y:worldY})=>{const x=screenX(worldX),y=screenY(worldY);
 return <g data-bird={b.id} key={b.id} role="button" aria-hidden={!inBounds(x,y)} aria-label={tr("View ")+birdName(b)} onClick={e=>{if(!didDrag.current&&!suppressClick.current){if(e.detail===0)chooseMarker(b);else selectAt(e.clientX,e.clientY);}}}><title>{birdName(b)}</title><circle className="bird-hit-target" cx={x} cy={y} r={hitRadius} fill="transparent"/>{b.id===trail?.id?<SelectedMarker bird={b} x={x} y={y}/>:(<circle cx={x} cy={y} r={markerRadius} fill={color(b)} stroke="white" strokeWidth="2" vectorEffect="non-scaling-stroke"/>)}</g>;})}
 {!group&&replay&&point&&<g role="img" aria-label={birdName(trail)+(position?.estimated?tr(" estimated location: "):tr(" recorded location: "))+date(position?.estimated?time:point[2])}><SelectedMarker bird={trail} x={screenX(position!.xy[0])} y={screenY(position!.xy[1])}/><title>{birdName(trail)} · {position?.estimated?tr("Estimated position · "):''}{date(position?.estimated?time:point[2])}</title></g>}
 {activeMarker&&<g aria-hidden="true" pointerEvents="none" transform={'translate('+screenX(activeMarker.x)+' '+screenY(activeMarker.y)+')'}>
  <circle r="14" fill="none" stroke="#111827" strokeWidth="6"/>
  <circle r="14" fill="none" stroke="white" strokeWidth="3"/>
 </g>}
 </svg>
 {!browsingHere&&<div className="map-keyboard-hint" aria-hidden="true">{browseHint}</div>}
 <div role="status" className="map-keyboard-status">{browsingHere&&(activeMarker?birdName(activeMarker.bird):tr("No visible storks. Press Escape to pan."))}</div>
 {scale&&<div className="map-distance-scale" style={{width:scale.pixels}} title={tr("Approximate ground distance at the scale bar's latitude")} aria-label={tr("Map scale: ")+scaleLabel}><span>{scaleLabel}</span><i aria-hidden="true"/></div>}<div ref={tools} className="maptools"><button aria-label={tr("Zoom in")} onClick={()=>zoom(.7)}>+</button><button aria-label={tr("Zoom out")} onClick={()=>zoom(1.4)}>−</button>{(trail?.id||!atResetView)&&<button onClick={reset}>{trail?.id?tr("Fit route"):tr("Reset view")}</button>}{trail?.id&&<button type="button" className="follow-bird" aria-pressed={follow} disabled={!trail?.id||!selectedPoints.length} onClick={()=>{mapPriority.hold(2200);setFollow(v=>!v);}}>{tr("Follow bird")}</button>}</div>
 {group&&<div className="flock-overlay">
  {(leagueLoading||leagueFailed||!points.length)&&<div className="map-trail-status" role="status">{leagueLoading?tr("Loading flock trails…"):leagueFailed?tr("Some trails could not load."):tr("No observations in this window.")}{leagueFailed&&<button onClick={onRetry}>{tr("Retry trails")}</button>}</div>}
  {legend}
 </div>}
 {!group&&!trail?.id&&backgroundStatus&&<div className="map-trail-status" role="status">{backgroundStatus}{backgroundFailed&&<button onClick={onRetryBackground}>{tr("Retry trails")}</button>}</div>}
 </div>
 {!wideTimeline&&rangeControl}
 {externalTimeline?(timelineTarget?createPortal(timeline,timelineTarget):null):timeline}
 </section>;
}

export default memo(MigrationMap);
