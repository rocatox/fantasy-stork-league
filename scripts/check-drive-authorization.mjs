// Refresh authorization only. No database capture, Drive file operations or secret updates.
import {authorizeDrive,authorizationSummary} from './drive-authorization.mjs';
try{
 const cfg=JSON.parse(process.env.DRIVE_BACKUP_CONFIG||'null');
 if(!['clientId','clientSecret','refreshToken'].every(k=>typeof cfg?.[k]==='string'&&cfg[k]))throw Error();
 const result=await authorizeDrive(cfg,fetch,{onRetry:notice=>console.error(JSON.stringify(notice))});
 console.log(JSON.stringify(authorizationSummary(result)));
 if(!result.ok)process.exitCode=1;
}catch{
 console.error(JSON.stringify({ok:false,stage:'Drive authorization',category:'invalid-configuration'}));
 process.exitCode=1;
}
