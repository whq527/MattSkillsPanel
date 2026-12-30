import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { promisify } from 'node:util';
import {
  computeWorktreeId,
  parseWorktreePorcelain,
  resolveGitTarget,
} from '../git-readonly.mjs';
import { createMcpSession } from '../mcp-server.mjs';
import { createPanelServer } from '../server.mjs';

const execFileAsync = promisify(execFile);

const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-git-wt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

async function git(cwd, args) {
  const { stdout } = await execFileAsync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd,
    windowsHide: true,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Test Author',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test Author',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
  return stdout;
}

async function createTempDir(t, prefix = 'matt-wt-') {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function initGitRepo(t, { branch = 'main' } = {}) {
  const dir = await createTempDir(t, 'matt-wt-repo-');
  await git(dir, ['init', '-b', branch]);
  await git(dir, ['config', 'user.name', 'Test Author']);
  await git(dir, ['config', 'user.email', 'test@example.com']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
  await writeFile(path.join(dir, 'README.md'), '# Main Repo\n');
  await git(dir, ['add', '.']);
  await git(dir, ['commit', '-m', 'Initial commit']);
  return dir;
}

async function post(panel, endpoint, body = {}, headers = {}) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

test('worktree discovery returns deterministic wt_<16hex> IDs in porcelain order, allows locked read-only observation, and marks deleted dir as prunable/unavailable', async (t) => {
  const repo = await initGitRepo(t);
  await git(repo, ['branch', 'feat-alpha']);
  await git(repo, ['branch', 'feat-locked']);
  await git(repo, ['branch', 'feat-prunable']);

  const wtParent = await createTempDir(t, 'matt-wt-linked-');
  const wtAlpha = path.join(wtParent, 'wt-alpha');
  const wtLocked = path.join(wtParent, 'wt-locked');
  const wtPrunable = path.join(wtParent, 'wt-prunable');

  await git(repo, ['worktree', 'add', wtAlpha, 'feat-alpha']);
  await git(repo, ['worktree', 'add', wtLocked, 'feat-locked']);
  await git(repo, ['worktree', 'lock', '--reason', 'ai-session-active', wtLocked]);
  await git(repo, ['worktree', 'add', wtPrunable, 'feat-prunable']);

  // Modify different files in each worktree so we can verify isolated observation
  await writeFile(path.join(repo, 'main-only.txt'), 'main dirty\n');
  await writeFile(path.join(wtAlpha, 'alpha-only.txt'), 'alpha dirty\n');
  await writeFile(path.join(wtLocked, 'locked-only.txt'), 'locked dirty\n');

  // Delete wtPrunable dir on disk without removing metadata -> git marks it prunable
  await rm(wtPrunable, { recursive: true, force: true });

  t.after(async () => {
    try { await git(repo, ['worktree', 'unlock', wtLocked]); } catch { /* ignore */ }
    try { await git(repo, ['worktree', 'remove', '--force', wtAlpha]); } catch { /* ignore */ }
    try { await git(repo, ['worktree', 'remove', '--force', wtLocked]); } catch { /* ignore */ }
    try { await git(repo, ['worktree', 'prune']); } catch { /* ignore */ }
  });

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const initialRes = await post(panel, '/api/git/status');
  assert.equal(initialRes.status, 200);
  const initial = await initialRes.json();

  assert.equal(initial.repoState, 'ready');
  assert.equal(initial.worktrees.length, 4);
  assert.equal(initial.worktrees[0].isMain, true);
  assert.equal(initial.worktrees[0].isCurrent, true);
  assert.equal(initial.worktrees[0].branch, 'main');
  assert.equal(initial.worktrees[0].available, true);

  for (const wt of initial.worktrees) {
    assert.match(wt.id, /^wt_[0-9a-f]{16}$/);
  }

  const alphaWt = initial.worktrees.find((w) => w.branch === 'feat-alpha');
  const lockedWt = initial.worktrees.find((w) => w.branch === 'feat-locked');
  const prunableWt = initial.worktrees.find((w) => w.branch === 'feat-prunable');

  assert.ok(alphaWt && lockedWt && prunableWt);
  assert.equal(alphaWt.isMain, false);
  assert.equal(alphaWt.available, true);
  assert.equal(alphaWt.prunable, false);

  assert.equal(lockedWt.locked, true);
  assert.equal(lockedWt.lockedReason, 'ai-session-active');
  assert.equal(lockedWt.available, true);
  assert.equal(lockedWt.prunable, false);

  assert.equal(prunableWt.prunable, true);
  assert.equal(prunableWt.available, false);

  // Switch observed worktree to alpha -> order of worktrees MUST stay identical to porcelain original order!
  const alphaRes = await post(panel, '/api/git/status', { worktreeId: alphaWt.id });
  assert.equal(alphaRes.status, 200);
  const alphaStatus = await alphaRes.json();
  assert.equal(alphaStatus.observedWorktreeId, alphaWt.id);
  assert.equal(alphaStatus.currentWorktreeId, initial.currentWorktreeId);
  assert.equal(alphaStatus.branch, 'feat-alpha');
  assert.deepEqual(
    alphaStatus.worktrees.map((w) => w.id),
    initial.worktrees.map((w) => w.id),
    '切换观测工作树后列表顺序应严格保持 porcelain 原始顺序不跳动',
  );
  assert.deepEqual(alphaStatus.groups.untracked.map((e) => e.path), ['alpha-only.txt']);

  // Switch observed worktree to locked worktree -> allowed for read-only observation
  const lockedRes = await post(panel, '/api/git/status', { worktreeId: lockedWt.id });
  assert.equal(lockedRes.status, 200);
  const lockedStatus = await lockedRes.json();
  assert.equal(lockedStatus.observedWorktreeId, lockedWt.id);
  assert.equal(lockedStatus.branch, 'feat-locked');
  assert.deepEqual(lockedStatus.groups.untracked.map((e) => e.path), ['locked-only.txt']);

  // Observing prunable worktree -> getGitStatus auto-falls back with worktreeFallback
  const prunableRes = await post(panel, '/api/git/status', { worktreeId: prunableWt.id });
  assert.equal(prunableRes.status, 200);
  const prunableStatus = await prunableRes.json();
  assert.equal(prunableStatus.observedWorktreeId, initial.currentWorktreeId);
  assert.equal(prunableStatus.branch, 'main');
  assert.ok(prunableStatus.worktreeFallback);
  assert.equal(prunableStatus.worktreeFallback.previousWorktreeId, prunableWt.id);
  assert.equal(prunableStatus.worktreeFallback.reason, 'prunable');
  assert.match(prunableStatus.worktreeFallback.message, /回退/);

  // Detail callers (allowFallback: false) MUST throw 409 with code WORKTREE_UNAVAILABLE
  await assert.rejects(
    () => resolveGitTarget(repo, { worktreeId: prunableWt.id, allowFallback: false }),
    (err) => err.status === 409 && err.code === 'WORKTREE_UNAVAILABLE',
  );

  // Removing alpha completely (git worktree remove) -> entry disappears from porcelain
  // getGitStatus still auto-falls back (reason: 'not-found'), detail callers throw 409 WORKTREE_UNAVAILABLE
  await git(repo, ['worktree', 'remove', '--force', wtAlpha]);
  const removedRes = await post(panel, '/api/git/status', { worktreeId: alphaWt.id });
  assert.equal(removedRes.status, 200);
  const removedStatus = await removedRes.json();
  assert.equal(removedStatus.observedWorktreeId, initial.currentWorktreeId);
  assert.ok(removedStatus.worktreeFallback);
  assert.equal(removedStatus.worktreeFallback.previousWorktreeId, alphaWt.id);
  assert.equal(removedStatus.worktreeFallback.reason, 'not-found');

  await assert.rejects(
    () => resolveGitTarget(repo, { worktreeId: alphaWt.id, allowFallback: false }),
    (err) => err.status === 409 && err.code === 'WORKTREE_UNAVAILABLE',
  );

  // Deleting a locked worktree dir on disk -> git keeps 'locked' without 'prunable',
  // yet realpath/access fails -> still marked prunable/unavailable, auto-falls back ('inaccessible'), and 409 on detail calls
  await rm(wtLocked, { recursive: true, force: true });
  const lockedGoneRes = await post(panel, '/api/git/status', { worktreeId: lockedWt.id });
  assert.equal(lockedGoneRes.status, 200);
  const lockedGone = await lockedGoneRes.json();
  assert.equal(lockedGone.observedWorktreeId, initial.currentWorktreeId);
  assert.ok(lockedGone.worktreeFallback);
  assert.equal(lockedGone.worktreeFallback.previousWorktreeId, lockedWt.id);
  assert.equal(lockedGone.worktreeFallback.reason, 'inaccessible');
  const lockedEntryAfter = lockedGone.worktrees.find((w) => w.id === lockedWt.id);
  assert.equal(lockedEntryAfter?.available, false);
  assert.equal(lockedEntryAfter?.prunable, true);

  await assert.rejects(
    () => resolveGitTarget(repo, { worktreeId: lockedWt.id, allowFallback: false }),
    (err) => err.status === 409 && err.code === 'WORKTREE_UNAVAILABLE',
  );
});

test('bare worktree entries are excluded from list and bare worktreeId or malformed worktreeId are rejected with 400', async (t) => {
  const bareDir = await createTempDir(t, 'matt-wt-bare-');
  await git(bareDir, ['init', '--bare', '-b', 'main']);

  // Seed initial commit via a temporary clone or linked worktree
  const wtParent = await createTempDir(t, 'matt-wt-bare-linked-');
  const wtOne = path.join(wtParent, 'wt-one');
  const wtTwo = path.join(wtParent, 'wt-two');

  // Create initial commit in a seed repo and push to bareDir
  const seed = await initGitRepo(t);
  await git(seed, ['push', bareDir, 'main']);
  await git(bareDir, ['--git-dir', bareDir, 'worktree', 'add', wtOne, 'main']);
  await git(bareDir, ['--git-dir', bareDir, 'worktree', 'add', '-b', 'side', wtTwo, 'main']);

  const bareId = computeWorktreeId(bareDir);

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: wtOne });

  const statusRes = await post(panel, '/api/git/status');
  assert.equal(statusRes.status, 200);
  const status = await statusRes.json();
  assert.equal(status.worktrees.length, 2, 'bare 仓库条目必须被排除');
  assert.equal(status.worktrees.some((w) => w.id === bareId), false);
  assert.equal(status.worktrees.every((w) => w.isMain === false), true, 'bare 仓派生的工作树均为关联工作树');

  // Passing bare worktreeId must be rejected with 400
  const bareReq = await post(panel, '/api/git/status', { worktreeId: bareId });
  assert.equal(bareReq.status, 400);

  // Passing malformed/path-like worktreeIds must be rejected with 400
  for (const badId of [wtTwo, '../escape', 'main', 'wt_short', 'wt_GGGGGGGGGGGGGGGG', '   ', 123, {}]) {
    const res = await post(panel, '/api/git/status', { worktreeId: badId });
    assert.equal(res.status, 400, `非法 worktreeId ${JSON.stringify(badId)} 应返回 400`);
  }

  // Unit check for parseWorktreePorcelain bare/locked/prunable/detached flags
  const parsed = parseWorktreePorcelain([
    'worktree /repo.git',
    'bare',
    '',
    'worktree /repo-main',
    'HEAD 1234567890abcdef1234567890abcdef12345678',
    'branch refs/heads/main',
    '',
    'worktree /repo-detached',
    'HEAD abcdef1234567890abcdef1234567890abcdef12',
    'detached',
    'locked hold on',
    '',
    'worktree /repo-gone',
    'HEAD abcdef1234567890abcdef1234567890abcdef12',
    'branch refs/heads/old',
    'prunable gitdir file points to non-existent location',
  ].join('\n'));
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].bare, true);
  assert.equal(parsed[2].detached, true);
  assert.equal(parsed[2].locked, true);
  assert.equal(parsed[2].lockedReason, 'hold on');
  assert.equal(parsed[3].prunable, true);
  assert.match(parsed[3].prunableReason, /non-existent/);
});

