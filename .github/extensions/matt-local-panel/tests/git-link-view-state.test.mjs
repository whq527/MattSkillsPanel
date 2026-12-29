import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GIT_LINK_BROWSE_BUTTON,
  GIT_LINK_LOADING_TEXT,
  GIT_LINK_NONE_TEXT,
  GIT_LINK_TICKET_BUTTON_PREFIX,
  applyGitCommitLinkLookup,
  applyGitLinkTicketPreview,
  beginGitCommitLinkLookup,
  createGitLinkViewState,
  failGitCommitLinkLookup,
  failGitLinkTicketPreview,
  getGitLinkLauncher,
  getGitLinkView,
  handleGitLinkWorktreeChange,
  leaveGitLinkView,
  openGitLinkBrowse,
  openGitLinkTarget,
  resetGitLinkSplit,
  selectGitLinkTicket,
  setGitLinkSplit,
  setGitLinkViewportWide,
  switchGitLinkProject,
  dropGitLinkSource,
} from '../git-link-view-state.mjs';
import { clampGitSplit, getDefaultGitSplit } from '../git-view-state.mjs';

const HASH = 'a371d92f6b4e4b5f9a0c5e8d7f6a5b4c3d2e1f00';
const SHORT = HASH.slice(0, 7);

function ticketTarget(id, overrides = {}) {
  return {
    kind: 'ticket',
    id,
    relativePath: `.scratch/alpha/issues/${id}-x.md`,
    featureName: 'alpha',
    ticketNumber: id.replace(/^ticket:/, '').slice(0, 2),
    title: `票据 ${id}`,
    ambiguous: false,
    sortKey: [0, 0, 0],
    sources: [{
      sourceSide: 'commit',
      origin: 'direct',
      referenceType: 'feature-ticket',
      reference: 'alpha#07',
      location: { field: 'subject', line: 1 },
      context: 'chore: alpha#07',
    }],
    ...overrides,
  };
}

function candidateTarget(id, overrides = {}) {
  return ticketTarget(id, {
    ambiguous: true,
    ambiguity: { code: 'multiple-tickets-same-number', message: `票号 #${id} 对应多张票据。` },
    ...overrides,
  });
}

function commitSource(overrides = {}) {
  return {
    kind: 'commit',
    hash: HASH,
    shortHash: SHORT,
    subject: 'chore: ship alpha#07',
    authorName: 'Alice',
    authoredAt: 1700000000000,
    ...overrides,
  };
}

function commitResult({ targets = [], candidates = [], unresolved = [], reasons = [], status, complete, source } = {}) {
  let derived = status;
  if (!derived) {
    if (reasons.length > 0) derived = 'partial';
    else if (targets.length > 0 || candidates.length > 0) derived = 'found';
    else if (unresolved.length > 0) derived = 'failed';
    else derived = 'none';
  }
  return {
    direction: 'commit-to-tickets',
    status: derived,
    complete: complete ?? reasons.length === 0,
    reasons,
    worktreeId: 'wt-main',
    scopePrefix: '',
    source: { kind: 'commit', hash: HASH, shortHash: SHORT, subject: 'chore: ship alpha#07', ...source },
    targets,
    candidates,
    unresolved,
  };
}

function begin(state, overrides = {}) {
  const started = beginGitCommitLinkLookup(state, {
    source: commitSource(),
    projectRoot: 'E:/proj',
    worktreeId: 'wt-main',
    sourceList: { visibleIds: ['ticket:07'], settingsText: '状态筛选「未完成」' },
    ...overrides,
  });
  return started;
}

function lookupAndApply(state, result, options = {}) {
  const started = begin(state, options);
  assert.equal(started.started, true);
  const applied = applyGitCommitLinkLookup(state, started.generation, result);
  assert.equal(applied.applied, true);
  return { started, applied };
}

test('入口在查找中不宣称无关联，唯一确定目标时按钮为「打开 <目标>」', () => {
  const state = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const started = begin(state);
  assert.equal(started.started, true);

  const loading = getGitLinkLauncher(state);
  assert.equal(loading.visible, true);
  assert.equal(loading.status, 'loading');
  assert.equal(loading.statusText, GIT_LINK_LOADING_TEXT);
  assert.equal(loading.busy, true);
  assert.equal(loading.canAct, false);
  assert.equal(loading.action, null);
  assert.equal(loading.buttonLabel, null);
  assert.equal(loading.targetId, null);
  assert.equal(getGitLinkView(state).visible, false);

  const target = ticketTarget('ticket:07', { ticketNumber: '07' });
  const applied = applyGitCommitLinkLookup(state, started.generation, commitResult({ targets: [target] }));
  assert.equal(applied.applied, true);
  assert.equal(applied.status, 'found');

  const launcher = getGitLinkLauncher(state);
  assert.equal(launcher.status, 'found');
  assert.equal(launcher.statusText, '已查完 · 找到 1 张关联票据');
  assert.equal(launcher.canAct, true);
  assert.equal(launcher.action, 'open');
  assert.equal(launcher.buttonLabel, `${GIT_LINK_TICKET_BUTTON_PREFIX} alpha#07`);
  assert.equal(launcher.buttonLabel, '打开 alpha#07');
  assert.equal(launcher.targetId, 'ticket:07');
});

