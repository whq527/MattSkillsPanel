import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GIT_TICKET_LINK_BROWSE_BUTTON,
  GIT_TICKET_LINK_IDLE_TEXT,
  GIT_TICKET_LINK_LOADING_TEXT,
  GIT_TICKET_LINK_NONE_TEXT,
  GIT_TICKET_LINK_PARTIAL_TEXT,
  applyGitTicketLinkCommitDetail,
  applyGitTicketLinkFileDiff,
  applyGitTicketLinkLookup,
  beginGitTicketLinkLookup,
  createGitTicketLinkViewState,
  dropGitTicketLinkSource,
  failGitTicketLinkCommitDetail,
  failGitTicketLinkFileDiff,
  failGitTicketLinkLookup,
  formatGitTicketLinkAmbiguityBadge,
  formatGitTicketLinkSourceLabel,
  getGitTicketLinkView,
  getGitTicketLinkLauncher,
  handleGitTicketLinkWorktreeChange,
  leaveGitTicketLinkView,
  openGitTicketLinkBrowse,
  openGitTicketLinkTarget,
  selectGitTicketLinkCommit,
  selectGitTicketLinkFile,
  setGitTicketLinkSplit,
  setGitTicketLinkViewportWide,
  switchGitTicketLinkProject,
  toggleGitTicketLinkMeta,
  toggleGitTicketLinkWrap,
} from '../git-link-view-state.mjs';

const HASH_A = 'a371d92f6b4e4b5f9a0c5e8d7f6a5b4c3d2e1f00';
const HASH_B = 'b218a6c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f400';
const HASH_C = 'bf34e1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d700';

function ticketSource(overrides = {}) {
  return {
    kind: 'ticket',
    id: 'ticket:.scratch/alpha/issues/08-links.md',
    relativePath: '.scratch/alpha/issues/08-links.md',
    featureName: 'alpha',
    ticketNumber: '08',
    title: '票据预览的关联入口',
    ...overrides,
  };
}

function commitTarget(hash, overrides = {}) {
  return {
    kind: 'commit',
    hash,
    shortHash: hash.slice(0, 7),
    subject: `subject ${hash.slice(0, 7)}`,
    authorName: 'Alice',
    authorEmail: 'alice@example.com',
    authoredAt: 1700000000000,
    committedAt: 1700000000000,
    parents: ['0000000000000000000000000000000000000000'],
    isMerge: false,
    ambiguous: false,
    sortKey: [0, -1700000000000, 0, hash],
    sources: [{
      sourceSide: 'ticket',
      origin: 'direct',
      referenceType: 'commit-sha',
      reference: hash.slice(0, 7),
      location: { field: 'body', line: 4 },
      context: `提交 ${hash.slice(0, 7)}`,
    }],
    ...overrides,
  };
}

function ambiguousCommit(hash, overrides = {}) {
  return commitTarget(hash, {
    ambiguous: true,
    ambiguity: { code: 'ambiguous-short-sha', message: `短 SHA ${hash.slice(0, 7)} 对应多个提交，无法唯一确定。` },
    sortKey: [1, -1700000000000, 0, hash],
    ...overrides,
  });
}

function ticketResult({ targets = [], candidates = [], unresolved = [], reasons = [], status, complete, worktreeId = 'wt-main' } = {}) {
  let derived = status;
  if (!derived) {
    if (reasons.length > 0) derived = 'partial';
    else if (targets.length > 0 || candidates.length > 0) derived = 'found';
    else if (unresolved.length > 0) derived = 'failed';
    else derived = 'none';
  }
  return {
    direction: 'ticket-to-commits',
    status: derived,
    complete: complete ?? reasons.length === 0,
    reasons,
    worktreeId,
    scopePrefix: '',
    source: ticketSource(),
    targets,
    candidates,
    unresolved,
  };
}

function begin(state, overrides = {}) {
  return beginGitTicketLinkLookup(state, {
    source: ticketSource(),
    projectRoot: 'E:/proj',
    worktreeId: 'wt-main',
    ...overrides,
  });
}

function lookupAndApply(state, result, options = {}) {
  const started = begin(state, options);
  assert.equal(started.started, true);
  const applied = applyGitTicketLinkLookup(state, started.generation, result);
  assert.equal(applied.applied, true);
  return { started, applied };
}

test('票据入口在查找中不宣称无关联，唯一非歧义提交时按钮为「打开 <短 SHA>」', () => {
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const idle = getGitTicketLinkLauncher(state);
  assert.equal(idle.visible, false);
  assert.equal(idle.status, 'idle');
  assert.equal(idle.statusText, GIT_TICKET_LINK_IDLE_TEXT);

  const started = begin(state);
  assert.equal(started.started, true);
  const loading = getGitTicketLinkLauncher(state);
  assert.equal(loading.visible, true);
  assert.equal(loading.status, 'loading');
  assert.equal(loading.statusText, GIT_TICKET_LINK_LOADING_TEXT);
  assert.equal(loading.busy, true);
  assert.equal(loading.canAct, false);
  assert.equal(loading.action, null);
  assert.equal(loading.buttonLabel, null);
  assert.equal(loading.targetHash, null);
  assert.doesNotMatch(loading.statusText, /未发现/);

  const target = commitTarget(HASH_A);
  const applied = applyGitTicketLinkLookup(state, started.generation, ticketResult({ targets: [target] }));
  assert.equal(applied.applied, true);
  assert.equal(applied.status, 'found');

  const launcher = getGitTicketLinkLauncher(state);
  assert.equal(launcher.status, 'found');
  assert.equal(launcher.statusText, '已查完 · 找到 1 个关联提交');
  assert.equal(launcher.canAct, true);
  assert.equal(launcher.action, 'open');
  assert.equal(launcher.buttonLabel, '打开 a371d92');
  assert.equal(launcher.targetHash, HASH_A);
  assert.equal(formatGitTicketLinkSourceLabel(ticketSource()), '票据 alpha#08');
});

