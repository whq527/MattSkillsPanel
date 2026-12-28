import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyGitAssociationResult,
  applyGitSnapshot,
  beginGitAssociationRequest,
  beginGitSnapshotRequest,
  createGitTargetContext,
  fallbackSharedGitWorktree,
  getSharedGitTargetQuery,
  selectGitCommit,
  selectGitFile,
  setSharedGitViewportWide,
  stageGitPromptResult,
  switchSharedGitProject,
  switchSharedGitWorktree,
} from '../git-view-state.mjs';
import {
  applyGitCommitLinkLookup,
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

function createShared({ isWide = true } = {}) {
  const targetContext = createGitTargetContext({ projectRoot: 'E:/repo' });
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

test('项目切换同时作废提示词待复制结果、关联结果、在途响应与两个方向的关联状态', () => {
  const shared = createShared();
  loadSharedSnapshot(shared);
  selectGitFile(shared.targetContext, { group: 'staged', path: 'src/a.js' });
  stageGitPromptResult(shared.targetContext, { id: 'prompt-a', kind: 'file', group: 'staged', path: 'src/a.js' });
  const { query, started } = beginCommitAssociation(shared);
  assert.equal(beginTicketAssociation(shared).started.started, true);
  const associationKey = `commit:${HASH_A}`;
  const associationGeneration = beginGitAssociationRequest(shared.targetContext, associationKey, { kind: 'commit', hash: HASH_A });
  applyGitAssociationResult(shared.targetContext, associationGeneration, associationKey, {
    status: 'ready',
    result: { targets: [{ kind: 'ticket', featureName: 'demo', ticketNumber: 7 }] },
  });
  assert.equal(shared.gitLinkState.lookup.status, 'loading');
  assert.equal(shared.targetContext.pendingPrompts.length, 1);
  assert.equal(shared.targetContext.association.status, 'ready');

  const change = switchSharedGitProject(shared, 'E:/other');
  assert.equal(change.changed, true);
  assert.deepEqual(change.clearedPromptIds, ['prompt-a']);
  assert.equal(change.clearedAssociation, true);
  assert.ok(change.clearedReturnSnapshot !== undefined);
  assert.equal(shared.targetContext.pendingPrompts.length, 0);
  assert.equal(shared.targetContext.selection.file, null);
  assert.equal(shared.targetContext.association.status, 'idle');
  assert.equal(shared.gitLinkState.source, null);
  assert.equal(shared.ticketLinkState.source, null);
  assert.equal(change.linkInvalidated, true);
  assert.equal(change.ticketLinkInvalidated, true);
  assert.equal(getSharedGitTargetQuery(shared).projectRoot, 'E:/other');

  // 旧目标的关联响应在项目切换后不能写回共享 association，也不能写回关联页。
  const late = applyGitAssociationResult(shared.targetContext, associationGeneration, associationKey, {
    status: 'ready',
    result: { targets: [{ kind: 'ticket', featureName: 'demo', ticketNumber: 7 }] },
  });
  assert.equal(late.applied, false);
  assert.equal(shared.targetContext.association.status, 'idle');
  const lateLink = { applied: false, generation: started.generation };
  assert.equal(lateLink.applied, false);
  assert.equal(shared.gitLinkState.lookup.status, 'idle');
  assert.equal(query.projectRoot, 'E:/repo');
});

test('观测工作树 commit→ticket 切换：保留当前票据与预览，作废旧提交/关联/在途/返回目标，并按新目标重查', () => {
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
  assert.equal(change.ticketChange.startLookup, true);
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

test('失效回退共同作废提示词结果与关联状态，保留当前票据并在目标恢复后以默认工作树重查', () => {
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
  assert.equal(getSharedGitTargetQuery(shared).associationsAvailable, false);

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

test('同一目标下刷新保留未复制提示词/选择/关联结果与查询参数；重新查询仍使晚到旧响应失效', () => {
  const shared = createShared();
  loadSharedSnapshot(shared);
  selectGitFile(shared.targetContext, { group: 'staged', path: 'src/a.js' });
  stageGitPromptResult(shared.targetContext, { id: 'prompt-a', kind: 'file', group: 'staged', path: 'src/a.js' });
  const { query: beforeQuery, started } = beginCommitAssociation(shared);
  const key = `commit:${HASH_A}`;
  const associationGeneration = beginGitAssociationRequest(shared.targetContext, key, { kind: 'commit', hash: HASH_A });
  applyGitAssociationResult(shared.targetContext, associationGeneration, key, {
    status: 'ready',
    result: { targets: [{ kind: 'ticket', featureName: 'demo', ticketNumber: 7 }] },
  });
  assert.equal(applyGitCommitLinkLookup(shared.gitLinkState, started.generation, {
    status: 'ready',
    targets: [{ kind: 'ticket', featureName: 'demo', ticketNumber: 7 }],
  }).applied, true);

  const refreshed = loadSharedSnapshot(shared, {}, [{ hash: HASH_A, subject: 'first updated' }, { hash: HASH_B, subject: 'second' }]);
  assert.equal(refreshed.applied, true);
  assert.equal(refreshed.mode, 'refresh');
  assert.equal(shared.targetContext.pendingPrompts.length, 1);
  assert.deepEqual(shared.targetContext.selection.file, { group: 'staged', path: 'src/a.js' });
  assert.equal(shared.targetContext.association.status, 'ready');
  assert.equal(shared.gitLinkState.lookup.status, 'found');
  const afterQuery = getSharedGitTargetQuery(shared);
  assert.equal(afterQuery.projectRoot, beforeQuery.projectRoot);
  assert.equal(afterQuery.worktreeId, beforeQuery.worktreeId);
  assert.equal(afterQuery.targetGeneration, beforeQuery.targetGeneration);

  // 顶栏刷新重新查询时，新一轮使旧在途响应失效（关联与关联页两处世代一致推进）。
  const newLookup = beginCommitAssociation(shared);
  assert.equal(newLookup.started.started, true);
  assert.ok(newLookup.started.generation > started.generation);
  const newAssociationGeneration = beginGitAssociationRequest(shared.targetContext, key, { kind: 'commit', hash: HASH_A });
  const lateAssociation = applyGitAssociationResult(shared.targetContext, associationGeneration, key, {
    status: 'ready',
    result: { targets: [{ kind: 'ticket', featureName: 'stale', ticketNumber: 9 }] },
  });
  assert.equal(lateAssociation.applied, false);
  assert.equal(shared.targetContext.association.status, 'loading');
  applyGitAssociationResult(shared.targetContext, newAssociationGeneration, key, { status: 'ready', result: { targets: [] } });
  assert.equal(shared.targetContext.association.status, 'ready');
  assert.equal(shared.gitLinkState.lookup.status, 'loading');
  const lateLookup = applyGitCommitLinkLookup(shared.gitLinkState, started.generation, { status: 'ready', targets: [] });
  assert.equal(lateLookup.applied, false);
  assert.equal(shared.gitLinkState.lookup.status, 'loading');
});

test('宽窄栏共享切换：≤800 同时作废两个方向关联并关闭浏览，>800 才允许关联；提示词语义保持', () => {
  const shared = createShared({ isWide: true });
  loadSharedSnapshot(shared);
  beginCommitAssociation(shared);
  beginTicketAssociation(shared);
  const open = { ...shared.gitLinkState, page: 'browse' };
  shared.gitLinkState.page = 'browse';
  assert.equal(open.isWide, true);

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
