import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyGitSnapshot,
  beginGitSnapshotRequest,
  createGitTargetContext,
  markGitPromptResultCopied,
  selectGitCommit,
  selectGitFile,
  stageGitPromptResult,
} from '../git-view-state.mjs';
import { buildForClipboard } from '../prompts.mjs';
import { loadPromptConfiguration } from '../prompt-templates.mjs';
import {
  GIT_PROMPT_COMMIT_BOUNDARY,
  GIT_PROMPT_CONFLICT_NOTICE,
  GIT_PROMPT_READ_ONLY_BOUNDARY,
  GIT_PROMPT_REASONS,
  buildGitPromptPreview,
  getGitPromptAction,
  getGitPromptModel,
} from '../git-prompt-model.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const defaultConfiguration = (await loadPromptConfiguration(extensionDirectory)).config;

function entry(group, path, extra = {}) {
  return {
    group,
    code: group === 'untracked' ? '?' : (group === 'conflict' ? 'U' : 'M'),
    path,
    oldPath: null,
    hasBothSides: false,
    isSubmodule: false,
    ...extra,
  };
}

function statusPayload(overrides = {}) {
  return {
    root: 'E:/repo',
    repoState: 'ready',
    message: null,
    errorCode: null,
    scopePrefix: '',
    toplevel: 'E:/repo',
    worktrees: [
      { id: 'wt_current', path: 'E:/repo', isCurrent: true, available: true },
      { id: 'wt_linked', path: 'E:/repo-wt', isCurrent: false, available: true },
    ],
    currentWorktreeId: 'wt_current',
    observedWorktreeId: 'wt_current',
    worktreeFallback: null,
    groups: {
      conflict: [],
      staged: [entry('staged', 'src/a.js')],
      unstaged: [entry('unstaged', 'src/b.js')],
      untracked: [entry('untracked', 'notes.txt')],
    },
    counts: { conflict: 0, staged: 1, unstaged: 1, untracked: 1, total: 3, shown: 3 },
    entriesTruncated: false,
    isClean: false,
    head: '1111111111111111111111111111111111111111',
    shortHead: '1111111',
    branch: 'main',
    detached: false,
    ...overrides,
  };
}

function commitsPayload() {
  return [
    { hash: '1111111111111111111111111111111111111111', shortHash: '1111111', subject: 'first' },
    { hash: '2222222222222222222222222222222222222222', shortHash: '2222222', subject: 'second' },
  ];
}

function loadContext({
  projectRoot = 'E:/repo',
  worktreeId,
  status = statusPayload(),
  commits = commitsPayload(),
} = {}) {
  const state = createGitTargetContext({ projectRoot, worktreeId });
  const generation = beginGitSnapshotRequest(state);
  applyGitSnapshot(state, generation, { status, commits });
  return state;
}

function mixedStatus(overrides = {}) {
  return statusPayload({
    groups: {
      conflict: [entry('conflict', 'src/conflict.js', {
        oldPath: 'src/legacy/conflict.js',
        conflictType: 'both modified',
      })],
      staged: [entry('staged', 'src/a.js')],
      unstaged: [entry('unstaged', 'src/a.js'), entry('unstaged', 'src/b.js')],
      untracked: [entry('untracked', 'notes.txt')],
    },
    counts: { conflict: 1, staged: 1, unstaged: 2, untracked: 1, total: 5, shown: 5 },
    ...overrides,
  });
}

