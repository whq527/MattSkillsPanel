import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { PRIMARY_VIEWS } from '../docs-view-state.mjs';
import {
  DEFAULT_WORKTREE_FALLBACK_MESSAGE,
  GIT_NARROW_BREAKPOINT,
  GIT_NARROW_HINT_TEXT,
  GIT_REPO_STATES,
  GIT_SPLIT_DEFAULTS,
  GIT_STATUS_CODE_LABELS,
  GIT_SUBTABS,
  GIT_UNCOMMITTED_GROUPS,
  applyGitWorktreeFallback,
  applyGitWorktreeSwitch,
  beginGitRequest,
  buildCommitSummaryCopyText,
  canOpenUncommittedEntry,
  clampGitSplit,
  createGitViewState,
  filterUncommittedGroups,
  findObservedWorktree,
  formatGitBranchLabel,
  formatGitFullTime,
  formatGitRelativeTime,
  formatGitScopeBadge,
  formatWorktreeLabel,
  getDefaultGitSplit,
  getEffectiveGitSubtab,
  getGitBranchCopyText,
  getNarrowRowActionState,
  getOppositeUncommittedScope,
  getWorktreeBadges,
  getWorktreePopoverItemOptions,
  invalidateGitCaches,
  isGitRequestCurrent,
  isObservingOtherWorktree,
  isWorktreeUnavailableError,
  markGitViewStale,
  parseConflictTextLines,
  parsePlainTextLines,
  parseUnifiedDiff,
  reconcileSelectedCommit,
  reconcileSelectedCommitFile,
  reconcileSelectedEntry,
  resetGitViewState,
  shouldLoadGitHistory,
  shouldLoadGitOnEnter,
  shouldShowWorktreeSwitcher,
  sliceCommitRefs,
  splitGitPath,
  summarizeGitStatus,
} from '../git-view-state.mjs';

const EXTENSION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('PRIMARY_VIEWS includes git right after tasks and docs', () => {
  assert.deepEqual(PRIMARY_VIEWS, ['tasks', 'docs', 'git']);
  assert.deepEqual(GIT_SUBTABS, ['uncommitted', 'history']);
  assert.deepEqual(GIT_REPO_STATES, [
    'ready',
    'unborn',
    'not-a-repo',
    'git-unavailable',
    'git-error',
    'subdir-missing',
  ]);
  assert.deepEqual(
    GIT_UNCOMMITTED_GROUPS.map((g) => g.id),
    ['conflict', 'staged', 'unstaged', 'untracked'],
  );
  assert.equal(GIT_STATUS_CODE_LABELS.U, '合并冲突');
  assert.equal(GIT_STATUS_CODE_LABELS['?'], '未跟踪');
});

test('Git view state lifecycle: lazy load on enter, stale on other-tab refresh, preserve across tab switch, reset on root switch', () => {
  const state = createGitViewState();
  assert.equal(state.status, 'idle');
  assert.equal(shouldLoadGitOnEnter(state), true);

  // Refresh while never visited keeps idle (no eager fetch)
  markGitViewStale(state);
  assert.equal(state.status, 'idle');

  // After loading ready state, tab switches preserve state without reloading
  state.root = 'D:/repo';
  state.status = 'ready';
  state.worktreeId = 'wt_0123456789abcdef';
  state.subtab = 'history';
  state.filter = 'src client';
  state.selectedEntry = { group: 'staged', path: 'src/client.js' };
  state.metaOpen = true;
  state.wrap = true;
  state.splits = { u: 360, h: 42, hf: 240 };
  state.scroll = { listTop: 120, diffTop: 40, historyListTop: 80, historyFilesTop: 20, windowY: 200 };
  assert.equal(shouldLoadGitOnEnter(state), false);

  // Other-tab refresh marks ready -> stale; entering Git will reload
  markGitViewStale(state);
  assert.equal(state.status, 'stale');
  assert.equal(shouldLoadGitOnEnter(state), true);

  // Track in-flight request generations
  const statusGen = beginGitRequest(state, 'status');
  const diffGen = beginGitRequest(state, 'diff');
  const commitsGen = beginGitRequest(state, 'commits');
  assert.equal(isGitRequestCurrent(state, 'status', statusGen), true);
  assert.equal(isGitRequestCurrent(state, 'diff', diffGen), true);

  // Switching project root resets all workspace-scoped state and invalidates every in-flight request scope
  resetGitViewState(state);
  assert.equal(state.root, null);
  assert.equal(state.status, 'idle');
  assert.equal(state.worktreeId, null);
  assert.equal(state.subtab, 'uncommitted');
  assert.equal(state.filter, '');
  assert.equal(state.selectedEntry, null);
  assert.equal(state.metaOpen, false);
  assert.equal(state.wrap, false);
  assert.deepEqual(state.splits, { u: null, h: null, hf: null });
  assert.deepEqual(state.scroll, { listTop: 0, diffTop: 0, historyListTop: 0, historyFilesTop: 0, windowY: 0 });
  assert.equal(isGitRequestCurrent(state, 'status', statusGen), false);
  assert.equal(isGitRequestCurrent(state, 'diff', diffGen), false);
  assert.equal(isGitRequestCurrent(state, 'commits', commitsGen), false);
});

