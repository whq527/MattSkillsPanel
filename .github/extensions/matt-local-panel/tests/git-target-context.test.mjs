import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyGitAssociationResult,
  applyGitSnapshot,
  beginGitAssociationRequest,
  beginGitSnapshotRequest,
  clearGitAssociation,
  clearGitTargetNotice,
  createGitTargetContext,
  DEFAULT_WORKTREE_FALLBACK_MESSAGE,
  fallbackGitWorktree,
  GIT_TARGET_ASSOCIATION_CLEARED_MESSAGE,
  GIT_TARGET_PROMPT_CLEARED_MESSAGE,
  GIT_TARGET_SELECTION_CLEARED_MESSAGE,
  GIT_TARGET_WORKTREE_CHANGED_MESSAGE,
  getGitReturnSnapshot,
  markGitPromptResultCopied,
  saveGitReturnSnapshot,
  selectGitCommit,
  selectGitFile,
  stageGitPromptResult,
  switchGitProject,
  switchGitWorktree,
} from '../git-view-state.mjs';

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
      staged: [{ group: 'staged', code: 'M', path: 'src/a.js', oldPath: null }],
      unstaged: [{ group: 'unstaged', code: 'M', path: 'src/b.js', oldPath: null }],
      untracked: [{ group: 'untracked', code: '?', path: 'notes.txt', oldPath: null }],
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

function loadSnapshot(state, { status = statusPayload(), commits = commitsPayload() } = {}) {
  const generation = beginGitSnapshotRequest(state);
  return applyGitSnapshot(state, generation, { status, commits });
}

test('初始目标上下文区分项目根与尚未加载的观测目标', () => {
  const state = createGitTargetContext({ projectRoot: 'E:\\ai\\demo\\' });
  assert.equal(state.projectRoot, 'E:/ai/demo');
  assert.equal(state.target.projectRoot, 'E:/ai/demo');
  assert.equal(state.target.observedWorktreeRoot, null);
  assert.equal(state.target.relativeSubdir, '');
  assert.equal(state.target.executionDir, null);
  assert.equal(state.target.repoState, null);
  assert.equal(state.target.available, false);
  assert.equal(state.target.sameTarget, false);
  assert.equal(state.target.labels.project, '当前项目');
  assert.equal(state.target.labels.observedWorktree, '观测工作树');
  assert.equal(state.target.labels.executionDir, '执行目录');
  assert.equal(state.target.availability.git.available, false);
  assert.equal(state.target.availability.associations.available, false);
  assert.equal(state.target.availability.uncommittedActions.available, false);
  assert.equal(state.target.availability.commitReview.available, false);
  assert.match(state.target.availability.git.reason, /尚未加载/);
  assert.equal(state.snapshot.loaded, false);
  assert.deepEqual(state.snapshot.groups, { conflict: [], staged: [], unstaged: [], untracked: [] });
  assert.deepEqual(state.snapshot.commits, []);
  assert.deepEqual(state.selection, { file: null, commit: null });
  assert.equal(state.association.status, 'idle');
  assert.deepEqual(state.pendingPrompts, []);
  assert.equal(state.returnSnapshot, null);
});

test('加载 ready 快照后解析观测工作树根、相对子目录与执行目录，相同时简化显示', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  const generation = beginGitSnapshotRequest(state);
  const result = applyGitSnapshot(state, generation, { status: statusPayload(), commits: commitsPayload() });
  assert.equal(result.applied, true);
  assert.equal(result.stale, false);

  const target = state.target;
  assert.equal(target.repoState, 'ready');
  assert.equal(target.available, true);
  assert.equal(target.observedWorktreeRoot, 'E:/repo');
  assert.equal(target.relativeSubdir, '');
  assert.equal(target.executionDir, 'E:/repo');
  assert.equal(target.sameTarget, true);
  assert.equal(target.isOtherWorktree, false);
  assert.equal(target.observedWorktreeId, 'wt_current');
  assert.deepEqual(target.display.lines, ['执行目录：E:/repo']);
  assert.equal(target.display.mode, 'same');
  assert.equal(target.availability.git.available, true);
  assert.equal(target.availability.git.reason, '');
  assert.equal(target.availability.associations.available, true);
  assert.equal(target.availability.uncommittedActions.available, true);
  assert.equal(target.availability.commitReview.available, true);

  assert.equal(state.snapshot.loaded, true);
  assert.equal(state.snapshot.repoState, 'ready');
  assert.equal(state.snapshot.observedWorktreeRoot, 'E:/repo');
  assert.equal(state.snapshot.groups.staged.length, 1);
  assert.equal(state.snapshot.groups.unstaged.length, 1);
  assert.equal(state.snapshot.groups.untracked.length, 1);
  assert.equal(state.snapshot.groups.conflict.length, 0);
  assert.equal(state.snapshot.groups.staged[0].path, 'src/a.js');
  assert.equal(state.snapshot.commits.length, 2);
  assert.equal(state.snapshot.counts.total, 3);
  assert.equal(state.snapshot.entriesTruncated, false);
  assert.equal(state.snapshot.isClean, false);
});

test('项目位于仓库子目录且观测当前工作树时执行目录仍是项目目录', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo/packages/app' });
  const generation = beginGitSnapshotRequest(state);
  applyGitSnapshot(state, generation, {
    status: statusPayload({ root: 'E:/repo/packages/app', scopePrefix: 'packages/app' }),
    commits: commitsPayload(),
  });
  assert.equal(state.target.observedWorktreeRoot, 'E:/repo');
  assert.equal(state.target.relativeSubdir, 'packages/app');
  assert.equal(state.target.executionDir, 'E:/repo/packages/app');
  assert.equal(state.target.sameTarget, true);
  assert.equal(state.target.display.mode, 'same');
  assert.deepEqual(state.target.display.lines, ['执行目录：E:/repo/packages/app']);
});

test('观测关联工作树时分别给当前项目与观测目标标签，执行目录指向同相对子目录', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo/packages/app', worktreeId: 'wt_linked' });
  const generation = beginGitSnapshotRequest(state);
  applyGitSnapshot(state, generation, {
    status: statusPayload({
      root: 'E:/repo/packages/app',
      toplevel: 'E:/repo-wt',
      scopePrefix: 'packages/app',
      observedWorktreeId: 'wt_linked',
    }),
    commits: commitsPayload(),
  });
  const target = state.target;
  assert.equal(target.observedWorktreeRoot, 'E:/repo-wt');
  assert.equal(target.relativeSubdir, 'packages/app');
  assert.equal(target.executionDir, 'E:/repo-wt/packages/app');
  assert.equal(target.sameTarget, false);
  assert.equal(target.isOtherWorktree, true);
  assert.equal(target.requestedWorktreeId, 'wt_linked');
  assert.equal(target.display.mode, 'split');
  assert.deepEqual(target.display.lines, [
    '当前项目（票据归属）：E:/repo/packages/app',
    '观测工作树：E:/repo-wt',
    '项目相对子目录：packages/app',
    '执行目录：E:/repo-wt/packages/app',
  ]);
});

