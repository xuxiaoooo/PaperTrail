// This function is injected into the journal tab. Keep it self-contained.
export function extractFromPage(platform) {
  const clean = value => String(value || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const key = value => clean(value).toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]/g, '');
  const text = node => clean(node?.textContent);
  const rows = [];
  let recognized = false;

  if (platform === 'research_exchange') {
    const cards = [...document.querySelectorAll('.submissionsListItem')];
    recognized = cards.length > 0;
    for (const card of cards) {
      const values = new Map([...card.querySelectorAll('.submissionsListItem-attributeName')]
        .map(label => [text(label).toLowerCase().replace(/:$/, ''),
          text(label.parentElement?.querySelector('.submissionsListItem-attributeValue'))]));
      rows.push({number: values.get('manuscript id'), raw_status: values.get('submission status'),
        title_en: text(card.querySelector('.submissionsListItem-title')),
        journal: text(card.querySelector('.submissionsListItem-journalInfoTitle'))});
    }
  } else if (platform === 'scholarone') {
    const table = document.querySelector('#authorDashboardQueue');
    recognized = Boolean(table);
    for (const row of table?.querySelectorAll(':scope > tbody > tr[id^="queue_"]') || []) {
      const cell = name => [...row.children].find(td => td.getAttribute('data-label')?.toLowerCase() === name);
      const titleParts = [];
      for (const node of cell('title')?.childNodes || []) {
        if (['BR', 'A', 'BUTTON'].includes(node.nodeName)) break;
        titleParts.push(node.textContent);
      }
      rows.push({number: text(cell('id')).replace(/\s*\(REX-[^)]*\)/g, ''),
        title_en: clean(titleParts.join('')),
        raw_status: [...(cell('status')?.querySelectorAll('.pagecontents') || [])]
          .map(text).filter(Boolean).join(' · '),
        submitted_at: text(cell('submitted'))});
    }
  } else if (platform === 'editorial_manager' || platform === 'mdpi') {
    const patterns = platform === 'editorial_manager'
      ? {number: /^(?:manuscript|submission)\s*(?:number|no\.?|id|#)$/, title_en: /^(?:(?:manuscript|submission|article)\s+)?title$/,
        raw_status: /^(?:(?:current|manuscript|submission)\s+)?status$/}
      : {number: /^(?:manuscriptid|manuscriptnumber|稿件编号)$/, title_en: /^(?:title|标题)$/,
        raw_status: /^(?:manuscriptstatus|status|稿件状态)$/};
    for (const table of document.querySelectorAll('table')) {
      if (platform === 'editorial_manager' && table.id !== 'datatable') continue;
      const tableRows = [...table.rows];
      const header = tableRows.findIndex(row => {
        const cells = [...row.cells].map(c => platform === 'mdpi' ? key(text(c)) : text(c).toLowerCase().replace(/[:*]/g, ''));
        return cells.some(c => patterns.number.test(c)) && cells.some(c => patterns.raw_status.test(c));
      });
      if (header < 0) continue;
      recognized = true;
      const headings = [...tableRows[header].cells].map(c => platform === 'mdpi' ? key(text(c)) : text(c).toLowerCase().replace(/[:*]/g, ''));
      const index = Object.fromEntries(Object.entries(patterns).map(([field, pattern]) =>
        [field, headings.findIndex(h => pattern.test(h))]));
      for (const row of tableRows.slice(header + 1)) {
        const cells = [...row.cells].map(text);
        if (!cells.length) continue;
        rows.push({number: cells[index.number], raw_status: cells[index.raw_status],
          title_en: index.title_en < 0 ? '' : cells[index.title_en]});
      }
    }
  } else if (platform === 'wiley') {
    const cards = [...document.querySelectorAll('[data-testid^="article-card-"]')];
    recognized = cards.length > 0;
    for (const card of cards) rows.push({
      number: text(card.querySelector('[data-testid="metadata-value-manuscriptId"]')),
      raw_status: text(card.querySelector('[data-testid="article-status-container"] [data-testid^="status-chip-"]')),
      title_en: text(card.querySelector('[data-testid="article-title"]')),
      journal: text(card.querySelector('[data-testid="article-metadata-publication"] span'))
    });
  }
  return {recognized, rows: rows.filter(row => row.number && row.raw_status),
    title: document.title, url: location.href};
}
