import {retryHistory} from './history-retry.mjs';
import {statisticsEligibilitySkip} from './statistics-response.mjs';

// Resume from persisted summaries after an ambiguous write response. Reusing the
// claim ID also recovers a claim whose response was lost, without stealing locks.
export async function retryStatisticsBird(api,birdId,calculate,options={}){
 const lease=crypto.randomUUID();
 let competingOwner=false;
 try{
  return await retryHistory(async()=>{
   let context;
   try{context=await api({action:'claim',purpose:'statistics',birdId,lease});}
   catch(error){
    if(statisticsEligibilitySkip(error))return {skipped:true,code:error.code};
    if(error?.status===409&&error.action==='claim'&&error.code==='STATISTICS_LOCK_BUSY'){
     competingOwner=true;
     return {deferred:true,code:error.code};
    }
    throw error;
   }
   return calculate(context,lease);
  },options);
 }finally{
  if(!competingOwner)await api({action:'release',birdId,lease}).catch(()=>{});
 }
}