test('多个确定目标、歧义候选、完成为空、受限与失败分别给出对应入口状态', () => {
  // 多个确定目标 → 浏览关联提交
  const multi = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(multi, ticketResult({ targets: [commitTarget(HASH_A), commitTarget(HASH_B)] }));
  let launcher = getGitTicketLinkLauncher(multi);
  assert.equal(launcher.action, 'browse');
  assert.equal(launcher.buttonLabel, GIT_TICKET_LINK_BROWSE_BUTTON);
  assert.equal(launcher.buttonLabel, '浏览关联提交');
  assert.equal(launcher.targetHash, null);

  // 唯一确定目标 + 歧义候选 → 仍须浏览，不替用户选择歧义候选
  const ambiguous = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(ambiguous, ticketResult({
    targets: [commitTarget(HASH_A)],
    candidates: [ambiguousCommit(HASH_B)],
  }));
  launcher = getGitTicketLinkLauncher(ambiguous);
  assert.equal(launcher.action, 'browse');
  assert.equal(launcher.targetHash, null);

  // 只有歧义候选 → 浏览
  const onlyCandidates = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(onlyCandidates, ticketResult({ candidates: [ambiguousCommit(HASH_B), ambiguousCommit(HASH_C)] }));
  launcher = getGitTicketLinkLauncher(onlyCandidates);
  assert.equal(launcher.action, 'browse');

  // 完成为空 → 明确无关联，无可点击动作
  const none = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(none, ticketResult({}));
  launcher = getGitTicketLinkLauncher(none);
  assert.equal(launcher.status, 'none');
  assert.equal(launcher.statusText, GIT_TICKET_LINK_NONE_TEXT);
  assert.equal(launcher.buttonLabel, null);
  assert.equal(launcher.canAct, false);
  assert.equal(launcher.action, null);

  // 受限（上限/超时/不可读票据）→ 保留已找到目标并提示可能不完整
  const partial = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(partial, ticketResult({
    targets: [commitTarget(HASH_A)],
    reasons: [{ code: 'history-commit-limit', message: '历史反查已扫描最近 5000 条提交，达到上限；结果可能不完整。' }],
  }));
  launcher = getGitTicketLinkLauncher(partial);
  assert.equal(launcher.status, 'partial');
  assert.match(launcher.statusText, new RegExp(GIT_TICKET_LINK_PARTIAL_TEXT));
  assert.match(launcher.statusText, /已找到 1 个关联提交/);
  // 与 #07 同口径：部分完成但仍有唯一确定目标时仍可直达，同时保留可能不完整的说明
  assert.equal(launcher.action, 'open');
  assert.equal(launcher.buttonLabel, '打开 a371d92');
  assert.match(launcher.reasons.join('\n'), /5000/);

  // 仅引用不可用 → failed，可进入关联页看原因并返回
  const unresolved = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(unresolved, ticketResult({
    unresolved: [{
      sourceSide: 'ticket',
      origin: 'direct',
      referenceType: 'commit-sha',
      reference: 'deadbee',
      reason: { code: 'commit-not-found', message: '本地 Git 无法解析提交引用 deadbee。' },
    }],
  }));
  launcher = getGitTicketLinkLauncher(unresolved);
  assert.equal(launcher.status, 'failed');
  assert.equal(launcher.action, 'browse');
  assert.match(launcher.reasons.join('\n'), /无法解析提交引用 deadbee/);

  // 查询抛错（例如来源票据缺失）→ 明确失败原因，不能宣称无关联
  const failed = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const started = begin(failed);
  const failure = failGitTicketLinkLookup(failed, started.generation, {
    code: 'TICKET_NOT_FOUND',
    message: '票据不在当前工作区快照中；可能已移动或缺失。',
  });
  assert.equal(failure.applied, true);
  launcher = getGitTicketLinkLauncher(failed);
  assert.equal(launcher.status, 'failed');
  assert.match(launcher.statusText, /查找失败/);
  assert.match(launcher.statusText, /可能已移动或缺失/);
  assert.equal(launcher.action, 'browse');
});

const FILE_A = { path: 'src/a.mjs', status: 'M', additions: 3, deletions: 1, isBinary: false };
const FILE_B = { path: 'src/b.mjs', status: 'A', additions: 5, deletions: 0, isBinary: false };

function commitDetail(hash, overrides = {}) {
  return {
    hash,
    shortHash: hash.slice(0, 7),
    subject: `subject ${hash.slice(0, 7)}`,
    body: `body ${hash.slice(0, 7)}`,
    authorName: 'Alice',
    authorEmail: 'alice@example.com',
    authoredAt: 1700000000000,
    authoredIso: '2023-11-14T22:13:20.000Z',
    parents: ['0000000000000000000000000000000000000000'],
    isMerge: false,
    files: [FILE_A, FILE_B],
    filesTruncated: false,
    totalFileCount: 2,
    ...overrides,
  };
}

function diffResult(hash, path, overrides = {}) {
  return {
    kind: 'diff',
    hash,
    path,
    oldPath: null,
    additions: 3,
    deletions: 1,
    truncated: false,
    lines: [],
    ...overrides,
  };
}

test('窄栏不显示关联入口也不打开关联页，状态不跨宽窄复活', () => {
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: false });
  const started = begin(state);
  assert.equal(started.started, false);
  assert.equal(started.reason, 'narrow');
  assert.equal(getGitTicketLinkLauncher(state).visible, false);
  assert.equal(getGitTicketLinkLauncher(state).status, 'idle');
  assert.equal(openGitTicketLinkBrowse(state, { snapshot: { view: 'tasks' } }).opened, false);
  assert.equal(getGitTicketLinkView(state).visible, false);

  const wide = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(wide, ticketResult({ targets: [commitTarget(HASH_A)] }));
  assert.equal(getGitTicketLinkLauncher(wide).visible, true);
  const open = openGitTicketLinkTarget(wide, {
    targetHash: HASH_A,
    snapshot: { view: 'tasks', focus: { kind: 'ticket-link-trigger' } },
    focus: { kind: 'ticket-link-trigger' },
  });
  assert.equal(open.opened, true);
  const narrowSwitch = setGitTicketLinkViewportWide(wide, false);
  assert.equal(narrowSwitch.changed, true);
  assert.equal(narrowSwitch.closedBrowse, true);
  assert.equal(narrowSwitch.invalidated, true);
  assert.equal(getGitTicketLinkView(wide).visible, false);
  assert.equal(getGitTicketLinkLauncher(wide).visible, false);
  assert.equal(begin(wide).started, false);
  // 回到宽栏不复活旧来源/旧结果
  setGitTicketLinkViewportWide(wide, true);
  assert.equal(getGitTicketLinkLauncher(wide).visible, false);
  assert.equal(getGitTicketLinkLauncher(wide).status, 'idle');
  assert.equal(getGitTicketLinkView(wide).page, 'source');
});