test('filterUncommittedGroups preserves fixed 4-group order, matches multi-word case-insensitively on path & oldPath, and hides empty groups', () => {
  const groups = {
    conflict: [{ group: 'conflict', code: 'U', path: 'src/conflict.js', oldPath: null }],
    staged: [
      { group: 'staged', code: 'R', path: 'src/ui/NewPanel.mjs', oldPath: 'src/legacy/OldPanel.mjs' },
      { group: 'staged', code: 'M', path: 'docs/README.md', oldPath: null },
    ],
    unstaged: [],
    untracked: [{ group: 'untracked', code: '?', path: 'src/ui/temp-note.txt', oldPath: null }],
  };

  // Unfiltered hides empty unstaged group and keeps conflict -> staged -> untracked order
  const all = filterUncommittedGroups(groups, '');
  assert.deepEqual(all.map((g) => g.id), ['conflict', 'staged', 'untracked']);
  assert.equal(all[0].label, '合并冲突');
  assert.equal(all[1].entries.length, 2);

  // Multi-word AND query matching path
  const uiFiles = filterUncommittedGroups(groups, 'SRC  ui');
  assert.deepEqual(uiFiles.map((g) => g.id), ['staged', 'untracked']);
  assert.deepEqual(uiFiles[0].entries.map((e) => e.path), ['src/ui/NewPanel.mjs']);
  assert.deepEqual(uiFiles[1].entries.map((e) => e.path), ['src/ui/temp-note.txt']);

  // Query matching oldPath on rename
  const byOld = filterUncommittedGroups(groups, 'legacy oldpanel');
  assert.deepEqual(byOld.map((g) => g.id), ['staged']);
  assert.deepEqual(byOld[0].entries.map((e) => e.path), ['src/ui/NewPanel.mjs']);

  // Non-matching hides all groups
  assert.deepEqual(filterUncommittedGroups(groups, 'nonexistent-xyz'), []);
});

test('reconcileSelectedEntry keeps matching (group, path) and clears missing entries', () => {
  const groups = {
    conflict: [],
    staged: [{ group: 'staged', code: 'M', path: 'a.js', hasBothSides: true }],
    unstaged: [{ group: 'unstaged', code: 'M', path: 'a.js', hasBothSides: true }],
    untracked: [],
  };

  const kept = reconcileSelectedEntry(groups, { group: 'unstaged', path: 'a.js' });
  assert.equal(kept.found, true);
  assert.equal(kept.entry.group, 'unstaged');

  const gone = reconcileSelectedEntry(groups, { group: 'staged', path: 'removed.js' });
  assert.equal(gone.found, false);
  assert.equal(gone.entry, null);
});

test('splitGitPath, branch labels/copy text, and status summary handle normal, detached, unborn, clean, and conflict states', () => {
  assert.deepEqual(splitGitPath('a/b/file.mjs'), { dir: 'a/b/', name: 'file.mjs' });
  assert.deepEqual(splitGitPath('README.md'), { dir: '', name: 'README.md' });

  assert.equal(formatGitBranchLabel({ branch: 'main', detached: false, shortHead: '1234567' }), 'main');
  assert.equal(getGitBranchCopyText({ branch: 'main', detached: false, shortHead: '1234567' }), 'main');

  assert.equal(formatGitBranchLabel({ branch: null, detached: true, shortHead: 'abc1234' }), 'detached @ abc1234');
  assert.equal(getGitBranchCopyText({ branch: null, detached: true, shortHead: 'abc1234' }), 'abc1234');

  assert.equal(summarizeGitStatus({ repoState: 'unborn', isClean: true, counts: { conflict: 0, total: 0, shown: 0 } }).kind, 'unborn');
  assert.equal(summarizeGitStatus({ repoState: 'ready', isClean: true, counts: { conflict: 0, total: 0, shown: 0 } }).kind, 'clean');
  const dirtySummary = summarizeGitStatus({
    repoState: 'ready',
    isClean: false,
    entriesTruncated: true,
    counts: { conflict: 2, total: 2050, shown: 2000 },
  });
  assert.equal(dirtySummary.kind, 'dirty');
  assert.equal(dirtySummary.conflictCount, 2);
  assert.equal(dirtySummary.entriesTruncated, true);
});

