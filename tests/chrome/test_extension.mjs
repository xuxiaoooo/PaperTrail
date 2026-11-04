import assert from 'node:assert/strict';
import test from 'node:test';
import {applyRows, matchPaper, numberSeries, platformFor, scheduledSlot} from '../../chrome-extension/core.mjs';
import {extractFromPage} from '../../chrome-extension/extract.mjs';
import {chromium} from 'playwright-core';
import {existsSync} from 'node:fs';

const chromePath = process.env.PAPERTRAIL_TEST_CHROME || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');

test('revision numbers and unchanged titles keep one manuscript history', () => {
  const site = {id: 'ieee'};
  let seq = 0; const id = () => `id-${++seq}`;
  const first = applyRows({papers: [], events: []}, site,
    [{number: 'T-2026-101', title_en: 'Example Paper', raw_status: 'Under Review'}], '2026-01-01T00:00:00Z', id);
  const second = applyRows(first, site,
    [{number: 'T-2026-101.R1', title_en: 'Example Paper', raw_status: 'Revision Submitted'}], '2026-02-01T00:00:00Z', id);
  assert.equal(second.papers.length, 1);
  assert.equal(second.papers[0].number, 'T-2026-101.R1');
  assert.deepEqual(second.events.map(e => e.kind), ['first_seen', 'number', 'status']);
  assert.equal(numberSeries('T-2026-101-R2'), 't-2026-101');
  assert.equal(matchPaper(second.papers, 'ieee', {number: 'T-2026-101.R2'}).id, first.papers[0].id);
});

test('separate sites do not merge identical manuscript numbers', () => {
  const paper = {id: 'a', siteId: 'a', number: '123', title_en: 'Shared title'};
  assert.equal(matchPaper([paper], 'b', {number: '123', title_en: 'Shared title'}), null);
});

test('schedule follows chosen timezone', () => {
  const settings = {timezone: 'Asia/Shanghai', refreshTimes: ['08:00']};
  assert.equal(scheduledSlot(new Date('2026-11-04T00:00:00Z'), settings), '2026-11-04T08:00@Asia/Shanghai');
  assert.equal(scheduledSlot(new Date('2026-11-04T01:00:00Z'), settings), '');
});

test('known publication entry points are recognized', () => {
  assert.equal(platformFor('https://ieee.submission.researchexchange.com/'), 'research_exchange');
  assert.equal(platformFor('https://mc.manuscriptcentral.com/demo'), 'scholarone');
  assert.equal(platformFor('https://www.editorialmanager.com/demo'), 'editorial_manager');
  assert.equal(platformFor('https://susy.mdpi.com/'), 'mdpi');
});

test('publisher DOM extractors read known list layouts', {skip: !existsSync(chromePath)}, async () => {
  const browser = await chromium.launch({executablePath: chromePath,
    headless: true});
  try {
    const page = await browser.newPage();
    const fixtures = [
      ['research_exchange', `<article class="submissionsListItem"><h3 class="submissionsListItem-title">IEEE Paper</h3><div><span class="submissionsListItem-attributeName">Manuscript ID:</span><span class="submissionsListItem-attributeValue">IEEE-1.R1</span></div><div><span class="submissionsListItem-attributeName">Submission Status:</span><span class="submissionsListItem-attributeValue">Under Review</span></div></article>`, 'IEEE-1.R1'],
      ['scholarone', `<table id="authorDashboardQueue"><tbody><tr id="queue_1"><td data-label="ID">S1</td><td data-label="Title">ScholarOne Paper<br><a>Details</a></td><td data-label="Status"><span class="pagecontents">With Editor</span></td></tr></tbody></table>`, 'S1'],
      ['editorial_manager', `<table id="datatable"><tr><th>Manuscript Number</th><th>Title</th><th>Status</th></tr><tr><td>EM-1</td><td>EM Paper</td><td>Under Review</td></tr></table>`, 'EM-1'],
      ['mdpi', `<table><thead><tr><th>Manuscript ID</th><th>Title</th><th>Manuscript Status</th></tr></thead><tbody><tr><td>MDPI-1</td><td>MDPI Paper</td><td>Review</td></tr></tbody></table>`, 'MDPI-1'],
      ['wiley', `<article data-testid="article-card-1"><span data-testid="metadata-value-manuscriptId">W-1</span><span data-testid="article-status-container"><span data-testid="status-chip-1">Decision Pending</span></span><h3 data-testid="article-title">Wiley Paper</h3></article>`, 'W-1']
    ];
    for (const [platform, html, expected] of fixtures) {
      await page.setContent(html);
      const result = await page.evaluate(extractFromPage, platform);
      assert.equal(result.recognized, true, platform);
      assert.equal(result.rows[0].number, expected, platform);
      assert.ok(result.rows[0].raw_status, platform);
    }
  } finally { await browser.close(); }
});
