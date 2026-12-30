import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { promisify } from 'node:util';
import { createMcpSession } from '../mcp-server.mjs';
import { createPanelServer } from '../server.mjs';
import { parseStatusPorcelainV2, validateGitRelativePath } from '../git-readonly.mjs';

const execFileAsync = promisify(execFile);

const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-git-suite-data-'));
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

async function createTempDir(t, prefix = 'matt-git-') {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function initGitRepo(t, { withCommit = true, branch = 'main' } = {}) {
  const dir = await createTempDir(t, 'matt-git-repo-');
  await git(dir, ['init', '-b', branch]);
  await git(dir, ['config', 'user.name', 'Test Author']);
  await git(dir, ['config', 'user.email', 'test@example.com']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
  if (withCommit) {
    await writeFile(path.join(dir, 'README.md'), '# Repo\n');
    await writeFile(path.join(dir, 'base.txt'), 'line1\nline2\n');
    await writeFile(path.join(dir, 'to-rename.txt'), 'rename content\nsecond line\nthird line\n');
    await git(dir, ['add', '.']);
    await git(dir, ['commit', '-m', 'Initial commit']);
  }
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

test('POST /api/git/status reports ready dirty repo with staged, unstaged, MM, rename, untracked, and clean states', async (t) => {
  const repo = await initGitRepo(t);
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());

  const noRoot = await post(panel, '/api/git/status');
  assert.equal(noRoot.status, 409);

  await post(panel, '/api/select-root', { root: repo });

  // Clean state first
  const cleanRes = await post(panel, '/api/git/status');
  assert.equal(cleanRes.status, 200);
  const clean = await cleanRes.json();
  assert.equal(clean.repoState, 'ready');
  assert.equal(clean.branch, 'main');
  assert.equal(clean.detached, false);
  assert.equal(clean.isClean, true);
  assert.equal(clean.counts.total, 0);
  assert.equal(clean.scopePrefix, '');
  assert.equal(clean.inProgressOp, null);
  assert.equal(clean.worktrees.length, 1);
  assert.match(clean.currentWorktreeId, /^wt_[0-9a-f]{16}$/);
  assert.equal(clean.observedWorktreeId, clean.currentWorktreeId);

  // Create staged add, MM (both staged & unstaged), rename, unstaged mod, and untracked
  await writeFile(path.join(repo, 'staged-new.txt'), 'new file\n');
  await git(repo, ['add', 'staged-new.txt']);

  await writeFile(path.join(repo, 'base.txt'), 'line1\nstaged change\n');
  await git(repo, ['add', 'base.txt']);
  await writeFile(path.join(repo, 'base.txt'), 'line1\nstaged change\nunstaged change\n');

  await git(repo, ['mv', 'to-rename.txt', 'renamed-here.txt']);

  await writeFile(path.join(repo, 'README.md'), '# Repo modified\n');
  await mkdir(path.join(repo, 'nested', 'dir'), { recursive: true });
  await writeFile(path.join(repo, 'nested', 'dir', 'untracked.txt'), 'hello\n');

  const dirtyRes = await post(panel, '/api/git/status');
  assert.equal(dirtyRes.status, 200);
  const dirty = await dirtyRes.json();
  const badges = await post(panel, '/api/project-badges', { root: repo });
  assert.equal(badges.status, 200);
  assert.equal((await badges.json()).git, 5, 'MM 文件只计一次，重命名只计一个路径');
  assert.equal(dirty.repoState, 'ready');
  assert.equal(dirty.isClean, false);
  assert.equal(dirty.entriesTruncated, false);

  const stagedByPath = new Map(dirty.groups.staged.map((e) => [e.path, e]));
  const unstagedByPath = new Map(dirty.groups.unstaged.map((e) => [e.path, e]));
  const untrackedByPath = new Map(dirty.groups.untracked.map((e) => [e.path, e]));

  assert.equal(stagedByPath.get('staged-new.txt')?.code, 'A');
  assert.equal(stagedByPath.get('staged-new.txt')?.hasBothSides, false);

  assert.equal(stagedByPath.get('base.txt')?.code, 'M');
  assert.equal(stagedByPath.get('base.txt')?.hasBothSides, true);
  assert.equal(unstagedByPath.get('base.txt')?.code, 'M');
  assert.equal(unstagedByPath.get('base.txt')?.hasBothSides, true);

  assert.equal(stagedByPath.get('renamed-here.txt')?.code, 'R');
  assert.equal(stagedByPath.get('renamed-here.txt')?.oldPath, 'to-rename.txt');

  assert.equal(unstagedByPath.get('README.md')?.code, 'M');
  assert.equal(untrackedByPath.get('nested/dir/untracked.txt')?.code, '?');
  assert.equal(dirty.counts.conflict, 0);
  assert.equal(dirty.counts.staged, 3);
  assert.equal(dirty.counts.unstaged, 2);
  assert.equal(dirty.counts.untracked, 1);
  assert.equal(dirty.counts.total, 6);
});

test('POST /api/git/status detects merge conflict and MERGE in-progress sentinel without extra subprocess', async (t) => {
  const repo = await initGitRepo(t);
  await git(repo, ['checkout', '-b', 'feature']);
  await writeFile(path.join(repo, 'base.txt'), 'feature side\n');
  await git(repo, ['commit', '-am', 'Feature change']);
  await git(repo, ['checkout', 'main']);
  await writeFile(path.join(repo, 'base.txt'), 'main side\n');
  await git(repo, ['commit', '-am', 'Main change']);

  try {
    await git(repo, ['merge', 'feature']);
    assert.fail('merge should have conflicted');
  } catch {
    // Expected merge conflict
  }

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const res = await post(panel, '/api/git/status');
  assert.equal(res.status, 200);
  const status = await res.json();
  assert.equal(status.repoState, 'ready');
  assert.equal(status.inProgressOp, 'MERGE');
  assert.equal((await (await post(panel, '/api/project-badges', { root: repo })).json()).git, 1);
  assert.equal(status.groups.conflict.length, 1);
  assert.equal(status.groups.conflict[0].path, 'base.txt');
  assert.equal(status.groups.conflict[0].code, 'U');
  assert.equal(status.counts.conflict, 1);
});

test('POST /api/git/status handles unborn (0-commit) repo and not-a-repo with HTTP 200 repoState', async (t) => {
  const unbornRepo = await initGitRepo(t, { withCommit: false, branch: 'main' });
  await writeFile(path.join(unbornRepo, 'staged.txt'), 'staged before first commit\n');
  await git(unbornRepo, ['add', 'staged.txt']);
  await writeFile(path.join(unbornRepo, 'untracked.txt'), 'untracked\n');

  const plainDir = await createTempDir(t, 'matt-not-a-repo-');

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());

  await post(panel, '/api/select-root', { root: unbornRepo });
  const unbornRes = await post(panel, '/api/git/status');
  assert.equal(unbornRes.status, 200);
  const unborn = await unbornRes.json();
  assert.equal(unborn.repoState, 'unborn');
  assert.equal(unborn.branch, 'main');
  assert.equal(unborn.head, null);
  assert.equal(unborn.groups.staged.length, 1);
  assert.equal(unborn.groups.staged[0].path, 'staged.txt');
  assert.equal(unborn.groups.untracked.length, 1);
  assert.equal(unborn.groups.untracked[0].path, 'untracked.txt');

  await post(panel, '/api/select-root', { root: plainDir });
  const notRepoRes = await post(panel, '/api/git/status');
  assert.equal(notRepoRes.status, 200);
  const notRepo = await notRepoRes.json();
  assert.equal(notRepo.repoState, 'not-a-repo');
  assert.equal(notRepo.counts.total, 0);
});

test('POST /api/git/status enforces subdir scopePrefix isolation and normalizes cross-subdir renames without leaking sibling paths', async (t) => {
  const repo = await initGitRepo(t);
  await mkdir(path.join(repo, 'packages', 'app'), { recursive: true });
  await mkdir(path.join(repo, 'packages', 'sibling'), { recursive: true });
  await writeFile(path.join(repo, 'packages', 'app', 'inside.txt'), 'inside\n');
  await writeFile(path.join(repo, 'packages', 'app', 'leaving.txt'), 'unique leaving content 1234567890\n');
  await writeFile(path.join(repo, 'packages', 'sibling', 'secret.txt'), 'unique sibling content 9876543210\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Add packages']);

  // Modify sibling (must NEVER appear), modify inside, rename sibling -> inside (must normalize to A without oldPath), rename inside -> sibling (must normalize to D without new sibling path)
  await writeFile(path.join(repo, 'packages', 'sibling', 'other-untracked.txt'), 'secret\n');
  await writeFile(path.join(repo, 'packages', 'app', 'inside.txt'), 'inside edited\n');
  await git(repo, ['mv', 'packages/sibling/secret.txt', 'packages/app/arrived.txt']);
  await git(repo, ['mv', 'packages/app/leaving.txt', 'packages/sibling/departed.txt']);

  const appRoot = path.join(repo, 'packages', 'app');
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: appRoot });

  const res = await post(panel, '/api/git/status');
  assert.equal(res.status, 200);
  const status = await res.json();
  assert.equal(status.repoState, 'ready');
  assert.equal(status.scopePrefix, 'packages/app');

  const serialized = JSON.stringify(status.groups);
  assert.doesNotMatch(serialized, /sibling/, '不得泄露兄弟目录路径');
  assert.doesNotMatch(serialized, /secret\.txt/, '不得泄露跨子目录重命名的源路径');
  assert.doesNotMatch(serialized, /departed\.txt/, '不得泄露跨子目录重命名的目标路径');

  const stagedByPath = new Map(status.groups.staged.map((e) => [e.path, e]));
  assert.equal(stagedByPath.get('arrived.txt')?.code, 'A');
  assert.equal(stagedByPath.get('arrived.txt')?.oldPath, null);
  assert.equal(stagedByPath.get('leaving.txt')?.code, 'D');
  assert.equal(stagedByPath.get('leaving.txt')?.oldPath, null);
  assert.equal(status.groups.unstaged.length, 1);
  assert.equal(status.groups.unstaged[0].path, 'inside.txt');
});

