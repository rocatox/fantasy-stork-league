export const EMAIL_DAILY_CAP=270,EMAIL_MONTHLY_CAP=8100;
export const OPERATIONAL_EMAIL_RESERVE=6;
export function emailLimits(_provider?:string){return {daily:EMAIL_DAILY_CAP,rolling:EMAIL_MONTHLY_CAP};}
// The pump preflights this check. Each sender repeats it under notification_email_lock.
export async function emailBudgetAvailable(db:any,now:number,{provider='brevo',operational=false}:{provider?:string,operational?:boolean}={}){
 const limits=emailLimits(provider);
 // Only operational mail may spend the final six attempts in either shared window.
 const reserve=operational?0:OPERATIONAL_EMAIL_RESERVE;
 const day='day:'+new Date(now).toISOString().slice(0,10);
 const rows=(await db.prepare('SELECT period,attempts FROM notification_email_budget WHERE period>=? AND period<=?').bind('day:'+new Date(now-31*86400000).toISOString().slice(0,10),day).all()).results;
 return Number(rows.find((r:any)=>r.period===day)?.attempts||0)<limits.daily-reserve&&rows.reduce((n:number,r:any)=>n+Number(r.attempts),0)<limits.rolling-reserve;
}
export function emailBudgetCharges(db:any,now:number){return ['day:'+new Date(now).toISOString().slice(0,10),'month:'+new Date(now).toISOString().slice(0,7)].map(period=>db.prepare('INSERT INTO notification_email_budget(period,attempts) VALUES(?,1) ON CONFLICT(period) DO UPDATE SET attempts=attempts+1').bind(period));}
