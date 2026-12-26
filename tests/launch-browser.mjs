import {chromium,firefox,webkit} from 'playwright';

export async function launchBrowser(){
  const name=process.env.AUDIT_BROWSER;
  const engine=new Map([['chromium',chromium],['firefox',firefox],['webkit',webkit]]).get(name??'chromium');
  if(!engine)throw Error('Unknown AUDIT_BROWSER: '+name);
  const browser=await engine.launch(!name&&process.platform==='win32'?{channel:'msedge'}:{});
  console.log('Browser:',browser.browserType().name(),browser.version());
  return browser;
}
