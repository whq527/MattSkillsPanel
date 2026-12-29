import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_DIR = path.resolve(TESTS_DIR, '..');
const REPO_ROOT = path.resolve(EXTENSION_DIR, '..', '..', '..');

async function readSources() {
  const [clientSource, css, html, preflight, server, antigravityBuild, searchTest] = await Promise.all([
    readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8'),
    readFile(path.join(EXTENSION_DIR, 'styles.css'), 'utf8'),
    readFile(path.join(EXTENSION_DIR, 'index.html'), 'utf8'),
    readFile(path.join(EXTENSION_DIR, 'module-preflight.mjs'), 'utf8'),
    readFile(path.join(EXTENSION_DIR, 'server.mjs'), 'utf8'),
    readFile(path.join(REPO_ROOT, 'scripts', 'build-antigravity-plugin.mjs'), 'utf8'),
    readFile(path.join(TESTS_DIR, 'search-endpoint.test.mjs'), 'utf8'),
  ]);
  return { clientSource, css, html, preflight, server, antigravityBuild, searchTest };
}

function associationSection(clientSource) {
  const start = clientSource.indexOf('// ---- 提交详情 → 关联票据');
  const end = clientSource.indexOf('function renderGitView()', start);
  assert.ok(start >= 0 && end > start, 'client.js 应包含独立的提交→关联票据接入段');
  return clientSource.slice(start, end);
}