test('观测关联工作树根目录时同样分别展示两个项目路径', () => {
  const state = createGitTargetContext({ projectRoot: 'E:\\repo\\', worktreeId: 'wt_linked' });
  const generation = beginGitSnapshotRequest(state);
  applyGitSnapshot(state, generation, {
    status: statusPayload({ toplevel: 'E:/repo-wt', observedWorktreeId: 'wt_linked' }),
    commits: commitsPayload(),
  });
  assert.equal(state.target.projectRoot, 'E:/repo');
  assert.equal(state.target.executionDir, 'E:/repo-wt');
  assert.equal(state.target.sameTarget, false);
  assert.equal(state.target.display.mode, 'split');
  assert.deepEqual(state.target.display.lines, [
    '当前项目（票据归属）：E:/repo',
    '观测工作树：E:/repo-wt',
    '执行目录：E:/repo-wt',
  ]);
});

test('非仓库、Git 不可用与读取错误停止在不可用状态，不提供执行目录', () => {
  const cases = [
    {
      repoState: 'not-a-repo',
      message: null,
      expected: '当前目录不是 Git 仓库。',
    },
    {
      repoState: 'git-unavailable',
      message: null,
      expected: '未找到可用的 Git，无法读取仓库状态。',
    },
    {
      repoState: 'git-error',
      message: '读取失败：权限不足',
      errorCode: 'GIT_ERROR',
      expected: '读取失败：权限不足',
    },
  ];
  for (const item of cases) {
    const state = createGitTargetContext({ projectRoot: 'E:/repo' });
    const generation = beginGitSnapshotRequest(state);
    const result = applyGitSnapshot(state, generation, {
      status: statusPayload({
        repoState: item.repoState,
        message: item.message,
        errorCode: item.errorCode ?? null,
        scopePrefix: '',
        toplevel: null,
        worktrees: [],
        currentWorktreeId: null,
        observedWorktreeId: null,
        groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
        counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
        isClean: true,
      }),
      commits: [],
    });
    assert.equal(result.applied, true, item.repoState);
    const target = state.target;
    assert.equal(target.repoState, item.repoState);
    assert.equal(target.available, false);
    assert.equal(target.executionDir, null);
    assert.equal(target.observedWorktreeRoot, null);
    assert.equal(target.sameTarget, false);
    assert.equal(target.message, item.expected);
    assert.equal(target.display.mode, 'unavailable');
    assert.match(target.display.lines.join('\n'), /执行目录不可用/);
    assert.match(target.display.lines.join('\n'), new RegExp(item.expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    for (const capability of ['git', 'associations', 'uncommittedActions', 'commitReview']) {
      assert.equal(target.availability[capability].available, false, `${item.repoState} ${capability}`);
      assert.equal(target.availability[capability].reason, item.expected);
    }
    assert.equal(state.snapshot.loaded, true);
    assert.equal(state.snapshot.repoState, item.repoState);
  }
});

test('项目子目录在观测工作树缺失时停止并说明原因，不回退仓库根或项目根', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo/packages/app', worktreeId: 'wt_linked' });
  const generation = beginGitSnapshotRequest(state);
  applyGitSnapshot(state, generation, {
    status: statusPayload({
      root: 'E:/repo/packages/app',
      repoState: 'subdir-missing',
      message: null,
      toplevel: 'E:/repo-wt',
      scopePrefix: 'packages/app',
      observedWorktreeId: 'wt_linked',
      groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
      counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
      isClean: true,
    }),
    commits: [],
  });
  const target = state.target;
  assert.equal(target.repoState, 'subdir-missing');
  assert.equal(target.available, false);
  assert.equal(target.observedWorktreeRoot, 'E:/repo-wt');
  assert.equal(target.relativeSubdir, 'packages/app');
  assert.equal(target.executionDir, null);
  assert.equal(target.sameTarget, false);
  assert.match(target.message, /packages\/app/);
  assert.match(target.message, /未回退到仓库根目录/);
  assert.match(target.display.lines.join('\n'), /观测工作树：E:\/repo-wt/);
  assert.match(target.display.lines.join('\n'), /项目相对子目录：packages\/app/);
  assert.match(target.display.lines.join('\n'), /执行目录不可用：.*packages\/app/);
  for (const capability of ['git', 'associations', 'uncommittedActions', 'commitReview']) {
    assert.equal(target.availability[capability].available, false);
    assert.equal(target.availability[capability].reason, target.message);
  }
});

test('尚无首次提交时保留执行目录与未提交范围内适用动作，指定提交能力禁用', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  const generation = beginGitSnapshotRequest(state);
  applyGitSnapshot(state, generation, {
    status: statusPayload({
      repoState: 'unborn',
      head: null,
      shortHead: null,
      branch: 'main',
      groups: {
        conflict: [],
        staged: [{ group: 'staged', code: 'A', path: 'fresh.js', oldPath: null }],
        unstaged: [],
        untracked: [{ group: 'untracked', code: '?', path: 'new.txt', oldPath: null }],
      },
      counts: { conflict: 0, staged: 1, unstaged: 0, untracked: 1, total: 2, shown: 2 },
      isClean: false,
    }),
    commits: [],
  });
  const target = state.target;
  assert.equal(target.repoState, 'unborn');
  assert.equal(target.available, true);
  assert.equal(target.executionDir, 'E:/repo');
  assert.equal(target.availability.git.available, true);
  assert.equal(target.availability.uncommittedActions.available, true);
  assert.equal(target.availability.associations.available, false);
  assert.match(target.availability.associations.reason, /尚无首次提交/);
  assert.equal(target.availability.commitReview.available, false);
  assert.equal(target.availability.commitReview.reason, '尚无首次提交，无法审查指定提交。');
  assert.equal(state.snapshot.groups.staged.length, 1);
  assert.equal(state.snapshot.groups.untracked.length, 1);
});

