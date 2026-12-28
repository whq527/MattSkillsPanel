// PROTOTYPE #02 v2 · 所有路径、结果与时间均为演示数据。无 Git、文件或面板写入。
// v2 相对 v1 的唯一目的：不再自造列表/详情结构，改为逐类名复刻真实面板
//   任务视图  ← client.js createCard / renderList / appendObjectGroups / renderPreview
//   Git 视图  ← client.js renderGitView / buildGitStatusBar / buildGitWorktreeOrBranchControl /
//               buildGitHistoryPane / renderGitHistoryListBody / renderGitHistoryDetailPane
// 样式直接引用 .github/extensions/matt-local-panel/styles.css。只有 .link-* 是新增叠加层。
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const variant = params.get('variant') || 'A';
const scenario = params.get('scenario') || 'multi';
const media = matchMedia('(max-width:800px)');
const narrow = () => media.matches;
const project = 'D:/git/ai/MattSkillsPanel';
const trees = { feature:'D:/git/wt/links/MattSkillsPanel', main:project };
const treeName = { feature:'feat/links', main:'main' };

// ---------- 模拟数据 ----------
const tasks = [
  ['alpha#08','恢复筛选后的阅读位置'],
  ['beta#08','保留切换前的选中项'],
  ['panel-nav#12','显示折叠组的搜索摘要'],
  ['search#11','计入已展开的已完成子票'],
  ['shell#11','优化窄栏返回入口']
];
const commits = [
  ['a371d92','修复筛选切换后列表跳到顶部'],
  ['b218a6c','保留当前卡片相对偏移'],
  ['bf34e1a','补齐折叠分组的命中摘要'],
  ['91ab073','调整窄栏操作顺序'],
  ['91ab073','恢复预览焦点']
];
const titles = ['更新列表导航','优化搜索框布局','整理只读预览','修正标题截断','调整分组计数','保留键盘焦点','更新卡片样式','同步工作树路径'];
for (let i = 0; i < 20; i++) {
  const name = titles[i % titles.length] + ' · ' + (i + 1);
  tasks.push(['panel#' + (20 + i), name]);
  commits.push([(0xf011302 - i * 1207).toString(16), name]);
}
const rows = {task:tasks, git:commits};
const files = ['client.js','list-scroll-anchor.mjs','card-filter.mjs','styles.css','git-view-state.mjs','docs-view-state.mjs','panel-service.mjs','index.html','scrollbar-metrics.mjs','card-search-state.mjs','project-tabs.mjs','group-order.mjs','markdown.mjs','tools.mjs'];
const TYPE = {
  prototype:{label:'原型票', tone:'warning', icon:'M3 3h7v7H3Z M6 6h7v7H6Z'},
  task:{label:'实施票', tone:'accent-line', icon:'M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z M5.5 8l2 2 3.5-3.5'},
  research:{label:'调研票', tone:'info-line', icon:'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9Z M10.5 10.5l3 3'},
  grilling:{label:'盘问票', tone:'danger', icon:'M3.5 2.5h9a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7.5L4.5 14v-2.5h-1a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z M6.5 5.5a1.5 1.5 0 1 1 2.2 1.4c-.4.3-.7.6-.7 1.1 M8 10h.01'}
};
const typeOf = i => ['prototype','task','research','grilling'][i % 4];
const statusOf = i => i < 5 ? 'done' : i % 3 === 0 ? 'open' : 'in-progress';
const toneOf = i => ({done:'tone-complete', 'in-progress':'tone-active', open:'tone-open'})[statusOf(i)];
const feat = i => tasks[i][0].split('#')[0];
const num = i => tasks[i][0].split('#')[1];
const taskPath = i => `.scratch/${feat(i)}/issues/${num(i).padStart(2,'0')}-….md`;
const sha = i => commits[i][0] + (i + 10).toString(16).padStart(2,'0') + '456cfb9f6f3120c465ae4d28c54b07e';

