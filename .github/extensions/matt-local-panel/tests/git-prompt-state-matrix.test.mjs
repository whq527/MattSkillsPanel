import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadPromptConfiguration } from '../prompt-templates.mjs';
import {
  GIT_PROMPT_CONFLICT_NOTICE,
  GIT_PROMPT_ENTRIES_TRUNCATED_NOTICE,
  GIT_PROMPT_REASONS,
  buildGitPromptFeedback,
  getGitPromptModel,
} from '../git-prompt-model.mjs';
import {
  applyGitSnapshot,
  beginGitSnapshotRequest,
  createGitTargetContext,
  selectGitFile,
  selectGitCommit,
  stageGitPromptResult,
  markGitPromptResultCopied,
} from '../git-view-state.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const defaultConfiguration = (await loadPromptConfiguration(extensionDirectory)).config;

function entry(group, path, extra = {}) {
  return {
    group,
    code: group === 'untracked' ? '?' : (group === 'conflict' ? 'U' : (group === 'staged' ? 'A' : 'M')),
    path,
    oldPath: null,
    hasBothSides: false,
    isSubmodule: false,
    ...extra,
  };
}

function statusPayload(overrides = {}) {
  const groups = {
    conflict: [],
    staged: [],
    unstaged: [],
    untracked: [],
    ...(overrides.groups || {}),
  };
  const total = groups.conflict.length + groups.staged.length + groups.unstaged.length + groups.untracked.length;
  const counts = {
    conflict: groups.conflict.length,
    staged: groups.staged.length,
    unstaged: groups.unstaged.length,
    untracked: groups.untracked.length,
    total,
    shown: total,
    ...(overrides.counts || {}),
  };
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
    groups,
    counts,
    entriesTruncated: false,
    isClean: total === 0,
    head: '1111111111111111111111111111111111111111',
    shortHead: '1111111',
    branch: 'main',
    detached: false,
    ...overrides,
  };
}

function loadContext({ status = statusPayload(), commits = [], isNarrow = false } = {}) {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  const generation = beginGitSnapshotRequest(state);
  applyGitSnapshot(state, generation, { status, commits });
  return { state, isNarrow };
}

function modelOf({ state }, options = {}) {
  return getGitPromptModel({
    context: state,
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'uncommitted',
    commitDetail: null,
    ...options,
  });
}

function reasonsOf(model) {
  return Object.fromEntries(model.toolbar.map((item) => [item.id, item.available ? '' : item.disabledReason]));
}