test('ticket 07 client wiring: wide-only launcher, browse page, named return, safe markdown and invalidation hooks', async () => {
  const { clientSource, html } = await readSources();

  // 独立宽栏容器由 index.html 提供；不修改 Git 视图原有结构。
  assert.match(html, /<section id="git-view"[^>]*><\/section>\s*<section id="link-view" class="link-view" aria-label="关联票据浏览" hidden><\/section>/);
  assert.match(clientSource, /const gitLinkView = document\.getElementById\('link-view'\);/);

  // 只从纯状态模块进入状态机，DOM 层不另造状态。
  for (const name of [
    'prepareGitCommitLinkSource', 'syncGitCommitLinkTarget',
    'beginGitCommitLinkLookup', 'applyGitCommitLinkLookup', 'failGitCommitLinkLookup',
    'getGitLinkLauncher', 'openGitLinkTarget', 'openGitLinkBrowse', 'getGitLinkView',
    'selectGitLinkTicket', 'applyGitLinkTicketPreview', 'failGitLinkTicketPreview',
    'leaveGitLinkView', 'dropGitLinkSource', 'getSharedGitTargetQuery',
    'switchSharedGitProject', 'applySharedGitWorktreeChange', 'setSharedGitViewportWide',
    'isSharedGitTargetRequestCurrent',
  ]) {
    assert.match(clientSource, new RegExp(`\\b${name}\\b`), `client.js 应使用纯模型 ${name}`);
  }

  // 查询入口来自宿主传输层，每次打开/刷新重新查询，不建常驻数据源。
  assert.match(clientSource, /host\.transport\.getGitCommitLinks\(/);
  assert.doesNotMatch(associationSection(clientSource), /localStorage|sessionStorage|indexedDB|WebSocket|EventSource/);

  // 宽栏守卫：窄栏不得启动查找、渲染启动条或打开关联页；启动条槽位仅宽栏创建。
  const loadLinks = clientSource.slice(
    clientSource.indexOf('async function loadGitCommitLinks('),
    clientSource.indexOf('function openGitLinkFromLauncher(', clientSource.indexOf('async function loadGitCommitLinks(')),
  );
  assert.match(loadLinks, /if \(!detail\?\.hash \|\| isNarrowCanvas\(\)\) return;\s*const targetQuery = getSharedGitTargetQuery\(gitSharedContext\);/);
  assert.match(loadLinks, /if \(!targetQuery\.associationsAvailable\) \{[\s\S]{0,260}refreshGitLinkAfterLookupChange\(\);\s*return;/);
  assert.doesNotMatch(loadLinks.slice(0, loadLinks.indexOf('const expectedRoot')), /host\.transport\.getGitCommitLinks/);
  assert.doesNotMatch(loadLinks, /targetQuery\.available/);
  assert.match(loadLinks, /\.\.\.gitLinkTargetOptions\(targetQuery\),/);
  assert.doesNotMatch(loadLinks, /gitTargetContext|gitState\.worktreeId|gitTicketLinkWorktreeId|snapshot\?\.root/);
  const openLauncher = clientSource.slice(
    clientSource.indexOf('function openGitLinkFromLauncher('),
    clientSource.indexOf('function dropGitLinkSourceAndClose(', clientSource.indexOf('function openGitLinkFromLauncher(')),
  );
  assert.match(openLauncher, /if \(isNarrowCanvas\(\) \|\| !gitLinkView\) return;/);
  assert.match(
    clientSource,
    /if \(!isNarrowCanvas\(\)\) \{\s*const linkSlot = makeElement\('div', 'gx-link-slot'\);[\s\S]{0,220}fillGitLinkLauncherSlot\(linkSlot\);[\s\S]{0,80}pane\.appendChild\(linkSlot\);/,
  );

  // 启动条按模型给出的状态与按钮文案渲染，查找中不提供可点击动作。
  assert.match(clientSource, /const launcher = getGitLinkLauncher\(gitLinkState\);/);
  assert.match(clientSource, /makeElement\('span', 'link-launch-status', launcher\.statusText\)/);
  assert.match(clientSource, /makeElement\('button', 'secondary-button link-launch-button', launcher\.buttonLabel\)/);
  assert.match(clientSource, /if \(launcher\.canAct\) \{/);
  assert.match(clientSource, /if \(launcher\.canLookup\) \{/);
  assert.match(clientSource, /button\.dataset\.gitAction = 'lookup-commit-links';/);
  assert.match(clientSource, /if \(action === 'lookup-commit-links'\) \{[\s\S]{0,180}triggerGitCommitLinkLookup\(\);/);
  assert.match(clientSource, /makeElement\('div', 'link-launch-actions'\)/);
  assert.match(clientSource, /data-git-link-trigger/);

  // 提交详情打开、重新打开与错误路径都驱动查询/作废；刷新仍走既有详情重取。
  const loadDetail = clientSource.slice(
    clientSource.indexOf('async function loadGitCommitDetail('),
    clientSource.indexOf('async function loadGitCommits(', clientSource.indexOf('async function loadGitCommitDetail(')),
  );
  assert.ok(loadDetail.length > 0);
  assert.match(loadDetail, /prepareGitCommitLinkSourceForDetail\(gitState\.historyDetail\);/);
  assert.match(loadDetail, /prepareGitCommitLinkSourceForDetail\(result\);/);
  assert.doesNotMatch(loadDetail, /loadGitCommitLinks\(/);
  assert.match(loadDetail, /dropGitLinkSourceAndClose\('commit-changed'/);
  assert.match(loadDetail, /dropGitLinkSourceAndClose\('commit-detail-failed'/);

  // 独立关联页：具名返回条、来源摘要、列表、歧义/隐藏说明、未解析原因、可拖拽分隔条与可复用预览。
  const section = associationSection(clientSource);
  assert.match(section, /view\.returnBar\.label/);
  assert.match(section, /back\.dataset\.gitLinkAction = 'leave';/);
  assert.match(section, /data-git-link-ticket/);
  assert.match(section, /view\.lookup\.reasonDetails/);
  assert.match(section, /buildGitLinkUnresolvedPanel/);
  assert.match(section, /createGitLinkSplitter\('rail', 'v'/);
  assert.match(section, /applyGitLinkSplits\(browse\)/);
  assert.match(clientSource, /setGitLinkSplit\(gitLinkState, id, clampGitSplit\(/);
  assert.match(clientSource, /resetGitLinkSplit\(gitLinkState, id\)/);
  assert.match(section, /hiddenFromSource/);
  assert.match(section, /ambiguityNote/);
  assert.match(section, /renderMarkdown\(markdown, typeof preview\.markdown === 'string' \? preview\.markdown : '', null, null\)/);
  assert.match(section, /preview\.status === 'unavailable' \|\| preview\.status === 'error'/);

  // 安全渲染：关联段不拼 innerHTML/outerHTML，不 eval，不走网络脚本。
  assert.doesNotMatch(section, /\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|\beval\(|new Function/);
  assert.match(section, /host\.transport\.readObject\(ticketId\)/);

  // 连续改选：更新选中样式并重新读取右侧预览，不离开关联页。
  assert.match(clientSource, /selectGitLinkTicket\(gitLinkState, ticketId\)/);
  assert.match(clientSource, /updateGitLinkSelectionDom\(\)/);
  assert.match(clientSource, /runGitLinkTicketPreview\(ticketId, selected\.previewGeneration\)/);

  // 返回与焦点/滚动恢复：状态快照保存、具名恢复、Esc 绑定。
  assert.match(section, /captureGitLinkReturnSnapshot\(focus\)/);
  assert.match(section, /restoreGitLinkReturnSnapshot\(left\.snapshot\)/);
  assert.match(section, /restoreGitScroll\(\)/);
  assert.match(section, /window\.scrollTo\(0, Math\.max\(0, Number\(windowY\) \|\| 0\)\)/);
  assert.match(section, /restoreGitLinkTriggerFocus\(left\.focus\)/);
  assert.match(clientSource, /gitLinkState\.page === 'browse' && gitLinkState\.isWide[\s\S]{0,220}leaveGitLinkPage\(\);/);

  // 切换项目与工作树/回退接入共享目标生命周期：关联页只由 gitTargetContext 的 descriptor 驱动。
  assert.match(clientSource, /function applySharedGitProjectSnapshot\(nextRoot\)[\s\S]{0,260}switchSharedGitProject\(gitSharedContext, nextRoot\)/);
  assert.match(clientSource, /applySharedGitProjectSnapshot\(snapshot\?\.root \?\? null\);/);
  assert.match(clientSource, /if \(change\.linkInvalidated\) abortGitLinkRequests\(\);/);
  assert.match(clientSource, /if \(change\.linkClosedBrowse\) hideGitLinkViewDom\(\);/);
  assert.match(clientSource, /const targetChange = switchSharedGitWorktree\(gitSharedContext, target\.id\);/);
  assert.match(clientSource, /const targetFallback = fallbackSharedGitWorktree\(gitSharedContext, fallbackMessage\);/);
  assert.match(clientSource, /presentSharedGitWorktreeChange\(targetChange\);/);
  assert.match(clientSource, /presentSharedGitWorktreeChange\(targetFallback\);/);
  assert.match(clientSource, /function prepareGitCommitLinkSourceForDetail\([\s\S]{0,260}abortGitLinkRequests\(\);/);
  assert.match(clientSource, /function refreshGitView\(\)[\s\S]{0,600}invalidateGitLinkForRefresh\(\);[\s\S]{0,120}invalidateGitTicketLinkForRefresh\(\);/);
  assert.match(loadLinks, /if \(!isSharedGitTargetRequestCurrent\(gitSharedContext, \{ targetGeneration: expectedTargetGeneration, projectRoot: expectedRoot \}\)\) return;/);
  assert.match(loadLinks, /if \(controller\?\.signal\?\.aborted\) return;/);
  assert.doesNotMatch(loadLinks, /GitAssociation|applyGitAssociationResult|beginGitAssociationRequest|clearGitAssociation/);
  assert.doesNotMatch(loadLinks, /gitTargetContext\.generations\.target|gitTargetContext\.projectRoot/);
  assert.match(loadLinks, /applyGitCommitLinkLookup\(gitLinkState, started\.generation, result\)/);
  assert.match(clientSource, /isWorktreeUnavailableError\(error\)/);
  const sectionForTarget = associationSection(clientSource);
  assert.doesNotMatch(sectionForTarget, /switchGitLinkProject\(|handleGitLinkWorktreeChange\(|setGitLinkViewportWide\(/);

  // 切换视图时宽栏隐藏其它主视图与页签；关联页不与 Git/任务/文档抢正文。
  assert.match(clientSource, /const associationOpen = gitLinkState\.page === 'browse' && gitLinkState\.isWide;/);
  assert.match(clientSource, /gitLinkView\.hidden = !associationOpen \|\| !snapshot\?\.root \|\| overlayOpen;/);
});

test('ticket 07 CSS and module registration: association layout only wide, safe hidden rules, all serving paths updated', async () => {
  const { css, preflight, server, antigravityBuild, searchTest } = await readSources();

  // 宽栏之外不得显示关联布局；≤800px 不新增任何入口/占位样式。
  assert.match(css, /\.gx-link-slot\[hidden\],\s*\.link-view\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/);
  assert.match(css, /@media \(min-width: 801px\) \{[\s\S]{0,180}\.link-view:not\(\[hidden\]\)\s*\{[\s\S]{0,160}display:\s*flex;/);
  const associationCssStart = css.indexOf('/* 提交 → 关联票据');
  assert.ok(associationCssStart >= 0, 'styles.css 应包含关联页样式段');
  const associationCss = css.slice(associationCssStart);
  assert.doesNotMatch(associationCss, /@media \(max-width: 800px\)/, '关联页样式不得为窄栏添加新布局');
  assert.match(associationCss, /\.link-browse\s*\{[\s\S]{0,260}grid-template-columns:\s*var\(--link-rail-w, 340px\) 6px minmax\(280px, 1fr\)/);
  assert.match(associationCss, /\.link-preview-body\s*\{[^}]*overflow:\s*auto/);
  assert.match(associationCss, /\.link-rail\s*\{[^}]*overflow:\s*auto/);
  assert.match(associationCss, /\.link-item\.is-active\s*\{/);
  assert.match(css, /\.link-launch-actions\s*\{[^}]*display:\s*flex[^}]*margin-left:\s*auto/);
  assert.match(associationCss, /\.link-hidden-note/);
  assert.match(associationCss, /\.link-badge-ambig/);
  // 强制颜色与焦点可见度接入既有的 Git forced-colors 块（保持既有静态契约）。
  const forcedStart = css.indexOf('@media (forced-colors: active)');
  assert.ok(forcedStart >= 0);
  const lastForced = css.lastIndexOf('@media (forced-colors: active)');
  const forcedBlock = css.slice(lastForced);
  assert.match(forcedBlock, /\.link-item:focus-visible[\s\S]{0,180}outline:\s*2px solid Highlight/);
  assert.match(forcedBlock, /\.link-panel[\s\S]{0,180}border-color:\s*CanvasText/);

  // 新客户端模块必须在所有注册清单中同步（服务静态资产、preflight、构建拦截与测试模块表）。
  assert.match(preflight, /'git-link-view-state\.mjs'/);
  assert.match(server, /\['\/git-link-view-state\.mjs',\s*'git-link-view-state\.mjs',\s*'text\/javascript; charset=utf-8'\]/);
  assert.match(antigravityBuild, /FORBIDDEN_PLUGIN_FILES[\s\S]*?'git-link-view-state\.mjs'/);
  assert.match(searchTest, /'git-link-view-state\.mjs'/);
});

test('hovering an association ticket row keeps a light tint instead of the global solid button green', async () => {
  const { css } = await readSources();

  // .link-item 是 <button>：全局 button:hover 的 --accent-hover 实心深底特异性 (0,2,1)，
  // 曾经压过 .link-item:hover (0,2,0)，悬停时整行变成深绿底、正文发闷。
  const hoverRule = css.match(/\.link-item:hover:not\(:disabled\) \{[^}]*\}/)?.[0] ?? '';
  assert.ok(hoverRule, '关联票据行有自己的悬停规则');
  assert.match(hoverRule, /background:\s*var\(--hover-bg\)/, '悬停只换一层浅色底');
  assert.match(hoverRule, /color:\s*var\(--hover-ink\)/);
  assert.doesNotMatch(hoverRule, /--accent-hover|--on-accent/, '不套用全局实心强调色按钮');
  assert.match(hoverRule, /transform:\s*none;/, '不位移');
  assert.match(hoverRule, /box-shadow:\s*none;/, '不加硬投影');

  // 选中行悬停时仍保持选中底色与强调描边。
  const activeRule = css.match(/\.link-item\.is-active:hover:not\(:disabled\) \{[^}]*\}/)?.[0] ?? '';
  assert.ok(activeRule, '选中态另有覆盖悬停的规则');
  assert.match(activeRule, /background:\s*var\(--accent-soft\)/);
});

test('unresolved references are collapsed by default and expandable via a native summary', async () => {
  const { clientSource, css } = await readSources();
  const start = clientSource.indexOf('function buildGitLinkUnresolvedPanel(');
  const end = clientSource.indexOf('\nfunction ', start + 1);
  const block = clientSource.slice(start, end);
  assert.match(block, /makeElement\('details', 'link-panel link-unresolved'\)/);
  assert.match(block, /makeElement\('summary', 'link-unresolved-summary'\)/);
  assert.match(block, /未解析引用（\$\{lookup\.unresolved\.length\}）/);
  assert.doesNotMatch(block, /\.open\s*=|setAttribute\('open'/);
  assert.match(css, /\.link-unresolved-summary\s*\{[^}]*cursor:\s*pointer/);
  assert.match(css, /\.link-unresolved-summary:focus-visible\s*\{[^}]*outline:/);
  assert.match(css, /\.link-unresolved-body\s*\{[^}]*margin-top:/);
});
