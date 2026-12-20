import source from '../data/map.json';
import {decodeRing} from '../lib/display-ring.mjs';

// Vite packs production rings. Dev and isolated fixtures read the source arrays.
export default source.map(country=>({
  ...country,
  rings:country.rings.map(ring=>typeof ring==='string'?decodeRing(ring):ring)
}));