test('POST /api/git/status supports linked worktree subdir-missing and prunable worktree fallback', async (t) => {
  const repo = await initGitRepo(t);
  await mkdir(path.join(repo, 'packages', 'app'), { recursive: true });
  await writeFile(path.join(repo, 'packages', 'app', 'a.txt'), 'hello\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Add app subdir']);

  // Create a branch without packages/app
  await git(repo, ['checkout', '-b', 'no-app', 'HEAD~1']);
  await git(repo, ['checkout', 'main']);

  const wtParent = await createTempDir(t, 'matt-git-wt-');
  const wtNoApp = path.join(wtParent, 'wt-no-app');
  await git(repo, ['worktree', 'add', wtNoApp, 'no-app']);
  t.after(async () => {
    try { await git(repo, ['worktree', 'remove', '--force', wtNoApp]); } catch { /* ignore */ }
  });

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: path.join(repo, 'packages', 'app') });

  const initial = await (await post(panel, '/api/git/status')).json();
  assert.equal(initial.worktrees.length, 2);
  const linked = initial.worktrees.find((w) => !w.isCurrent);
  assert.ok(linked, '应发现关联工作树');

  // Switch observed worktree to one missing packages/app -> subdir-missing, switcher preserved
  const missingRes = await post(panel, '/api/git/status', { worktreeId: linked.id });
  assert.equal(missingRes.status, 200);
  const missing = await missingRes.json();
  assert.equal(missing.repoState, 'subdir-missing');
  assert.equal(missing.scopePrefix, 'packages/app');
  assert.equal(missing.observedWorktreeId, linked.id);
  assert.equal(missing.worktrees.length, 2);

  // Invalid worktreeId syntax -> 400
  const badId = await post(panel, '/api/git/status', { worktreeId: '../escape' });
  assert.equal(badId.status, 400);

  // Remove linked worktree dir -> getGitStatus auto-falls back to current project worktree with worktreeFallback
  await rm(wtNoApp, { recursive: true, force: true });
  const fallbackRes = await post(panel, '/api/git/status', { worktreeId: linked.id });
  assert.equal(fallbackRes.status, 200);
  const fallback = await fallbackRes.json();
  assert.equal(fallback.repoState, 'ready');
  assert.equal(fallback.observedWorktreeId, initial.currentWorktreeId);
  assert.ok(fallback.worktreeFallback, '工作树失效时应返回 worktreeFallback');
  assert.equal(fallback.worktreeFallback.previousWorktreeId, linked.id);
});

