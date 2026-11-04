import {applyRows, defaults, permissionOrigins, scheduledSlot} from './core.mjs';
import {extractFromPage} from './extract.mjs';

let running = false;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const state = () => chrome.storage.local.get(defaults);

async function ensureAlarm() {
  if (!await chrome.alarms.get('refresh-clock')) {
    await chrome.alarms.create('refresh-clock', {periodInMinutes: 1});
  }
}
chrome.runtime.onInstalled.addListener(async () => {
  await chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true});
  await ensureAlarm();
});
chrome.runtime.onStartup.addListener(ensureAlarm);
void ensureAlarm();

async function extract(tabId, platform) {
  const results = await chrome.scripting.executeScript({target: {tabId, allFrames: true},
    func: extractFromPage, args: [platform]});
  const recognized = results.map(result => result.result).filter(Boolean).filter(result => result.recognized);
  if (!recognized.length) return null;
  return {rows: recognized.flatMap(result => result.rows),
    title: recognized[0].title, url: recognized[0].url};
}

async function readSite(site) {
  const granted = await chrome.permissions.contains({origins: permissionOrigins(site)});
  if (!granted) throw new Error('缺少网站访问权限；请在侧边栏重新授权');
  const origin = new URL(site.url).origin;
  const openTabs = (await chrome.tabs.query({})).filter(tab => {
    if (!tab.url?.startsWith('https://')) return false;
    if (tab.url.startsWith(origin + '/')) return true;
    return site.platform === 'research_exchange' &&
      /(^|\.)researchexchange\.com$/.test(new URL(tab.url).hostname);
  }).sort((a, b) => Number(b.active) - Number(a.active));
  for (const tab of openTabs) {
    try {
      const result = await extract(tab.id, site.platform);
      if (result?.rows.length) return result;
    } catch { /* A login or transition tab may not be scriptable. */ }
  }
  const tab = await chrome.tabs.create({url: site.url, active: false});
  try {
    for (let attempt = 0; attempt < 24; attempt++) {
      await delay(1500);
      const current = await chrome.tabs.get(tab.id);
      if (current.status !== 'complete') continue;
      try {
        const result = await extract(tab.id, site.platform);
        if (result?.rows.length) return result;
      } catch (error) {
        if (/permission|host|access/i.test(error.message)) {
          throw new Error('网站跳转到未授权域名；请打开该页面并在插件中授权当前网页');
        }
      }
    }
    throw new Error('未找到稿件列表。请先在普通 Chrome 中登录并打开作者稿件列表，再重试');
  } finally {
    const current = await chrome.tabs.get(tab.id).catch(() => null);
    if (current && !current.active) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function updateRun(siteId, status, message = '') {
  const {runs} = await state();
  runs[siteId] = {status, message, at: new Date().toISOString()};
  await chrome.storage.local.set({runs});
}

async function refreshSite(site) {
  await updateRun(site.id, 'reading');
  try {
    const result = await readSite(site);
    const latest = await state();
    const applied = applyRows(latest, site, result.rows);
    await chrome.storage.local.set({papers: applied.papers, events: applied.events});
    await updateRun(site.id, 'ok', `读取 ${applied.count} 篇，记录 ${applied.changed} 条变化`);
    const changes = applied.events.slice(latest.events.length).filter(event => event.kind === 'status');
    if (latest.settings.notifications && changes.length) {
      await chrome.notifications.create({type: 'basic', iconUrl: 'icon.png',
        title: `PaperTrail · ${site.label}`,
        message: `${changes.length} 篇稿件状态有变化，打开侧边栏查看。`});
    }
  } catch (error) {
    await updateRun(site.id, 'error', error.message || String(error));
  }
}

async function refreshAll(siteId = '') {
  if (running) return;
  running = true;
  try {
    const {sites} = await state();
    for (const site of sites.filter(site => !siteId || site.id === siteId)) await refreshSite(site);
  } finally { running = false; }
}

chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.type === 'refresh') {
    if (running) respond({ok: false, error: '已有刷新正在进行'});
    else { void refreshAll(message.siteId || ''); respond({ok: true}); }
    return;
  }
  respond({ok: false, error: '未知操作'});
});

chrome.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name !== 'refresh-clock') return;
  const data = await state();
  let slot = '';
  try { slot = scheduledSlot(new Date(), data.settings); }
  catch { return; }
  if (!slot || data.lastScheduleKey === slot) return;
  await chrome.storage.local.set({lastScheduleKey: slot});
  await refreshAll();
});
