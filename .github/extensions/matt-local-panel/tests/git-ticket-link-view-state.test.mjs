import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GIT_TICKET_LINK_BROWSE_BUTTON,
  GIT_TICKET_LINK_IDLE_TEXT,
  GIT_TICKET_LINK_LOADING_TEXT,
  GIT_TICKET_LINK_NONE_TEXT,
  GIT_TICKET_LINK_PARTIAL_TEXT,
  applyGitTicketLinkLookup,
  beginGitTicketLinkLookup,
  createGitTicketLinkViewState,
  failGitTicketLinkLookup,
  formatGitTicketLinkSourceLabel,
  getGitTicketLinkLauncher,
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

function ticketResult({ targets = [], candidates = [], unresolved = [], reasons = [], status, complete } = {}) {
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
    worktreeId: 'wt-main',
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
