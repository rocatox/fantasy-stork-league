import React from 'react';
import {createRoot} from 'react-dom/client';
import Portrait from '../../app/Portrait';
import {SelectedMarker} from '../../app/MigrationMap';
import PhotoAttribution from '../../app/PhotoAttribution';
import photos from '../../data/bird-photos.json';
import {setLanguage} from '../../app/locale';
import '../../app/globals.css';
const id=Object.keys(photos)[0];
function Fixture(){const [bird,setBird]=React.useState({id,portraitId:1});return <main>
 <h1>Photo review</h1><button onClick={()=>setBird({id:'unphotographed',portraitId:1})}>Show fallback bird</button><button onClick={()=>setBird({id,portraitId:1})}>Show photographed bird</button><button onClick={()=>setLanguage('de')}>Deutsch</button>
 <div id="portrait"><Portrait bird={bird} className="profile-portrait"/></div><svg width="150" height="80"><SelectedMarker bird={bird} x={50} y={40}/></svg>
 <PhotoAttribution/>
 <section aria-label="All photo crops" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(110px,1fr))',gap:12}}>{Object.entries(photos).map(([id,p])=><figure key={id} style={{margin:0}}><Portrait bird={{id}} className="bird-photo-preview"/><figcaption>{p.name}</figcaption></figure>)}</section>
 </main>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
