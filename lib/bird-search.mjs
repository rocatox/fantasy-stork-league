// Fold only for matching. Display names, stable IDs and original tags stay untouched.
export function birdSearchKey(value){
 return String(value??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/\s+/g,' ');
}
