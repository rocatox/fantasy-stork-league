export function retention(files){
 // Inputs must already belong to our private folder; unknown or unverified files are untouched.
 const candidates=files.filter(f=>f.appProperties?.fslBackup==='v1'&&f.appProperties?.verified==='true'&&/^fsl-\d{4}-\d{2}-\d{2}T[\d-]+Z\.tar\.gz\.enc$/.test(f.name)&&Number.isFinite(Date.parse(f.appProperties.capturedAt)));
 candidates.sort((a,b)=>Date.parse(b.appProperties.capturedAt)-Date.parse(a.appProperties.capturedAt));
 const keep=new Set(),days=new Set(),weeks=new Set();
 for(const f of candidates){const day=f.appProperties.capturedAt.slice(0,10);if(!days.has(day)&&days.size<7){days.add(day);keep.add(f.id);}}
 const oldestDaily=[...days].sort()[0];
 for(const f of candidates){if(keep.has(f.id)||f.appProperties.capturedAt.slice(0,10)>=oldestDaily)continue;const d=new Date(f.appProperties.capturedAt);d.setUTCHours(0,0,0,0);d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));const week=d.toISOString().slice(0,10);if(!weeks.has(week)&&weeks.size<4){weeks.add(week);keep.add(f.id);}}
 return candidates.filter(f=>!keep.has(f.id));
}
