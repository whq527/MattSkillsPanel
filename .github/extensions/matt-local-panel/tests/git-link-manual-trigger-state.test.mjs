import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GIT_LINK_LOOKUP_BUTTON,
  GIT_LINK_RETRY_BUTTON,
  GIT_TICKET_LINK_LOOKUP_BUTTON,
  GIT_TICKET_LINK_RETRY_BUTTON,
  applyGitCommitLinkLookup,
  applyGitLinkTicketPreview,
  applyGitTicketLinkCommitDetail,
  applyGitTicketLinkLookup,
  beginGitCommitLinkLookup,
  beginGitTicketLinkLookup,
  createGitLinkViewState,
  createGitTicketLinkViewState,
  getGitLinkLauncher,
  getGitLinkView,
  getGitTicketLinkLauncher,
  getGitTicketLinkView,
  handleGitTicketLinkWorktreeChange,
  openGitLinkBrowse,
  openGitTicketLinkBrowse,
  prepareGitCommitLinkSource,
  prepareGitTicketLinkSource,
  selectGitLinkTicket,
  syncGitCommitLinkTarget,
  syncGitTicketLinkTarget,
} from '../git-link-view-state.mjs';

const HASH = 'a371d92f6b4e4b5f9a0c5e8d7f6a5b4c3d2e1f00';
const OTHER_HASH = 'b371d92f6b4e4b5f9a0c5e8d7f6a5b4c3d2e1f00';

function ticketTarget(id = 'ticket:07') {
  const number = id.replace(/^ticket:/, '').slice(0, 2);
  return {
    kind: 'ticket',
    id,
    relativePath: `.scratch/alpha/issues/07-x.md`,
    featureName: 'alpha',
    ticketNumber: number,
    title: '票据 07',
  };
}

function commitSource(hash = HASH) {
  return {
    kind: 'commit',
    hash,
    shortHash: hash.slice(0, 7),
    subject: 'chore: ship alpha#07',
    authorName: 'Alice',
    authoredAt: 1700000000000,
  };
}

function ticketSource(id = 'ticket:07') {
  return {
    kind: 'ticket',
    id,
    relativePath: `.scratch/alpha/issues/${id.replace(/^ticket:/, '')}-x.md`,
    featureName: 'alpha',
    ticketNumber: id.replace(/^ticket:/, '').slice(0, 2),
    title: '票据来源',
  };
}

function commitResult(hash = HASH, targets = []) {
  return {
    direction: 'commit-to-tickets',
    status: targets.length ? 'found' : 'none',
    complete: true,
    reasons: [],
    worktreeId: 'wt-main',
    scopePrefix: '',
    source: { kind: 'commit', hash, shortHash: hash.slice(0, 7), subject: 'chore: ship alpha#07' },
    targets,
    candidates: [],
    unresolved: [],
  };
}

function commitTarget(hash = HASH) {
  return {
    kind: 'commit',
    hash,
    shortHash: hash.slice(0, 7),
    subject: 'feat: linked commit',
    authorName: 'Alice',
    authorEmail: 'alice@example.com',
    authoredAt: 1700000000000,
    authoredIso: '2026-01-02T00:00:00.000Z',
    committedAt: 1700000000000,
    parents: [],
    isMerge: false,
    sortKey: [0, -1700000000000, 0, hash],
    sources: [],
  };
}

function ticketResult(hash = HASH, targets = [commitTarget(hash), commitTarget(OTHER_HASH)]) {
  return {
    direction: 'ticket-to-commits',
    status: targets.length ? 'found' : 'none',
    complete: true,
    reasons: [],
    worktreeId: 'wt-main',
    scopePrefix: '',
    source: { kind: 'ticket', id: 'ticket:07', relativePath: '.scratch/alpha/issues/07-x.md' },
    targets,
    candidates: [],
    unresolved: [],
  };
}

function targetContext({ worktreeId = 'wt-main', available = true, reason = '', projectRoot = 'E:/proj' } = {}) {
  return {
    projectRoot,
    requestedWorktreeId: worktreeId,
    observedWorktreeId: worktreeId,
    relativeSubdir: '',
    available: true,
    executionDir: `E:/observed/${worktreeId}`,
    availability: {
      git: { available: true, reason: '' },
      associations: { available, reason },
    },
  };
}

function commitOptions(overrides = {}) {
  return {
    source: commitSource(),
    target: targetContext(),
    sourceList: { visibleIds: ['ticket:07'], settingsText: '状态筛选「未完成」' },
    ...overrides,
  };
}

