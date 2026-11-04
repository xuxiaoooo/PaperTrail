import {defaults, permissionOrigins, platformFor} from './core.mjs';

const $ = selector => document.querySelector(selector);
const el = (tag, className = '', text = '') => {
  const node = document.createElement(tag); node.className = className; node.textContent = text; return node;
};
const get = () => chrome.storage.local.get(defaults);
const stamp = value => value ? new Date(value).toLocaleString() : '';
$('#version').textContent = `Chrome 版 · v${chrome.runtime.getManifest().version}`;
function notice(message, error = false) {
  $('#notice').textContent = message;
  $('#notice').className = error ? 'error' : '';
}
async function refresh(siteId = '') {
  const response = await chrome.runtime.sendMessage({type: 'refresh', siteId});
  notice(response.ok ? '已开始刷新，结果会显示在网站下方。' : response.error, !response.ok);
}

async function render() {
  const data = await get();
  const sites = $('#sites'); sites.replaceChildren();
  for (const site of data.sites) {
    const box = el('div', 'site');
    box.append(el('div', 'site-title', site.label), el('div', 'site-url', site.url));
    const run = data.runs[site.id];
    if (run) box.append(el('div', `run ${run.status === 'error' ? 'error' : ''}`,
      `${run.status === 'reading' ? '读取中' : run.status === 'error' ? '读取失败' : '完成'} · ${run.message || ''} ${stamp(run.at)}`));
    const actions = el('div', 'site-actions');
    const open = el('button', 'secondary', '打开网站');
    open.onclick = () => chrome.tabs.create({url: site.url});
    const read = el('button', '', '刷新'); read.onclick = () => refresh(site.id);
    const grant = el('button', 'secondary', '重新授权');
    grant.onclick = async () => {
      try { notice(await chrome.permissions.request({origins: permissionOrigins(site)}) ? '授权成功' : '未授权', false); }
      catch (error) { notice(error.message, true); }
    };
    const grantCurrent = el('button', 'secondary', '授权当前页');
    grantCurrent.onclick = async () => {
      try {
        const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
        const url = new URL(tab.url);
        if (url.protocol !== 'https:') throw new Error('请先打开投稿网站的 HTTPS 页面');
        const origin = url.origin + '/*';
        if (!await chrome.permissions.request({origins: [origin]})) throw new Error('未授权');
        const latest = await get();
        const updated = latest.sites.map(s => s.id === site.id ?
          {...s, extraOrigins: [...new Set([...(s.extraOrigins || []), origin])]} : s);
        await chrome.storage.local.set({sites: updated});
        notice(`已授权 ${url.hostname}`);
      } catch (error) { notice(error.message, true); }
    };
    const remove = el('button', 'danger', '删除');
    remove.onclick = async () => {
      if (!confirm(`删除 ${site.label} 及其稿件、变化日志？`)) return;
      const latest = await get();
      const papers = latest.papers.filter(p => p.siteId !== site.id);
      await chrome.storage.local.set({sites: latest.sites.filter(s => s.id !== site.id), papers,
        events: latest.events.filter(e => e.siteId !== site.id)});
    };
    actions.append(open, read, grant, grantCurrent, remove); box.append(actions); sites.append(box);
  }
  if (!data.sites.length) sites.append(el('p', 'empty', '添加投稿网站后，可以用当前 Chrome 登录并读取稿件。'));

  const papers = $('#papers'); papers.replaceChildren();
  const sorted = [...data.papers].sort((a, b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
  for (const paper of sorted) {
    const site = data.sites.find(s => s.id === paper.siteId);
    const details = el('details', 'paper');
    const summary = el('summary');
    summary.append(el('span', 'paper-name', paper.title_en || paper.number),
      el('span', 'paper-meta', `${site?.label || '已删除网站'} · ${paper.number}`),
      el('span', 'status', paper.raw_status));
    details.append(summary);
    const events = el('div', 'events');
    for (const event of data.events.filter(e => e.paperId === paper.id).reverse()) {
      const labels = {first_seen: '首次发现', number: '稿件号变化', title: '标题变化', status: '状态变化'};
      const line = el('div', 'event');
      line.append(el('time', '', stamp(event.at)),
        el('span', '', `${labels[event.kind] || event.kind}：${event.from ? event.from + ' → ' : ''}${event.to}`));
      events.append(line);
    }
    details.append(events); papers.append(details);
  }
  if (!sorted.length) papers.append(el('p', 'empty', '尚无稿件。添加网站并登录后刷新。'));

  $('#timezone').value = data.settings.timezone;
  $('#notifications').checked = Boolean(data.settings.notifications);
  const times = $('#refresh-times'); times.replaceChildren();
  for (const time of [...data.settings.refreshTimes].sort()) {
    const chip = el('span', 'time-chip', time);
    const remove = el('button', '', '×'); remove.title = `删除 ${time}`;
    remove.onclick = () => saveSettings({refreshTimes: data.settings.refreshTimes.filter(t => t !== time)});
    chip.append(remove); times.append(chip);
  }
}
async function saveSettings(patch) {
  const {settings} = await get();
  await chrome.storage.local.set({settings: {...settings, ...patch}});
}

$('#add-site').addEventListener('submit', async event => {
  event.preventDefault();
  const label = $('#site-label').value.trim();
  let url;
  try { url = new URL($('#site-url').value.trim()); }
  catch { notice('请输入有效网址', true); return; }
  if (url.protocol !== 'https:') { notice('投稿网址必须使用 HTTPS', true); return; }
  const selected = $('#site-platform').value;
  const platform = selected === 'auto' ? platformFor(url.href) : selected;
  if (!platform) { notice('无法自动识别系统，请手动选择', true); return; }
  const site = {id: crypto.randomUUID(), label, url: url.href, platform};
  try {
    const granted = await chrome.permissions.request({origins: permissionOrigins(site)});
    if (!granted) { notice('需要网站访问权限才能读取稿件', true); return; }
    const data = await get();
    if (data.sites.some(s => s.url === site.url)) { notice('该网址已添加', true); return; }
    await chrome.storage.local.set({sites: [...data.sites, site]});
    $('#add-site').reset(); notice('网站已添加。请在 Chrome 中登录并打开稿件列表，然后刷新。');
  } catch (error) { notice(error.message, true); }
});
$('#refresh-all').onclick = () => refresh();
$('#timezone').onchange = async event => {
  try { new Intl.DateTimeFormat('en', {timeZone: event.target.value}).format();
    await saveSettings({timezone: event.target.value}); notice('时区已保存'); }
  catch { notice('无效时区，例如 Asia/Shanghai', true); }
};
$('#notifications').onchange = event => saveSettings({notifications: event.target.checked});
$('#add-time').onclick = async () => {
  const time = $('#new-time').value;
  if (!time) { notice('请先选择时间', true); return; }
  const {settings} = await get();
  await saveSettings({refreshTimes: [...new Set([...settings.refreshTimes, time])].sort()});
  $('#new-time').value = '';
};
$('#export').onclick = async () => {
  const data = await get();
  const backup = {format: 'papertrail-chrome-1', exportedAt: new Date().toISOString(),
    sites: data.sites, papers: data.papers, events: data.events, settings: data.settings};
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], {type: 'application/json'}));
  const link = el('a'); link.href = url; link.download = `papertrail-chrome-${new Date().toISOString().slice(0, 10)}.json`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('#import').onclick = () => $('#import-file').click();
