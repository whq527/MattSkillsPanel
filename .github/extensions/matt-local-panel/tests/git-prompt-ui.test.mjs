import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const EXTENSION_DIR = path.resolve(import.meta.dirname, '..');

function sliceFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `client.js 应包含函数 ${name}`);
  const next = source.indexOf('\nfunction ', start + 10);
  const end = next < 0 ? source.length : next;
  return source.slice(start, end);
}

test('客户端只为 Git 提示词接入新增模块依赖，并接入共享目标上下文与复制反馈模型', async () => {
  const client = await readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8');
  assert.match(client, /from '\.\/git-prompt-model\.mjs'/);
  for (const name of [
    'getGitPromptModel', 'getGitPromptAction', 'buildGitPromptFeedback', 'isGitPromptResultInvalidated',
  ]) {
    assert.match(client, new RegExp(`\\b${name}\\b`), `client.js 应使用 ${name}`);
  }
  for (const name of [
    'createGitTargetContext', 'beginGitSnapshotRequest', 'applyGitSnapshot', 'selectGitFile',
    'getSharedGitTargetQuery', 'switchSharedGitProject', 'switchSharedGitWorktree',
    'fallbackSharedGitWorktree', 'applySharedGitWorktreeChange', 'setSharedGitViewportWide',
    'stageGitPromptResult', 'markGitPromptResultCopied',
  ]) {
    assert.match(client, new RegExp(`\\b${name}\\b`), `client.js 应接入共享上下文 ${name}`);
  }
  assert.doesNotMatch(client, /getNarrowRowActionState/, '窄栏旧文字快捷动作辅助函数不应再被客户端使用');
  assert.doesNotMatch(client, /生成提交信息/, '不得保留旧的生成提交信息单一动作');
  assert.doesNotMatch(client, /buildGitNarrowRowActions/, '旧窄栏文字行内动作构建器应被替换为提示词图标');
});

