import {appendFileSync} from 'node:fs';

// Publish only a fixed label. Do not let diagnostics alter the runner outcome.
export function diagnosticLabel(error){
 if(error.code==='STATISTICS_LOCK_PERSISTENT')return 'Persistent statistics lock';
 if(error.reason==='study-deadline')return 'Study download deadline';
 if(error.reason==='access-review')return 'Study access review';
 if(['context','commit'].includes(error.operation)){
  if(Number.isInteger(error.httpStatus)&&error.httpStatus>=400&&error.httpStatus<600)return 'Snapshot HTTP '+error.httpStatus;
  return;
 }
 if(!['events','month-events','study-access','individual-metadata','deployment-metadata'].includes(error.operation))return;
 if(error.reason==='timeout')return 'Movebank timeout';
 if(error.reason==='connection')return 'Movebank connection failed';
 if(Number.isInteger(error.httpStatus)&&error.httpStatus>=400&&error.httpStatus<600)return 'Movebank HTTP '+error.httpStatus;
 if(error.networkCodes?.length)return 'Movebank connection failed';
}
export function reportDiagnostic(error){
 const label=diagnosticLabel(error);
 if(!label||!process.env.GITHUB_OUTPUT)return;
 try{appendFileSync(process.env.GITHUB_OUTPUT,'cause='+label+'\n');}
 catch{console.warn('Could not record sync diagnostic');}
}
