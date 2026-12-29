import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { promisify } from 'node:util';
import { createMcpSession } from '../mcp-server.mjs';
import { createPanelServer } from '../server.mjs';
import {
  GIT_DIFF_SAFETY_ARGS,
  GIT_FIXED_PREFIX_ARGS,
  GIT_PREVIEW_MAX_BYTES,
  GIT_PREVIEW_MAX_LINES,
  parseGitDiffResult,
  validateGitRelativePath,
} from '../git-readonly.mjs';

const execFileAsync = promisify(execFile);

const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-git-diff-suite-data-'));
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

async function createTempDir(t, prefix = 'matt-git-diff-') {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function initGitRepo(t, { withCommit = true, branch = 'main' } = {}) {
  const dir = await createTempDir(t, 'matt-git-diff-repo-');
  await git(dir, ['init', '-b', branch]);
  await git(dir, ['config', 'user.name', 'Test Author']);
  await git(dir, ['config', 'user.email', 'test@example.com']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
  if (withCommit) {
    await writeFile(path.join(dir, 'README.md'), '# Repo\nline 2\nline 3\n');
    await writeFile(path.join(dir, 'base.txt'), 'alpha\nbeta\ngamma\n');
    await writeFile(path.join(dir, 'move-me.txt'), 'identical content\nfor rename detection\n');
    await writeFile(path.join(dir, 'chmod-me.sh'), '#!/bin/sh\necho hi\n');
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

test('POST /api/git/diff handles staged, unstaged, MM, rename-only, mode-only, empty, and binary staged files', async (t) => {
  const repo = await initGitRepo(t);
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  // MM: staged change + different unstaged change
  await writeFile(path.join(repo, 'base.txt'), 'alpha\nstaged-beta\ngamma\n');
  await git(repo, ['add', 'base.txt']);
  await writeFile(path.join(repo, 'base.txt'), 'alpha\nstaged-beta\nunstaged-gamma\n');

  // Pure rename (staged)
  await git(repo, ['mv', 'move-me.txt', 'moved-here.txt']);

  // Mode-only change (works cross-platform including Windows via update-index)
  await git(repo, ['update-index', '--chmod=+x', 'chmod-me.sh']);

  // Empty new staged file
  await writeFile(path.join(repo, 'empty-staged.txt'), '');
  await git(repo, ['add', 'empty-staged.txt']);

  // Staged binary file
  await writeFile(path.join(repo, 'blob.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));
  await git(repo, ['add', 'blob.bin']);

  // Staged side of MM
  const stagedRes = await post(panel, '/api/git/diff', { scope: 'staged', path: 'base.txt' });
  assert.equal(stagedRes.status, 200);
  const staged = await stagedRes.json();
  assert.equal(staged.kind, 'diff');
  assert.equal(staged.scope, 'staged');
  assert.equal(staged.isBinary, false);
  assert.equal(staged.truncated, false);
  assert.equal(staged.truncatedReason, null);
  assert.equal(staged.additions, 1);
  assert.equal(staged.deletions, 1);
  assert.match(staged.content, /\+staged-beta/);
  assert.doesNotMatch(staged.content, /unstaged-gamma/);

  // Unstaged side of MM
  const unstagedRes = await post(panel, '/api/git/diff', { scope: 'unstaged', path: 'base.txt' });
  assert.equal(unstagedRes.status, 200);
  const unstaged = await unstagedRes.json();
  assert.equal(unstaged.kind, 'diff');
  assert.equal(unstaged.scope, 'unstaged');
  assert.equal(unstaged.additions, 1);
  assert.equal(unstaged.deletions, 1);
  assert.match(unstaged.content, /\+unstaged-gamma/);
  assert.match(unstaged.content, / staged-beta/);

  // Rename-only
  const renameRes = await post(panel, '/api/git/diff', {
    scope: 'staged',
    path: 'moved-here.txt',
    oldPath: 'move-me.txt',
  });
  assert.equal(renameRes.status, 200);
  const rename = await renameRes.json();
  assert.equal(rename.kind, 'rename-only');
  assert.equal(rename.oldPath, 'move-me.txt');
  assert.equal(rename.path, 'moved-here.txt');
  assert.equal(rename.content, '');

  // Mode-only
  const modeRes = await post(panel, '/api/git/diff', { scope: 'staged', path: 'chmod-me.sh' });
  assert.equal(modeRes.status, 200);
  const mode = await modeRes.json();
  assert.equal(mode.kind, 'mode-only');
  assert.equal(mode.oldMode, '100644');
  assert.equal(mode.newMode, '100755');

  // Empty staged file
  const emptyRes = await post(panel, '/api/git/diff', { scope: 'staged', path: 'empty-staged.txt' });
  assert.equal(emptyRes.status, 200);
  const empty = await emptyRes.json();
  assert.equal(empty.kind, 'empty');
  assert.equal(empty.isBinary, false);

  // Binary staged file
  const binRes = await post(panel, '/api/git/diff', { scope: 'staged', path: 'blob.bin' });
  assert.equal(binRes.status, 200);
  const bin = await binRes.json();
  assert.equal(bin.kind, 'binary');
  assert.equal(bin.isBinary, true);
  assert.equal(bin.content, '');
});

test('POST /api/git/diff supports unborn (0-commit) repo staged diff against empty tree and untracked text/binary/empty', async (t) => {
  const repo = await initGitRepo(t, { withCommit: false });
  await writeFile(path.join(repo, 'init-staged.txt'), 'hello unborn\nline 2\n');
  await git(repo, ['add', 'init-staged.txt']);
  await writeFile(path.join(repo, 'untracked-text.txt'), 'plain line 1\nplain line 2\n');
  await writeFile(path.join(repo, 'untracked-empty.txt'), '');
  // Put NUL byte at offset 4096 (within first 8 KiB)
  const binBuf = Buffer.alloc(10_000, 0x41);
  binBuf[4096] = 0x00;
  await writeFile(path.join(repo, 'untracked-bin.dat'), binBuf);

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const stagedRes = await post(panel, '/api/git/diff', { scope: 'staged', path: 'init-staged.txt' });
  assert.equal(stagedRes.status, 200);
  const staged = await stagedRes.json();
  assert.equal(staged.kind, 'diff');
  assert.equal(staged.additions, 2);
  assert.match(staged.content, /\+hello unborn/);

  const textRes = await post(panel, '/api/git/diff', { scope: 'untracked', path: 'untracked-text.txt' });
  assert.equal(textRes.status, 200);
  const text = await textRes.json();
  assert.equal(text.kind, 'text');
  assert.equal(text.isBinary, false);
  assert.equal(text.shownLines, 2);
  assert.equal(text.content, 'plain line 1\nplain line 2\n');

  const emptyRes = await post(panel, '/api/git/diff', { scope: 'untracked', path: 'untracked-empty.txt' });
  assert.equal(emptyRes.status, 200);
  const empty = await emptyRes.json();
  assert.equal(empty.kind, 'empty');

  const binRes = await post(panel, '/api/git/diff', { scope: 'untracked', path: 'untracked-bin.dat' });
  assert.equal(binRes.status, 200);
  const bin = await binRes.json();
  assert.equal(bin.kind, 'binary');
  assert.equal(bin.isBinary, true);
  assert.equal(bin.content, '');
});

test('POST /api/git/diff handles conflict text (no diff --cc), deleted conflict, and binary conflict', async (t) => {
  const repo = await initGitRepo(t);
  await writeFile(path.join(repo, 'del-conflict.txt'), 'original\n');
  await writeFile(path.join(repo, 'bin-conflict.dat'), Buffer.from([0x00, 0x01, 0x02, 0x03]));
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Add conflict fixtures']);

  await git(repo, ['checkout', '-b', 'feature']);
  await writeFile(path.join(repo, 'base.txt'), 'alpha\nfeature-beta\ngamma\n');
  await git(repo, ['rm', 'del-conflict.txt']);
  await writeFile(path.join(repo, 'bin-conflict.dat'), Buffer.from([0x00, 0x10, 0x20, 0x30]));
  await git(repo, ['commit', '-am', 'Feature changes']);

  await git(repo, ['checkout', 'main']);
  await writeFile(path.join(repo, 'base.txt'), 'alpha\nmain-beta\ngamma\n');
  await writeFile(path.join(repo, 'del-conflict.txt'), 'main modified\n');
  await writeFile(path.join(repo, 'bin-conflict.dat'), Buffer.from([0x00, 0xaa, 0xbb, 0xcc]));
  await git(repo, ['commit', '-am', 'Main changes']);

  try {
    await git(repo, ['merge', 'feature']);
    assert.fail('expected merge conflict');
  } catch {
    // expected
  }

  // Delete del-conflict.txt in working tree to verify deleted conflict fallback
  await unlink(path.join(repo, 'del-conflict.txt'));

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const textConflictRes = await post(panel, '/api/git/diff', { scope: 'conflict', path: 'base.txt' });
  assert.equal(textConflictRes.status, 200);
  const textConflict = await textConflictRes.json();
  assert.equal(textConflict.kind, 'conflict-text');
  assert.equal(textConflict.conflictType, 'UU');
  assert.match(textConflict.content, /^<{7}/m);
  assert.match(textConflict.content, /^={7}$/m);
  assert.match(textConflict.content, /^>{7}/m);
  assert.doesNotMatch(textConflict.content, /^diff --cc/m);

  const deletedConflictRes = await post(panel, '/api/git/diff', { scope: 'conflict', path: 'del-conflict.txt' });
  assert.equal(deletedConflictRes.status, 200);
  const deletedConflict = await deletedConflictRes.json();
  assert.equal(deletedConflict.kind, 'empty');
  assert.equal(deletedConflict.workingTreeDeleted, true);
  assert.ok(deletedConflict.conflictType);

  const binConflictRes = await post(panel, '/api/git/diff', { scope: 'conflict', path: 'bin-conflict.dat' });
  assert.equal(binConflictRes.status, 200);
  const binConflict = await binConflictRes.json();
  assert.equal(binConflict.kind, 'binary');
  assert.equal(binConflict.isBinary, true);
  assert.equal(binConflict.content, '');
});

test('POST /api/git/diff detects submodule pointer/dirty changes without recursing', async (t) => {
  const subRepo = await initGitRepo(t);
  const parentRepo = await initGitRepo(t);

  await git(parentRepo, ['-c', 'protocol.file.allow=always', 'submodule', 'add', subRepo, 'deps/sub']);
  await git(parentRepo, ['commit', '-m', 'Add submodule']);

  // Advance submodule commit & dirty its working tree
  const subCheckout = path.join(parentRepo, 'deps', 'sub');
  await writeFile(path.join(subCheckout, 'README.md'), '# Updated submodule\n');
  await git(subCheckout, ['commit', '-am', 'Submodule advance']);
  await writeFile(path.join(subCheckout, 'untracked-inside-sub.txt'), 'secret inside submodule\n');

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: parentRepo });

  const subRes = await post(panel, '/api/git/diff', { scope: 'unstaged', path: 'deps/sub' });
  assert.equal(subRes.status, 200);
  const sub = await subRes.json();
  assert.equal(sub.kind, 'submodule');
  assert.equal(sub.content, '');
  assert.ok(sub.submoduleSummary);
  assert.ok(sub.submoduleSummary.oldCommit);
  assert.ok(sub.submoduleSummary.newCommit);
  assert.notEqual(sub.submoduleSummary.oldCommit, sub.submoduleSummary.newCommit);
  assert.equal(sub.submoduleSummary.untracked, true);
  assert.doesNotMatch(JSON.stringify(sub), /secret inside submodule/);
});

test('POST /api/git/diff enforces 2000-line and 256 KiB byte truncation strictly on complete lines, plus 512 KiB streaming kill cap', async (t) => {
  const repo = await initGitRepo(t);

  // 2500 short lines untracked -> lines truncation at 2000
  const manyLines = Array.from({ length: 2500 }, (_, i) => `line-${i + 1}`).join('\n') + '\n';
  await writeFile(path.join(repo, 'many-lines.txt'), manyLines);

  // ~300 KiB untracked (600 lines * ~512 bytes) -> bytes truncation <= 256 KiB on complete lines
  const bigLinePayload = 'x'.repeat(500);
  const bigBytes = Array.from({ length: 600 }, (_, i) => `row-${String(i + 1).padStart(4, '0')}:${bigLinePayload}`).join('\n') + '\n';
  await writeFile(path.join(repo, 'big-bytes.txt'), bigBytes);

  // > 512 KiB staged diff (1200 lines * ~520 bytes = ~624 KiB) -> streaming kill at 512 KiB, output <= 256 KiB on complete lines
  const hugeDiffFile = Array.from({ length: 1200 }, (_, i) => `diffrow-${String(i + 1).padStart(4, '0')}:${bigLinePayload}`).join('\n') + '\n';
  await writeFile(path.join(repo, 'huge-staged.txt'), hugeDiffFile);
  await git(repo, ['add', 'huge-staged.txt']);

  // 2500 short lines staged diff (< 256 KiB) -> lines truncation at 2000
  const manyStagedLines = Array.from({ length: 2500 }, (_, i) => `staged-line-${i + 1}`).join('\n') + '\n';
  await writeFile(path.join(repo, 'many-staged-lines.txt'), manyStagedLines);
  await git(repo, ['add', 'many-staged-lines.txt']);

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const linesRes = await post(panel, '/api/git/diff', { scope: 'untracked', path: 'many-lines.txt' });
  assert.equal(linesRes.status, 200);
  const linesData = await linesRes.json();
  assert.equal(linesData.kind, 'text');
  assert.equal(linesData.truncated, true);
  assert.equal(linesData.truncatedReason, 'lines');
  assert.equal(linesData.shownLines, GIT_PREVIEW_MAX_LINES);
  assert.ok(linesData.content.includes('line-2000'));
  assert.ok(!linesData.content.includes('line-2001'));

  const bytesRes = await post(panel, '/api/git/diff', { scope: 'untracked', path: 'big-bytes.txt' });
  assert.equal(bytesRes.status, 200);
  const bytesData = await bytesRes.json();
  assert.equal(bytesData.kind, 'text');
  assert.equal(bytesData.truncated, true);
  assert.equal(bytesData.truncatedReason, 'bytes');
  assert.ok(Buffer.byteLength(bytesData.content, 'utf8') <= GIT_PREVIEW_MAX_BYTES);
  const renderedRows = bytesData.content.trimEnd().split('\n');
  assert.equal(renderedRows.length, bytesData.shownLines);
  assert.ok(renderedRows.every((row) => /^row-\d{4}:x{500}$/.test(row)), '截断必须落在完整行边界');

  const hugeRes = await post(panel, '/api/git/diff', { scope: 'staged', path: 'huge-staged.txt' });
  assert.equal(hugeRes.status, 200);
  const hugeData = await hugeRes.json();
  assert.equal(hugeData.kind, 'diff');
  assert.equal(hugeData.truncated, true);
  assert.equal(hugeData.truncatedReason, 'bytes');
  assert.ok(Buffer.byteLength(hugeData.content, 'utf8') <= GIT_PREVIEW_MAX_BYTES);
  const diffRows = hugeData.content.trimEnd().split('\n').slice(1);
  assert.ok(diffRows.length > 0);
  assert.ok(diffRows.every((row) => /^\+diffrow-\d{4}:x{500}$/.test(row)), '流式熔断后 diff 截断也必须落在完整行边界');

  const stagedLinesRes = await post(panel, '/api/git/diff', { scope: 'staged', path: 'many-staged-lines.txt' });
  assert.equal(stagedLinesRes.status, 200);
  const stagedLinesData = await stagedLinesRes.json();
  assert.equal(stagedLinesData.kind, 'diff');
  assert.equal(stagedLinesData.truncated, true);
  assert.equal(stagedLinesData.truncatedReason, 'lines');
  assert.equal(stagedLinesData.shownLines, GIT_PREVIEW_MAX_LINES);
});

test('POST /api/git/diff passes ADR 0014 safety args, isolates subdir scopePrefix, rejects symlink escapes, and returns 409 on dead worktree', async (t) => {
  const repo = await initGitRepo(t);
  await mkdir(path.join(repo, 'sub'), { recursive: true });
  await mkdir(path.join(repo, 'sibling'), { recursive: true });
  await writeFile(path.join(repo, 'sub', 'inside.txt'), 'v1\n');
  await writeFile(path.join(repo, 'sibling', 'secret.txt'), 'secret-sibling\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Add subdir and sibling']);

  await writeFile(path.join(repo, 'sub', 'inside.txt'), 'v2\n');
  await writeFile(path.join(repo, 'sibling', 'secret.txt'), 'secret-modified\n');

  // Create linked worktree and delete its folder to test 409 WORKTREE_UNAVAILABLE
  const wtParent = await createTempDir(t, 'matt-git-wt-dead-');
  const wtDir = path.join(wtParent, 'linked');
  await git(repo, ['worktree', 'add', '-b', 'wt-dead', wtDir]);

  const recordedArgs = [];
  const panel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    gitRunner: async ({ args, cwd, env, timeoutMs, maxBytes, allowTruncate }) => {
      recordedArgs.push({ args, allowTruncate, maxBytes });
      const { stdout, stderr } = await execFileAsync('git', args, { cwd, env, timeout: timeoutMs, maxBuffer: maxBytes * 2, windowsHide: true });
      return { exitCode: 0, stdout, stderr, truncated: false };
    },
  });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: path.join(repo, 'sub') });

  const statusRes = await post(panel, '/api/git/status');
  const status = await statusRes.json();
  const linkedWt = status.worktrees.find((w) => !w.isMain);
  assert.ok(linkedWt);

  // Scoped diff inside sub/
  const diffRes = await post(panel, '/api/git/diff', { scope: 'unstaged', path: 'inside.txt' });
  assert.equal(diffRes.status, 200);
  const diff = await diffRes.json();
  assert.equal(diff.kind, 'diff');
  assert.match(diff.content, /\+v2/);

  // Verify ADR 0014 safety args were passed to git diff
  const diffCall = recordedArgs.find((entry) => entry.args.includes('diff'));
  assert.ok(diffCall, 'should invoke git diff');
  for (const requiredArg of GIT_DIFF_SAFETY_ARGS) {
    assert.ok(diffCall.args.includes(requiredArg), `git diff should include ${requiredArg}`);
  }
  assert.ok(diffCall.args.includes('--'), 'pathspec must follow --');
  assert.equal(diffCall.allowTruncate, true);
  assert.equal(diffCall.maxBytes, 512 * 1024);

  // Reject path traversal
  const badPath = await post(panel, '/api/git/diff', { scope: 'unstaged', path: '../sibling/secret.txt' });
  assert.equal(badPath.status, 400);

  // Reject invalid scope
  const badScope = await post(panel, '/api/git/diff', { scope: 'commit', path: 'inside.txt' });
  assert.equal(badScope.status, 400);

  // Symlink escape test (skip only if OS blocks symlink creation)
  const linkPath = path.join(repo, 'sub', 'escape-link.txt');
  let symlinkCreated = false;
  try {
    await symlink(path.join(repo, 'sibling', 'secret.txt'), linkPath);
    symlinkCreated = true;
  } catch {
    symlinkCreated = false;
  }
  if (symlinkCreated) {
    const symDiffRes = await post(panel, '/api/git/diff', { scope: 'untracked', path: 'escape-link.txt' });
    assert.equal(symDiffRes.status, 403);
    const symOpenRes = await post(panel, '/api/git/open-file', { path: 'escape-link.txt' });
    assert.equal(symOpenRes.status, 403);
  }

  // Delete linked worktree -> getGitDiff and openGitFile must return 409 WORKTREE_UNAVAILABLE
  await rm(wtDir, { recursive: true, force: true });
  const deadRes = await post(panel, '/api/git/diff', {
    worktreeId: linkedWt.id,
    scope: 'unstaged',
    path: 'inside.txt',
  });
  assert.equal(deadRes.status, 409);
  const deadBody = await deadRes.json();
  assert.equal(deadBody.code, 'WORKTREE_UNAVAILABLE');

  const deadOpenRes = await post(panel, '/api/git/open-file', {
    worktreeId: linkedWt.id,
    path: 'inside.txt',
  });
  assert.equal(deadOpenRes.status, 409);
  const deadOpenBody = await deadOpenRes.json();
  assert.equal(deadOpenBody.code, 'WORKTREE_UNAVAILABLE');
});