test('worktree switcher visibility, active worktree detection, badges, and label formatting follow Prototype D rules', () => {
  const mainWt = {
    id: 'wt_0000000000000001',
    path: 'D:/repo',
    shortPath: 'D:/repo',
    branch: 'main',
    head: '1234567890abcdef',
    shortHead: '1234567',
    detached: false,
    isMain: true,
    isCurrent: true,
    locked: false,
    prunable: false,
    available: true,
  };
  const linkedLocked = {
    id: 'wt_0000000000000002',
    path: 'D:/worktrees/wt-codex',
    shortPath: 'worktrees/wt-codex',
    branch: null,
    head: 'abcdef1234567890',
    shortHead: 'abcdef1',
    detached: true,
    isMain: false,
    isCurrent: false,
    locked: true,
    prunable: false,
    available: true,
  };
  const linkedPrunable = {
    id: 'wt_0000000000000003',
    path: 'D:/worktrees/wt-gone',
    shortPath: 'worktrees/wt-gone',
    branch: 'feat/old',
    head: null,
    shortHead: null,
    detached: false,
    isMain: false,
    isCurrent: false,
    locked: false,
    prunable: true,
    available: false,
  };

  // <= 1 worktree hides switcher (degrades to single-worktree copy-branch button)
  assert.equal(shouldShowWorktreeSwitcher({ repoState: 'ready', worktrees: [mainWt] }), false);
  assert.equal(shouldShowWorktreeSwitcher({ repoState: 'ready', worktrees: [] }), false);
  assert.equal(shouldShowWorktreeSwitcher({ repoState: 'not-a-repo', worktrees: [mainWt, linkedLocked] }), false);

  // >= 2 worktrees shows switcher in ready, unborn, and subdir-missing states
  assert.equal(shouldShowWorktreeSwitcher({ repoState: 'ready', worktrees: [mainWt, linkedLocked] }), true);
  assert.equal(shouldShowWorktreeSwitcher({ repoState: 'unborn', worktrees: [mainWt, linkedLocked] }), true);
  assert.equal(shouldShowWorktreeSwitcher({ repoState: 'subdir-missing', worktrees: [mainWt, linkedLocked] }), true);

  const multiData = {
    repoState: 'ready',
    currentWorktreeId: mainWt.id,
    observedWorktreeId: linkedLocked.id,
    worktrees: [mainWt, linkedLocked, linkedPrunable],
  };

  assert.equal(isObservingOtherWorktree(multiData), true);
  assert.equal(isObservingOtherWorktree(multiData, mainWt.id), false);
  assert.equal(findObservedWorktree(multiData)?.id, linkedLocked.id);

  assert.equal(formatWorktreeLabel(mainWt), 'main');
  assert.equal(formatWorktreeLabel(linkedLocked), 'detached @ abcdef1');
  assert.equal(formatWorktreeLabel({ branch: null, detached: false }), '（空分支）');

  assert.deepEqual(
    getWorktreeBadges(mainWt, mainWt.id).map((b) => b.label),
    ['主工作树', '当前项目', '观测中'],
  );
  assert.deepEqual(
    getWorktreeBadges(linkedLocked, linkedLocked.id).map((b) => b.label),
    ['关联', '观测中', '已锁定'],
  );
  assert.deepEqual(
    getWorktreeBadges(linkedPrunable, mainWt.id).map((b) => b.label),
    ['关联', '已失效'],
  );
});

test('applyGitWorktreeSwitch and applyGitWorktreeFallback isolate Git state, clear stale selections & diff state, invalidate requests, and manage fallback notice', () => {
  const state = createGitViewState();
  state.root = 'D:/repo';
  state.status = 'ready';
  state.worktreeId = 'wt_0000000000000001';
  state.worktreeMenuOpen = true;
  state.subtab = 'history';
  state.filter = 'client';
  state.wrap = true;
  state.splits = { u: 340, h: 40, hf: 240 };
  state.selectedEntry = { group: 'unstaged', path: 'src/a.js' };
  state.diffStatus = 'ready';
  state.diffData = { kind: 'diff', content: '+ok\n' };
  state.diffError = 'stale error';
  state.diffTargetKey = 'wt_0000000000000001\0unstaged\0src/a.js\0';
  state.historySelectedHash = '1234567890abcdef';
  state.historySelectedFile = 'src/a.js';
  state.metaOpen = true;
  state.scroll = { listTop: 80, diffTop: 40, historyListTop: 50, historyFilesTop: 10, windowY: 30 };
  state.fallbackNotice = 'old notice';

  const statusGen = beginGitRequest(state, 'status');
  const diffGen = beginGitRequest(state, 'diff');
  const commitsGen = beginGitRequest(state, 'commits');

  applyGitWorktreeSwitch(state, 'wt_0000000000000002');
  assert.equal(state.worktreeId, 'wt_0000000000000002');
  assert.equal(state.worktreeMenuOpen, false);
  assert.equal(state.selectedEntry, null);
  assert.equal(state.diffStatus, 'idle');
  assert.equal(state.diffData, null);
  assert.equal(state.diffError, null);
  assert.equal(state.diffTargetKey, null);
  assert.equal(state.historySelectedHash, null);
  assert.equal(state.historySelectedFile, null);
  assert.equal(state.metaOpen, false);
  assert.equal(state.fallbackNotice, null);
  assert.equal(state.root, 'D:/repo', '切换工作树绝不得修改当前项目 root');
  assert.equal(state.subtab, 'history');
  assert.equal(state.wrap, true);
  assert.deepEqual(state.splits, { u: 340, h: 40, hf: 240 });
  assert.deepEqual(state.scroll, { listTop: 0, diffTop: 0, historyListTop: 0, historyFilesTop: 0, windowY: 0 });
  assert.equal(isGitRequestCurrent(state, 'status', statusGen), false);
  assert.equal(isGitRequestCurrent(state, 'diff', diffGen), false);
  assert.equal(isGitRequestCurrent(state, 'commits', commitsGen), false);

  // 409 WORKTREE_UNAVAILABLE detection & fallback state transition
  assert.equal(isWorktreeUnavailableError({ status: 409, code: 'WORKTREE_UNAVAILABLE' }), true);
  assert.equal(isWorktreeUnavailableError({ status: 409, code: 'INSTANCE_EXPIRED' }), false);
  assert.equal(isWorktreeUnavailableError(null), false);

  const nextStatusGen = beginGitRequest(state, 'status');
  const nextDiffGen = beginGitRequest(state, 'diff');
  state.selectedEntry = { group: 'staged', path: 'x.js' };
  state.diffStatus = 'loading';
  state.diffData = { kind: 'diff', content: '+x\n' };
  state.diffError = 'err';
  state.diffTargetKey = 'wt_0000000000000002\0staged\0x.js\0';
  applyGitWorktreeFallback(state, '');
  assert.equal(state.worktreeId, null);
  assert.equal(state.selectedEntry, null);
  assert.equal(state.diffStatus, 'idle');
  assert.equal(state.diffData, null);
  assert.equal(state.diffError, null);
  assert.equal(state.diffTargetKey, null);
  assert.equal(state.fallbackNotice, DEFAULT_WORKTREE_FALLBACK_MESSAGE);
  assert.equal(isGitRequestCurrent(state, 'status', nextStatusGen), false);
  assert.equal(isGitRequestCurrent(state, 'diff', nextDiffGen), false);
});

