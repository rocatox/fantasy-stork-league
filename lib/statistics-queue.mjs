import source from '../data/boundary-source.json' with {type:'json'};
import {MIGRATION_STATS_VERSION} from './migration-stats.mjs';
import {heldHistorySQL,historyWindow} from './history-visibility.mjs';

export const RANKING_VERSION=2;
export const statisticsVersion=[RANKING_VERSION,MIGRATION_STATS_VERSION,source.version].join('/');

// A spring ranking with no pending years can still lack late-arrival evidence.
// Certify only after checking every archived month, including adjacent years.
export function statisticsStamp(months){
 for(const {migration} of months){
  if(migration?.version!==MIGRATION_STATS_VERSION||migration.boundaryVersion!==source.version)return null;
 }
 return statisticsVersion;
}

// Read small ranking records only. Archive edits invalidate the record before
// writing the first changed chunk. Missing and pre-upgrade records fail open.
export async function pendingStatistics(db,now){
 const rows=await db.prepare(`SELECT h.bird_id id,json_extract(r.payload,'$.computedAt') computed
 FROM history_state h JOIN birds b ON b.id=h.bird_id
 LEFT JOIN sync_state r ON r.id='ranking:'||h.bird_id
 LEFT JOIN sync_state blocked ON blocked.id='statistics-blocked:'||h.bird_id
 WHERE NOT ${heldHistorySQL} AND (blocked.id IS NOT NULL OR json_extract(r.payload,'$.statisticsVersion') IS NOT ?
 OR json_extract(r.payload,'$.ranking.pendingYears') IS NOT 0
 OR json_extract(r.payload,'$.validUntil')<=?)
 ORDER BY computed,h.bird_id`).bind(...historyWindow(now),statisticsVersion,now).all();
 return rows.results;
}
