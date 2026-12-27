// PROTOTYPE #02 v1 · 所有路径、结果与时间均为演示数据。无 Git、文件或面板写入。
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const variant = params.get('variant') || 'A';
const scenario = params.get('scenario') || 'multi';
const media = matchMedia('(max-width:800px)');
const project = 'D:/git/ai/MattSkillsPanel';
const trees = { feature:'D:/git/wt/links/MattSkillsPanel', main:project };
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
const opposite = k => k === 'task' ? 'git' : 'task';
const noun = k => k === 'git' ? '提交' : '票据';
const view = k => k === 'git' ? 'Git' : '任务';
const sha = i => commits[i][0] + (i + 10).toString(16).padStart(2,'0') + '456cfb9f6f3120c465ae4d28c54b07e';
const key = (k,i) => k === 'git' ? sha(i).slice(0,9) : tasks[i][0];
const escapeText = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const btn = (act,label,cls='') => `<button class="${cls}" data-act="${act}">${label}</button>`;
const initial = params.get('from') === 'task' ? 'task' : 'git';
let origin = initial, tree = 'feature', selected = 0, page = 'source', target = null;
let status = '正在查找', message = '', timer, returnFocus = '', listOnly = false;
let excluded = false, query = scenario === 'hidden' ? '筛选' : '', folded = false;
let offsets = {}, saved = {}, jumpFrom = '', previousTree = '';
const work = $('workspace');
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
      来源:{视图:view(origin), 选择:selected === null ? null : detailId(), 搜索:query, 筛选:excluded ? '仅未完成' : '全部', 分组:folded ? '折叠' : '展开', 窄栏列表:listOnly},
      查找:status, 可直达目标:hits().map(i => key(targetKind(),i)), 歧义:done() && candidates() && selected === 0,
      当前页:page, 目标:dest ? (isGit() ? targetId() : sha(target)) : null,
      目标列表原设置:destinationFilter(), 临时显示:hidden() && dest,
      来源滚动位置:saved, 当前滚动位置:offsets, 返回焦点:returnFocus, 已作废工作树:previousTree, 提示:message
    }
  },'*');
}
function remember() {
  for (const el of work.querySelectorAll('[data-scroll]')) {
    if (el.clientHeight) offsets[el.dataset.scroll] = Math.round(el.scrollTop);
  }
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
function context() {
  $('context').innerHTML = `<label>观测 <select id="tree" aria-label="切换观测工作树">
    <option value="feature" ${tree === 'feature' ? 'selected':''}>feat/links</option>
    <option value="main" ${tree === 'main' ? 'selected':''}>main</option></select></label>
    <div><span>Git　</span>${trees[tree]}${tree !== 'main' ? '<br><span>票据 </span>' + project : ' · 当前项目'}</div>`;
  $('tree').onchange = e => changeTree(e.target.value);
  $('message').textContent = message;
  for (const k of ['task','git']) {
    const tab = $(k === 'task' ? 'tab-tasks' : 'tab-git');
    tab.setAttribute('aria-selected', (page === 'target' && variant === 'A' ? targetKind() : origin) === k);
  }
}
function relationRow(i, note, ambiguous = false) {
  const k = targetKind();
  const text = `<span><code>${key(k,i)}</code> ${rows[k][i][1]}<small>${note}</small></span>`;
  return btn('go-' + i, text + '<b>' + (ambiguous ? '选择' : '打开') + ' ›</b>', 'ref' + (i === target ? ' current' : ''));
}
function relations() {
  const title = '关联' + noun(targetKind());
  let body = '';
  if (status === '正在查找') body = '正在查找…';
  else if (status === '已查完 · 未发现关联') body = status;
  else if (scenario === 'failed') body = isGit() ? '部分票据无法读取，结果可能不完整。' : '历史查询超时，结果可能不完整。';
  else if (scenario === 'outside') body = isGit() ? 'other/repo#08 属于其他仓库，只查当前项目。' : '提交 93ade17 在当前仓库无法解析。';
  else {
    const notes = isGit() ? ['提交正文、尾注 · alpha#08 / alpha#8','提交正文 · beta#08','反查票据评论 · a371d92'] :
      ['票据正文、评论 · a371d92','票据评论 · b218a6c','反查提交尾注 · alpha#08'];
    if (scenario === 'partial') body += `<p class="warn">${isGit() ? '部分票据不可读' : '已达 5000 条历史上限'}，结果可能不完整。保留已找到的关联。</p>`;
    body += hits().map(i => relationRow(i, selected ? '来自关联记录' : notes[i])).join('');
    if (candidates() && selected === 0) {
      body += `<p class="warn">${isGit() ? '#11 在多个目录存在，请选择票据。' : '短 SHA 91ab073 对应多个提交，请核对后选择。'}</p>`;
      body += [3,4].map(i => relationRow(i, isGit() ? '仅凭票号无法确定目录' : sha(i), true)).join('');
    }
  }
  return `<section class="relations"><div class="row"><b>${title}</b>${btn('refresh','↻ 重查','quiet')}</div><div aria-live="polite">${body}</div></section>`;
}
function entry() {
  if (variant === 'A') return relations();
  const label = unique() ? '打开 ' + key(targetKind(),hits()[0]) :
    variant === 'C' ? '浏览关联' + noun(targetKind()) : '预览关联' + noun(targetKind());
  const tip = status === '已查完' ? '按引用定位' : status;
  return `<div class="launch"><span>${tip}</span>${btn('launch',label + '　↗','primary')}</div>`;
}
function article(k, i, source) {
  const git = k === 'git';
  const [id,title] = rows[k][i];
  const top = `<div class="caption">${git ? '提交详情 · ' + trees[tree] : '票据预览 · ' + project}</div>
    <h2><code>${key(k,i)}</code>　${title}</h2>
    <div class="meta">${git ? 'Wang　·　12 月 ' + (27 - i) + ' 日　·　' + sha(i) :
    '.scratch/' + id.replace('#','/issues/') + '…md　·　' + (i < 5 ? '已完成':'进行中')}</div>`;
  const content = git ? `<h3>变更文件　2</h3>
    <div class="files"><span>M　client.js</span><span>A　list-scroll-anchor.mjs</span></div>
    ${media.matches ? '<p>宽屏可查看历史列表和 Diff。</p>' :
      '<pre class="diff">@@ -2790,3 +2790,4 @@\n  function renderListAtAnchor(anchor) {\n<span>+   restoreListScrollAnchor(anchor);</span>\n  }</pre>'}` :
    `<h3>目标</h3><p>${title}，使用户能在切换视图后继续阅读。</p>
    <h3>实施记录</h3><p>记录选中票据和首个可见条目的相对偏移。重新渲染时先定位原卡片，再恢复偏移。</p>
    <h3>复核场景</h3><p>在列表中段选中一张票，打开预览，滚动正文后再返回。检查原卡片与预览位置。</p>`;
  return `<article data-scroll="${source ? 'detail' : 'target'}">${top}${source ? entry() : ''}${content}</article>`;
}
function list(k, temporary = false) {
  const git = k === 'git', active = temporary ? target : selected;
  const ids = rows[k].map((_,i) => i).filter(i => {
    if (temporary) return i === target || !hidden() || (git ? commits[i][1].includes('同步') : i >= 5);
    return (!excluded || i >= 5) && matches(k,i);
  });
  const controls = temporary ? `<strong>临时定位 · ${noun(k)}</strong><small>${destinationFilter()}</small>` :
    `<input id="search" value="${escapeText(query)}" placeholder="${git ? '筛选提交或短 SHA' : '搜索票据'}" aria-label="筛选列表">
    ${git ? '' : btn('filter',excluded ? '仅未完成' : '全部','quiet')}`;
  const group = !git && !temporary ? btn('fold', (folded ? '▸' : '▾') + '　项目票据　' + ids.length,'group') : '';
  const lines = !temporary && folded ? '' : ids.map(i => {
    const [id,title] = rows[k][i];
    const line = `<code>${git ? key(k,i) : id}</code><span>${title}</span><small>${git ? '12/' + (27-i) : i < 5 ? '已完成' : '进行中'}</small>`;
    const cls = 'item' + (active === i ? ' current' : '');
    return temporary ? `<div class="${cls}">${line}</div>` : btn('pick-' + i,line,cls);
  }).join('');
  return `<section class="list"><div class="tools">${controls}</div><div data-scroll="${temporary ? 'destList' : 'list'}">${group}${lines || (folded ? '' : '没有匹配项')}</div></section>`;
}
function matches(k,i) {
  return (key(k,i) + ' ' + rows[k][i][1]).toLowerCase().includes(query.toLowerCase());
}
function sourceView() {
  if (selected === null && isGit() && media.matches)
    return '<div class="blank">未提交 · 工作区干净。请在宽栏重新选择提交，或从票据打开关联提交。</div>';
  const showList = !media.matches || (!isGit() && (listOnly || selected === null));
  const showDetail = !media.matches || !showList;
  return `<div class="panes ${origin}">
    ${showList ? list(origin) : ''}
    ${showDetail ? `<section class="detail">${media.matches && !isGit() ? btn('list','‹ 返回任务列表','quiet') : ''}
      ${selected === null ? '<div class="blank">请重新选择' + noun(origin) + '</div>' : article(origin,selected,true)}</section>` : ''}
    </div>`;
}
function backBar() {
  return `<div class="back">${btn('back','← 返回 ' + detailId(),'primary')}
    <span>${page === 'error' ? '无法打开' : page === 'choose' ? '选择关联目标' : '来自' + noun(origin)}</span></div>`;
}
function destination() {
  if (page === 'choose') return variant === 'C' ? '<div class="blank">请选择要查看的' + noun(targetKind()) + '</div>' : relations();
  if (page === 'error') return `<div class="blank"><h2>${jumpFrom} 已失效</h2><p>${isGit() ?
    '原目录中找不到这张票，可能已移动或删除。不会按同名或同号跳转。' :
    '当前观测工作树已无法解析这次提交。不会替换成其他提交。'}</p>${btn('back','返回 ' + detailId())}</div>`;
  const note = !hidden() ? '' : `<div class="warn">${isGit() ?
    '原列表只看未完成，alpha 组已折叠。' : '原历史搜索「同步」未命中这次提交。'}${variant === 'A' ? '仅本次显示目标。' : '单独预览目标。'}原筛选保持不变。</div>`;
  return `<section class="detail">${note}${article(targetKind(),target,false)}</section>`;
}
function VariantA() {
  if (page === 'source') return sourceView();
  const split = !media.matches && page === 'target';
  return `${backBar()}<div class="panes ${targetKind()}">${split ? list(targetKind(),true) : ''}${destination()}</div>`;
}
function VariantB() {
  if (page === 'source') return sourceView();
  const another = page === 'target' && !unique() ? btn('choose','‹ 重新选择','quiet') : '';
  return `<div class="under" inert>${sourceView()}</div><div class="scrim" data-act="back"></div>
    <aside class="drawer" aria-label="关联抽屉">${backBar()}${another}${destination()}</aside>`;
}
function VariantC() {
  if (page === 'source') return sourceView();
  return `${backBar()}<div class="browse">
    <div class="rail" data-scroll="rail"><b>来源　${detailId()}</b><div>${rows[origin][selected][1]}</div>${relations()}</div>
    ${media.matches && page === 'choose' ? '' : destination()}</div>`;
}
function render(focus = '') {
  const oldFocus = document.activeElement.dataset.act;
  context();
  work.innerHTML = ({A:VariantA,B:VariantB,C:VariantC})[variant]();
  for (const el of work.querySelectorAll('[data-scroll]')) el.scrollTop = offsets[el.dataset.scroll] || 0;
  if (focus === 'search') {
    $('search')?.focus({preventScroll:true});
  } else {
    const button = [...work.querySelectorAll('[data-act]')].find(el => el.dataset.act === (focus || oldFocus) && !el.closest('[inert]'));
    button?.focus({preventScroll:true});
  }
  remember();
  state();
}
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
  render('back');
  work.querySelector('[data-scroll="destList"] .current')?.scrollIntoView({block:'nearest'});
}
function back() {
  page = 'source';
  target = null;
  offsets = {...saved};
  saved = {};
  render(returnFocus);
}
function changeTree(next, fallback = false) {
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
    excluded = folded = listOnly = false;
    offsets = {detail:work.querySelector('[data-scroll="target"]')?.scrollTop || 0};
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
  selected = k === 'git' && media.matches ? null : 0;
  offsets = {};
  excluded = folded = listOnly = false;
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
work.addEventListener('click', e => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  remember();
  if (act === 'back') return back();
  if (act === 'refresh') return refresh();
  if (act === 'choose') { target = null; page = 'choose'; return render('back'); }
  if (act === 'launch' || act.startsWith('go-')) {
    if (page === 'source') { saved = {...offsets}; returnFocus = act; }
    if (act === 'launch' && !unique()) { page = 'choose'; return render('back'); }
    return openTarget(act === 'launch' ? hits()[0] : Number(act.slice(3)));
  }
  if (act.startsWith('pick-')) {
    selected = Number(act.slice(5));
    offsets.detail = 0;
    listOnly = false;
    message = '';
    return loadLinks();
  }
  if (act === 'list') listOnly = true;
  if (act === 'fold') folded = !folded;
  if (act === 'filter') {
    excluded = !excluded;
    if (excluded && selected !== null && selected < 5) clearSelection();
  }
  render();
});
function clearSelection() {
  clearTimeout(timer);
  selected = null;
  status = '未选择';
}
work.addEventListener('input', e => {
  if (e.target.id !== 'search') return;
  const caret = e.target.selectionStart;
  query = e.target.value;
  if (selected !== null && !matches(origin,selected)) clearSelection();
  offsets.list = 0;
  render('search');
  $('search').setSelectionRange(caret,caret);
});
work.addEventListener('scroll', () => { remember(); state(); },true);
for (const b of document.querySelectorAll('.toolbar button:not(#refresh-workspace), #tab-docs')) b.disabled = true;
$('refresh-workspace').onclick = refresh;
$('tab-git').onclick = () => switchView('git');
$('tab-tasks').onclick = () => switchView('task');
onmessage = e => { if (e.source === parent && e.data === 'fallback') changeTree('main',true); };
onkeydown = e => {
  if (e.key === 'Escape' && page !== 'source') return back();
  if (e.target.closest('input,textarea,select,[contenteditable]')) return;
  if (['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault();
    parent.postMessage({step:e.key === 'ArrowLeft' ? -1 : 1},'*');
  }
};
media.onchange = () => { remember(); render(); };
onresize = state;
loadLinks();
