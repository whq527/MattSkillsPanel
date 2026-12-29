import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { promisify } from 'node:util';
import { createMcpSession } from '../mcp-server.mjs';
import { createPanelServer } from '../server.mjs';

const execFileAsync = promisify(execFile);

const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-git-history-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

async function git(cwd, args, extraEnv = {}) {
  const { stdout } = await execFileAsync('git', ['-c', 'core.fsmonitor=false', ...args], {
    cwd,
    windowsHide: true,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'Default Author',
      GIT_AUTHOR_EMAIL: 'default@example.com',
      GIT_COMMITTER_NAME: 'Default Author',
      GIT_COMMITTER_EMAIL: 'default@example.com',
      ...extraEnv,
    },
  });
  return stdout;
}

async function gitFastImport(cwd, streamText) {
  await new Promise((resolve, reject) => {
    const child = spawn('git', ['-c', 'core.fsmonitor=false', 'fast-import', '--quiet'], {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`git fast-import failed (${code}): ${stderr}`));
    });
    child.stdin.end(streamText);
  });
}

async function createTempDir(t, prefix = 'matt-git-hist-') {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function initEmptyRepo(t, branch = 'main') {
  const dir = await createTempDir(t, 'matt-git-hist-repo-');
  await git(dir, ['init', '-b', branch]);
  await git(dir, ['config', 'user.name', 'Default Author']);
  await git(dir, ['config', 'user.email', 'default@example.com']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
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

test('POST /api/git/commits paginates >50 commits, includes refs, and validates limit/skip', async (t) => {
  const repo = await initEmptyRepo(t);

  // Build 55 commits rapidly via git fast-import
  const chunks = [];
  const baseEpoch = 1_760_000_000;
  for (let i = 1; i <= 55; i += 1) {
    const msg = `Commit #${String(i).padStart(2, '0')}`;
    const content = `line ${i}\n`;
    chunks.push(
      'commit refs/heads/main\n',
      `mark :${i}\n`,
      `author Alice <alice@example.com> ${baseEpoch + i * 60} +0000\n`,
      `committer Alice <alice@example.com> ${baseEpoch + i * 60} +0000\n`,
      `data ${Buffer.byteLength(msg, 'utf8')}\n${msg}\n`,
      ...(i > 1 ? [`from :${i - 1}\n`] : []),
      'M 100644 inline log.txt\n',
      `data ${Buffer.byteLength(content, 'utf8')}\n${content}\n`,
    );
  }
  await gitFastImport(repo, chunks.join(''));
  await git(repo, ['reset', '--hard', 'main']);
  await git(repo, ['tag', 'v1.0.0']);

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  // Page 1: default limit 50, skip 0
  const page1Res = await post(panel, '/api/git/commits', {});
  assert.equal(page1Res.status, 200);
  const page1 = await page1Res.json();
  assert.equal(page1.commits.length, 50);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.searchTruncated, false);
  assert.equal(page1.commits[0].subject, 'Commit #55');
  assert.equal(page1.commits[0].shortHash, page1.commits[0].hash.slice(0, 7));
  assert.equal(page1.commits[0].authorName, 'Alice');
  assert.equal(page1.commits[0].authorEmail, 'alice@example.com');
  assert.equal(typeof page1.commits[0].authoredAt, 'number');
  assert.equal(page1.commits[0].isMerge, false);
  assert.ok(page1.commits[0].refs.some((r) => r.name === 'main' && r.kind === 'head'));
  assert.ok(page1.commits[0].refs.some((r) => r.name === 'v1.0.0' && r.kind === 'tag'));
  assert.equal(page1.commits[49].subject, 'Commit #06');

  // Page 2: skip 50 -> remaining 5 commits
  const page2Res = await post(panel, '/api/git/commits', { limit: 50, skip: 50 });
  assert.equal(page2Res.status, 200);
  const page2 = await page2Res.json();
  assert.equal(page2.commits.length, 5);
  assert.equal(page2.hasMore, false);
  assert.equal(page2.commits[0].subject, 'Commit #05');
  assert.equal(page2.commits[4].subject, 'Commit #01');
  assert.deepEqual(page2.commits[4].parents, []);

  // Validation errors
  for (const badBody of [{ limit: 0 }, { limit: 101 }, { limit: '50' }, { skip: -1 }, { skip: 1.5 }]) {
    const res = await post(panel, '/api/git/commits', badBody);
    assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(badBody)}`);
  }
});

test('POST /api/git/commit and /api/git/commit-diff handle root commit, merge commit (--first-parent -m), binary, rename, mode-only, and hash validation', async (t) => {
  const repo = await initEmptyRepo(t);

  // Root commit
  await writeFile(path.join(repo, 'root.txt'), 'hello root\nline two\n');
  await writeFile(path.join(repo, 'script.sh'), '#!/bin/sh\necho ok\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Initial root commit\n\nDetailed root body']);
  const rootHash = (await git(repo, ['rev-parse', 'HEAD'])).trim();

  // Feature branch with modify, rename, binary, and mode-only
  await git(repo, ['checkout', '-b', 'feat/demo']);
  await writeFile(path.join(repo, 'feature.txt'), 'feature line 1\nfeature line 2\n');
  await writeFile(path.join(repo, 'blob.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]));
  await git(repo, ['mv', 'root.txt', 'renamed-root.txt']);
  await git(repo, ['update-index', '--chmod=+x', 'script.sh']);
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Feature changes']);

  // Advance main so merge is a real 2-parent merge commit
  await git(repo, ['checkout', 'main']);
  await writeFile(path.join(repo, 'main-only.txt'), 'on main\n');
  await git(repo, ['add', 'main-only.txt']);
  await git(repo, ['commit', '-m', 'Main side commit']);
  await git(repo, ['merge', '--no-ff', 'feat/demo', '-m', 'Merge feat/demo into main\n\nMerge notes']);
  const mergeHash = (await git(repo, ['rev-parse', 'HEAD'])).trim();

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  // 1. Root commit detail & diff
  const rootDetailRes = await post(panel, '/api/git/commit', { hash: rootHash });
  assert.equal(rootDetailRes.status, 200);
  const rootDetail = await rootDetailRes.json();
  assert.equal(rootDetail.hash, rootHash);
  assert.equal(rootDetail.isMerge, false);
  assert.deepEqual(rootDetail.parents, []);
  assert.match(rootDetail.body, /Detailed root body/);
  assert.equal(rootDetail.filesTruncated, false);
  const rootFile = rootDetail.files.find((f) => f.path === 'root.txt');
  assert.ok(rootFile);
  assert.equal(rootFile.status, 'A');
  assert.equal(rootFile.additions, 2);
  assert.equal(rootFile.deletions, 0);

  const rootDiffRes = await post(panel, '/api/git/commit-diff', { hash: rootHash, path: 'root.txt' });
  assert.equal(rootDiffRes.status, 200);
  const rootDiff = await rootDiffRes.json();
  assert.equal(rootDiff.kind, 'diff');
  assert.equal(rootDiff.scope, 'commit');
  assert.equal(rootDiff.additions, 2);
  assert.match(rootDiff.content, /\+hello root/);

  // 2. Merge commit detail (--first-parent -m) & diffs
  const mergeDetailRes = await post(panel, '/api/git/commit', { hash: mergeHash });
  assert.equal(mergeDetailRes.status, 200);
  const mergeDetail = await mergeDetailRes.json();
  assert.equal(mergeDetail.isMerge, true);
  assert.equal(mergeDetail.parents.length, 2);
  assert.match(mergeDetail.body, /Merge notes/);

  const featFile = mergeDetail.files.find((f) => f.path === 'feature.txt');
  assert.ok(featFile);
  assert.equal(featFile.status, 'A');
  assert.equal(featFile.additions, 2);

  const binFile = mergeDetail.files.find((f) => f.path === 'blob.bin');
  assert.ok(binFile);
  assert.equal(binFile.isBinary, true);
  assert.equal(binFile.additions, null);
  assert.equal(binFile.deletions, null);

  const renamedFile = mergeDetail.files.find((f) => f.path === 'renamed-root.txt');
  assert.ok(renamedFile);
  assert.equal(renamedFile.status, 'R');
  assert.equal(renamedFile.oldPath, 'root.txt');

  // Merge commit file diffs
  const mergeFeatDiffRes = await post(panel, '/api/git/commit-diff', { hash: mergeHash, path: 'feature.txt' });
  assert.equal(mergeFeatDiffRes.status, 200);
  const mergeFeatDiff = await mergeFeatDiffRes.json();
  assert.equal(mergeFeatDiff.kind, 'diff');
  assert.match(mergeFeatDiff.content, /\+feature line 1/);

  const mergeBinDiffRes = await post(panel, '/api/git/commit-diff', { hash: mergeHash, path: 'blob.bin' });
  assert.equal(mergeBinDiffRes.status, 200);
  assert.equal((await mergeBinDiffRes.json()).kind, 'binary');

  const mergeRenameDiffRes = await post(panel, '/api/git/commit-diff', {
    hash: mergeHash,
    path: 'renamed-root.txt',
    oldPath: 'root.txt',
  });
  assert.equal(mergeRenameDiffRes.status, 200);
  const mergeRenameDiff = await mergeRenameDiffRes.json();
  assert.equal(mergeRenameDiff.kind, 'rename-only');
  assert.equal(mergeRenameDiff.oldPath, 'root.txt');

  const mergeModeDiffRes = await post(panel, '/api/git/commit-diff', { hash: mergeHash, path: 'script.sh' });
  assert.equal(mergeModeDiffRes.status, 200);
  assert.equal((await mergeModeDiffRes.json()).kind, 'mode-only');

  // 3. Invalid hash -> 400; unknown valid-format hash -> 404
  for (const badHash of ['--all', 'short', 'zzzzzzz', '../HEAD', '']) {
    const res = await post(panel, '/api/git/commit', { hash: badHash });
    assert.equal(res.status, 400, `Expected 400 for hash ${JSON.stringify(badHash)}`);
  }
  const missingRes = await post(panel, '/api/git/commit', { hash: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' });
  assert.equal(missingRes.status, 404);
});

test('POST /api/git/commits streaming OR search matches body, author name, author email, and hash prefix, and reports searchTruncated at scan cap', async (t) => {
  const repo = await initEmptyRepo(t);
  const commitsSpec = [
    { msg: 'Alpha setup\n\nNormal body', name: 'Alice Chen', email: 'alice@corp.test' },
    { msg: 'Beta feature\n\nContains SecretToken99 in body', name: 'Bob Li', email: 'bob@corp.test' },
    { msg: 'Gamma refactor', name: 'Charlie Wu', email: 'charlie@special.io' },
    { msg: 'Delta polish', name: 'Alice Chen', email: 'alice@corp.test' },
    { msg: 'Epsilon fix', name: 'Dana Park', email: 'dana@corp.test' },
    { msg: 'Zeta release', name: 'Eve Lin', email: 'eve@corp.test' },
    { msg: 'Eta cleanup', name: 'Frank Xu', email: 'frank@corp.test' },
    { msg: 'Theta docs', name: 'Grace Zhou', email: 'grace@corp.test' },
  ];

  const hashes = [];
  for (let i = 0; i < commitsSpec.length; i += 1) {
    const spec = commitsSpec[i];
    await writeFile(path.join(repo, 'seq.txt'), `step ${i}\n`);
    await git(repo, ['add', 'seq.txt']);
    await git(repo, ['commit', '-m', spec.msg], {
      GIT_AUTHOR_NAME: spec.name,
      GIT_AUTHOR_EMAIL: spec.email,
      GIT_COMMITTER_NAME: spec.name,
      GIT_COMMITTER_EMAIL: spec.email,
    });
    hashes.push((await git(repo, ['rev-parse', 'HEAD'])).trim());
  }

  // Normal search without hitting cap
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  // Match multi-line body (case-insensitive)
  const byBody = await (await post(panel, '/api/git/commits', { query: 'secrettoken99' })).json();
  assert.equal(byBody.commits.length, 1);
  assert.equal(byBody.commits[0].subject, 'Beta feature');
  assert.equal(byBody.searchTruncated, false);

  // Match author name
  const byAuthor = await (await post(panel, '/api/git/commits', { query: 'ALICE CHEN' })).json();
  assert.deepEqual(byAuthor.commits.map((c) => c.subject), ['Delta polish', 'Alpha setup']);
  assert.equal(byAuthor.searchTruncated, false);

  // Match author email
  const byEmail = await (await post(panel, '/api/git/commits', { query: 'special.io' })).json();
  assert.equal(byEmail.commits.length, 1);
  assert.equal(byEmail.commits[0].subject, 'Gamma refactor');

  // Match 40-char hash prefix
  const targetPrefix = hashes[2].slice(0, 9).toUpperCase();
  const byHash = await (await post(panel, '/api/git/commits', { query: targetPrefix })).json();
  assert.equal(byHash.commits.length, 1);
  assert.equal(byHash.commits[0].hash, hashes[2]);

  // Scan cap truncation test (injectable historyMaxScan = 4; Alpha setup is 8th newest -> beyond cap)
  const cappedPanel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    gitOptions: { historyMaxScan: 4 },
  });
  t.after(() => cappedPanel.close());
  await post(cappedPanel, '/api/select-root', { root: repo });

  const truncated = await (await post(cappedPanel, '/api/git/commits', { query: 'secrettoken99' })).json();
  assert.equal(truncated.commits.length, 0);
  assert.equal(truncated.searchTruncated, true);
  assert.equal(truncated.scannedCount, 4);
  assert.equal(truncated.hasMore, false);
});

test('POST /api/git/commit enforces 500-file cap with filesTruncated and totalFileCount', async (t) => {
  const repo = await initEmptyRepo(t);
  const lines = [
    'commit refs/heads/main\n',
    'mark :1\n',
    'author Bulk <bulk@example.com> 1760000000 +0000\n',
    'committer Bulk <bulk@example.com> 1760000000 +0000\n',
    'data 11\nBulk commit\n',
  ];
  for (let i = 1; i <= 505; i += 1) {
    const filePath = `files/f-${String(i).padStart(4, '0')}.txt`;
    lines.push(`M 100644 inline ${filePath}\n`, 'data 2\nx\n');
  }
  await gitFastImport(repo, lines.join(''));
  await git(repo, ['reset', '--hard', 'main']);
  const headHash = (await git(repo, ['rev-parse', 'HEAD'])).trim();

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const detailRes = await post(panel, '/api/git/commit', { hash: headHash });
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.files.length, 500);
  assert.equal(detail.filesTruncated, true);
  assert.equal(detail.totalFileCount, 505);
});

test('POST /api/git/commits returns empty list without error on unborn repository', async (t) => {
  const repo = await initEmptyRepo(t);
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const res = await post(panel, '/api/git/commits', {});
  assert.equal(res.status, 200);
  const payload = await res.json();
  assert.deepEqual(payload.commits, []);
  assert.equal(payload.hasMore, false);
  assert.equal(payload.searchTruncated, false);
  assert.equal(payload.scannedCount, 0);
});

test('subdir scopePrefix filters history commits, strips prefixes, and normalizes cross-subdir renames without leaking sibling paths', async (t) => {
  const repo = await initEmptyRepo(t);
  const appDir = path.join(repo, 'packages', 'app');
  const otherDir = path.join(repo, 'packages', 'other');
  await mkdir(appDir, { recursive: true });
  await mkdir(otherDir, { recursive: true });

  // Commit 1: both subdirs
  await writeFile(path.join(appDir, 'index.js'), 'export const a = 1;\n');
  await writeFile(path.join(appDir, 'leaving.txt'), 'will move out of app\nline 2\n');
  await writeFile(path.join(otherDir, 'secret.txt'), 'secret content\nline 2\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Commit 1 both']);
  const c1 = (await git(repo, ['rev-parse', 'HEAD'])).trim();

  // Commit 2: sibling-only (must NOT appear in app subdir history)
  await writeFile(path.join(otherDir, 'only-other.txt'), 'sibling only\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Commit 2 sibling only']);

  // Commit 3: cross-subdir rename IN (other/secret.txt -> app/imported.txt) & OUT (app/leaving.txt -> other/left.txt)
  await git(repo, ['mv', 'packages/other/secret.txt', 'packages/app/imported.txt']);
  await git(repo, ['mv', 'packages/app/leaving.txt', 'packages/other/left.txt']);
  await git(repo, ['commit', '-m', 'Commit 3 cross-subdir moves']);
  const c3 = (await git(repo, ['rev-parse', 'HEAD'])).trim();

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: appDir });

  // listGitCommits omits sibling-only Commit 2
  const commitsRes = await post(panel, '/api/git/commits', {});
  assert.equal(commitsRes.status, 200);
  const commitsPayload = await commitsRes.json();
  assert.deepEqual(
    commitsPayload.commits.map((c) => c.subject),
    ['Commit 3 cross-subdir moves', 'Commit 1 both'],
  );

  // Commit 1 detail strips packages/app/ and hides packages/other/secret.txt
  const c1Detail = await (await post(panel, '/api/git/commit', { hash: c1 })).json();
  assert.deepEqual(c1Detail.files.map((f) => f.path).sort(), ['index.js', 'leaving.txt']);

  // Commit 3 detail normalizes cross-subdir renames to A / D and drops out-of-scope oldPath
  const c3Detail = await (await post(panel, '/api/git/commit', { hash: c3 })).json();
  const imported = c3Detail.files.find((f) => f.path === 'imported.txt');
  const leaving = c3Detail.files.find((f) => f.path === 'leaving.txt');
  assert.ok(imported);
  assert.equal(imported.status, 'A');
  assert.equal(imported.oldPath, null);
  assert.ok(leaving);
  assert.equal(leaving.status, 'D');
  assert.equal(leaving.oldPath, null);
  assert.equal(JSON.stringify(c3Detail).includes('packages/other'), false, '不得泄露兄弟目录路径');

  // Commit 3 diff for imported.txt works and never leaks sibling path
  const importedDiff = await (await post(panel, '/api/git/commit-diff', { hash: c3, path: 'imported.txt' })).json();
  assert.equal(importedDiff.kind, 'diff');
  assert.equal(importedDiff.oldPath, null);
  assert.match(importedDiff.content, /\+secret content/);
});

test('history endpoints return 409 WORKTREE_UNAVAILABLE when observed linked worktree disappears', async (t) => {
  const repo = await initEmptyRepo(t);
  await writeFile(path.join(repo, 'app.txt'), 'v1\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Init']);
  const headHash = (await git(repo, ['rev-parse', 'HEAD'])).trim();

  const wtParent = await createTempDir(t, 'matt-git-hist-wt-');
  const linkedDir = path.join(wtParent, 'linked-wt');
  await git(repo, ['worktree', 'add', '-b', 'wt-branch', linkedDir]);

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root: repo });

  const statusPayload = await (await post(panel, '/api/git/status', {})).json();
  const linkedWt = statusPayload.worktrees.find((w) => !w.isCurrent);
  assert.ok(linkedWt);

  // Delete the linked worktree directory so it becomes unavailable
  await rm(linkedDir, { recursive: true, force: true });

  for (const [endpoint, body] of [
    ['/api/git/commits', { worktreeId: linkedWt.id }],
    ['/api/git/commit', { worktreeId: linkedWt.id, hash: headHash }],
    ['/api/git/commit-diff', { worktreeId: linkedWt.id, hash: headHash, path: 'app.txt' }],
  ]) {
    const res = await post(panel, endpoint, body);
    assert.equal(res.status, 409, `${endpoint} should return 409`);
    const payload = await res.json();
    assert.equal(payload.code, 'WORKTREE_UNAVAILABLE', `${endpoint} should report WORKTREE_UNAVAILABLE`);
  }
});

test('MCP Apps exposes panel_git_commits, panel_git_commit, and panel_git_commit_diff as app-only tools and serves real history', async (t) => {
  const repo = await initEmptyRepo(t);
  await writeFile(path.join(repo, 'notes.txt'), 'first line\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'First MCP commit']);
  await writeFile(path.join(repo, 'notes.txt'), 'first line\nsecond line\n');
  await git(repo, ['add', '.']);
  await git(repo, ['commit', '-m', 'Second MCP commit']);

  const session = createMcpSession({
    root: repo,
    dataDirectory: suiteDataDirectory,
    enableUi: true,
  });
  t.after(() => session.dispose());

  await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      capabilities: {
        extensions: {
          'io.modelcontextprotocol/ui': {
            mimeTypes: ['text/html;profile=mcp-app'],
          },
        },
      },
    },
  });

  const listRes = await session.dispatchMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const tools = listRes.result.tools;
  for (const name of ['panel_git_commits', 'panel_git_commit', 'panel_git_commit_diff']) {
    const tool = tools.find((item) => item.name === name);
    assert.ok(tool, `Missing MCP tool ${name}`);
    assert.deepEqual(tool._meta?.ui?.visibility, ['app'], `${name} must be app-only`);
  }
  assert.equal(tools.some((item) => item.name === 'panel_git_open_file'), false);

  const instanceId = 'mcp-hist-inst-1';
  await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'panel_select_root', arguments: { instanceId, root: repo } },
  });

  const commitsCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'panel_git_commits', arguments: { instanceId, limit: 10, skip: 0 } },
  });
  assert.equal(commitsCall.result.isError, false);
  const commitsData = commitsCall.result.structuredContent;
  assert.equal(commitsData.commits.length, 2);
  const latestHash = commitsData.commits[0].hash;

  const detailCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'panel_git_commit', arguments: { instanceId, hash: latestHash } },
  });
  assert.equal(detailCall.result.isError, false);
  assert.equal(detailCall.result.structuredContent.files[0].path, 'notes.txt');

  const diffCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'panel_git_commit_diff', arguments: { instanceId, hash: latestHash, path: 'notes.txt' } },
  });
  assert.equal(diffCall.result.isError, false);
  assert.equal(diffCall.result.structuredContent.kind, 'diff');
  assert.match(diffCall.result.structuredContent.content, /\+second line/);
});
