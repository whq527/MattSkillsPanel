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

test('未提交工具栏由模型渲染四个按钮、目标展示、范围说明与禁用原因', async () => {
  const client = await readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8');
  const bar = sliceFunction(client, 'buildGitPromptBar');
  assert.match(bar, /getGitPromptModel\(/);
  assert.match(bar, /display\?\.lines|display\.lines/);
  assert.match(bar, /model\.toolbar/);
  assert.match(bar, /model\.notices/);

  const toolbar = sliceFunction(client, 'buildGitPromptToolbar');
  assert.match(toolbar, /action\.label/);
  assert.match(toolbar, /action\.scopeText/);
  assert.match(toolbar, /action\.disabledReason/);
  assert.match(toolbar, /action\.available/);
  assert.match(toolbar, /btn\.disabled = true/);
  assert.match(toolbar, /aria-disabled/);
  assert.match(toolbar, /btn\.title =/);
  assert.match(toolbar, /dataset\.gitAction = 'copy-git-prompt'/);
  assert.match(toolbar, /dataset\.gitPromptAction = action\.id/);
  assert.match(toolbar, /setAttribute\('role', 'group'\)/);
  assert.doesNotMatch(toolbar, /审查全部|总结全部|提交已暂存/, '工具栏文案必须来自模型动作而非客户端硬编码');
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
  assert.match(clickBlock, /action === 'inspect-git-prompt-result'/);
  assert.match(clickBlock, /action === 'dismiss-git-prompt-result'/);
});

test('复制流程复用模板准备与剪贴板通道，按待用提示词判定目标变化并保留真实结果', async () => {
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
  assert.match(copy, /if \(!isGitPromptPending\(id\)\) return;[\s\S]*?writeClipboard/,
    '生成/准备期间目标改变时不得继续复制或写入结果条');
  assert.match(copy, /if \(!copied\.found\) return;/, '复制完成前目标改变时旧结果不得落入结果条');
  assert.doesNotMatch(copy, /setNotice\([^)]*已复制/, '成功反馈必须进入结果条而不是旧 notice');
  assert.doesNotMatch(client, /generateCommitMessage|gitCommit\(|gitPush\(|createTicket\(/);

  const resultSlot = sliceFunction(client, 'renderGitPromptResultSlot');
  assert.match(resultSlot, /\.note/);
  assert.match(resultSlot, /\.fullTextLabel/);
  assert.match(resultSlot, /inspect-git-prompt-result/);
  assert.match(resultSlot, /dismiss-git-prompt-result/);
  assert.match(resultSlot, /aria-label/);

  const dialog = sliceFunction(client, 'openGitPromptResultDialog');
  assert.match(dialog, /\.text/);
  assert.match(dialog, /\.channelLabel/);
  assert.match(dialog, /\.reason/);
  assert.match(dialog, /\.fullTextLabel/);
  assert.match(dialog, /showModal/);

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
  assert.match(loadStatus, /applyGitPrompt|isGitPromptResultInvalidated|gitPromptResult/);
  const view = sliceFunction(client, 'renderGitView');
  assert.ok((view.match(/buildGitPromptBar\(\)/g) || []).length >= 7,
    '加载/错误/非仓库/Git 不可用/Git 读取错误/无数据与正常路径都应渲染提示词栏');
  assert.match(view, /data\.repoState === 'subdir-missing' \|\| effectiveSubtab === 'uncommitted'/);
  assert.match(view, /status === 'loading'[\s\S]*?buildGitPromptBar\(\)/);
  assert.match(view, /repoState === 'git-unavailable'[\s\S]*?buildGitPromptBar\(\)/);
  assert.match(view, /repoState === 'git-error'[\s\S]*?buildGitPromptBar\(\)/);
  const bar = sliceFunction(client, 'buildGitPromptBar');
  assert.match(bar, /renderGitPromptResultSlot\(resultSlot\)/, '结果条必须直接填充到尚未挂载的新槽位');
  const snapshot = sliceFunction(client, 'renderSnapshot');
  assert.match(snapshot, /applySharedGitProjectSnapshot\(snapshot\?\.root \?\? null\);/);
  assert.doesNotMatch(snapshot, /switchGitProject\(|switchGitLinkProject\(|switchGitTicketLinkProject\(/);
  const resetView = sliceFunction(client, 'resetGitView');
  assert.match(resetView, /gitPromptResult = null/);
  assert.match(resetView, /closeGitPromptDialog\(\)/);
});

test('界面包含可关闭结果条所需的全文本对话框，保留手动复制失败对话框', async () => {
  const html = await readFile(path.join(EXTENSION_DIR, 'index.html'), 'utf8');
  assert.match(html, /<dialog id="git-prompt-dialog"/);
  assert.match(html, /id="git-prompt-dialog-title"/);
  assert.match(html, /id="git-prompt-dialog-meta"/);
  assert.match(html, /id="git-prompt-dialog-error"[^>]*role="alert"/);
  assert.match(html, /<textarea id="git-prompt-dialog-text"[^>]*readonly/);
  assert.match(html, /<dialog id="manual-copy-dialog"/);
  assert.match(html, /id="manual-copy-text"/);
});

test('样式保证窄栏工具栏换行不横向溢出、两枚图标无文字且结果条可阅读', async () => {
  const css = await readFile(path.join(EXTENSION_DIR, 'styles.css'), 'utf8');
  assert.match(css, /\.gx-promptbar\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.gx-prompt-actions\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.gx-prompt-actions\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.gx-prompt-item\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.gx-prompt-btn\s*\{[^}]*white-space:\s*normal/);
  assert.match(css, /\.gx-prompt-btn\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /\.gx-prompt-range\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /\.gx-prompt-icon-btn\s*\{[^}]*width:\s*30px/);
  assert.match(css, /\.gx-prompt-icon-btn\s*\{[^}]*height:\s*30px/);
  assert.match(css, /\.gx-prompt-icon-btn\s*\{[^}]*padding:\s*0/);
  assert.match(css, /\.gx-prompt-icon-btn\s+svg\s*\{[^}]*pointer-events:\s*none/);
  assert.match(css, /\.gx-prompt-result\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.gx-prompt-result\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /\.gx-prompt-dialog-meta\s*\{[^}]*white-space:\s*pre-line/);
  assert.match(css, /\.gx-prompt-dialog\s+textarea\s*\{[^}]*white-space:\s*pre/);
});