test('切换当前项目作废旧选择、关联结果、在途响应、未复制提示词与返回快照', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state);
  assert.equal(selectGitFile(state, { group: 'staged', path: 'src/a.js' }).changed, true);
  assert.equal(selectGitCommit(state, '1111111111111111111111111111111111111111').changed, true);
  stageGitPromptResult(state, { id: 'g1', kind: 'global', text: 'review all' });
  stageGitPromptResult(state, { id: 'f1', kind: 'file', group: 'staged', path: 'src/a.js', text: 'review file' });
  stageGitPromptResult(state, { id: 'c1', kind: 'commit', hash: '1111111111111111111111111111111111111111', text: 'review commit' });
  const associationGeneration = beginGitAssociationRequest(state, 'commit:1111111111111111111111111111111111111111');
  assert.equal(
    applyGitAssociationResult(state, associationGeneration, 'commit:1111111111111111111111111111111111111111', {
      status: 'ready',
      targets: [{ kind: 'ticket', feature: 'demo', number: 1 }],
    }).applied,
    true,
  );
  saveGitReturnSnapshot(state, { view: 'git', scroll: { listTop: 120, windowY: 40 }, focus: 'commit-row' });
  assert.equal(getGitReturnSnapshot(state).focus, 'commit-row');

  const before = { ...state.generations };
  const oldSnapshotGeneration = state.generations.snapshot;
  const oldAssociationGeneration = state.generations.association;
  const result = switchGitProject(state, 'E:/other');
  assert.equal(result.changed, true);
  assert.deepEqual([...result.clearedPromptIds].sort(), ['c1', 'f1', 'g1']);
  assert.equal(state.projectRoot, 'E:/other');
  assert.equal(state.target.projectRoot, 'E:/other');
  assert.equal(state.target.repoState, null);
  assert.equal(state.target.executionDir, null);
  assert.equal(state.snapshot.loaded, false);
  assert.deepEqual(state.selection, { file: null, commit: null });
  assert.equal(state.association.status, 'idle');
  assert.equal(state.association.result, null);
  assert.deepEqual(state.pendingPrompts, []);
  assert.equal(state.returnSnapshot, null);
  assert.equal(getGitReturnSnapshot(state), null);
  assert.ok(state.generations.target > before.target);
  assert.ok(state.generations.snapshot > before.snapshot);
  assert.ok(state.generations.association > before.association);
  assert.ok(state.generations.selection > before.selection);

  const lateSnapshot = applyGitSnapshot(state, oldSnapshotGeneration, {
    status: statusPayload({ root: 'E:/repo' }),
    commits: commitsPayload(),
  });
  assert.equal(lateSnapshot.applied, false);
  assert.equal(lateSnapshot.stale, true);
  assert.equal(state.projectRoot, 'E:/other');
  assert.equal(state.snapshot.loaded, false);

  const lateAssociation = applyGitAssociationResult(state, oldAssociationGeneration, 'commit:1111111111111111111111111111111111111111', {
    status: 'ready',
    targets: [],
  });
  assert.equal(lateAssociation.applied, false);
  assert.equal(lateAssociation.stale, true);
  assert.equal(state.association.result, null);

  // 切回旧项目也不能恢复旧关联、选择或未复制提示词
  const back = switchGitProject(state, 'E:/repo');
  assert.equal(back.changed, true);
  loadSnapshot(state);
  assert.deepEqual(state.selection, { file: null, commit: null });
  assert.equal(state.association.status, 'idle');
  assert.deepEqual(state.pendingPrompts, []);
  assert.equal(state.returnSnapshot, null);

  // 选择同一项目不会复位上下文
  const same = switchGitProject(state, 'E:\\repo\\');
  assert.equal(same.changed, false);
  assert.equal(state.snapshot.loaded, true);
  assert.deepEqual(same.clearedPromptIds, []);
});

test('改选文件只作废依赖旧文件目标的未复制结果，不影响无关全局或提交动作', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state);
  stageGitPromptResult(state, { id: 'g1', kind: 'global', text: 'review all' });
  stageGitPromptResult(state, { id: 'fA', kind: 'file', group: 'staged', path: 'src/a.js', text: 'review a' });
  stageGitPromptResult(state, { id: 'fB', kind: 'file', group: 'unstaged', path: 'src/b.js', text: 'review b' });
  stageGitPromptResult(state, {
    id: 'c1',
    kind: 'commit',
    hash: commitsPayload()[0].hash,
    text: 'review commit',
  });

  assert.equal(selectGitFile(state, { group: 'staged', path: 'src/a.js' }).changed, true);
  const selectionGenBefore = state.generations.selection;
  const switched = selectGitFile(state, { group: 'unstaged', path: 'src/b.js' });
  assert.equal(switched.changed, true);
  assert.equal(switched.accepted, true);
  assert.deepEqual(switched.clearedPromptIds, ['fA']);
  assert.deepEqual(state.pendingPrompts.map((item) => item.id).sort(), ['c1', 'fB', 'g1']);
  assert.deepEqual(state.selection.file, { group: 'unstaged', path: 'src/b.js' });
  assert.ok(state.generations.selection > selectionGenBefore);

  const same = selectGitFile(state, { group: 'unstaged', path: 'src/b.js' });
  assert.equal(same.changed, false);
  assert.deepEqual(same.clearedPromptIds, []);
  assert.deepEqual(state.pendingPrompts.map((item) => item.id).sort(), ['c1', 'fB', 'g1']);

  const invalid = selectGitFile(state, { group: 'staged', path: 'missing.js' });
  assert.equal(invalid.changed, false);
  assert.equal(invalid.accepted, false);
  assert.deepEqual(invalid.clearedPromptIds, []);
  assert.deepEqual(state.selection.file, { group: 'unstaged', path: 'src/b.js' });

  const cleared = selectGitFile(state, null);
  assert.equal(cleared.changed, true);
  assert.deepEqual(cleared.clearedPromptIds, ['fB']);
  assert.equal(state.selection.file, null);
  assert.deepEqual(state.pendingPrompts.map((item) => item.id).sort(), ['c1', 'g1']);
});

test('改选提交只作废依赖旧提交目标的未复制结果，已复制文本不被追踪', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state);
  const [first, second] = commitsPayload().map((item) => item.hash);
  stageGitPromptResult(state, { id: 'g1', kind: 'global', text: 'review all' });
  stageGitPromptResult(state, { id: 'f1', kind: 'file', group: 'staged', path: 'src/a.js', text: 'review file' });
  stageGitPromptResult(state, { id: 'c1', kind: 'commit', hash: first, text: 'first commit' });
  stageGitPromptResult(state, { id: 'c2', kind: 'commit', hash: second, text: 'second commit' });
  stageGitPromptResult(state, { id: 'copied1', kind: 'commit', hash: first, text: 'already copied' });

  assert.equal(markGitPromptResultCopied(state, 'copied1').found, true);
  assert.equal(state.pendingPrompts.some((item) => item.id === 'copied1'), false);

  const selected = selectGitCommit(state, first);
  assert.equal(selected.changed, true);
  assert.equal(selected.accepted, true);
  assert.deepEqual(selected.clearedPromptIds, []);
  assert.equal(state.selection.commit, first);

  const switched = selectGitCommit(state, second);
  assert.equal(switched.changed, true);
  assert.deepEqual(switched.clearedPromptIds, ['c1']);
  assert.deepEqual(state.pendingPrompts.map((item) => item.id).sort(), ['c2', 'f1', 'g1']);
  assert.equal(state.selection.commit, second);

  const invalid = selectGitCommit(state, '9999999999999999999999999999999999999999');
  assert.equal(invalid.changed, false);
  assert.equal(invalid.accepted, false);
  assert.deepEqual(invalid.clearedPromptIds, []);
  assert.equal(state.selection.commit, second);

  const same = selectGitCommit(state, second);
  assert.equal(same.changed, false);
  assert.deepEqual(same.clearedPromptIds, []);
  assert.deepEqual(state.pendingPrompts.map((item) => item.id).sort(), ['c2', 'f1', 'g1']);

  const cleared = selectGitCommit(state, null);
  assert.equal(cleared.changed, true);
  assert.deepEqual(cleared.clearedPromptIds, ['c2']);
  assert.equal(state.selection.commit, null);
  assert.deepEqual(state.pendingPrompts.map((item) => item.id).sort(), ['f1', 'g1']);
});

test('未加载快照时不能选中文件或提交', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  const file = selectGitFile(state, { group: 'staged', path: 'src/a.js' });
  assert.equal(file.changed, false);
  assert.equal(file.accepted, false);
  assert.equal(state.selection.file, null);
  const commit = selectGitCommit(state, commitsPayload()[0].hash);
  assert.equal(commit.changed, false);
  assert.equal(commit.accepted, false);
  assert.equal(state.selection.commit, null);
});

function setupObservedLinkedContext() {
  const state = createGitTargetContext({ projectRoot: 'E:/repo', worktreeId: 'wt_linked' });
  loadSnapshot(state, {
    status: statusPayload({ toplevel: 'E:/repo-wt', observedWorktreeId: 'wt_linked' }),
  });
  return state;
}