test('多个确定目标、歧义候选、引用不可用、失败与完成为空分别给出对应入口状态', () => {
  // 多个确定目标 → 浏览关联票据
  const multi = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(multi, commitResult({
    targets: [ticketTarget('ticket:07', { ticketNumber: '07' }), ticketTarget('ticket:08', { ticketNumber: '08' })],
  }));
  let launcher = getGitLinkLauncher(multi);
  assert.equal(launcher.status, 'found');
  assert.equal(launcher.buttonLabel, GIT_LINK_BROWSE_BUTTON);
  assert.equal(launcher.buttonLabel, '浏览关联票据');
  assert.equal(launcher.action, 'browse');
  assert.equal(launcher.targetId, null);

  // 唯一确定目标 + 歧义候选 → 仍须浏览，不得直达并替用户选择
  const ambiguous = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(ambiguous, commitResult({
    targets: [ticketTarget('ticket:07', { ticketNumber: '07' })],
    candidates: [candidateTarget('ticket:07b')],
  }));
  launcher = getGitLinkLauncher(ambiguous);
  assert.equal(launcher.action, 'browse');
  assert.equal(launcher.buttonLabel, '浏览关联票据');

  // 只有歧义候选 → 浏览
  const onlyCandidates = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(onlyCandidates, commitResult({
    candidates: [candidateTarget('ticket:07a'), candidateTarget('ticket:07b')],
  }));
  launcher = getGitLinkLauncher(onlyCandidates);
  assert.equal(launcher.status, 'found');
  assert.equal(launcher.action, 'browse');
  assert.equal(launcher.buttonLabel, '浏览关联票据');

  // 已查完且零命中（完整）→ 不提供按钮，可明确宣称无关联
  const none = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(none, commitResult({ status: 'none' }));
  launcher = getGitLinkLauncher(none);
  assert.equal(launcher.status, 'none');
  assert.equal(launcher.statusText, GIT_LINK_NONE_TEXT);
  assert.equal(launcher.statusText, '已查完 · 未发现关联票据');
  assert.equal(launcher.canAct, false);
  assert.equal(launcher.action, null);
  assert.equal(launcher.buttonLabel, null);

  // 引用失效/跨仓（无目标）→ 可进入关联页查看原因
  const unresolved = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(unresolved, commitResult({
    status: 'failed',
    unresolved: [{
      sourceSide: 'commit',
      origin: 'direct',
      referenceType: 'cross-repo-ticket',
      reference: 'other/repo#07',
      location: { field: 'body', line: 3 },
      context: 'other/repo#07',
      reason: { code: 'out-of-local-scope', message: '该引用带其他仓库限定，超出当前项目范围，未匹配本地票据。' },
    }],
  }));
  launcher = getGitLinkLauncher(unresolved);
  assert.equal(launcher.status, 'failed');
  assert.equal(launcher.statusText, '已查完 · 引用不可用');
  assert.equal(launcher.action, 'browse');
  assert.equal(launcher.buttonLabel, '浏览关联票据');
  assert.deepEqual(launcher.reasons, ['该引用带其他仓库限定，超出当前项目范围，未匹配本地票据。']);

  // 查询失败（网络/Git 错误）→ 失败原因可见且能进入关联页返回
  const failed = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const started = begin(failed);
  const failedApply = failGitCommitLinkLookup(failed, started.generation, { code: 'GIT_UNAVAILABLE', message: '未找到可用的 Git。' });
  assert.equal(failedApply.applied, true);
  launcher = getGitLinkLauncher(failed);
  assert.equal(launcher.status, 'failed');
  assert.equal(launcher.statusText, '查找失败：未找到可用的 Git。');
  assert.equal(launcher.action, 'browse');
  assert.equal(launcher.buttonLabel, '浏览关联票据');
  assert.equal(launcher.targetId, null);

  // 部分完成但有结果 → 仍可打开唯一确定目标，同时标明结果可能不完整
  const partial = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(partial, commitResult({
    targets: [ticketTarget('ticket:07', { ticketNumber: '07' })],
    reasons: [{ code: 'ticket-unreadable', message: '票据 beta/issues/03-x.md 正文不可读。' }],
  }));
  launcher = getGitLinkLauncher(partial);
  assert.equal(launcher.status, 'partial');
  assert.equal(launcher.complete, false);
  assert.match(launcher.statusText, /结果可能不完整/);
  assert.equal(launcher.action, 'open');
  assert.equal(launcher.buttonLabel, '打开 alpha#07');
  assert.deepEqual(launcher.reasons, ['票据 beta/issues/03-x.md 正文不可读。']);
});

