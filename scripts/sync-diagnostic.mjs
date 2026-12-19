import {appendFileSync} from 'node:fs';

// Publish only a fixed label. Do not let diagnostics alter the runner outcome.
export function diagnosticLabel(error){
 if(error.code==='STATISTICS_LOCK_PERSISTENT')return 'Persistent statistics lock';
 if(!['events','month-events','study-access','individual-metadata'].includes(error.operation))return;
 if(Number.isInteger(error.httpStatus)&&error.httpStatus>=400&&error.httpStatus<600)return 'Movebank HTTP '+error.httpStatus;
 if(error.networkCodes?.length)return 'Movebank connection failed';
}
export function reportDiagnostic(error){
 const label=diagnosticLabel(error);
 if(!label||!process.env.GITHUB_OUTPUT)return;
 try{appendFileSync(process.env.GITHUB_OUTPUT,'cause='+label+'\n');}
 catch{console.warn('Could not record sync diagnostic');}
}