test('parseUnifiedDiff tracks dual old/new line numbers, prefixes, hunks, meta lines, and skips diff headers', () => {
  const raw = [
    'diff --git a/src/app.js b/src/app.js',
    'index 1111111..2222222 100644',
    '--- a/src/app.js',
    '+++ b/src/app.js',
    '@@ -10,4 +10,5 @@ function demo() {',
    ' const a = 1;',
    '-const b = 2;',
    '+const b = 3;',
    '+const c = 4;',
    ' return a + b;',
    '\\ No newline at end of file',
  ].join('\n');

  const parsed = parseUnifiedDiff(raw);
  assert.equal(parsed.additions, 2);
  assert.equal(parsed.deletions, 1);
  assert.deepEqual(parsed.rows, [
    { type: 'hunk', oldLine: null, newLine: null, prefix: '', text: '@@ -10,4 +10,5 @@ function demo() {' },
    { type: 'ctx', oldLine: 10, newLine: 10, prefix: ' ', text: 'const a = 1;' },
    { type: 'del', oldLine: 11, newLine: null, prefix: '-', text: 'const b = 2;' },
    { type: 'add', oldLine: null, newLine: 11, prefix: '+', text: 'const b = 3;' },
    { type: 'add', oldLine: null, newLine: 12, prefix: '+', text: 'const c = 4;' },
    { type: 'ctx', oldLine: 12, newLine: 13, prefix: ' ', text: 'return a + b;' },
    { type: 'meta', oldLine: null, newLine: null, prefix: '', text: '\\ No newline at end of file' },
  ]);
});

test('parsePlainTextLines and parseConflictTextLines assign new line numbers and highlight conflict markers, ours, and theirs', () => {
  const plain = parsePlainTextLines('first\nsecond');
  assert.deepEqual(plain, [
    { type: 'plain', oldLine: null, newLine: 1, prefix: '', text: 'first' },
    { type: 'plain', oldLine: null, newLine: 2, prefix: '', text: 'second' },
  ]);

  const conflictText = [
    'before',
    '<<<<<<< HEAD',
    'ours line',
    '=======',
    'theirs line',
    '>>>>>>> feature',
    'after',
  ].join('\n');
  const rows = parseConflictTextLines(conflictText);
  assert.deepEqual(
    rows.map((r) => [r.type, r.newLine, r.prefix, r.text]),
    [
      ['plain', 1, '', 'before'],
      ['conflict-marker', 2, '◀', '<<<<<<< HEAD'],
      ['conflict-ours', 3, '1', 'ours line'],
      ['conflict-marker', 4, '‖', '======='],
      ['conflict-theirs', 5, '2', 'theirs line'],
      ['conflict-marker', 6, '▶', '>>>>>>> feature'],
      ['plain', 7, '', 'after'],
    ],
  );
});

test('clampGitSplit and getDefaultGitSplit enforce Prototype D ranges for uncommitted and history splitters', () => {
  assert.equal(GIT_SPLIT_DEFAULTS.u, 320);
  assert.equal(getDefaultGitSplit('u', 1100), 320);
  assert.equal(getDefaultGitSplit('u', 900), 280);
  assert.equal(getDefaultGitSplit('hf', 1100), 260);
  assert.equal(getDefaultGitSplit('hf', 900), 200);
  assert.equal(getDefaultGitSplit('h', 1100), 38);

  // Wide container 1100px: uncommitted splitter range [200, min(1100 - 280, 1100 * 0.65)] = [200, 715]
  assert.equal(clampGitSplit('u', 100, { width: 1100, height: 600 }), 200);
  assert.equal(clampGitSplit('u', 400, { width: 1100, height: 600 }), 400);
  assert.equal(clampGitSplit('u', 900, { width: 1100, height: 600 }), 715);

  // Tight container 700px: min(700 - 280 = 420, 700 * 0.65 = 455) = 420
  assert.equal(clampGitSplit('u', 500, { width: 700, height: 600 }), 420);

  // History files splitter hf at 1100px: [160, min(820, 605)] = [160, 605]
  assert.equal(clampGitSplit('hf', 80, { width: 1100, height: 600 }), 160);
  assert.equal(clampGitSplit('hf', 800, { width: 1100, height: 600 }), 605);

  // History vertical splitter h at height 600px: [max(18, 18.33%), min(72, 76.67%)] = [18.3, 72]
  assert.equal(clampGitSplit('h', 5, { width: 1100, height: 600 }), 18.3);
  assert.equal(clampGitSplit('h', 90, { width: 1100, height: 600 }), 72);
});