test('POST /api/git/status caps entries at 2000 preserving conflict -> staged -> unstaged -> untracked priority', async (t) => {
  const repo = await initGitRepo(t);
  // Create 2005 untracked files + 2 staged files + 1 unstaged file
  await writeFile(path.join(repo, 'staged-1.txt'), 's1\n');
  await writeFile(path.join(repo, 'staged-2.txt'), 's2\n');
  await git(repo, ['add', 'staged-1.txt', 'staged-2.txt']);
  await writeFile(path.join(repo, 'README.md'), '# Modified\n');

  const bulkDir = path.join(repo, 'bulk');
  await mkdir(bulkDir, { recursive: true });
  const batch = [];
  for (let i = 0; i < 2005; i += 1) {
    batch.push(writeFile(path.join(bulkDir, `f-${String(i).padStart(4, '0')}.txt`), 'x'));
  }
  await Promise.all(batch);

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const res = await post(panel, '/api/git/status');
  assert.equal(res.status, 200);
  const status = await res.json();
  assert.equal(status.entriesTruncated, true);
  assert.equal(status.counts.shown, 2000);
  assert.equal(status.counts.total, 2008);
  assert.equal(status.groups.staged.length, 2, '高优先级已暂存条目不得被截掉');
  assert.equal(status.groups.unstaged.length, 1, '高优先级未暂存条目不得被截掉');
  assert.equal(status.groups.untracked.length, 1997, '低优先级未跟踪条目按剩余额度截断');
});

