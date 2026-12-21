import {STUDY_IDS} from '../lib/operational-policy.mjs';

// Spread three consecutive workflow starts across the approved list. With
// 17 studies, a stride of six visits every starting position before repeating.
// Rerunning the same job reproduces its order. Local runs default to slot zero.
export function studyOrder(runNumber=process.env.GITHUB_RUN_NUMBER){
 const run=Number(runNumber);
 const stride=Math.ceil(STUDY_IDS.length/3);
 const offset=Number.isSafeInteger(run)&&run>0?((run-1)%STUDY_IDS.length)*stride%STUDY_IDS.length:0;
 return [...STUDY_IDS.slice(offset),...STUDY_IDS.slice(0,offset)];
}
