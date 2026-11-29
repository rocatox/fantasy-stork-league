// GPS arrays already have valid stored JSON. Do not parse and serialize tens of
// thousands of coordinates merely to add portraits and presentation names.
export function rosterResponse(metadata,birds,histories){
 const rows=birds.map(b=>{
  const raw=histories.get(b.id)||'[]';
  if(!raw.startsWith('[')||!raw.endsWith(']'))throw Error('Invalid stored bird history');
  return JSON.stringify(b).slice(0,-1)+',"history":'+raw+'}';
 });
 const body=JSON.stringify(metadata);
 return new Response(body.slice(0,-1)+(body==='{}'?'':',')+'"birds":['+rows.join(',')+']}',{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
}