test('getOppositeUncommittedScope and canOpenUncommittedEntry enforce MM toggle and host/deleted boundaries', () => {
  assert.equal(getOppositeUncommittedScope({ group: 'staged', hasBothSides: true }), 'unstaged');
  assert.equal(getOppositeUncommittedScope({ group: 'unstaged', hasBothSides: true }), 'staged');
  assert.equal(getOppositeUncommittedScope({ group: 'staged', hasBothSides: false }), null);
  assert.equal(getOppositeUncommittedScope({ group: 'conflict', hasBothSides: false }), null);

  assert.equal(canOpenUncommittedEntry({ group: 'unstaged', code: 'M', isSubmodule: false }, true).enabled, true);
  assert.equal(canOpenUncommittedEntry({ group: 'staged', code: 'D', isSubmodule: false }, true).enabled, false);
  assert.equal(canOpenUncommittedEntry({ group: 'unstaged', code: 'M', isSubmodule: true }, true).enabled, false);
  const mcpDisabled = canOpenUncommittedEntry({ group: 'unstaged', code: 'M', isSubmodule: false }, false);
  assert.equal(mcpDisabled.enabled, false);
  assert.match(mcpDisabled.reason, /复制/);
});

test('history state resets cleanly on worktree switch, fallback, and root switch', () => {
  const state = createGitViewState();
  assert.equal(state.historyStatus, 'idle');
  assert.deepEqual(state.historyCommits, []);
  assert.equal(state.historyHasMore, false);
  assert.equal(state.historySearchTruncated, false);
  assert.equal(state.historyScannedCount, 0);
  assert.equal(state.historyDetailStatus, 'idle');
  assert.equal(state.historyDetail, null);
  assert.equal(state.historyDiffStatus, 'idle');
  assert.equal(state.historyDiffData, null);

  state.root = 'D:/repo';
  state.historyStatus = 'ready';
  state.historyCommits = [{ hash: '1111111111111111111111111111111111111111', shortHash: '1111111', subject: 'test' }];
  state.historyHasMore = true;
  state.historySearchTruncated = true;
  state.historyScannedCount = 5000;
  state.historyQuery = 'fix';
  state.historyAppliedQuery = 'fix';
  state.historySelectedHash = '1111111111111111111111111111111111111111';
  state.historyDetailStatus = 'ready';
  state.historyDetail = { hash: '1111111111111111111111111111111111111111', files: [] };
  state.historySelectedFile = 'a.js';
  state.historyDiffStatus = 'ready';
  state.historyDiffData = { kind: 'diff', content: '+a\n' };
  state.historyDiffTargetKey = 'k';

  const commitDetailGen = beginGitRequest(state, 'commitDetail');
  const commitDiffGen = beginGitRequest(state, 'commitDiff');

  // Switching worktree clears history list/detail/diff & invalidates requests while preserving query
  applyGitWorktreeSwitch(state, 'wt_0000000000000002');
  assert.equal(state.historyStatus, 'idle');
  assert.deepEqual(state.historyCommits, []);
  assert.equal(state.historyHasMore, false);
  assert.equal(state.historySearchTruncated, false);
  assert.equal(state.historyScannedCount, 0);
  assert.equal(state.historySelectedHash, null);
  assert.equal(state.historyDetailStatus, 'idle');
  assert.equal(state.historyDetail, null);
  assert.equal(state.historySelectedFile, null);
  assert.equal(state.historyDiffStatus, 'idle');
  assert.equal(state.historyDiffData, null);
  assert.equal(state.historyDiffTargetKey, null);
  assert.equal(isGitRequestCurrent(state, 'commitDetail', commitDetailGen), false);
  assert.equal(isGitRequestCurrent(state, 'commitDiff', commitDiffGen), false);

  // Full root reset clears query too
  state.historyQuery = 'search-term';
  state.historyAppliedQuery = 'search-term';
  resetGitViewState(state);
  assert.equal(state.historyQuery, '');
  assert.equal(state.historyAppliedQuery, '');
  assert.equal(state.historyStatus, 'idle');
});

test('formatGitRelativeTime and formatGitFullTime format local timestamps and relative intervals', () => {
  const base = new Date(2026, 11, 26, 15, 30, 45).getTime();
  assert.equal(formatGitFullTime(base), '2026-12-26 15:30:45');
  assert.equal(formatGitFullTime(null), '');

  assert.equal(formatGitRelativeTime(base - 25 * 1000, base), '刚刚');
  assert.equal(formatGitRelativeTime(base - 5 * 60 * 1000, base), '5 分钟前');
  assert.equal(formatGitRelativeTime(base - 3 * 3600 * 1000, base), '3 小时前');
  assert.equal(formatGitRelativeTime(base - 7 * 86400 * 1000, base), '7 天前');
  assert.equal(formatGitRelativeTime(new Date(2026, 0, 9, 8, 5, 0).getTime(), base), '2026-01-09');
});