test('POST /api/git/open-file invokes injected openFile only for uncommitted non-deleted files and rejects clean/deleted/cross-origin', async (t) => {
  const repo = await initGitRepo(t);
  await writeFile(path.join(repo, 'base.txt'), 'alpha\nchanged\n');
  await writeFile(path.join(repo, 'untracked-open.txt'), 'hello\n');
  await unlink(path.join(repo, 'move-me.txt'));

  const opened = [];
  const panel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    openFile: async (filePath) => {
      opened.push(filePath);
    },
  });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  // Uncommitted modified file -> OK
  const okMod = await post(panel, '/api/git/open-file', { path: 'base.txt' });
  assert.equal(okMod.status, 200);
  const okModBody = await okMod.json();
  assert.equal(okModBody.requested, true);
  assert.equal(okModBody.relativePath, 'base.txt');
  assert.equal(opened.length, 1);
  assert.equal(path.basename(opened[0]), 'base.txt');

  // Untracked file -> OK
  const okUntracked = await post(panel, '/api/git/open-file', { path: 'untracked-open.txt' });
  assert.equal(okUntracked.status, 200);
  assert.equal(opened.length, 2);

  // Clean committed file (not uncommitted) -> 403
  const cleanRes = await post(panel, '/api/git/open-file', { path: 'README.md' });
  assert.equal(cleanRes.status, 403);
  assert.equal(opened.length, 2);

  // Deleted file -> 409
  const delRes = await post(panel, '/api/git/open-file', { path: 'move-me.txt' });
  assert.equal(delRes.status, 409);
  assert.equal(opened.length, 2);

  // Cross-origin -> 403
  const xOrigin = await post(panel, '/api/git/open-file', { path: 'base.txt' }, { origin: 'http://evil.example' });
  assert.equal(xOrigin.status, 403);
});

