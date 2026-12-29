import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_DIR = path.resolve(TESTS_DIR, '..');

async function readSources() {
  const [clientSource, css, html, indexSource] = await Promise.all([
    readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8'),
    readFile(path.join(EXTENSION_DIR, 'styles.css'), 'utf8'),
    readFile(path.join(EXTENSION_DIR, 'index.html'), 'utf8'),
    readFile(path.join(EXTENSION_DIR, 'index.html'), 'utf8'),
  ]);
  return { clientSource, css, html, indexSource };
}

function ticketSection(clientSource) {
  const start = clientSource.indexOf('// ---- 票据预览 → 关联提交');
  const end = clientSource.indexOf('// ---- 提交详情 → 关联票据', start);
  assert.ok(start >= 0 && end > start, 'client.js 应包含独立的票据→关联提交接入段');
  return clientSource.slice(start, end);
}

function functionBlock(clientSource, signature, nextSignature) {
  const start = clientSource.indexOf(signature);
  assert.ok(start >= 0, `client.js 应包含 ${signature}`);
  const end = nextSignature ? clientSource.indexOf(nextSignature, start) : clientSource.length;
  assert.ok(end > start, `应能定位 ${signature} 的结束边界`);
  return clientSource.slice(start, end);
}

test('ticket 08 client wiring: ticket preview launcher, independent commit browse page, detail/diff and named return', async () => {
  const { clientSource, html, indexSource } = await readSources();

  // 独立宽栏容器：紧跟 #link-view，不改变 Git 历史页与 #07 关联页的 DOM 结构。
  assert.match(indexSource, /<section id="link-view" class="link-view" aria-label="关联票据浏览" hidden><\/section>\s*<section id="ticket-link-view" class="link-view ticket-link-view" aria-label="关联提交浏览" hidden><\/section>/);
  assert.match(indexSource, /<section id="ticket-link-view" class="link-view ticket-link-view" aria-label="关联提交浏览" hidden><\/section>/);
  assert.match(html, /<section id="git-view"[^>]*><\/section>\s*<section id="link-view"[^>]*><\/section>/);
  assert.match(clientSource, /const ticketLinkView = document\.getElementById\('ticket-link-view'\);/);

  // 只经纯状态模型驱动，不另造状态机。
  for (const name of [
    'createGitTicketLinkViewState', 'prepareGitTicketLinkSource', 'syncGitTicketLinkTarget',
    'beginGitTicketLinkLookup', 'applyGitTicketLinkLookup',
    'failGitTicketLinkLookup', 'getGitTicketLinkLauncher', 'getGitTicketLinkView',
    'openGitTicketLinkTarget', 'openGitTicketLinkBrowse', 'leaveGitTicketLinkView',
    'selectGitTicketLinkCommit', 'selectGitTicketLinkFile', 'applyGitTicketLinkCommitDetail',
    'failGitTicketLinkCommitDetail', 'applyGitTicketLinkFileDiff', 'failGitTicketLinkFileDiff',
    'toggleGitTicketLinkMeta', 'toggleGitTicketLinkWrap', 'setGitTicketLinkSplit',
    'resetGitTicketLinkSplit', 'dropGitTicketLinkSource', 'getSharedGitTargetQuery',
    'switchSharedGitProject', 'switchSharedGitWorktree', 'fallbackSharedGitWorktree',
    'applySharedGitWorktreeChange', 'setSharedGitViewportWide', 'presentSharedGitWorktreeChange',
    'isSharedGitTargetRequestCurrent',
  ]) {
    assert.match(clientSource, new RegExp(`\\b${name}\\b`), `client.js 应使用纯模型 ${name}`);
  }
  assert.match(clientSource, /const gitTicketLinkState = createGitTicketLinkViewState\(\{ projectRoot: null, isWide: !isNarrowCanvas\(\) \}\);/);

  // 查询只在票据预览打开时按需发出，走宿主传输层；不建常驻索引/存储/网络脚本。
  assert.match(clientSource, /host\.transport\.getGitTicketLinks\(/);
  const section = ticketSection(clientSource);
  assert.doesNotMatch(section, /localStorage|sessionStorage|indexedDB|WebSocket|EventSource/);
  assert.doesNotMatch(section, /\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|\beval\(|new Function/);

  // 宽栏 >800px 才在票据预览里创建启动条槽位，插在元信息之后、Markdown 正文之前，不抢正文。
  const renderPreview = functionBlock(clientSource, 'function renderPreview(', 'function hasSearchHit(');
  assert.match(renderPreview, /if \(item\.kind === 'ticket' && !isNarrowCanvas\(\)\) \{[\s\S]{0,260}const linkSlot = makeElement\('div', 'gx-link-slot ticket-link-slot'\);[\s\S]{0,160}fillGitTicketLinkLauncherSlot\(linkSlot\);[\s\S]{0,80}preview\.appendChild\(linkSlot\);/);
  assert.match(renderPreview, /preview\.appendChild\(linkSlot\);[\s\S]*const body = makeElement\('div', 'markdown-body'\);/);

  // 打开票据预览只准备待触发来源；重新打开或手动刷新（loadPreview 重入）回到待触发；非票据/离开预览丢弃来源。
  const loadPreview = functionBlock(clientSource, 'async function loadPreview(', 'function renderPreviewSearchHighlight(');
  assert.match(loadPreview, /if \(nextRecord\?\.kind !== 'ticket' \|\| isNarrowCanvas\(\)\) \{[\s\S]{0,120}dropGitTicketLinkSourceForPreview\(\);/);
  assert.match(loadPreview, /prepareGitTicketLinkSourceForRecord\(nextRecord\);/);
  assert.doesNotMatch(loadPreview.slice(0, loadPreview.indexOf('try {')), /loadGitTicketLinks\(/);
  const loadLinks = functionBlock(clientSource, 'async function loadGitTicketLinks(', 'function openGitTicketLinkFromLauncher(');
  assert.match(loadLinks, /if \(!sourceRecord \|\| sourceRecord\.kind !== 'ticket' \|\| isNarrowCanvas\(\)\) return;\s*const targetQuery = getSharedGitTargetQuery\(gitSharedContext\);/);
  assert.match(loadLinks, /const expectedRoot = targetQuery\.projectRoot;/);
  assert.match(loadLinks, /const worktreeId = targetQuery\.worktreeId;/);
  assert.match(loadLinks, /\.\.\.gitLinkTargetOptions\(targetQuery\),/);
  assert.match(loadLinks, /beginGitTicketLinkLookup\(gitTicketLinkState, \{/);
  assert.doesNotMatch(loadLinks, /gitTargetContext|snapshot\?\.root|gitTicketLinkWorktreeId|gitState\.worktreeId/);
  assert.match(loadLinks, /sourceList: buildGitTicketLinkSourceListSnapshot\(\)/);
  assert.match(loadLinks, /host\.transport\.getGitTicketLinks\(\s*\{[\s\S]{0,140}id: source\.id/);
  assert.match(loadLinks, /if \(!targetQuery\.associationsAvailable\) \{[\s\S]{0,420}refreshGitTicketLinkAfterLookupChange\(\);\s*return;/);
  assert.doesNotMatch(loadLinks.slice(0, loadLinks.indexOf('const expectedRoot')), /host\.transport\.getGitTicketLinks/);
  assert.doesNotMatch(loadLinks, /targetQuery\.available/);
  assert.doesNotMatch(loadLinks, /GitAssociation|applyGitAssociationResult|beginGitAssociationRequest|clearGitAssociation/);
  assert.match(loadLinks, /if \(!isSharedGitTargetRequestCurrent\(gitSharedContext, \{ targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot \}\)\) return;/);
  assert.match(loadLinks, /if \(controller\?\.signal\?\.aborted\) return;/);
  assert.match(loadLinks, /applyGitTicketLinkLookup\(gitTicketLinkState, started\.generation, result\)/);
  assert.match(loadLinks, /failGitTicketLinkLookup\(gitTicketLinkState, started\.generation/);
  assert.match(loadLinks, /isWorktreeUnavailableError\(error\)/);
  assert.match(loadLinks, /if \(applied\.detailGeneration\) void runGitTicketLinkCommitDetail\(/);

  // 启动条：查找状态来自模型，loading 等无动作状态不出现可点击按钮；唯一目标直达，其余/受限/失败可进浏览页。
  const launcher = functionBlock(clientSource, 'function buildGitTicketLinkLauncherElement(', 'function fillGitTicketLinkLauncherSlot(');
  assert.match(launcher, /const launcher = getGitTicketLinkLauncher\(gitTicketLinkState\);/);
  assert.match(launcher, /makeElement\('span', 'link-launch-status', launcher\.statusText\)/);
  assert.match(launcher, /if \(launcher\.canAct\) \{/);
  assert.match(launcher, /makeElement\('button', 'secondary-button link-launch-button', launcher\.buttonLabel\)/);
  assert.match(launcher, /button\.dataset\.gitTicketLinkLaunchAction = launcher\.action;/);
  assert.match(launcher, /data-git-ticket-link-trigger/);
  assert.match(launcher, /if \(launcher\.canLookup\) \{/);
  assert.match(launcher, /button\.dataset\.gitTicketLinkLookup = 'true';/);
  assert.match(launcher, /const actions = makeElement\('div', 'link-launch-actions'\);/);
  assert.match(launcher, /actions\.appendChild\(button\);/);
  assert.match(launcher, /if \(actions\.childElementCount > 0\) bar\.appendChild\(actions\);/);
  const clickHandler = functionBlock(clientSource, "ticketLinkView.addEventListener('click'", 'window.matchMedia?.');
  assert.match(clickHandler, /\[data-git-ticket-link-lookup\]/);
  assert.match(clickHandler, /triggerGitTicketLinkLookup\(\)/);
  assert.match(clickHandler, /\[data-git-ticket-link-trigger\]/);
  assert.match(clickHandler, /actionBtn\.dataset\.gitTicketLinkLaunchAction/);
  assert.match(clickHandler, /openGitTicketLinkFromLauncher\(launchAction, actionBtn\.dataset\.gitTicketLinkTargetHash \|\| null\)/);
  assert.match(clickHandler, /if \(actionBtn\.disabled\) return;/);

  // 打开关联页：宽栏守卫、保存来源快照/焦点、进入后焦点落在具名返回条。
  const openLauncher = functionBlock(clientSource, 'function openGitTicketLinkFromLauncher(', 'function dropGitTicketLinkSourceForPreview(');
  assert.match(openLauncher, /if \(isNarrowCanvas\(\) \|\| !ticketLinkView\) return;/);
  assert.match(openLauncher, /captureGitLinkReturnSnapshot\(focus\)/);
  assert.match(openLauncher, /openGitTicketLinkTarget\(gitTicketLinkState, \{ targetHash, snapshot: saved, focus \}\)/);
  assert.match(openLauncher, /openGitTicketLinkBrowse\(gitTicketLinkState, \{ snapshot: saved, focus \}\)/);
  assert.match(openLauncher, /ticketLinkView\.querySelector\('\[data-git-ticket-link-action="leave"\]'\)\?\.focus\(\{ preventScroll: true \}\);/);
  assert.match(openLauncher, /if \(result\.activeCommitHash && result\.detailGeneration\) void runGitTicketLinkCommitDetail\(result\.activeCommitHash, result\.detailGeneration\);/);

  // 关联浏览页沿用真实 Git 历史页结构：顶部返回条右侧紧邻手动重查，并写明来源票据与观测工作树；不渲染大块来源摘要面板。
  const renderPage = functionBlock(clientSource, 'function renderGitTicketLinkPage(', 'function updateGitTicketLinkSelectionDom(');
  assert.match(renderPage, /const view = getGitTicketLinkView\(gitTicketLinkState\);/);
  assert.match(renderPage, /view\.returnBar\.label/);
  assert.match(renderPage, /back\.dataset\.gitTicketLinkAction = 'leave';/);
  assert.match(renderPage, /bar\.appendChild\(back\);\s*if \(lookupButton\) bar\.appendChild\(lookupButton\);/);
  assert.match(renderPage, /makeElement\('div', 'link-source-meta ticket-link-source-meta'\)/);
  assert.match(renderPage, /view\.sourceLabel/);
  assert.match(renderPage, /view\.sourcePath/);
  assert.match(renderPage, /view\.observedWorktreeLabel/);
  assert.match(renderPage, /if \(!view\.sameTarget && view\.projectRoot\)/);
  assert.match(renderPage, /view\.lookup\.reasonDetails/);
  assert.match(renderPage, /buildGitLinkUnresolvedPanel\(view\.lookup\)/);
  assert.match(renderPage, /makeElement\('div', 'gx gx-v-D ticket-link-gx'\)/);
  assert.match(renderPage, /gx-hist gx-b-hist gx-d-hist/);
  assert.match(renderPage, /gx-htop gx-b-htop gx-d-htop/);
  assert.match(renderPage, /gx-hbot/);
  assert.match(renderPage, /gx-clist/);
  assert.match(renderPage, /role', 'listbox'/);
  assert.match(renderPage, /renderGitTicketLinkDetailPane\(bottom\)/);
  assert.match(renderPage, /data-ticket-link-scroll/);
  assert.match(renderPage, /dataset\.gitTicketCommit = entry\.hash/);
  assert.match(renderPage, /entry\.ambiguous/);
  assert.match(renderPage, /entry\.ambiguityBadge/);
  assert.match(renderPage, /entry\.ambiguityNote/);
  assert.match(renderPage, /entry\.hiddenFromSource/);
  assert.match(renderPage, /entry\.hiddenNote/);
  assert.match(renderPage, /createTicketLinkSplitter\('h', 'h'/);
  assert.match(renderPage, /applyGitTicketLinkSplits\(gx\)/);
  assert.match(renderPage, /view\.lookup\.status === 'loading'/);
  assert.match(renderPage, /view\.canLookup\s*\?/);
  assert.match(renderPage, /lookupButton\.dataset\.gitTicketLinkLookup = 'true';/);
  const detailPane = functionBlock(clientSource, 'function renderGitTicketLinkDetailPane(', 'function renderGitTicketLinkDiffPane(');
  assert.match(detailPane, /view\.detail/);
  assert.match(detailPane, /view\.activeTarget/);
  assert.match(detailPane, /view\.metaOpen/);
  assert.match(detailPane, /gx-csum gx-csum-B/);
  assert.match(detailPane, /gx-csplit gx-d-csplit/);
  assert.match(detailPane, /gx-cfiles/);
  assert.match(detailPane, /gx-cdiff/);
  assert.match(detailPane, /role', 'option'/);
  assert.match(detailPane, /toggle-commit-meta/);
  assert.match(detailPane, /copy-commit-summary/);
  assert.match(detailPane, /copy-commit-full-hash/);
  assert.match(detailPane, /createTicketLinkSplitter\('hf', 'v'/);
  assert.match(detailPane, /renderGitTicketLinkDiffPane\(diffCol\)/);
  assert.match(detailPane, /dataset\.gitTicketFile = file\.path/);
  assert.match(detailPane, /role', 'option'/);
  assert.match(detailPane, /renderGitTicketLinkDiffPane/);
  const diffPane = functionBlock(clientSource, 'function renderGitTicketLinkDiffPane(', 'function renderGitTicketLinkPage(');
  assert.match(diffPane, /gx-dhead gx-dhead-B/);
  assert.match(diffPane, /gx-diffscroll/);
  assert.match(diffPane, /data-ticket-link-scroll/);
  assert.match(diffPane, /renderGitDiffBodyContent\(scroller, diffData\)/);
  assert.match(diffPane, /toggle-wrap/);
  assert.match(diffPane, /copy-path/);
  assert.match(diffPane, /view\.diff\.status === 'loading'/);
  assert.match(diffPane, /view\.diff\.status === 'error'/);

  // 详情/文件 Diff 通过 #07 已有只读服务读取；连续改选与晚到响应按纯模型世代丢弃。
  const loadDetail = functionBlock(clientSource, 'async function runGitTicketLinkCommitDetail(', 'async function runGitTicketLinkFileDiff(');
  assert.match(loadDetail, /const targetQuery = getSharedGitTargetQuery\(gitSharedContext\);/);
  assert.match(loadDetail, /if \(!targetQuery\.projectRoot \|\| !targetQuery\.associationsAvailable\) return;/);
  assert.doesNotMatch(loadDetail, /targetQuery\.available/);
  assert.match(loadDetail, /const worktreeId = gitTicketLinkState\.worktreeId \|\| targetQuery\.worktreeId;/);
  assert.match(loadDetail, /abortGitTicketLinkDetail\(\);/);
  assert.match(loadDetail, /abortGitTicketLinkDiff\(\);/);
  assert.match(loadDetail, /host\.transport\.getGitCommitDetail\(/);
  assert.match(loadDetail, /if \(!isSharedGitTargetRequestCurrent\(gitSharedContext, \{ targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot \}\)\) return;/);
  assert.doesNotMatch(loadDetail, /snapshot\?\.root|gitState\.worktreeId|gitTicketLinkWorktreeId/);
  assert.match(loadDetail, /if \(controller\?\.signal\?\.aborted\) return;/);
  assert.match(loadDetail, /applyGitTicketLinkCommitDetail\(gitTicketLinkState, generation, hash, result\)/);
  assert.match(loadDetail, /failGitTicketLinkCommitDetail\(gitTicketLinkState, generation, hash, error\)/);
  assert.match(loadDetail, /if \(applied\.selectedFile && applied\.diffGeneration\) void runGitTicketLinkFileDiff\(hash, applied\.selectedFile, applied\.diffGeneration\);/);
  assert.match(loadDetail, /isWorktreeUnavailableError\(error\)/);
  const loadDiff = functionBlock(clientSource, 'async function runGitTicketLinkFileDiff(', 'function leaveGitTicketLinkPage(');
  assert.match(loadDiff, /const targetQuery = getSharedGitTargetQuery\(gitSharedContext\);/);
  assert.match(loadDiff, /if \(!targetQuery\.projectRoot \|\| !targetQuery\.associationsAvailable\) return;/);
  assert.doesNotMatch(loadDiff, /targetQuery\.available/);
  assert.match(loadDiff, /const worktreeId = gitTicketLinkState\.worktreeId \|\| targetQuery\.worktreeId;/);
  assert.match(loadDiff, /host\.transport\.getGitCommitFileDiff\(/);
  assert.match(loadDiff, /path,/);
  assert.match(loadDiff, /file\.oldPath \? \{ oldPath: file\.oldPath \} : \{\}/);
  assert.match(loadDiff, /applyGitTicketLinkFileDiff\(gitTicketLinkState, generation, hash, path, result\)/);
  assert.match(loadDiff, /failGitTicketLinkFileDiff\(gitTicketLinkState, generation, hash, path, error\)/);
  assert.match(loadDiff, /if \(!isSharedGitTargetRequestCurrent\(gitSharedContext, \{ targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot \}\)\) return;/);
  assert.doesNotMatch(loadDiff, /snapshot\?\.root|gitState\.worktreeId|gitTicketLinkWorktreeId/);
  assert.match(loadDiff, /if \(controller\?\.signal\?\.aborted\) return;/);
  assert.match(loadDiff, /isWorktreeUnavailableError\(error\)/);

  // 选择提交/文件：独立关联列表不受历史搜索词影响；改选驱动新详情/新 Diff；错误不自动跳转。
  const click = functionBlock(clientSource, "ticketLinkView.addEventListener('click'", 'window.matchMedia?.');
  assert.match(click, /\[data-git-ticket-link-commit\]/);
  assert.match(click, /selectGitTicketLinkCommit\(gitTicketLinkState, hash, \{ force: Boolean\(current\.activeCommitHash === hash && \(current\.detail\.status === 'error' \|\| current\.detail\.status === 'idle'\)\) \}\)/);
  assert.match(click, /if \(selected\.changed\) \{[\s\S]{0,260}updateGitTicketLinkSelectionDom\(\);[\s\S]{0,260}renderGitTicketLinkDetailPane\(detailPane\);[\s\S]{0,260}void runGitTicketLinkCommitDetail\(hash, selected\.detailGeneration\);/);
  assert.match(click, /\[data-git-ticket-link-file\]/);
  assert.match(click, /selectGitTicketLinkFile\(gitTicketLinkState, path, \{ force: Boolean\(current\.selectedFile === path && \(current\.diff\.status === 'error' \|\| current\.diff\.status === 'idle'\)\) \}\)/);
  assert.match(click, /void runGitTicketLinkFileDiff\(hash, path, selectedFile\.diffGeneration\)/);
  assert.match(click, /toggleGitTicketLinkWrap\(gitTicketLinkState\)/);
  assert.match(click, /toggleGitTicketLinkMeta\(gitTicketLinkState\)/);
  assert.match(click, /captureGitTicketLinkScroll\(\)/);
  assert.match(click, /restoreGitTicketLinkScroll\(savedScroll\)/);
  assert.match(click, /copy-commit-short-hash/);
  assert.match(click, /copy-commit-summary/);
  assert.match(click, /buildCommitSummaryCopyText\(getGitTicketLinkView\(gitTicketLinkState\)\.detail\.data\)/);

  // 列表键盘可达（Enter/Space 选择、上下移动）、分栏拖拽/方向键/双击复位。
  assert.match(clientSource, /function createTicketLinkSplitter\(/);
  assert.match(clientSource, /splitter\.dataset\.gitTicketLinkSplit = id;/);
  assert.match(clientSource, /ticketLinkView\.addEventListener\('keydown'/);
  assert.match(clientSource, /setGitTicketLinkSplit\(gitTicketLinkState, id, /);
  assert.match(clientSource, /resetGitTicketLinkSplit\(gitTicketLinkState, id\)/);
  assert.match(clientSource, /ticketLinkActiveSplitterDrag = \{/);

  // 具名返回 + Esc：返回前先恢复快照（含滚动/焦点），来源列表设置不改；不恢复关联页内部位置。
  const leave = functionBlock(clientSource, 'function leaveGitTicketLinkPage(', 'function syncGitSharedViewport(');
  assert.match(leave, /abortGitTicketLinkDetail\(\);/);
  assert.match(leave, /abortGitTicketLinkDiff\(\);/);
  assert.doesNotMatch(leave, /abortGitTicketLinkRequests\(\)/);
  assert.match(leave, /const left = leaveGitTicketLinkView\(gitTicketLinkState\);/);
  assert.match(leave, /hideGitTicketLinkViewDom\(\);/);
  assert.match(leave, /const restoreNamed = Boolean\(left\.named && left\.restored && left\.snapshot\);/);
  assert.match(leave, /syncViewVisibility\(\);[\s\S]{0,260}if \(restoreNamed\) restoreGitLinkReturnSnapshot\(left\.snapshot\);/);
  assert.match(leave, /restoreGitTicketLinkTriggerFocus\(left\.focus\)/);
  const escape = functionBlock(clientSource, "document.addEventListener('keydown', (event) => {", 'objectList.addEventListener(');
  assert.match(escape, /gitLinkState\.page === 'browse' && gitLinkState\.isWide[\s\S]{0,260}leaveGitLinkPage\(\);/);
  assert.match(escape, /gitTicketLinkState\.page === 'browse' && gitTicketLinkState\.isWide[\s\S]{0,260}leaveGitTicketLinkPage\(\);/);
  assert.match(escape, /!document\.querySelector\('dialog\[open\]'\)[\s\S]{0,200}!event\.target\.closest\?\.\('input, textarea, select, \[contenteditable="true"\]'\)/);

  // 切换项目：旧结果/在途响应/返回与焦点快照立即作废，不能跨项目恢复。
  const renderSnapshot = functionBlock(clientSource, 'function renderSnapshot(', 'let selectedPreviewRecord');
  assert.match(renderSnapshot, /applySharedGitProjectSnapshot\(snapshot\?\.root \?\? null\);/);
  assert.doesNotMatch(renderSnapshot, /switchGitTicketLinkProject\(|switchGitLinkProject\(/);
  assert.match(renderSnapshot, /dropGitTicketLinkSourceForPreview\(\);/);

  // 切换观测工作树/失效回退：浏览页保留当前票据与具名返回、清空旧提交并等待用户手动重查。
  const worktree = functionBlock(clientSource, 'function presentSharedGitWorktreeChange(', 'function leaveGitLinkPage(');
  assert.match(worktree, /const ticketChange = sharedChange\?\.ticketChange \|\| \{\};/);
  assert.match(worktree, /abortGitTicketLinkRequests\(\);/);
  assert.match(worktree, /if \(gitTicketLinkState\.page === 'browse'\) \{[\s\S]{0,120}renderGitTicketLinkPage\(\);/);
  assert.match(worktree, /if \(ticketChange\.invalidated \|\| sharedChange\?\.hadTicketSource\) \{/);
  assert.doesNotMatch(worktree, /loadGitTicketLinks\(/);
  assert.match(clientSource, /function prepareGitTicketLinkSourceForRecord\([\s\S]{0,260}abortGitTicketLinkRequests\(\);/);
  assert.match(clientSource, /function refreshWorkspace\(\)[\s\S]{0,800}invalidateGitTicketLinkForRefresh\(\);[\s\S]{0,120}invalidateGitLinkForRefresh\(\);/);
  assert.match(clientSource, /switchSharedGitWorktree\(gitSharedContext, target\.id\)/);
  assert.match(clientSource, /fallbackSharedGitWorktree\(gitSharedContext, fallbackMessage\)/);
  assert.match(clientSource, /applySharedGitWorktreeChange\(gitSharedContext, \{/);
  assert.doesNotMatch(clientSource, /applyGitLinkWorktreeChange\(|handleGitTicketLinkWorktreeChange\(/);

  // 窄栏媒体切换/视口：关闭关联页、作废状态、不留窄栏占位；旧结果在窄栏不重生。
  const viewport = functionBlock(clientSource, 'function syncGitSharedViewport(', 'function hideGitTicketLinkViewDom(');
  assert.match(viewport, /setSharedGitViewportWide\(gitSharedContext, !isNarrowCanvas\(\)\)/);
  assert.match(viewport, /abortGitLinkRequests\(\);/);
  assert.match(viewport, /abortGitTicketLinkRequests\(\);/);
  assert.match(viewport, /hideGitTicketLinkViewDom\(\);/);
  const media = functionBlock(clientSource, "window.matchMedia?.('(max-width: 800px)')", "docsTree.addEventListener('click'");
  assert.match(media, /syncGitSharedViewport\(\)/);
  const resetGit = functionBlock(clientSource, 'function resetGitView(', 'function syncGitWithSnapshot(');
  assert.match(resetGit, /abortGitTicketLinkRequests\(\);/);
  assert.match(resetGit, /dropGitTicketLinkSource\(gitTicketLinkState, \{ reason: 'git-reset' \}\)/);
  assert.match(resetGit, /hideGitTicketLinkViewDom\(\);/);
  const exclude = functionBlock(clientSource, 'function dropExcludedPreview(', 'function syncPreviewVisibility(');
  assert.match(exclude, /dropGitTicketLinkSourceForPreview\(\);/);
  const unavailable = functionBlock(clientSource, 'function showUnavailable(', 'function markSnapshotStale(');
  assert.match(unavailable, /dropGitTicketLinkSourceForPreview\(\);/);
  const syncView = functionBlock(clientSource, 'function syncViewVisibility(', 'function closeSkillView(');
  assert.match(syncView, /const ticketAssociationOpen = gitTicketLinkState\.page === 'browse' && gitTicketLinkState\.isWide;/);
  assert.match(syncView, /\|\| associationOpen\s*\|\| ticketAssociationOpen;/);
  assert.match(syncView, /ticketLinkView\.hidden = !ticketAssociationOpen \|\| !snapshot\?\.root \|\| overlayOpen;/);
  const primaryTabs = functionBlock(clientSource, 'function syncPrimaryTabs(', 'function updateDocsResponsive(');
  assert.match(primaryTabs, /const ticketAssociationOpen = gitTicketLinkState\.page === 'browse' && gitTicketLinkState\.isWide;/);
  assert.match(primaryTabs, /&& !associationOpen && !ticketAssociationOpen;/);
});

test('ticket 08 CSS: launcher slot and browse layout only added after wide media rules; no narrow layout additions', async () => {
  const { css } = await readSources();
  const sectionStart = css.indexOf('/* 票据 → 关联提交');
  assert.ok(sectionStart >= 0, 'styles.css 应包含票据→关联提交样式段');
  const sectionCss = css.slice(sectionStart);
  assert.match(sectionCss, /\.ticket-link-slot\s*\{/);
  assert.match(sectionCss, /\.ticket-link-gx\s*\{/);
  assert.match(sectionCss, /\.ticket-link-source-meta\s*\{/);
  assert.match(sectionCss, /\.ticket-link-reason-list\s*\{[^}]*max-height:/);
  assert.match(sectionCss, /\.ticket-link-view \.link-unresolved\s*\{[^}]*max-height:/);
  assert.match(sectionCss, /\.ticket-link-row-note\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/);
  assert.match(sectionCss, /\.ticket-link-row-note\.is-hidden-note\s*\{[^}]*color:\s*var\(--warning\)/);
  assert.match(sectionCss, /\.ticket-link-list-scroll\s*\{[^}]*overflow:\s*auto/);
  assert.match(sectionCss, /\.ticket-link .?gx-crow|\.ticket-link-row/);
  assert.doesNotMatch(sectionCss, /@media\s*\(max-width:\s*800px\)/, '票据→提交样式段不得为窄栏添加新布局');
  // 不在票据→提交样式段追加 forced-colors 块，保持 #07 静态契约（文件原有两块保持不变）。
  assert.doesNotMatch(sectionCss, /@media\s*\(forced-colors:\s*active\)/);
  assert.equal((css.match(/@media \(forced-colors: active\)/g) || []).length, 2);
  // 既有关联页/历史页样式保持原样可用。
  assert.match(css, /\.gx-link-slot\[hidden\],\s*\.link-view\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
  assert.match(css, /\.gx-d-csplit\s*\{[^}]*grid-template-columns:\s*var\(--gx-dhf, 260px\) 6px minmax\(280px, 1fr\)/);
});
