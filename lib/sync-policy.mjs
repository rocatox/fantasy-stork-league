const easternFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'});
export function easternParts(now=Date.now()) {return Object.fromEntries(easternFormatter.formatToParts(new Date(now)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));}
export const maintenanceHours=6;
function slotFor(date,hour,interval){
 return date+':'+String(Math.floor(hour/interval)*interval).padStart(2,'0');
}
export function maintenanceSlotFor(slot){
 return slotFor(slot.slice(0,10),Number(slot.slice(11)),maintenanceHours);
}
export function syncPolicy(now=Date.now()){
 const p=easternParts(now),month=Number(p.month),day=Number(p.day);
 const racing=(month===1&&day>=16)||(month>=2&&month<=6);
 const date=p.year+'-'+p.month+'-'+p.day,intervalHours=racing?2:6;
 const slot=slotFor(date,Number(p.hour),intervalHours);
 return {racing,intervalHours,discoveryDay:date,slot,maintenanceSlot:maintenanceSlotFor(slot)};
}
export function shouldDisband(league,now=Date.now()){return ['lobby','draft'].includes(league.status)&&now>=Date.parse(`${league.year}-01-16T05:00:00Z`);}
export function speciesOf(animal){return animal.taxon_canonical_name||animal.individual_taxon_canonical_name;}
export function sameRing(a,b){const normalize=v=>String(v||'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');const x=normalize(a),y=normalize(b);return !['','NOBAND','NORING','UNKNOWN','NA','NONE'].includes(x)&&x===y;}