test('MCP Apps exposes app-only panel_git_diff and constrained panel_resolve_git_file resolver', async (t) => {
  const repo = await initGitRepo(t);
  await writeFile(path.join(repo, 'base.txt'), 'alpha\nmcp-edit\ngamma\n');

  const session = createMcpSession({ root: repo, dataDirectory: suiteDataDirectory, enableUi: true });
  t.after(() => session.dispose());

  const list = await session.dispatchMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
  const tools = list.result.tools;
  const gitDiffTool = tools.find((tool) => tool.name === 'panel_git_diff');
  assert.ok(gitDiffTool, 'panel_git_diff should be registered');
  assert.deepEqual(gitDiffTool._meta?.ui?.visibility, ['app']);
  const resolveGitFileTool = tools.find((tool) => tool.name === 'panel_resolve_git_file');
  assert.ok(resolveGitFileTool, 'panel_resolve_git_file should be registered for app-internal file opening');
  assert.deepEqual(resolveGitFileTool._meta?.ui?.visibility, ['app']);
  assert.equal(tools.some((tool) => /git.*open/i.test(tool.name)), false, 'MCP Apps must NOT expose any git open-file tool');

  const instanceId = 'mcp-git-diff-test';
  await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'panel_select_root', arguments: { instanceId, root: repo } },
  });

  const diffCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: {
      name: 'panel_git_diff',
      arguments: { instanceId, scope: 'unstaged', path: 'base.txt' },
    },
  });
  assert.equal(diffCall.result.isError, false);
  const payload = diffCall.result.structuredContent;
  assert.equal(payload.kind, 'diff');
  assert.equal(payload.additions, 1);
  assert.match(payload.content, /\+mcp-edit/);

  // The resolver only returns local file URIs for whitelisted uncommitted files; the host opens them through its own file protocol.
  const resolveCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: {
      name: 'panel_resolve_git_file',
      arguments: { instanceId, path: 'base.txt' },
    },
  });
  assert.equal(resolveCall.result.isError, false);
  const resolved = resolveCall.result.structuredContent;
  assert.equal(resolved.relativePath, 'base.txt');
  assert.equal(typeof resolved.worktreeId, 'string');
  assert.ok(resolved.filePath.endsWith('base.txt'));
  assert.ok(resolved.uri.startsWith('file:///'));
  assert.ok(decodeURIComponent(resolved.uri).endsWith('/base.txt'));

  const cleanCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: {
      name: 'panel_resolve_git_file',
      arguments: { instanceId, path: 'README.md' },
    },
  });
  assert.equal(cleanCall.result.isError, true);
  assert.equal(cleanCall.result.structuredContent.status, 403);

  const traversalCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: {
      name: 'panel_resolve_git_file',
      arguments: { instanceId, path: '../outside.txt' },
    },
  });
  assert.equal(traversalCall.result.isError, true);
  assert.equal(traversalCall.result.structuredContent.status, 400);
});

