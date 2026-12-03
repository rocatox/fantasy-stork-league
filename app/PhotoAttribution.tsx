import {t as tr,useLocale} from './locale';
import {photoCredits,photographers} from '../lib/portrait-source.mjs';
export default function PhotoAttribution(){
 useLocale();
 return <section className="photo-attributions" aria-label={tr("Stork photographs")}>
  <p>{tr("Thank you to the photographers who shared these storks with the Animal Tracker community:")} {photographers.join(', ')}.</p>
  <p>{tr("Photographs are cropped for portraits. Photographer names are included where credited in the original submission.")}</p>
  <details><summary>{tr("Individual photo credits")}</summary><p>{photoCredits.map((photo,index)=><span key={photo.src}>{index>0?'; ':''}<a href={photo.sourceUrl} target="_blank" rel="noreferrer">{photo.name}</a>{' — '+(photo.photographer||tr("Photographer not credited"))}</span>)}.</p></details>
 </section>;
}
