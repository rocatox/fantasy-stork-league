import {reviewDuplicateRings} from './roster-review.mjs';
import {assignDisplayNames} from './bird-name.mjs';

// Only this study needs its tracks. Other studies participate in global naming
// and duplicate-ring review, then supply just the ring comparisons for buildStudy.
export function studyRoster(studyId,roster,identities){
 const archivedIds=new Map(identities.map(r=>[r.bird_id,r.individualId]));
 const birds=roster.map(b=>b.fullBird?JSON.parse(b.fullBird):b);
 return assignDisplayNames(reviewDuplicateRings(birds)).map(b=>b.studyId===studyId
  ?{...b,individualId:b.individualId||archivedIds.get(b.id)}
  :{id:b.id,studyId:b.studyId,ringId:b.ringId});
}