test('POST /api/git/diff rejects .git segments, .gitignore secrets, and clean tracked files via untracked/conflict scopes', async (t) => {
  const repo = await initGitRepo(t);
  await writeFile(path.join(repo, '.gitignore'), '.env.secret\n');
  await writeFile(path.join(repo, '.env.secret'), 'SUPER_SECRET_TOKEN=12345\n');
  await git(repo, ['add', '.gitignore']);
  await git(repo, ['commit', '-m', 'Add gitignore']);

  // Unit check: validateGitRelativePath rejects .git segments case-insensitively
  for (const badGitPath of ['.git', '.git/config', '.GIT/HEAD', 'sub/.git/index', 'sub/.Git/config']) {
    assert.throws(
      () => validateGitRelativePath(badGitPath),
      (err) => err.status === 400,
      `应拒绝 ${JSON.stringify(badGitPath)}`,
    );
  }

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  // 1. .git/config rejected across all scopes
  for (const scope of ['staged', 'unstaged', 'untracked', 'conflict']) {
    const res = await post(panel, '/api/git/diff', { scope, path: '.git/config' });
    assert.equal(res.status, 400, `scope=${scope} 必须拒绝 .git/config`);
    const bodyText = await res.text();
    assert.doesNotMatch(bodyText, /repositoryformatversion/);
  }

  // 2. .gitignore'd secret file rejected for untracked & conflict scopes (must never read file)
  for (const scope of ['untracked', 'conflict']) {
    const res = await post(panel, '/api/git/diff', { scope, path: '.env.secret' });
    assert.equal(res.status, 403, `scope=${scope} 不得读取 .gitignore 忽略文件`);
    const bodyText = await res.text();
    assert.doesNotMatch(bodyText, /SUPER_SECRET_TOKEN/);
  }

  // 3. Clean tracked file rejected for untracked & conflict scopes
  for (const scope of ['untracked', 'conflict']) {
    const res = await post(panel, '/api/git/diff', { scope, path: 'README.md' });
    assert.equal(res.status, 403, `scope=${scope} 不得读取干净已跟踪文件`);
    const bodyText = await res.text();
    assert.doesNotMatch(bodyText, /# Repo/);
  }

  // 4. Non-existent file rejected for untracked & conflict scopes
  for (const scope of ['untracked', 'conflict']) {
    const res = await post(panel, '/api/git/diff', { scope, path: 'does-not-exist.txt' });
    assert.equal(res.status, 403, `scope=${scope} 应拒绝不存在的非变更路径`);
  }
});

test('Git readonly commands pass --literal-pathspecs and core.fsmonitor=false, handle literal brackets, and neutralize pathspec magic', async (t) => {
  assert.ok(GIT_FIXED_PREFIX_ARGS.includes('--literal-pathspecs'), 'GIT_FIXED_PREFIX_ARGS 必须包含 --literal-pathspecs');
  assert.ok(GIT_FIXED_PREFIX_ARGS.includes('core.fsmonitor=false'), 'GIT_FIXED_PREFIX_ARGS 必须包含 core.fsmonitor=false');

  const repo = await initGitRepo(t);
  await mkdir(path.join(repo, 'app', '[id]'), { recursive: true });
  await writeFile(path.join(repo, 'app', '[id]', 'page.tsx'), 'export default function Page() { return 1; }\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Add Next.js dynamic route file']);

  await writeFile(path.join(repo, 'app', '[id]', 'page.tsx'), 'export default function Page() { return 2; }\n');
  await writeFile(path.join(repo, 'base.txt'), 'alpha\nmodified-secret-line\ngamma\n');

  const recordedCalls = [];
  const panel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    gitRunner: async ({ args, cwd, env, timeoutMs, maxBytes }) => {
      recordedCalls.push(args);
      const { stdout, stderr } = await execFileAsync('git', args, {
        cwd,
        env,
        timeout: timeoutMs,
        maxBuffer: maxBytes * 2,
        windowsHide: true,
      });
      return { exitCode: 0, stdout, stdoutBuffer: Buffer.from(stdout, 'utf8'), stderr, truncated: false };
    },
  });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  // Literal bracket filename diffs cleanly
  const bracketRes = await post(panel, '/api/git/diff', { scope: 'unstaged', path: 'app/[id]/page.tsx' });
  assert.equal(bracketRes.status, 200);
  const bracketDiff = await bracketRes.json();
  assert.equal(bracketDiff.kind, 'diff');
  assert.equal(bracketDiff.additions, 1);
  assert.equal(bracketDiff.deletions, 1);
  assert.match(bracketDiff.content, /return 2/);

  // Pathspec magic :(top,glob)* must NOT match arbitrary modified files
  const magicRes = await post(panel, '/api/git/diff', { scope: 'unstaged', path: ':(top,glob)*' });
  assert.equal(magicRes.status, 200);
  const magicDiff = await magicRes.json();
  assert.equal(magicDiff.kind, 'empty');
  assert.equal(magicDiff.content, '');
  assert.doesNotMatch(JSON.stringify(magicDiff), /modified-secret-line/);

  // Every git invocation must include --literal-pathspecs and core.fsmonitor=false
  assert.ok(recordedCalls.length > 0);
  for (const args of recordedCalls) {
    assert.ok(args.includes('--literal-pathspecs'), `git 调用缺少 --literal-pathspecs: ${args.join(' ')}`);
    assert.ok(args.includes('core.fsmonitor=false'), `git 调用缺少 core.fsmonitor=false: ${args.join(' ')}`);
  }
});