function populateObservedState(state) {
  selectGitFile(state, { group: 'staged', path: 'src/a.js' });
  selectGitCommit(state, commitsPayload()[0].hash);
  stageGitPromptResult(state, { id: 'g1', kind: 'global', text: 'review all' });
  stageGitPromptResult(state, { id: 'f1', kind: 'file', group: 'staged', path: 'src/a.js', text: 'review file' });
  stageGitPromptResult(state, {
    id: 'c1',
    kind: 'commit',
    hash: commitsPayload()[0].hash,
    text: 'review commit',
  });
  const associationGeneration = beginGitAssociationRequest(state, `commit:${commitsPayload()[0].hash}`);
  applyGitAssociationResult(state, associationGeneration, `commit:${commitsPayload()[0].hash}`, {
    status: 'ready',
    targets: [{ kind: 'ticket', feature: 'demo', number: 1 }],
  });
  saveGitReturnSnapshot(state, { view: 'git', focus: 'selected-row', scroll: { windowY: 80 } });
  return { associationGeneration };
}

test('切换观测工作树作废旧 Git 选择、关联、在途响应与未复制提示词，不追踪已复制文本', () => {
  const state = setupObservedLinkedContext();
  const { associationGeneration } = populateObservedState(state);
  stageGitPromptResult(state, { id: 'copied1', kind: 'global', text: 'already copied' });
  assert.equal(markGitPromptResultCopied(state, 'copied1').found, true);
  const before = { ...state.generations };
  const oldSnapshotGeneration = before.snapshot;
  const oldKey = `commit:${commitsPayload()[0].hash}`;

  const result = switchGitWorktree(state, null);
  assert.equal(result.changed, true);
  assert.deepEqual([...result.clearedPromptIds].sort(), ['c1', 'f1', 'g1']);
  assert.equal(state.requestedWorktreeId, null);
  assert.equal(state.snapshot.loaded, false);
  assert.deepEqual(state.selection, { file: null, commit: null });
  assert.equal(state.association.status, 'idle');
  assert.equal(state.association.result, null);
  assert.deepEqual(state.pendingPrompts, []);
  assert.equal(state.returnSnapshot, null);
  assert.equal(state.target.repoState, null);
  assert.equal(state.target.available, false);
  assert.equal(state.target.requestedWorktreeId, null);
  assert.ok(state.generations.target > before.target);
  assert.ok(state.generations.snapshot > before.snapshot);
  assert.ok(state.generations.association > before.association);
  assert.ok(state.generations.selection > before.selection);

  const lateAssociation = applyGitAssociationResult(state, associationGeneration, oldKey, {
    status: 'ready',
    targets: [],
  });
  assert.equal(lateAssociation.applied, false);
  assert.equal(lateAssociation.stale, true);
  assert.equal(state.association.result, null);

  const lateSnapshot = applyGitSnapshot(state, oldSnapshotGeneration, {
    status: statusPayload({ toplevel: 'E:/repo-wt', observedWorktreeId: 'wt_linked' }),
    commits: commitsPayload(),
  });
  assert.equal(lateSnapshot.applied, false);
  assert.equal(lateSnapshot.stale, true);
  assert.equal(state.snapshot.loaded, false);

  loadSnapshot(state);
  assert.equal(state.target.executionDir, 'E:/repo');
  assert.equal(state.target.sameTarget, true);
  assert.equal(state.target.isOtherWorktree, false);
  const same = switchGitWorktree(state, null);
  assert.equal(same.changed, false);
  assert.deepEqual(same.clearedPromptIds, []);
  assert.equal(state.snapshot.loaded, true);

  const switched = switchGitWorktree(state, 'wt_linked');
  assert.equal(switched.changed, true);
  assert.equal(state.requestedWorktreeId, 'wt_linked');
  assert.equal(state.snapshot.loaded, false);
  assert.equal(state.target.available, false);
});

test('观测工作树失效回退作废旧选择、关联与全部未复制提示词，并保留回退提示', () => {
  const state = setupObservedLinkedContext();
  populateObservedState(state);
  const oldSnapshotGeneration = state.generations.snapshot;
  const before = { ...state.generations };
  const message = '原观测工作树已失效，已回退到当前项目工作树。';

  const result = fallbackGitWorktree(state, message);
  assert.equal(result.changed, true);
  assert.deepEqual([...result.clearedPromptIds].sort(), ['c1', 'f1', 'g1']);
  assert.deepEqual(result.clearedSelection, {
    file: { group: 'staged', path: 'src/a.js' },
    commit: commitsPayload()[0].hash,
  });
  assert.equal(state.requestedWorktreeId, null);
  assert.equal(state.snapshot.loaded, false);
  assert.deepEqual(state.selection, { file: null, commit: null });
  assert.equal(state.association.status, 'idle');
  assert.equal(state.association.result, null);
  assert.deepEqual(state.pendingPrompts, []);
  assert.equal(state.returnSnapshot, null);
  assert.equal(state.notice.code, 'worktree-fallback');
  assert.equal(state.notice.message, message);
  assert.ok(state.generations.target > before.target);
  assert.ok(state.generations.snapshot > before.snapshot);
  assert.ok(state.generations.association > before.association);
  assert.ok(state.generations.selection > before.selection);

  const lateSnapshot = applyGitSnapshot(state, oldSnapshotGeneration, {
    status: statusPayload({ toplevel: 'E:/repo-wt', observedWorktreeId: 'wt_linked' }),
    commits: commitsPayload(),
  });
  assert.equal(lateSnapshot.applied, false);
  assert.equal(lateSnapshot.stale, true);
  assert.equal(state.notice.code, 'worktree-fallback');

  loadSnapshot(state);
  assert.equal(state.target.executionDir, 'E:/repo');
  assert.equal(state.target.sameTarget, true);
  assert.equal(state.notice.code, 'worktree-fallback');
  assert.equal(state.notice.message, message);
  assert.deepEqual(state.selection, { file: null, commit: null });
  assert.deepEqual(state.pendingPrompts, []);
  assert.equal(state.association.status, 'idle');
});

test('失效回退未提供说明时使用默认回退提示', () => {
  const state = setupObservedLinkedContext();
  fallbackGitWorktree(state);
  assert.equal(state.notice.code, 'worktree-fallback');
  assert.equal(state.notice.message, DEFAULT_WORKTREE_FALLBACK_MESSAGE);
});

