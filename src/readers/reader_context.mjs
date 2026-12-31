// Each account retains its existing browser profile and its own authenticated context.
import {mkdir,chmod} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {readerCookies,saveReaderSession} from './reader_session.mjs';
import {chromeLaunchOptions} from './browser_launch.mjs';
const sessions=new WeakMap();

// Cached cookies may be stale or unsupported after a browser update. A missing
// session should send us through normal sign-in, not prevent Chrome from opening.
export async function restoreSessionCookies(context, cookies) {
  if(!Array.isArray(cookies))return false;
  const now=Date.now()/1000;
  const current=cookies.filter(cookie=>cookie && typeof cookie.name==='string' &&
    typeof cookie.value==='string' && (cookie.expires==null || cookie.expires===-1 || cookie.expires>now));
  if(!current.length)return false;
  try {
    await context.addCookies(current);
    return true;
  } catch (error) {
    if(/closed|disconnected|crashed/i.test(error.message))throw error;
    return false;
  }
}

export async function openReaderContext(input,options) {
  await mkdir(input.profile_dir,{recursive:true,mode:0o700});
  await chmod(input.profile_dir,0o700);
  const module=await import(pathToFileURL(input.browser_module).href);
  const type=module.chromium;
  const cookies=await readerCookies(input);
  const context=await type.launchPersistentContext(input.profile_dir,chromeLaunchOptions(options,input));
  try {
    if(input.reset_session) {
      await context.clearCookies();
      await context.addInitScript(()=>{sessionStorage.clear();localStorage.clear();});
    }
    await restoreSessionCookies(context,cookies);
    if(input.open_site) context.once('close',()=>process.stdin.destroy());
    sessions.set(context,{profile_dir:input.profile_dir,username:input.username,login_url:input.login_url});
    return context;
  } catch (error) {
    await context.close().catch(()=>{});
    throw error;
  }
}
export async function closeReaderContext(context) {
  const identity=sessions.get(context);
  try{if(identity)await saveReaderSession(context,identity);}catch{}
  finally{sessions.delete(context);await context.close();}
}