test('窄栏不显示关联入口，且状态不跨宽窄复活', () => {
  const state = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: false });
  const started = begin(state);
  assert.equal(started.started, false);
  assert.equal(started.reason, 'narrow');
  const launcher = getGitLinkLauncher(state);
  assert.equal(launcher.visible, false);
  assert.equal(launcher.canAct, false);

  // 宽栏已经打开了关联页，窗口缩到窄栏后关联页与状态都作废，不保留窄栏占位
  const wide = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(wide, commitResult({ targets: [ticketTarget('ticket:07', { ticketNumber: '07' })] }));
  const opened = openGitLinkTarget(wide, {
    targetId: 'ticket:07',
    snapshot: { view: 'git', git: { historySelectedHash: HASH, historyQuery: 'alpha' }, scroll: { historyListTop: 40 } },
    focus: { kind: 'git-link-trigger', commitHash: HASH },
  });
  assert.equal(opened.opened, true);
  assert.equal(getGitLinkView(wide).visible, true);

  const narrow = setGitLinkViewportWide(wide, false);
  assert.equal(narrow.closedBrowse, true);
  assert.equal(narrow.invalidated, true);
  assert.equal(getGitLinkView(wide).visible, false);
  assert.equal(getGitLinkLauncher(wide).visible, false);

  // 回到宽栏不自动恢复旧关联或旧返回快照
  const widened = setGitLinkViewportWide(wide, true);
  assert.equal(widened.invalidated, false);
  assert.equal(getGitLinkLauncher(wide).visible, false);
  assert.equal(getGitLinkLauncher(wide).status, 'idle');
});

test('唯一目标直接打开目标票据详情，多个/歧义目标进入独立浏览页且歧义候选排最后并带说明', () => {
  const state = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const target = ticketTarget('ticket:07', { ticketNumber: '07' });
  lookupAndApply(state, commitResult({ targets: [target] }), {
    sourceList: { visibleIds: ['ticket:07'], settingsText: '' },
  });
  const snapshot = {
    view: 'git',
    git: {
      worktreeId: 'wt-main',
      subtab: 'history',
      historyQuery: 'alpha',
      historyAppliedQuery: 'alpha',
      historySelectedHash: HASH,
      historySelectedFile: 'src/client.js',
      metaOpen: true,
      scroll: { historyListTop: 120, historyFilesTop: 44, windowY: 18 },
    },
    focus: { kind: 'git-link-trigger', commitHash: HASH },
  };
  const opened = openGitLinkTarget(state, {
    targetId: 'ticket:07',
    snapshot,
    focus: snapshot.focus,
  });
  assert.equal(opened.opened, true);
  assert.equal(opened.openedAs, 'target');
  assert.equal(opened.activeTicketId, 'ticket:07');
  assert.equal(typeof opened.previewGeneration, 'number');

  let view = getGitLinkView(state);
  assert.equal(view.visible, true);
  assert.equal(view.page, 'browse');
  assert.equal(view.openedAs, 'target');
  assert.equal(view.returnBar.label, `← 返回 提交 ${SHORT}`);
  assert.equal(view.entries.length, 1);
  assert.equal(view.activeTicketId, 'ticket:07');
  assert.equal(view.activeTarget.label, 'alpha#07');
  assert.equal(view.preview.status, 'loading');
  assert.equal(view.preview.ticketId, 'ticket:07');
  // 来源快照被深拷贝保存，外部修改不会污染
  snapshot.git.historyQuery = 'mutated';
  assert.equal(view.returnBar.label, `← 返回 提交 ${SHORT}`);
  let left = leaveGitLinkView(state);
  assert.equal(left.left, true);
  assert.equal(left.named, true);
  assert.equal(left.restored, true);
  assert.equal(left.snapshot.git.historyQuery, 'alpha');
  assert.equal(left.snapshot.git.metaOpen, true);
  assert.equal(left.snapshot.git.scroll.historyListTop, 120);
  assert.deepEqual(left.focus, { kind: 'git-link-trigger', commitHash: HASH });
  assert.equal(getGitLinkView(state).visible, false);
  assert.equal(getGitLinkLauncher(state).visible, true);
  assert.equal(getGitLinkLauncher(state).action, 'open');

  // 多个目标 + 歧义候选：浏览页按确定目标在前、歧义候选最后，歧义带说明；初始只选第一张确定票据
  const multi = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(multi, commitResult({
    targets: [
      ticketTarget('ticket:01', { ticketNumber: '01', title: '第一张' }),
      ticketTarget('ticket:02', { ticketNumber: '02', title: '第二张' }),
    ],
    candidates: [candidateTarget('ticket:07a'), candidateTarget('ticket:07b')],
  }), { sourceList: { visibleIds: [], settingsText: '状态筛选「未完成」' } });
  const browse = openGitLinkBrowse(multi, { snapshot: { view: 'git', historyQuery: 'x' }, focus: { kind: 'git-link-trigger' } });
  assert.equal(browse.opened, true);
  assert.equal(browse.openedAs, 'browse');
  assert.equal(browse.activeTicketId, 'ticket:01');
  view = getGitLinkView(multi);
  assert.deepEqual(view.entries.map((entry) => entry.id), ['ticket:01', 'ticket:02', 'ticket:07a', 'ticket:07b']);
  assert.deepEqual(view.entries.map((entry) => entry.ambiguous), [false, false, true, true]);
  assert.equal(view.entries[2].ambiguityNote, '票号 #ticket:07a 对应多张票据。');
  assert.equal(view.entries[3].ambiguityNote, '票号 #ticket:07b 对应多张票据。');
  // 歧义候选不会在进入页面时被自动打开
  assert.notEqual(view.activeTicketId, 'ticket:07a');
  assert.equal(view.preview.ticketId, 'ticket:01');

  // 只有歧义候选：进入浏览页不自动选择任何票据，等待用户明确选择
  const onlyAmbiguous = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(onlyAmbiguous, commitResult({
    candidates: [candidateTarget('ticket:07a'), candidateTarget('ticket:07b')],
  }));
  const browseOnly = openGitLinkBrowse(onlyAmbiguous, { snapshot: { view: 'git' }, focus: null });
  assert.equal(browseOnly.opened, true);
  assert.equal(browseOnly.activeTicketId, null);
  assert.equal(browseOnly.previewGeneration, null);
  view = getGitLinkView(onlyAmbiguous);
  assert.equal(view.activeTicketId, null);
  assert.equal(view.activeTarget, null);
  assert.equal(view.preview.status, 'idle');
  assert.equal(view.lookup.status, 'found');
});