test('刷新响应携带工作树失效回退时作废旧状态且不回退到旧工作树结果', () => {
  const state = setupObservedLinkedContext();
  const { associationGeneration } = populateObservedState(state);
  const oldKey = `commit:${commitsPayload()[0].hash}`;
  const associationGenBefore = state.generations.association;
  const fallback = {
    reason: 'inaccessible',
    previousWorktreeId: 'wt_linked',
    message: '原观测工作树已失效或不可访问，已自动回退到当前项目工作树。',
  };
  const generation = beginGitSnapshotRequest(state);
  const result = applyGitSnapshot(state, generation, {
    status: statusPayload({
      toplevel: 'E:/repo',
      observedWorktreeId: 'wt_current',
      worktreeFallback: fallback,
    }),
    commits: commitsPayload(),
  });
  assert.equal(result.applied, true);
  assert.equal(result.stale, false);
  assert.deepEqual([...result.clearedPromptIds].sort(), ['c1', 'f1', 'g1']);
  assert.deepEqual(result.clearedSelection, {
    file: { group: 'staged', path: 'src/a.js' },
    commit: commitsPayload()[0].hash,
  });
  assert.equal(state.requestedWorktreeId, null);
  assert.equal(state.snapshot.loaded, true);
  assert.equal(state.snapshot.worktreeFallback.reason, 'inaccessible');
  assert.equal(state.target.observedWorktreeRoot, 'E:/repo');
  assert.equal(state.target.executionDir, 'E:/repo');
  assert.equal(state.target.isOtherWorktree, false);
  assert.equal(state.target.sameTarget, true);
  assert.equal(state.notice.code, 'worktree-fallback');
  assert.equal(state.notice.message, fallback.message);
  assert.deepEqual(state.selection, { file: null, commit: null });
  assert.equal(state.association.status, 'idle');
  assert.equal(state.association.result, null);
  assert.deepEqual(state.pendingPrompts, []);
  assert.equal(state.returnSnapshot, null);
  assert.ok(state.generations.association > associationGenBefore);

  const late = applyGitAssociationResult(state, associationGeneration, oldKey, {
    status: 'ready',
    targets: [],
  });
  assert.equal(late.applied, false);
  assert.equal(late.stale, true);
  assert.equal(state.association.result, null);
});

test('同一观测目标刷新保留仍有效的选择、未复制结果、关联与返回快照', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state);
  const [first, second] = commitsPayload().map((item) => item.hash);
  selectGitFile(state, { group: 'staged', path: 'src/a.js' });
  selectGitCommit(state, first);
  stageGitPromptResult(state, { id: 'g1', kind: 'global', text: 'review all' });
  stageGitPromptResult(state, { id: 'fA', kind: 'file', group: 'staged', path: 'src/a.js', text: 'review a' });
  stageGitPromptResult(state, { id: 'fB', kind: 'file', group: 'unstaged', path: 'src/b.js', text: 'review b' });
  stageGitPromptResult(state, { id: 'c1', kind: 'commit', hash: first, text: 'review first' });
  stageGitPromptResult(state, { id: 'c2', kind: 'commit', hash: second, text: 'review second' });
  const associationGeneration = beginGitAssociationRequest(state, 'ticket:demo#7');
  applyGitAssociationResult(state, associationGeneration, 'ticket:demo#7', {
    status: 'ready',
    targets: [{ kind: 'commit', hash: first }],
  });
  saveGitReturnSnapshot(state, { view: 'git', focus: 'commit-detail', scroll: { windowY: 120 } });

  const refreshed = loadSnapshot(state);
  assert.equal(refreshed.applied, true);
  assert.equal(refreshed.mode, 'refresh');
  assert.deepEqual(refreshed.clearedPromptIds, []);
  assert.deepEqual(refreshed.clearedSelection, { file: null, commit: null });
  assert.equal(refreshed.clearedAssociation, false);
  assert.equal(refreshed.notice, null);
  assert.deepEqual(state.selection, { file: { group: 'staged', path: 'src/a.js' }, commit: first });
  assert.deepEqual(state.pendingPrompts.map((item) => item.id).sort(), ['c1', 'c2', 'fA', 'fB', 'g1']);
  assert.equal(state.association.status, 'ready');
  assert.deepEqual(state.association.result.targets, [{ kind: 'commit', hash: first }]);
  assert.equal(getGitReturnSnapshot(state).focus, 'commit-detail');
  assert.equal(state.notice, null);
  assert.equal(state.target.executionDir, 'E:/repo');
});

test('刷新移除文件路径或分组清空依赖它的选择与未复制文件结果并提示', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state);
  const [first] = commitsPayload().map((item) => item.hash);
  selectGitFile(state, { group: 'staged', path: 'src/a.js' });
  selectGitCommit(state, first);
  stageGitPromptResult(state, { id: 'g1', kind: 'global', text: 'review all' });
  stageGitPromptResult(state, { id: 'fA', kind: 'file', group: 'staged', path: 'src/a.js', text: 'review a' });
  stageGitPromptResult(state, { id: 'fB', kind: 'file', group: 'unstaged', path: 'src/b.js', text: 'review b' });
  stageGitPromptResult(state, {
    id: 'fN',
    kind: 'file',
    group: 'untracked',
    path: 'notes.txt',
    text: 'review notes',
  });
  stageGitPromptResult(state, { id: 'c1', kind: 'commit', hash: first, text: 'review first' });

  const groupsAfterMove = {
    conflict: [],
    staged: [],
    unstaged: [{ group: 'unstaged', code: 'M', path: 'src/a.js', oldPath: null }],
    untracked: [{ group: 'untracked', code: '?', path: 'notes.txt', oldPath: null }],
  };
  const refreshed = loadSnapshot(state, {
    status: statusPayload({
      groups: groupsAfterMove,
      counts: { conflict: 0, staged: 0, unstaged: 1, untracked: 1, total: 2, shown: 2 },
    }),
  });
  assert.equal(refreshed.applied, true);
  assert.deepEqual([...refreshed.clearedPromptIds].sort(), ['fA', 'fB']);
  assert.deepEqual(refreshed.clearedSelection, {
    file: { group: 'staged', path: 'src/a.js' },
    commit: null,
  });
  assert.equal(refreshed.notice.code, 'refresh-invalidated');
  assert.equal(refreshed.notice.message, GIT_TARGET_PROMPT_CLEARED_MESSAGE);
  assert.deepEqual([...refreshed.notice.clearedPromptIds].sort(), ['fA', 'fB']);
  assert.deepEqual(refreshed.notice.clearedSelection, {
    file: { group: 'staged', path: 'src/a.js' },
    commit: null,
  });
  assert.equal(state.selection.file, null);
  assert.equal(state.selection.commit, first);
  assert.deepEqual(state.pendingPrompts.map((item) => item.id).sort(), ['c1', 'fN', 'g1']);

  // 路径仍存在但改到其他分组后，可重新选择新分组下的行。
  assert.equal(selectGitFile(state, { group: 'unstaged', path: 'src/a.js' }).changed, true);
  const changesOnlySelection = loadSnapshot(state, {
    status: statusPayload({
      groups: {
        conflict: [],
        staged: [],
        unstaged: [],
        untracked: [{ group: 'untracked', code: '?', path: 'notes.txt', oldPath: null }],
      },
      counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 1, total: 1, shown: 1 },
    }),
  });
  assert.deepEqual(changesOnlySelection.clearedPromptIds, []);
  assert.deepEqual(changesOnlySelection.clearedSelection, {
    file: { group: 'unstaged', path: 'src/a.js' },
    commit: null,
  });
  assert.equal(changesOnlySelection.notice.code, 'refresh-invalidated');
  assert.equal(changesOnlySelection.notice.message, GIT_TARGET_SELECTION_CLEARED_MESSAGE);
  assert.equal(state.selection.file, null);
  assert.equal(state.selection.commit, first);
  assert.deepEqual(state.pendingPrompts.map((item) => item.id).sort(), ['c1', 'fN', 'g1']);

  // 下一次普通刷新不再保留上一次已提示过的失效通知。
  const settled = loadSnapshot(state);
  assert.equal(settled.notice, null);
  assert.deepEqual(settled.clearedPromptIds, []);
});

