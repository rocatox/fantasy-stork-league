// One temporary row per partitioned study. Never extend the original window on retry.
export const checkpointLimit=1400000;
export const checkpointLifetime=2*60*60000;
export function usableCheckpoint(value,now){
 return Number.isSafeInteger(value?.started)&&value.started<=now+60000&&now-value.started<checkpointLifetime
  &&typeof value.data==='string'&&value.data.length>0&&value.data.length<=checkpointLimit
  &&!/[^A-Za-z0-9+/=]/.test(value.data);
}
