// Pre-work diagnostic only. Allow one statistics update per distinct bird.
const count=n=>Number.isSafeInteger(n)&&n>=0;
export function estimateWork(sample){
 if(!sample)return;
 const {histories,backfills,statistics,possibleUpdates}=sample;
 if(![histories,backfills,statistics,possibleUpdates].every(count)||
    backfills>histories||possibleUpdates>histories||histories-possibleUpdates>statistics)return;
 const seconds=11*histories+10*(statistics+possibleUpdates);
 return count(seconds)?seconds:undefined;
}