test('审查全部默认正文后追加执行目录、全部未提交范围、冲突提醒与只读边界', () => {
  const state = loadContext({ status: mixedStatus() });
  const result = getGitPromptAction({
    context: state,
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'uncommitted',
  }, 'reviewAll');

  assert.equal(result.available, true);
  assert.equal(result.label, '审查全部');
  assert.equal(result.templateId, 'git.review');
  assert.equal(result.text, [
    '请审查下面的改动，按严重程度列出有依据的问题、影响及文件位置。没有发现问题时说明剩余风险。',
    '',
    '执行目录：E:/repo',
    '范围：全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）',
    '存在合并冲突，请重点关注冲突内容。',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
  assert.equal(result.conflictWarning, true);
  assert.deepEqual(result.scope.groups, ['conflict', 'staged', 'unstaged', 'untracked']);
  assert.equal(result.scope.kind, 'allUncommitted');
  assert.equal(result.disabledReason, '');
});

test('总结全部复用总结正文并追加全部未提交范围、冲突提醒与只读边界', () => {
  const state = loadContext({ status: mixedStatus() });
  const result = getGitPromptAction({
    context: state,
    configuration: defaultConfiguration,
    isNarrow: true,
    subtab: 'uncommitted',
  }, 'summaryAll');

  assert.equal(result.available, true);
  assert.equal(result.label, '总结全部');
  assert.equal(result.templateId, 'git.summary');
  assert.equal(result.text, [
    '请按目的总结下面的改动，列出用户可见的变化、涉及的模块和待确认事项。',
    '',
    '执行目录：E:/repo',
    '范围：全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）',
    '存在合并冲突，请重点关注冲突内容。',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
});

test('提交与提交已暂存共用提交正文并分别写明排除冲突与仅已暂存范围', () => {
  const state = loadContext();
  const commit = getGitPromptAction({ context: state, configuration: defaultConfiguration }, 'commit');
  const staged = getGitPromptAction({ context: state, configuration: defaultConfiguration }, 'commitStaged');

  assert.equal(commit.available, true);
  assert.equal(staged.available, true);
  assert.equal(commit.templateId, 'git.commit');
  assert.equal(staged.templateId, 'git.commit');
  assert.equal(commit.scope.kind, 'commitAll');
  assert.deepEqual(commit.scope.groups, ['staged', 'unstaged', 'untracked']);
  assert.equal(commit.scope.includeConflicts, false);
  assert.equal(staged.scope.kind, 'commitStaged');
  assert.deepEqual(staged.scope.groups, ['staged']);
  assert.equal(commit.text, [
    '请提交下面范围内的改动。如果包含多个独立主题，可以分成多批提交。',
    '',
    '执行目录：E:/repo',
    '范围：全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）',
    GIT_PROMPT_COMMIT_BOUNDARY,
  ].join('\n'));
  assert.equal(staged.text, [
    '请提交下面范围内的改动。如果包含多个独立主题，可以分成多批提交。',
    '',
    '执行目录：E:/repo',
    '范围：仅限本目录内已暂存的部分（不含未暂存、未跟踪和未解决冲突）',
    GIT_PROMPT_COMMIT_BOUNDARY,
  ].join('\n'));
  for (const result of [commit, staged]) {
    assert.doesNotMatch(result.text, /只读|禁止提交|不能提交|不要提交|\bskill\b|中文/i);
    assert.equal(result.text.includes('可以分成多批提交'), true);
  }
  assert.equal(commit.text.includes(GIT_PROMPT_READ_ONLY_BOUNDARY), false);
  assert.equal(staged.text.includes(GIT_PROMPT_READ_ONLY_BOUNDARY), false);
});

test('工具栏四个动作按干净、仅未暂存、冲突和首次提交前的状态给出完整禁用原因', () => {
  const modelOf = (state) => getGitPromptModel({ context: state, configuration: defaultConfiguration });
  const reasons = (state) => Object.fromEntries(
    modelOf(state).toolbar.map((item) => [item.id, item.available ? '' : item.disabledReason]),
  );

  const clean = loadContext({
    status: statusPayload({
      groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
      counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
      isClean: true,
    }),
    commits: [],
  });
  assert.deepEqual(reasons(clean), {
    reviewAll: GIT_PROMPT_REASONS.noChanges,
    summaryAll: GIT_PROMPT_REASONS.noChanges,
    commit: GIT_PROMPT_REASONS.noChanges,
    commitStaged: GIT_PROMPT_REASONS.noChanges,
  });
  for (const item of modelOf(clean).toolbar) assert.equal(item.text, undefined);

  const unstagedOnly = loadContext({
    status: statusPayload({
      groups: { conflict: [], staged: [], unstaged: [entry('unstaged', 'src/b.js')], untracked: [] },
      counts: { conflict: 0, staged: 0, unstaged: 1, untracked: 0, total: 1, shown: 1 },
    }),
  });
  assert.deepEqual(reasons(unstagedOnly), {
    reviewAll: '',
    summaryAll: '',
    commit: '',
    commitStaged: GIT_PROMPT_REASONS.noStaged,
  });

  const conflicted = loadContext({ status: mixedStatus() });
  assert.deepEqual(reasons(conflicted), {
    reviewAll: '',
    summaryAll: '',
    commit: GIT_PROMPT_REASONS.conflict,
    commitStaged: GIT_PROMPT_REASONS.conflict,
  });

  const unbornDirty = loadContext({
    status: statusPayload({
      repoState: 'unborn',
      head: null,
      shortHead: null,
      groups: { conflict: [], staged: [], unstaged: [], untracked: [entry('untracked', 'notes.txt')] },
      counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 1, total: 1, shown: 1 },
    }),
    commits: [],
  });
  assert.deepEqual(reasons(unbornDirty), {
    reviewAll: '',
    summaryAll: '',
    commit: '',
    commitStaged: GIT_PROMPT_REASONS.noStaged,
  });

  const unbornClean = loadContext({
    status: statusPayload({
      repoState: 'unborn',
      head: null,
      shortHead: null,
      groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
      counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
      isClean: true,
    }),
    commits: [],
  });
  assert.deepEqual(reasons(unbornClean), {
    reviewAll: GIT_PROMPT_REASONS.noChanges,
    summaryAll: GIT_PROMPT_REASONS.noChanges,
    commit: GIT_PROMPT_REASONS.noChanges,
    commitStaged: GIT_PROMPT_REASONS.noChanges,
  });
});

test('文件级审查只取所选行所属分组，重命名的冲突文件附原路径并提醒关注冲突', () => {
  const state = loadContext({ status: mixedStatus() });
  const selection = { file: { group: 'conflict', path: 'src/conflict.js' } };
  const result = getGitPromptModel({
    context: state,
    selection,
    configuration: defaultConfiguration,
  }).byId.reviewFile;

  assert.equal(result.available, true);
  assert.equal(result.label, '审查此文件');
  assert.equal(result.templateId, 'git.review');
  assert.equal(result.kind, 'file');
  assert.equal(result.group, 'conflict');
  assert.equal(result.path, 'src/conflict.js');
  assert.equal(result.oldPath, 'src/legacy/conflict.js');
  assert.deepEqual(result.scope.groups, ['conflict']);
  assert.deepEqual(result.scope.paths, ['src/conflict.js']);
  assert.equal(result.scope.oldPath, 'src/legacy/conflict.js');
  assert.equal(result.scope.includeConflicts, true);
  assert.equal(result.text, [
    '请审查下面的改动，按严重程度列出有依据的问题、影响及文件位置。没有发现问题时说明剩余风险。',
    '',
    '执行目录：E:/repo',
    '范围：仅限文件 src/conflict.js 的合并冲突部分',
    '相对路径：src/conflict.js',
    '原路径：src/legacy/conflict.js',
    '存在合并冲突，请重点关注冲突内容。',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
});

test('同一文件的已暂存与未暂存行分别生成各自分组范围，全局动作不因文件选择缩小', () => {
  const state = loadContext();
  const shared = statusPayload({
    groups: {
      conflict: [],
      staged: [entry('staged', 'src/a.js')],
      unstaged: [entry('unstaged', 'src/a.js'), entry('unstaged', 'src/b.js')],
      untracked: [],
    },
    counts: { conflict: 0, staged: 1, unstaged: 2, untracked: 0, total: 3, shown: 3 },
  });
  const sharedState = loadContext({ status: shared });
  const staged = getGitPromptAction({
    context: sharedState,
    selection: { file: { group: 'staged', path: 'src/a.js' } },
    configuration: defaultConfiguration,
  }, 'summaryFile');
  const unstaged = getGitPromptAction({
    context: sharedState,
    selection: { file: { group: 'unstaged', path: 'src/a.js' } },
    configuration: defaultConfiguration,
  }, 'summaryFile');

  assert.equal(staged.available, true);
  assert.equal(unstaged.available, true);
  assert.equal(staged.group, 'staged');
  assert.equal(unstaged.group, 'unstaged');
  assert.equal(staged.text, [
    '请按目的总结下面的改动，列出用户可见的变化、涉及的模块和待确认事项。',
    '',
    '执行目录：E:/repo',
    '范围：仅限文件 src/a.js 的已暂存部分',
    '相对路径：src/a.js',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
  assert.equal(unstaged.text, [
    '请按目的总结下面的改动，列出用户可见的变化、涉及的模块和待确认事项。',
    '',
    '执行目录：E:/repo',
    '范围：仅限文件 src/a.js 的未暂存部分',
    '相对路径：src/a.js',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
  assert.equal(staged.conflictWarning, false);
  assert.equal(unstaged.conflictWarning, false);

  const global = getGitPromptAction({
    context: sharedState,
    selection: { file: { group: 'staged', path: 'src/a.js' } },
    configuration: defaultConfiguration,
  }, 'reviewAll');
  assert.equal(global.available, true);
  assert.deepEqual(global.scope.groups, ['conflict', 'staged', 'unstaged', 'untracked']);
  assert.equal(global.text, [
    '请审查下面的改动，按严重程度列出有依据的问题、影响及文件位置。没有发现问题时说明剩余风险。',
    '',
    '执行目录：E:/repo',
    '范围：全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
  assert.equal(state.target.available, true);
});

test('文件级动作在未选文件或选择不在可操作分组时禁用并说明原因', () => {
  const state = loadContext({ status: mixedStatus() });
  const noSelection = getGitPromptModel({ context: state, configuration: defaultConfiguration });
  assert.equal(noSelection.fileRow[0].available, false);
  assert.equal(noSelection.fileRow[0].disabledReason, GIT_PROMPT_REASONS.noFileSelected);
  assert.equal(noSelection.fileRow[1].disabledReason, GIT_PROMPT_REASONS.noFileSelected);
  assert.equal(noSelection.fileRow[0].text, undefined);

  const missing = getGitPromptModel({
    context: state,
    selection: { file: { group: 'staged', path: 'src/gone.js' } },
    configuration: defaultConfiguration,
  });
  assert.equal(missing.fileRow[0].available, false);
  assert.equal(missing.fileRow[0].disabledReason, GIT_PROMPT_REASONS.fileMissing);
  assert.equal(missing.fileRow[1].disabledReason, GIT_PROMPT_REASONS.fileMissing);

  const invalidGroup = getGitPromptAction({
    context: state,
    selection: { file: { group: 'unknown', path: 'src/a.js' } },
    configuration: defaultConfiguration,
  }, 'reviewFile');
  assert.equal(invalidGroup.available, false);
  assert.equal(invalidGroup.disabledReason, GIT_PROMPT_REASONS.fileMissing);

  const untracked = getGitPromptAction({
    context: state,
    selection: { file: { group: 'untracked', path: 'notes.txt' } },
    configuration: defaultConfiguration,
  }, 'summaryFile');
  assert.equal(untracked.available, true);
  assert.equal(untracked.text, [
    '请按目的总结下面的改动，列出用户可见的变化、涉及的模块和待确认事项。',
    '',
    '执行目录：E:/repo',
    '范围：仅限文件 notes.txt 的未跟踪部分',
    '相对路径：notes.txt',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
});

test('审查指定提交只在宽栏历史且所选提交在本目录确有变更时生成固定完整 SHA 的只读提示词', () => {
  const state = loadContext({
    projectRoot: 'E:/repo/packages/app',
    worktreeId: 'wt_linked',
    status: statusPayload({
      root: 'E:/repo/packages/app',
      toplevel: 'E:/repo-wt',
      scopePrefix: 'packages/app',
      observedWorktreeId: 'wt_linked',
    }),
  });
  const commit = commitsPayload()[0];
  const detail = {
    hash: commit.hash,
    files: [{ status: 'M', path: 'src/a.js', oldPath: null }],
    filesTruncated: false,
    totalFileCount: 1,
  };
  const result = getGitPromptAction({
    context: state,
    selection: { file: null, commit: commit.hash },
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'history',
    commitDetail: detail,
  }, 'reviewCommit');

  assert.equal(result.available, true);
  assert.equal(result.label, '复制审查提示词');
  assert.equal(result.templateId, 'git.reviewCommit');
  assert.equal(result.kind, 'commit');
  assert.equal(result.hash, commit.hash);
  assert.equal(result.sha, commit.hash);
  assert.equal(result.scope.kind, 'commit');
  assert.equal(result.scope.commitHash, commit.hash);
  assert.equal(result.scope.includeWorkingTree, false);
  assert.equal(result.scope.includeConflicts, false);
  assert.deepEqual(result.scope.groups, []);
  assert.equal(result.text, [
    '请审查下面指定提交在项目内的全部变更，按严重程度列出问题、证据和文件位置。不要混入工作区改动。',
    '',
    '观测工作树：E:/repo-wt',
    '项目相对子目录：packages/app',
    '执行目录：E:/repo-wt/packages/app',
    '范围：仅限指定提交在本目录内的全部变更（排除工作区改动和其他提交）',
    `完整 SHA：${commit.hash}`,
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
  assert.equal(result.text.includes('示例提交'), false);
  assert.equal(result.text.includes('src/a.js'), false);
  assert.equal(result.text.includes('当前项目（票据归属）'), false);
  assert.equal(result.text.includes('票据归属'), false);
});

test('审查指定提交在窄栏、未选提交、非历史、尚无首次提交、详情未就绪和无项目内变更时禁用', () => {
  const state = loadContext();
  const commit = commitsPayload()[0];
  const detail = {
    hash: commit.hash,
    files: [{ status: 'M', path: 'src/a.js', oldPath: null }],
    filesTruncated: false,
    totalFileCount: 1,
  };
  const action = (overrides = {}) => getGitPromptAction({
    context: state,
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'history',
    ...overrides,
  }, 'reviewCommit');

  assert.equal(action({ isNarrow: true, selection: { commit: commit.hash }, commitDetail: detail }).disabledReason,
    GIT_PROMPT_REASONS.narrowCommit);
  assert.equal(action({ subtab: 'uncommitted', selection: { commit: commit.hash }, commitDetail: detail }).disabledReason,
    GIT_PROMPT_REASONS.notHistory);
  assert.equal(action({ commitDetail: detail }).disabledReason, GIT_PROMPT_REASONS.noCommitSelected);
  assert.equal(action({ selection: { commit: commit.hash } }).disabledReason,
    GIT_PROMPT_REASONS.commitDetailPending);
  assert.equal(action({
    selection: { commit: commit.hash },
    commitDetail: { ...detail, files: [], totalFileCount: 0 },
  }).disabledReason, GIT_PROMPT_REASONS.commitNoChanges);
  assert.equal(action({
    selection: { commit: '3333333333333333333333333333333333333333' },
    commitDetail: { ...detail, hash: '3333333333333333333333333333333333333333' },
  }).disabledReason, GIT_PROMPT_REASONS.commitMissing);
  assert.equal(action({
    selection: { commit: commit.hash },
    commitDetail: { ...detail, hash: '4444444444444444444444444444444444444444' },
  }).disabledReason, GIT_PROMPT_REASONS.commitDetailPending);

  const unborn = loadContext({
    status: statusPayload({
      repoState: 'unborn',
      head: null,
      shortHead: null,
      groups: { conflict: [], staged: [], unstaged: [], untracked: [entry('untracked', 'notes.txt')] },
      counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 1, total: 1, shown: 1 },
    }),
    commits: [],
  });
  const unbornResult = getGitPromptAction({
    context: unborn,
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'history',
  }, 'reviewCommit');
  assert.equal(unbornResult.available, false);
  assert.equal(unbornResult.disabledReason, GIT_PROMPT_REASONS.unborn);
  assert.equal(getGitPromptAction({
    context: unborn,
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'uncommitted',
  }, 'reviewAll').available, true);
});

test('读取指定提交详情失败时禁用并说明读取失败原因，不误报为仍在加载', () => {
  const state = loadContext();
  const commit = commitsPayload()[0];
  const result = getGitPromptAction({
    context: state,
    selection: { commit: commit.hash },
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'history',
    commitDetail: null,
    commitDetailError: 'fatal: unable to read commit object',
  }, 'reviewCommit');

  assert.equal(result.available, false);
  assert.equal(result.disabledReason, GIT_PROMPT_REASONS.commitDetailError);
  assert.equal(result.text, undefined);
  assert.doesNotMatch(result.disabledReason, /正在读取|请稍后/);
});

test('观测目标不可用或不存在的状态禁用全部动作并保留明确原因，不回退到仓库根目录', () => {
  const cases = [
    {
      state: loadContext({
        status: statusPayload({
          repoState: 'not-a-repo',
          toplevel: null,
          groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
          counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
          isClean: true,
        }),
        commits: [],
      }),
      reason: '当前目录不是 Git 仓库。',
    },
    {
      state: loadContext({
        status: statusPayload({
          repoState: 'git-unavailable',
          toplevel: null,
          groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
          counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
          isClean: true,
        }),
        commits: [],
      }),
      reason: '未找到可用的 Git，无法读取仓库状态。',
    },
    {
      state: loadContext({
        status: statusPayload({
          repoState: 'git-error',
          message: '读取失败：权限不足',
          errorCode: 'GIT_ERROR',
          toplevel: null,
          groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
          counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
          isClean: true,
        }),
        commits: [],
      }),
      reason: '读取失败：权限不足',
    },
    {
      state: loadContext({
        projectRoot: 'E:/repo/packages/app',
        worktreeId: 'wt_linked',
        status: statusPayload({
          root: 'E:/repo/packages/app',
          repoState: 'subdir-missing',
          message: '该工作树中不存在子目录 `packages/app`，未放宽至全仓查看。',
          toplevel: 'E:/repo-wt',
          scopePrefix: 'packages/app',
          observedWorktreeId: 'wt_linked',
          groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
          counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
          isClean: true,
        }),
        commits: [],
      }),
      reason: '该工作树中不存在子目录 `packages/app`，未放宽至全仓查看。',
    },
    {
      state: createGitTargetContext({ projectRoot: 'E:/repo' }),
      reason: GIT_PROMPT_REASONS.notLoaded,
    },
  ];
  for (const { state, reason } of cases) {
    const model = getGitPromptModel({
      context: state,
      configuration: defaultConfiguration,
      isNarrow: false,
      subtab: 'history',
    });
    for (const item of model.actions) {
      assert.equal(item.available, false, `${item.id} should be unavailable`);
      assert.equal(item.disabledReason, reason, `${item.id} reason`);
      assert.equal(item.text, undefined);
    }
    assert.match(reason, /仓库|Git|目录|读取|尚未加载/);
  }
});

test('展示截断只给出截断提示，不缩小范围，也不额外补查或嵌入 Diff', () => {
  const truncated = loadContext({
    status: statusPayload({
      groups: {
        conflict: [],
        staged: [entry('staged', 'src/a.js')],
        unstaged: [entry('unstaged', 'src/b.js')],
        untracked: [],
      },
      counts: { conflict: 0, staged: 1, unstaged: 1, untracked: 5, total: 7, shown: 2 },
      entriesTruncated: true,
    }),
  });
  const model = getGitPromptModel({ context: truncated, configuration: defaultConfiguration });
  assert.equal(model.byId.reviewAll.available, true);
  assert.equal(model.byId.commit.available, true);
  assert.equal(model.byId.reviewAll.scope.kind, 'allUncommitted');
  assert.match(model.byId.reviewAll.notices.join('\n'), /截断/);
  assert.equal(model.byId.reviewAll.text, [
    '请审查下面的改动，按严重程度列出有依据的问题、影响及文件位置。没有发现问题时说明剩余风险。',
    '',
    '执行目录：E:/repo',
    '范围：全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
  assert.equal(/\bdiff\b/i.test(model.byId.reviewAll.text), false);
  assert.equal(model.byId.commit.notices.length, 1);

  const commit = commitsPayload()[0];
  const commitResult = getGitPromptAction({
    context: truncated,
    selection: { commit: commit.hash },
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'history',
    commitDetail: {
      hash: commit.hash,
      files: [{ status: 'M', path: 'src/a.js', oldPath: null }],
      filesTruncated: true,
      totalFileCount: 501,
    },
  }, 'reviewCommit');
  assert.equal(commitResult.available, true);
  assert.match(commitResult.notices.join('\n'), /截断/);
  assert.equal(commitResult.text.includes('src/a.js'), false);
  assert.equal(commitResult.scope.kind, 'commit');
});

test('未提交按钮禁用时仍保留范围文本，冲突状态输出全局提示且不改写提示词边界', () => {
  const cleanState = loadContext({
    status: statusPayload({
      groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
      counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
      isClean: true,
    }),
  });
  const cleanModel = getGitPromptModel({ context: cleanState, configuration: defaultConfiguration });
  assert.deepEqual(cleanModel.notices, [], '正常可用且无异常时不产生全局提示');
  assert.equal(cleanModel.byId.reviewAll.available, false);
  assert.equal(cleanModel.byId.reviewAll.scopeText, '全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）');
  assert.equal(cleanModel.byId.commit.scopeText,
    '全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）');
  assert.equal(cleanModel.byId.commitStaged.scopeText,
    '仅限本目录内已暂存的部分（不含未暂存、未跟踪和未解决冲突）');

  const state = loadContext({ status: mixedStatus() });
  const model = getGitPromptModel({ context: state, configuration: defaultConfiguration });
  assert.ok(model.notices.includes(GIT_PROMPT_CONFLICT_NOTICE));
  assert.equal(model.byId.commit.available, false);
  assert.equal(model.byId.commit.scopeText,
    '全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）');
  assert.match(model.byId.reviewAll.text, /执行目录：E:\/repo/);
  assert.match(model.byId.reviewAll.text, /存在合并冲突，请重点关注冲突内容/);
  assert.ok(model.byId.reviewAll.text.endsWith(`\n${GIT_PROMPT_READ_ONLY_BOUNDARY}`));
});

test('四份 Git 模板的示例预览使用代表性上下文并展示追加后的完整结果', () => {
  const sampleLines = [
    '观测工作树：D:/worktrees/example',
    '执行目录：D:/worktrees/example',
  ];
  assert.equal(buildGitPromptPreview('git.review', defaultConfiguration), [
    '请审查下面的改动，按严重程度列出有依据的问题、影响及文件位置。没有发现问题时说明剩余风险。',
    '',
    ...sampleLines,
    '范围：仅限文件 src/conflict.js 的合并冲突部分',
    '相对路径：src/conflict.js',
    '原路径：src/legacy/conflict.js',
    '存在合并冲突，请重点关注冲突内容。',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
  assert.equal(buildGitPromptPreview('git.summary', defaultConfiguration), [
    '请按目的总结下面的改动，列出用户可见的变化、涉及的模块和待确认事项。',
    '',
    ...sampleLines,
    '范围：全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）',
    '存在合并冲突，请重点关注冲突内容。',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
  assert.equal(buildGitPromptPreview('git.commit', defaultConfiguration), [
    '请提交下面范围内的改动。如果包含多个独立主题，可以分成多批提交。',
    '',
    ...sampleLines,
    '范围：全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）',
    GIT_PROMPT_COMMIT_BOUNDARY,
  ].join('\n'));
  assert.equal(buildGitPromptPreview('git.reviewCommit', defaultConfiguration), [
    '请审查下面指定提交在项目内的全部变更，按严重程度列出问题、证据和文件位置。不要混入工作区改动。',
    '',
    ...sampleLines,
    '范围：仅限指定提交在本目录内的全部变更（排除工作区改动和其他提交）',
    '完整 SHA：0123456789abcdef0123456789abcdef01234567',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));

  const customConfiguration = {
    ...defaultConfiguration,
    overrides: { ...defaultConfiguration.overrides, 'git.review': '自定义任务正文：只看风险。' },
  };
  assert.equal(buildGitPromptPreview('git.review', customConfiguration), [
    '自定义任务正文：只看风险。',
    '',
    ...sampleLines,
    '范围：仅限文件 src/conflict.js 的合并冲突部分',
    '相对路径：src/conflict.js',
    '原路径：src/legacy/conflict.js',
    '存在合并冲突，请重点关注冲突内容。',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));
});

test('两条固定边界逐字固定，提交类允许分批且不出现只读或禁止提交', () => {
  assert.equal(
    GIT_PROMPT_READ_ONLY_BOUNDARY,
    '执行时只读取上述范围的实际内容。若目标失效或范围为空，请说明并停止，不得扩大范围。只读，不修改文件、不提交、不推送、不建票。',
  );
  assert.equal(
    GIT_PROMPT_COMMIT_BOUNDARY,
    '执行时只处理上述范围内的改动。若目标失效或范围为空，请说明并停止，不得扩大范围。不推送、不改动范围外内容、不建票。',
  );
  const state = loadContext({ status: mixedStatus() });
  const model = getGitPromptModel({ context: state, configuration: defaultConfiguration });
  for (const id of ['reviewAll', 'summaryAll']) {
    assert.ok(model.byId[id].text.endsWith(`\n${GIT_PROMPT_READ_ONLY_BOUNDARY}`), id);
    assert.doesNotMatch(model.byId[id].text, /可以分成多批提交/);
  }
  const commitState = loadContext();
  for (const id of ['commit', 'commitStaged']) {
    const result = getGitPromptAction({ context: commitState, configuration: defaultConfiguration }, id);
    assert.ok(result.text.endsWith(`\n${GIT_PROMPT_COMMIT_BOUNDARY}`), id);
    assert.doesNotMatch(result.text, /只读|禁止提交|不能提交|不要提交|\bskill\b|中文/i);
    assert.match(result.text, /可以分成多批提交/);
  }
});

test('七个入口共享四份模板身份，标签、分组与模板标识来自同一份目录数据', () => {
  const state = loadContext();
  const model = getGitPromptModel({
    context: state,
    selection: { file: { group: 'unstaged', path: 'src/b.js' }, commit: commitsPayload()[0].hash },
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'history',
    commitDetail: {
      hash: commitsPayload()[0].hash,
      files: [{ status: 'M', path: 'src/a.js', oldPath: null }],
      filesTruncated: false,
      totalFileCount: 1,
    },
  });
  assert.deepEqual(model.toolbar.map(({ id, label }) => [id, label]), [
    ['reviewAll', '审查全部'],
    ['summaryAll', '总结全部'],
    ['commit', '提交'],
    ['commitStaged', '提交已暂存'],
  ]);
  assert.deepEqual(model.fileRow.map(({ id, label }) => [id, label]), [
    ['reviewFile', '审查此文件'],
    ['summaryFile', '总结此文件'],
  ]);
  assert.deepEqual(model.historyCommit.map(({ id, label }) => [id, label]), [
    ['reviewCommit', '复制审查提示词'],
  ]);
  assert.equal(model.byId.reviewAll.templateId, 'git.review');
  assert.equal(model.byId.reviewFile.templateId, model.byId.reviewAll.templateId);
  assert.equal(model.byId.summaryAll.templateId, 'git.summary');
  assert.equal(model.byId.summaryFile.templateId, model.byId.summaryAll.templateId);
  assert.equal(model.byId.commit.templateId, 'git.commit');
  assert.equal(model.byId.commitStaged.templateId, model.byId.commit.templateId);
  assert.equal(model.byId.reviewCommit.templateId, 'git.reviewCommit');
  for (const item of model.actions) {
    assert.equal(item.available, true, item.id);
    assert.equal(typeof item.text, 'string');
  }
});

test('自定义模板只改变任务正文，共享片段与宿主技能引用解析作用于任务正文而非面板上下文', async () => {
  const state = loadContext();
  const calls = [];
  const resolve = async (name) => {
    calls.push(name);
    return { reference: name === 'tdd' ? '[$tdd](C:/tdd/SKILL.md)' : `$${name}` };
  };
  const configuration = {
    ...defaultConfiguration,
    overrides: {
      ...defaultConfiguration.overrides,
      'git.review': '只审查风险。\n{{shared:firstPrinciples}}\n请用 /tdd 和 /missing。',
      'shared.firstPrinciples': '先看影响面，再确认证据。',
    },
  };
  const build = (config) => getGitPromptAction({
    context: state,
    configuration: config,
    isNarrow: false,
    subtab: 'uncommitted',
  }, 'reviewAll');
  const result = await buildForClipboard(configuration, resolve, build);

  assert.deepEqual(calls, ['tdd', 'missing']);
  assert.equal(result.text, [
    '只审查风险。\n先看影响面，再确认证据。\n请用 [$tdd](C:/tdd/SKILL.md) 和 $missing。',
    '',
    '执行目录：E:/repo',
    '范围：全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）',
    GIT_PROMPT_READ_ONLY_BOUNDARY,
  ].join('\n'));

  const withoutResolver = await buildForClipboard(configuration, undefined, build);
  assert.equal(withoutResolver.text.split('\n')[0], '只审查风险。');
  assert.match(withoutResolver.text, /请用 \/tdd 和 \/missing。/);
  assert.doesNotMatch(withoutResolver.text, /只审查风险。[\s\S]*先看影响面[\s\S]*范围：仅限/);

  const editedBody = configuration.overrides['git.review'];
  const altered = {
    ...configuration,
    overrides: { ...configuration.overrides, 'git.review': `${editedBody}\n尝试改成只审查 src/a.js 并允许提交。` },
  };
  const alteredResult = build(altered);
  assert.ok(alteredResult.text.startsWith('只审查风险。'));
  assert.match(alteredResult.text, /执行目录：E:\/repo\n范围：全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）\n/);
  assert.ok(alteredResult.text.endsWith(`\n${GIT_PROMPT_READ_ONLY_BOUNDARY}`));
  assert.equal(alteredResult.scope.kind, 'allUncommitted');
  assert.equal(alteredResult.target.executionDir, 'E:/repo');
});

test('默认 Git 模板不调用技能引用解析，用户模板可经既有复制准备流程解析', async () => {
  const state = loadContext();
  const calls = [];
  const resolve = async (name) => {
    calls.push(name);
    return { reference: `$${name}` };
  };
  const build = (config) => getGitPromptAction({
    context: state,
    configuration: config,
    action: 'commit',
  });
  const result = await buildForClipboard(defaultConfiguration, resolve, build);
  assert.equal(result.available, true);
  assert.deepEqual(calls, []);
  assert.equal(result.text, [
    '请提交下面范围内的改动。如果包含多个独立主题，可以分成多批提交。',
    '',
    '执行目录：E:/repo',
    '范围：全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）',
    GIT_PROMPT_COMMIT_BOUNDARY,
  ].join('\n'));
});

test('生成结果可配合共享上下文的暂存、已复制与刷新作废纯状态', () => {
  const state = loadContext();
  const selected = selectGitFile(state, { group: 'unstaged', path: 'src/b.js' });
  assert.equal(selected.accepted, true);
  const fileResult = getGitPromptAction({
    context: state,
    configuration: defaultConfiguration,
    isNarrow: false,
    subtab: 'uncommitted',
  }, 'reviewFile');
  assert.equal(fileResult.available, true);
  assert.equal(fileResult.kind, 'file');
  assert.equal(fileResult.group, 'unstaged');
  assert.equal(fileResult.path, 'src/b.js');

  const stagedResult = stageGitPromptResult(state, fileResult);
  assert.equal(stagedResult.staged, true);
  assert.equal(state.pendingPrompts.length, 1);
  assert.equal(state.pendingPrompts[0].kind, 'file');
  assert.equal(state.pendingPrompts[0].group, 'unstaged');
  assert.equal(state.pendingPrompts[0].path, 'src/b.js');
  assert.equal(state.pendingPrompts[0].text, fileResult.text);
  const copied = markGitPromptResultCopied(state, stagedResult.id);
  assert.equal(copied.found, true);
  assert.equal(state.pendingPrompts.length, 0);

  const globalResult = getGitPromptAction({ context: state, configuration: defaultConfiguration }, 'reviewAll');
  const stagedGlobal = stageGitPromptResult(state, globalResult);
  selectGitFile(state, { group: 'staged', path: 'src/a.js' });
  assert.equal(state.pendingPrompts.some((item) => item.id === stagedGlobal.id), true);
  selectGitCommit(state, commitsPayload()[0].hash);
  assert.equal(state.pendingPrompts.some((item) => item.id === stagedGlobal.id), true);
  assert.equal(markGitPromptResultCopied(state, stagedGlobal.id).found, true);
});

test('外部变化后按最近一次加载快照生成，刷新后新快照重新计算并清空消失选择', () => {
  const originalStatus = statusPayload();
  const state = loadContext({ status: originalStatus });
  const before = getGitPromptAction({ context: state, configuration: defaultConfiguration }, 'commitStaged');
  assert.equal(before.available, true);
  assert.equal(before.scope.groups.includes('staged'), true);

  originalStatus.groups.staged = [];
  originalStatus.counts.staged = 0;
  originalStatus.counts.total -= 1;
  const unchanged = getGitPromptAction({ context: state, configuration: defaultConfiguration }, 'commitStaged');
  assert.equal(unchanged.available, true);
  assert.equal(unchanged.text, before.text);

  selectGitFile(state, { group: 'unstaged', path: 'src/b.js' });
  const selectedResult = getGitPromptAction({ context: state, configuration: defaultConfiguration }, 'summaryFile');
  assert.equal(selectedResult.available, true);
  const pending = stageGitPromptResult(state, selectedResult);

  const refreshedStatus = statusPayload({
    groups: {
      conflict: [],
      staged: [],
      unstaged: [entry('unstaged', 'src/other.js')],
      untracked: [],
    },
    counts: { conflict: 0, staged: 0, unstaged: 1, untracked: 0, total: 1, shown: 1 },
  });
  const generation = beginGitSnapshotRequest(state);
  const applied = applyGitSnapshot(state, generation, { status: refreshedStatus, commits: commitsPayload() });
  assert.equal(applied.applied, true);
  assert.deepEqual(applied.clearedPromptIds, [pending.id]);
  assert.equal(state.selection.file, null);
  assert.equal(state.pendingPrompts.length, 0);

  const after = getGitPromptAction({ context: state, configuration: defaultConfiguration }, 'commitStaged');
  assert.equal(after.available, false);
  assert.equal(after.disabledReason, GIT_PROMPT_REASONS.noStaged);
  const afterFile = getGitPromptAction({ context: state, configuration: defaultConfiguration }, 'summaryFile');
  assert.equal(afterFile.available, false);
  assert.equal(afterFile.disabledReason, GIT_PROMPT_REASONS.noFileSelected);
  const afterGlobal = getGitPromptAction({ context: state, configuration: defaultConfiguration }, 'reviewAll');
  assert.equal(afterGlobal.available, true);
  assert.match(afterGlobal.text, /范围：全部未提交改动/);
});