test('刷新移除提交清空指定提交选择与依赖结果，仍存在的提交关联保留', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state);
  const [first, second] = commitsPayload().map((item) => item.hash);
  selectGitFile(state, { group: 'staged', path: 'src/a.js' });
  selectGitCommit(state, first);
  stageGitPromptResult(state, { id: 'g1', kind: 'global', text: 'review all' });
  stageGitPromptResult(state, { id: 'fA', kind: 'file', group: 'staged', path: 'src/a.js', text: 'review a' });
  stageGitPromptResult(state, { id: 'c1', kind: 'commit', hash: first, text: 'review first' });
  stageGitPromptResult(state, { id: 'c2', kind: 'commit', hash: second, text: 'review second' });
  const associationGeneration = beginGitAssociationRequest(state, `commit:${first}`);
  applyGitAssociationResult(state, associationGeneration, `commit:${first}`, {
    status: 'ready',
    targets: [{ kind: 'ticket', feature: 'demo', number: 2 }],
  });
  const associationGenBefore = state.generations.association;

  const third = '3333333333333333333333333333333333333333';
  const refreshed = loadSnapshot(state, {
    commits: [{ hash: second, shortHash: '2222222', subject: 'second' }, { hash: third, shortHash: '3333333', subject: 'third' }],
  });
  assert.equal(refreshed.applied, true);
  assert.deepEqual(refreshed.clearedPromptIds, ['c1']);
  assert.deepEqual(refreshed.clearedSelection, { file: null, commit: first });
  assert.equal(refreshed.clearedAssociation, true);
  assert.equal(refreshed.notice.code, 'refresh-invalidated');
  assert.equal(refreshed.notice.message, GIT_TARGET_PROMPT_CLEARED_MESSAGE);
  assert.equal(state.selection.file.group, 'staged');
  assert.equal(state.selection.file.path, 'src/a.js');
  assert.equal(state.selection.commit, null);
  assert.deepEqual(state.pendingPrompts.map((item) => item.id).sort(), ['c2', 'fA', 'g1']);
  assert.equal(state.association.status, 'idle');
  assert.equal(state.association.result, null);
  assert.ok(state.generations.association > associationGenBefore);
  const late = applyGitAssociationResult(state, associationGeneration, `commit:${first}`, {
    status: 'ready',
    targets: [],
  });
  assert.equal(late.applied, false);
  assert.equal(late.stale, true);

  // 关联提交仍存在时刷新保留结果；提交消失且无选择/提示词清空时仅关联清空并提示。
  const state2 = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state2);
  const assocGen2 = beginGitAssociationRequest(state2, `commit:${first}`);
  applyGitAssociationResult(state2, assocGen2, `commit:${first}`, {
    status: 'ready',
    targets: [{ kind: 'ticket', feature: 'demo', number: 3 }],
  });
  const kept = loadSnapshot(state2);
  assert.equal(kept.clearedAssociation, false);
  assert.equal(state2.association.status, 'ready');
  assert.equal(state2.association.result.targets[0].number, 3);
  assert.equal(kept.notice, null);
  const removed = loadSnapshot(state2, {
    commits: [{ hash: second, shortHash: '2222222', subject: 'second' }],
  });
  assert.equal(removed.clearedAssociation, true);
  assert.deepEqual(removed.clearedPromptIds, []);
  assert.deepEqual(removed.clearedSelection, { file: null, commit: null });
  assert.equal(removed.notice.code, 'refresh-invalidated');
  assert.equal(removed.notice.message, GIT_TARGET_ASSOCIATION_CLEARED_MESSAGE);
  assert.equal(state2.association.status, 'idle');
  assert.equal(state2.association.result, null);
});

test('刷新返回另一个观测工作树时按工作树切换作废旧状态', () => {
  const state = setupObservedLinkedContext();
  const { associationGeneration } = populateObservedState(state);
  const oldKey = `commit:${commitsPayload()[0].hash}`;
  const associationGenBefore = state.generations.association;
  const refreshed = loadSnapshot(state);
  assert.equal(refreshed.applied, true);
  assert.equal(refreshed.mode, 'worktree-changed');
  assert.deepEqual([...refreshed.clearedPromptIds].sort(), ['c1', 'f1', 'g1']);
  assert.deepEqual(refreshed.clearedSelection, {
    file: { group: 'staged', path: 'src/a.js' },
    commit: commitsPayload()[0].hash,
  });
  assert.equal(state.requestedWorktreeId, null);
  assert.equal(state.target.observedWorktreeRoot, 'E:/repo');
  assert.equal(state.target.isOtherWorktree, false);
  assert.equal(state.notice.code, 'worktree-changed');
  assert.equal(state.notice.message, GIT_TARGET_WORKTREE_CHANGED_MESSAGE);
  assert.deepEqual(state.selection, { file: null, commit: null });
  assert.equal(state.association.status, 'idle');
  assert.equal(state.association.result, null);
  assert.deepEqual(state.pendingPrompts, []);
  assert.equal(state.returnSnapshot, null);
  assert.ok(state.generations.association > associationGenBefore);
  const late = applyGitAssociationResult(state, associationGeneration, oldKey, {
    status: 'ready',
    targets: [],
  });
  assert.equal(late.applied, false);
  assert.equal(late.stale, true);
});

test('同一观测目标刷新为子目录缺失时清空旧状态并停止，恢复后不复活旧状态', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo/packages/app' });
  loadSnapshot(state, {
    status: statusPayload({ root: 'E:/repo/packages/app', scopePrefix: 'packages/app' }),
  });
  const [first] = commitsPayload().map((item) => item.hash);
  selectGitFile(state, { group: 'staged', path: 'src/a.js' });
  selectGitCommit(state, first);
  stageGitPromptResult(state, { id: 'g1', kind: 'global', text: 'review all' });
  stageGitPromptResult(state, { id: 'f1', kind: 'file', group: 'staged', path: 'src/a.js', text: 'review a' });
  stageGitPromptResult(state, { id: 'c1', kind: 'commit', hash: first, text: 'review first' });
  beginGitAssociationRequest(state, `commit:${first}`);
  saveGitReturnSnapshot(state, { view: 'git', focus: 'row-a' });
  const targetGenBefore = state.generations.target;

  const lost = loadSnapshot(state, {
    status: statusPayload({
      root: 'E:/repo/packages/app',
      repoState: 'subdir-missing',
      message: null,
      scopePrefix: 'packages/app',
      groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
      counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
      isClean: true,
    }),
    commits: [],
  });
  assert.equal(lost.applied, true);
  assert.equal(lost.mode, 'target-unavailable');
  assert.deepEqual([...lost.clearedPromptIds].sort(), ['c1', 'f1', 'g1']);
  assert.deepEqual(lost.clearedSelection, {
    file: { group: 'staged', path: 'src/a.js' },
    commit: first,
  });
  assert.equal(state.target.available, false);
  assert.equal(state.target.executionDir, null);
  assert.equal(state.target.repoState, 'subdir-missing');
  assert.equal(state.notice.code, 'target-unavailable');
  assert.match(state.notice.message, /packages\/app/);
  assert.match(state.notice.message, /未回退到仓库根目录/);
  assert.deepEqual(state.selection, { file: null, commit: null });
  assert.deepEqual(state.pendingPrompts, []);
  assert.equal(state.association.status, 'idle');
  assert.equal(state.returnSnapshot, null);
  assert.ok(state.generations.target > targetGenBefore);
  assert.equal(state.target.availability.associations.available, false);
  assert.equal(state.target.availability.uncommittedActions.available, false);

  const recovered = loadSnapshot(state, {
    status: statusPayload({ root: 'E:/repo/packages/app', scopePrefix: 'packages/app' }),
  });
  assert.equal(recovered.applied, true);
  assert.deepEqual(recovered.clearedPromptIds, []);
  assert.equal(recovered.notice, null);
  assert.equal(state.target.available, true);
  assert.equal(state.target.executionDir, 'E:/repo/packages/app');
  assert.deepEqual(state.selection, { file: null, commit: null });
  assert.deepEqual(state.pendingPrompts, []);
  assert.equal(state.association.status, 'idle');
});

