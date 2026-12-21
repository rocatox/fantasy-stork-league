import {DatabaseSync} from 'node:sqlite';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';

// Exercise the real GET handlers with local D1-shaped, read-only stores.
export async function mapHistory(birds,now){
 const stores=Array.from({length:3},()=>new DatabaseSync(':memory:'));
 const [main]=stores;
 main.exec('CREATE TABLE birds(id TEXT PRIMARY KEY,payload TEXT)');
 for(const file of ['0002_history','0017_history_shard_routes'])main.exec(readFileSync('drizzle/'+file+'.sql','utf8'));
 for(const db of stores.slice(1))db.exec(readFileSync('drizzle-history/0000_archive.sql','utf8'));
 for(const [index,bird] of birds.entries()){
  main.prepare('INSERT INTO birds VALUES(?,?)').run(bird.id,JSON.stringify(bird));
  const points=Array.from({length:110},(_,i)=>[+(bird.longitude+.4*Math.sin(i*.12)).toFixed(5),
    +(bird.latitude-i/110).toFixed(5),new Date(now-(110-i)*29*86400000/110).toISOString()]);
  for(const [month,preview] of Object.entries(Object.groupBy(points,p=>p[2].slice(0,7)))){
   const shard=1+index%2;
   main.prepare('INSERT INTO history_shard_routes VALUES(?,?,?)').run(bird.id,month,shard===1?'history':'history2');
   stores[shard].prepare('INSERT INTO history_chunks VALUES(?,?,?,?)').run(bird.id,month,'',JSON.stringify({preview}));
  }
 }
 for(const db of stores)db.exec('PRAGMA query_only=ON');
 let calls=0;
 const adapter=db=>({prepare(sql){return {bind(...args){
  const run=()=>{calls++;return db.prepare(sql).all(...args)};
  return {first:async()=>run()[0],all:async()=>({results:run()})};
 }}}});
 globalThis.mapEnv={DB:adapter(main),HISTORY_ARCHIVE:adapter(stores[1]),HISTORY_ARCHIVE_2:adapter(stores[2]),HISTORY_SHARD_COUNT:'2'};
 const bundle=await build({stdin:{contents:"export {GET as single} from './lib/history-read';export {GET as batch} from './lib/history-batch'",resolveDir:process.cwd()},
  bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'local',setup(b){
   b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'local'}));
   b.onLoad({filter:/.*/,namespace:'local'},()=>({contents:'export const env=globalThis.mapEnv'}));
  }}]});
 const handlers=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
 return {count:()=>calls,read:url=>handlers[url.pathname.endsWith('/batch')?'batch':'single'](new Request(url))};
}
