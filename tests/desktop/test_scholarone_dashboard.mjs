import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {openAuthorDashboard, openManuscriptQueue, waitForQueueData} from '../../src/readers/scholarone_dashboard.mjs';

const browser = await chromium.launch({channel: 'chrome', headless: true});
try {
  const page = await browser.newPage();
  // Simulate the old timeout with a short default to keep normal test runs fast.
  page.setDefaultTimeout(1000);
  const delay = Number(process.env.PAPERTRAIL_TEST_DASHBOARD_DELAY_MS || 1200);
  await page.setContent(`
    <a href="#" id="author">Author</a>
    <main hidden>
      <h2>Submitted Manuscripts</h2>
      <a href="#" id="submitted">Submitted Manuscripts</a>
      <a href="#" id="decisions">Manuscripts with Decisions</a>
      <div id="authorDashboardQueue_wrapper">
        <select name="authorDashboardQueue_length"><option>10</option><option>50</option></select>
        <div id="authorDashboardQueue_processing" hidden>Loading</div>
        <table id="authorDashboardQueue"><tr><td>Initial</td></tr></table>
      </div>
    </main>
    <script>
      const main = document.querySelector('main'), processing = document.querySelector('#authorDashboardQueue_processing');
      document.querySelector('#author').onclick = () => {
        document.title = 'Loading';
        setTimeout(() => { main.hidden = false; document.title = 'Ready'; }, ${delay});
      };
      document.querySelector('#submitted').onclick = () => document.title = 'Unnecessary reload';
      document.querySelector('select').onchange = () => {
        processing.hidden = false;
        setTimeout(() => { document.querySelector('td').textContent = 'Updated'; processing.hidden = true; }, 1200);
      };
      document.querySelector('#decisions').onclick = () => {
        setTimeout(() => document.querySelector('h2').textContent = 'Manuscripts with Decisions', 1200);
      };
    </script>`);
  await openAuthorDashboard(page, page.locator('#author'));
  assert.equal(await openManuscriptQueue(page, 'Submitted Manuscripts'), true);
  assert.equal(await page.title(), 'Ready');
  await waitForQueueData(page);
  assert.equal(await page.locator('td').innerText(), 'Updated');
  assert.equal(await openManuscriptQueue(page, 'Manuscripts with Decisions'), true);
  assert.equal(await page.locator('h2').innerText(), 'Manuscripts with Decisions');
  assert.equal(await openManuscriptQueue(page, 'Manuscripts I Have Co-Authored'), false);
  console.log('ScholarOne delayed dashboard, active queue, queue switch and asynchronous rows passed.');
} finally {
  await browser.close();
}
