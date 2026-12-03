import photos from '../data/bird-photos.json' with {type:'json'};
import circles from '../data/portrait-circles.json' with {type:'json'};

// Real photos belong to stable bird IDs, never the reusable generated-portrait slots.
export function portraitSource(bird,{generatedOnly=false}={}){
 const photo=!generatedOnly&&Object.hasOwn(photos,String(bird.id))?photos[String(bird.id)]:null;
 if(photo)return {src:photo.src,circle:[128,128,128],photo};
 if(!bird.portraitId)return null;
 return {src:'/stork-portraits/stork-'+String(bird.portraitId).padStart(2,'0')+'.webp',circle:circles[String(bird.portraitId)]||[128,128,128],photo:null};
}
export const photoCredits=Object.values(photos).sort((a,b)=>a.name.localeCompare(b.name,'en'));
export const photographers=[...new Set(photoCredits.map(p=>p.photographer).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'en'));
