import {historyNetworkCodes} from '../lib/history-diagnostics.mjs';

const known=new Map([
 ['Study download budget exhausted; previous snapshot retained','study-deadline'],
 ['Study access or license changed; review required','access-review'],
 ['Study license acceptance requires review','access-review'],
 ['Study license is not approved','access-review'],
 ['Empty response or access/license review required','empty-or-restricted'],
 ['Individual metadata schema changed','metadata-schema'],
 ['Duplicate stable individual identity; review required','duplicate-identity'],
 ['Movebank unexpectedly returned an empty event export; existing data retained','empty-export'],
 ['Empty event response','empty-export'],
 ...['Truncated CSV','Unexpected event response','Malformed event row','Event record too large','Truncated event CSV'].map(s=>[s,'invalid-export'])
]);

// Classify locally. Never serialize exception text, URLs, response bodies or causes.
export function studyFailure(error){
 const message=typeof error?.message==='string'?error.message:'';
 const http=/^(Movebank|Snapshot API) returned HTTP ([1-5]\d\d)$/.exec(message);
 if(http)return {reason:http[1]==='Movebank'?'source-http':'api-http',httpStatus:Number(http[2])};
 if(known.has(message))return {reason:known.get(message)};
 const networkCodes=historyNetworkCodes(error);
 const timeout=error?.name==='TimeoutError'||networkCodes.some(code=>code.includes('TIMEOUT')||code==='ETIMEDOUT')||
  (message.startsWith('Movebank connection failed:')&&/timeout|timed out/i.test(message));
 const connection=networkCodes.length||message.startsWith('Movebank connection failed:')||message==='fetch failed'||message==='terminated';
 const reason=timeout?'timeout':error?.name==='AbortError'?'aborted':connection?'connection':error instanceof SyntaxError?'invalid-json':'unknown';
 return {reason,...(networkCodes.length?{networkCodes}:{})};
}

// All strings in progress are assigned by the runner, never by the source.
// The outer attempt and per-request retries have different budgets.
export function studyProgress(studyId,attempt,budget){
 const started=Date.now();
 const progress={
  operation:'context',mode:undefined,deadline:undefined,sourceAttempt:undefined,
  partitionsTotal:undefined,partitionsCompleted:0,eventRows:0,retries:0,
  fields(){
   const now=Date.now();
   return {studyId,attempt,operation:progress.operation,mode:progress.mode,
    elapsedMs:now-started,stageRemainingMs:budget?.remaining(),
    downloadRemainingMs:progress.deadline===undefined?undefined:Math.max(0,progress.deadline-now),
    partitionsTotal:progress.partitionsTotal,partitionsCompleted:progress.partitionsCompleted,
    eventRows:progress.eventRows,sourceAttempt:progress.sourceAttempt,retries:progress.retries};
  }
 };
 return progress;
}
