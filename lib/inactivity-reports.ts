// Only look up studies with unconfirmed inactive birds. Both cleanup and
// replacement checks must use the exact latest committed study report.
export async function inactivityReports(db:any,studyIds:Set<string>){
 const reports=new Map<string,any>();
 if(!studyIds.size)return reports;
 const ids=[...studyIds];
 const rows=await db.prepare(`SELECT s.id,r.payload FROM sync_state s JOIN sync_runs r
  ON r.id=json_extract(s.payload,'$.lastSuccessAt')||':'||substr(s.id,7)
  WHERE s.id IN (${ids.map(()=>'?').join(',')})`).bind(...ids.map(id=>'study:'+id)).all();
 for(const row of rows.results)reports.set(row.id.slice(6),JSON.parse(row.payload));
 return reports;
}