test('唯一非歧义提交直接打开提交详情；多目标与仅歧义进入浏览页，不自动选择歧义候选', () => {
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(state, ticketResult({ targets: [commitTarget(HASH_A)] }));
  const snapshot = { view: 'tasks', tasks: { selectedId: 'ticket:.scratch/alpha/issues/08-links.md', cardSearch: { text: '关联', mode: 'filter' } } };
  const focus = { kind: 'ticket-link-trigger', ticketId: 'ticket:.scratch/alpha/issues/08-links.md', action: 'open', targetHash: HASH_A };
  const opened = openGitTicketLinkTarget(state, { targetHash: HASH_A, snapshot, focus });
  assert.equal(opened.opened, true);
  assert.equal(opened.openedAs, 'target');
  assert.equal(opened.activeCommitHash, HASH_A);
  assert.ok(opened.detailGeneration > 0);
  const view = getGitTicketLinkView(state);
  assert.equal(view.visible, true);
  assert.equal(view.page, 'browse');
  assert.equal(view.openedAs, 'target');
  assert.equal(view.returnBar.label, '← 返回 票据 alpha#08');
  assert.equal(view.returnBar.sourceLabel, '票据 alpha#08');
  assert.equal(view.sourceLabel, '票据 alpha#08');
  assert.equal(view.worktreeId, 'wt-main');
  assert.equal(view.entries.length, 1);
  assert.equal(view.entries[0].hash, HASH_A);
  assert.equal(view.detail.status, 'loading');
  assert.equal(view.detail.hash, HASH_A);
  assert.equal(view.detail.generation, opened.detailGeneration);
  // 目标不匹配时不能打开
  const mismatch = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(mismatch, ticketResult({ targets: [commitTarget(HASH_A)] }));
  assert.equal(openGitTicketLinkTarget(mismatch, { targetHash: HASH_B }).reason, 'target-mismatch');
  // 多目标进入浏览页：默认选中第一张确定提交，但不替用户选择歧义候选
  const multi = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(multi, ticketResult({
    targets: [commitTarget(HASH_A), commitTarget(HASH_B)],
    candidates: [ambiguousCommit(HASH_C)],
  }));
  const multiOpen = openGitTicketLinkBrowse(multi, { snapshot, focus: { kind: 'ticket-link-trigger', action: 'browse' } });
  assert.equal(multiOpen.opened, true);
  assert.equal(multiOpen.openedAs, 'browse');
  assert.equal(multiOpen.activeCommitHash, HASH_A);
  const multiView = getGitTicketLinkView(multi);
  assert.equal(multiView.entries.length, 3);
  assert.deepEqual(multiView.entries.map((entry) => entry.hash), [HASH_A, HASH_B, HASH_C]);
  assert.deepEqual(multiView.entries.map((entry) => entry.ambiguous), [false, false, true]);

  // 仅有歧义候选：进入浏览页时不自动打开任何候选
  const ambiguous = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(ambiguous, ticketResult({ candidates: [ambiguousCommit(HASH_B), ambiguousCommit(HASH_C)] }));
  const ambiguousOpen = openGitTicketLinkBrowse(ambiguous, { snapshot, focus: { kind: 'ticket-link-trigger', action: 'browse' } });
  assert.equal(ambiguousOpen.opened, true);
  assert.equal(ambiguousOpen.activeCommitHash, null);
  assert.equal(ambiguousOpen.detailGeneration, null);
  assert.equal(getGitTicketLinkView(ambiguous).activeTarget, null);
  assert.equal(getGitTicketLinkView(ambiguous).detail.status, 'idle');
  assert.equal(getGitTicketLinkView(ambiguous).entries.every((entry) => entry.ambiguous), true);
  // 手动点选歧义候选后才开始加载详情
  const picked = selectGitTicketLinkCommit(ambiguous, HASH_B);
  assert.equal(picked.changed, true);
  assert.equal(picked.accepted, true);
  assert.ok(picked.detailGeneration > 0);
  assert.equal(getGitTicketLinkView(ambiguous).activeCommitHash, HASH_B);
  assert.equal(getGitTicketLinkView(ambiguous).detail.status, 'loading');
});

test('确定目标按 Git 历史从新到旧、歧义候选置后并标注同短 SHA 等歧义来源，按完整 SHA 去重', () => {
  const older = commitTarget(HASH_C, { committedAt: 1600000000000, sortKey: [0, -1600000000000, 5, HASH_C] });
  const newer = commitTarget(HASH_A, { committedAt: 1700000000000, sortKey: [0, -1700000000000, 2, HASH_A] });
  const middle = commitTarget(HASH_B, { committedAt: 1650000000000, sortKey: [0, -1650000000000, 1, HASH_B] });
  const candidate = ambiguousCommit(HASH_C, { committedAt: 1800000000000, sortKey: [1, -1800000000000, 0, HASH_C] });
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  // 乱序输入；HASH_C 同时出现在确定目标与候选中，只保留确定目标
  lookupAndApply(state, ticketResult({ targets: [older, newer, middle], candidates: [candidate, ambiguousCommit(HASH_C)] }));
  const view = getGitTicketLinkView(state);
  assert.deepEqual(view.entries.map((entry) => entry.hash), [HASH_A, HASH_B, HASH_C]);
  assert.deepEqual(view.entries.map((entry) => entry.ambiguous), [false, false, false]);
  assert.equal(view.entries[2].shortHash, HASH_C.slice(0, 7));

  // 仅歧义候选：按历史从新到旧并带「同短 SHA」徽标与说明
  const candidates = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(candidates, ticketResult({
    candidates: [
      ambiguousCommit(HASH_B, { sortKey: [1, -1600000000000, 1, HASH_B] }),
      ambiguousCommit(HASH_A, { sortKey: [1, -1700000000000, 0, HASH_A] }),
    ],
  }));
  const candidateEntries = getGitTicketLinkView(candidates).entries;
  assert.deepEqual(candidateEntries.map((entry) => entry.hash), [HASH_A, HASH_B]);
  for (const entry of candidateEntries) {
    assert.equal(entry.ambiguous, true);
    assert.equal(entry.ambiguityBadge, '同短 SHA');
    assert.equal(formatGitTicketLinkAmbiguityBadge(entry), '同短 SHA');
    assert.match(entry.ambiguityNote, /对应多个提交/);
    assert.equal(entry.label, entry.shortHash);
  }
  // 其他歧义来源给出通用徽标
  assert.equal(formatGitTicketLinkAmbiguityBadge({ ambiguity: { code: 'ambiguous-ticket-reference' } }), '歧义候选');
  // 非法的短于 7 位或不存在的目标被忽略
  const invalid = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(invalid, ticketResult({ targets: [{ ...commitTarget(HASH_A), hash: 'abc' }] }));
  assert.equal(getGitTicketLinkView(invalid).entries.length, 0);
});