test('关联请求按代数与目标键拒绝晚到或错配响应，不覆盖新请求状态', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state);
  const first = commitsPayload()[0].hash;
  const second = commitsPayload()[1].hash;

  const gen1 = beginGitAssociationRequest(state, `commit:${first}`);
  assert.equal(state.association.status, 'loading');
  assert.equal(state.association.key, `commit:${first}`);
  const gen2 = beginGitAssociationRequest(state, `commit:${second}`);
  assert.ok(gen2 > gen1);
  assert.equal(state.association.key, `commit:${second}`);

  const lateFirst = applyGitAssociationResult(state, gen1, `commit:${first}`, {
    status: 'ready',
    targets: [{ kind: 'ticket', feature: 'old', number: 1 }],
  });
  assert.equal(lateFirst.applied, false);
  assert.equal(lateFirst.stale, true);
  assert.equal(lateFirst.reason, 'generation');
  assert.equal(state.association.key, `commit:${second}`);
  assert.equal(state.association.status, 'loading');
  assert.equal(state.association.result, null);

  const wrongKey = applyGitAssociationResult(state, gen2, `commit:${first}`, {
    status: 'ready',
    targets: [{ kind: 'ticket', feature: 'wrong', number: 2 }],
  });
  assert.equal(wrongKey.applied, false);
  assert.equal(wrongKey.stale, true);
  assert.equal(wrongKey.reason, 'key-mismatch');
  assert.equal(state.association.status, 'loading');
  assert.equal(state.association.result, null);

  const good = applyGitAssociationResult(state, gen2, `commit:${second}`, {
    status: 'partial',
    targets: [{ kind: 'ticket', feature: 'new', number: 3 }],
    reason: 'limit',
  });
  assert.equal(good.applied, true);
  assert.equal(good.stale, false);
  assert.equal(state.association.status, 'partial');
  assert.deepEqual(state.association.result.targets, [{ kind: 'ticket', feature: 'new', number: 3 }]);
  assert.equal(state.association.result.reason, 'limit');
});

test('改选提交作废依赖旧提交的关联结果与在途响应，票据侧关联保持不变', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state);
  const [first, second] = commitsPayload().map((item) => item.hash);
  selectGitCommit(state, first);
  const oldGen = beginGitAssociationRequest(state, `commit:${first}`);
  applyGitAssociationResult(state, oldGen, `commit:${first}`, {
    status: 'ready',
    targets: [{ kind: 'ticket', feature: 'demo', number: 1 }],
  });
  const genBefore = state.generations.association;
  const switched = selectGitCommit(state, second);
  assert.equal(switched.changed, true);
  assert.equal(switched.clearedAssociation, true);
  assert.equal(state.association.status, 'idle');
  assert.equal(state.association.key, null);
  assert.equal(state.association.result, null);
  assert.ok(state.generations.association > genBefore);
  const late = applyGitAssociationResult(state, oldGen, `commit:${first}`, {
    status: 'ready',
    targets: [],
  });
  assert.equal(late.applied, false);
  assert.equal(late.stale, true);

  const ticketGen = beginGitAssociationRequest(state, 'ticket:demo#7');
  applyGitAssociationResult(state, ticketGen, 'ticket:demo#7', {
    status: 'ready',
    targets: [{ kind: 'commit', hash: first }],
  });
  const fileChanged = selectGitFile(state, { group: 'staged', path: 'src/a.js' });
  assert.equal(fileChanged.clearedAssociation, false);
  assert.equal(state.association.status, 'ready');
  const commitChanged = selectGitCommit(state, null);
  assert.equal(commitChanged.changed, true);
  assert.equal(commitChanged.clearedAssociation, false);
  assert.equal(state.association.status, 'ready');
  assert.equal(state.association.result.targets[0].hash, first);

  const cleared = clearGitAssociation(state);
  assert.equal(cleared.cleared, true);
  assert.equal(state.association.status, 'idle');
  assert.equal(state.association.result, null);
  const clearedAgain = clearGitAssociation(state);
  assert.equal(clearedAgain.cleared, false);
});

test('自定义关联依赖键同样按提交有效性在刷新时作废', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state);
  const [first, second] = commitsPayload().map((item) => item.hash);
  const generation = beginGitAssociationRequest(state, 'review-session-1', {
    kind: 'commit',
    hash: first,
  });
  applyGitAssociationResult(state, generation, 'review-session-1', {
    status: 'ready',
    targets: [{ kind: 'ticket', feature: 'demo', number: 4 }],
  });
  const kept = loadSnapshot(state);
  assert.equal(kept.clearedAssociation, false);
  assert.equal(state.association.result.targets[0].number, 4);
  const removed = loadSnapshot(state, {
    commits: [{ hash: second, shortHash: '2222222', subject: 'second' }],
  });
  assert.equal(removed.clearedAssociation, true);
  assert.equal(state.association.status, 'idle');
  assert.equal(state.association.result, null);
});

test('快照保存截断、回退与历史加载信息，并只来自输入对象不受外部修改影响', () => {
  const status = statusPayload({
    entriesTruncated: true,
    counts: { conflict: 1, staged: 40, unstaged: 30, untracked: 20, total: 2030, shown: 2000 },
    worktreeFallback: {
      reason: 'inaccessible',
      previousWorktreeId: 'wt_gone',
      message: '已回退到当前项目工作树。',
    },
  });
  const commits = commitsPayload();
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  const generation = beginGitSnapshotRequest(state);
  const applied = applyGitSnapshot(state, generation, {
    status,
    commits,
    history: { hasMore: true, searchTruncated: true, scannedCount: 5000 },
  });
  assert.equal(applied.applied, true);
  assert.equal(state.snapshot.entriesTruncated, true);
  assert.equal(state.snapshot.counts.total, 2030);
  assert.equal(state.snapshot.counts.shown, 2000);
  assert.equal(state.snapshot.historyHasMore, true);
  assert.equal(state.snapshot.historySearchTruncated, true);
  assert.equal(state.snapshot.historyScannedCount, 5000);
  assert.deepEqual(state.snapshot.truncation, {
    entries: true,
    historySearch: true,
    historyHasMore: true,
  });
  assert.deepEqual(state.snapshot.worktreeFallback, {
    reason: 'inaccessible',
    previousWorktreeId: 'wt_gone',
    message: '已回退到当前项目工作树。',
  });
  assert.equal(state.notice.code, 'worktree-fallback');
  assert.equal(state.notice.message, '已回退到当前项目工作树。');

  status.groups.staged[0].path = 'mutated.js';
  status.groups.staged.push({ group: 'staged', code: 'A', path: 'extra.js' });
  status.counts.total = 1;
  status.worktreeFallback.message = '被外部修改';
  commits[0].subject = 'mutated subject';
  commits.push({ hash: '9'.repeat(40), shortHash: '9999999', subject: 'extra' });
  assert.equal(state.snapshot.groups.staged.length, 1);
  assert.equal(state.snapshot.groups.staged[0].path, 'src/a.js');
  assert.equal(state.snapshot.counts.total, 2030);
  assert.equal(state.snapshot.worktreeFallback.message, '已回退到当前项目工作树。');
  assert.equal(state.snapshot.commits.length, 2);
  assert.equal(state.snapshot.commits[0].subject, 'first');

  // 尚未加载与空快照也具备稳定的截断信息结构。
  const fresh = createGitTargetContext({ projectRoot: 'E:/repo' });
  assert.equal(fresh.snapshot.entriesTruncated, false);
  assert.equal(fresh.snapshot.historyHasMore, false);
  assert.equal(fresh.snapshot.historySearchTruncated, false);
  assert.equal(fresh.snapshot.historyScannedCount, 0);
  assert.deepEqual(fresh.snapshot.truncation, {
    entries: false,
    historySearch: false,
    historyHasMore: false,
  });
  assert.equal(fresh.snapshot.worktreeFallback, null);
});