test('未提交动作在干净、仅未暂存、仅已暂存、仅未跟踪、冲突与宽窄栏下保持模型驱动的可用性与范围', () => {
  const clean = modelOf(loadContext({ status: statusPayload({ isClean: true }) }));
  assert.deepEqual(reasonsOf(clean), {
    reviewAll: GIT_PROMPT_REASONS.noChanges,
    summaryAll: GIT_PROMPT_REASONS.noChanges,
    commit: GIT_PROMPT_REASONS.noChanges,
    commitStaged: GIT_PROMPT_REASONS.noChanges,
  });
  assert.ok(clean.toolbar.every((item) => item.text === undefined));
  assert.deepEqual(clean.notices, [], '正常可用且无冲突/截断时不产生全局提示');
  assert.equal(clean.byId.reviewAll.scopeText, '全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）');
  assert.equal(clean.byId.commit.scopeText, '全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）');
  assert.equal(clean.byId.commitStaged.scopeText, '仅限本目录内已暂存的部分（不含未暂存、未跟踪和未解决冲突）',
    '禁用按钮仍保留各自变更范围，供悬停与无障碍属性完整承载');

  const unstagedOnly = modelOf(loadContext({
    status: statusPayload({ groups: { unstaged: [entry('unstaged', 'src/a.js')] } }),
  }));
  assert.deepEqual(reasonsOf(unstagedOnly), {
    reviewAll: '', summaryAll: '', commit: '', commitStaged: GIT_PROMPT_REASONS.noStaged,
  });

  const stagedOnly = modelOf(loadContext({
    status: statusPayload({ groups: { staged: [entry('staged', 'src/a.js')] } }),
  }));
  assert.deepEqual(reasonsOf(stagedOnly), { reviewAll: '', summaryAll: '', commit: '', commitStaged: '' });
  assert.equal(stagedOnly.byId.commit.scopeText, '全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）');
  assert.equal(stagedOnly.byId.commitStaged.scopeText, '仅限本目录内已暂存的部分（不含未暂存、未跟踪和未解决冲突）');
  assert.equal(stagedOnly.byId.commitStaged.scope.groups[0], 'staged');

  const untrackedOnly = modelOf(loadContext({
    status: statusPayload({ groups: { untracked: [entry('untracked', 'notes.txt')] } }),
  }));
  assert.deepEqual(reasonsOf(untrackedOnly), {
    reviewAll: '', summaryAll: '', commit: '', commitStaged: GIT_PROMPT_REASONS.noStaged,
  });

  const conflicted = modelOf(loadContext({
    status: statusPayload({
      groups: {
        conflict: [entry('conflict', 'src/c.js')],
        staged: [entry('staged', 'src/a.js')],
        unstaged: [entry('unstaged', 'src/b.js')],
      },
    }),
  }));
  assert.deepEqual(reasonsOf(conflicted), {
    reviewAll: '', summaryAll: '', commit: GIT_PROMPT_REASONS.conflict, commitStaged: GIT_PROMPT_REASONS.conflict,
  });
  assert.match(conflicted.byId.reviewAll.scopeText, /合并冲突/);
  assert.match(conflicted.byId.summaryAll.text, /存在合并冲突，请重点关注冲突内容/);
  assert.equal(conflicted.byId.commit.available, false);
  assert.equal(conflicted.byId.commit.disabledReason, GIT_PROMPT_REASONS.conflict);
  assert.equal(conflicted.byId.commit.text, undefined);
  assert.ok(conflicted.notices.includes(GIT_PROMPT_CONFLICT_NOTICE),
    '存在未解决冲突时模型输出全局提示，供精简提示区单行显示');
  assert.equal(conflicted.byId.commit.scopeText, '全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）');
  assert.equal(conflicted.byId.commitStaged.scopeText, '仅限本目录内已暂存的部分（不含未暂存、未跟踪和未解决冲突）');

  const narrow = loadContext({
    status: statusPayload({ groups: { staged: [entry('staged', 'src/a.js')] } }),
  });
  const narrowModel = modelOf(narrow, { isNarrow: true });
  const wideModel = modelOf(narrow, { isNarrow: false });
  assert.deepEqual(
    narrowModel.toolbar.map((item) => [item.id, item.label, item.available, item.scopeText]),
    wideModel.toolbar.map((item) => [item.id, item.label, item.available, item.scopeText]),
  );
  assert.equal(narrowModel.fileRow[0].available, false);
  assert.equal(narrowModel.fileRow[0].disabledReason, GIT_PROMPT_REASONS.noFileSelected);
});

test('双分组同文件只取选中行分组，冲突文件附提醒，尚无首次提交保留未提交范围', () => {
  const dualStatus = statusPayload({
    groups: {
      staged: [entry('staged', 'src/dual.js', { hasBothSides: true })],
      unstaged: [entry('unstaged', 'src/dual.js', { hasBothSides: true })],
    },
  });
  const dual = loadContext({ status: dualStatus });
  assert.equal(selectGitFile(dual.state, { group: 'staged', path: 'src/dual.js' }).accepted, true);
  const stagedFile = modelOf(dual).byId.reviewFile;
  assert.equal(stagedFile.available, true);
  assert.equal(stagedFile.scopeText, '仅限文件 src/dual.js 的已暂存部分');
  assert.equal(stagedFile.scope.groups[0], 'staged');
  assert.match(stagedFile.text, /范围：仅限文件 src\/dual\.js 的已暂存部分/);
  assert.match(stagedFile.text, /相对路径：src\/dual\.js/);
  const stagedFeedback = buildGitPromptFeedback({
    action: stagedFile,
    status: 'success',
    channel: { channel: 'browser', label: '浏览器剪贴板（navigator.clipboard.writeText）' },
  });
  assert.match(stagedFeedback.note, /仅限文件 src\/dual\.js 的已暂存部分/);
  assert.equal(selectGitFile(dual.state, { group: 'unstaged', path: 'src/dual.js' }).accepted, true);
  const unstagedFile = modelOf(dual).byId.reviewFile;
  assert.equal(unstagedFile.scopeText, '仅限文件 src/dual.js 的未暂存部分');
  assert.equal(unstagedFile.scope.groups[0], 'unstaged');
  assert.match(unstagedFile.text, /相对路径：src\/dual\.js/);

  const conflict = loadContext({
    status: statusPayload({
      groups: { conflict: [entry('conflict', 'src/c.js', { oldPath: 'src/old.js' })] },
    }),
  });
  assert.equal(selectGitFile(conflict.state, { group: 'conflict', path: 'src/c.js' }).accepted, true);
  const conflictFile = modelOf(conflict).byId.reviewFile;
  assert.equal(conflictFile.available, true);
  assert.equal(conflictFile.scopeText, '仅限文件 src/c.js 的合并冲突部分');
  assert.match(conflictFile.text, /范围：仅限文件 src\/c\.js 的合并冲突部分/);
  assert.match(conflictFile.text, /原路径：src\/old\.js/);
  assert.match(conflictFile.text, /存在合并冲突，请重点关注冲突内容/);

  const unborn = loadContext({
    status: statusPayload({
      repoState: 'unborn',
      head: null,
      shortHead: null,
      groups: { untracked: [entry('untracked', 'notes.txt')] },
    }),
  });
  assert.deepEqual(reasonsOf(modelOf(unborn)), {
    reviewAll: '', summaryAll: '', commit: '', commitStaged: GIT_PROMPT_REASONS.noStaged,
  });
  const feedback = buildGitPromptFeedback({
    action: modelOf(unborn).byId.reviewAll,
    status: 'success',
    channel: { channel: 'browser', label: '浏览器剪贴板（navigator.clipboard.writeText）' },
  });
  assert.match(feedback.note, /审查全部/);
  assert.match(feedback.note, /全部未提交改动/);
  assert.match(feedback.note, /浏览器剪贴板/);
});