test('关联提交列表独立于历史搜索词：隐藏目标仍展示并说明原列表设置，来源列表快照不被修改', () => {
  const sourceList = { visibleHashes: [HASH_B], settingsText: '历史搜索「alpha」；历史列表已加载 1 条' };
  const frozen = JSON.parse(JSON.stringify(sourceList));
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(state, ticketResult({ targets: [commitTarget(HASH_A), commitTarget(HASH_B)] }), { sourceList });
  assert.deepEqual(sourceList, frozen);
  const view = getGitTicketLinkView(state);
  assert.equal(view.entries.length, 2);
  const hidden = view.entries.find((entry) => entry.hash === HASH_A);
  const visible = view.entries.find((entry) => entry.hash === HASH_B);
  assert.equal(hidden.hiddenFromSource, true);
  assert.match(hidden.hiddenNote, /历史搜索「alpha」/);
  assert.match(hidden.hiddenNote, /未包含该提交/);
  assert.match(hidden.hiddenNote, /未修改/);
  assert.equal(visible.hiddenFromSource, false);
  assert.equal(visible.hiddenNote, null);
  assert.deepEqual(view.hiddenCommits.map((entry) => entry.hash), [HASH_A]);
  // 未加载历史（没有来源列表快照）时不臆造隐藏说明
  const noList = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(noList, ticketResult({ targets: [commitTarget(HASH_A)] }));
  assert.equal(getGitTicketLinkView(noList).entries[0].hiddenFromSource, false);
  assert.equal(getGitTicketLinkView(noList).hiddenCommits.length, 0);
});

test('连续改选提交与文件：详情/文件清单/Diff 逐代加载，旧响应不覆盖新选择，错误不自动跳到其他提交', () => {
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(state, ticketResult({
    targets: [commitTarget(HASH_A), commitTarget(HASH_B)],
    candidates: [ambiguousCommit(HASH_C)],
  }));
  assert.equal(openGitTicketLinkBrowse(state, { snapshot: { view: 'tasks' }, focus: { kind: 'ticket-link-trigger' } }).opened, true);
  const firstDetail = getGitTicketLinkView(state).detail.generation;
  const firstApplied = applyGitTicketLinkCommitDetail(state, firstDetail, HASH_A, commitDetail(HASH_A));
  assert.equal(firstApplied.applied, true);
  assert.equal(firstApplied.status, 'ready');
  assert.equal(firstApplied.selectedFile, FILE_A.path);
  const firstDiff = firstApplied.diffGeneration;
  assert.ok(firstDiff > 0);
  const detailState = getGitTicketLinkView(state);
  assert.equal(detailState.detail.data.files.length, 2);
  assert.equal(detailState.diff.status, 'loading');
  assert.equal(detailState.diff.path, FILE_A.path);

  // 改选文件 B：Diff 世代递增，旧文件响应丢弃
  const fileSwitch = selectGitTicketLinkFile(state, FILE_B.path);
  assert.equal(fileSwitch.changed, true);
  assert.equal(fileSwitch.hash, HASH_A);
  const diffB = fileSwitch.diffGeneration;
  assert.notEqual(diffB, firstDiff);
  assert.equal(applyGitTicketLinkFileDiff(state, firstDiff, HASH_A, FILE_A.path, diffResult(HASH_A, FILE_A.path)).applied, false);
  const diffApplied = applyGitTicketLinkFileDiff(state, diffB, HASH_A, FILE_B.path, diffResult(HASH_A, FILE_B.path));
  assert.equal(diffApplied.applied, true);
  assert.equal(diffApplied.status, 'ready');
  assert.equal(getGitTicketLinkView(state).diff.data.path, FILE_B.path);
  // 重复选择同一文件不重启加载
  assert.equal(selectGitTicketLinkFile(state, FILE_B.path).changed, false);
  // 选择不存在的文件被拒绝
  assert.equal(selectGitTicketLinkFile(state, 'src/nope.mjs').reason, 'not-in-list');

  // 连续改选提交 B：新世代；A 的晚到详情和 Diff 都不能写回
  const toB = selectGitTicketLinkCommit(state, HASH_B);
  assert.equal(toB.changed, true);
  assert.equal(toB.target.hash, HASH_B);
  assert.ok(toB.detailGeneration > firstDetail);
  assert.equal(applyGitTicketLinkCommitDetail(state, firstDetail, HASH_A, commitDetail(HASH_A)).applied, false);
  assert.equal(applyGitTicketLinkFileDiff(state, diffB, HASH_A, FILE_B.path, diffResult(HASH_A, FILE_B.path)).applied, false);
  assert.equal(failGitTicketLinkCommitDetail(state, firstDetail, HASH_A, new Error('late')).applied, false);
  assert.equal(getGitTicketLinkView(state).activeCommitHash, HASH_B);
  assert.equal(getGitTicketLinkView(state).detail.status, 'loading');
  assert.equal(getGitTicketLinkView(state).detail.hash, HASH_B);

  // 提交 B 详情失败：展示原因，不自动跳到其他提交或歧义候选
  const failed = failGitTicketLinkCommitDetail(state, toB.detailGeneration, HASH_B, new Error('未找到指定的提交记录。'));
  assert.equal(failed.applied, true);
  assert.equal(failed.status, 'error');
  const errorView = getGitTicketLinkView(state);
  assert.equal(errorView.activeCommitHash, HASH_B);
  assert.equal(errorView.detail.status, 'error');
  assert.match(errorView.detail.error, /未找到指定的提交记录/);
  assert.equal(errorView.selectedFile, null);
  assert.equal(errorView.diff.status, 'idle');

  // 再改选歧义候选 C 后加载成功；改回 A 重新加载详情
  const toC = selectGitTicketLinkCommit(state, HASH_C);
  assert.equal(toC.changed, true);
  const cApplied = applyGitTicketLinkCommitDetail(state, toC.detailGeneration, HASH_C, commitDetail(HASH_C, { files: [] }));
  assert.equal(cApplied.applied, true);
  assert.equal(cApplied.selectedFile, null);
  assert.equal(getGitTicketLinkView(state).detail.data.files.length, 0);
  assert.equal(getGitTicketLinkView(state).diff.status, 'idle');
  const backToA = selectGitTicketLinkCommit(state, HASH_A);
  assert.equal(backToA.changed, true);
  assert.ok(backToA.detailGeneration > toC.detailGeneration);
  assert.equal(applyGitTicketLinkCommitDetail(state, backToA.detailGeneration, HASH_A, { hash: HASH_A }).status, 'error');
  // 无效的详情结果标记错误而非假成功
  const invalidDetail = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(invalidDetail, ticketResult({ candidates: [ambiguousCommit(HASH_A)] }));
  openGitTicketLinkBrowse(invalidDetail, { snapshot: null, focus: null });
  const pickedInvalid = selectGitTicketLinkCommit(invalidDetail, HASH_A);
  const invalidApplied = applyGitTicketLinkCommitDetail(invalidDetail, pickedInvalid.detailGeneration, HASH_A, {});
  assert.equal(invalidApplied.status, 'error');
  assert.match(getGitTicketLinkView(invalidDetail).detail.error, /缺少变更文件清单/);
  // 文件 Diff 失败保留文件选择并展示错误
  const diffFailState = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(diffFailState, ticketResult({ targets: [commitTarget(HASH_A)] }));
  openGitTicketLinkTarget(diffFailState, { targetHash: HASH_A, snapshot: { view: 'tasks' }, focus: null });
  const diffFailDetail = applyGitTicketLinkCommitDetail(
    diffFailState,
    getGitTicketLinkView(diffFailState).detail.generation,
    HASH_A,
    commitDetail(HASH_A),
  );
  assert.equal(diffFailDetail.selectedFile, FILE_A.path);
  const diffError = failGitTicketLinkFileDiff(diffFailState, diffFailDetail.diffGeneration, HASH_A, FILE_A.path, new Error('diff 读取失败'));
  assert.equal(diffError.applied, true);
  assert.equal(diffError.status, 'error');
  assert.equal(getGitTicketLinkView(diffFailState).selectedFile, FILE_A.path);
  assert.match(getGitTicketLinkView(diffFailState).diff.error, /diff 读取失败/);
});