function ticketOptions(overrides = {}) {
  return {
    source: ticketSource(),
    target: targetContext(),
    sourceList: { visibleHashes: [HASH], settingsText: '当前已加载 1 条提交' },
    ...overrides,
  };
}

function loadCommit(state, options = commitOptions()) {
  const prepared = prepareGitCommitLinkSource(state, options);
  assert.equal(prepared.prepared, true);
  const started = beginGitCommitLinkLookup(state, options);
  assert.equal(started.started, true);
  assert.equal(applyGitCommitLinkLookup(state, started.generation, commitResult(HASH, [ticketTarget('ticket:07'), ticketTarget('ticket:08')])).applied, true);
  return { prepared, started };
}

function loadTicket(state, options = ticketOptions()) {
  const prepared = prepareGitTicketLinkSource(state, options);
  assert.equal(prepared.prepared, true);
  const started = beginGitTicketLinkLookup(state, options);
  assert.equal(started.started, true);
  assert.equal(applyGitTicketLinkLookup(state, started.generation, ticketResult()).applied, true);
  return { prepared, started };
}

test('提交详情启动条默认待触发：宽栏显示查找按钮，窄栏不进入；完成态保留主操作并支持重新查找', () => {
  const state = createGitLinkViewState({ projectRoot: null, isWide: true });
  const prepared = prepareGitCommitLinkSource(state, commitOptions());
  assert.equal(prepared.prepared, true);
  let launcher = getGitLinkLauncher(state);
  assert.equal(launcher.visible, true);
  assert.equal(launcher.status, 'idle');
  assert.equal(launcher.statusText, '尚未查找关联票据');
  assert.equal(launcher.canAct, false);
  assert.equal(launcher.action, null);
  assert.equal(launcher.canLookup, true);
  assert.equal(launcher.lookupLabel, GIT_LINK_LOOKUP_BUTTON);
  assert.equal(launcher.lookupLabel, '查找关联票据');
  assert.equal(launcher.available, true);

  const started = beginGitCommitLinkLookup(state, commitOptions());
  assert.equal(started.started, true);
  launcher = getGitLinkLauncher(state);
  assert.equal(launcher.status, 'loading');
  assert.equal(launcher.canLookup, false);
  assert.equal(launcher.lookupLabel, null);
  assert.equal(launcher.canAct, false);
  assert.equal(launcher.action, null);

  const found = applyGitCommitLinkLookup(state, started.generation, commitResult(HASH, [ticketTarget()]));
  assert.equal(found.applied, true);
  launcher = getGitLinkLauncher(state);
  assert.equal(launcher.action, 'open');
  assert.equal(launcher.buttonLabel, '打开 alpha#07');
  assert.equal(launcher.canLookup, true);
  assert.equal(launcher.lookupLabel, GIT_LINK_RETRY_BUTTON);
  assert.equal(launcher.lookupLabel, '重新查找');

  const none = createGitLinkViewState({ projectRoot: null, isWide: true });
  prepareGitCommitLinkSource(none, commitOptions());
  const noneLookup = beginGitCommitLinkLookup(none, commitOptions());
  applyGitCommitLinkLookup(none, noneLookup.generation, commitResult(HASH, []));
  launcher = getGitLinkLauncher(none);
  assert.equal(launcher.status, 'none');
  assert.equal(launcher.canAct, false);
  assert.equal(launcher.action, null);
  assert.equal(launcher.canLookup, true);
  assert.equal(launcher.lookupLabel, '重新查找');

  const narrow = createGitLinkViewState({ projectRoot: null, isWide: false });
  assert.equal(prepareGitCommitLinkSource(narrow, commitOptions()).prepared, false);
  launcher = getGitLinkLauncher(narrow);
  assert.equal(launcher.visible, false);
  assert.equal(launcher.canLookup, false);
});