test('关联页独立展示被来源筛选/折叠隐藏的目标并说明，不修改来源设置；连续改选票据与安全预览', () => {
  const state = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const visible = ticketTarget('ticket:01', { ticketNumber: '01', title: '可见票据' });
  const hidden = ticketTarget('ticket:02', { ticketNumber: '02', title: '被折叠隐藏' });
  const candidate = candidateTarget('ticket:03a', { ticketNumber: '03', title: '同号甲' });
  const snapshot = {
    view: 'git',
    git: { historySelectedHash: HASH, historyQuery: 'alpha', subtab: 'history' },
    tasks: {
      selectedId: 'ticket:99',
      search: { text: 'alpha', mode: 'filter' },
      filters: { status: 'unfinished', types: ['task'], labels: [] },
      collapsedParents: ['parent:alpha'],
      scroll: { list: 33, preview: 22, window: 11 },
    },
    focus: { kind: 'git-link-trigger', commitHash: HASH },
  };
  lookupAndApply(state, commitResult({ targets: [visible, hidden], candidates: [candidate] }), {
    sourceList: { visibleIds: ['ticket:01'], settingsText: '状态筛选「未完成」；检索词「alpha」；折叠分组 1 个' },
  });
  const opened = openGitLinkBrowse(state, { snapshot, focus: snapshot.focus });
  assert.equal(opened.opened, true);
  let view = getGitLinkView(state);
  const byId = new Map(view.entries.map((entry) => [entry.id, entry]));
  assert.equal(byId.get('ticket:01').hiddenFromSource, false);
  assert.equal(byId.get('ticket:01').hiddenNote, null);
  assert.equal(byId.get('ticket:02').hiddenFromSource, true);
  assert.match(byId.get('ticket:02').hiddenNote, /原任务列表当前设置（状态筛选「未完成」；检索词「alpha」；折叠分组 1 个）未包含该票据/);
  assert.match(byId.get('ticket:02').hiddenNote, /此处单独展示，未修改原列表的筛选、折叠或已选对象。/);
  assert.equal(byId.get('ticket:03a').hiddenFromSource, true);
  assert.equal(view.hiddenTickets.length, 2);
  // 目标仍然独立展示在列表里，即使来源隐藏；歧义候选也能由用户手动选择查看
  assert.ok(view.entries.some((entry) => entry.id === 'ticket:02' && entry.title === '被折叠隐藏'));

  // 连续改选票据，不返回来源，也不改动来源快照中的选中/筛选/折叠/滚动
  const firstGen = view.preview.generation;
  let selected = selectGitLinkTicket(state, 'ticket:02');
  assert.equal(selected.changed, true);
  assert.equal(selected.accepted, true);
  assert.ok(selected.previewGeneration > firstGen);
  const secondGen = selected.previewGeneration;
  const preview = getGitLinkView(state).preview;
  assert.equal(preview.ticketId, 'ticket:02');
  assert.equal(preview.status, 'loading');
  const applied = applyGitLinkTicketPreview(state, secondGen, 'ticket:02', {
    object: { id: 'ticket:02', title: '被折叠隐藏', relativePath: 'x', kind: 'ticket' },
    markdown: '# 标题\n\n<script>alert(1)</script>',
    contentHash: 'hash-2',
  });
  assert.equal(applied.applied, true);
  assert.equal(applied.status, 'ready');
  view = getGitLinkView(state);
  assert.equal(view.preview.status, 'ready');
  assert.equal(view.preview.markdown, '# 标题\n\n<script>alert(1)</script>');
  assert.equal(view.preview.object.id, 'ticket:02');

  // 改选到歧义候选也可以连续预览；之前票据的晚到响应必须丢弃
  selected = selectGitLinkTicket(state, 'ticket:03a');
  assert.equal(selected.changed, true);
  const thirdGen = selected.previewGeneration;
  const stale = applyGitLinkTicketPreview(state, secondGen, 'ticket:02', { object: { id: 'ticket:02' }, markdown: 'OLD' });
  assert.equal(stale.applied, false);
  assert.equal(stale.stale, true);
  assert.equal(getGitLinkView(state).preview.ticketId, 'ticket:03a');
  assert.equal(getGitLinkView(state).preview.status, 'loading');
  const wrongTicket = applyGitLinkTicketPreview(state, thirdGen, 'ticket:02', { object: { id: 'ticket:02' }, markdown: 'WRONG' });
  assert.equal(wrongTicket.applied, false);
  assert.equal(wrongTicket.stale, true);
  const failedPreview = failGitLinkTicketPreview(state, thirdGen, 'ticket:03a', new Error('不可读'));
  assert.equal(failedPreview.applied, true);
  assert.equal(failedPreview.status, 'error');
  assert.equal(getGitLinkView(state).preview.error, '不可读');
  const unavailable = applyGitLinkTicketPreview(state, thirdGen, 'ticket:03a', { unavailable: true, message: '文件已移动', object: { id: 'ticket:03a' } });
  // 同一代仍可落入不可用结果（正式客户端只回调一次）
  assert.equal(unavailable.applied, true);
  assert.equal(unavailable.status, 'unavailable');
  assert.equal(getGitLinkView(state).preview.error, '文件已移动');
  const invalidSelect = selectGitLinkTicket(state, 'ticket:not-exist');
  assert.equal(invalidSelect.accepted, false);
  assert.equal(invalidSelect.reason, 'not-in-list');
  const sameSelect = selectGitLinkTicket(state, 'ticket:03a');
  assert.equal(sameSelect.changed, false);
  assert.equal(sameSelect.accepted, true);

  // 返回恢复完整来源快照，且来源设置从未被关联页改动
  const left = leaveGitLinkView(state);
  assert.equal(left.left, true);
  assert.deepEqual(left.snapshot, snapshot);
  assert.equal(left.snapshot.tasks.selectedId, 'ticket:99');
  assert.equal(left.snapshot.tasks.filters.status, 'unfinished');
  assert.deepEqual(left.snapshot.tasks.collapsedParents, ['parent:alpha']);
  assert.equal(left.snapshot.tasks.scroll.list, 33);
  assert.equal(left.snapshot.git.historyQuery, 'alpha');

  // 离开后晚到的预览响应不得写回
  const latePreview = applyGitLinkTicketPreview(state, thirdGen, 'ticket:03a', { object: { id: 'ticket:03a' }, markdown: 'LATE' });
  assert.equal(latePreview.applied, false);
  assert.equal(latePreview.reason, 'not-browsing');
});