test('subdir workspace switching enforces scopePrefix, reports subdir-missing without widening, and rejects symlinked subdir', async (t) => {
  const repo = await initGitRepo(t);
  await mkdir(path.join(repo, 'packages', 'app'), { recursive: true });
  await mkdir(path.join(repo, 'packages', 'other'), { recursive: true });
  await writeFile(path.join(repo, 'packages', 'app', 'index.js'), 'export const v = 1;\n');
  await writeFile(path.join(repo, 'packages', 'other', 'secret.txt'), 'secret\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Add packages/app']);

  // Branch with packages/app present
  await git(repo, ['branch', 'with-app']);
  // Branch without packages/app
  await git(repo, ['checkout', '-b', 'without-app', 'HEAD~1']);
  await writeFile(path.join(repo, 'root-leak.txt'), 'must not appear when subdir-missing\n');
  await git(repo, ['add', 'root-leak.txt']);
  await git(repo, ['commit', '-m', 'Root only branch']);
  await git(repo, ['checkout', 'main']);

  const wtParent = await createTempDir(t, 'matt-wt-subdir-');
  const wtWithApp = path.join(wtParent, 'wt-with-app');
  const wtNoApp = path.join(wtParent, 'wt-no-app');
  await git(repo, ['worktree', 'add', wtWithApp, 'with-app']);
  await git(repo, ['worktree', 'add', wtNoApp, 'without-app']);

  // Make dirty changes in wtWithApp both inside and outside packages/app
  await writeFile(path.join(wtWithApp, 'packages', 'app', 'index.js'), 'export const v = 2;\n');
  await writeFile(path.join(wtWithApp, 'packages', 'other', 'secret.txt'), 'sibling dirty\n');
  // Make dirty root change in wtNoApp
  await writeFile(path.join(wtNoApp, 'root-dirty.txt'), 'must not leak\n');

  t.after(async () => {
    try { await git(repo, ['worktree', 'remove', '--force', wtWithApp]); } catch { /* ignore */ }
    try { await git(repo, ['worktree', 'remove', '--force', wtNoApp]); } catch { /* ignore */ }
  });

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: path.join(repo, 'packages', 'app') });

  const initial = await (await post(panel, '/api/git/status')).json();
  const withAppWt = initial.worktrees.find((w) => w.branch === 'with-app');
  const noAppWt = initial.worktrees.find((w) => w.branch === 'without-app');
  assert.ok(withAppWt && noAppWt);

  // Linked worktree WITH packages/app -> shows ONLY packages/app changes, zero sibling leak
  const scopedRes = await post(panel, '/api/git/status', { worktreeId: withAppWt.id });
  assert.equal(scopedRes.status, 200);
  const scoped = await scopedRes.json();
  assert.equal(scoped.repoState, 'ready');
  assert.equal(scoped.scopePrefix, 'packages/app');
  assert.deepEqual(scoped.groups.unstaged.map((e) => e.path), ['index.js']);
  assert.doesNotMatch(JSON.stringify(scoped.groups), /secret|other/);

  // Linked worktree WITHOUT packages/app -> subdir-missing, switcher preserved, zero root leak
  const missingRes = await post(panel, '/api/git/status', { worktreeId: noAppWt.id });
  assert.equal(missingRes.status, 200);
  const missing = await missingRes.json();
  assert.equal(missing.repoState, 'subdir-missing');
  assert.equal(missing.scopePrefix, 'packages/app');
  assert.equal(missing.observedWorktreeId, noAppWt.id);
  assert.equal(missing.worktrees.length, 3);
  assert.equal(missing.counts.total, 0);
  assert.doesNotMatch(JSON.stringify(missing.groups), /root-dirty|root-leak/);

  // Symlinked packages/app in wtNoApp -> MUST still be rejected as subdir-missing (never follow symlink!)
  const outsideDir = await createTempDir(t, 'matt-wt-symlink-target-');
  await writeFile(path.join(outsideDir, 'escaped.txt'), 'escaped\n');
  await mkdir(path.join(wtNoApp, 'packages'), { recursive: true });
  let symlinkCreated = false;
  try {
    await symlink(outsideDir, path.join(wtNoApp, 'packages', 'app'), process.platform === 'win32' ? 'junction' : 'dir');
    symlinkCreated = true;
  } catch {
    symlinkCreated = false;
  }
  if (symlinkCreated) {
    const symRes = await post(panel, '/api/git/status', { worktreeId: noAppWt.id });
    assert.equal(symRes.status, 200);
    const sym = await symRes.json();
    assert.equal(sym.repoState, 'subdir-missing', '符号链接/联结子目录必须被逐段 lstat 拒绝');
    assert.equal(sym.counts.total, 0);
    assert.equal(sym.worktrees.length, 3);
  }
});