test('Git status runs on independent concurrency limiter (does not block docs/refresh) and rejects 409 on root switch', async (t) => {
  const repoA = await initGitRepo(t);
  const repoB = await initGitRepo(t);
  await writeFile(path.join(repoA, 'AGENTS.md'), '# Agents A\n');

  let releaseGit;
  let gitStarted;
  const gitStartedPromise = new Promise((resolve) => { gitStarted = resolve; });
  const gitGate = new Promise((resolve) => { releaseGit = resolve; });

  const panel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    gitRunner: async ({ args }) => {
      gitStarted();
      await gitGate;
      if (args.includes('rev-parse')) {
        return {
          exitCode: 0,
          stdout: `${repoA.replace(/\\/g, '/')}\n\n.git\nfalse\n`,
          stdoutBuffer: Buffer.from(`${repoA.replace(/\\/g, '/')}\n\n.git\nfalse\n`),
          stderr: '',
          truncated: false,
        };
      }
      return { exitCode: 0, stdout: '', stdoutBuffer: Buffer.alloc(0), stderr: '', truncated: false };
    },
  });
  t.after(() => panel.close());

  await post(panel, '/api/select-root', { root: repoA });

  // Start slow git status in background
  const slowGitPromise = post(panel, '/api/git/status');
  await gitStartedPromise;

  // listDocs MUST complete immediately without waiting for slowGitPromise!
  const docsRes = await post(panel, '/api/docs/list');
  assert.equal(docsRes.status, 200);
  const docs = await docsRes.json();
  assert.equal(docs.groups.length, 1);

  // Switch root while git status is still in-flight -> slowGitPromise must return 409!
  const switchRes = await post(panel, '/api/select-root', { root: repoB });
  assert.equal(switchRes.status, 200);

  releaseGit();
  const gitRes = await slowGitPromise;
  assert.equal(gitRes.status, 409);
  const gitBody = await gitRes.json();
  assert.equal(gitBody.code, 'ROOT_CHANGED');
});

