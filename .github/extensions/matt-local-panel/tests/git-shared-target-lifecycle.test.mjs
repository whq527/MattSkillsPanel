import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyGitSnapshot,
  beginGitSnapshotRequest,
  createGitTargetContext,
  fallbackSharedGitWorktree,
  getSharedGitTargetQuery,
  isSharedGitTargetRequestCurrent,
  selectGitFile,
  setSharedGitViewportWide,
  stageGitPromptResult,
  switchSharedGitProject,
  switchSharedGitWorktree,
} from '../git-view-state.mjs';
import {
  applyGitCommitLinkLookup,
  applyGitTicketLinkLookup,
  beginGitCommitLinkLookup,
  beginGitTicketLinkLookup,
  createGitLinkViewState,
  createGitTicketLinkViewState,
} from '../git-link-view-state.mjs';
import { getGitPromptAction } from '../git-prompt-model.mjs';
import { loadPromptConfiguration } from '../prompt-templates.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const configuration = (await loadPromptConfiguration(extensionDirectory)).config;
const HASH_A = '1111111111111111111111111111111111111111';
const HASH_B = '2222222222222222222222222222222222222222';

function entry(group, path) {
  return {
    group,
    code: 'M',
    path,
    oldPath: null,
    hasBothSides: false,
    isSubmodule: false,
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
      unstaged: [],
      untracked: [],
    },
    counts: { conflict: 0, staged: 1, unstaged: 0, untracked: 0, total: 1, shown: 1 },
    entriesTruncated: false,
    isClean: false,
    head: HASH_A,
    shortHead: '1111111',
    branch: 'main',
    detached: false,
    ...overrides,
  };
}

function createShared({ isWide = true, projectRoot = 'E:/repo' } = {}) {
  const targetContext = createGitTargetContext({ projectRoot });
  const gitLinkState = createGitLinkViewState({ projectRoot: null, isWide });
  const ticketLinkState = createGitTicketLinkViewState({ projectRoot: null, isWide });
  return { targetContext, gitLinkState, ticketLinkState };
}

function loadSharedSnapshot(shared, overrides = {}, commits = [{ hash: HASH_A, subject: 'first' }, { hash: HASH_B, subject: 'second' }]) {
  const generation = beginGitSnapshotRequest(shared.targetContext);
  return applyGitSnapshot(shared.targetContext, generation, {
    status: statusPayload(overrides),
    commits,
  });
}

const commitSource = { kind: 'commit', hash: HASH_A, shortHash: '1111111' };
const ticketSource = {
  kind: 'ticket',
  id: 'demo#07',
  relativePath: '.scratch/demo/tickets/07.md',
  featureName: 'demo',
  ticketNumber: 7,
  title: 'demo',
};
const commitResult = {
  status: 'found',
  complete: true,
  targets: [{ kind: 'ticket', featureName: 'demo', ticketNumber: 7 }],
  candidates: [],
  unresolved: [],
  reasons: [],
};
const ticketResult = {
  status: 'found',
  complete: true,
  worktreeId: 'wt_current',
  scopePrefix: '',
  targets: [{ kind: 'commit', hash: HASH_A }],
  candidates: [],
  unresolved: [],
  reasons: [],
};

function beginCommitAssociation(shared, bypassIndependentTarget = false) {
  const query = getSharedGitTargetQuery(shared);
  const started = beginGitCommitLinkLookup(shared.gitLinkState, {
    source: commitSource,
    target: query.target,
    ...(bypassIndependentTarget ? { projectRoot: 'E:/wrong', worktreeId: 'wt_wrong' } : {}),
    sourceList: [],
  });
  return { query, started };
}

function beginTicketAssociation(shared) {
  const query = getSharedGitTargetQuery(shared);
  const started = beginGitTicketLinkLookup(shared.ticketLinkState, {
    source: ticketSource,
    target: query.target,
    sourceList: [],
  });
  return { query, started };
}

