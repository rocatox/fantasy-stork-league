import {defineConfig,normalizePath,type Plugin} from 'vite';
import react from '@vitejs/plugin-react';
import {cloudflare} from '@cloudflare/vite-plugin';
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
export default defineConfig({plugins:[packMap,react(),cloudflare()],server:{host:'127.0.0.1'}});
