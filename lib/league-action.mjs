import {authenticatedFetch} from './authenticated-fetch.mjs';

// Null means the write may have committed. Only a new player gesture can send another POST.
export async function submitLeagueAction(getToken, payload, fetcher=fetch, beforeSend=()=>{}) {
 const options={method:'POST',retryUnauthorized:false,headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)};
 let sent=false;
 /** @type {{league?:{id:string},left?:boolean,error?:string}|null} */
 let data=null;
 try {
  const response=await authenticatedFetch(getToken,'/api/leagues',options,async (url,request)=>{
   // Authentication can finish after the browser loses and regains connectivity.
   beforeSend();
   sent=true;
   const result=await fetcher(url,request);
   // Keep the request timeout active through the response body.
   data=await result.json().catch(()=>null);
   return result;
  });
  if(response.status===408||response.status>=500)return null;
  if(response.ok && !(payload.action==='leave'?data?.left===true:data?.league?.id))return null;
  return {response,data:data??{}};
 } catch(error) {
  if(!sent)throw error; // Authentication failed before dispatch.
  return null;
 }
}