test('sliceCommitRefs caps visible badges at 2 and folds overflow into +N with tooltip', () => {
  const refs = [
    { name: 'main', kind: 'head' },
    { name: 'origin/main', kind: 'remote' },
    { name: 'v1.2.0', kind: 'tag' },
    { name: 'feat/demo', kind: 'branch' },
  ];
  const sliced = sliceCommitRefs(refs);
  assert.deepEqual(sliced.visible, refs.slice(0, 2));
  assert.equal(sliced.overflowCount, 2);
  assert.equal(sliced.overflowTooltip, 'v1.2.0, feat/demo');

  const small = sliceCommitRefs(refs.slice(0, 2));
  assert.equal(small.visible.length, 2);
  assert.equal(small.overflowCount, 0);
  assert.equal(small.overflowTooltip, '');
});

test('reconcileSelectedCommit, reconcileSelectedCommitFile, and buildCommitSummaryCopyText behave deterministically', () => {
  const commits = [
    { hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', shortHash: 'aaaaaaa', subject: 'First' },
    { hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', shortHash: 'bbbbbbb', subject: 'Second' },
  ];
  assert.equal(reconcileSelectedCommit(commits, commits[1].hash).found, true);
  assert.equal(reconcileSelectedCommit(commits, commits[1].hash).commit.shortHash, 'bbbbbbb');
  assert.equal(reconcileSelectedCommit(commits, 'cccccccccccccccccccccccccccccccccccccccc').found, false);

  const files = [
    { status: 'M', path: 'src/a.mjs' },
    { status: 'A', path: 'src/b.mjs' },
  ];
  assert.equal(reconcileSelectedCommitFile(files, 'src/b.mjs').path, 'src/b.mjs');
  assert.equal(reconcileSelectedCommitFile(files, 'src/missing.mjs').path, 'src/a.mjs');
  assert.equal(reconcileSelectedCommitFile([], 'src/a.mjs'), null);

  const ts = new Date(2026, 11, 26, 10, 5, 9).getTime();
  const copyText = buildCommitSummaryCopyText({
    hash: '1234567890abcdef1234567890abcdef12345678',
    shortHash: '1234567',
    subject: 'Implement history view',
    authorName: 'Alice',
    authoredAt: ts,
  });
  assert.equal(copyText, '1234567 Implement history view (Alice, 2026-12-26 10:05:09)');
});

test('clampGitSplit enforces tight container bounds for history splitters h and hf', () => {
  // Compact wide (801-960px) defaults
  assert.equal(getDefaultGitSplit('hf', 801), 200);
  assert.equal(getDefaultGitSplit('hf', 960), 200);
  assert.equal(getDefaultGitSplit('hf', 961), 260);

  // Small height (400px): minPct = max(18, 110/400*100 = 27.5) = 27.5, maxPct = min(72, 100 - 140/400*100 = 65) = 65
  assert.equal(clampGitSplit('h', 10, { width: 1000, height: 400 }), 27.5);
  assert.equal(clampGitSplit('h', 80, { width: 1000, height: 400 }), 65);
});

test('narrow mode presentation helpers preserve subtab memory, compact subdir badge, simplify worktree popover, and gate inline row actions', () => {
  assert.equal(GIT_NARROW_BREAKPOINT, 800);
  assert.equal(
    GIT_NARROW_HINT_TEXT,
    '窄栏仅展示未提交文件清单；如需查看 Diff 或历史，请在宽屏 / 全页入口打开。',
  );

  // Shrinking to <=800px forces effective subtab to uncommitted without mutating stored subtab
  const state = createGitViewState();
  state.subtab = 'history';
  assert.equal(getEffectiveGitSubtab(state.subtab, true), 'uncommitted');
  assert.equal(state.subtab, 'history', '窄栏展示不得覆盖内存中保留的 history 二级页签状态');
  assert.equal(getEffectiveGitSubtab(state.subtab, false), 'history');
  assert.equal(getEffectiveGitSubtab('uncommitted', false), 'uncommitted');

  // Subdir scope badge: compact in narrow mode with full scope tooltip, full in wide mode
  assert.equal(formatGitScopeBadge('', true), null);
  assert.equal(formatGitScopeBadge(null, false), null);
  const narrowScope = formatGitScopeBadge('packages/web/', true);
  assert.equal(narrowScope.label, '子目录');
  assert.match(narrowScope.tooltip, /仅限子目录：packages\/web\//);
  const wideScope = formatGitScopeBadge('packages/web/', false);
  assert.equal(wideScope.label, '仅限子目录：packages/web/');
  assert.match(wideScope.tooltip, /仅限子目录：packages\/web\//);

  // Worktree popover omits shortPath & copy-path in narrow mode
  assert.deepEqual(getWorktreePopoverItemOptions(true), { showShortPath: false, showCopyPath: false });
  assert.deepEqual(getWorktreePopoverItemOptions(false), { showShortPath: true, showCopyPath: true });

  // Narrow selected-row inline actions (复制路径 + 打开)
  const modifiedEntry = { group: 'unstaged', code: 'M', path: 'src/deep/file.mjs', isSubmodule: false };
  const deletedEntry = { group: 'staged', code: 'D', path: 'src/old.mjs', isSubmodule: false };
  assert.equal(getNarrowRowActionState(modifiedEntry, false, true, true), null);
  assert.equal(getNarrowRowActionState(modifiedEntry, true, false, true), null);

  const httpNarrow = getNarrowRowActionState(modifiedEntry, true, true, true);
  assert.equal(httpNarrow.showCopyPath, true);
  assert.equal(httpNarrow.copyPathLabel, '复制路径');
  assert.match(httpNarrow.copyPathTitle, /src\/deep\/file\.mjs/);
  assert.equal(httpNarrow.openLabel, '打开');
  assert.equal(httpNarrow.open.enabled, true);

  const mcpNarrow = getNarrowRowActionState(modifiedEntry, true, true, false);
  assert.equal(mcpNarrow.open.enabled, false);
  assert.match(mcpNarrow.open.reason, /复制/);

  const deletedNarrow = getNarrowRowActionState(deletedEntry, true, true, true);
  assert.equal(deletedNarrow.open.enabled, false);
  assert.match(deletedNarrow.open.reason, /已删除/);
});

test('styles.css and client.js satisfy narrow-mode, forced-colors, reduced-motion, splitter focus, and long-filename Diff header contracts', async () => {
  const [css, clientSource] = await Promise.all([
    readFile(path.join(EXTENSION_DIR, 'styles.css'), 'utf8'),
    readFile(path.join(EXTENSION_DIR, 'client.js'), 'utf8'),
  ]);

  // Narrow breakpoint & inline selected-row action layout
  assert.match(css, /@media\s*\(max-width:\s*800px\)/);
  assert.match(css, /\.gx-v-D\s+\.gx-row\.is-sel\s*\{[^}]*flex-wrap:\s*nowrap/);
  assert.match(css, /\.gx-v-D\s+\.gx-row\.is-sel\s+\.gx-rowacts\s*\{[^}]*margin-left:\s*auto/);
  assert.match(css, /\.primary-tab\s*\{[^}]*white-space:\s*nowrap/);

  // Long-filename Diff header fix: .gx-dtitle uses flex: 1 1 auto (wraps .gx-dacts cleanly), .gx-dir left-truncates, .gx-dname never tail-truncates
  assert.match(css, /\.gx-dtitle\s*\{[^}]*flex:\s*1\s+1\s+auto/);
  assert.match(css, /\.gx-dpath\s+\.gx-dir\s*\{[^}]*direction:\s*rtl/);
  assert.match(css, /\.gx-dpath\s+\.gx-dname\s*\{[^}]*flex:\s*0\s+0\s+auto/);
  assert.doesNotMatch(css, /\.gx-dpath\s+\.gx-dname\s*\{[^}]*text-overflow:\s*ellipsis/);

  // Forced-colors: diff solid vs double borders, stamp subtab Highlight/HighlightText + outline, splitter grip & focus ring
  const forcedStart = css.lastIndexOf('@media (forced-colors: active)');
  assert.ok(forcedStart >= 0, 'styles.css 应包含 Git 视图 @media (forced-colors: active) 规则');
  const forcedBlock = css.slice(forcedStart);
  assert.match(forcedBlock, /\.gx-add\s+\.gx-ln:first-child\s*\{[^}]*border-left-style:\s*solid/);
  assert.match(forcedBlock, /\.gx-del\s+\.gx-ln:first-child\s*\{[^}]*border-left-style:\s*double/);
  assert.match(forcedBlock, /\.gx-v-D\s+\.gx-subtab\[aria-selected="true"\]\s*\{[^}]*color:\s*HighlightText/);
  assert.match(forcedBlock, /\.gx-v-D\s+\.gx-subtab\[aria-selected="true"\]\s*\{[^}]*background:\s*Highlight/);
  assert.match(forcedBlock, /\.gx-split:focus-visible\s*\{[^}]*outline:\s*2px\s+solid\s+Highlight/);

  // Splitter keyboard focus ring in light/dark themes (must NOT suppress outline)
  assert.match(css, /\.gx-split:focus-visible\s*\{[^}]*outline:\s*2px\s+solid\s+var\(--focus-ring\)/);

  // Reduced-motion disables Git view transitions & animations
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.gx\b[\s\S]*?transition:\s*none/);

  // client.js wires Prototype D root class, narrow row actions, narrow hint, effective subtab helper,
  // correct createDebounce(delay, run) argument order, and stale/cross-subtab cache invalidation
  assert.match(clientSource, /gx-v-D/);
  assert.match(clientSource, /gx-rowacts/);
  assert.match(clientSource, /GIT_NARROW_HINT_TEXT/);
  assert.match(clientSource, /getEffectiveGitSubtab/);
  assert.match(clientSource, /createDebounce\(\s*GIT_HISTORY_SEARCH_DEBOUNCE_MS\s*,/);
  assert.match(clientSource, /invalidateGitCaches\(gitState\)/);
  assert.match(clientSource, /shouldLoadGitHistory\(gitState\)/);
});

test('markGitViewStale and invalidateGitCaches clear diff/history caches while preserving selections for cross-subtab refresh', () => {
  const state = createGitViewState();
  state.root = 'D:/repo';
  state.status = 'ready';
  state.subtab = 'history';
  state.selectedEntry = { group: 'unstaged', path: 'src/app.js' };
  state.diffStatus = 'ready';
  state.diffData = { kind: 'diff', content: '@@ -1 +1 @@\n-a\n+b\n' };
  state.diffError = 'old diff error';
  state.diffTargetKey = 'wt1\0unstaged\0src/app.js\0';
  state.historyStatus = 'ready';
  state.historyError = 'old history error';
  state.historyCommits = [{ hash: '1111111111111111111111111111111111111111', shortHash: '1111111', subject: 'init' }];
  state.historySelectedHash = '1111111111111111111111111111111111111111';
  state.historyDetailStatus = 'ready';
  state.historyDetail = { hash: '1111111111111111111111111111111111111111', files: [{ path: 'src/app.js' }] };
  state.historyDetailError = 'old detail error';
  state.historySelectedFile = 'src/app.js';
  state.historyDiffStatus = 'ready';
  state.historyDiffData = { kind: 'diff', content: '+b\n' };
  state.historyDiffError = 'old commit diff error';
  state.historyDiffTargetKey = 'wt1\u00001111\u0000src/app.js\u0000';

  assert.equal(shouldLoadGitHistory(state), false);

  const statusGen = beginGitRequest(state, 'status');
  const diffGen = beginGitRequest(state, 'diff');
  const commitsGen = beginGitRequest(state, 'commits');
  const detailGen = beginGitRequest(state, 'commitDetail');
  const commitDiffGen = beginGitRequest(state, 'commitDiff');

  // Refresh on Tasks/Docs marks Git view stale and invalidates both subtab caches while keeping selections
  markGitViewStale(state);
  assert.equal(state.status, 'stale');
  assert.equal(shouldLoadGitOnEnter(state), true);
  assert.equal(shouldLoadGitHistory(state), true);
  assert.equal(state.historyStatus, 'stale');
  assert.equal(state.diffStatus, 'idle');
  assert.equal(state.diffData, null);
  assert.equal(state.diffError, null);
  assert.equal(state.diffTargetKey, null);
  assert.equal(state.historyError, null);
  assert.equal(state.historyDetailStatus, 'idle');
  assert.equal(state.historyDetail, null);
  assert.equal(state.historyDetailError, null);
  assert.equal(state.historyDiffStatus, 'idle');
  assert.equal(state.historyDiffData, null);
  assert.equal(state.historyDiffError, null);
  assert.equal(state.historyDiffTargetKey, null);
  assert.deepEqual(state.selectedEntry, { group: 'unstaged', path: 'src/app.js' });
  assert.equal(state.historySelectedHash, '1111111111111111111111111111111111111111');
  assert.equal(state.historySelectedFile, 'src/app.js');
  // status generation preserved for active status load; diff/history generations bumped
  assert.equal(isGitRequestCurrent(state, 'status', statusGen), true);
  assert.equal(isGitRequestCurrent(state, 'diff', diffGen), false);
  assert.equal(isGitRequestCurrent(state, 'commits', commitsGen), false);
  assert.equal(isGitRequestCurrent(state, 'commitDetail', detailGen), false);
  assert.equal(isGitRequestCurrent(state, 'commitDiff', commitDiffGen), false);

  // Cross-subtab refresh on uncommitted when history was never loaded keeps historyStatus='idle' (still shouldLoadGitHistory=true)
  const freshState = createGitViewState();
  freshState.status = 'ready';
  freshState.historyStatus = 'idle';
  freshState.selectedEntry = { group: 'staged', path: 'a.txt' };
  freshState.diffStatus = 'ready';
  freshState.diffData = { kind: 'diff', content: '+x\n' };
  freshState.diffTargetKey = 'k';
  invalidateGitCaches(freshState);
  assert.equal(freshState.historyStatus, 'idle');
  assert.equal(shouldLoadGitHistory(freshState), true);
  assert.equal(freshState.diffStatus, 'idle');
  assert.equal(freshState.diffData, null);
  assert.equal(freshState.diffTargetKey, null);
  assert.deepEqual(freshState.selectedEntry, { group: 'staged', path: 'a.txt' });
});

test('parseUnifiedDiff counts SQL -- comments and ++ lines inside hunks without skipping them', () => {
  const raw = [
    'diff --git a/query.sql b/query.sql',
    'index 1111111..2222222 100644',
    '--- a/query.sql',
    '+++ b/query.sql',
    '@@ -1,2 +1,2 @@',
    '--- old comment',
    '+++ ++value',
    ' SELECT 1;',
  ].join('\n');
  const parsed = parseUnifiedDiff(raw);
  assert.equal(parsed.additions, 1);
  assert.equal(parsed.deletions, 1);
  assert.equal(parsed.rows[1].type, 'del');
  assert.equal(parsed.rows[1].text, '-- old comment');
  assert.equal(parsed.rows[2].type, 'add');
  assert.equal(parsed.rows[2].text, '++ ++value');
});
