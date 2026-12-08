// Only allowlisted classifications may leave the authorization boundary.
const codes=new Set(['invalid_request','invalid_client','invalid_grant','unauthorized_client','unsupported_grant_type','invalid_scope','access_denied','temporarily_unavailable','server_error','admin_policy_enforced']);
export async function authorizeDrive(cfg,fetcher=fetch){
 let response;
 try{
  response=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',body:new URLSearchParams({client_id:cfg.clientId,client_secret:cfg.clientSecret,refresh_token:cfg.refreshToken,grant_type:'refresh_token'}),signal:AbortSignal.timeout(30000)});
 }catch(error){
  return {ok:false,category:['TimeoutError','AbortError'].includes(error?.name)?'timeout':'network-error'};
 }
 let body;
 try{body=await response.json();}catch{return {ok:false,httpStatus:response.status,category:'invalid-response'};}
 if(!response.ok||typeof body?.access_token!=='string'||!body.access_token){
  return {ok:false,httpStatus:response.status,category:'oauth-error',oauthError:codes.has(body?.error)?body.error:'unknown'};
 }
 return {ok:true,accessToken:body.access_token};
}
export function authorizationSummary(result){
 if(result.ok)return {ok:true,stage:'Drive authorization'};
 return {ok:false,stage:'Drive authorization',category:result.category,...(result.httpStatus?{httpStatus:result.httpStatus}:{}),...(result.oauthError?{oauthError:result.oauthError}:{})};
}
