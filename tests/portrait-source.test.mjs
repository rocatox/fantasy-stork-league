import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import photos from '../data/bird-photos.json' with {type:'json'};
import provenance from '../docs/stork-photo-provenance.json' with {type:'json'};
import inventory from '../docs/stork-photo-inventory.json' with {type:'json'};
import {portraitSource,photographers} from '../lib/portrait-source.mjs';
test('photos follow bird identity regardless of generated portrait slot or availability',()=>{
 const [id,photo]=Object.entries(photos)[0];
 for(const portraitId of [undefined,1,12])assert.equal(portraitSource({id,portraitId}).src,photo.src);
 assert.equal(portraitSource({id:'different-bird',portraitId:1}).src,'/stork-portraits/stork-01.webp');
 assert.equal(portraitSource({id:'different-bird'}),null);
 assert.equal(portraitSource({id,portraitId:1},{generatedOnly:true}).src,'/stork-portraits/stork-01.webp');
 assert.equal(portraitSource({id},{generatedOnly:true}),null);
 assert.deepEqual(portraitSource({id}).circle,[128,128,128]);
});
test('every selected photo has a reviewed source and matching local asset',()=>{
 assert.equal(provenance.length,Object.keys(photos).length);
 const roster=new Map(inventory.birds.map(b=>[b.birdId,b]));
 for(const [id,photo] of Object.entries(photos)){
  const record=provenance.find(p=>p.birdId===id);assert.ok(record);
  assert.equal(roster.get(id).status,'photo-selected');
  assert.equal(record.src,photo.src);assert.equal(record.photographer,photo.photographer);
  assert.match(photo.src,/^\/stork-photos\/[a-f0-9]{20}\.webp$/);
  assert.match(photo.sourceUrl,/^https:\/\/www\.animaltracker\.app\//);
  const bytes=readFileSync(new URL('../public'+photo.src,import.meta.url));
  assert.equal(bytes.toString('ascii',8,12),'WEBP');
  assert.equal(createHash('sha256').update(bytes).digest('hex'),record.outputSha256);
  const [x0,y0,x1,y1]=record.cropBox,[w,h]=record.originalSize;
  assert.ok(x0>=0&&y0>=0&&x1<=w&&y1<=h&&x1-x0===y1-y0);
 }
 assert.equal(photographers.length,new Set(photographers).size);
 assert.ok(photographers.includes('Sascha Rösner'));
});
