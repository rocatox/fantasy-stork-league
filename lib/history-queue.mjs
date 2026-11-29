// Freeze the target slot for a run: crossing a boundary must not restart its head.
export function pendingHistory(birds,slot,{verify=false,birdId}={}){
 const age=b=>Date.parse(b.archiveState?.cursor||b.archiveState?.queuedAt||'')||0;
 return birds.filter(b=>(!birdId||b.id===birdId)&&(verify||b.archiveState?.slot!==slot))
  .sort((a,b)=>age(a)-age(b)||a.id.localeCompare(b.id));
}