test('POST /api/git/status enforces same-origin, instance validation, and boundary-injected ENOENT / timeout / dubious ownership / byte cap', async (t) => {
  const repo = await initGitRepo(t);

  // 1. Same-origin & invalid instance header
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const origin = new URL(panel.url).origin;
  const foreign = await fetch(`${origin}/api/git/status`, {
    method: 'POST',
    headers: { origin: 'http://evil.example', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(foreign.status, 403);

  const badInstance = await post(panel, '/api/git/status', {}, { 'x-panel-instance': 'bad id!' });
  assert.equal(badInstance.status, 400);

  const expiredInstance = await post(panel, '/api/git/status', {}, { 'x-panel-instance': 'nonexistent-tab-123' });
  assert.equal(expiredInstance.status, 409);
  assert.equal((await expiredInstance.json()).code, 'INSTANCE_EXPIRED');

  // 2. ENOENT -> repoState: 'git-unavailable'
  const enoentPanel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    gitRunner: async () => {
      const err = new Error('spawn git ENOENT');
      err.code = 'ENOENT';
      throw err;
    },
  });
  t.after(() => enoentPanel.close());
  await post(enoentPanel, '/api/select-root', { root: repo });
  const enoentRes = await post(enoentPanel, '/api/git/status');
  assert.equal(enoentRes.status, 200);
  assert.equal((await enoentRes.json()).repoState, 'git-unavailable');

  // 3. Timeout -> repoState: 'git-error', errorCode: 'TIMEOUT'
  const timeoutPanel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    gitRunner: async () => {
      const err = new Error('Git 命令执行超时');
      err.gitCode = 'TIMEOUT';
      throw err;
    },
  });
  t.after(() => timeoutPanel.close());
  await post(timeoutPanel, '/api/select-root', { root: repo });
  const timeoutRes = await post(timeoutPanel, '/api/git/status');
  assert.equal(timeoutRes.status, 200);
  const timeoutBody = await timeoutRes.json();
  assert.equal(timeoutBody.repoState, 'git-error');
  assert.equal(timeoutBody.errorCode, 'TIMEOUT');

  // 4. dubious ownership -> repoState: 'git-error', errorCode: 'DUBIOUS_OWNERSHIP'
  const dubiousPanel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    gitRunner: async () => ({
      exitCode: 128,
      stdout: '',
      stdoutBuffer: Buffer.alloc(0),
      stderr: "fatal: detected dubious ownership in repository at 'C:/repo'",
      truncated: false,
    }),
  });
  t.after(() => dubiousPanel.close());
  await post(dubiousPanel, '/api/select-root', { root: repo });
  const dubiousRes = await post(dubiousPanel, '/api/git/status');
  assert.equal(dubiousRes.status, 200);
  const dubiousBody = await dubiousRes.json();
  assert.equal(dubiousBody.repoState, 'git-error');
  assert.equal(dubiousBody.errorCode, 'DUBIOUS_OWNERSHIP');
  assert.match(dubiousBody.message, /dubious ownership/i);

  // 5. Byte cap -> repoState: 'git-error', errorCode: 'BYTE_LIMIT'
  const capPanel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    gitRunner: async () => {
      const err = new Error('Git 输出超过 4 MiB 上限');
      err.gitCode = 'BYTE_LIMIT';
      throw err;
    },
  });
  t.after(() => capPanel.close());
  await post(capPanel, '/api/select-root', { root: repo });
  const capRes = await post(capPanel, '/api/git/status');
  assert.equal(capRes.status, 200);
  const capBody = await capRes.json();
  assert.equal(capBody.repoState, 'git-error');
  assert.equal(capBody.errorCode, 'BYTE_LIMIT');
});

test('MCP Apps exposes app-only panel_git_status hidden from model and returns matching status contract', async (t) => {
  const repo = await initGitRepo(t);
  await writeFile(path.join(repo, 'dirty.txt'), 'untracked\n');
  const dataDir = await createTempDir(t, 'matt-mcp-git-data-');
  const session = createMcpSession({ root: repo, dataDirectory: dataDir, enableUi: true });
  t.after(() => session.dispose());

  const list = await session.dispatchMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const gitStatusTool = list.result.tools.find((tool) => tool.name === 'panel_git_status');
  assert.ok(gitStatusTool, '应注册 panel_git_status 工具');
  assert.deepEqual(gitStatusTool._meta?.ui?.visibility, ['app']);

  // Must require instanceId
  const missingInstance = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'panel_git_status', arguments: {} },
  });
  assert.equal(missingInstance.result.isError, true);
  assert.equal(missingInstance.result.structuredContent.status, 400);

  // Open view session then call panel_git_status
  const instanceId = 'mcp-git-view-1';
  const opened = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'panel_get_session', arguments: { instanceId, root: repo } },
  });
  assert.equal(opened.result.isError, false);

  const called = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'panel_git_status', arguments: { instanceId } },
  });
  assert.equal(called.result.isError, false);
  const payload = called.result.structuredContent;
  assert.equal(payload.repoState, 'ready');
  assert.equal(payload.branch, 'main');
  assert.equal(payload.groups.untracked.length, 1);
  assert.equal(payload.groups.untracked[0].path, 'dirty.txt');
});