test('票据启动条默认待触发：宽栏显示查找按钮，完成态可重新查找；窄栏不进入', () => {
  const state = createGitTicketLinkViewState({ projectRoot: null, isWide: true });
  prepareGitTicketLinkSource(state, ticketOptions());
  let launcher = getGitTicketLinkLauncher(state);
  assert.equal(launcher.visible, true);
  assert.equal(launcher.status, 'idle');
  assert.equal(launcher.statusText, '尚未查找关联提交');
  assert.equal(launcher.canAct, false);
  assert.equal(launcher.action, null);
  assert.equal(launcher.canLookup, true);
  assert.equal(launcher.lookupLabel, GIT_TICKET_LINK_LOOKUP_BUTTON);
  assert.equal(launcher.lookupLabel, '查找关联提交');

  const started = beginGitTicketLinkLookup(state, ticketOptions());
  assert.equal(started.started, true);
  launcher = getGitTicketLinkLauncher(state);
  assert.equal(launcher.status, 'loading');
  assert.equal(launcher.canLookup, false);
  assert.equal(launcher.lookupLabel, null);

  applyGitTicketLinkLookup(state, started.generation, ticketResult(HASH, [commitTarget(HASH)]));
  launcher = getGitTicketLinkLauncher(state);
  assert.equal(launcher.action, 'open');
  assert.equal(launcher.canLookup, true);
  assert.equal(launcher.lookupLabel, GIT_TICKET_LINK_RETRY_BUTTON);
  assert.equal(launcher.lookupLabel, '重新查找');

  const none = createGitTicketLinkViewState({ projectRoot: null, isWide: true });
  prepareGitTicketLinkSource(none, ticketOptions());
  const noneLookup = beginGitTicketLinkLookup(none, ticketOptions());
  applyGitTicketLinkLookup(none, noneLookup.generation, ticketResult(HASH, []));
  launcher = getGitTicketLinkLauncher(none);
  assert.equal(launcher.status, 'none');
  assert.equal(launcher.canAct, false);
  assert.equal(launcher.canLookup, true);
  assert.equal(launcher.lookupLabel, '重新查找');

  const narrow = createGitTicketLinkViewState({ projectRoot: null, isWide: false });
  assert.equal(prepareGitTicketLinkSource(narrow, ticketOptions()).prepared, false);
  assert.equal(getGitTicketLinkLauncher(narrow).visible, false);
  assert.equal(getGitTicketLinkLauncher(narrow).canLookup, false);
});

test('改选提交、改选票据或刷新以 prepare 回到待触发：清空旧结果与浏览返回快照，晚到响应作废', () => {
  const commitState = createGitLinkViewState({ projectRoot: null, isWide: true });
  const { started: commitStarted } = loadCommit(commitState);
  assert.equal(openGitLinkBrowse(commitState, {
    snapshot: { view: 'git', git: { historySelectedHash: OTHER_HASH } },
    focus: { kind: 'git-link-trigger' },
  }).opened, true);
  assert.equal(selectGitLinkTicket(commitState, 'ticket:07').accepted, true);
  const staleCommitGeneration = commitStarted.generation;
  const reprepared = prepareGitCommitLinkSource(commitState, commitOptions({ source: commitSource(OTHER_HASH) }));
  assert.equal(reprepared.prepared, true);
  assert.ok(reprepared.generation > staleCommitGeneration);
  assert.equal(commitState.page, 'source');
  assert.equal(getGitLinkView(commitState).visible, false);
  const commitLauncher = getGitLinkLauncher(commitState);
  assert.equal(commitLauncher.status, 'idle');
  assert.equal(commitLauncher.canAct, false);
  assert.equal(commitLauncher.canLookup, true);
  assert.equal(commitLauncher.lookupLabel, '查找关联票据');
  assert.equal(getGitLinkView(commitState).source.hash, OTHER_HASH);
  assert.equal(applyGitCommitLinkLookup(commitState, staleCommitGeneration, commitResult(HASH, [ticketTarget()])).applied, false);
  assert.equal(applyGitLinkTicketPreview(commitState, 1, 'ticket:07', {
    object: { id: 'ticket:07' }, markdown: 'late', contentHash: 'x',
  }).applied, false);

  const ticketState = createGitTicketLinkViewState({ projectRoot: null, isWide: true });
  const { started: ticketStarted } = loadTicket(ticketState);
  assert.equal(openGitTicketLinkBrowse(ticketState, {
    snapshot: { view: 'tasks', tasks: { selectedId: 'ticket:07' } },
    focus: { kind: 'ticket-link-trigger' },
  }).opened, true);
  const detailGeneration = getGitTicketLinkView(ticketState).detail.generation;
  const staleTicketGeneration = ticketStarted.generation;
  const ticketReprepared = prepareGitTicketLinkSource(ticketState, ticketOptions({ source: ticketSource('ticket:08') }));
  assert.equal(ticketReprepared.prepared, true);
  assert.ok(ticketReprepared.generation > staleTicketGeneration);
  assert.equal(ticketState.page, 'source');
  assert.equal(getGitTicketLinkView(ticketState).visible, false);
  const ticketLauncher = getGitTicketLinkLauncher(ticketState);
  assert.equal(ticketLauncher.status, 'idle');
  assert.equal(ticketLauncher.canAct, false);
  assert.equal(ticketLauncher.canLookup, true);
  assert.equal(ticketLauncher.lookupLabel, '查找关联提交');
  assert.equal(getGitTicketLinkView(ticketState).source.id, 'ticket:08');
  assert.equal(applyGitTicketLinkLookup(ticketState, staleTicketGeneration, ticketResult()).applied, false);
  assert.equal(applyGitTicketLinkCommitDetail(ticketState, detailGeneration, HASH, {
    hash: HASH, shortHash: HASH.slice(0, 7), subject: 'late', files: [],
  }).applied, false);
});

