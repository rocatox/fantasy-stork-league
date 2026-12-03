import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import photos from '../data/bird-photos.json' with {type:'json'};
const out=path.resolve('.runner/photo-ui');fs.mkdirSync(out,{recursive:true});
await build({entryPoints:['tests/fixtures/photo-entry.tsx'],outfile:out+'/app.js',bundle:true,format:'esm',jsx:'automatic',loader:{'.svg':'dataurl'},define:{'process.env.NODE_ENV':'"development"'}});
fs.writeFileSync(out+'/index.html','<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><title>Photo review</title></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
const server=http.createServer((req,res)=>{const name=new URL(req.url,'http://local').pathname;for(const root of [out,path.resolve('public')]){const file=path.resolve(root,'.'+(name==='/'?'/index.html':name));if(file.startsWith(root+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()){res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':file.endsWith('.webp')?'image/webp':'text/html');fs.createReadStream(file).pipe(res);return;}}res.writeHead(404);res.end();});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await chromium.launch({headless:true,...(process.platform==='win32'&&process.env.AUDIT_BROWSER!=='chromium'?{channel:'msedge'}:{})});
 const page=await browser.newPage({viewport:{width:1000,height:950}}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const url=`http://127.0.0.1:${server.address().port}`,photo=Object.values(photos)[0];
 await page.goto(url);const img=page.locator('#portrait img'),marker=page.locator('.selected-portrait-marker image');
 await img.waitFor();assert.equal(await img.getAttribute('src'),photo.src);assert.equal(await marker.getAttribute('href'),photo.src);
 await page.waitForFunction(()=>document.querySelector('#portrait img')?.naturalWidth===384);
 await page.getByText('Individual photo credits',{exact:true}).click();
 assert.equal(await page.locator('.photo-attributions details p a').count(),Object.keys(photos).length);
 await page.screenshot({path:out+'/photos-desktop.png',fullPage:true});
 await page.getByRole('button',{name:'Show fallback bird',exact:true}).click();
 assert.equal(await img.getAttribute('src'),'/stork-portraits/stork-01.webp');assert.equal(await marker.getAttribute('href'),'/stork-portraits/stork-01.webp');
 await page.getByRole('button',{name:'Show photographed bird',exact:true}).click();assert.equal(await img.getAttribute('src'),photo.src);
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Deutsch'}).click();
 assert.ok((await page.locator('.photo-attributions').innerText()).includes('Vielen Dank'));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.screenshot({path:out+'/photos-mobile.png',fullPage:true});
 // Both HTML and SVG images recover when a selected real photo is unavailable.
 await page.route('**/stork-photos/**',route=>route.abort());await page.reload();
 await page.waitForFunction(()=>document.querySelector('#portrait img')?.getAttribute('src')==='/stork-portraits/stork-01.webp'&&document.querySelector('.selected-portrait-marker image')?.getAttribute('href')==='/stork-portraits/stork-01.webp');
 assert.deepEqual(errors,[]);console.log('Photo portraits: shared source, switching, attribution, mobile layout, localization, and failed-image fallbacks passed.');
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
