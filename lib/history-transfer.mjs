import {isDeepStrictEqual} from 'node:util';
import {encodeHistory,decodeHistory} from './history-codec.mjs';

export async function readArchiveMonth(api,birdId,lease,month){
 const archive=await api({action:'read',birdId,lease,month,manifest:true});
 let binary=archive.binary===true;
 if(archive.parts){
  const pieces=[];
  binary=true;
  for(let part=0;part<archive.parts.count;part++){
   const piece=await api({action:'readPart',birdId,lease,month,generation:archive.parts.generation,part});
   pieces.push(piece.data);
   if(piece.binary!==true)binary=false;
  }
  archive.data=pieces.join('');
 }
 if(!archive.data)return {rows:[],reusable:false};
 return {rows:decodeHistory(Buffer.from(archive.data,'base64')),reusable:binary&&archive.atDestination===true};
}

export async function readArchive(api,birdId,lease,month){
 return (await readArchiveMonth(api,birdId,lease,month)).rows;
}

// Compare the complete retained payload. The preview omits outliers and most fixes.
// Only compare fields owned by history; statistics maintains migration separately.
export function unchangedMonth(archive,context,month,rows,summary){
 const prior=context.summaries[month];
 return archive.reusable&&Array.isArray(context.legacyMonths)&&!context.legacyMonths.includes(month)
  &&!!prior&&Object.keys(summary).every(key=>isDeepStrictEqual(prior[key],summary[key]))
  &&archive.rows.length===rows.length&&rows.every((row,i)=>isDeepStrictEqual(row,archive.rows[i]));
}

export async function writeArchive(api,birdId,lease,month,rows,summary){
 const bytes=encodeHistory(rows);let data=bytes.toString('base64');
 if(data.length>500000){const count=Math.ceil(data.length/500000);for(let part=0;part<count;part++)await api({action:'part',birdId,lease,month,part,binary:true,data:data.slice(part*500000,(part+1)*500000)});data=`parts:${lease}:${count}`;}
 await api({action:'chunk',birdId,lease,month,data,binary:true,summary});
 // Verify every retained field through the actual database read path before pruning.
 const readback=await readArchive(api,birdId,lease,month);
 if(JSON.stringify(readback)!==JSON.stringify(rows))throw Error('Archive verification failed; legacy copy preserved');
 await api({action:'pruneLegacy',birdId,lease,month,verifiedSummary:summary});
 return bytes.length;
}