test('观测目标不可用时两侧启动条显示原因且拒绝开始查询，恢复后回到待触发而不是自动查找', () => {
  const unavailable = targetContext({ available: false, reason: '当前目录不是 Git 仓库。' });
  const commitState = createGitLinkViewState({ projectRoot: null, isWide: true });
  const commitPrepared = prepareGitCommitLinkSource(commitState, commitOptions({ target: unavailable }));
  assert.equal(commitPrepared.prepared, true);
  let launcher = getGitLinkLauncher(commitState);
  assert.equal(launcher.visible, true);
  assert.equal(launcher.available, false);
  assert.equal(launcher.unavailableReason, '当前目录不是 Git 仓库。');
  assert.equal(launcher.statusText, '当前目录不是 Git 仓库。');
  assert.equal(launcher.canLookup, false);
  assert.equal(launcher.canAct, false);
  assert.equal(launcher.lookupLabel, null);
  assert.equal(beginGitCommitLinkLookup(commitState, commitOptions({ target: unavailable })).started, false);
  assert.equal(beginGitCommitLinkLookup(commitState, commitOptions({ target: unavailable })).reason, 'target-unavailable');

  const commitSync = syncGitCommitLinkTarget(commitState, { target: targetContext() });
  assert.equal(commitSync.changed, true);
  launcher = getGitLinkLauncher(commitState);
  assert.equal(launcher.available, true);
  assert.equal(launcher.status, 'idle');
  assert.equal(launcher.canLookup, true);
  assert.equal(launcher.lookupLabel, '查找关联票据');

  const ticketState = createGitTicketLinkViewState({ projectRoot: null, isWide: true });
  prepareGitTicketLinkSource(ticketState, ticketOptions({ target: unavailable }));
  let ticketLauncher = getGitTicketLinkLauncher(ticketState);
  assert.equal(ticketLauncher.visible, true);
  assert.equal(ticketLauncher.available, false);
  assert.equal(ticketLauncher.unavailableReason, '当前目录不是 Git 仓库。');
  assert.equal(ticketLauncher.statusText, '当前目录不是 Git 仓库。');
  assert.equal(ticketLauncher.canLookup, false);
  assert.equal(ticketLauncher.lookupLabel, null);
  assert.equal(beginGitTicketLinkLookup(ticketState, ticketOptions({ target: unavailable })).started, false);
  assert.equal(beginGitTicketLinkLookup(ticketState, ticketOptions({ target: unavailable })).reason, 'target-unavailable');

  const ticketSync = syncGitTicketLinkTarget(ticketState, { target: targetContext() });
  assert.equal(ticketSync.changed, true);
  ticketLauncher = getGitTicketLinkLauncher(ticketState);
  assert.equal(ticketLauncher.available, true);
  assert.equal(ticketLauncher.status, 'idle');
  assert.equal(ticketLauncher.canLookup, true);
  assert.equal(ticketLauncher.lookupLabel, '查找关联提交');

  // 已完成结果遇到目标失效：旧结果与在途代数作废，恢复后仍是待触发。
  const completed = createGitLinkViewState({ projectRoot: null, isWide: true });
  const { started } = loadCommit(completed);
  const reset = syncGitCommitLinkTarget(completed, { target: unavailable });
  assert.equal(reset.changed, true);
  assert.equal(reset.reset, true);
  launcher = getGitLinkLauncher(completed);
  assert.equal(launcher.status, 'idle');
  assert.equal(launcher.canLookup, false);
  assert.equal(launcher.statusText, '当前目录不是 Git 仓库。');
  assert.equal(applyGitCommitLinkLookup(completed, started.generation, commitResult(HASH, [ticketTarget()])).applied, false);
  syncGitCommitLinkTarget(completed, { target: targetContext() });
  launcher = getGitLinkLauncher(completed);
  assert.equal(launcher.status, 'idle');
  assert.equal(launcher.canLookup, true);
});