test('switching observed worktree never mutates recentWorkspaces, projectOrder, or current project root, and does not pre-probe other worktrees', async (t) => {
  const repo = await initGitRepo(t);
  await git(repo, ['branch', 'wt-isolated']);
  const wtParent = await createTempDir(t, 'matt-wt-iso-');
  const wtIsolated = path.join(wtParent, 'wt-isolated');
  await git(repo, ['worktree', 'add', wtIsolated, 'wt-isolated']);
  t.after(async () => {
    try { await git(repo, ['worktree', 'remove', '--force', wtIsolated]); } catch { /* ignore */ }
  });

  const isolatedDataDir = await createTempDir(t, 'matt-wt-iso-data-');
  const panel = await createPanelServer({ dataDirectory: isolatedDataDir });
  t.after(() => panel.close());

  const selectRes = await post(panel, '/api/select-root', { root: repo });
  assert.equal(selectRes.status, 200);

  const beforeSession = await (await fetch(`${new URL(panel.url).origin}/api/session`)).json();
  const beforeRecent = [...(beforeSession.recentWorkspaces || [])];
  const beforeOrder = [...(beforeSession.projectOrder || [])];
  const beforeRoot = beforeSession.root;

  const initial = await (await post(panel, '/api/git/status')).json();
  const linked = initial.worktrees.find((w) => !w.isCurrent);
  assert.ok(linked);

  const switchedRes = await post(panel, '/api/git/status', { worktreeId: linked.id });
  assert.equal(switchedRes.status, 200);
  const switched = await switchedRes.json();
  assert.equal(switched.observedWorktreeId, linked.id);

  // Verify session root, recentWorkspaces, and projectOrder are completely untouched!
  const afterSession = await (await fetch(`${new URL(panel.url).origin}/api/session`)).json();
  assert.equal(afterSession.root, beforeRoot);
  assert.deepEqual(afterSession.recentWorkspaces, beforeRecent);
  assert.deepEqual(afterSession.projectOrder, beforeOrder);
  assert.equal(
    afterSession.recentWorkspaces.some((p) => p.toLowerCase().includes('wt-isolated')),
    false,
    '关联工作树路径绝不得写入最近工作区历史',
  );

  // Verify git status is ONLY called for the observed target worktree, never pre-probing other worktrees
  const statusCwds = [];
  const spyPanel = await createPanelServer({
    dataDirectory: isolatedDataDir,
    gitRunner: async ({ args, cwd }) => {
      if (args.includes('status')) statusCwds.push(cwd);
      const { stdout, stderr } = await execFileAsync('git', args, { cwd, windowsHide: true }).catch((e) => ({
        stdout: e.stdout || '',
        stderr: e.stderr || '',
      }));
      return { exitCode: 0, stdout, stdoutBuffer: Buffer.from(stdout, 'utf8'), stderr, truncated: false };
    },
  });
  t.after(() => spyPanel.close());
  await post(spyPanel, '/api/select-root', { root: repo });
  await post(spyPanel, '/api/git/status');
  assert.equal(statusCwds.length, 1, '一次 getGitStatus 只应执行一次 git status，绝不预探测其他工作树');
});

