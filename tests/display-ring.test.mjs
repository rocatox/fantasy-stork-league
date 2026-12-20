import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {encodeRing,decodeRing} from '../lib/display-ring.mjs';

test('every display coordinate survives the production encoding exactly',()=>{
  const countries=JSON.parse(readFileSync(new URL('../data/map.json',import.meta.url)));
  for(const country of countries){
    for(const ring of country.rings)assert.deepEqual(decodeRing(encodeRing(ring)),ring);
  }
  assert.throws(()=>encodeRing([[0.0000001,0]]));
  assert.throws(()=>decodeRing('?'));
});
