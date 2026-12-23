import {syncPolicy} from './sync-policy.mjs';

// One temporary row per partitioned study. Never extend the original window on retry.
export const checkpointLimit=1400000;
export function currentDiscovery(started,now){
 if(!Number.isSafeInteger(started)||started<=0||started>now+60000)return false;
 const policy=syncPolicy(now);
 return now-started<policy.intervalHours*3600000&&syncPolicy(started).slot===policy.slot;
}
export function usableCheckpoint(value,now){
 return currentDiscovery(value?.started,now)
  &&typeof value.data==='string'&&value.data.length>0&&value.data.length<=checkpointLimit
  &&!/[^A-Za-z0-9+/=]/.test(value.data);
}
