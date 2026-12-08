// Only allowlisted classifications may leave the authorization boundary.
const codes=new Set(['invalid_request','invalid_client','invalid_grant','unauthorized_client','unsupported_grant_type','invalid_scope','access_denied','temporarily_unavailable','server_error','admin_policy_enforced']);
const permanentCodes=new Set(['invalid_request','invalid_client','invalid_grant','unauthorized_client','unsupported_grant_type','invalid_scope','access_denied','admin_policy_enforced']);
async function attemptAuthorization(cfg,fetcher,now){
 const startedAt=now();
 let response;
 try{
  response=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',body:new URLSearchParams({client_id:cfg.clientId,client_secret:cfg.clientSecret,refresh_token:cfg.refreshToken,grant_type:'refresh_token'}),signal:AbortSignal.timeout(30000)});
 }catch(error){
  return {ok:false,category:['TimeoutError','AbortError'].includes(error?.name)?'timeout':'network-error'};
 }
 const retryAfter=response.headers.get('retry-after');
 const retryAfterMs=retryAfter===null?0:/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:Math.max(0,Date.parse(retryAfter)-now())||0;
 let body;
 try{body=await response.json();}catch(error){return {ok:false,httpStatus:response.status,category:['TimeoutError','AbortError'].includes(error?.name)?'timeout':error?.name==='TypeError'?'network-error':'invalid-response',retryAfterMs};}
 if(!response.ok||typeof body?.access_token!=='string'||!body.access_token){
  return {ok:false,httpStatus:response.status,category:'oauth-error',oauthError:codes.has(body?.error)?body.error:'unknown',retryAfterMs};
 }
 return {ok:true,accessToken:body.access_token,expiresAt:typeof body.expires_in==='number'&&Number.isFinite(body.expires_in)&&body.expires_in>0?startedAt+body.expires_in*1000:0};
}
export async function authorizeDrive(cfg,fetcher=fetch,{sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),random=Math.random,now=Date.now,onRetry=()=>{}}={}){
 for(let attempts=1;attempts<=3;attempts++){
  const result={...await attemptAuthorization(cfg,fetcher,now),attempts};
  const transient=!permanentCodes.has(result.oauthError)&&(result.category==='network-error'||result.category==='timeout'||result.httpStatus===429||result.httpStatus>=500&&result.httpStatus<=599||['temporarily_unavailable','server_error'].includes(result.oauthError));
  if(result.ok||!transient||attempts===3)return result;
  const delayMs=Math.max(2000*2**(attempts-1)+Math.floor(random()*1000),result.retryAfterMs||0);
  // Never retry earlier than Retry-After; defer long waits to the next workflow.
  if(delayMs>60000)return result;
  onRetry({...authorizationSummary(result),nextAttempt:attempts+1,delayMs});
  await sleep(delayMs);
 }
}
export function authorizationSummary(result){
 if(result.ok)return {ok:true,stage:'Drive authorization',attempts:result.attempts};
 return {ok:false,stage:'Drive authorization',attempts:result.attempts,category:result.category,...(result.httpStatus?{httpStatus:result.httpStatus}:{}),...(result.oauthError?{oauthError:result.oauthError}:{})};
}
