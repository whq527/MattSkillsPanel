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

test('历史审查入口只在宽栏提交摘要处由模型生成一次，窄栏与其他入口不重复放置', async () => {
  const client = await readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8');
  const historyAction = sliceFunction(client, 'currentGitHistoryPromptAction');
  assert.match(historyAction, /getGitPromptModel\(|currentGitPromptModel\(/);
  assert.match(historyAction, /\.historyCommit\[0\]/);

  const modelInput = sliceFunction(client, 'gitPromptModelInput');
  for (const field of ['context', 'configuration', 'isNarrow', 'subtab', 'commitDetail', 'commitDetailError']) {
    assert.match(modelInput, new RegExp(`\\b${field}\\b`), `模型输入应来自客户端当前上下文 ${field}`);
  }

  const control = sliceFunction(client, 'buildGitHistoryPromptControl');
  assert.match(control, /isNarrowCanvas\(\)/, '窄栏不得渲染历史提交审查入口');
  assert.match(control, /action\.label/);
  assert.match(control, /action\.disabledReason/);
  assert.match(control, /action\.available/);
  assert.match(control, /btn\.disabled = true/);
  assert.match(control, /aria-disabled/);
  assert.match(control, /btn\.title =/);
  assert.match(control, /dataset\.gitAction = 'copy-git-prompt'/);
  assert.match(control, /dataset\.gitPromptAction = action\.id/);
  assert.match(control, /gx-history-prompt-reason/, '禁用原因必须可见而非仅藏在 title');

  const detail = sliceFunction(client, 'renderGitHistoryDetailPane');
  assert.match(detail, /currentGitHistoryPromptAction\(\)/);
  assert.match(detail, /buildGitHistoryPromptControl\(/);
  assert.match(detail, /gx-csum gx-csum-B/);

  const listBody = sliceFunction(client, 'renderGitHistoryListBody');
  assert.doesNotMatch(listBody, /copy-git-prompt|buildGitHistoryPromptControl|\bhistoryCommit\b|\breviewCommit\b/,
    '审查入口不得出现在历史列表每行');
  const toolbar = sliceFunction(client, 'buildGitPromptToolbar');
  assert.doesNotMatch(toolbar, /\bhistoryCommit\b|\breviewCommit\b|buildGitHistoryPromptControl/,
    '审查指定提交入口不得进入未提交工具栏');
  const rowActions = sliceFunction(client, 'buildGitPromptRowActions');
  assert.doesNotMatch(rowActions, /\bhistoryCommit\b|\breviewCommit\b|buildGitHistoryPromptControl/,
    '审查指定提交入口不得进入文件行，首期不提供历史单文件审查');

  const view = sliceFunction(client, 'renderGitView');
  assert.match(view, /effectiveSubtab === 'history'[\s\S]{0,400}buildGitPromptResultSlot\('gx-history-prompt-result'\)/,
    '宽栏历史必须提供可复用结果条槽位');
  const bar = sliceFunction(client, 'buildGitPromptBar');
  assert.match(bar, /renderGitPromptResultSlot\(resultSlot\)/);
  assert.match(bar, /getGitPromptModel\(/);
  const slot = sliceFunction(client, 'buildGitPromptResultSlot');
  assert.match(slot, /gx-prompt-result-slot/);
  assert.match(slot, /dataset\.gitSlot = 'prompt-result'/);
  assert.match(slot, /renderGitPromptResultSlot\(/);
});

test('历史提交审查入口结果条与禁用说明具备可换行样式', async () => {
  const css = await readFile(path.join(EXTENSION_DIR, 'styles.css'), 'utf8');
  assert.match(css, /\.gx-history-prompt\s*\{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.gx-history-prompt\s*\{[^}]*min-width:\s*0/);
  assert.match(css, /\.gx-history-prompt-reason\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css, /\.gx-history-prompt-result\s*\{[^}]*flex:\s*none/);
});

test('历史提交审查复制接入共享上下文与原复制反馈，刷新移除提交时清空旧结果并提示', async () => {
  const client = await readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8');
  assert.match(client, /import \{[\s\S]*?\bselectGitCommit as selectGitCommitTarget\b[\s\S]*?\} from '\.\/git-view-state\.mjs'/,
    '客户端必须以别名接入共享上下文的提交选择，避免与本地选择函数重名');

  const syncSelection = sliceFunction(client, 'syncGitPromptCommitSelection');
  assert.match(syncSelection, /selectGitCommitTarget\(gitTargetContext/);
  assert.match(syncSelection, /change\.clearedPromptIds/);
  assert.match(syncSelection, /handleGitPromptCleared\(/);

  const syncHistory = sliceFunction(client, 'syncGitPromptHistorySnapshot');
  assert.match(syncHistory, /beginGitSnapshotRequest\(gitTargetContext\)/);
  assert.match(syncHistory, /applyGitSnapshot\(gitTargetContext/);
  assert.match(syncHistory, /gitState\.historyCommits/);
  assert.match(syncHistory, /isGitPromptResultInvalidated\(/);
  assert.match(syncHistory, /closeGitPromptDialog\(\)/);

  const loadCommits = sliceFunction(client, 'loadGitCommits');
  assert.match(loadCommits, /syncGitPromptHistorySnapshot\(gitState\.historyCommits\)/);
  assert.match(loadCommits, /syncGitPromptCommitSelection\(null\)/);
  assert.match(loadCommits, /原选中提交/);
  assert.match(loadCommits, /setNotice\(/);

  const selectCommit = sliceFunction(client, 'selectGitCommit');
  assert.match(selectCommit, /syncGitPromptCommitSelection\(hash\)/);
  const loadDetail = sliceFunction(client, 'loadGitCommitDetail');
  assert.match(loadDetail, /syncGitPromptCommitSelection\(normalizedHash\)/);

  const copyInput = sliceFunction(client, 'gitPromptCopyInput');
  assert.match(copyInput, /reviewCommit/);
  assert.match(copyInput, /'history'/);
  assert.match(copyInput, /configuration/);

  const copy = sliceFunction(client, 'copyGitPromptAction');
  assert.match(copy, /getGitPromptModel\(gitPromptCopyInput\(/);
  assert.match(copy, /getGitPromptAction\(gitPromptCopyInput\(/);
  assert.match(copy, /prepareCopy\(/);
  assert.match(copy, /await refreshPromptConfiguration\(\)/);
  assert.match(copy, /await writeClipboard\(prepared\.text\)/);
  assert.match(copy, /markGitPromptResultCopied\(gitTargetContext, id\)/);
  assert.match(copy, /buildGitPromptFeedback\(/);
  assert.match(copy, /if \(!isGitPromptPending\(id\)\) return;[\s\S]*?writeClipboard/,
    '在途历史复制在准备期间目标改变时不得继续写入');
  assert.match(copy, /if \(!copied\.found\) return;/,
    '复制完成前目标改变时旧文本不得落入新结果条');
  assert.doesNotMatch(client, /generateCommitMessage|gitCommit\(|gitPush\(|createTicket\(/);
});