test('来源快照与具名返回：返回恢复快照与焦点，不恢复关联页内部位置；晚到响应作废', () => {
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(state, ticketResult({ targets: [commitTarget(HASH_A), commitTarget(HASH_B)] }));
  const snapshot = {
    view: 'tasks',
    tasks: {
      selectedId: 'ticket:.scratch/alpha/issues/08-links.md',
      cardFilters: { status: 'unfinished', types: ['task'], labels: [] },
      cardSearch: { text: '关联入口', mode: 'filter' },
      collapsedParents: ['parent:alpha'],
      scroll: { list: 120, preview: 340, window: 0 },
    },
    windowScrollY: 0,
    focus: { kind: 'ticket-link-trigger', ticketId: 'ticket:.scratch/alpha/issues/08-links.md', action: 'browse' },
  };
  const snapshotCopy = JSON.parse(JSON.stringify(snapshot));
  const opened = openGitTicketLinkBrowse(state, { snapshot, focus: snapshot.focus });
  assert.equal(opened.opened, true);
  assert.deepEqual(snapshot, snapshotCopy);
  const detailGen = getGitTicketLinkView(state).detail.generation;
  const diffGen = getGitTicketLinkView(state).diff.generation;
  const left = leaveGitTicketLinkView(state);
  assert.equal(left.left, true);
  assert.equal(left.named, true);
  assert.equal(left.restored, true);
  assert.deepEqual(left.snapshot, snapshotCopy);
  assert.deepEqual(left.focus, snapshotCopy.focus);
  const after = getGitTicketLinkView(state);
  assert.equal(after.visible, false);
  assert.equal(after.page, 'source');
  assert.equal(after.activeCommitHash, null);
  assert.equal(after.entries.length, 0); // 关联页内部位置/选择不要求恢复，但来源仍保留可重查
  assert.equal(after.lookup.status, 'found');
  // 晚到的详情/Diff 响应不能写回已退出页面
  assert.equal(applyGitTicketLinkCommitDetail(state, detailGen, HASH_A, commitDetail(HASH_A)).applied, false);
  assert.equal(applyGitTicketLinkFileDiff(state, diffGen, HASH_A, FILE_A.path, diffResult(HASH_A, FILE_A.path)).applied, false);
  // 重复返回不再交出快照
  const again = leaveGitTicketLinkView(state);
  assert.equal(again.left, false);
  assert.equal(again.snapshot, null);
  assert.equal(again.focus, null);
  // 返回条具名来源标识
  assert.equal(formatGitTicketLinkSourceLabel({ featureName: 'beta', ticketNumber: '03' }), '票据 beta#03');
  assert.equal(formatGitTicketLinkSourceLabel({ ticketNumber: '03' }), '票据 #03');
  assert.equal(formatGitTicketLinkSourceLabel({ title: '孤立票据' }), '票据 孤立票据');
  assert.equal(formatGitTicketLinkSourceLabel(null), '票据');
});