test('Transient git worktree list failure does not falsely classify a normal repo as unborn in staged diff or commit history', async (t) => {
  const repo = await initGitRepo(t);
  await writeFile(path.join(repo, 'base.txt'), 'alpha\nchanged-beta\ngamma\n');
  await git(repo, ['add', 'base.txt']);

  for (const failHeadProbeToo of [false, true]) {
    await t.test(failHeadProbeToo ? 'worktree list + HEAD probe both fail' : 'only worktree list fails', async (t) => {
      const panel = await createPanelServer({
        dataDirectory: suiteDataDirectory,
        gitRunner: async ({ args, cwd, env, timeoutMs, maxBytes }) => {
          if (args.includes('worktree') && args.includes('list')) {
            return { exitCode: 128, stdout: '', stdoutBuffer: Buffer.alloc(0), stderr: 'fatal: transient worktree lock', truncated: false };
          }
          if (failHeadProbeToo && args.includes('rev-parse') && args.includes('--verify') && args.includes('HEAD')) {
            return { exitCode: 128, stdout: '', stdoutBuffer: Buffer.alloc(0), stderr: 'fatal: transient head probe error', truncated: false };
          }
          const { stdout, stderr } = await execFileAsync('git', args, {
            cwd,
            env,
            timeout: timeoutMs,
            maxBuffer: maxBytes * 2,
            windowsHide: true,
          });
          return { exitCode: 0, stdout, stdoutBuffer: Buffer.from(stdout, 'utf8'), stderr, truncated: false };
        },
      });
      t.after(() => panel.close());
      await post(panel, '/api/select-root', { root: repo });

      // Staged diff must diff against HEAD (1 deletion + 1 addition), NOT against empty tree (3 additions, 0 deletions)
      const diffRes = await post(panel, '/api/git/diff', { scope: 'staged', path: 'base.txt' });
      assert.equal(diffRes.status, 200);
      const diff = await diffRes.json();
      assert.equal(diff.kind, 'diff');
      assert.equal(diff.additions, 1);
      assert.equal(diff.deletions, 1);

      // Commit history must return the real commit, NOT empty []
      const commitsRes = await post(panel, '/api/git/commits', {});
      assert.equal(commitsRes.status, 200);
      const commits = await commitsRes.json();
      assert.equal(commits.commits.length, 1);
      assert.equal(commits.commits[0].subject, 'Initial commit');
    });
  }
});

