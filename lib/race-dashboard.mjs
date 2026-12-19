// Display only. Keep official ranks, ownership and points from the league snapshot.
export function raceSummary(race,userId){
 const mine=race.teams.find(t=>t.userId===userId);
 const arrivals=race.birds.filter(b=>b.arrival).sort((a,b)=>a.arrival.observedAt.localeCompare(b.arrival.observedAt));
 const roster=race.birds.filter(b=>b.userId===userId);
 const latest=arrivals.filter(b=>b.userId===userId).at(-1)?.arrival.observedAt;
 const most=Math.max(...race.teams.map(t=>t.arrivals));
 return {
  mine,rosterSize:roster.length,gap:mine?race.teams[0].points-mine.points:null,
  latest:latest?arrivals.filter(b=>b.userId===userId&&b.arrival.observedAt===latest):[],
  leaders:race.teams.filter(t=>t.rank===1),
  first:arrivals.filter(b=>b.rank===1),
  mostArrivals:most?race.teams.filter(t=>t.arrivals===most):[]
 };
}

// Reconstruct changes in race order from current observations. Simultaneous
// finishes are one event, so a tie never produces a spurious intermediate lead.
export function raceActivity(race,leagueId,notices=[]){
 const events=[],groups=new Map();
 for(const bird of race.birds){
  const start=bird.migrationStart?.observedAt;
  if(start)events.push({kind:'migration',at:Date.parse(start),birds:[bird]});
  if(!bird.arrival)continue;
  const at=Date.parse(bird.arrival.observedAt);
  if(!groups.has(at))groups.set(at,[]);
  groups.get(at).push(bird);
 }
 const scores=new Map(race.teams.map(t=>[t.userId,0]));
 const leaders=()=>race.teams.filter(t=>scores.get(t.userId)===Math.max(...scores.values()));
 let previous=[];
 for(const [at,birds] of [...groups].sort(([a],[b])=>a-b)){
  const before=new Map(scores);
  for(const b of birds)scores.set(b.userId,scores.get(b.userId)+b.points);
  const top=leaders();
  const changed=top.length!==previous.length||top.some(t=>!previous.includes(t));
  const passed=[];
  for(const team of race.teams){
   if(scores.get(team.userId)===before.get(team.userId)||top.includes(team))continue;
   const overtaken=race.teams.filter(t=>before.get(t.userId)>before.get(team.userId)&&scores.get(t.userId)<scores.get(team.userId));
   if(overtaken.length)passed.push({team,overtaken});
  }
  events.push({kind:'arrival',at,birds,leaders:changed?top:[],passed});
  previous=top;
 }
 for(const item of notices){
  if(item.leagueId===leagueId&&['race','leagueRace'].includes(item.category)&&item.title==='Race score updated')
   events.push({kind:'update',at:item.createdAt,body:item.body});
 }
 return events.sort((a,b)=>b.at-a.at);
}