test('重新打开/手动刷新重查：浏览中重查保留仍存在的选中提交，来源态重查清空旧结果；旧响应按世代丢弃', () => {
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const first = begin(state);
  applyGitTicketLinkLookup(state, first.generation, ticketResult({ targets: [commitTarget(HASH_A), commitTarget(HASH_B)] }));
  openGitTicketLinkBrowse(state, { snapshot: { view: 'tasks' }, focus: { kind: 'ticket-link-trigger' } });
  const detailGenA = getGitTicketLinkView(state).detail.generation;
  applyGitTicketLinkCommitDetail(state, detailGenA, HASH_A, commitDetail(HASH_A));
  const diffGenA = getGitTicketLinkView(state).diff.generation;
  // 浏览页打开期间重新查询（同来源）
  const refreshed = begin(state);
  assert.equal(refreshed.started, true);
  assert.equal(getGitTicketLinkView(state).page, 'browse');
  assert.equal(getGitTicketLinkView(state).lookup.status, 'loading');
  assert.equal(getGitTicketLinkView(state).activeCommitHash, HASH_A);
  assert.equal(getGitTicketLinkView(state).entries.length, 2); // 重查期间保留旧列表
  const applied = applyGitTicketLinkLookup(state, refreshed.generation, ticketResult({
    targets: [commitTarget(HASH_A), commitTarget(HASH_B), commitTarget(HASH_C)],
  }));
  assert.equal(applied.applied, true);
  assert.equal(applied.detailGeneration, null); // 选中提交仍存在，不重启详情
  assert.equal(getGitTicketLinkView(state).activeCommitHash, HASH_A);
  assert.equal(getGitTicketLinkView(state).detail.status, 'ready');
  assert.equal(getGitTicketLinkView(state).entries.length, 3);
  // 旧查询世代晚到被丢弃
  assert.equal(applyGitTicketLinkLookup(state, first.generation, ticketResult({ targets: [commitTarget(HASH_B)] })).applied, false);

  // 重查后原选中提交消失：自动落到第一张确定提交，不选歧义候选
  const refreshed2 = begin(state);
  const applied2 = applyGitTicketLinkLookup(state, refreshed2.generation, ticketResult({
    targets: [commitTarget(HASH_B)],
    candidates: [ambiguousCommit(HASH_C)],
  }));
  assert.equal(applied2.applied, true);
  assert.equal(applied2.activeCommitHash, HASH_B);
  assert.ok(applied2.detailGeneration > 0);
  assert.equal(getGitTicketLinkView(state).detail.status, 'loading');
  // 旧的 A 详情/Diff 响应不能在改选 B 后写回
  assert.equal(applyGitTicketLinkCommitDetail(state, detailGenA, HASH_A, commitDetail(HASH_A)).applied, false);
  assert.equal(applyGitTicketLinkFileDiff(state, diffGenA, HASH_A, FILE_A.path, diffResult(HASH_A, FILE_A.path)).applied, false);

  // 只剩歧义候选时清空选中，不替用户选择
  const refreshed3 = begin(state);
  const applied3 = applyGitTicketLinkLookup(state, refreshed3.generation, ticketResult({
    candidates: [ambiguousCommit(HASH_A), ambiguousCommit(HASH_C)],
  }));
  assert.equal(applied3.applied, true);
  assert.equal(getGitTicketLinkView(state).activeCommitHash, null);
  assert.equal(getGitTicketLinkView(state).detail.status, 'idle');

  // 来源态重新查询：立即进入 loading 并清空旧列表/选择，旧查询响应丢弃
  const source = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const old = lookupAndApply(source, ticketResult({ targets: [commitTarget(HASH_A)] }));
  const recheck = begin(source);
  assert.equal(recheck.started, true);
  assert.equal(getGitTicketLinkLauncher(source).status, 'loading');
  assert.equal(getGitTicketLinkLauncher(source).canAct, false);
  assert.equal(getGitTicketLinkView(source).entries.length, 0);
  assert.equal(applyGitTicketLinkLookup(source, old.started.generation, ticketResult({ targets: [commitTarget(HASH_B)] })).applied, false);
  const fresh = applyGitTicketLinkLookup(source, recheck.generation, ticketResult({ targets: [commitTarget(HASH_B)] }));
  assert.equal(fresh.applied, true);
  assert.equal(getGitTicketLinkLauncher(source).targetHash, HASH_B);
  // 方向/来源不匹配的响应不能写入
  const wrong = begin(source);
  assert.equal(applyGitTicketLinkLookup(source, wrong.generation, { ...ticketResult({ targets: [commitTarget(HASH_A)] }), direction: 'commit-to-tickets' }).applied, false);
  const wrongSource = begin(source);
  assert.equal(applyGitTicketLinkLookup(source, wrongSource.generation, {
    ...ticketResult({ targets: [commitTarget(HASH_A)] }),
    source: ticketSource({ id: 'ticket:other' }),
  }).applied, false);
  assert.equal(failGitTicketLinkLookup(source, wrong.generation, new Error('late')).applied, false);
  assert.equal(getGitTicketLinkLauncher(source).status, 'loading');
});

test('切换当前项目立即作废旧结果、在途响应与返回/焦点快照，不能跨项目恢复', () => {
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const started = begin(state);
  const switchedSource = switchGitTicketLinkProject(state, 'E:/other');
  assert.equal(switchedSource.changed, true);
  assert.equal(switchedSource.invalidated, true);
  assert.equal(getGitTicketLinkLauncher(state).visible, false);
  assert.equal(getGitTicketLinkLauncher(state).status, 'idle');
  assert.equal(applyGitTicketLinkLookup(state, started.generation, ticketResult({ targets: [commitTarget(HASH_A)] })).applied, false);
  assert.equal(getGitTicketLinkLauncher(state).visible, false);
  // 新项目可重新查询
  const fresh = begin(state, { projectRoot: 'E:/other' });
  assert.equal(fresh.started, true);
  assert.equal(applyGitTicketLinkLookup(state, fresh.generation, ticketResult({ targets: [commitTarget(HASH_A)] })).applied, true);
  // 相同项目（大小写/斜杠差异）不误作废
  assert.equal(switchGitTicketLinkProject(state, 'e:/other/').changed, false);
  assert.equal(getGitTicketLinkLauncher(state).action, 'open');

  // 关联页打开时切项目：页面关闭、来源与快照作废，晚到详情/Diff 丢弃
  const snapshot = { view: 'tasks', tasks: { selectedId: 'ticket:a' }, focus: { kind: 'ticket-link-trigger' } };
  assert.equal(openGitTicketLinkTarget(state, { targetHash: HASH_A, snapshot, focus: snapshot.focus }).opened, true);
  const detailGen = getGitTicketLinkView(state).detail.generation;
  const switchedBrowse = switchGitTicketLinkProject(state, 'E:/third');
  assert.equal(switchedBrowse.changed, true);
  assert.equal(switchedBrowse.closedBrowse, true);
  assert.equal(switchedBrowse.clearedReturnSnapshot, true);
  const after = getGitTicketLinkView(state);
  assert.equal(after.visible, false);
  assert.equal(after.source, null);
  assert.equal(after.returnBar, null);
  assert.equal(after.entries.length, 0);
  assert.equal(after.activeCommitHash, null);
  assert.equal(after.detail.status, 'idle');
  assert.equal(applyGitTicketLinkCommitDetail(state, detailGen, HASH_A, commitDetail(HASH_A)).applied, false);
  const leave = leaveGitTicketLinkView(state);
  assert.equal(leave.left, false);
  assert.equal(leave.snapshot, null);
  // 新项目里异步晚到的旧查询失败也不能写回
  const lateFail = failGitTicketLinkLookup(state, fresh.generation, new Error('late'));
  assert.equal(lateFail.applied, false);
});