test('重新打开/手动刷新重查：新一轮查找使旧结果与在途响应作废，但不误伤同来源的浏览选择', () => {
  const state = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  const first = begin(state);
  const oldResult = commitResult({ targets: [ticketTarget('ticket:07', { ticketNumber: '07' })] });
  assert.equal(applyGitCommitLinkLookup(state, first.generation, oldResult).applied, true);
  assert.equal(getGitLinkLauncher(state).action, 'open');

  // 重新打开同一提交详情：先进入正在查找状态，不能继续宣称旧结果或“未发现关联”
  const reopened = begin(state);
  assert.equal(reopened.started, true);
  assert.ok(reopened.generation > first.generation);
  let launcher = getGitLinkLauncher(state);
  assert.equal(launcher.status, 'loading');
  assert.equal(launcher.statusText, GIT_LINK_LOADING_TEXT);
  assert.equal(launcher.canAct, false);
  // 上一轮在途/晚到的响应必须被丢弃
  const late = applyGitCommitLinkLookup(state, first.generation, oldResult);
  assert.equal(late.applied, false);
  assert.equal(late.stale, true);
  const lateFailure = failGitCommitLinkLookup(state, first.generation, { message: '旧错误' });
  assert.equal(lateFailure.applied, false);
  assert.equal(getGitLinkLauncher(state).status, 'loading');

  // 新一轮结果到达
  const newResult = commitResult({
    targets: [ticketTarget('ticket:07', { ticketNumber: '07' }), ticketTarget('ticket:08', { ticketNumber: '08' })],
  });
  const applied = applyGitCommitLinkLookup(state, reopened.generation, newResult);
  assert.equal(applied.applied, true);
  launcher = getGitLinkLauncher(state);
  assert.equal(launcher.action, 'browse');
  assert.equal(launcher.buttonLabel, '浏览关联票据');

  // 刷新后结果中的来源提交 hash 与本次查询不一致：丢弃，不把旧提交结果写回
  const third = begin(state);
  const mismatched = applyGitCommitLinkLookup(state, third.generation, commitResult({
    source: { hash: 'bbbbbbb' },
    targets: [ticketTarget('ticket:09', { ticketNumber: '09' })],
  }));
  assert.equal(mismatched.applied, false);
  assert.equal(mismatched.stale, true);
  assert.equal(getGitLinkLauncher(state).status, 'loading');

  // 打开关联页后手动刷新同一来源：重新查找期间保留当前票据，结果移除后不自动打开歧义候选
  const refreshed = begin(state);
  const refreshedTargets = commitResult({ targets: [ticketTarget('ticket:07', { ticketNumber: '07' })] });
  assert.equal(applyGitCommitLinkLookup(state, refreshed.generation, refreshedTargets).applied, true);
  const snapshot = { view: 'git', git: { historySelectedHash: HASH }, focus: { kind: 'git-link-trigger' } };
  assert.equal(openGitLinkBrowse(state, { snapshot, focus: snapshot.focus }).opened, false); // 唯一目标入口是直达而非浏览
  assert.equal(openGitLinkTarget(state, { targetId: 'ticket:07', snapshot, focus: snapshot.focus }).opened, true);
  const previewGen = getGitLinkView(state).preview.generation;
  assert.equal(applyGitLinkTicketPreview(state, previewGen, 'ticket:07', { object: { id: 'ticket:07' }, markdown: '# 原文' }).applied, true);

  const refreshLookup = begin(state);
  assert.equal(getGitLinkView(state).visible, true);
  assert.equal(getGitLinkView(state).activeTicketId, 'ticket:07');
  assert.equal(getGitLinkView(state).lookup.status, 'loading');
  assert.equal(getGitLinkView(state).preview.status, 'ready'); // 当前票据仍可查看
  const replaced = applyGitCommitLinkLookup(state, refreshLookup.generation, commitResult({
    candidates: [candidateTarget('ticket:07a'), candidateTarget('ticket:07b')],
  }));
  assert.equal(replaced.applied, true);
  const after = getGitLinkView(state);
  assert.equal(after.visible, true);
  assert.equal(after.activeTicketId, null); // 原票据不在新结果中，且不自动打开歧义候选
  assert.equal(after.entries.length, 2);
  assert.deepEqual(after.entries.map((entry) => entry.ambiguous), [true, true]);
  assert.equal(after.preview.status, 'idle');
});

