// Only known server diagnostics enter public workflow logs; never echo an
// arbitrary response body (which may be an upstream HTML error page).
const reasons=new Set(['Unauthorized','Invalid JSON','Payload too large','Unapproved study','Bird no longer eligible','Bird does not qualify for its first research backfill','Invalid claim identifier','History is already running','Invalid history lease','Invalid migration summary','Archive changed; rescan required','Incomplete stored archive','Invalid archive part','Archive generation changed','Archive part missing','Unknown history action']);
export async function statisticsResponse(response,action){
 if(response.ok)return response.json();
 const body=await response.json().catch(()=>null);
 const reason=reasons.has(body?.error)?body.error:undefined;
 const lock=response.status===409&&action==='claim'&&reason==='History is already running';
 const code=body?.code==='BIRD_NO_LONGER_ELIGIBLE'||(lock&&['STATISTICS_LOCK_BUSY','STATISTICS_LOCK_PERSISTENT'].includes(body?.code))?body.code:undefined;
 throw Object.assign(Error(`Statistics API HTTP ${response.status} for ${action}${reason?`: ${reason}`:''}`),{status:response.status,action,code});
}
export function statisticsEligibilitySkip(error){
 return error?.status===400&&error?.action==='claim'&&error?.code==='BIRD_NO_LONGER_ELIGIBLE';
}