test('未提交工具栏由模型渲染四个紧凑按钮，范围与禁用原因由 title 和 aria-description 完整承载', async () => {
  const client = await readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8');
  const toolbar = sliceFunction(client, 'buildGitPromptToolbar');
  assert.match(toolbar, /action\.label/);
  assert.match(toolbar, /action\.scopeText/);
  assert.match(toolbar, /action\.disabledReason/);
  assert.match(toolbar, /action\.available/);
  assert.match(toolbar, /btn\.disabled = true/);
  assert.match(toolbar, /aria-disabled/);
  assert.match(toolbar, /btn\.title =/);
  assert.match(toolbar, /setAttribute\('aria-description'/);
  assert.match(toolbar, /dataset\.gitAction = 'copy-git-prompt'/);
  assert.match(toolbar, /dataset\.gitPromptAction = action\.id/);
  assert.match(toolbar, /setAttribute\('role', 'group'\)/);
  assert.doesNotMatch(toolbar, /gx-prompt-item|gx-prompt-range|makeElement\('span'|append\(btn, range\)/,
    '工具栏不得在按钮下方常驻范围或禁用描述');
  assert.doesNotMatch(toolbar, /审查全部|总结全部|提交已暂存/, '工具栏文案必须来自模型动作而非客户端硬编码');
});

test('四按钮并入 Git 顶部状态栏，仅在不同目标或全局提示时追加精简元信息', async () => {
  const client = await readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8');
  const statusBar = sliceFunction(client, 'buildGitStatusBar');
  assert.match(statusBar, /effectiveSubtab/);
  assert.match(statusBar, /buildGitUncommittedPromptModel\(\)/);
  assert.match(statusBar, /buildGitPromptToolbar\(promptModel\)/);
  assert.match(statusBar, /buildGitPromptMeta\(promptModel\)/);
  assert.match(statusBar, /data\.repoState === 'subdir-missing' \|\| effectiveSubtab === 'uncommitted'/);
  assert.ok(statusBar.indexOf('buildGitPromptToolbar(promptModel)') < statusBar.indexOf("makeElement('nav'"),
    '四按钮应与工作树、统计和页签同处顶部状态栏并在页签之前排列');
  assert.ok(statusBar.indexOf("makeElement('nav'") < statusBar.indexOf('buildGitPromptMeta(promptModel)'),
    '精简目标/全局提示应在状态栏页签之后整行呈现');

  const meta = sliceFunction(client, 'buildGitPromptMeta');
  assert.match(meta, /model\.target\?\.display/);
  assert.match(meta, /model\.target\?\.sameTarget === false/);
  assert.match(meta, /model\.notices/);
  assert.match(meta, /if \(!targetLines\.length && !notices\.length\) return null/,
    '正常可用且目标相同时不渲染精简提示区，避免占用纵向空间');
  assert.match(meta, /noticeEl\.setAttribute\('role', 'note'\)/);
  assert.doesNotMatch(meta, /action\.disabledReason|action\.label/,
    '精简提示区不得重复列举逐按钮禁用原因');
});

test('选中行只渲染两枚纯图标提示词按钮，名称由 title 与 aria-label 提供且不改变选择', async () => {
  const client = await readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8');
  const row = sliceFunction(client, 'buildGitPromptRowActions');
  assert.match(row, /model\.fileRow/);
  assert.doesNotMatch(row, /复制路径|打开原文件|打开'/, '行内不得再出现旧的文字快捷动作');
  assert.doesNotMatch(row, /textContent/, '图标按钮自身不得包含文字');
  const icon = sliceFunction(client, 'appendGitPromptIcon');
  assert.match(icon, /createElementNS/);
  assert.match(row, /aria-label/);
  assert.match(row, /\.title =/);
  assert.match(row, /\.disabled = true/);
  assert.match(row, /dataset\.gitPromptAction = action\.id/);
  assert.match(row, /dataset\.gitAction = 'copy-git-prompt'/);

  // 行内工具构建器只在选中行挂载，宽窄栏都通过同一选中判定。
  const listBody = sliceFunction(client, 'renderGitUncommittedListBody');
  assert.match(listBody, /if \(isSelected\)[\s\S]*?buildGitPromptRowActions/);
  assert.doesNotMatch(listBody, /narrow && isSelected/);

  // 点击图标命中 data-git-action 后直接处理并返回，不会落入行选择分支。
  const clickStart = client.indexOf("gitView.addEventListener('click'");
  const clickEnd = client.indexOf("gitView.addEventListener('pointerdown'", clickStart);
  const clickBlock = client.slice(clickStart, clickEnd);
  assert.match(clickBlock, /action === 'copy-git-prompt'[\s\S]*?copyGitPromptAction\([\s\S]*?return;/);
  assert.doesNotMatch(clickBlock, /inspect-git-prompt-result|dismiss-git-prompt-result/);
});

test('复制流程复用模板准备、剪贴板通道与既有浮动提示，不渲染内联结果条或核对全文按钮', async () => {
  const client = await readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8');
  const copy = sliceFunction(client, 'copyGitPromptAction');
  assert.match(copy, /getGitPromptModel\(/);
  assert.match(copy, /stageGitPromptMetadata\(/);
  assert.match(client, /stageGitPromptResult\(/);
  assert.match(copy, /refreshPromptConfiguration\(\)/);
  assert.match(copy, /prepareCopy\(/);
  assert.match(copy, /writeClipboard\(/);
  assert.match(copy, /markGitPromptResultCopied\(/);
  assert.match(copy, /buildGitPromptFeedback\(/);
  assert.match(copy, /presentGitPromptFeedback\(/);
  assert.match(copy, /if \(!isGitPromptPending\(id\)\) return;[\s\S]*?writeClipboard/,
    '生成/准备期间目标改变时不得继续复制或弹出提示');
  assert.match(copy, /if \(!copied\.found\) return;/, '复制完成前目标改变时旧结果不得弹出提示');
  assert.doesNotMatch(client, /generateCommitMessage|gitCommit\(|gitPush\(|createTicket\(/);

  const present = sliceFunction(client, 'presentGitPromptFeedback');
  assert.match(present, /setNotice\(/);
  assert.match(present, /feedback\.note/);
  assert.match(present, /!feedback\.ok/);

  const writeClip = sliceFunction(client, 'writeClipboard');
  assert.match(writeClip, /return await host\.writeClipboard\(text\);/,
    'writeClipboard 必须返回实际复制通道供提示复用');

  assert.doesNotMatch(client, /renderGitPromptResultSlot|openGitPromptResultDialog|git-prompt-dialog|核对全文/);

  // 作废处理必须在项目/工作树/刷新入口调用共享上下文并消费 clearedPromptIds。
  assert.match(client, /switchSharedGitProject\(gitSharedContext/);
  assert.match(client, /switchSharedGitWorktree\(gitSharedContext/);
  assert.match(client, /fallbackSharedGitWorktree\(gitSharedContext/);
  assert.match(client, /applySharedGitWorktreeChange\(gitSharedContext/);
  assert.match(client, /setSharedGitViewportWide\(gitSharedContext/);
  assert.match(client, /function applySharedGitProjectSnapshot\(nextRoot\)[\s\S]{0,260}switchSharedGitProject\(gitSharedContext, nextRoot\)/);
  assert.match(client, /function presentSharedGitWorktreeChange\(sharedChange\)[\s\S]{0,260}abortGitLinkRequests\(\)/);
  assert.match(client, /applyGitSnapshot\(gitTargetContext/);
  assert.match(client, /isGitPromptResultInvalidated\(/);
  const loadStatus = sliceFunction(client, 'loadGitStatus');
  assert.match(loadStatus, /beginGitSnapshotRequest\(gitTargetContext\)/);
  assert.match(loadStatus, /applyGitSnapshot\(gitTargetContext/);
  assert.match(loadStatus, /syncGitPromptSelection\(gitState\.selectedEntry\)/);
  assert.match(loadStatus, /clearGitPromptDisplay\(\)/);
  assert.match(loadStatus, /handleGitPromptCleared\(/);
  const view = sliceFunction(client, 'renderGitView');
  assert.match(view, /buildGitStatusBar\(data, effectiveSubtab\)/);
  assert.doesNotMatch(view, /buildGitPromptBar|gx-promptbar/,
    '提示词工具栏只随顶部状态栏渲染，不再是无状态栏状态的独立区域');
  assert.doesNotMatch(view, /data\.repoState === 'subdir-missing' \|\| effectiveSubtab === 'uncommitted'/);
  assert.match(view, /repoState === 'subdir-missing'[\s\S]*?gitView\.appendChild\(rootWrap\);\s*return;/,
    '子目录缺失只由顶部状态栏承载动作与阻断提示，不追加重复错误块');
  const snapshot = sliceFunction(client, 'renderSnapshot');
  assert.match(snapshot, /applySharedGitProjectSnapshot\(snapshot\?\.root \?\? null\);/);
  assert.doesNotMatch(snapshot, /switchGitProject\(|switchGitLinkProject\(|switchGitTicketLinkProject\(/);
  const resetView = sliceFunction(client, 'resetGitView');
  assert.match(resetView, /clearGitPromptDisplay\(\)/);
});

test('界面保留手动复制失败对话框，不再包含独立的核对全文对话框', async () => {
  const html = await readFile(path.join(EXTENSION_DIR, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<dialog id="git-prompt-dialog"/);
  assert.match(html, /<dialog id="manual-copy-dialog"/);
  assert.match(html, /id="manual-copy-text"/);
});

test('样式保证四按钮紧凑横排、窄栏自然换行且两枚图标无文字', async () => {
  const css = await readFile(path.join(EXTENSION_DIR, 'styles.css'), 'utf8');
  assert.match(css, /\.gx-prompt-actions\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.gx-prompt-actions\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.gx-prompt-actions\s*\{[^}]*max-width:\s*100%/);
  assert.match(css, /\.gx-prompt-btn\s*\{[^}]*flex:\s*0 0 auto/);
  assert.match(css, /\.gx-prompt-btn\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(css, /\.gx-prompt-meta\s*\{[^}]*flex:\s*1 1 100%/);
  assert.match(css, /\.gx-prompt-meta\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.gx-prompt-notice\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /@media \(max-width: 800px\)\s*\{[\s\S]*?\.gx-prompt-actions\s*\{[^}]*flex:\s*1 1 100%/);
  assert.doesNotMatch(css, /\.gx-promptbar\s*\{|\.gx-prompt-item\s*\{|\.gx-prompt-notes\s*\{/);
  assert.match(css, /\.gx-prompt-icon-btn\s*\{[^}]*width:\s*30px/);
  assert.match(css, /\.gx-prompt-icon-btn\s*\{[^}]*height:\s*30px/);
  assert.match(css, /\.gx-prompt-icon-btn\s*\{[^}]*padding:\s*0/);
  assert.match(css, /\.gx-prompt-icon-btn\s+svg\s*\{[^}]*pointer-events:\s*none/);
  assert.doesNotMatch(css, /\.gx-prompt-result\s*\{|\.gx-prompt-dialog\b/);
});