test('切换当前项目立即作废旧关联结果、在途响应与返回/焦点快照，不能跨项目恢复', () => {
  const state = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(state, commitResult({ targets: [ticketTarget('ticket:07', { ticketNumber: '07' })] }));
  const snapshot = { view: 'git', git: { historySelectedHash: HASH, historyQuery: 'alpha' }, focus: { kind: 'git-link-trigger' } };

  // 来源态有在途查询 → 切项目作废
  const inFlightSource = begin(state);
  const switchedSource = switchGitLinkProject(state, 'E:/other');
  assert.equal(switchedSource.changed, true);
  assert.equal(switchedSource.invalidated, true);
  assert.equal(getGitLinkLauncher(state).visible, false);
  assert.equal(getGitLinkLauncher(state).status, 'idle');
  const lateSource = applyGitCommitLinkLookup(state, inFlightSource.generation, commitResult({ targets: [ticketTarget('ticket:07')] }));
  assert.equal(lateSource.applied, false);
  assert.equal(lateSource.stale, true);
  assert.equal(getGitLinkLauncher(state).visible, false);

  // 新项目可以重新查询；旧项目结果不能恢复
  const fresh = begin(state, { projectRoot: 'E:/other' });
  assert.equal(fresh.started, true);
  assert.equal(applyGitCommitLinkLookup(state, fresh.generation, commitResult({ targets: [ticketTarget('ticket:07', { ticketNumber: '07' })] })).applied, true);

  // 关联页打开时切项目：关联页关闭、票据预览与返回快照作废
  assert.equal(openGitLinkTarget(state, { targetId: 'ticket:07', snapshot, focus: snapshot.focus }).opened, true);
  const viewBefore = getGitLinkView(state);
  const previewGen = viewBefore.preview.generation;
  const lateLookup = begin(state, { projectRoot: 'E:/other' });
  // begin 在浏览页会保留页面并进入重新查找；切项目必须马上关闭
  const switchedBrowse = switchGitLinkProject(state, 'E:/third');
  assert.equal(switchedBrowse.changed, true);
  assert.equal(switchedBrowse.closedBrowse, true);
  assert.equal(switchedBrowse.clearedReturnSnapshot, true);
  const viewAfter = getGitLinkView(state);
  assert.equal(viewAfter.visible, false);
  assert.equal(viewAfter.source, null);
  assert.equal(viewAfter.returnBar, null);
  assert.equal(viewAfter.detached, null);
  assert.equal(viewAfter.activeTicketId, null);
  assert.equal(viewAfter.preview.status, 'idle');
  // 旧项目的查询与票据预览晚到响应都不能写回
  assert.equal(applyGitCommitLinkLookup(state, lateLookup.generation, commitResult({ targets: [ticketTarget('ticket:01')] })).applied, false);
  assert.equal(applyGitLinkTicketPreview(state, previewGen, 'ticket:07', { object: { id: 'ticket:07' }, markdown: 'LATE' }).applied, false);
  assert.equal(failGitLinkTicketPreview(state, previewGen, 'ticket:07', new Error('late')).applied, false);
  // 返回动作也拿不到旧快照
  const leave = leaveGitLinkView(state);
  assert.equal(leave.left, false);
  assert.equal(leave.snapshot, null);
  // 相同项目再次调用不误作废
  const freshAfter = begin(state, { projectRoot: 'E:/third' });
  assert.equal(applyGitCommitLinkLookup(state, freshAfter.generation, commitResult({ targets: [ticketTarget('ticket:07', { ticketNumber: '07' })] })).applied, true);
  const sameProject = switchGitLinkProject(state, 'e:/third/');
  assert.equal(sameProject.changed, false);
  assert.equal(getGitLinkLauncher(state).action, 'open');
});