test('子目录缺失、Git 不可用、读取错误与截断只呈现模型状态，不补范围也不伪称可复制', () => {
  const subdirStatus = statusPayload({
    repoState: 'subdir-missing',
    scopePrefix: 'packages/panel/',
    message: '观测工作树中不存在子目录 packages/panel/',
    groups: { staged: [entry('staged', 'src/a.js')] },
  });
  const subdir = loadContext({ status: subdirStatus });
  const subdirModel = modelOf(subdir);
  assert.ok(subdirModel.toolbar.every((item) => item.available === false && item.disabledReason));
  assert.ok(subdirModel.toolbar.every((item) => item.text === undefined));
  assert.ok(subdirModel.target.display.lines.length >= 2, '子目录缺失时仍显示当前项目与观测目标说明');
  assert.ok(subdirModel.target.display.lines.some((line) => /执行目录不可用/.test(line)));

  for (const [repoState, message, errorCode] of [
    ['git-unavailable', '未找到 git', null],
    ['git-error', '仓库读取失败', 'FATAL'],
  ]) {
    const status = statusPayload({
      repoState,
      message,
      errorCode,
      groups: { staged: [entry('staged', 'src/a.js')] },
    });
    const model = modelOf(loadContext({ status }));
    assert.ok(model.toolbar.every((item) => item.available === false && item.disabledReason));
    assert.ok(model.fileRow.every((item) => item.available === false));
    const failure = buildGitPromptFeedback({
      action: model.toolbar[0],
      status: 'failed',
      error: new Error(model.toolbar[0].disabledReason),
      pendingId: 'failed-1',
    });
    assert.equal(failure.ok, false);
    assert.equal('canViewText' in failure, false);
    assert.doesNotMatch(failure.note, /已复制/);
  }

  const truncated = modelOf(loadContext({
    status: statusPayload({
      groups: { unstaged: [entry('unstaged', 'src/a.js')] },
      entriesTruncated: true,
      counts: { total: 200, shown: 1 },
    }),
  }));
  assert.deepEqual(truncated.notices, [GIT_PROMPT_ENTRIES_TRUNCATED_NOTICE]);
  assert.equal(truncated.byId.reviewAll.available, true);
  assert.equal(truncated.byId.reviewAll.text.includes('相对路径：src/a.js'), false,
    '截断提示不缩小范围也不补查嵌入文件清单');
  assert.equal(truncated.byId.reviewAll.scopeText, '全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）');
});

