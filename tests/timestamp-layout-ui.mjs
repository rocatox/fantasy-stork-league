import assert from 'node:assert/strict';

// Exercise the real timeline layout with every month and both day periods.
export async function checkTimestampLayout(page,lang){
 const result=await page.locator('.playback-time').first().evaluate((time,lang)=>{
  const original=time.textContent,host=time.closest('.migration-timeline');
  const nodes=[host,host.querySelector('.timeline-dial'),time];
  const rects=()=>nodes.map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]});
  const baseline=rects();let drift=0,overflow=false;
  const format=new Intl.DateTimeFormat(lang,{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
  for(let month=0;month<12;month++)for(const hour of [0,5,12,17,23]){
   time.textContent=format.format(new Date(Date.UTC(2026,month,27,hour,59)))+' UTC';
   rects().forEach((r,i)=>r.forEach((v,j)=>{drift=Math.max(drift,Math.abs(v-baseline[i][j]));}));
   overflow ||= time.scrollWidth>time.clientWidth+1||time.scrollHeight>time.clientHeight+1;
  }
  time.textContent=original;return {drift,overflow};
 },lang);
 assert.ok(result.drift<0.5,`${lang}: timestamp shifts timeline by ${result.drift}px`);
 assert.equal(result.overflow,false,`${lang}: timestamp clipped`);
}
