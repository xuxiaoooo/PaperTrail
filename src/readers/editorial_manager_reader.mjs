// Read the account's author queues. Never open submission-edit or correspondence actions.
import {openPortal,portalFailure} from './portal_navigation.mjs';
import {writeFile} from 'node:fs/promises';
import {openReaderContext,closeReaderContext} from './reader_context.mjs';
import {isEditorialManagerUrl} from './portal_urls.mjs';
import {readEditorialManagerTable,expandEditorialManagerPage} from './editorial_manager_rows.mjs';
import {dismissFrameCookies,ensureEditorialManagerLogin,installCookieHandlers} from './editorial_manager_login.mjs';
import {saveReaderSession} from './reader_session.mjs';
import {matchesTracked} from './manuscript_identity.mjs';

import {runReader} from './reader_worker.mjs';
let context, cookieHandlersReady=false;
async function read(input) {
const wanted = row => input.tracked.some(paper => matchesTracked(paper,row));
let page, stage = 'browser';

try {
  if (!isEditorialManagerUrl(input.login_url) || input.login_method !== 'password') throw new Error('unsupported_journal');
  if(!context) {
    context=await openReaderContext(input, {
      chromiumSandbox: true, viewport: {width:1280, height:900}, timeout:30000
    });
    context.on('close',()=>{context=undefined;cookieHandlersReady=false;});
  }
  page = context.pages()[0] || await context.newPage();
  page.setDefaultTimeout(20000);
  page.setDefaultNavigationTimeout(40000);
  if(!cookieHandlersReady) {
    await installCookieHandlers(page);
    cookieHandlersReady=true;
  }
  stage = 'login';
  await openPortal(page,input.login_url,input);
  const content = () => page.frameLocator('iframe#content');
  await ensureEditorialManagerLogin(page, input, {onStage: value => {stage = value;}});
  await saveReaderSession(context, input);
  if (input.connect_only) {
    process.stdout.write(JSON.stringify({ok:true, rows:[]})+'\n');
    return;
  }
  const collected = new Map();
  const collectRows = async (queueName = '') => {
    const rows = await readEditorialManagerTable(content(),queueName);
    for (const row of rows.filter(wanted)) {
      if (!row.number || !row.title_en || !row.raw_status) throw new Error('unrecognized_table');
      collected.set(row.number,row);
    }
  };
  // A restored session can land directly on the freshly loaded author queue.
  stage = 'read';
  await content().locator('#datatable').waitFor({state:'visible',timeout:1200}).catch(error=>{if(error.name!=='TimeoutError')throw error;});
  if(await content().locator('#datatable').isVisible()) await collectRows();
  stage = 'author';
  await dismissFrameCookies(page);
  if (!await content().getByRole('heading', {name:'Author Main Menu', exact:true}).first().isVisible())
    await page.locator('#MainMenu').click();
  await content().getByRole('heading', {name:'Author Main Menu', exact:true}).first().waitFor({state:'visible'});
  const queueNames = ['Submissions Being Processed', 'Revisions Being Processed',
    'Submissions Needing Revision', 'Submissions with a Decision', 'Submissions with Production Completed'];
  const available = [];
  for (const name of queueNames) {
    if (await content().getByRole('link', {name, exact:true}).count()) available.push(name);
  }
  for (const name of available) {
    await content().getByRole('link', {name, exact:true}).click();
    await content().locator('#datatable').waitFor({state:'visible'});
    stage = 'read';
    await expandEditorialManagerPage(content());
    await collectRows(name);
    await page.locator('#MainMenu').click();
    await content().getByRole('heading', {name:'Author Main Menu', exact:true}).first().waitFor({state:'visible'});
  }
  process.stdout.write(JSON.stringify({ok:true, rows:[...collected.values()]})+'\n');
} catch (error) {
  let code = portalFailure(error,input) || (stage === 'browser' ? 'browser_unavailable' : ['login','credentials','signed-in'].includes(stage) ? 'login_incomplete' : 'read_incomplete');
  if (['unsupported_journal','unrecognized_table','invalid_credentials'].includes(error.message)) code = error.message;
  if (page && !page.isClosed()) {
    const diagnostic = {stage,error:error.name,title:await page.title().catch(()=> '')};
    if (/请稍候|Just a moment/i.test(diagnostic.title)) code = 'verification_required';
    await writeFile(input.profile_dir+'/last-read-error.json',JSON.stringify(diagnostic),{mode:0o600}).catch(()=>{});
    for (const frame of page.frames()) {
      const password = frame.locator('input[type="password"]');
      if (await password.isVisible().catch(()=>false)) await password.fill('').catch(()=>{});
    }
    await page.screenshot({path:input.profile_dir+'/last-read-error.png'}).catch(()=>{});
  }
  process.stdout.write(JSON.stringify({ok:false,code})+'\n');
  if(!input.keep_browser) process.exitCode = 1;
} finally {
  input.password = '';
  if(context && !input.keep_browser) {await closeReaderContext(context).catch(()=>{});context=undefined;}
}

}
await runReader(read,async()=>{if(context)await closeReaderContext(context);context=undefined;});