test('关联查询的 projectRoot/worktreeId/可用性来自共享目标描述符，不受独立参数影响', () => {
  const shared = createShared();
  loadSharedSnapshot(shared);
  const query = getSharedGitTargetQuery(shared);
  assert.equal(query.projectRoot, 'E:/repo');
  assert.equal(query.worktreeId, null);
  assert.equal(query.observedWorktreeId, 'wt_current');
  assert.equal(query.targetLoaded, true);
  assert.equal(query.associationsAvailable, true);
  assert.equal(query.target.projectRoot, 'E:/repo');

  const commit = beginCommitAssociation(shared, true);
  assert.equal(commit.started.started, true);
  assert.equal(commit.started.targetContext.projectRoot, 'E:/repo');
  assert.equal(commit.started.targetContext.worktreeId, null);
  assert.equal(commit.started.targetContext.observedWorktreeId, 'wt_current');
  assert.equal(commit.started.targetContext.relativeSubdir, '');
  assert.equal(commit.started.targetContext.available, true);

  const ticket = beginTicketAssociation(shared);
  assert.equal(ticket.started.started, true);
  assert.equal(ticket.started.targetContext.projectRoot, 'E:/repo');
  assert.equal(ticket.started.targetContext.worktreeId, null);
  assert.equal(ticket.started.targetContext.associationsAvailable, true);
  assert.equal(ticket.started.source.featureName, 'demo');
});

test('目标尚未加载时按项目根允许关联查询，结果写回服务端 worktreeId；已加载不可用或无项目才拒绝', () => {
  // 仅 projectRoot，未加载 Git 状态：提示词仍禁用，但关联可按服务端默认工作树发起。
  const unloaded = createShared();
  const query = getSharedGitTargetQuery(unloaded);
  assert.equal(query.targetLoaded, false);
  assert.equal(query.available, false);
  assert.equal(query.projectRoot, 'E:/repo');
  assert.equal(query.worktreeId, null);
  assert.equal(query.associationsAvailable, true);
  assert.equal(query.associationsReason, '');
  const prompt = getGitPromptAction({ context: unloaded.targetContext, configuration, isNarrow: false }, 'reviewAll');
  assert.equal(prompt.available, false);

  const started = beginTicketAssociation(unloaded);
  assert.equal(started.started.started, true);
  assert.equal(started.started.targetContext.worktreeId, null);
  const applied = applyGitTicketLinkLookup(unloaded.ticketLinkState, started.started.generation, ticketResult);
  assert.equal(applied.applied, true);
  assert.equal(unloaded.ticketLinkState.lookup.status, 'found');
  assert.equal(unloaded.ticketLinkState.worktreeId, 'wt_current');
  assert.equal(unloaded.ticketLinkState.targetContext.worktreeId, 'wt_current');
  assert.equal(getSharedGitTargetQuery(unloaded).associationsAvailable, true);

  // 未打开 Git 页时已成功的票据关联在随后加载 Git 状态时不会被清掉。
  const loaded = loadSharedSnapshot(unloaded);
  assert.equal(loaded.applied, true);
  assert.equal(unloaded.ticketLinkState.lookup.status, 'found');
  assert.equal(unloaded.ticketLinkState.source.id, 'demo#07');
  assert.equal(getSharedGitTargetQuery(unloaded).worktreeId, null);
  assert.equal(getSharedGitTargetQuery(unloaded).observedWorktreeId, 'wt_current');

  // 已加载且尚无首次提交：关联确实不可用。
  const unborn = createShared();
  loadSharedSnapshot(unborn, { repoState: 'unborn', groups: { conflict: [], staged: [], unstaged: [], untracked: [] }, counts: { total: 0 }, head: null, shortHead: null });
  const unbornQuery = getSharedGitTargetQuery(unborn);
  assert.equal(unbornQuery.targetLoaded, true);
  assert.equal(unbornQuery.associationsAvailable, false);
  assert.match(unbornQuery.associationsReason, /尚无首次提交/);

  // 已加载但项目子目录缺失：关联确实不可用。
  const missing = createShared();
  loadSharedSnapshot(missing, {
    repoState: 'subdir-missing',
    scopePrefix: 'packages/app',
    groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
    counts: { total: 0 },
  });
  const missingQuery = getSharedGitTargetQuery(missing);
  assert.equal(missingQuery.targetLoaded, true);
  assert.equal(missingQuery.associationsAvailable, false);
  assert.match(missingQuery.associationsReason, /子目录/);

  // 无项目：关联不可用，begin 不启动。
  const noProject = createShared({ projectRoot: null });
  const emptyQuery = getSharedGitTargetQuery(noProject);
  assert.equal(emptyQuery.projectRoot, null);
  assert.equal(emptyQuery.associationsAvailable, false);
  const rejected = beginTicketAssociation(noProject);
  assert.equal(rejected.started.started, false);
  assert.equal(rejected.started.reason, 'no-project');
});

