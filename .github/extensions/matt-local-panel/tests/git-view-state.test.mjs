import assert from 'node:assert/strict';
import test from 'node:test';
import { PRIMARY_VIEWS } from '../docs-view-state.mjs';
import {
  GIT_REPO_STATES,
  GIT_STATUS_CODE_LABELS,
  GIT_SUBTABS,
  GIT_UNCOMMITTED_GROUPS,
  beginGitRequest,
  createGitViewState,
  filterUncommittedGroups,
  formatGitBranchLabel,
  getGitBranchCopyText,
  isGitRequestCurrent,
  markGitViewStale,
  reconcileSelectedEntry,
  resetGitViewState,
  shouldLoadGitOnEnter,
  splitGitPath,
  summarizeGitStatus,
} from '../git-view-state.mjs';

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
