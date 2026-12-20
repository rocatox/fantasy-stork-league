import {audit,inventoryClient} from './drive-inventory.mjs';
try{
 if(process.argv[2]==='receipt'){
  await inventoryClient(process.env.SYNC_SECRET,{kind:'receipt',receipt:JSON.parse(process.env.BACKUP_RECEIPT)});
  console.log('Recorded verified upload receipt.');
 }else{
  const result=await audit(process.env);
  console.log(JSON.stringify({issues:result.issues,confirmed:result.confirmed}));
  if(result.issues.includes('access'))process.exitCode=1;
 }
}catch{
 console.error('Inventory reporting failed. Check monitor mode, credentials and concurrent uploads.');
 process.exitCode=1;
}