test('项目切换作废提示词与两个方向关联状态；旧目标的晚到响应不能写回', () => {
  const shared = createShared();
  loadSharedSnapshot(shared);
  selectGitFile(shared.targetContext, { group: 'staged', path: 'src/a.js' });
  stageGitPromptResult(shared.targetContext, { id: 'prompt-a', kind: 'file', group: 'staged', path: 'src/a.js' });
  const commit = beginCommitAssociation(shared);
  const ticket = beginTicketAssociation(shared);
  assert.equal(commit.started.started, true);
  assert.equal(ticket.started.started, true);
  assert.equal(shared.targetContext.pendingPrompts.length, 1);
  assert.equal('association' in shared.targetContext, false);

  const expected = { targetGeneration: commit.query.targetGeneration, projectRoot: commit.query.projectRoot };
  assert.equal(isSharedGitTargetRequestCurrent(shared, expected), true);
  const change = switchSharedGitProject(shared, 'E:/other');
  assert.equal(change.changed, true);
  assert.deepEqual(change.clearedPromptIds, ['prompt-a']);
  assert.equal(shared.targetContext.pendingPrompts.length, 0);
  assert.equal(shared.targetContext.selection.file, null);
  assert.equal(shared.gitLinkState.source, null);
  assert.equal(shared.ticketLinkState.source, null);
  assert.equal(shared.gitLinkState.lookup.status, 'idle');
  assert.equal(shared.ticketLinkState.lookup.status, 'idle');
  assert.equal(change.linkInvalidated, true);
  assert.equal(change.ticketLinkInvalidated, true);
  const switchedQuery = getSharedGitTargetQuery(shared);
  assert.equal(switchedQuery.projectRoot, 'E:/other');
  assert.equal(switchedQuery.associationsAvailable, true);
  assert.equal(isSharedGitTargetRequestCurrent(shared, expected), false);

  // 两个方向的真实 apply API 都拒绝旧目标/旧世代的在途响应。
  assert.equal(applyGitCommitLinkLookup(shared.gitLinkState, commit.started.generation, commitResult).applied, false);
  assert.equal(applyGitTicketLinkLookup(shared.ticketLinkState, ticket.started.generation, ticketResult).applied, false);
  assert.equal(shared.gitLinkState.lookup.status, 'idle');
  assert.equal(shared.ticketLinkState.lookup.status, 'idle');
});

test('两个方向各自维护 lookup 世代：交错发起并分别 apply 均得到结果，互不因对方覆盖而卡 loading', () => {
  const shared = createShared();
  loadSharedSnapshot(shared);
  const commitFirst = beginCommitAssociation(shared);
  const ticketFirst = beginTicketAssociation(shared);
  assert.equal(commitFirst.started.started, true);
  assert.equal(ticketFirst.started.started, true);
  assert.equal(shared.gitLinkState.lookup.status, 'loading');
  assert.equal(shared.ticketLinkState.lookup.status, 'loading');

  // 交错返回：先 commit，再 ticket；两者都必须写入自己的状态机。
  const commitApplied = applyGitCommitLinkLookup(shared.gitLinkState, commitFirst.started.generation, commitResult);
  assert.equal(commitApplied.applied, true);
  assert.equal(shared.gitLinkState.lookup.status, 'found');
  assert.equal(shared.gitLinkState.source.hash, HASH_A);
  const ticketApplied = applyGitTicketLinkLookup(shared.ticketLinkState, ticketFirst.started.generation, ticketResult);
  assert.equal(ticketApplied.applied, true);
  assert.equal(shared.ticketLinkState.lookup.status, 'found');
  assert.equal(shared.ticketLinkState.source.id, 'demo#07');
  assert.equal(shared.ticketLinkState.worktreeId, 'wt_current');

  // 新一轮重查中，各自旧世代被拒绝；另一个方向的成功响应对此方向无影响。
  const commitSecond = beginCommitAssociation(shared);
  const ticketSecond = beginTicketAssociation(shared);
  assert.equal(applyGitCommitLinkLookup(shared.gitLinkState, commitSecond.started.generation, commitResult).applied, true);
  assert.equal(shared.gitLinkState.lookup.status, 'found');
  assert.equal(shared.ticketLinkState.lookup.status, 'loading');
  assert.equal(applyGitTicketLinkLookup(shared.ticketLinkState, ticketFirst.started.generation, ticketResult).applied, false);
  assert.equal(shared.ticketLinkState.lookup.status, 'loading');
  assert.equal(applyGitTicketLinkLookup(shared.ticketLinkState, ticketSecond.started.generation, ticketResult).applied, true);
  assert.equal(shared.ticketLinkState.lookup.status, 'found');
});