test('Git per-instance concurrency limiter caps simultaneous git operations at 2', async (t) => {
  const repo = await initGitRepo(t);
  let active = 0;
  let peak = 0;
  const gates = [];

  const panel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    gitRunner: async ({ args }) => {
      if (args.includes('rev-parse')) {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => gates.push(resolve));
        active -= 1;
        return {
          exitCode: 0,
          stdout: `${repo.replace(/\\/g, '/')}\n\n.git\nfalse\n`,
          stdoutBuffer: Buffer.from(`${repo.replace(/\\/g, '/')}\n\n.git\nfalse\n`),
          stderr: '',
          truncated: false,
        };
      }
      return { exitCode: 0, stdout: '', stdoutBuffer: Buffer.alloc(0), stderr: '', truncated: false };
    },
  });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const reqs = [
    post(panel, '/api/git/status'),
    post(panel, '/api/git/status'),
    post(panel, '/api/git/status'),
  ];
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(peak, 2, '单实例同时在途的 Git 查询上限应为 2');
  assert.equal(gates.length, 2, '第 3 个并发 Git 请求应排队等待');

  let settled = false;
  const all = Promise.all(reqs).finally(() => { settled = true; });
  while (!settled || gates.length > 0 || active > 0) {
    for (const release of gates.splice(0)) release();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const results = await all;
  for (const res of results) assert.equal(res.status, 200);
});

test('POST /api/git/status reports detached HEAD, upstream ahead/behind, and preserves submodule flag without recursing', async (t) => {
  const repo = await initGitRepo(t);
  const headHash = (await git(repo, ['rev-parse', 'HEAD'])).trim();
  await git(repo, ['checkout', '--detach', headHash]);

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const res = await post(panel, '/api/git/status');
  assert.equal(res.status, 200);
  const status = await res.json();
  assert.equal(status.repoState, 'ready');
  assert.equal(status.detached, true);
  assert.equal(status.branch, null);
  assert.equal(status.shortHead, headHash.slice(0, 7));

  // Verify porcelain v2 parser handles upstream ahead/behind and submodule S... without recursing
  const porcelainSample = [
    '# branch.oid 1234567890abcdef1234567890abcdef12345678',
    '# branch.head feat/demo',
    '# branch.upstream origin/feat/demo',
    '# branch.ab +3 -2',
    '1 .M SC.. 160000 160000 160000 1111111 1111111 vendor/submod',
  ].join('\0') + '\0';
  const parsed = parseStatusPorcelainV2(Buffer.from(porcelainSample, 'utf8'));
  assert.equal(parsed.upstream, 'origin/feat/demo');
  assert.equal(parsed.ahead, 3);
  assert.equal(parsed.behind, 2);
  assert.equal(parsed.groups.unstaged.length, 1);
  assert.equal(parsed.groups.unstaged[0].isSubmodule, true);
  assert.equal(parsed.groups.unstaged[0].submoduleState, 'SC..');
  assert.equal(parsed.groups.unstaged[0].path, 'vendor/submod');

  // Verify path validation helper rejects empty, NUL, absolute paths, and '..'
  for (const badPath of ['', '   ', 'a\0b', '/etc/passwd', 'C:/Windows', 'a\\b', '../escape', 'a/../b', './a']) {
    assert.throws(() => validateGitRelativePath(badPath), (err) => err.status === 400, `应拒绝 ${JSON.stringify(badPath)}`);
  }
  assert.equal(validateGitRelativePath('src/file name.mjs'), 'src/file name.mjs');
});
