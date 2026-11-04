export const defaults = {
  sites: [], papers: [], events: [], runs: {},
  settings: {timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai',
    refreshTimes: ['08:00', '12:00', '18:00', '22:00'], notifications: true}
};

export function platformFor(url) {
  const host = new URL(url).hostname.toLowerCase();
  if (host.endsWith('researchexchange.com') || host === 'ieee.org' || host.endsWith('.ieee.org')) return 'research_exchange';
  if (host.endsWith('manuscriptcentral.com')) return 'scholarone';
  if (host.endsWith('editorialmanager.com')) return 'editorial_manager';
  if (host.endsWith('mdpi.com')) return 'mdpi';
  if (host.endsWith('atyponrex.com') || host.endsWith('wiley.com')) return 'wiley';
  return '';
}

export function permissionOrigins(site) {
  const origins = [new URL(site.url).origin + '/*', ...(site.extraOrigins || [])];
  if (site.platform === 'research_exchange') origins.push('https://*.researchexchange.com/*', 'https://*.ieee.org/*');
  return [...new Set(origins)];
}

const normalized = value => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
export const numberSeries = value => normalized(value)
  .replace(/(?:[._-]?r(?:ev(?:ision)?)?[._ -]*\d+|\s*\(r\d+\))$/i, '')
  .replace(/[ ._-]+$/, '');
export const titleKey = value => normalized(value).replace(/[^\p{L}\p{N}]/gu, '');

export function matchPaper(papers, siteId, row) {
  const candidates = papers.filter(p => p.siteId === siteId);
  const byNumber = candidates.filter(p => p.number && row.number && numberSeries(p.number) === numberSeries(row.number));
  if (byNumber.length === 1) return byNumber[0];
  const byTitle = candidates.filter(p => p.title_en && row.title_en && titleKey(p.title_en) === titleKey(row.title_en));
  return byTitle.length === 1 ? byTitle[0] : null;
}

export function applyRows(state, site, rows, now = new Date().toISOString(), id = () => crypto.randomUUID()) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('未识别到稿件列表；本次没有修改记录');
  const next = {papers: structuredClone(state.papers || []), events: structuredClone(state.events || [])};
  const seen = new Set();
  let changed = 0;
  for (const row of rows) {
    const number = String(row.number || '').trim();
    const raw_status = String(row.raw_status || '').trim();
    const title_en = String(row.title_en || '').trim();
    if (!number || !raw_status) continue;
    const signature = numberSeries(number) + '|' + titleKey(title_en);
    if (seen.has(signature)) continue;
    seen.add(signature);
    let paper = matchPaper(next.papers, site.id, {number, title_en});
    if (!paper) {
      paper = {id: id(), siteId: site.id, number, raw_status, title_en, firstSeen: now, lastSeen: now};
      next.papers.push(paper);
      next.events.push({id: id(), paperId: paper.id, siteId: site.id, at: now,
        kind: 'first_seen', from: '', to: raw_status});
      changed++;
      continue;
    }
    for (const [field, kind] of [['number', 'number'], ['title_en', 'title'], ['raw_status', 'status']]) {
      if (!row[field]) continue;
      const value = String(row[field]).trim();
      if (paper[field] === value) continue;
      next.events.push({id: id(), paperId: paper.id, siteId: site.id, at: now,
        kind, from: paper[field] || '', to: value});
      paper[field] = value;
      changed++;
    }
    paper.lastSeen = now;
  }
  return {...next, changed, count: seen.size};
}

export function scheduledSlot(now, settings) {
  const timezone = settings.timezone || defaults.settings.timezone;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
  const time = `${parts.hour}:${parts.minute}`;
  if (!(settings.refreshTimes || []).includes(time)) return '';
  return `${parts.year}-${parts.month}-${parts.day}T${time}@${timezone}`;
}
