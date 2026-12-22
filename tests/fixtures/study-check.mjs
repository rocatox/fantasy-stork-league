// Synthetic snapshot transaction evidence for the league and season rehearsals.
export function recordStudyCheck(sql,now,picks,overrides={}){
 const studyId='24442409',lastSuccessAt=new Date(now).toISOString();
 const report={studyId,lastSuccessAt,startedAt:new Date(now-60000).toISOString(),
  status:'succeeded',metadataRefreshed:true,validEventRows:20,...overrides};
 sql.exec('CREATE TABLE IF NOT EXISTS sync_runs(id TEXT PRIMARY KEY,payload TEXT)');
 sql.prepare('INSERT OR REPLACE INTO sync_state VALUES(?,?)').run('study:'+studyId,JSON.stringify({lastSuccessAt}));
 sql.prepare('INSERT OR REPLACE INTO sync_runs VALUES(?,?)').run(lastSuccessAt+':'+studyId,JSON.stringify(report));
 for(const p of picks)sql.prepare("UPDATE birds SET payload=json_set(payload,'$.individualId',?,'$.syncedAt',?,'$.studyId',?) WHERE id=?")
  .run(p.individualId,lastSuccessAt,studyId,p.birdId);
}