test('切换观测工作树或失效回退：浏览页保留当前票据与具名返回、清空旧提交/列表/在途并提供手动重查；来源态保留待触发', () => {
  for (const mode of ['switch', 'fallback']) {
    const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
    lookupAndApply(state, ticketResult({
      targets: [commitTarget(HASH_A), commitTarget(HASH_B)],
      candidates: [ambiguousCommit(HASH_C)],
      worktreeId: 'wt-old',
    }), { worktreeId: 'wt-old' });
    const snapshot = { view: 'tasks', tasks: { selectedId: 'ticket:.scratch/alpha/issues/08-links.md' }, focus: { kind: 'ticket-link-trigger' } };
    assert.equal(openGitTicketLinkBrowse(state, { snapshot, focus: { kind: 'ticket-link-trigger', action: 'browse' } }).opened, true);
    const detailGen = getGitTicketLinkView(state).detail.generation;
    applyGitTicketLinkCommitDetail(state, detailGen, HASH_A, commitDetail(HASH_A));
    const diffGen = getGitTicketLinkView(state).diff.generation;
    const change = handleGitTicketLinkWorktreeChange(state, { reason: mode === 'fallback' ? 'worktree-fallback' : 'worktree-changed', worktreeId: 'wt-new' });
    assert.equal(change.changed, true);
    assert.equal(change.invalidated, true);
    assert.equal(change.preservedTicket, true);
    assert.equal(change.stayedBrowsing, true);
    assert.equal(change.closedBrowse, false);
    assert.equal(change.clearedReturnSnapshot, false);
    assert.equal(change.startLookup, false);
    assert.equal(change.previousWorktreeId, 'wt-old');
    assert.equal(change.worktreeId, 'wt-new');
    assert.equal(change.source.id, 'ticket:.scratch/alpha/issues/08-links.md');
    const view = getGitTicketLinkView(state);
    assert.equal(view.page, 'browse');
    assert.equal(view.visible, true);
    assert.equal(view.source.id, 'ticket:.scratch/alpha/issues/08-links.md');
    assert.equal(view.worktreeId, 'wt-new');
    assert.equal(view.lookup.status, 'idle');
    assert.equal(view.entries.length, 0);
    assert.equal(view.detail.status, 'idle');
    assert.equal(view.diff.status, 'idle');
    assert.ok(view.returnBar, '保留具名返回条');
    assert.equal(view.canLookup, true);
    assert.equal(view.lookupLabel, '重新查找');
    // 旧列表/详情/Diff 晚到响应全部丢弃；旧提交不能继续被打开或返回
    assert.equal(applyGitTicketLinkCommitDetail(state, detailGen, HASH_A, commitDetail(HASH_A)).applied, false);
    assert.equal(applyGitTicketLinkFileDiff(state, diffGen, HASH_A, FILE_A.path, diffResult(HASH_A, FILE_A.path)).applied, false);
    assert.equal(selectGitTicketLinkCommit(state, HASH_A).accepted, false);
    const leave = leaveGitTicketLinkView(state);
    assert.equal(leave.left, true);
    assert.equal(leave.named, true);
    assert.equal(leave.restored, true);
    assert.deepEqual(leave.snapshot, snapshot);
    // 手动按新观测工作树重新查询
    assert.equal(getGitTicketLinkLauncher(state).status, 'idle');
    assert.equal(getGitTicketLinkLauncher(state).canLookup, true);
    const retrigger = begin(state, { worktreeId: 'wt-new' });
    assert.equal(retrigger.started, true);
    assert.equal(retrigger.targetContext.worktreeId, 'wt-new');
    assert.equal(getGitTicketLinkLauncher(state).status, 'loading');
    const applied = applyGitTicketLinkLookup(state, retrigger.generation, ticketResult({ targets: [commitTarget(HASH_B)] }));
    assert.equal(applied.applied, true);
    assert.equal(getGitTicketLinkLauncher(state).targetHash, HASH_B);
    assert.equal(getGitTicketLinkLauncher(state).action, 'open');
  }

  // 来源态（未进入关联页）切换工作树：保留来源但只回到待触发，在途旧响应丢弃
  const sourceState = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const inFlight = begin(sourceState, { worktreeId: 'wt-old' });
  const change = handleGitTicketLinkWorktreeChange(sourceState, { reason: 'worktree-changed', worktreeId: 'wt-new' });
  assert.equal(change.preservedTicket, true);
  assert.equal(change.stayedBrowsing, false);
  assert.equal(change.closedBrowse, false);
  assert.equal(change.startLookup, false);
  // 来源票据仍有效，入口保留并等待用户按新工作树手动查找
  assert.equal(getGitTicketLinkLauncher(sourceState).visible, true);
  assert.equal(getGitTicketLinkLauncher(sourceState).status, 'idle');
  assert.equal(getGitTicketLinkLauncher(sourceState).canAct, false);
  assert.equal(getGitTicketLinkLauncher(sourceState).canLookup, true);
  assert.equal(getGitTicketLinkLauncher(sourceState).lookupLabel, '查找关联提交');
  assert.equal(applyGitTicketLinkLookup(sourceState, inFlight.generation, ticketResult({ targets: [commitTarget(HASH_A)] })).applied, false);
  // 没有来源票据时不触发重查
  const empty = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const noSource = handleGitTicketLinkWorktreeChange(empty, { worktreeId: 'wt-new' });
  assert.equal(noSource.preservedTicket, false);
  assert.equal(noSource.stayedBrowsing, false);
  assert.equal(noSource.startLookup, false);
});

