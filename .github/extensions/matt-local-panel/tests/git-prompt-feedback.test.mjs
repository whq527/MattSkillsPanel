import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MANUAL_CLIPBOARD_COPY_REQUIRED } from '../panel-host.mjs';
import { loadPromptConfiguration } from '../prompt-templates.mjs';
import {
  buildGitPromptFeedback,
  isGitPromptResultInvalidated,
} from '../git-prompt-model.mjs';
import {
  applyGitSnapshot,
  beginGitSnapshotRequest,
  createGitTargetContext,
  selectGitFile,
  stageGitPromptResult,
  switchGitProject,
} from '../git-view-state.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const defaultConfiguration = (await loadPromptConfiguration(extensionDirectory)).config;

function entry(group, path) {
  return { group, code: 'M', path, oldPath: null, hasBothSides: false, isSubmodule: false };
}

function statusPayload() {
  return {
    root: 'E:/repo',
    repoState: 'ready',
    message: null,
    errorCode: null,
    scopePrefix: '',
    toplevel: 'E:/repo',
    worktrees: [{ id: 'wt_current', path: 'E:/repo', isCurrent: true, available: true }],
    currentWorktreeId: 'wt_current',
    observedWorktreeId: 'wt_current',
    worktreeFallback: null,
    groups: {
      conflict: [],
      staged: [entry('staged', 'src/a.js')],
      unstaged: [],
      untracked: [],
    },
    counts: { conflict: 0, staged: 1, unstaged: 0, untracked: 0, total: 1, shown: 1 },
    entriesTruncated: false,
    isClean: false,
    head: '1111111111111111111111111111111111111111',
    shortHead: '1111111',
    branch: 'main',
    detached: false,
  };
}

function actionFor(actionId) {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  const generation = beginGitSnapshotRequest(state);
  applyGitSnapshot(state, generation, { status: statusPayload(), commits: [] });
  selectGitFile(state, { group: 'staged', path: 'src/a.js' });
  return { state };
}

test('成功反馈写明动作、范围与真实通道，供全局浮动提示展示', async () => {
  const { getGitPromptAction } = await import('../git-prompt-model.mjs');
  const { state } = actionFor('reviewFile');
  const action = getGitPromptAction({
    context: state,
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'uncommitted',
  }, 'reviewFile');
  assert.equal(action.available, true);

  const feedback = buildGitPromptFeedback({
    action,
    status: 'success',
    channel: { channel: 'browser', label: '浏览器剪贴板（navigator.clipboard.writeText）' },
  });
  assert.equal(feedback.status, 'success');
  assert.equal(feedback.ok, true);
  assert.equal(feedback.actionId, 'reviewFile');
  assert.equal(feedback.label, '审查此文件');
  assert.equal(feedback.scopeText, '仅限文件 src/a.js 的已暂存部分');
  assert.equal(feedback.text, action.text);
  assert.equal(feedback.channel.channel, 'browser');
  assert.equal(feedback.channelLabel, '浏览器剪贴板（navigator.clipboard.writeText）');
  assert.equal('fullTextLabel' in feedback, false);
  assert.equal('canViewText' in feedback, false);
  assert.match(feedback.note, /审查此文件/);
  assert.match(feedback.note, /仅限文件 src\/a\.js 的已暂存部分/);
  assert.match(feedback.note, /浏览器剪贴板/);
  assert.doesNotMatch(feedback.note, /失败/);
});

test('失败反馈保留真实原因与手动复制标记，不声称已复制', async () => {
  const { getGitPromptAction } = await import('../git-prompt-model.mjs');
  const { state } = actionFor('commitStaged');
  const action = getGitPromptAction({
    context: state,
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'uncommitted',
  }, 'commitStaged');
  const error = Object.assign(new Error('Codex 桌面端通道拒绝写入'), { code: MANUAL_CLIPBOARD_COPY_REQUIRED });
  const feedback = buildGitPromptFeedback({ action, status: 'failed', error });
  assert.equal(feedback.status, 'failed');
  assert.equal(feedback.ok, false);
  assert.equal(feedback.channel, null);
  assert.equal(feedback.channelLabel, '');
  assert.equal(feedback.text, action.text);
  assert.equal('fullTextLabel' in feedback, false);
  assert.equal('canViewText' in feedback, false);
  assert.equal(feedback.reason, 'Codex 桌面端通道拒绝写入');
  assert.equal(feedback.manualCopyRequired, true);
  assert.match(feedback.note, /复制「提交已暂存」失败/);
  assert.match(feedback.note, /Codex 桌面端通道拒绝写入/);
  assert.doesNotMatch(feedback.note, /已复制/);
});

test('未报告通道的成功结果不得伪称浏览器剪贴板，生成失败无原文时仍给出明确失败原因', async () => {
  const { getGitPromptAction } = await import('../git-prompt-model.mjs');
  const { state } = actionFor('reviewAll');
  const action = getGitPromptAction({
    context: state,
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'uncommitted',
  }, 'reviewAll');
  const noChannel = buildGitPromptFeedback({ action, status: 'success' });
  assert.equal(noChannel.channel.channel, 'unknown');
  assert.match(noChannel.channelLabel, /未报告/);
  assert.doesNotMatch(noChannel.channelLabel, /浏览器/);
  assert.match(noChannel.note, /未报告/);

  const unavailable = { ...action, available: false, disabledReason: '没有未提交改动。', text: undefined };
  const failed = buildGitPromptFeedback({
    action: unavailable,
    status: 'failed',
    error: new Error('没有未提交改动。'),
  });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.text, '');
  assert.match(failed.note, /没有未提交改动/);
});

test('失败结果随其待用提示词作废，已复制成功结果不再追踪作废', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  const generation = beginGitSnapshotRequest(state);
  applyGitSnapshot(state, generation, { status: statusPayload(), commits: [] });
  stageGitPromptResult(state, { id: 'failed-1', kind: 'global', text: 'old' });
  stageGitPromptResult(state, { id: 'copied-1', kind: 'global', text: 'copied' });

  const failed = { status: 'failed', pendingId: 'failed-1', text: 'old' };
  const copied = { status: 'success', pendingId: null, text: 'copied' };
  assert.equal(copied.pendingId, null);

  const switched = switchGitProject(state, 'E:/other');
  assert.deepEqual(switched.clearedPromptIds.sort(), ['copied-1', 'failed-1']);
  assert.equal(isGitPromptResultInvalidated(failed, switched.clearedPromptIds), true);
  assert.equal(isGitPromptResultInvalidated(copied, switched.clearedPromptIds), false);
  assert.equal(isGitPromptResultInvalidated(null, switched.clearedPromptIds), false);
});
