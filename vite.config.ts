import {defineConfig,normalizePath,type Plugin} from 'vite';
import react from '@vitejs/plugin-react';
import {cloudflare} from '@cloudflare/vite-plugin';
import {clerkFallbacks} from './lib/clerk-fallbacks.mjs';
import {encodeRing} from './lib/display-ring.mjs';

// Pack only the display layer. Leave the source and scoring geometry intact.
let displayMap:string;
const packMap:Plugin={
  name:'pack-display-map',
  apply:'build',
  enforce:'pre',
  configResolved(config){displayMap=normalizePath(config.root+'/data/map.json');},
  transform(source,id){
    if(id!==displayMap)return;
    const countries=JSON.parse(source);
    for(const country of countries)country.rings=country.rings.map(encodeRing);
    return JSON.stringify(countries);
  }
};
// The built HTML references content-hashed scripts and styles. Identical builds
// keep the same ID, and a rollback is detectable just like a forward release.
const releaseMarker:Plugin={
  name:'client-release-marker',
  apply:'build',
  enforce:'post',
  generateBundle:{order:'post',async handler(_,bundle){
    if(this.environment.name!=='client')return;
    const page=bundle['index.html'];
    if(page?.type!=='asset')this.error('Missing client HTML');
    const html=String(page.source);
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(html));
    const version=Array.from(new Uint8Array(digest,0,10),b=>b.toString(16).padStart(2,'0')).join('');
    page.source=html.replace('</head>',`<meta name="app-version" content="${version}"></head>`);
    this.emitFile({type:'asset',fileName:'app-version.json',source:JSON.stringify({version})});
  }}
};
export default defineConfig({define:{__CLERK_FALLBACKS__:JSON.stringify(clerkFallbacks)},plugins:[packMap,react(),cloudflare(),releaseMarker],server:{host:'127.0.0.1'}});