test('观测工作树 commit→ticket 切换：保留当前票据与预览，作废旧提交/关联/在途/返回目标，等待用户手动重查', () => {
  const shared = createShared();
  loadSharedSnapshot(shared);
  const { started: commitStarted } = beginCommitAssociation(shared);
  assert.equal(commitStarted.started, true);
  const { started: ticketStarted } = beginTicketAssociation(shared);
  assert.equal(ticketStarted.started, true);
  assert.equal(shared.ticketLinkState.lookup.status, 'loading');
  stageGitPromptResult(shared.targetContext, { id: 'prompt-file', kind: 'file', group: 'staged', path: 'src/a.js' });

  const change = switchSharedGitWorktree(shared, 'wt_linked');
  assert.equal(change.changed, true);
  assert.equal(change.linkChange.invalidated, true);
  assert.equal(change.ticketChange.invalidated, true);
  assert.equal(change.ticketChange.startLookup, false);
  assert.equal(change.ticketChange.stayedBrowsing, false);
  assert.equal(change.ticketChange.source.id, 'demo#07');
  assert.equal(shared.ticketLinkState.source.id, 'demo#07');
  assert.equal(shared.ticketLinkState.source.relativePath, '.scratch/demo/tickets/07.md');
  assert.equal(shared.ticketLinkState.lookup.status, 'idle');
  assert.equal(shared.ticketLinkState.returnSnapshot, null);
  assert.equal(shared.gitLinkState.source, null);
  assert.equal(shared.gitLinkState.lookup.status, 'idle');
  assert.equal(shared.targetContext.pendingPrompts.length, 0);
  assert.equal(shared.targetContext.requestedWorktreeId, 'wt_linked');
  assert.equal(getSharedGitTargetQuery(shared).worktreeId, 'wt_linked');
  assert.equal(getSharedGitTargetQuery(shared).targetLoaded, false);
  assert.equal(getSharedGitTargetQuery(shared).associationsAvailable, true);

  // 工作树切换前的两个方向在途响应均被拒绝。
  assert.equal(applyGitCommitLinkLookup(shared.gitLinkState, commitStarted.generation, commitResult).applied, false);
  assert.equal(applyGitTicketLinkLookup(shared.ticketLinkState, ticketStarted.generation, ticketResult).applied, false);
  assert.equal(shared.gitLinkState.lookup.status, 'idle');
  assert.equal(shared.ticketLinkState.lookup.status, 'idle');

  // 新工作树快照就绪后，共享描述符给出 linked worktree，重查沿用同一目标。
  const applied = loadSharedSnapshot(shared, {
    observedWorktreeId: 'wt_linked',
    toplevel: 'E:/repo-wt',
  });
  assert.equal(applied.applied, true);
  const query = getSharedGitTargetQuery(shared);
  assert.equal(query.available, true);
  assert.equal(query.worktreeId, 'wt_linked');
  assert.equal(query.observedWorktreeId, 'wt_linked');
  assert.equal(query.associationsAvailable, true);
  const retrigger = beginTicketAssociation(shared);
  assert.equal(retrigger.started.started, true);
  assert.equal(retrigger.started.targetContext.worktreeId, 'wt_linked');
  assert.equal(retrigger.started.targetContext.observedWorktreeId, 'wt_linked');
  assert.equal(retrigger.started.targetContext.projectRoot, 'E:/repo');
  // 提示词模型看到的是同一共享上下文的新目标。
  shared.targetContext.selection.file = { group: 'staged', path: 'src/a.js' };
  shared.targetContext.selection.commit = HASH_A;
  const prompt = getGitPromptAction({
    context: shared.targetContext,
    commitDetail: { hash: HASH_A, files: [{ status: 'M', path: 'src/a.js', oldPath: null }], totalFileCount: 1 },
    configuration,
    isNarrow: false,
    subtab: 'history',
  }, 'reviewCommit');
  assert.equal(prompt.available, true);
  assert.match(prompt.text, /执行目录：E:\/repo-wt/);
  assert.doesNotMatch(prompt.text, /票据归属/);
});