test('MCP Apps panel_git_status supports linked worktree observation, rejects invalid worktreeId with 400, and auto-falls back on removed worktree', async (t) => {
  const repo = await initGitRepo(t);
  await git(repo, ['branch', 'mcp-linked']);
  const wtParent = await createTempDir(t, 'matt-wt-mcp-');
  const wtLinked = path.join(wtParent, 'wt-mcp-linked');
  await git(repo, ['worktree', 'add', wtLinked, 'mcp-linked']);
  await writeFile(path.join(wtLinked, 'mcp-wt-file.txt'), 'linked content\n');
  t.after(async () => {
    try { await git(repo, ['worktree', 'remove', '--force', wtLinked]); } catch { /* ignore */ }
  });

  const dataDir = await createTempDir(t, 'matt-wt-mcp-data-');
  const session = createMcpSession({ root: repo, dataDirectory: dataDir, enableUi: true });
  t.after(() => session.dispose());

  const instanceId = 'mcp-wt-view-1';
  const opened = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'panel_get_session', arguments: { instanceId, root: repo } },
  });
  assert.equal(opened.result.isError, false);

  const initialCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'panel_git_status', arguments: { instanceId } },
  });
  assert.equal(initialCall.result.isError, false);
  const initial = initialCall.result.structuredContent;
  assert.equal(initial.worktrees.length, 2);
  const linked = initial.worktrees.find((w) => !w.isCurrent);
  assert.ok(linked);

  // Switch observed worktree via MCP Apps
  const linkedCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'panel_git_status', arguments: { instanceId, worktreeId: linked.id } },
  });
  assert.equal(linkedCall.result.isError, false);
  const linkedPayload = linkedCall.result.structuredContent;
  assert.equal(linkedPayload.observedWorktreeId, linked.id);
  assert.equal(linkedPayload.branch, 'mcp-linked');
  assert.deepEqual(linkedPayload.groups.untracked.map((e) => e.path), ['mcp-wt-file.txt']);
  const badges = await session.dispatchMessage({
    jsonrpc: '2.0', id: 30, method: 'tools/call',
    params: { name: 'panel_project_badges', arguments: { instanceId, root: repo } },
  });
  assert.equal(badges.result.structuredContent.git, 0, '临时观测的工作树不计入主项目标签');

  // Invalid worktreeId -> 400
  const invalidCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'panel_git_status', arguments: { instanceId, worktreeId: wtLinked } },
  });
  assert.equal(invalidCall.result.isError, true);
  assert.equal(invalidCall.result.structuredContent.status, 400);

  // Delete linked worktree -> auto fallback on next MCP call
  await rm(wtLinked, { recursive: true, force: true });
  const fallbackCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'panel_git_status', arguments: { instanceId, worktreeId: linked.id } },
  });
  assert.equal(fallbackCall.result.isError, false);
  const fallbackPayload = fallbackCall.result.structuredContent;
  assert.equal(fallbackPayload.observedWorktreeId, initial.currentWorktreeId);
  assert.ok(fallbackPayload.worktreeFallback);
  assert.equal(fallbackPayload.worktreeFallback.previousWorktreeId, linked.id);
});