test('从提交查看关联票据时切换观测工作树或失效回退：保留当前票据，作废原提交与返回目标', () => {
  for (const mode of ['switch', 'fallback']) {
    const state = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
    lookupAndApply(state, commitResult({ targets: [ticketTarget('ticket:07', { ticketNumber: '07' })] }));
    const snapshot = { view: 'git', git: { historySelectedHash: HASH }, focus: { kind: 'git-link-trigger', commitHash: HASH } };
    assert.equal(openGitLinkTarget(state, { targetId: 'ticket:07', snapshot, focus: snapshot.focus }).opened, true);
    const viewBefore = getGitLinkView(state);
    const previewGen = viewBefore.preview.generation;
    assert.equal(applyGitLinkTicketPreview(state, previewGen, 'ticket:07', { object: { id: 'ticket:07' }, markdown: '# 可继续查看' }).applied, true);
    const lookupBefore = begin(state); // 在途重新查找
    const change = handleGitLinkWorktreeChange(state, {
      reason: mode === 'fallback' ? 'worktree-fallback' : 'worktree-changed',
      message: mode === 'fallback' ? '原观测工作树已失效并回退。' : '',
      worktreeId: 'wt-other',
    });
    assert.equal(change.changed, true);
    assert.equal(change.invalidated, true);
    assert.equal(change.preservedTicket, true);
    assert.equal(change.closedBrowse, false);
    assert.equal(change.clearedReturnSnapshot, true);
    assert.equal(change.previousCommitHash, HASH);
    const view = getGitLinkView(state);
    assert.equal(view.visible, true);
    assert.equal(view.page, 'browse');
    assert.equal(view.source, null);
    assert.equal(view.returnBar, null);
    assert.equal(view.detached.code, mode === 'fallback' ? 'worktree-fallback' : 'worktree-changed');
    assert.equal(view.detached.previousCommitHash, HASH);
    assert.equal(view.activeTicketId, 'ticket:07');
    assert.equal(view.activeTarget.id, 'ticket:07');
    assert.equal(view.preview.status, 'ready');
    assert.equal(view.preview.markdown, '# 可继续查看');
    assert.equal(view.entries.length, 0);
    assert.equal(view.lookup.status, 'idle');
    assert.equal(view.closeLabel, '关闭关联视图');
    // 旧查找响应被丢弃，旧提交不再显示
    assert.equal(applyGitCommitLinkLookup(state, lookupBefore.generation, commitResult({ targets: [ticketTarget('ticket:08')] })).applied, false);
    assert.equal(getGitLinkLauncher(state).visible, false);
    // 关闭时不得返回旧提交，也不交出旧快照或焦点
    const left = leaveGitLinkView(state);
    assert.equal(left.left, true);
    assert.equal(left.named, false);
    assert.equal(left.detached, true);
    assert.equal(left.snapshot, null);
    assert.equal(left.focus, null);
    assert.equal(left.restored, false);
    assert.equal(getGitLinkView(state).visible, false);
    // 新目标下必须重新触发查询
    const retrigger = begin(state);
    assert.equal(retrigger.started, true);
    assert.equal(getGitLinkLauncher(state).status, 'loading');
    assert.equal(applyGitCommitLinkLookup(state, retrigger.generation, commitResult({ targets: [ticketTarget('ticket:08', { ticketNumber: '08' })] })).applied, true);
    assert.equal(getGitLinkLauncher(state).action, 'open');
    assert.equal(getGitLinkLauncher(state).targetId, 'ticket:08');
  }

  // 来源态（未进入关联页）切换工作树/回退：直接清空入口与在途查询
  for (const reason of ['worktree-changed', 'worktree-fallback']) {
    const state = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
    const started = begin(state);
    const change = handleGitLinkWorktreeChange(state, { reason });
    assert.equal(change.preservedTicket, false);
    const launcher = getGitLinkLauncher(state);
    assert.equal(launcher.visible, false);
    assert.equal(launcher.status, 'idle');
    assert.equal(applyGitCommitLinkLookup(state, started.generation, commitResult({ targets: [ticketTarget('ticket:07')] })).applied, false);
  }
});

