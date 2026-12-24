import {fetchWithTimeout} from './request-timeout.mjs';

export async function authenticatedFetch(getToken,url,options={},fetcher=fetch){
 const {retryUnauthorized=true,...request}=options;
 if(!getToken)throw Error('Sign in before managing leagues.');
 async function send(fresh){
  const token=await getToken(fresh?{skipCache:true}:undefined);
  if(!token)throw Error('Your sign-in session is not ready. Finish signing in, then retry.');
  const headers=new Headers(request.headers);
  headers.set('Authorization','Bearer '+token);
  return fetchWithTimeout(url,{...request,headers},fetcher);
 }
 const result=await send(false);
 return result.status===401&&retryUnauthorized?send(true):result;
}
