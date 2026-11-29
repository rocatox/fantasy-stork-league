import {sourceIndividual} from './source-identity.mjs';
class HistoryIdentityMismatch extends Error {
 constructor(){super('History individual filter mismatch');}
}
// A label can change between daily metadata discovery and an event download.
// Refresh once by stable individual ID; never accept arbitrary returned labels.
export async function readIdentityCheckedEvents({individual,read,refresh,reset,onRow,retry=fn=>fn()}){
 const id=String(individual?.id||'');
 if(!id)throw Error('History individual identity missing');
 let current=individual;
 for(let attempt=0;attempt<2;attempt++){
  try{
   const count=await retry(()=>{reset();return read(event=>{
    if(event.individual_local_identifier!==current.local_identifier)throw new HistoryIdentityMismatch();
    onRow(event);
   });});
   return {count,individual:current};
  }catch(error){
   if(!(error instanceof HistoryIdentityMismatch)||attempt)throw error;
   const updated=sourceIndividual({individualId:id},await refresh());
   if(!updated?.local_identifier||updated.local_identifier===current.local_identifier)throw error;
   current=updated;
  }
 }
}