test('parseGitDiffResult counts additions and deletions inside hunks accurately including SQL -- comments and ++ lines', async (t) => {
  const rawDiff = [
    'diff --git a/query.sql b/query.sql',
    'index 1111111..2222222 100644',
    '--- a/query.sql',
    '+++ b/query.sql',
    '@@ -1,3 +1,3 @@',
    '--- old sql comment',
    '+++ added double-plus line',
    ' SELECT 1;',
  ].join('\n');
  const parsed = parseGitDiffResult(rawDiff, { scope: 'unstaged', path: 'query.sql' });
  assert.equal(parsed.kind, 'diff');
  assert.equal(parsed.additions, 1, '不应跳过 hunk 内以 ++ 开头的真实新增行');
  assert.equal(parsed.deletions, 1, '不应跳过 hunk 内以 -- 开头的真实删除行');

  // Also verify end-to-end with real git diff on a SQL file
  const repo = await initGitRepo(t);
  await writeFile(path.join(repo, 'query.sql'), '-- old sql comment\nSELECT 1;\n');
  await git(repo, ['add', 'query.sql']);
  await git(repo, ['commit', '-m', 'Add query.sql']);
  await writeFile(path.join(repo, 'query.sql'), '++ added double-plus line\nSELECT 1;\n');

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const res = await post(panel, '/api/git/diff', { scope: 'unstaged', path: 'query.sql' });
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.equal(payload.kind, 'diff');
  assert.equal(payload.additions, 1);
  assert.equal(payload.deletions, 1);
});
