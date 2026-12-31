// Application connector: only reads the signed-in author's manuscript tables.
// Login credentials arrive on stdin and are never written to logs or files.
import {openPortal,portalFailure} from './portal_navigation.mjs';
import {writeFile} from 'node:fs/promises';
import {openReaderContext,closeReaderContext} from './reader_context.mjs';
import {isScholarOneUrl} from './portal_urls.mjs';
import {openAuthorDashboard,openManuscriptQueue,waitForQueueData} from './scholarone_dashboard.mjs';
import {matchesTracked} from './manuscript_identity.mjs';

import {runReader} from './reader_worker.mjs';
let context, cookieHandlersReady=false;
async function read(input) {
const wanted = row => input.tracked.some(paper => matchesTracked(paper,row));
let page, stage = 'browser';
let loginMessage = '';

try {
  if (!isScholarOneUrl(input.login_url)) {
    throw new Error('unsupported_journal');
  }
  if(!context) {
    context=await openReaderContext(input, {
      chromiumSandbox:true,
      viewport: {width: 1280, height: 900},
      timeout: 30000
    });
    context.on('close',()=>{context=undefined;cookieHandlersReady=false;});
  }
  page = context.pages()[0] || await context.newPage();
  page.removeAllListeners('dialog');
  page.on('dialog',async dialog=>{
    loginMessage=dialog.message();
    await dialog.dismiss();
  });
  page.setDefaultTimeout(20000);
  page.setDefaultNavigationTimeout(60000);
  const loginTimeout = input.interactive ? 120000 : 60000;
  stage = 'login';
  await openPortal(page,input.login_url,input);
  const rejectCookies = page.locator('#onetrust-reject-all-handler');
  if(!cookieHandlersReady) {await page.addLocatorHandler(rejectCookies,async()=>{await rejectCookies.click();});cookieHandlersReady=true;}
  const authorLink = () => page.locator('a').filter({hasText: /^\s*Author\s*$/});
  const dashboard = () => page.locator('#authorDashboardQueue').waitFor({state:'visible', timeout:loginTimeout});
  await Promise.race([
    dashboard(),
    page.locator('#USERID').waitFor({state: 'visible', timeout: loginTimeout}),
    authorLink().first().waitFor({state: 'visible', timeout: loginTimeout})
  ]);
  if (await page.locator('#USERID').isVisible()) {
    stage = 'credentials';
    await page.locator('#USERID').fill(input.username);
    await page.locator('#PASSWORD').fill(input.password);
    input.password = '';
    await page.locator('#logInButton').click({noWaitAfter:true});
    stage = 'signed-in';
    await Promise.race([dashboard(), authorLink().first().waitFor({state: 'visible', timeout: loginTimeout})]);
  }
  input.password = '';
  stage = 'author';
  await openAuthorDashboard(page, authorLink().first());
  if(input.connect_only) {
    process.stdout.write(JSON.stringify({ok:true,rows:[]})+'\n');
    return;
  }
  const collected = new Map();
  let recognized = false;
  const queues = ['Submitted Manuscripts', 'Manuscripts with Decisions', 'Manuscripts I Have Co-Authored'];
  for (const queue of queues) {
    stage = 'queue';
    if (!await openManuscriptQueue(page, queue)) continue;
    recognized = true;
    stage = 'read';
    while (true) {
      await waitForQueueData(page);
      const rows = await page.locator('#authorDashboardQueue').evaluate(table =>
        [...table.querySelectorAll(':scope > tbody > tr[id^="queue_"]')].map(row => {
          const cell = name => [...row.children].find(td => td.getAttribute('data-label')?.toLowerCase() === name);
          const titleParts = [];
          for (const node of cell('title')?.childNodes || []) {
            if (node.nodeName === 'BR' || node.nodeName === 'A' || node.nodeName === 'BUTTON') break;
            titleParts.push(node.textContent);
          }
          return {
            number: (cell('id')?.textContent || '').replace(/\s*\(REX-[^)]*\)/g, '').trim(),
            title_en: titleParts.join('').trim().replace(/\s+/g, ' '),
            raw_status: [...(cell('status')?.querySelectorAll('.pagecontents') || [])].map(e => e.textContent.trim()).filter(Boolean).join(' · '),
            submitted_at: cell('submitted')?.textContent.trim() || ''
          };
        })
      );
      for (const row of rows.filter(wanted)) {
        if (!row.number || !row.title_en || !row.raw_status) throw new Error('unrecognized_table');
        collected.set(row.number, row);
      }
      const next = page.locator('#authorDashboardQueue_next');
      if (!await next.isVisible() || /disabled/.test(await next.getAttribute('class') || '')) break;
      await next.click();
    }
  }
  if (!recognized && !await page.getByText(/no manuscripts|no records|no data available/i).count())
    throw new Error('unrecognized_table');
  process.stdout.write(JSON.stringify({ok: true, rows: [...collected.values()]})+'\n');
} catch (error) {
  let code = portalFailure(error,input) || (['login','credentials','signed-in'].includes(stage) ? 'login_incomplete' : stage === 'browser' ? 'browser_unavailable' : 'read_incomplete');
  if (['unsupported_journal', 'unrecognized_table'].includes(error.message)) code = error.message;
  if (page && !page.isClosed()) {
    if (await page.getByText(/Incorrect User ID or Password/i).first().isVisible().catch(() => false)) {
      loginMessage = 'Incorrect User ID or Password';
    }
    const diagnostic = {stage, error: error.name, title: await page.title().catch(() => ''),login_message:loginMessage};
    if(/password|user.?id|username/i.test(loginMessage) && /incorrect|invalid|not match/i.test(loginMessage)) code='credentials_rejected';
    if(/locked|disabled|suspend/i.test(loginMessage)) code='account_unavailable';
    if (/请稍候|Just a moment/i.test(diagnostic.title)) code = 'verification_required';
    await writeFile(input.profile_dir + '/last-read-error.json', JSON.stringify(diagnostic), {mode:0o600}).catch(()=>{});
    // Hide any credentials before keeping a local failure preview for troubleshooting.
    if (await page.locator('#PASSWORD').isVisible().catch(()=>false)) await page.locator('#PASSWORD').fill('').catch(() => {});
    await page.screenshot({path: input.profile_dir + '/last-read-error.png'}).catch(() => {});
  }
  process.stdout.write(JSON.stringify({ok: false, code})+'\n');
  if(!input.keep_browser) process.exitCode = 1;
} finally {
  input.password = '';
  if(context && !input.keep_browser) {await closeReaderContext(context).catch(()=>{});context=undefined;}
}

}
await runReader(read,async()=>{if(context)await closeReaderContext(context);context=undefined;});