// ---------- 通用 ----------
const opposite = k => k === 'task' ? 'git' : 'task';
const noun = k => k === 'git' ? '提交' : '票据';
const view = k => k === 'git' ? 'Git' : '任务';
const key = (k,i) => k === 'git' ? sha(i).slice(0,7) : tasks[i][0];
const E = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const btn = (act,label,cls='') => `<button type="button" class="${cls}" data-act="${act}">${label}</button>`;
const icon = d => `<svg class="type-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
const HINT_SIM = '原型提示：真实窄栏的 Git 视图没有历史页，此处模拟「已打开的单次提交」，仅用来对照跳转与返回。';

const taskEl = $('workspace-view'), gitEl = $('git-view'), pageEl = $('link-page'), overlayEl = $('link-overlay');
const initial = params.get('from') === 'task' ? 'task' : 'git';
let origin = initial, tree = 'feature', selected = 0, page = 'source', target = null;
let status = '正在查找', message = '', timer, returnFocus = '', listOnly = false, wtOpen = false;
let excluded = false, query = scenario === 'hidden' ? '筛选' : '', fold = new Set();
let offsets = {}, saved = {}, jumpFrom = '', previousTree = '';

const isGit = () => origin === 'git';
const detailId = () => key(origin,selected);
const targetKind = () => opposite(origin);
const targetId = () => key(targetKind(),target);
const hidden = () => scenario === 'hidden';
const done = () => selected !== null && !['正在查找','已失效'].includes(status);
const candidates = () => selected === 0 && ['multi','ambiguous'].includes(scenario);
const destinationFilter = () => !hidden() ? '全部' : isGit() ? '仅未完成 · alpha 已折叠' : '历史搜索「同步」';
const hits = () => {
  if (!done() || ['empty','failed','ambiguous','outside'].includes(scenario) || selected > 4) return [];
  if (selected !== 0) return [0];
  return scenario === 'multi' ? [0,1,2] : scenario === 'partial' ? [0,1] : [0];
};
const unique = () => hits().length === 1 && !candidates();

function state() {
  const dest = target !== null;
  const where = page === 'source' ? view(origin) : variant === 'B' ? '关联抽屉' : variant === 'C' ? '关联浏览' : view(targetKind());
  parent.postMessage({
    hint: where + ' · ' + (dest ? targetId() : selected === null ? '未选择' : detailId()) + '  /  ' + status,
    state: {
      方案:variant, 场景:scenario, 视图:where, 栏宽:innerWidth, 项目:project, 观测:trees[tree],
      来源:{视图:view(origin), 选择:selected === null ? null : detailId(), 搜索:query, 筛选:excluded ? '仅未完成' : '全部', 折叠分组:[...fold], 窄栏仅列表:listOnly},
      查找:status, 可直达目标:hits().map(i => key(targetKind(),i)), 歧义:done() && candidates() && selected === 0,
      当前页:page, 目标:dest ? (isGit() ? targetId() : sha(target)) : null,
      目标列表原设置:destinationFilter(), 临时显示:hidden() && dest,
      来源滚动位置:saved, 当前滚动位置:offsets, 返回焦点:returnFocus, 已作废工作树:previousTree, 提示:message
    }
  },'*');
}
function remember() {
  for (const el of document.querySelectorAll('[data-scroll]')) {
    if (el.clientHeight && !el.closest('[hidden]')) offsets[el.dataset.scroll] = Math.round(el.scrollTop);
  }
  offsets.win = Math.round(scrollY);
}
function loadLinks() {
  clearTimeout(timer);
  status = '正在查找';
  render();
  timer = setTimeout(() => {
    status = selected > 4 ? '已查完 · 未发现关联' : ({
      empty:'已查完 · 未发现关联', failed:'查找失败', partial:'结果可能不完整',
      outside:'引用不可用', ambiguous:selected === 0 ? '引用有歧义' : '已查完 · 未发现关联'
    }[scenario] || '已查完');
    remember();
    render();
  }, scenario === 'slow' ? 6000 : 380);
}

// ---------- 关联入口（新增叠加层） ----------
function relationRow(i, note, ambiguous = false) {
  const k = targetKind();
  const text = `<span><code>${key(k,i)}</code> ${E(rows[k][i][1])}<small>${note}</small></span>`;
  return btn('go-' + i, text + '<b>' + (ambiguous ? '选择' : '打开') + ' ›</b>', 'secondary-button link-ref' + (i === target ? ' current' : ''));
}
const warn = text => `<p class="link-warn" role="status">${text}</p>`;
function relations() {
  const title = '关联' + noun(targetKind());
  const scope = isGit() ? '范围：当前项目 .scratch' : '范围：观测工作树 ' + treeName[tree];
  let body = '';
  if (status === '正在查找') body = '正在查找…';
  else if (status === '已查完 · 未发现关联') body = status;
  else if (scenario === 'failed') body = isGit() ? '部分票据无法读取，结果可能不完整。' : '历史查询超时，结果可能不完整。';
  else if (scenario === 'outside') body = isGit() ? 'other/repo#08 属于其他仓库，只查当前项目。' : '提交 93ade17 在当前仓库无法解析。';
  else {
    const notes = isGit() ? ['提交正文、尾注 · alpha#08 / alpha#8','提交正文 · beta#08','反查票据评论 · a371d92'] :
      ['票据正文、评论 · a371d92','票据评论 · b218a6c','反查提交尾注 · alpha#08'];
    if (scenario === 'partial') body += warn(`${isGit() ? '部分票据不可读' : '已达 5000 条历史上限'}，结果可能不完整。保留已找到的关联。`);
    body += hits().map(i => relationRow(i, selected ? '来自关联记录' : notes[i])).join('');
    if (candidates() && selected === 0) {
      body += warn(isGit() ? '#11 在多个目录存在，请选择票据。' : '短 SHA 91ab073 对应多个提交，请核对后选择。');
      body += [3,4].map(i => relationRow(i, isGit() ? '仅凭票号无法确定目录' : sha(i), true)).join('');
    }
  }
  return `<section class="link-panel" aria-label="${title}"><div class="link-head"><b>${title}</b><span class="link-scope">${scope}</span>${btn('refresh','↻ 重查','secondary-button link-small')}</div><div aria-live="polite">${body}</div></section>`;
}
function entry() {
  if (variant === 'A') return relations();
  const label = unique() ? '打开 ' + key(targetKind(),hits()[0]) :
    variant === 'C' ? '浏览关联' + noun(targetKind()) : '预览关联' + noun(targetKind());
  const tip = status === '已查完' ? '按引用定位' : status;
  return `<div class="link-launch"><span>${tip}</span>${btn('launch',label + '　↗','')}</div>`;
}
function backBar() {
  return `<div class="link-back">${btn('back','← 返回 ' + detailId(),'secondary-button')}
    <span>${page === 'error' ? '无法打开' : page === 'choose' ? '选择关联目标' : '来自' + noun(origin)}</span></div>`;
}
function hiddenNote() {
  if (!hidden() || page !== 'target') return '';
  return warn(`${isGit() ? '原列表只看未完成，alpha 组已折叠。' : '原历史搜索「同步」未命中这次提交。'}${variant === 'A' ? '仅本次显示目标。' : '单独预览目标。'}原筛选保持不变。`);
}
function notice(kind) {
  if (!message) return '';
  return kind === 'git'
    ? `<div class="gx-notice" role="status"><span>${E(message)}</span>${btn('dismiss','×','gx-b gx-x')}</div>`
    : `<div class="link-note" role="status"><span>${E(message)}</span>${btn('dismiss','×','secondary-button link-small')}</div>`;
}

// ---------- 任务视图（复刻 createCard / renderList / renderPreview） ----------
const matches = (k,i) => (key(k,i) + ' ' + rows[k][i][1]).toLowerCase().includes(query.toLowerCase());
function taskCard(i, { button, active }) {
  const t = TYPE[typeOf(i)];
  const inner = `<span class="card-top-row"><span class="card-badges"><span class="number-chip">#${num(i)}</span>
    <span class="type-chip type-tone-${t.tone}" role="img" title="${t.label}" aria-label="${t.label}">${icon(t.icon)}<span>${t.label}</span></span>
    <span class="recognition-chip">已识别</span><span class="status-chip ${toneOf(i)}">Status：${statusOf(i)}</span></span></span>
    <span class="card-main"><span class="card-title">${E(tasks[i][1])}</span><code class="card-path">${taskPath(i)}</code></span>`;
  const el = button
    ? `<button type="button" class="object-card child-card" data-object-id="${i}" data-act="pick-${i}" aria-pressed="${active}">${inner}</button>`
    : `<div class="object-card child-card" data-object-id="${i}" aria-pressed="${active}">${inner}</div>`;
  return `<article class="object-entry child-entry">${el}</article>`;
}
function taskList(temporary) {
  const active = temporary ? target : selected;
  const ids = tasks.map((_,i) => i).filter(i => temporary
    ? i === target || !hidden() || i >= 5
    : (!excluded || i >= 5) && matches('task',i));
  const feats = [...new Set(ids.map(feat))];
  const groups = feats.map((f,gi) => {
    const mine = ids.filter(i => feat(i) === f);
    const collapsed = !temporary && fold.has(f);
    const action = temporary ? '' : `<div class="object-group-heading-actions">${btn('fold-' + f, collapsed ? '展开子票' : '收起子票','collapse-button').replace('<button ','<button aria-expanded="' + !collapsed + '" ')}</div>`;
    return `<section class="object-group${gi % 2 ? ' object-group--alternate' : ''}" data-group-key="${E(f)}">
      <div class="object-group-heading"><h3>${E(f)}</h3><p>${mine.length} 张目录内票据</p>${action}</div>
      <div class="child-list" ${collapsed ? 'hidden' : ''}>${mine.map(i => taskCard(i,{button:!temporary, active:active === i})).join('')}</div></section>`;
  }).join('');
  const search = temporary
    ? `<p class="link-hidden-note"><b>临时定位 · 票据</b>　原列表设置：${destinationFilter()}</p>`
    : `<form class="card-search" role="search" onsubmit="return false"><div class="card-search-modes" role="group" aria-label="检索模式">
        <button type="button" class="card-search-mode" aria-pressed="true">筛选</button><button type="button" class="card-search-mode" aria-pressed="false" disabled>搜索</button></div>
        <input type="search" id="search" class="card-search-input" autocomplete="off" spellcheck="false" value="${E(query)}" placeholder="检索票号或标题" aria-label="检索词：筛选模式匹配票号或标题">
        <button type="button" class="card-search-clear" data-act="clear-search" ${query ? '' : 'hidden'}>移除</button></form>`;
  const filters = temporary ? '' : `<div id="card-filter-controls" class="card-filter-controls" role="group" aria-label="卡片筛选">
      <div class="card-filter-group" role="group" aria-label="状态筛选"><span class="filter-group-label">状态</span>
      <button type="button" class="filter-chip" data-act="filter-unfinished" aria-pressed="${excluded}">未完成</button>
      <button type="button" class="filter-chip" data-act="filter-all" aria-pressed="${!excluded}">全部</button></div></div>`;
  return `<section class="list-panel" aria-labelledby="list-heading"><div class="panel-heading">
    <div class="list-heading-row"><h2 id="list-heading">${temporary ? '目标所在列表' : '本地对象'}</h2><p id="list-summary">显示 ${ids.length} / 共 ${tasks.length} 张卡片</p></div>${search}</div>
    ${filters}<div class="list-scroll" data-scroll="${temporary ? 'destList' : 'list'}" tabindex="-1"><div class="object-list" tabindex="-1">${groups || '<p class="empty-note">当前筛选没有匹配的卡片。</p>'}</div></div></section>`;
}
function taskPreview(i, { source, withList }) {
  const t = TYPE[typeOf(i)];
  const meta = `<dl class="preview-meta"><dt>类型</dt><dd><span class="preview-type type-tone-${t.tone}">${icon(t.icon)}<span class="preview-type-name">${t.label}</span></span></dd>
    <dt>识别状态</dt><dd>已识别</dd><dt>Status</dt><dd>${statusOf(i)}</dd><dt>Label</dt><dd>${i % 2 ? 'enhancement' : '未记录'}</dd></dl>`;
  const body = `<div class="markdown-body"><h2>目标</h2><p>${E(tasks[i][1])}，使用户能在切换视图后继续阅读。</p>
    <h2>实施记录</h2><p>记录选中票据和首个可见条目的相对偏移。重新渲染时先定位原卡片，再恢复偏移。</p>
    <h2>复核场景</h2><p>在列表中段选中一张票，打开预览，滚动正文后再返回。检查原卡片与预览位置。</p>
    <h2>验收</h2><ul><li>返回后列表滚动位置不变。</li><li>搜索词与筛选保持。</li><li>折叠状态保持。</li></ul>
    <h2>备注</h2><p>演示正文，用来产生足够高度以便核对滚动位置。</p><p>演示正文，用来产生足够高度以便核对滚动位置。</p><p>演示正文，用来产生足够高度以便核对滚动位置。</p></div>`;
  return `<section class="preview-panel" aria-labelledby="preview-heading"><div class="panel-heading preview-panel-heading"><div class="preview-panel-toolbar">
    <div class="preview-heading-copy"><h2 id="preview-heading" tabindex="-1">Markdown 预览</h2><p>安全的只读 Markdown 呈现；HTML 不执行。</p></div>
    ${withList && narrow() ? btn('list','返回列表','secondary-button').replace('<button ','<button id="return-to-list" ') : ''}</div></div>
    <div class="preview-content" data-scroll="${source ? 'detail' : 'target'}" aria-live="polite">
    <h3 class="preview-title">${E(tasks[i][1])}</h3><code class="card-path">${taskPath(i)}</code>${meta}${source ? entry() : ''}${body}</div></section>`;
}
function taskPage({ temporary, source, top = '' }) {
  const idx = temporary ? target : selected;
  const previewing = narrow() && (temporary || (idx !== null && !listOnly));
  const preview = idx === null
    ? `<section class="preview-panel"><div class="preview-content"><p class="empty-note">选择一张卡片以只读读取并预览对应文件。</p></div></section>`
    : taskPreview(idx, { source, withList:true });
  return `${top}${notice('task')}<div class="columns${previewing ? ' preview-view' : ''}">${taskList(temporary)}${preview}</div>`;
}

// ---------- Git 视图（复刻 renderGitView / 历史页） ----------
function gitBar() {
  const n = narrow();
  const other = tree !== 'main';
  const items = ['feature','main'].map(id => `<div class="gx-wtitem${tree === id ? ' is-obs' : ''}"><button type="button" class="gx-b gx-wtmain" role="menuitem" data-act="wt-${id}" title="${trees[id]}">
      <span class="gx-wtl1"><span class="gx-wtbr">${treeName[id]}</span>${id === 'main' ? '<span class="gx-tag gx-tag-cur">当前项目</span>' : ''}${tree === id ? '<span class="gx-tag gx-tag-obs">观测中</span>' : ''}</span>
      <span class="gx-wtl2"><bdi dir="ltr">${trees[id]}</bdi></span></button></div>`).join('');
  const pop = wtOpen ? `<div class="gx-pop gx-pop-left" role="menu" aria-label="选择观测工作树"><div class="gx-pop-head"><span class="gx-pop-title">观测工作树（2）</span></div>${items}</div>` : '';
  const wt = `<div class="gx-a-wt gx-d-wt${other ? ' is-other' : ''}"><button type="button" class="gx-b gx-a-wtbtn gx-d-wtbtn" data-act="wt-toggle" aria-haspopup="menu" aria-expanded="${wtOpen}" title="点击切换观测工作树（当前：${trees[tree]}）">
      <span aria-hidden="true">◫</span><span class="gx-wtname">${treeName[tree]}</span>${other ? '<span class="gx-tag gx-tag-obs">观测中</span>' : ''}<span class="gx-wtcnt">2</span><span aria-hidden="true">▾</span></button>${pop}</div>`;
  const tabs = n ? '' : `<nav class="gx-b-tabs gx-d-tabs" role="tablist" aria-label="Git 二级视图">
    <button type="button" class="gx-b gx-subtab" role="tab" aria-selected="false">未提交<span class="gx-subcnt">0</span></button>
    <button type="button" class="gx-b gx-subtab" role="tab" aria-selected="true">历史</button></nav>`;
  return `<header class="gx-a-bar gx-d-bar" aria-label="Git 仓库状态栏"><div class="gx-slot-left">${wt}</div><span class="gx-sum gx-sum-clean">工作区干净</span>${tabs}</header>`;
}
function gitFiles(i) {
  return files.slice(0, 6 + (i % 9)).map((f,j) => `<div class="gx-row gx-row-B" role="option" tabindex="0" aria-selected="false">
    <span class="gx-st gx-st-${j ? 'M' : 'A'}" title="${j ? '已修改' : '新增'}">${j ? 'M' : 'A'}</span>
    <span class="gx-rowtxt"><span class="gx-l1"><span class="gx-nm" title="${f}">${f}</span><bdi class="gx-dir"><bdi dir="ltr">.github/extensions/matt-local-panel</bdi></bdi></span></span>
    <span class="gx-fstat"><b class="gx-sa">+${12 + j * 3}</b><b class="gx-sd">-${j * 2}</b></span></div>`).join('');
}
function gitDetail(i, source) {
  const strip = `<div class="gx-csum gx-csum-B"><button type="button" class="gx-b gx-chash" title="复制 7 位短 hash">${key('git',i)}</button>
    <span class="gx-csubj" title="${E(commits[i][1])}">${E(commits[i][1])}</span><span class="gx-cmeta" title="${sha(i)}">Wang · ${i + 1} 天前</span></div>`;
  const list = `<div class="gx-cfiles" data-scroll="${source ? 'detail' : 'target'}"><div class="gx-cfiles-list" role="listbox" aria-label="提交变更文件">${gitFiles(i)}</div></div>`;
  const diff = `<div class="gx-cdiff"><pre class="link-diff">@@ -2790,3 +2790,4 @@\n  function renderListAtAnchor(anchor) {\n<span>+   restoreListScrollAnchor(anchor);</span>\n  }</pre></div>`;
  const split = narrow() ? list : `<div class="gx-csplit gx-d-csplit">${list}<div class="gx-split gx-split-v" role="separator" aria-orientation="vertical" aria-label="调整变更文件与 Diff 预览宽度"></div>${diff}</div>`;
  return strip + (source ? entry() : '') + split;
}
function gitHist(temporary, source) {
  const idx = temporary ? target : selected;
  const ids = commits.map((_,i) => i).filter(i => temporary
    ? i === target || !hidden() || commits[i][1].includes('同步')
    : matches('git',i));
  const rowsHtml = ids.map(i => `<div class="gx-crow gx-crow-B${idx === i ? ' is-sel' : ''}" role="option" aria-selected="${idx === i}" tabindex="0" ${temporary ? '' : `data-act="pick-${i}"`}>
    <code class="gx-hash">${key('git',i)}</code><span class="gx-subj" title="${E(commits[i][1])}">${E(commits[i][1])}</span><span class="gx-refs"></span>
    <span class="gx-auth">Wang</span><time class="gx-time">${i + 1} 天前</time></div>`).join('');
  const top = temporary
    ? `<p class="link-hidden-note"><b>临时定位 · 提交</b>　原列表设置：${destinationFilter()}</p>`
    : `<input type="search" id="search" value="${E(query)}" autocomplete="off" spellcheck="false" placeholder="过滤提交：说明 / 作者 / hash 前缀" aria-label="过滤历史提交"><button type="button" class="gx-b gx-clear" data-act="clear-search" ${query ? '' : 'hidden'}>清空</button>`;
  const bottom = idx === null ? '<div class="gx-empty"><b>请重新选择提交</b></div>' : gitDetail(idx, source);
  return `<div class="gx-hist gx-b-hist gx-d-hist"><div class="gx-htop gx-b-htop gx-d-htop"><div class="gx-filter">${top}</div>
    <div class="gx-pscroll" data-scroll="${temporary ? 'destList' : 'list'}"><div><div class="gx-clist" role="listbox" aria-label="历史提交">${rowsHtml || '<div class="gx-empty"><b>没有匹配的提交</b></div>'}</div>
    <div class="gx-more"><span class="gx-morenote">已显示全部提交（共 ${ids.length} 条）</span></div></div></div></div>
    <div class="gx-split gx-split-h" role="separator" aria-orientation="horizontal" aria-label="调整提交列表与提交详情高度"></div>
    <div class="gx-hbot">${bottom}</div></div>`;
}
function gitPage({ temporary, source, top = '' }) {
  const idx = temporary ? target : selected;
  const n = narrow();
  let main;
  if (n) {
    main = idx === null
      ? '<div class="gx-empty gx-empty-ok"><b>工作区干净</b><span>未打开提交。请在宽栏重新选择提交，或从票据打开关联提交。</span></div>'
      : `<section class="gx-b-panel"><div class="gx-hbot">${gitDetail(idx, source)}</div></section><p class="gx-hint link-sim">${HINT_SIM}</p>`;
  } else main = gitHist(temporary, source);
  return `${top}<div class="gx gx-v-D ${n ? 'is-narrow' : 'is-wide'}" aria-label="Git 视图">${notice('git')}${gitBar()}<div class="gx-main">${main}</div></div>`;
}

// ---------- 页面编排 ----------
const sourceView = () => isGit() ? gitPage({temporary:false, source:true}) : taskPage({temporary:false, source:true});
function soloTarget() {
  const k = targetKind();
  return k === 'git'
    ? `<div class="link-solo gx gx-v-D ${narrow() ? 'is-narrow' : 'is-wide'}"><div class="gx-hbot">${gitDetail(target,false)}</div></div>`
    : `<div class="link-solo">${taskPreview(target,{source:false, withList:false})}</div>`;
}
function destination() {
  if (page === 'choose') return variant === 'C' ? `<div class="link-blank">请选择要查看的${noun(targetKind())}</div>` : relations();
  if (page === 'error') return `<div class="link-blank"><h2>${jumpFrom} 已失效</h2><p>${isGit() ?
    '原目录中找不到这张票，可能已移动或删除。不会按同名或同号跳转。' :
    '当前观测工作树已无法解析这次提交。不会替换成其他提交。'}</p>${btn('back','返回 ' + detailId(),'secondary-button')}</div>`;
  return hiddenNote() + soloTarget();
}
function gitRelatedBrowse() {
  const ids = [...hits(), ...(candidates() && selected === 0 ? [3,4] : [])];
  const rowsHtml = ids.map(i => `<div class="gx-crow gx-crow-B${target === i ? ' is-sel' : ''}" role="option" aria-selected="${target === i}" tabindex="0" data-act="go-${i}">
    <code class="gx-hash">${key('git',i)}</code><span class="gx-subj" title="${E(commits[i][1])}">${E(commits[i][1])}</span>
    <span class="gx-refs">${i >= 3 && candidates() ? '<span class="gx-tag gx-tag-lock" title="短 SHA 对应多个提交">同短 SHA</span>' : ''}</span>
    <span class="gx-auth">Wang</span><time class="gx-time">${i + 1} 天前</time></div>`).join('');
  const notes = (scenario === 'partial' ? warn('已达 5000 条历史上限，结果可能不完整。保留已找到的关联。') : '')
    + (candidates() && selected === 0 ? warn('短 SHA 91ab073 对应多个提交，请核对后选择。') : '');
  const head = `<div class="gx-filter link-gx-head"><span class="link-hidden-note"><b>关联提交</b>　来源 <code>${detailId()}</code> ${E(rows[origin][selected][1])}　范围：观测工作树 ${treeName[tree]}</span>${btn('refresh','↻ 重查','secondary-button link-small')}</div>`;
  const list = ids.length
    ? `${notes}<div class="gx-clist" role="listbox" aria-label="关联提交">${rowsHtml}</div><div class="gx-more"><span class="gx-morenote">共 ${ids.length} 个关联提交，点击查看变更</span></div>`
    : relations();
  const placeholder = '<div class="gx-empty"><b>点击上方提交查看变更</b><span>文件清单与 Diff 会显示在这里。</span></div>';
  const bottom = page === 'error'
    ? destination()
    : target === null ? placeholder : gitDetail(target, false);
  const n = narrow();
  const body = n
    ? `<section class="gx-b-panel">${head}<div data-scroll="rail">${list}</div><div class="gx-hbot">${bottom}</div></section><p class="gx-hint link-sim">${HINT_SIM}</p>`
    : `<div class="gx-hist gx-b-hist gx-d-hist"><div class="gx-htop gx-b-htop gx-d-htop">${head}<div class="gx-pscroll" data-scroll="rail">${list}</div></div>
       <div class="gx-split gx-split-h" role="separator" aria-orientation="horizontal" aria-label="调整提交列表与提交详情高度"></div><div class="gx-hbot">${bottom}</div></div>`;
  return `<div class="gx gx-v-D ${n ? 'is-narrow' : 'is-wide'}" aria-label="关联提交浏览"><div class="gx-main">${body}</div></div>`;
}
function layout() {
  if (page === 'source') return { main:origin, html:sourceView(), overlay:'' };
  if (variant === 'A') {
    if (page === 'target') {
      const top = backBar() + hiddenNote();
      return { main:targetKind(), html:targetKind() === 'git' ? gitPage({temporary:true, source:false, top}) : taskPage({temporary:true, source:false, top}), overlay:'' };
    }
    return { main:'page', html:backBar() + notice('task') + `<div class="link-solo link-solo-plain">${destination()}</div>`, overlay:'' };
  }
  if (variant === 'B') {
    const another = page === 'target' && !unique() ? btn('choose','‹ 重新选择','secondary-button link-small') : '';
    return { main:origin, html:sourceView(), overlay:`<div class="link-scrim" data-act="back"></div>
      <aside class="link-drawer" role="dialog" aria-modal="true" aria-label="关联抽屉">${backBar()}${another}${destination()}</aside>` };
  }
  // 方案 C · 票据 → 提交：参照真实 Git 历史页，上半部列出关联提交，点选后下半部显示文件清单与 Diff。
  if (targetKind() === 'git') return { main:'page', html:backBar() + gitRelatedBrowse(), overlay:'' };
  const rail = `<div class="link-rail" data-scroll="rail"><b>来源　${detailId()}</b><div>${E(rows[origin][selected][1])}</div>${relations()}</div>`;
  return { main:'page', html:backBar() + `<div class="link-browse">${rail}${narrow() && page === 'choose' ? '' : destination()}</div>`, overlay:'' };
}
function render(focus = '') {
  const oldFocus = document.activeElement?.dataset?.act;
  const searching = document.activeElement?.id === 'search';
  const l = layout();
  const hosts = { task:taskEl, git:gitEl, page:pageEl };
  for (const [name, el] of Object.entries(hosts)) {
    el.hidden = name !== l.main;
    el.innerHTML = name === l.main ? l.html : '';
    el.inert = name === l.main && !!l.overlay;
  }
  overlayEl.hidden = !l.overlay;
  overlayEl.innerHTML = l.overlay;
  document.querySelector('.toolbar').inert = !!l.overlay;
  const shown = page === 'target' && variant === 'A' ? targetKind() : origin;
  $('tab-tasks').setAttribute('aria-selected', shown === 'task');
  $('tab-git').setAttribute('aria-selected', shown === 'git');
  for (const el of document.querySelectorAll('[data-scroll]')) el.scrollTop = offsets[el.dataset.scroll] || 0;
  scrollTo(0, offsets.win || 0);
  if (focus === 'search' || (!focus && searching)) $('search')?.focus({preventScroll:true});
  else {
    const button = [...document.querySelectorAll('[data-act]')].find(el => el.dataset.act === (focus || oldFocus) && !el.closest('[inert]'));
    button?.focus({preventScroll:true});
  }
  remember();
  state();
}

// ---------- 行为 ----------
function openTarget(i) {
  if (scenario === 'missing') {
    jumpFrom = key(targetKind(),i);
    target = null;
    page = 'error';
  } else {
    target = i;
    page = 'target';
  }
  offsets.target = 0;
  offsets.win = 0;
  render('back');
  document.querySelector('[data-scroll="destList"] [aria-pressed="true"], [data-scroll="destList"] .is-sel')?.scrollIntoView({block:'nearest'});
}
function back() {
  page = 'source';
  target = null;
  offsets = {...saved};
  saved = {};
  render(returnFocus);
}
function changeTree(next, fallback = false) {
  wtOpen = false;
  if (tree === next) {
    message = '已在主工作树，未发生回退。';
    render();
    return;
  }
  remember();
  previousTree = trees[tree];
  tree = next;
  clearTimeout(timer);
  message = (fallback ? '关联工作树已失效，已回退到 main。' : '观测工作树已切换。') + '旧提交和关联已作废。';
  const keepTicket = isGit() && page === 'target';
  if (page !== 'source') offsets = {...saved};
  if (keepTicket) {
    origin = 'task';
    selected = target;
    query = '';
    excluded = listOnly = false;
    fold = new Set();
    offsets = {detail:document.querySelector('[data-scroll="target"]')?.scrollTop || 0};
    message += '保留当前票据，原提交不可返回。';
  } else if (isGit()) {
    selected = null;
    status = '已失效';
    offsets = {};
    message += '请在新工作树重新选择。';
  } else message += '已保留原票据，请重新选择关联。';
  page = 'source';
  target = null;
  saved = {};
  returnFocus = '';
  if (selected !== null) loadLinks();
  else render();
}
function switchView(k) {
  if (page !== 'source') { back(); if (k === origin) return; }
  if (k === origin) return;
  clearTimeout(timer);
  origin = k;
  selected = k === 'git' && narrow() ? null : 0;
  offsets = {};
  excluded = listOnly = wtOpen = false;
  fold = new Set();
  query = message = '';
  status = '未选择';
  if (selected !== null) loadLinks();
  else render();
}
function refresh() {
  remember();
  if (page !== 'source') back();
  message = '';
  if (selected !== null) loadLinks();
  else render();
}
function clearSelection() {
  clearTimeout(timer);
  selected = null;
  status = '未选择';
}
document.addEventListener('click', e => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) { if (wtOpen && !e.target.closest('.gx-a-wt')) { wtOpen = false; render(); } return; }
  remember();
  if (act === 'back') return back();
  if (act === 'refresh') return refresh();
  if (act === 'dismiss') { message = ''; return render(); }
  if (act === 'wt-toggle') { wtOpen = !wtOpen; return render('wt-toggle'); }
  if (act.startsWith('wt-')) return changeTree(act.slice(3));
  if (act === 'choose') { target = null; page = 'choose'; return render('back'); }
  if (act === 'launch' || act.startsWith('go-')) {
    if (page === 'source') { saved = {...offsets}; returnFocus = act; }
    if (act === 'launch' && !unique()) { page = 'choose'; return render('back'); }
    return openTarget(act === 'launch' ? hits()[0] : Number(act.slice(3)));
  }
  if (act.startsWith('pick-')) {
    selected = Number(act.slice(5));
    offsets.detail = 0;
    offsets.win = 0;
    listOnly = false;
    message = '';
    return loadLinks();
  }
  if (act === 'list') { listOnly = true; offsets.win = 0; }
  if (act.startsWith('fold-')) {
    const f = act.slice(5);
    fold.has(f) ? fold.delete(f) : fold.add(f);
  }
  if (act === 'clear-search') { query = ''; offsets.list = 0; return render('search'); }
  if (act === 'filter-all') excluded = false;
  if (act === 'filter-unfinished') {
    excluded = true;
    if (selected !== null && origin === 'task' && selected < 5) clearSelection();
  }
  render();
});
document.addEventListener('input', e => {
  if (e.target.id !== 'search') return;
  const caret = e.target.selectionStart;
  query = e.target.value;
  if (selected !== null && !matches(origin,selected)) clearSelection();
  offsets.list = 0;
  render('search');
  $('search')?.setSelectionRange(caret,caret);
});
addEventListener('scroll', () => { remember(); state(); }, true);
for (const b of document.querySelectorAll('.toolbar button:not(#refresh-workspace):not(.primary-tab)')) b.disabled = true;
$('tab-docs').disabled = true;
$('refresh-workspace').onclick = refresh;
$('tab-git').onclick = () => switchView('git');
$('tab-tasks').onclick = () => switchView('task');
onmessage = e => { if (e.source === parent && e.data === 'fallback') changeTree('main',true); };
onkeydown = e => {
  if (e.key === 'Escape' && wtOpen) { wtOpen = false; return render(); }
  if (e.key === 'Escape' && page !== 'source') return back();
  if (e.target.closest('input,textarea,select,[contenteditable]')) return;
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="option"][data-act]')) {
    e.preventDefault();
    return e.target.click();
  }
  if (['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault();
    parent.postMessage({step:e.key === 'ArrowLeft' ? -1 : 1},'*');
  }
};
media.onchange = () => { remember(); render(); };
onresize = state;
loadLinks();
