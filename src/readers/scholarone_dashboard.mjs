// ScholarOne may show the Author tab long before its dashboard has loaded.
// The backend still caps the entire background read at 180 seconds.
const dashboardTimeout = 120_000;
const queueTimeout = 90_000;

export async function openAuthorDashboard(page, author) {
  const table = page.locator('#authorDashboardQueue');
  if (await table.isVisible()) return;
  await author.click({noWaitAfter: true});
  await table.waitFor({state: 'visible', timeout: dashboardTimeout});
}

export async function openManuscriptQueue(page, queue) {
  const heading = page.getByRole('heading', {name: queue, exact: true});
  // The remembered queue can already be open, sometimes without a link.
  if (!await heading.isVisible()) {
    const link = page.getByRole('link', {name: queue}).first();
    if (!await link.isVisible()) return false;
    await link.click({noWaitAfter: true});
    await heading.waitFor({state: 'visible', timeout: queueTimeout});
  }
  await page.locator('#authorDashboardQueue').waitFor({state: 'visible', timeout: queueTimeout});
  await page.locator('#authorDashboardQueue_wrapper').waitFor({state: 'visible', timeout: queueTimeout});
  await waitForQueueData(page);
  const size = page.locator('select[name="authorDashboardQueue_length"]').first();
  if (await size.isVisible() && await size.evaluate(select =>
    select.value !== '50' && [...select.options].some(option => option.value === '50'))) {
    await size.selectOption('50');
  }
  return true;
}

export async function waitForQueueData(page) {
  await page.locator('#authorDashboardQueue_processing').waitFor({state: 'hidden', timeout: queueTimeout});
}