test('失效回退共同作废提示词结果与关联状态，保留当前票据并按默认工作树恢复', () => {
  const shared = createShared();
  loadSharedSnapshot(shared, {
    observedWorktreeId: 'wt_linked',
    toplevel: 'E:/repo-wt',
  }, [{ hash: HASH_A, subject: 'first' }]);
  // observed 是 linked，但 requestedWorktreeId 初始仍为 null（当前项目工作树）。模拟已选择 linked。
  const switched = switchSharedGitWorktree(shared, 'wt_linked');
  assert.equal(switched.changed, true);
  loadSharedSnapshot(shared, { observedWorktreeId: 'wt_linked', toplevel: 'E:/repo-wt' });
  const { started: ticketStarted } = beginTicketAssociation(shared);
  assert.equal(ticketStarted.started, true);
  stageGitPromptResult(shared.targetContext, { id: 'prompt-commit', kind: 'commit', hash: HASH_A });
  assert.equal(getSharedGitTargetQuery(shared).associationsAvailable, true);

  const fallback = fallbackSharedGitWorktree(shared, { message: '原观测工作树已失效，已回退到当前项目工作树。' });
  assert.equal(fallback.changed, true);
  assert.equal(fallback.reason, 'worktree-fallback');
  assert.equal(shared.targetContext.pendingPrompts.length, 0);
  assert.equal(shared.targetContext.requestedWorktreeId, null);
  assert.equal(fallback.ticketChange.source.id, 'demo#07');
  assert.equal(shared.ticketLinkState.source.id, 'demo#07');
  assert.equal(shared.ticketLinkState.lookup.status, 'idle');
  assert.equal(shared.gitLinkState.source, null);
  assert.equal(getSharedGitTargetQuery(shared).worktreeId, null);
  assert.equal(getSharedGitTargetQuery(shared).targetLoaded, false);
  assert.equal(getSharedGitTargetQuery(shared).associationsAvailable, true);
  assert.equal(applyGitTicketLinkLookup(shared.ticketLinkState, ticketStarted.generation, ticketResult).applied, false);

  const recovered = loadSharedSnapshot(shared);
  assert.equal(recovered.applied, true);
  const query = getSharedGitTargetQuery(shared);
  assert.equal(query.available, true);
  assert.equal(query.associationsAvailable, true);
  assert.equal(query.worktreeId, null);
  assert.equal(query.observedWorktreeId, 'wt_current');
  const retrigger = beginTicketAssociation(shared);
  assert.equal(retrigger.started.targetContext.worktreeId, null);
  assert.equal(retrigger.started.targetContext.observedWorktreeId, 'wt_current');
});

