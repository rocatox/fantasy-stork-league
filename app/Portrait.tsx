import {t as tr,useLocale} from './locale';
import {useState} from 'react';
import {portraitSource} from '../lib/portrait-source.mjs';
export default function Portrait({bird,className='avatar'}:{bird:any,className?:string}){
 useLocale();const [failed,setFailed]=useState<string|null>(null);
 const preferred=portraitSource(bird),portrait=preferred?.src===failed?portraitSource(bird,{generatedOnly:true}):preferred;
 return portrait?<img className={className+' stork-portrait'} src={portrait.src} onError={()=>{if(portrait.photo)setFailed(portrait.src);}} alt="" width={64} height={64} loading="lazy" decoding="async"/>:<span className={className+' portrait-pending'} aria-label={tr("Portrait pending")}>?</span>;
}