test('目标可用性区分未提交动作、历史与指定提交，并可由输入历史顶部字段提供截断信息', () => {
  const ready = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(ready, {
    status: statusPayload(),
    commits: commitsPayload(),
  });
  assert.equal(ready.target.availability.history.available, true);
  assert.equal(ready.target.availability.history.reason, '');

  const unborn = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(unborn, {
    status: statusPayload({
      repoState: 'unborn',
      head: null,
      shortHead: null,
      branch: 'main',
      groups: {
        conflict: [],
        staged: [{ group: 'staged', code: 'A', path: 'fresh.js', oldPath: null }],
        unstaged: [],
        untracked: [],
      },
      counts: { conflict: 0, staged: 1, unstaged: 0, untracked: 0, total: 1, shown: 1 },
      isClean: false,
    }),
    commits: [],
  });
  assert.equal(unborn.target.availability.uncommittedActions.available, true);
  assert.equal(unborn.target.availability.history.available, false);
  assert.match(unborn.target.availability.history.reason, /尚无首次提交/);
  assert.equal(unborn.target.availability.commitReview.available, false);

  const truncated = createGitTargetContext({ projectRoot: 'E:/repo' });
  const generation = beginGitSnapshotRequest(truncated);
  applyGitSnapshot(truncated, generation, {
    status: statusPayload(),
    commits: commitsPayload(),
    hasMore: true,
    searchTruncated: false,
    scannedCount: 42,
  });
  assert.equal(truncated.snapshot.historyHasMore, true);
  assert.equal(truncated.snapshot.historySearchTruncated, false);
  assert.equal(truncated.snapshot.historyScannedCount, 42);
});

test('提示与返回快照可独立关闭或隔离外部修改', () => {
  const state = setupObservedLinkedContext();
  fallbackGitWorktree(state, '回退提示');
  assert.equal(state.notice.code, 'worktree-fallback');
  const cleared = clearGitTargetNotice(state);
  assert.equal(cleared.cleared, true);
  assert.equal(cleared.notice.message, '回退提示');
  assert.equal(state.notice, null);
  assert.equal(clearGitTargetNotice(state).cleared, false);
  loadSnapshot(state);
  assert.equal(state.notice, null);

  const original = { view: 'git', focus: 'row-a', scroll: { windowY: 10 } };
  saveGitReturnSnapshot(state, original);
  original.focus = 'changed-outside';
  original.scroll.windowY = 200;
  const saved = getGitReturnSnapshot(state);
  assert.equal(saved.focus, 'row-a');
  assert.equal(saved.scroll.windowY, 10);
  saved.scroll.windowY = 999;
  assert.equal(getGitReturnSnapshot(state).scroll.windowY, 10);
  assert.equal(saveGitReturnSnapshot(state, null).saved, false);
  assert.equal(getGitReturnSnapshot(state), null);
});

test('快照响应的项目根与当前项目不一致时拒绝应用，不改写任何现有状态', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state);
  selectGitFile(state, { group: 'staged', path: 'src/a.js' });
  stageGitPromptResult(state, { id: 'g1', kind: 'global', text: 'review all' });
  const beforeSelection = { ...state.selection };
  const beforePending = state.pendingPrompts.map((item) => item.id);
  const generation = beginGitSnapshotRequest(state);

  const rejected = applyGitSnapshot(state, generation, {
    status: statusPayload({ root: 'E:/other', toplevel: 'E:/other', observedWorktreeId: 'wt_other' }),
    commits: [],
  });
  assert.equal(rejected.applied, false);
  assert.equal(rejected.stale, true);
  assert.equal(rejected.reason, 'root-mismatch');
  assert.equal(rejected.notice, state.notice);
  assert.equal(state.projectRoot, 'E:/repo');
  assert.equal(state.snapshot.repoState, 'ready');
  assert.equal(state.snapshot.observedWorktreeRoot, 'E:/repo');
  assert.equal(state.snapshot.groups.staged.length, 1);
  assert.deepEqual(state.selection, beforeSelection);
  assert.deepEqual(state.pendingPrompts.map((item) => item.id), beforePending);
});

test('未知仓库状态归为读取错误，未加载与不可用状态不提供任何 Git 能力', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo' });
  loadSnapshot(state, {
    status: statusPayload({
      repoState: 'something-unknown',
      message: null,
      errorCode: 'E_WEIRD',
    }),
    commits: [],
  });
  assert.equal(state.snapshot.repoState, 'git-error');
  assert.equal(state.snapshot.errorCode, 'E_WEIRD');
  assert.equal(state.target.repoState, 'git-error');
  assert.equal(state.target.message, '读取 Git 状态失败。');
  for (const capability of ['git', 'uncommittedActions', 'history', 'associations', 'commitReview']) {
    assert.equal(state.target.availability[capability].available, false, capability);
    assert.equal(state.target.availability[capability].reason, '读取 Git 状态失败。', capability);
  }
});

test('项目根为子目录但状态未给出观测目标目录时停止，不回退到项目根', () => {
  const state = createGitTargetContext({ projectRoot: 'E:/repo/packages/app' });
  loadSnapshot(state, {
    status: statusPayload({
      root: 'E:/repo/packages/app',
      toplevel: null,
      worktrees: [],
      observedWorktreeId: null,
      currentWorktreeId: null,
      scopePrefix: 'packages/app',
    }),
    commits: [],
  });
  assert.equal(state.target.available, false);
  assert.equal(state.target.executionDir, null);
  assert.equal(state.target.observedWorktreeRoot, null);
  assert.equal(state.target.relativeSubdir, 'packages/app');
  assert.match(state.target.message, /无法确定执行目录/);
  for (const capability of ['git', 'uncommittedActions', 'history', 'associations', 'commitReview']) {
    assert.equal(state.target.availability[capability].available, false, capability);
    assert.match(state.target.availability[capability].reason, /无法确定执行目录/);
  }
  assert.match(state.target.display.lines.join('\n'), /执行目录不可用/);
});