test('同一目标下刷新保留未复制提示词/选择/关联结果与查询参数；重新查询使旧响应失效', () => {
  const shared = createShared();
  loadSharedSnapshot(shared);
  selectGitFile(shared.targetContext, { group: 'staged', path: 'src/a.js' });
  stageGitPromptResult(shared.targetContext, { id: 'prompt-a', kind: 'file', group: 'staged', path: 'src/a.js' });
  const { query: beforeQuery, started } = beginCommitAssociation(shared);
  assert.equal(applyGitCommitLinkLookup(shared.gitLinkState, started.generation, commitResult).applied, true);

  const refreshed = loadSharedSnapshot(shared, {}, [{ hash: HASH_A, subject: 'first updated' }, { hash: HASH_B, subject: 'second' }]);
  assert.equal(refreshed.applied, true);
  assert.equal(refreshed.mode, 'refresh');
  assert.equal(shared.targetContext.pendingPrompts.length, 1);
  assert.deepEqual(shared.targetContext.selection.file, { group: 'staged', path: 'src/a.js' });
  assert.equal(shared.gitLinkState.lookup.status, 'found');
  const afterQuery = getSharedGitTargetQuery(shared);
  assert.equal(afterQuery.projectRoot, beforeQuery.projectRoot);
  assert.equal(afterQuery.worktreeId, beforeQuery.worktreeId);
  assert.equal(afterQuery.targetGeneration, beforeQuery.targetGeneration);
  assert.equal(isSharedGitTargetRequestCurrent(shared, {
    targetGeneration: beforeQuery.targetGeneration,
    projectRoot: beforeQuery.projectRoot,
  }), true);

  // 顶栏刷新重新查询时，新一轮使旧在途响应失效。
  const newLookup = beginCommitAssociation(shared);
  assert.equal(newLookup.started.started, true);
  assert.ok(newLookup.started.generation > started.generation);
  assert.equal(applyGitCommitLinkLookup(shared.gitLinkState, started.generation, commitResult).applied, false);
  assert.equal(shared.gitLinkState.lookup.status, 'loading');
  assert.equal(applyGitCommitLinkLookup(shared.gitLinkState, newLookup.started.generation, { ...commitResult, targets: [] }).applied, true);
  assert.equal(shared.gitLinkState.lookup.status, 'none');
});

test('宽窄栏共享切换：≤800 同时作废两个方向关联并关闭浏览，>800 才允许关联；提示词语义保持', () => {
  const shared = createShared({ isWide: true });
  loadSharedSnapshot(shared);
  beginCommitAssociation(shared);
  beginTicketAssociation(shared);
  shared.gitLinkState.page = 'browse';
  assert.equal(shared.gitLinkState.isWide, true);

  const narrow = setSharedGitViewportWide(shared, false);
  assert.equal(narrow.changed, true);
  assert.equal(narrow.isWide, false);
  assert.equal(narrow.linkInvalidated, true);
  assert.equal(narrow.linkClosedBrowse, true);
  assert.equal(narrow.ticketLinkInvalidated, true);
  assert.equal(shared.gitLinkState.isWide, false);
  assert.equal(shared.gitLinkState.source, null);
  assert.equal(shared.gitLinkState.page, 'source');
  assert.equal(shared.ticketLinkState.isWide, false);
  assert.equal(shared.ticketLinkState.source, null);
  shared.targetContext.selection.commit = HASH_A;

  const narrowPrompt = getGitPromptAction({
    context: shared.targetContext,
    commitDetail: { hash: HASH_A, files: [{ status: 'M', path: 'src/a.js', oldPath: null }], totalFileCount: 1 },
    configuration,
    isNarrow: true,
    subtab: 'history',
  }, 'reviewCommit');
  assert.equal(narrowPrompt.available, false);
  assert.match(narrowPrompt.disabledReason, /宽屏/);

  const wide = setSharedGitViewportWide(shared, true);
  assert.equal(wide.isWide, true);
  assert.equal(shared.gitLinkState.isWide, true);
  assert.equal(shared.ticketLinkState.isWide, true);
  const widePrompt = getGitPromptAction({
    context: shared.targetContext,
    commitDetail: { hash: HASH_A, files: [{ status: 'M', path: 'src/a.js', oldPath: null }], totalFileCount: 1 },
    configuration,
    isNarrow: false,
    subtab: 'history',
  }, 'reviewCommit');
  assert.equal(widePrompt.available, true);
  assert.match(widePrompt.text, new RegExp(`完整 SHA：${HASH_A}`));
});