$('#import-file').onchange = async event => {
  const file = event.target.files?.[0]; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.format !== 'papertrail-chrome-1' || !Array.isArray(data.sites) ||
      !Array.isArray(data.papers) || !Array.isArray(data.events) || !data.settings) throw new Error('备份格式不正确');
    for (const site of data.sites) {
      if (!site.id || !site.label || !['research_exchange', 'scholarone', 'editorial_manager', 'wiley', 'mdpi'].includes(site.platform) ||
        new URL(site.url).protocol !== 'https:') throw new Error('备份中存在无效网站');
    }
    if (!Array.isArray(data.settings.refreshTimes) ||
      data.settings.refreshTimes.some(time => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) ||
      typeof data.settings.timezone !== 'string') throw new Error('备份设置不正确');
    new Intl.DateTimeFormat('en', {timeZone: data.settings.timezone}).format();
    if (!confirm('导入将替换当前插件中的网站、稿件、日志和设置。继续吗？')) return;
    await chrome.storage.local.set({sites: data.sites, papers: data.papers,
      events: data.events, settings: data.settings, runs: {}});
    notice('导入成功。读取前请重新授权网站。');
  } catch (error) { notice(error.message, true); }
  event.target.value = '';
};
chrome.storage.onChanged.addListener(() => { void render(); });
void render();
