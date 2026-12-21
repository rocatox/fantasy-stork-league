import {seasonProtected} from './bird-lifecycle.mjs';

// Retained off-season rows are not claimable history work. Keep real backlog
// and missing-row alerts visible; never mark a held history as synchronized.
export const heldHistorySQL=`(?=0 AND b.id IS NOT NULL AND
 COALESCE(json_extract(b.payload,'$.recordedDead'),0)=0 AND
 COALESCE(julianday(json_extract(b.payload,'$.latestValidFixUtc'))<julianday(?),0))`;
export const historyWindow=now=>[Number(seasonProtected(now)),new Date(now-30*86400000).toISOString()];
export const blockedHistorySQL=`FROM sync_state s LEFT JOIN birds b ON b.id=substr(s.id,length('statistics-blocked:')+1)
 WHERE s.id GLOB 'statistics-blocked:*' AND NOT ${heldHistorySQL}`;
