import {defaults, numberSeries, permissionOrigins, platformFor} from './core.mjs';

const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const get = () => chrome.storage.local.get(defaults);
const zones = ['Asia/Shanghai','Asia/Hong_Kong','Asia/Tokyo','Asia/Singapore','Europe/London','Europe/Berlin','America/New_York','America/Los_Angeles','UTC'];
const platformLabels = {research_exchange:'IEEE / Research Exchange',scholarone:'ScholarOne',editorial_manager:'Editorial Manager',wiley:'Wiley Research Exchange',mdpi:'MDPI SuSy'};
const kindLabels = {first_seen:'首次发现',number:'稿件号变化',title:'标题变化',status:'状态变化'};
const icons = {refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 7a7 7 0 0 1 11.7-1L20 9M4 15l2.2 3A7 7 0 0 0 18 17"/>',plus:'<path d="M12 5v14M5 12h14"/>',settings:'<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>'};
const icon = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const stamp = value => value ? new Date(value).toLocaleString('zh-CN', {year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : '尚无变化';
let live = defaults, view = 'papers', search = '', toastTimer;
const openLogIds = new Set();
const changesFor = id => live.events.filter(event => event.paperId === id && event.kind !== 'first_seen').sort((a,b) => (b.at || '').localeCompare(a.at || ''));
const siteFor = paper => live.sites.find(site => site.id === paper.siteId);
const journalName = site => (site?.label || '已删除网站').split(' · ')[0];
const accountLabel = site => site?.label?.includes(' · ') ? site.label.slice(site.label.indexOf(' · ') + 3) : '';
const runText = run => run ? [run.status === 'reading' ? '读取中' : run.status === 'error' ? '读取失败' : '已完成',run.message,run.at && stamp(run.at)].filter(Boolean).join(' · ') : '尚未读取';
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 5500);
}
function papersView() {
  const term = search.trim().toLocaleLowerCase();
  const rows = [...live.papers].filter(paper => !term || `${siteFor(paper)?.label || ''} ${paper.number || ''} ${paper.title_en || ''} ${paper.raw_status || ''}`.toLocaleLowerCase().includes(term))
    .sort((a,b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
  const lastRun = Object.values(live.runs || {}).filter(run => run.status === 'ok').sort((a,b) => (b.at || '').localeCompare(a.at || ''))[0];
  return `<header class="page-head"><div><h1>投稿状态 <span class="count">${live.papers.length}</span></h1></div>
    <div class="head-actions"><button class="icon-button" data-action="refresh" aria-label="立即刷新" title="立即刷新">${icon('refresh')}</button>
    <button class="icon-button" data-action="add-site" aria-label="添加期刊账号" title="添加期刊账号">${icon('plus')}</button></div></header>
    <div class="list-tools"><input id="search" aria-label="搜索稿件" placeholder="搜索期刊或稿件号" value="${esc(search)}"></div>
    ${rows.length ? `<section class="paper-list" role="list" aria-label="稿件列表">${rows.map(paper => {
      const changes = changesFor(paper.id), site = siteFor(paper);
      const latest = changes[0];
      return `<article class="paper-card" role="listitem"><h2>${esc(journalName(site))}</h2>
        <div class="paper-state"><span class="status">${esc(paper.raw_status || '待确认')}</span></div>
        <div><button class="text-button manuscript-number" data-action="detail" data-id="${esc(paper.id)}">${esc(paper.number || '待识别')}</button></div>
        ${paper.title_en && numberSeries(paper.title_en) !== numberSeries(paper.number) ? `<div class="paper-title">${esc(paper.title_en)}</div>` : ''}
        <div class="paper-change">${latest ? `变化 ${esc(stamp(latest.at))} · ${changes.length} 次` : '本地尚无变化'}</div></article>`;
    }).join('')}</section>` : `<div class="empty"><div class="empty-symbol">${icon('plus')}</div><h2>${live.papers.length ? '没有匹配的稿件' : '还没有稿件'}</h2><p>添加期刊投稿网站，登录后刷新即可跟踪。</p><button class="button primary" data-action="add-site">添加期刊账号</button></div>`}
    <footer class="sync-footer"><span>${lastRun ? '更新 ' + esc(stamp(lastRun.at)) : '尚未刷新'}</span><span>每天 ${(live.settings?.refreshTimes || []).length} 个时间点</span></footer>`;
}
function accountsView() {
  return `<header class="page-head"><div><h1>期刊账号 <span class="count">${live.sites.length}</span></h1><p>使用当前 Chrome 的登录会话读取投稿列表</p></div>
    <button class="button primary" data-action="add-site">添加期刊账号</button></header>
    ${live.sites.length ? `<div class="account-grid">${live.sites.map(site => {
      const run = live.runs?.[site.id];
      return `<section class="panel account-card"><div class="account-head"><div><h2>${esc(journalName(site))}</h2><p>${esc(platformLabels[site.platform] || site.platform)}${accountLabel(site) ? ' · ' + esc(accountLabel(site)) : ''}</p></div>
        <button class="button subtle" data-action="manage-site" data-id="${esc(site.id)}">管理</button></div>
        <div class="site-url">${esc(site.url)}</div>
        <p class="run ${run?.status === 'error' ? 'error' : ''}">${esc(runText(run))}</p>
        <div class="site-tools"><button class="button secondary" data-action="open-site" data-id="${esc(site.id)}">打开投稿网站</button>
        <button class="button secondary" data-action="refresh" data-id="${esc(site.id)}">刷新</button>
        <button class="button subtle" data-action="manage-site" data-id="${esc(site.id)}">授权与管理</button></div></section>`;
    }).join('')}</div>` : '<div class="empty"><h2>还没有期刊</h2><p>添加投稿入口即可开始。</p></div>'}`;
}
function logsView() {
  const groups = live.papers.map(paper => ({paper,changes:changesFor(paper.id)})).filter(group => group.changes.length)
    .sort((a,b) => (b.changes[0].at || '').localeCompare(a.changes[0].at || ''));
  return `<header class="page-head"><div><h1>本地变化日志</h1><p>从添加网站后开始记录，不追溯网站以前的变化</p></div></header>
    <section class="panel">${groups.length ? groups.map(({paper,changes}) => `<details class="log-group" data-paper-id="${esc(paper.id)}" ${openLogIds.has(paper.id) ? 'open' : ''}>
      <summary><span>${esc(journalName(siteFor(paper)))} · ${esc(paper.number || '待识别')}</span>
      <small>${changes.length} 次变化 · ${esc(stamp(changes[0].at))}</small></summary>
      ${changes.map(event => `<div class="log-line"><time>${esc(stamp(event.at))} · ${esc(kindLabels[event.kind] || event.kind)}</time>
      <p>${event.from ? `${esc(event.from)} → ` : ''}${esc(event.to)}</p></div>`).join('')}</details>`).join('') :
    '<div class="empty"><h2>尚无状态变化</h2><p>首次读取建立当前状态；之后的变化会记录在这里。</p></div>'}</section>`;
}
function render() {
  $('#app').innerHTML = `<div class="shell"><header class="title-bar"><div class="brand"><img src="mark.svg" alt=""><strong>PaperTrail</strong><span>v${esc(chrome.runtime.getManifest().version)}</span></div>
    <button class="icon-button" data-action="settings" aria-label="设置与数据" title="设置与数据">${icon('settings')}</button></header>
    <nav class="tabs" aria-label="页面导航"><button class="nav ${view === 'papers' ? 'active' : ''}" data-action="nav" data-id="papers">稿件</button>
    <button class="nav ${view === 'accounts' ? 'active' : ''}" data-action="nav" data-id="accounts">期刊账号</button>
    <button class="nav ${view === 'log' ? 'active' : ''}" data-action="nav" data-id="log">变化日志</button></nav>
    <main>${view === 'papers' ? papersView() : view === 'accounts' ? accountsView() : logsView()}</main></div>`;
}
async function load() { live = await get(); render(); }
function modal(title, content, kind = '', id = '', submitText = '保存') {
  if ($('#modal').open) $('#modal').close();
  $('#modal').innerHTML = `<form id="editor-form" data-kind="${esc(kind)}" data-id="${esc(id)}"><div class="modal-head"><h2>${esc(title)}</h2>
    <button type="button" class="close" data-action="close" aria-label="关闭">×</button></div>
    <div class="modal-body">${content}<p id="form-error" class="error" role="alert"></p></div>
    <div class="modal-foot"><button type="button" class="button secondary" data-action="close">取消</button>
    <button type="submit" class="button ${kind === 'delete-site' ? 'danger' : 'primary'}">${submitText}</button></div></form>`;
  $('#modal').showModal();
}
function addSiteForm() {
  modal('添加期刊账号', `<label class="field"><span>期刊名称 *</span><input name="label" required placeholder="例如 IEEE Transactions"></label>
    <label class="field"><span>投稿网址 *</span><input name="url" type="url" required placeholder="https://…"></label>
    <label class="field"><span>系统</span><select name="platform"><option value="auto">自动识别</option>
    ${Object.entries(platformLabels).map(([value,label]) => `<option value="${value}">${esc(label)}</option>`).join('')}</select></label>
    <p class="help">添加时 Chrome 会请求此网站的读取权限。请先在普通 Chrome 中登录并打开作者稿件列表。</p>`, 'add-site', '', '添加并授权');
}
function manageSiteForm(id) {
  const site = live.sites.find(item => item.id === id);
  if (!site) return;
  modal('管理期刊账号', `<p class="help">${esc(site.label)} · ${esc(site.url)}</p>
    <div class="button-row"><button type="button" class="button secondary" data-action="grant-site" data-id="${esc(id)}">重新授权</button>
    <button type="button" class="button secondary" data-action="grant-current" data-id="${esc(id)}">授权当前页</button></div>
    <p class="help">网站跳转到新域名时，在该网页打开的状态下选择“授权当前页”。</p>
    <div class="form-extra"><button type="button" class="text-button danger-text" data-action="delete-site" data-id="${esc(id)}">删除期刊及关联稿件</button></div>`, 'manage-site', id, '关闭');
}
function detailForm(id) {
  const paper = live.papers.find(item => item.id === id);
  if (!paper) return;
  const changes = changesFor(id);
  $('#modal').innerHTML = `<div class="modal-head"><h2>稿件 ${esc(paper.number || '待识别')}</h2><button class="close" data-action="close" aria-label="关闭">×</button></div>
    <div class="modal-body"><p class="help">${esc(siteFor(paper)?.label || '已删除网站')}</p>
    ${paper.title_en ? `<p class="help">${esc(paper.title_en)}</p>` : ''}
    <p class="detail-status">${esc(paper.raw_status || '待确认')}</p><p class="help">本地变化 ${changes.length} 次 · 最近变化：${esc(stamp(changes[0]?.at))}</p>
    <h3>变化记录</h3>${changes.length ? changes.map(event => `<div class="detail-event"><time>${esc(stamp(event.at))} · ${esc(kindLabels[event.kind] || event.kind)}</time><span>${event.from ? `${esc(event.from)} → ` : ''}${esc(event.to)}</span></div>`).join('') : '<p class="help">首次读取后的状态尚未变化。</p>'}</div>
    <div class="modal-foot"><button class="button secondary" data-action="close">关闭</button></div>`;
  $('#modal').showModal();
}
function settingsForm() {
  const settings = live.settings || defaults.settings;
  const zone = settings.timezone || defaults.settings.timezone;
  modal('设置与数据', `<div class="setting-block"><h3>自动刷新</h3><p class="help">Chrome 运行时按所选时区在指定时间刷新。</p>
    <div id="refresh-times" class="time-list">${(settings.refreshTimes || []).map(time => `<span class="time-chip" data-time="${esc(time)}">${esc(time)}<button type="button" data-action="remove-time" aria-label="删除 ${esc(time)}">×</button></span>`).join('')}</div>
    <div class="button-row"><input type="time" id="new-refresh-time" aria-label="新增刷新时间"><button type="button" class="button secondary" data-action="add-time">添加时间点</button></div>
    <label class="field"><span>时区</span><select name="timezone">${[...new Set([zone,...zones])].map(value => `<option value="${esc(value)}" ${zone === value ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select></label>
    <label class="settings-check"><input name="notifications" type="checkbox" ${settings.notifications ? 'checked' : ''}>状态变化时通知我</label></div>
    <div class="setting-block"><h3>本地数据</h3><div class="button-row"><button type="button" class="button secondary" data-action="export">导出备份</button>
    <button type="button" class="button secondary" data-action="import">导入备份</button></div><p class="help">备份包含网站、稿件和日志，不含 Chrome 登录会话。</p>
    <p class="help">当前版本 v${esc(chrome.runtime.getManifest().version)}</p></div>`, 'settings');
}
async function refresh(siteId = '') {
  const response = await chrome.runtime.sendMessage({type:'refresh',siteId});
  toast(response.ok ? '已开始刷新，结果会显示在期刊账号中。' : response.error);
}
async function saveSettings(settings) { await chrome.storage.local.set({settings}); }
async function exportBackup() {
  const data = await get();
  const backup = {format:'papertrail-chrome-1',exportedAt:new Date().toISOString(),sites:data.sites,papers:data.papers,events:data.events,settings:data.settings};
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));
  const link = document.createElement('a'); link.href = url; link.download = `papertrail-chrome-${new Date().toISOString().slice(0,10)}.json`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
}
async function importBackup(file) {
  const data = JSON.parse(await file.text());
  if (data.format !== 'papertrail-chrome-1' || !Array.isArray(data.sites) || !Array.isArray(data.papers) || !Array.isArray(data.events) || !data.settings) throw new Error('备份格式不正确');
  for (const site of data.sites) {
    if (!site.id || !site.label || !platformLabels[site.platform] || new URL(site.url).protocol !== 'https:') throw new Error('备份中存在无效网站');
  }
  if (!Array.isArray(data.settings.refreshTimes) || data.settings.refreshTimes.some(time => !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) || typeof data.settings.timezone !== 'string') throw new Error('备份设置不正确');
  new Intl.DateTimeFormat('en',{timeZone:data.settings.timezone}).format();
  if (!confirm('导入将替换当前插件中的网站、稿件、日志和设置。继续吗？')) return;
  await chrome.storage.local.set({sites:data.sites,papers:data.papers,events:data.events,settings:data.settings,runs:{}});
  $('#modal').close(); toast('导入成功。读取前请重新授权网站。');
}
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]'); if (!button) return;
  const {action,id} = button.dataset;
  try {
    if (action === 'nav') { view = id; render(); }
    else if (action === 'refresh') await refresh(id || '');
    else if (action === 'add-site') addSiteForm();
    else if (action === 'manage-site') manageSiteForm(id);
    else if (action === 'detail') detailForm(id);
    else if (action === 'settings') settingsForm();
    else if (action === 'close') $('#modal').close();
    else if (action === 'open-site') {
      const site = live.sites.find(item => item.id === id); if (site) await chrome.tabs.create({url:site.url});
    }
    else if (action === 'delete-site') {
      modal('确认删除', '<p>确定删除此期刊及关联稿件和本地变化日志？</p>', 'delete-site', id, '确认删除');
    }
    else if (action === 'grant-site') {
      const site = live.sites.find(item => item.id === id);
      if (site && await chrome.permissions.request({origins:permissionOrigins(site)})) toast('授权成功');
      else toast('未授权');
    }
    else if (action === 'grant-current') {
      const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
      const url = new URL(tab?.url || '');
      if (url.protocol !== 'https:') throw new Error('请先打开投稿网站的 HTTPS 页面');
      const origin = url.origin + '/*';
      if (!await chrome.permissions.request({origins:[origin]})) throw new Error('未授权');
      const data = await get();
      await chrome.storage.local.set({sites:data.sites.map(site => site.id === id ? {...site,extraOrigins:[...new Set([...(site.extraOrigins || []),origin])]} : site)});
      toast(`已授权 ${url.hostname}`);
    }
    else if (action === 'add-time') {
      const time = $('#new-refresh-time').value;
      if (!time) throw new Error('请先选择刷新时间');
      if ($('#refresh-times [data-time="' + CSS.escape(time) + '"]')) throw new Error('这个时间点已添加');
      const chip = document.createElement('span'); chip.className = 'time-chip'; chip.dataset.time = time; chip.textContent = time;
      const remove = document.createElement('button'); remove.type = 'button'; remove.dataset.action = 'remove-time'; remove.setAttribute('aria-label','删除 ' + time); remove.textContent = '×';
      chip.append(remove); $('#refresh-times').append(chip); $('#new-refresh-time').value = '';
    }
    else if (action === 'remove-time') button.closest('[data-time]').remove();
    else if (action === 'export') await exportBackup();
    else if (action === 'import') $('#import-file').click();
  } catch (error) { toast(error.message || String(error)); }
});
document.addEventListener('submit', async event => {
  if (event.target.id !== 'editor-form') return;
  event.preventDefault();
  const form = event.target, {kind,id} = form.dataset;
  try {
    if (kind === 'add-site') {
      const label = form.elements.label.value.trim();
      const url = new URL(form.elements.url.value.trim());
      if (url.protocol !== 'https:') throw new Error('投稿网址必须使用 HTTPS');
      const selected = form.elements.platform.value;
      const platform = selected === 'auto' ? platformFor(url.href) : selected;
      if (!platform) throw new Error('无法自动识别系统，请手动选择');
      if (live.sites.some(site => site.url === url.href)) throw new Error('该网址已添加');
      const site = {id:crypto.randomUUID(),label,url:url.href,platform};
      if (!await chrome.permissions.request({origins:permissionOrigins(site)})) throw new Error('需要网站访问权限才能读取稿件');
      const data = await get();
      await chrome.storage.local.set({sites:[...data.sites,site]});
      $('#modal').close(); view = 'accounts'; await load();
      toast('网站已添加。登录后打开作者稿件列表，再点击刷新。');
    } else if (kind === 'settings') {
      const timezone = form.elements.timezone.value;
      new Intl.DateTimeFormat('en',{timeZone:timezone}).format();
      const refreshTimes = [...form.querySelectorAll('#refresh-times [data-time]')].map(item => item.dataset.time).sort();
      await saveSettings({...live.settings,timezone,refreshTimes,notifications:form.elements.notifications.checked});
      $('#modal').close(); toast('设置已保存');
    } else if (kind === 'delete-site') {
      const data = await get();
      const papers = data.papers.filter(paper => paper.siteId !== id);
      await chrome.storage.local.set({sites:data.sites.filter(site => site.id !== id),papers,events:data.events.filter(event => event.siteId !== id),runs:Object.fromEntries(Object.entries(data.runs).filter(([siteId]) => siteId !== id))});
      $('#modal').close(); toast('期刊及关联记录已删除');
    } else if (kind === 'manage-site') $('#modal').close();
  } catch (error) { $('#form-error').textContent = error.message || String(error); }
});
document.addEventListener('toggle', event => {
  const details = event.target.closest?.('.log-group'); if (!details) return;
  if (details.open) openLogIds.add(details.dataset.paperId); else openLogIds.delete(details.dataset.paperId);
}, true);
document.addEventListener('input', event => {
  if (event.target.id !== 'search') return;
  const position = event.target.selectionStart;
  search = event.target.value; render(); $('#search').focus(); $('#search').setSelectionRange(position,position);
});
$('#import-file').addEventListener('change', async event => {
  const file = event.target.files?.[0]; if (!file) return;
  try { await importBackup(file); } catch (error) { toast(error.message || String(error)); }
  event.target.value = '';
});
chrome.storage.onChanged.addListener(() => { void load(); });
void load();