test('刷新消失的选择清空文件动作与待用结果，已复制成功的文本不再被追踪', () => {
  const before = loadContext({
    status: statusPayload({
      groups: { staged: [entry('staged', 'src/a.js')] },
    }),
  });
  assert.equal(selectGitFile(before.state, { group: 'staged', path: 'src/a.js' }).accepted, true);
  stageGitPromptResult(before.state, {
    id: 'failed-file',
    kind: 'file',
    group: 'staged',
    path: 'src/a.js',
    text: 'old failed prompt',
  });
  stageGitPromptResult(before.state, { id: 'copied-file', kind: 'file', group: 'staged', path: 'src/a.js', text: 'copied' });
  assert.equal(markGitPromptResultCopied(before.state, 'copied-file').found, true);
  const failedFeedback = buildGitPromptFeedback({
    action: modelOf(before).byId.reviewFile,
    status: 'failed',
    error: new Error('写剪贴板被拒绝'),
    pendingId: 'failed-file',
  });

  const generation = beginGitSnapshotRequest(before.state);
  const applied = applyGitSnapshot(before.state, generation, {
    status: statusPayload({ groups: {} }),
    commits: [],
  });
  assert.equal(applied.applied, true);
  assert.equal(before.state.selection.file, null);
  assert.deepEqual(applied.clearedPromptIds, ['failed-file']);
  assert.equal(applied.clearedSelection.file.path, 'src/a.js');
  assert.ok(applied.notice?.message);
  assert.equal(failedFeedback.pendingId, 'failed-file');
  assert.equal(modelOf(before).fileRow[0].disabledReason, GIT_PROMPT_REASONS.noFileSelected);
  assert.equal(modelOf(before).byId.reviewFile.available, false);
  assert.equal(before.state.pendingPrompts.length, 0, '已复制成功项不再保留待用作废记录');
});

test('指定提交审查随共享选择改选作废，刷新移除提交后清空旧选择与待用结果并提示', () => {
  const first = '1111111111111111111111111111111111111111';
  const second = '2222222222222222222222222222222222222222';
  const commits = [
    { hash: first, shortHash: '1111111', subject: 'first' },
    { hash: second, shortHash: '2222222', subject: 'second' },
  ];
  const context = loadContext({
    commits,
    status: statusPayload({ groups: { unstaged: [entry('unstaged', 'src/worktree-only.js')] } }),
  });
  const detail = (hash) => ({
    hash,
    files: [{ status: 'M', path: 'src/commit-only.js', oldPath: null }],
    filesTruncated: false,
    totalFileCount: 1,
  });
  assert.equal(selectGitCommit(context.state, first).accepted, true);
  const firstAction = modelOf(context, {
    subtab: 'history',
    selection: { commit: first },
    commitDetail: detail(first),
  }).byId.reviewCommit;
  assert.equal(firstAction.available, true);
  assert.ok(firstAction.text.includes(`完整 SHA：${first}`));
  assert.ok(firstAction.text.endsWith(`\n${firstAction.boundary}`));
  assert.doesNotMatch(firstAction.text, /src\/commit-only\.js|src\/worktree-only\.js|\bdiff\b/i);

  stageGitPromptResult(context.state, {
    id: 'failed-first-commit',
    kind: 'commit',
    hash: first,
    text: firstAction.text,
  });
  const switched = selectGitCommit(context.state, second);
  assert.equal(switched.changed, true);
  assert.deepEqual(switched.clearedPromptIds, ['failed-first-commit']);
  assert.equal(context.state.selection.commit, second);
  assert.equal(context.state.pendingPrompts.length, 0);

  stageGitPromptResult(context.state, {
    id: 'failed-second-commit',
    kind: 'commit',
    hash: second,
    text: 'old commit review',
  });
  const generation = beginGitSnapshotRequest(context.state);
  const refreshed = applyGitSnapshot(context.state, generation, {
    status: statusPayload({ groups: { unstaged: [entry('unstaged', 'src/worktree-only.js')] } }),
    commits: [{ hash: first, shortHash: '1111111', subject: 'first' }],
  });
  assert.equal(refreshed.applied, true);
  assert.deepEqual(refreshed.clearedPromptIds, ['failed-second-commit']);
  assert.equal(refreshed.clearedSelection.commit, second);
  assert.equal(context.state.selection.commit, null);
  assert.equal(context.state.pendingPrompts.length, 0);
  assert.match(refreshed.notice.message, /提示词结果已清空/);
  const afterRemoval = modelOf(context, {
    subtab: 'history',
    commitDetail: detail(second),
  }).byId.reviewCommit;
  assert.equal(afterRemoval.available, false);
  assert.equal(afterRemoval.disabledReason, GIT_PROMPT_REASONS.noCommitSelected);
  assert.equal(afterRemoval.text, undefined);
});