test('票据→提交浏览页内切换工作树或回退：保留页面和当前票据、清空旧提交与列表、提供手动重查且不自动开始', () => {
  for (const reason of ['worktree-changed', 'worktree-fallback']) {
    const state = createGitTicketLinkViewState({ projectRoot: null, isWide: true });
    const { started } = loadTicket(state);
    const snapshot = { view: 'tasks', tasks: { selectedId: 'ticket:07' }, focus: { kind: 'ticket-link-trigger' } };
    assert.equal(openGitTicketLinkBrowse(state, { snapshot, focus: { kind: 'ticket-link-trigger' } }).opened, true);
    const viewBefore = getGitTicketLinkView(state);
    const detailGeneration = viewBefore.detail.generation;
    const change = handleGitTicketLinkWorktreeChange(state, { reason, worktreeId: 'wt-new' });
    assert.equal(change.changed, true);
    assert.equal(change.preservedTicket, true);
    assert.equal(change.stayedBrowsing, true);
    assert.equal(change.closedBrowse, false);
    assert.equal(change.startLookup, false);

    const view = getGitTicketLinkView(state);
    assert.equal(view.visible, true);
    assert.equal(view.page, 'browse');
    assert.equal(view.source.id, 'ticket:07');
    assert.equal(view.worktreeId, 'wt-new');
    assert.equal(view.lookup.status, 'idle');
    assert.equal(view.entries.length, 0);
    assert.equal(view.activeCommitHash, null);
    assert.equal(view.detail.status, 'idle');
    assert.equal(view.diff.status, 'idle');
    assert.ok(view.returnBar, '保留具名返回条，仍可回到来源票据');
    assert.equal(view.canLookup, true);
    assert.equal(view.lookupLabel, '重新查找');
    assert.equal(applyGitTicketLinkLookup(state, started.generation, ticketResult()).applied, false);
    assert.equal(applyGitTicketLinkCommitDetail(state, detailGeneration, HASH, {
      hash: HASH, shortHash: HASH.slice(0, 7), subject: 'late', files: [],
    }).applied, false);

    // 目标快照到位后若不可用：页面保留并显示原因、禁用重查；恢复就绪后回到可手动重查，不自动发请求。
    const unavailable = targetContext({ worktreeId: 'wt-new', available: false, reason: '未找到可用的 Git，无法读取仓库状态。' });
    const downgraded = syncGitTicketLinkTarget(state, { target: unavailable });
    assert.equal(downgraded.changed, true);
    let unavailableView = getGitTicketLinkView(state);
    assert.equal(unavailableView.visible, true);
    assert.equal(unavailableView.available, false);
    assert.equal(unavailableView.canLookup, false);
    assert.equal(unavailableView.lookupLabel, null);
    assert.equal(unavailableView.lookup.statusText, '未找到可用的 Git，无法读取仓库状态。');
    const recovered = syncGitTicketLinkTarget(state, { target: targetContext({ worktreeId: 'wt-new' }) });
    assert.equal(recovered.changed, true);
    const recoveredView = getGitTicketLinkView(state);
    assert.equal(recoveredView.visible, true);
    assert.equal(recoveredView.lookup.status, 'idle');
    assert.equal(recoveredView.canLookup, true);
    assert.equal(recoveredView.lookupLabel, '重新查找');
  }
});

test('票据→提交来源态切换工作树：保留来源和待触发入口，只在用户点击后按新工作树查找', () => {
  const state = createGitTicketLinkViewState({ projectRoot: null, isWide: true });
  const { started } = loadTicket(state);
  const change = handleGitTicketLinkWorktreeChange(state, { reason: 'worktree-changed', worktreeId: 'wt-new' });
  assert.equal(change.preservedTicket, true);
  assert.equal(change.stayedBrowsing, false);
  assert.equal(change.startLookup, false);
  let launcher = getGitTicketLinkLauncher(state);
  assert.equal(launcher.visible, true);
  assert.equal(launcher.status, 'idle');
  assert.equal(launcher.canAct, false);
  assert.equal(launcher.canLookup, true);
  assert.equal(launcher.lookupLabel, '查找关联提交');
  assert.equal(applyGitTicketLinkLookup(state, started.generation, ticketResult()).applied, false);

  const retrigger = beginGitTicketLinkLookup(state, ticketOptions({ target: targetContext({ worktreeId: 'wt-new' }) }));
  assert.equal(retrigger.started, true);
  assert.equal(retrigger.targetContext.worktreeId, 'wt-new');
  assert.equal(getGitTicketLinkLauncher(state).status, 'loading');
  assert.equal(getGitTicketLinkLauncher(state).canLookup, false);
});
