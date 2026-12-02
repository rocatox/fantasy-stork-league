const operations=new Set(['queue','retention','study-access','individual-metadata','events','month-events','claim','read','readPart','part','chunk','chunks','pruneLegacy','complete','release']);
const networkCodes=new Set(['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EAI_AGAIN','ENOTFOUND','ENETUNREACH','EHOSTUNREACH','EPIPE','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET','CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','DEPTH_ZERO_SELF_SIGNED_CERT','ERR_TLS_CERT_ALTNAME_INVALID']);
// Keep the original error/cause for retry classification, but never serialize it.
const contexts=new WeakMap();
export async function historyOperation(run,operation,attempt=1){
 try{return await run();}catch(error){
  const failure=error instanceof Error?error:Error('Unknown history error');
  const label=operations.has(operation)?operation:'processing';
  if(!contexts.has(failure)||contexts.get(failure).operation===label)contexts.set(failure,{operation:label,attempts:attempt});
  throw failure;
 }
}
export function historyNetworkCodes(error){
 const codes=new Set(),seen=new Set();
 function visit(value,depth=0){
  if(!value||typeof value!=='object'||depth>4||seen.has(value))return;
  seen.add(value);
  if(networkCodes.has(value.code))codes.add(value.code);
  visit(value.cause,depth+1);
  if(Array.isArray(value.errors))for(const child of value.errors.slice(0,8))visit(child,depth+1);
 }
 visit(error);
 return [...codes].sort();
}
export function historyDiagnostic(error,secrets=[]){
 let reason=String(error?.message||'Unknown history error');
 for(const secret of secrets)if(secret)reason=reason.split(secret).join('[redacted]');
 reason=reason.replace(/https?:\/\/\S+/gi,'[URL redacted]').replace(/[\r\n\t\x00-\x1f\x7f]/g,' ').slice(0,180);
 const codes=historyNetworkCodes(error);
 const status=String(error?.message||'').match(/HTTP ([1-5]\d{2})\b/);
 return {...(contexts.get(error)||{operation:'processing'}),...(status?{httpStatus:Number(status[1])}:{}),...(codes.length?{networkCodes:codes}:{}),reason};
}