test('来源提交失效/详情失败时清空来源与关联页，不恢复旧提交', () => {
  const state = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(state, commitResult({ targets: [ticketTarget('ticket:07', { ticketNumber: '07' })] }));
  const snapshot = { view: 'git', git: { historySelectedHash: HASH }, focus: { kind: 'git-link-trigger' } };
  assert.equal(openGitLinkTarget(state, { targetId: 'ticket:07', snapshot, focus: snapshot.focus }).opened, true);
  const previewGen = getGitLinkView(state).preview.generation;
  const dropped = dropGitLinkSource(state, { reason: 'commit-missing', message: '提交已不在最新历史中。' });
  assert.equal(dropped.dropped, true);
  assert.equal(dropped.closedBrowse, true);
  assert.equal(dropped.clearedReturnSnapshot, true);
  assert.equal(dropped.restored, false);
  assert.equal(dropped.reason, 'commit-missing');
  assert.equal(getGitLinkView(state).visible, false);
  assert.equal(getGitLinkLauncher(state).visible, false);
  assert.equal(applyGitLinkTicketPreview(state, previewGen, 'ticket:07', { object: { id: 'ticket:07' }, markdown: 'LATE' }).applied, false);
  assert.equal(leaveGitLinkView(state).left, false);
  assert.equal(leaveGitLinkView(state).snapshot, null);
});

test('提交→票据关联页左栏支持拖拽分栏设置、钳位与复位，且分离浏览保留当前分栏', () => {
  const state = createGitLinkViewState({ projectRoot: 'E:/proj', isWide: true });
  lookupAndApply(state, commitResult({
    targets: [ticketTarget('ticket:07', { ticketNumber: '07' }), ticketTarget('ticket:08', { ticketNumber: '08' })],
  }));
  assert.equal(setGitLinkSplit(state, 'rail', 300).changed, false);

  assert.equal(openGitLinkBrowse(state).opened, true);
  assert.deepEqual(getGitLinkView(state).splits, { rail: null });

  assert.equal(getDefaultGitSplit('rail', 1100), 340);
  assert.equal(getDefaultGitSplit('rail', 900), 280);
  assert.equal(clampGitSplit('rail', 120, { width: 1100, height: 700 }), 220);
  assert.equal(clampGitSplit('rail', 900, { width: 1100, height: 700 }), 660);
  assert.equal(clampGitSplit('rail', 800, { width: 820, height: 700 }), 492);

  const updated = setGitLinkSplit(state, 'rail', 420);
  assert.equal(updated.changed, true);
  assert.deepEqual(getGitLinkView(state).splits, { rail: 420 });

  // 工作树切换保留当前票据时保留用户拖好的分栏宽度
  handleGitLinkWorktreeChange(state, { reason: 'worktree-changed' });
  assert.deepEqual(getGitLinkView(state).splits, { rail: 420 });

  const reset = resetGitLinkSplit(state, 'rail');
  assert.equal(reset.changed, true);
  assert.deepEqual(getGitLinkView(state).splits, { rail: null });
});