test('来源票据缺失/查询失败/丢弃来源：说明原因且保留可用返回路径或关闭关联页，不跳转到相近对象', () => {
  // 来源态查询失败（如票据从快照中移动或删除）→ 查找失败 + 可进入说明页
  const missing = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const started = begin(missing);
  applyGitTicketLinkLookup(missing, started.generation, ticketResult({ targets: [commitTarget(HASH_A)] }));
  openGitTicketLinkTarget(missing, {
    targetHash: HASH_A,
    snapshot: { view: 'tasks' },
    focus: { kind: 'ticket-link-trigger' },
  });
  const requery = begin(missing);
  const failure = failGitTicketLinkLookup(missing, requery.generation, { code: 'TICKET_NOT_FOUND', message: '票据不在当前工作区快照中；可能已移动或缺失。' });
  assert.equal(failure.applied, true);
  const view = getGitTicketLinkView(missing);
  assert.equal(view.visible, true);
  assert.equal(view.lookup.status, 'failed');
  assert.match(view.lookup.failure.message, /可能已移动或缺失/);
  assert.equal(view.entries.length, 0);
  assert.equal(view.activeCommitHash, null);
  assert.ok(view.returnBar);
  const left = leaveGitTicketLinkView(missing);
  assert.equal(left.left, true);
  assert.equal(left.restored, true);
  assert.deepEqual(left.snapshot, { view: 'tasks' });

  // 来源票据从快照消失：丢弃来源并关闭关联页；不恢复旧快照
  const gone = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(gone, ticketResult({ targets: [commitTarget(HASH_A)] }));
  openGitTicketLinkTarget(gone, {
    targetHash: HASH_A,
    snapshot: { view: 'tasks', tasks: { selectedId: 'ticket:x' } },
    focus: { kind: 'ticket-link-trigger' },
  });
  const dropped = dropGitTicketLinkSource(gone, { reason: 'ticket-missing', message: '来源票据已不在当前项目快照中。' });
  assert.equal(dropped.dropped, true);
  assert.equal(dropped.closedBrowse, true);
  assert.equal(dropped.clearedReturnSnapshot, true);
  assert.equal(dropped.restored, false);
  assert.equal(dropped.reason, 'ticket-missing');
  assert.equal(getGitTicketLinkView(gone).visible, false);
  assert.equal(getGitTicketLinkLauncher(gone).visible, false);
  assert.equal(getGitTicketLinkLauncher(gone).status, 'idle');
  assert.equal(leaveGitTicketLinkView(gone).left, false);
});

test('关联页交互开关：提交元信息、Diff 自动折行与分栏比例只在宽栏浏览态生效', () => {
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(state, ticketResult({ targets: [commitTarget(HASH_A)] }));
  // 来源态不生效
  assert.equal(toggleGitTicketLinkMeta(state).changed, false);
  assert.equal(toggleGitTicketLinkWrap(state).changed, false);
  assert.equal(setGitTicketLinkSplit(state, 'h', 42).changed, false);
  openGitTicketLinkTarget(state, { targetHash: HASH_A, snapshot: { view: 'tasks' }, focus: { kind: 'ticket-link-trigger' } });
  assert.equal(toggleGitTicketLinkMeta(state).metaOpen, true);
  assert.equal(getGitTicketLinkView(state).metaOpen, true);
  assert.equal(toggleGitTicketLinkMeta(state).metaOpen, false);
  assert.equal(toggleGitTicketLinkWrap(state).wrap, true);
  assert.equal(getGitTicketLinkView(state).wrap, true);
  assert.equal(setGitTicketLinkSplit(state, 'h', 42).splits.h, 42);
  assert.equal(setGitTicketLinkSplit(state, 'hf', 310).splits.hf, 310);
  assert.equal(setGitTicketLinkSplit(state, 'bad', 10).changed, false);
  // 离开页面后内部位置（分栏/开关）不要求恢复
  leaveGitTicketLinkView(state);
  openGitTicketLinkTarget(state, { targetHash: HASH_A, snapshot: null, focus: null });
  const view = getGitTicketLinkView(state);
  assert.equal(view.metaOpen, false);
  assert.equal(view.wrap, false);
  assert.deepEqual(view.splits, { h: null, hf: null });
});

test('票据→提交浏览页提供来源票据路径与观测工作树，项目不同时同时给出当前项目', () => {
  const state = createGitTicketLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const sharedTarget = {
    projectRoot: 'E:/proj',
    requestedWorktreeId: 'wt-other',
    observedWorktreeId: 'wt-other',
    observedWorktreeRoot: 'E:/observed/wt-other',
    relativeSubdir: 'sub',
    available: true,
    repoState: 'ready',
    executionDir: 'E:/observed/wt-other/sub',
    sameTarget: false,
    availability: { associations: { available: true, reason: '' } },
  };
  lookupAndApply(state, ticketResult({ targets: [commitTarget(HASH_A)] }), { target: sharedTarget });
  openGitTicketLinkTarget(state, { targetHash: HASH_A, snapshot: { view: 'tasks' }, focus: { kind: 'ticket-link-trigger' } });
  const view = getGitTicketLinkView(state);
  assert.equal(view.visible, true);
  assert.equal(view.sourceLabel, '票据 alpha#08');
  assert.equal(view.sourcePath, '.scratch/alpha/issues/08-links.md');
  assert.equal(view.sourceTitle, '票据预览的关联入口');
  assert.equal(view.observedWorktreeRoot, 'E:/observed/wt-other');
  assert.equal(view.observedWorktreeLabel, 'E:/observed/wt-other');
  assert.equal(view.sameTarget, false);
  assert.equal(view.projectRoot, 'E:/proj');
  assert.equal(view.executionDir, 'E:/observed/wt-other/sub');
});
