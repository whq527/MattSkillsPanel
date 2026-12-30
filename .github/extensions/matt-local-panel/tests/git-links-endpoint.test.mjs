import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { promisify } from 'node:util';
import { createMcpSession } from '../mcp-server.mjs';
import { createPanelServer } from '../server.mjs';

const execFileAsync = promisify(execFile);

const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-git-links-suite-data-'));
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

async function gitWithInput(cwd, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-c', 'core.fsmonitor=false', ...args], {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(`git ${args.join(' ')} failed (${code}): ${stderr}`));
    });
    child.stdin.end(input);
  });
}

// 写入两个真实的 commit 对象（不挂到任何分支），让同一个 7 位短 SHA 对应两个提交。
// 只计算并写入对象，不替换任何 Git 解析逻辑；git rev-parse --disambiguate 会从对象库中真实列出它们。
async function craftAmbiguousCommits(repo, parentHash) {
  const blobHash = (await gitWithInput(repo, ['hash-object', '-w', '--stdin'], 'crafted ambiguous file\n')).trim();
  const treeHash = (await gitWithInput(repo, ['mktree'], `100644 blob ${blobHash}\tcrafted.txt\n`)).trim();
  const seen = new Map();
  const baseTimestamp = 1_767_225_600;
  for (let index = 0; index < 300_000; index += 1) {
    const timestamp = baseTimestamp + index;
    const message = `crafted ambiguous commit ${index}`;
    const content = [
      `tree ${treeHash}`,
      `parent ${parentHash}`,
      `author Crafted Author <crafted@example.com> ${timestamp} +0000`,
      `committer Crafted Author <crafted@example.com> ${timestamp} +0000`,
      '',
      message,
      '',
    ].join('\n');
    const bytes = Buffer.from(content, 'utf8');
    const hash = createHash('sha1').update(`commit ${bytes.length}\0`).update(bytes).digest('hex');
    const prefix = hash.slice(0, 7);
    const previous = seen.get(prefix);
    if (previous) {
      await gitWithInput(repo, ['hash-object', '-t', 'commit', '-w', '--stdin'], previous.content);
      await gitWithInput(repo, ['hash-object', '-t', 'commit', '-w', '--stdin'], content);
      assert.equal((await git(repo, ['cat-file', '-t', previous.hash])).trim(), 'commit');
      assert.equal((await git(repo, ['cat-file', '-t', hash])).trim(), 'commit');
      return {
        short: prefix,
        older: { hash: previous.hash, subject: previous.subject },
        newer: { hash, subject: message },
      };
    }
    seen.set(prefix, { hash, content, subject: message });
  }
  throw new Error('未能构造 7 位短 SHA 相同的两个提交');
}

// 通过 git fast-import 写入真实提交历史：每个提交都真实改变工作树文件，
// 所有对象与引用都来自真实 Git，而不是伪造 `git log` 输出。
async function importBulkCommits(repo, count) {
  const chunks = [];
  const baseTime = 1_767_225_600;
  for (let index = 1; index <= count; index += 1) {
    const content = `line ${index}\n`;
    chunks.push(`blob\nmark :${index}\ndata ${Buffer.byteLength(content, 'utf8')}\n${content}`);
    const message = index === 1
      ? 'feat: alpha#01 oldest outside window'
      : index === 2
        ? 'feat: alpha#01 newest boundary in window'
        : `chore: bulk commit ${index}`;
    const messageBytes = Buffer.byteLength(`${message}\n`, 'utf8');
    chunks.push(`commit refs/heads/main\nmark :${10_000 + index}\n`
      + `author Default Author <default@example.com> ${baseTime + index} +0000\n`
      + `committer Default Author <default@example.com> ${baseTime + index} +0000\n`
      + `data ${messageBytes}\n${message}\n`);
    if (index > 1) chunks.push(`from :${10_000 + index - 1}\n`);
    chunks.push(`M 100644 :${index} work.txt\n\n`);
  }
  await gitWithInput(repo, ['fast-import', '--quiet'], chunks.join(''));
  await git(repo, ['checkout', '-f', 'main']);
  const hashes = (await git(repo, ['rev-list', '--reverse', 'main'])).trim().split(/\r?\n/);
  assert.equal(hashes.length, count);
  return hashes;
}

// 最高允许入口（createPanelServer 的 gitRunner 选项）的替身：除 `git log` 外全部转交真实 git。
// 用于触发难以稳定构造的历史读取失败，不替换任何 Git 解析逻辑。
function createRealGitRunner() {
  return ({ args, cwd, env }) => new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => err.push(chunk));
    child.once('error', reject);
    child.once('close', (code) => resolve({
      exitCode: typeof code === 'number' ? code : 1,
      stdoutBuffer: Buffer.concat(out),
      stderr: Buffer.concat(err).toString('utf8'),
    }));
  });
}

async function createTempDir(t, prefix = 'matt-git-links-') {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function initRepo(t, branch = 'main') {
  const dir = await createTempDir(t, 'matt-git-links-repo-');
  await git(dir, ['init', '-b', branch]);
  await git(dir, ['config', 'user.name', 'Default Author']);
  await git(dir, ['config', 'user.email', 'default@example.com']);
  await git(dir, ['config', 'core.autocrlf', 'false']);
  return dir;
}

async function commitFile(repo, relPath, content, message, extraEnv = {}) {
  const absolute = path.join(repo, ...relPath.split('/'));
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, content, 'utf8');
  await git(repo, ['add', '--', relPath]);
  await git(repo, ['commit', '-m', message], extraEnv);
  return (await git(repo, ['rev-parse', 'HEAD'])).trim();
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

async function postJson(panel, endpoint, body = {}, headers = {}) {
  const response = await post(panel, endpoint, body, headers);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 保留原始文本 */ }
  return { status: response.status, json, text };
}

function ticketMarkdown({ title, type = 'task', status = 'ready-for-agent', body = '', comments = null }) {
  const lines = [`# ${title}`, '', `Type: ${type}`, `Status: ${status}`, 'Blocked by: —', ''];
  if (body) lines.push(body, '');
  if (comments) {
    lines.push('## Comments', '');
    for (const comment of comments) {
      lines.push(`### ${comment.author} — ${comment.timestamp}`, '', comment.text, '');
    }
  }
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}

async function putTicket(root, feature, fileName, options) {
  const dir = path.join(root, '.scratch', feature, 'issues');
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, fileName);
  await writeFile(filePath, ticketMarkdown(options), 'utf8');
  return `.scratch/${feature}/issues/${fileName}`;
}

async function putParent(root, feature, kind = 'spec') {
  const dir = path.join(root, '.scratch', feature);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${kind}.md`), `# ${feature} ${kind}\n\nStatus: open\n`, 'utf8');
}

async function openPanel(t, workspaceRoot, options = {}) {
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory, ...options });
  t.after(() => panel.close());
  const selected = await postJson(panel, '/api/select-root', { root: workspaceRoot });
  assert.equal(selected.status, 200, selected.text);
  return panel;
}

async function commitLinks(panel, body) {
  const { status, json, text } = await postJson(panel, '/api/git/commit-links', body);
  assert.equal(status, 200, text);
  return json;
}

async function ticketLinks(panel, body) {
  const { status, json, text } = await postJson(panel, '/api/git/ticket-links', body);
  assert.equal(status, 200, text);
  return json;
}

test('POST /api/git/commit-links resolves feature#NN by feature directory and integer number regardless of leading zeros', async (t) => {
  const workspace = await initRepo(t);
  await putParent(workspace, 'alpha');
  await putParent(workspace, 'beta');
  const alphaTicket = await putTicket(workspace, 'alpha', '07-old-name.md', {
    title: '7: Old alpha title',
    body: 'Alpha ticket body.',
  });
  await putTicket(workspace, 'beta', '07-other.md', {
    title: '7: Beta title with the same number',
    body: 'Beta ticket body.',
  });
  const commitHash = await commitFile(workspace, 'work.txt', 'one\n', 'chore: ship alpha#007 change\n');

  const panel = await openPanel(t, workspace);
  const result = await commitLinks(panel, { hash: commitHash });

  assert.equal(result.direction, 'commit-to-tickets');
  assert.equal(result.status, 'found');
  assert.equal(result.complete, true);
  assert.equal(result.targets.length, 1);
  const target = result.targets[0];
  assert.equal(target.kind, 'ticket');
  assert.equal(target.id, `ticket:${alphaTicket}`);
  assert.equal(target.relativePath, alphaTicket);
  assert.equal(target.featureName, 'alpha');
  assert.equal(target.ticketNumber, '07');
  assert.equal(target.title, 'Old alpha title');
  assert.equal(target.ambiguous, false);
  assert.ok(Array.isArray(target.sortKey));
  assert.equal(target.sources.length, 1);
  const source = target.sources[0];
  assert.equal(source.sourceSide, 'commit');
  assert.equal(source.origin, 'direct');
  assert.equal(source.referenceType, 'feature-ticket');
  assert.equal(source.reference, 'alpha#007');
  assert.equal(source.location.field, 'subject');
  assert.equal(source.location.line, 1);
  assert.match(source.context, /chore: ship alpha#007 change/);
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.unresolved, []);
  assert.equal(result.source.hash, commitHash);

  // Rename the file and change its title in the same directory + number: still resolvable.
  await rm(path.join(workspace, alphaTicket));
  const renamedTicket = await putTicket(workspace, 'alpha', '07-renamed.md', {
    title: '7: Totally new title',
    body: 'Alpha ticket body.',
  });
  assert.equal((await postJson(panel, '/api/refresh', {})).status, 200);
  const afterRename = await commitLinks(panel, { hash: commitHash });
  assert.equal(afterRename.targets.length, 1);
  assert.equal(afterRename.targets[0].id, `ticket:${renamedTicket}`);
  assert.equal(afterRename.targets[0].title, 'Totally new title');
});

test('POST /api/git/commit-links resolves a standalone #NN only when the whole project has exactly one ticket with that number', async (t) => {
  const workspace = await initRepo(t);
  await putParent(workspace, 'alpha');
  await putParent(workspace, 'beta');
  const uniqueTicket = await putTicket(workspace, 'alpha', '05-unique.md', {
    title: '5: Unique across project',
  });
  const commitHash = await commitFile(workspace, 'work.txt', 'one\n', 'fix: follow-up (#005)\n');

  const panel = await openPanel(t, workspace);
  const result = await commitLinks(panel, { hash: commitHash });
  assert.equal(result.status, 'found');
  assert.equal(result.targets.length, 1);
  assert.equal(result.targets[0].id, `ticket:${uniqueTicket}`);
  assert.equal(result.targets[0].sources[0].referenceType, 'bare-ticket');
  assert.equal(result.targets[0].sources[0].reference, '#005');
});

test('commit-links lists all same-number tickets as ambiguity candidates last, and reports cross-repo or missing references without guessing', async (t) => {
  const workspace = await initRepo(t);
  for (const feature of ['alpha', 'beta', 'gamma']) await putParent(workspace, feature);
  const alphaA = await putTicket(workspace, 'alpha', '07-a.md', { title: '7: Alpha A' });
  const alphaB = await putTicket(workspace, 'alpha', '07-b.md', { title: '7: Alpha B' });
  const betaC = await putTicket(workspace, 'beta', '07-c.md', { title: '7: Beta C' });
  const gammaTicket = await putTicket(workspace, 'gamma', '03-a.md', { title: '3: Gamma only' });
  const commitHash = await commitFile(
    workspace,
    'work.txt',
    'one\n',
    'feat: gamma#03 plus (#07) and alpha#07 and other/repo#07 and alpha#99\n',
  );

  const panel = await openPanel(t, workspace);
  const result = await commitLinks(panel, { hash: commitHash });

  assert.equal(result.status, 'found');
  assert.equal(result.complete, true);
  assert.deepEqual(result.targets.map((target) => target.id), [`ticket:${gammaTicket}`]);
  assert.deepEqual(
    result.candidates.map((target) => target.id),
    [`ticket:${alphaA}`, `ticket:${alphaB}`, `ticket:${betaC}`],
  );
  assert.ok(result.targets.every((target) => target.ambiguous === false));
  assert.ok(result.candidates.every((target) => target.ambiguous === true));
  assert.ok(result.candidates.every((target) => target.ambiguity?.code && target.ambiguity?.message));
  assert.ok(result.candidates.every((target) => target.sortKey[0] === 1));
  assert.ok(result.targets.every((target) => target.sortKey[0] === 0));

  // Bare (#07) hit all three tickets; alpha#07 added another source to the two alpha tickets only.
  const byId = new Map(result.candidates.map((target) => [target.id, target]));
  assert.equal(byId.get(`ticket:${alphaA}`).sources.length, 2);
  assert.equal(byId.get(`ticket:${alphaB}`).sources.length, 2);
  assert.equal(byId.get(`ticket:${betaC}`).sources.length, 1);
  assert.deepEqual(
    byId.get(`ticket:${alphaA}`).sources.map((source) => source.reference),
    ['#07', 'alpha#07'],
  );
  assert.equal(byId.get(`ticket:${alphaA}`).ambiguity.code, 'multiple-tickets-same-number');

  // Cross-repo reference never falls back to its trailing #07; missing alpha#99 is reported separately.
  const refs = new Map(result.unresolved.map((item) => [item.reference, item]));
  assert.equal(result.unresolved.length, 2);
  assert.equal(refs.get('other/repo#07').reason.code, 'out-of-local-scope');
  assert.equal(refs.get('alpha#99').reason.code, 'ticket-not-found');
  assert.equal(refs.get('alpha#99').referenceType, 'feature-ticket');
  assert.equal(result.candidates.some((target) => target.sources.some((source) => source.reference === 'other/repo#07')), false);

  // An alpha#07-only commit yields only the two alpha tickets as candidates.
  const alphaOnlyHash = await commitFile(workspace, 'work.txt', 'two\n', 'fix: alpha#07 only\n');
  const alphaOnly = await commitLinks(panel, { hash: alphaOnlyHash });
  assert.deepEqual(alphaOnly.targets, []);
  assert.deepEqual(
    alphaOnly.candidates.map((target) => target.id),
    [`ticket:${alphaA}`, `ticket:${alphaB}`],
  );
  assert.equal(alphaOnly.candidates[0].ambiguity.code, 'multiple-feature-tickets-same-number');
  assert.equal(alphaOnly.status, 'found');
});

test('commit-links orders definite targets by first appearance, merges repeated references with all locations, and parses subject/body/trailer', async (t) => {
  const workspace = await initRepo(t);
  for (const feature of ['alpha', 'beta', 'gamma']) await putParent(workspace, feature);
  const alphaOne = await putTicket(workspace, 'alpha', '01-a.md', { title: '1: Alpha one' });
  const alphaTwo = await putTicket(workspace, 'alpha', '02-a.md', { title: '2: Alpha two' });
  await putTicket(workspace, 'beta', '01-b.md', { title: '1: Beta one' });
  const gammaThree = await putTicket(workspace, 'gamma', '03-a.md', { title: '3: Gamma three' });
  const commitHash = await commitFile(
    workspace,
    'work.txt',
    'one\n',
    'feat: alpha#02 and #03 alpha#2\n\nBody mentions alpha#02 again and alpha#99.\n\nRefs: gamma#03\n',
  );

  const panel = await openPanel(t, workspace);
  const result = await commitLinks(panel, { hash: commitHash });
  assert.equal(result.status, 'found');
  assert.deepEqual(result.targets.map((target) => target.id), [`ticket:${alphaTwo}`, `ticket:${gammaThree}`]);
  assert.equal(result.targets[0].id !== `ticket:${alphaOne}`, true);
  assert.equal(result.targets[0].sources.length, 3);
  assert.deepEqual(result.targets[0].sources.map((source) => source.reference), ['alpha#02', 'alpha#2', 'alpha#02']);
  assert.deepEqual(
    result.targets[0].sources.map((source) => [source.location.field, source.location.line]),
    [['subject', 1], ['subject', 1], ['body', 3]],
  );
  assert.equal(result.targets[1].sources.length, 2);
  assert.deepEqual(result.targets[1].sources.map((source) => source.reference), ['#03', 'gamma#03']);
  assert.deepEqual(
    result.targets[1].sources.map((source) => [source.location.field, source.location.line]),
    [['subject', 1], ['trailer', 5]],
  );
  assert.ok(result.targets[0].sortKey[0] === 0 && result.targets[0].sortKey[2] === 0);
  assert.ok(result.targets[1].sortKey[2] === 1);
  assert.equal(result.unresolved.length, 1);
  assert.equal(result.unresolved[0].reference, 'alpha#99');
  assert.equal(result.unresolved[0].reason.code, 'ticket-not-found');
  assert.equal(result.unresolved[0].location.field, 'body');
});

test('commit-links merges an ambiguous ticket reference into the definite target without dropping its source', async (t) => {
  const workspace = await initRepo(t);
  await putParent(workspace, 'alpha');
  await putParent(workspace, 'beta');
  const alphaTicket = await putTicket(workspace, 'alpha', '01-a.md', { title: '1: Alpha' });
  const betaTicket = await putTicket(workspace, 'beta', '01-b.md', { title: '1: Beta' });
  const commitHash = await commitFile(workspace, 'work.txt', 'one\n', 'feat: alpha#01 and #01\n');

  const panel = await openPanel(t, workspace);
  const result = await commitLinks(panel, { hash: commitHash });
  assert.equal(result.status, 'found');
  assert.equal(result.complete, true);
  assert.deepEqual(result.targets.map((target) => target.id), [`ticket:${alphaTicket}`]);
  assert.equal(result.targets[0].ambiguous, false);
  assert.deepEqual(result.targets[0].sources.map((source) => source.reference), ['alpha#01', '#01']);
  assert.deepEqual(result.targets[0].sources.map((source) => source.location.field), ['subject', 'subject']);
  assert.deepEqual(result.candidates.map((target) => target.id), [`ticket:${betaTicket}`]);
  assert.equal(result.candidates[0].ambiguity.code, 'multiple-tickets-same-number');
  assert.deepEqual(result.candidates[0].sources.map((source) => source.reference), ['#01']);
});

test('commit-links reports a moved or missing ticket as an invalid original reference, and a reference-free commit as complete none', async (t) => {
  const workspace = await initRepo(t);
  await putParent(workspace, 'alpha');
  await putParent(workspace, 'beta');
  const oldTicketPath = await putTicket(workspace, 'alpha', '02-old.md', { title: '2: Old place' });
  const oldRefCommit = await commitFile(workspace, 'work.txt', 'one\n', 'feat: alpha#02 from old place\n');

  const panel = await openPanel(t, workspace);
  assert.deepEqual((await commitLinks(panel, { hash: oldRefCommit })).targets.map((target) => target.id), [`ticket:${oldTicketPath}`]);

  // Move the ticket into beta and remove it from alpha. The original alpha#02 reference must not follow it.
  await rm(path.join(workspace, oldTicketPath));
  const movedTicket = await putTicket(workspace, 'beta', '02-moved.md', { title: '2: New place' });
  assert.equal((await postJson(panel, '/api/refresh', {})).status, 200);

  const moved = await commitLinks(panel, { hash: oldRefCommit });
  assert.equal(moved.status, 'failed');
  assert.equal(moved.complete, true);
  assert.deepEqual(moved.targets, []);
  assert.deepEqual(moved.candidates, []);
  assert.equal(moved.unresolved.length, 1);
  assert.equal(moved.unresolved[0].reason.code, 'ticket-not-found');
  assert.equal(moved.targets.some((target) => target.id === `ticket:${movedTicket}`), false);

  // A reference naming the new directory does resolve to the moved ticket.
  const newRefCommit = await commitFile(workspace, 'work.txt', 'two\n', 'feat: beta#02 from new place\n');
  const newRef = await commitLinks(panel, { hash: newRefCommit });
  assert.deepEqual(newRef.targets.map((target) => target.id), [`ticket:${movedTicket}`]);

  // A commit with no ticket references is the only case that may be reported as complete none.
  const plainCommit = await commitFile(workspace, 'work.txt', 'three\n', 'chore: no ticket reference here\n');
  const plain = await commitLinks(panel, { hash: plainCommit });
  assert.equal(plain.status, 'none');
  assert.equal(plain.complete, true);
  assert.deepEqual(plain.targets, []);
  assert.deepEqual(plain.candidates, []);
  assert.deepEqual(plain.unresolved, []);
  assert.deepEqual(plain.reasons, []);
});

test('commit-links reverse lookup scans all cached ticket bodies and comments, includes completed tickets, merges SHA sources, and sorts reverse targets after forward targets', async (t) => {
  const workspace = await initRepo(t);
  for (const feature of ['alpha', 'beta', 'gamma', 'zeta']) await putParent(workspace, feature);
  // A first commit to have a distinct unrelated SHA.
  const unrelatedCommit = await commitFile(workspace, 'work.txt', 'zero\n', 'chore: unrelated baseline\n');
  const mixedCommit = await commitFile(workspace, 'work.txt', 'one\n', 'chore: referenced by tests zeta#01\n');
  assert.notEqual(unrelatedCommit, mixedCommit);

  const alphaTicket = await putTicket(workspace, 'alpha', '01-a.md', {
    title: '1: Alpha references mixed',
    body: `Reviewed baseline \`${mixedCommit.slice(0, 7).toUpperCase()}\` and unrelated ${unrelatedCommit.slice(0, 8)}.`,
    comments: [{
      author: 'Alice',
      timestamp: '2026-01-01T00:00:00.000Z',
      text: `Full sha ${mixedCommit.toUpperCase()} confirmed here.`,
    }],
  });
  const betaTicket = await putTicket(workspace, 'beta', '02-b.md', {
    title: '2: Completed beta references mixed',
    status: 'resolved',
    body: `Completed ticket references ${mixedCommit}.`,
  });
  const gammaTicket = await putTicket(workspace, 'gamma', '01-c.md', {
    title: '1: Gamma references another commit only',
    body: `Only ${unrelatedCommit} is relevant here.`,
  });
  const zetaTicket = await putTicket(workspace, 'zeta', '01-z.md', {
    title: '1: Zeta is the forward hit',
    body: `Unrelated body ${unrelatedCommit}.`,
  });

  const panel = await openPanel(t, workspace);
  const result = await commitLinks(panel, { hash: mixedCommit });
  assert.equal(result.status, 'found');
  assert.equal(result.complete, true);
  assert.deepEqual(
    result.targets.map((target) => target.id),
    [`ticket:${zetaTicket}`, `ticket:${alphaTicket}`, `ticket:${betaTicket}`],
  );
  assert.equal(result.targets.some((target) => target.id === `ticket:${gammaTicket}`), false);

  const forward = result.targets[0];
  assert.equal(forward.sources.length, 1);
  assert.equal(forward.sources[0].sourceSide, 'commit');
  assert.equal(forward.sources[0].origin, 'direct');

  const alpha = result.targets[1];
  assert.equal(alpha.sources.length, 2);
  assert.deepEqual(alpha.sources.map((source) => [source.sourceSide, source.origin, source.referenceType]), [
    ['ticket', 'reverse', 'commit-sha'],
    ['ticket', 'reverse', 'commit-sha'],
  ]);
  assert.deepEqual(alpha.sources.map((source) => source.reference), [
    mixedCommit.slice(0, 7).toUpperCase(),
    mixedCommit.toUpperCase(),
  ]);
  assert.equal(alpha.sources[0].location.field, 'ticket-body');
  assert.equal(alpha.sources[0].location.line, 7);
  assert.match(alpha.sources[0].context, /Reviewed baseline/);
  assert.equal(alpha.sources[1].location.field, 'ticket-comment');
  assert.equal(alpha.sources[1].location.commentIndex, 1);
  assert.equal(alpha.sources[1].location.author, 'Alice');
  assert.equal(alpha.sources[1].location.timestamp, '2026-01-01T00:00:00.000Z');
  assert.equal(alpha.sources[1].location.line, 13);
  assert.match(alpha.sources[1].context, /Full sha/);
  assert.equal(alpha.sortKey[0], 0);
  assert.equal(alpha.sortKey[1], 1);
  assert.deepEqual(alpha.sortKey.slice(2), ['alpha', 1, alphaTicket]);

  const beta = result.targets[2];
  assert.equal(beta.status, 'resolved');
  assert.equal(beta.sources.length, 1);
  assert.equal(beta.sources[0].location.field, 'ticket-body');
  assert.equal(beta.sources[0].location.line, 7);
  assert.deepEqual(beta.sortKey.slice(2), ['beta', 2, betaTicket]);
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.unresolved, []);
});

test('commit-links marks results incomplete when a ticket is unreadable and never reports none in that case', async (t) => {
  const workspace = await initRepo(t);
  await putParent(workspace, 'alpha');
  await putParent(workspace, 'beta');
  await putTicket(workspace, 'alpha', '01-ok.md', { title: '1: Readable ticket' });
  // A directory where a Markdown ticket file is expected is a real unreadable ticket fixture.
  await mkdir(path.join(workspace, '.scratch', 'beta', 'issues', '02-broken.md'), { recursive: true });
  const plainCommit = await commitFile(workspace, 'work.txt', 'one\n', 'chore: plain commit with no references\n');
  const refCommit = await commitFile(workspace, 'work.txt', 'two\n', 'feat: alpha#01\n');

  const panel = await openPanel(t, workspace);
  const plain = await commitLinks(panel, { hash: plainCommit });
  assert.equal(plain.status, 'partial');
  assert.equal(plain.complete, false);
  assert.deepEqual(plain.targets, []);
  assert.deepEqual(plain.candidates, []);
  assert.deepEqual(plain.unresolved, []);
  const unreadable = plain.reasons.find((reason) => reason.code === 'ticket-unreadable');
  assert.ok(unreadable);
  assert.equal(unreadable.relativePath, '.scratch/beta/issues/02-broken.md');
  assert.match(unreadable.message, /不可读/);

  const found = await commitLinks(panel, { hash: refCommit });
  assert.equal(found.status, 'partial');
  assert.equal(found.complete, false);
  assert.deepEqual(found.targets.map((target) => target.id), ['ticket:.scratch/alpha/issues/01-ok.md']);
  assert.ok(found.reasons.some((reason) => reason.code === 'ticket-unreadable'));
});

test('POST /api/git/ticket-links resolves direct SHAs from body and comments and reverse-scans HEAD history in newest-first order', async (t) => {
  const workspace = await initRepo(t);
  await putParent(workspace, 'alpha');
  await putParent(workspace, 'beta');
  await putTicket(workspace, 'beta', '02-other.md', { title: '2: Other ticket' });
  const date = (second) => `2026-01-01T00:00:0${second}Z`;
  const c1 = await commitFile(workspace, 'work.txt', '1\n', 'chore: oldest alpha#01 reference\n', { GIT_AUTHOR_DATE: date(1), GIT_COMMITTER_DATE: date(1) });
  await commitFile(workspace, 'work.txt', '2\n', 'chore: no references in this middle commit\n', { GIT_AUTHOR_DATE: date(2), GIT_COMMITTER_DATE: date(2) });
  const c5 = await commitFile(workspace, 'work.txt', '3\n', 'fix: follow-up (#01)\n', { GIT_AUTHOR_DATE: date(3), GIT_COMMITTER_DATE: date(3) });
  const c4 = await commitFile(workspace, 'work.txt', '4\n', 'perf: direct sha target\n', { GIT_AUTHOR_DATE: date(4), GIT_COMMITTER_DATE: date(4) });
  const c3 = await commitFile(workspace, 'work.txt', '5\n', 'feat: mentions alpha#01 newest\n', { GIT_AUTHOR_DATE: date(5), GIT_COMMITTER_DATE: date(5) });

  const ticketPath = await putTicket(workspace, 'alpha', '01-a.md', {
    title: '1: Alpha links commits',
    body: `Baseline ${c4} recorded here.`,
    comments: [
      {
        author: 'Alice',
        timestamp: '2026-01-02T00:00:00.000Z',
        text: `Short ${c4.slice(0, 7).toUpperCase()} repeat full ${c4}.`,
      },
      { author: 'Bob', timestamp: '2026-01-03T00:00:00.000Z', text: 'Unrelated comment without hashes.' },
    ],
  });

  const panel = await openPanel(t, workspace);
  const result = await ticketLinks(panel, { id: `ticket:${ticketPath}` });
  assert.equal(result.direction, 'ticket-to-commits');
  assert.equal(result.status, 'found');
  assert.equal(result.complete, true);
  assert.deepEqual(result.reasons, []);
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.unresolved, []);
  assert.deepEqual(result.source, {
    kind: 'ticket',
    id: `ticket:${ticketPath}`,
    relativePath: ticketPath,
    featureName: 'alpha',
    ticketNumber: '01',
    title: 'Alpha links commits',
    ticketType: 'task',
    status: 'ready-for-agent',
  });
  assert.equal(typeof result.worktreeId, 'string');
  assert.equal(result.scopePrefix, '');
  assert.deepEqual(result.targets.map((target) => target.hash), [c3, c4, c5, c1]);

  const direct = result.targets.find((target) => target.hash === c4);
  assert.equal(direct.kind, 'commit');
  assert.equal(direct.shortHash, c4.slice(0, 7));
  assert.equal(direct.subject, 'perf: direct sha target');
  assert.equal(direct.authorName, 'Default Author');
  assert.equal(direct.authorEmail, 'default@example.com');
  assert.equal(typeof direct.authoredAt, 'number');
  assert.equal(direct.ambiguous, false);
  assert.ok(Array.isArray(direct.sortKey));
  assert.equal(direct.sources.length, 3);
  assert.deepEqual(direct.sources.map((source) => [source.sourceSide, source.origin, source.referenceType]), [
    ['ticket', 'direct', 'commit-sha'],
    ['ticket', 'direct', 'commit-sha'],
    ['ticket', 'direct', 'commit-sha'],
  ]);
  assert.deepEqual(direct.sources.map((source) => source.reference), [
    c4,
    c4.slice(0, 7).toUpperCase(),
    c4,
  ]);
  assert.deepEqual(
    direct.sources.map((source) => [source.location.field, source.location.commentIndex ?? null]),
    [['ticket-body', null], ['ticket-comment', 1], ['ticket-comment', 1]],
  );
  assert.equal(direct.sources[0].location.line, 7);
  assert.equal(direct.sources[1].location.author, 'Alice');

  const newest = result.targets[0];
  assert.equal(newest.sources.length, 1);
  assert.deepEqual(
    [newest.sources[0].sourceSide, newest.sources[0].origin, newest.sources[0].referenceType, newest.sources[0].reference],
    ['commit', 'reverse', 'feature-ticket', 'alpha#01'],
  );
  assert.equal(newest.sources[0].location.field, 'subject');
  assert.equal(newest.sources[0].location.line, 1);

  const bare = result.targets.find((target) => target.hash === c5);
  assert.deepEqual(bare.sources.map((source) => [source.origin, source.referenceType, source.reference]), [
    ['reverse', 'bare-ticket', '#01'],
  ]);
  assert.equal(result.targets[3].hash, c1);
  assert.equal(result.targets[3].sources[0].location.field, 'subject');

  assert.equal(result.scanned.historyCommits, 5);
  assert.equal(result.scanned.historyScanLimit, 5000);
  assert.equal(result.scanned.historyByteLimit, 4 * 1024 * 1024);
  assert.equal(result.scanned.ticketShaReferences, 3);
});

test('short SHA ambiguity lists every matching real commit as candidates last, while a full 40-char SHA resolves its own target and is never duplicated', async (t) => {
  const workspace = await initRepo(t);
  await putParent(workspace, 'alpha');
  await putParent(workspace, 'beta');
  const base = await commitFile(workspace, 'work.txt', 'base\n', 'chore: base commit\n');
  const { short, older, newer } = await craftAmbiguousCommits(workspace, base);
  // Sanity: real Git itself reports exactly these two commits for the ambiguous short prefix.
  const disambiguated = (await git(workspace, ['rev-parse', `--disambiguate=${short}`])).trim().split(/\r?\n/).sort();
  assert.deepEqual(disambiguated, [older.hash, newer.hash].sort());

  const alphaTicket = await putTicket(workspace, 'alpha', '01-a.md', {
    title: '1: Alpha has both explicit and ambiguous references',
    body: `Short prefix ${short} plus full ${older.hash} in body.`,
    comments: [{
      author: 'Alice',
      timestamp: '2026-01-02T00:00:00.000Z',
      text: `Another full ${newer.hash.toUpperCase()} and repeat ${older.hash}.`,
    }],
  });
  const betaTicket = await putTicket(workspace, 'beta', '02-b.md', {
    title: '2: Beta has only the ambiguous short prefix',
    body: `Only short ${short} here.`,
  });

  const panel = await openPanel(t, workspace);
  const alpha = await ticketLinks(panel, { id: `ticket:${alphaTicket}` });
  assert.equal(alpha.status, 'found');
  assert.equal(alpha.complete, true);
  assert.deepEqual(alpha.targets.map((target) => target.hash), [newer.hash, older.hash]);
  assert.ok(alpha.targets.every((target) => target.ambiguous === false));
  assert.equal(alpha.targets[0].subject, newer.subject);
  assert.equal(alpha.targets[1].subject, older.subject);
  const olderTarget = alpha.targets.find((target) => target.hash === older.hash);
  assert.equal(olderTarget.sources.length, 3);
  assert.deepEqual(olderTarget.sources.map((source) => source.reference), [short, older.hash, older.hash]);
  const newerTarget = alpha.targets.find((target) => target.hash === newer.hash);
  assert.deepEqual(newerTarget.sources.map((source) => source.reference), [short, newer.hash.toUpperCase()]);
  // Both commits are already definite targets: the ambiguous prefix is merged into their sources, not repeated as candidates.
  assert.deepEqual(alpha.candidates, []);
  assert.deepEqual(alpha.unresolved, []);

  const beta = await ticketLinks(panel, { id: `ticket:${betaTicket}` });
  assert.equal(beta.status, 'found');
  assert.equal(beta.complete, true);
  assert.deepEqual(beta.targets, []);
  assert.deepEqual(beta.candidates.map((target) => target.hash), [newer.hash, older.hash]);
  assert.ok(beta.candidates.every((target) => target.ambiguous === true));
  assert.ok(beta.candidates.every((target) => target.ambiguity.code === 'ambiguous-short-sha'));
  assert.ok(beta.candidates.every((target) => target.sortKey[0] === 1));
  assert.deepEqual(beta.candidates[0].sources.map((source) => source.reference), [short]);
  assert.equal(beta.unresolved.length, 0);

  // From the commit side, the full-SHA reference makes alpha a definite target;
  // beta's ambiguous short prefix that happens to include this commit is only a candidate.
  const fromCommit = await commitLinks(panel, { hash: older.hash });
  assert.equal(fromCommit.status, 'found');
  assert.deepEqual(fromCommit.targets.map((target) => target.id), [`ticket:${alphaTicket}`]);
  assert.deepEqual(fromCommit.targets[0].sources.map((source) => source.reference), [short, older.hash, older.hash]);
  assert.deepEqual(fromCommit.candidates.map((target) => target.id), [`ticket:${betaTicket}`]);
  assert.equal(fromCommit.candidates[0].ambiguity.code, 'ambiguous-short-sha');

  // A full 40-char SHA of a commit whose short prefix is ambiguous resolves uniquely.
  const newerTicket = await putTicket(workspace, 'alpha', '03-newer.md', {
    title: '3: Full SHA only',
    body: `Exact ${newer.hash}.`,
  });
  assert.equal((await postJson(panel, '/api/refresh', {})).status, 200);
  const exact = await ticketLinks(panel, { id: `ticket:${newerTicket}` });
  assert.deepEqual(exact.targets.map((target) => target.hash), [newer.hash]);
  assert.deepEqual(exact.candidates, []);
});

test('ticket-links validates SHAs against the local repository and project directory, reporting missing, non-commit, cross-repo, and outside-directory references without guessing', async (t) => {
  const repo = await initRepo(t);
  const projectRoot = path.join(repo, 'project');
  await mkdir(projectRoot, { recursive: true });
  await putParent(projectRoot, 'alpha');
  const base = await commitFile(repo, 'other/notes.txt', 'base\n', 'chore: base outside project\n');
  const inside = await commitFile(repo, 'project/work.txt', 'one\n', 'feat: change inside project\n');
  const outsideAgain = await commitFile(repo, 'other/more.txt', 'more\n', 'chore: another outside change\n');
  const treeHash = (await git(repo, ['rev-parse', `${inside}^{tree}`])).trim();
  assert.equal((await git(repo, ['cat-file', '-t', treeHash])).trim(), 'tree');

  const ticketPath = await putTicket(projectRoot, 'alpha', '01-a.md', {
    title: '1: Mixed SHA validity',
    body: [
      `Inside ${inside}`,
      `Outside ${base}`,
      `Outside ${outsideAgain}`,
      `Missing ${'a'.repeat(40)}`,
      `NonCommit ${treeHash}`,
      `URL https://example.com/repo/commit/${inside}`,
      `At other/repo@${inside}`,
      `Upper ${inside.toUpperCase()}`,
    ].join('\n'),
    comments: [{
      author: 'Alice',
      timestamp: '2026-01-02T00:00:00.000Z',
      text: `Short ${inside.slice(0, 8).toLowerCase()}`,
    }],
  });
  const onlyInvalidPath = await putTicket(projectRoot, 'alpha', '02-b.md', {
    title: '2: Only unresolved references',
    body: `Missing ${'b'.repeat(40)} and remote https://example.com/o/r/commit/${inside}`,
  });

  const panel = await openPanel(t, projectRoot);
  const result = await ticketLinks(panel, { id: `ticket:${ticketPath}` });
  assert.equal(result.status, 'found');
  assert.equal(result.complete, true);
  assert.equal(result.scopePrefix, 'project');
  assert.deepEqual(result.reasons, []);
  assert.deepEqual(result.targets.map((target) => target.hash), [inside]);
  assert.deepEqual(result.targets[0].sources.map((source) => source.reference), [
    inside,
    inside.toUpperCase(),
    inside.slice(0, 8).toLowerCase(),
  ]);
  assert.deepEqual(result.targets[0].sources.map((source) => [source.sourceSide, source.origin, source.referenceType]), [
    ['ticket', 'direct', 'commit-sha'],
    ['ticket', 'direct', 'commit-sha'],
    ['ticket', 'direct', 'commit-sha'],
  ]);
  assert.ok(result.targets[0].sources.every((source) => source.sourceSide === 'ticket'));
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.unresolved.map((entry) => [entry.reference, entry.referenceType, entry.reason.code]), [
    [base, 'commit-sha', 'outside-project-directory'],
    [outsideAgain, 'commit-sha', 'outside-project-directory'],
    ['a'.repeat(40), 'commit-sha', 'commit-not-found'],
    [treeHash, 'commit-sha', 'commit-not-found'],
    [inside, 'cross-repo-commit-sha', 'out-of-local-scope'],
    [inside, 'cross-repo-commit-sha', 'out-of-local-scope'],
  ]);
  assert.equal(result.unresolved.length, 6);
  assert.equal(result.scanned.ticketShaReferences, 9);

  const invalidOnly = await ticketLinks(panel, { id: `ticket:${onlyInvalidPath}` });
  assert.equal(invalidOnly.status, 'failed');
  assert.equal(invalidOnly.complete, true);
  assert.deepEqual(invalidOnly.targets, []);
  assert.deepEqual(invalidOnly.candidates, []);
  assert.deepEqual(invalidOnly.unresolved.map((entry) => entry.reason.code), ['commit-not-found', 'out-of-local-scope']);

  // 从提交侧看，URL 形式指向 inside 的跨仓 SHA 不会被当作本地关联来源。
  const fromCommit = await commitLinks(panel, { hash: inside });
  assert.deepEqual(fromCommit.targets.map((target) => target.id), [`ticket:${ticketPath}`]);
  assert.equal(fromCommit.targets[0].sources.length, 3);
  assert.ok(fromCommit.targets.every((target) => target.id !== `ticket:${onlyInvalidPath}`));

  // 只在项目目录外产生变更的提交不参与项目观测。
  const rejected = await postJson(panel, '/api/git/commit-links', { hash: base });
  assert.equal(rejected.status, 404, rejected.text);
  assert.equal(rejected.json.code, 'COMMIT_NOT_FOUND');
});

test('ticket-links reverse-scans only HEAD-reachable commits, while directly written SHAs can resolve commits from another branch', async (t) => {
  const repo = await initRepo(t, 'main');
  await putParent(repo, 'alpha');
  await commitFile(repo, 'work.txt', 'one\n', 'chore: main one\n');
  await git(repo, ['checkout', '-b', 'side']);
  const sideCommit = await commitFile(repo, 'work.txt', 'side\n', 'feat: alpha#01 only on side branch\n');
  await git(repo, ['checkout', 'main']);
  await commitFile(repo, 'work.txt', 'two\n', 'chore: main head\n');
  const historyTicket = await putTicket(repo, 'alpha', '01-a.md', { title: '1: History only' });
  const directTicket = await putTicket(repo, 'alpha', '02-b.md', {
    title: '2: Direct side SHA',
    body: `Side branch commit ${sideCommit}`,
  });

  const panel = await openPanel(t, repo);
  const historyOnly = await ticketLinks(panel, { id: `ticket:${historyTicket}` });
  assert.equal(historyOnly.status, 'none');
  assert.equal(historyOnly.complete, true);
  assert.deepEqual(historyOnly.targets, []);
  assert.deepEqual(historyOnly.unresolved, []);
  assert.deepEqual(historyOnly.reasons, []);
  assert.equal(historyOnly.scanned.historyCommits, 2);
  assert.equal(historyOnly.scanned.ticketShaReferences, 0);

  const direct = await ticketLinks(panel, { id: `ticket:${directTicket}` });
  assert.equal(direct.status, 'found');
  assert.equal(direct.complete, true);
  assert.deepEqual(direct.targets.map((target) => target.hash), [sideCommit]);
  assert.deepEqual(direct.targets[0].sources.map((source) => [source.sourceSide, source.origin, source.referenceType]), [
    ['ticket', 'direct', 'commit-sha'],
  ]);
  assert.equal(direct.targets[0].subject, 'feat: alpha#01 only on side branch');
  assert.equal(direct.scanned.historyCommits, 2);
  assert.equal(direct.scanned.ticketShaReferences, 1);
  assert.deepEqual(direct.candidates, []);
  assert.deepEqual(direct.unresolved, []);
});

test('ticket-links history scan only includes HEAD commits that touch the project directory', async (t) => {
  const repo = await initRepo(t);
  const projectRoot = path.join(repo, 'project');
  await mkdir(projectRoot, { recursive: true });
  await putParent(projectRoot, 'alpha');
  await commitFile(repo, 'other/a.txt', 'a\n', 'chore: outside one\n');
  await commitFile(repo, 'project/a.txt', 'a\n', 'chore: inside one\n');
  await commitFile(repo, 'other/b.txt', 'b\n', 'feat: alpha#01 outside only\n');
  const insideCommit = await commitFile(repo, 'project/b.txt', 'b\n', 'feat: alpha#01 inside project\n');
  const ticketPath = await putTicket(projectRoot, 'alpha', '01-a.md', { title: '1: Project-scoped history' });

  const panel = await openPanel(t, projectRoot);
  const result = await ticketLinks(panel, { id: `ticket:${ticketPath}` });
  assert.equal(result.scopePrefix, 'project');
  assert.equal(result.status, 'found');
  assert.equal(result.complete, true);
  assert.deepEqual(result.targets.map((target) => target.hash), [insideCommit]);
  assert.equal(result.targets[0].sources[0].sourceSide, 'commit');
  // outside-one / outside-only are outside the project directory and must not be scanned at all.
  assert.equal(result.scanned.historyCommits, 2);
  assert.deepEqual(result.unresolved, []);
});

test('ticket-links stops after the real 5000-commit window, marks partial, keeps in-window hits and still resolves direct SHAs outside the window', async (t) => {
  const repo = await initRepo(t);
  await putParent(repo, 'alpha');
  const hashes = await importBulkCommits(repo, 5001);
  const oldest = hashes[0];
  const boundary = hashes[1];
  const ticketPath = await putTicket(repo, 'alpha', '01-a.md', {
    title: '1: Direct SHA bypasses window',
    body: `Oldest direct ${oldest}`,
  });

  const panel = await openPanel(t, repo);
  const result = await ticketLinks(panel, { id: `ticket:${ticketPath}` });
  assert.equal(result.status, 'partial');
  assert.equal(result.complete, false);
  assert.deepEqual(result.reasons.map((reason) => reason.code), ['history-commit-limit']);
  assert.match(result.reasons[0].message, /可能不完整/);
  assert.equal(result.scanned.historyCommits, 5000);
  assert.equal(result.scanned.historyScanLimit, 5000);
  assert.deepEqual(result.targets.map((target) => target.hash), [boundary, oldest]);
  assert.deepEqual(result.targets[0].sources.map((source) => [source.sourceSide, source.origin, source.referenceType, source.reference]), [
    ['commit', 'reverse', 'feature-ticket', 'alpha#01'],
  ]);
  assert.deepEqual(result.targets[1].sources.map((source) => [source.sourceSide, source.origin, source.referenceType, source.reference]), [
    ['ticket', 'direct', 'commit-sha', oldest],
  ]);
  assert.equal(result.targets[0].subject, 'feat: alpha#01 newest boundary in window');
  assert.equal(result.targets[1].subject, 'feat: alpha#01 oldest outside window');
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.unresolved, []);
});

test('ticket-links marks partial with history-timeout, history-byte-limit, and history-read-failed while keeping directly found targets', async (t) => {
  const repo = await initRepo(t);
  await putParent(repo, 'alpha');
  const oldest = await commitFile(repo, 'work.txt', 'one\n', 'feat: alpha#02 oldest\n');
  await commitFile(repo, 'work.txt', 'two\n', 'chore: middle\n');
  await commitFile(repo, 'work.txt', 'three\n', 'chore: middle two\n');
  const newest = await commitFile(repo, 'work.txt', 'four\n', 'feat: alpha#02 newest\n');
  const directTicket = await putTicket(repo, 'alpha', '01-a.md', {
    title: '1: Direct newest',
    body: `Direct ${newest} only.`,
  });
  const historyTicket = await putTicket(repo, 'alpha', '02-b.md', { title: '2: History only' });

  // 1) Scan-count boundary at 2: only the newest matching commit inside the scanned window is kept.
  const scanPanel = await openPanel(t, repo, { gitOptions: { historyMaxScan: 2 } });
  const scanResult = await ticketLinks(scanPanel, { id: `ticket:${historyTicket}` });
  assert.equal(scanResult.status, 'partial');
  assert.equal(scanResult.complete, false);
  assert.deepEqual(scanResult.reasons.map((reason) => reason.code), ['history-commit-limit']);
  assert.equal(scanResult.scanned.historyScanLimit, 2);
  assert.equal(scanResult.scanned.historyCommits, 2);
  assert.deepEqual(scanResult.targets.map((target) => target.hash), [newest]);

  // 2) Timeout: the direct SHA target survives even though history times out.
  const timeoutPanel = await openPanel(t, repo, { gitOptions: { historyTimeoutMs: 1 } });
  const timeoutResult = await ticketLinks(timeoutPanel, { id: `ticket:${directTicket}` });
  assert.equal(timeoutResult.status, 'partial');
  assert.equal(timeoutResult.complete, false);
  assert.ok(timeoutResult.reasons.some((reason) => reason.code === 'history-timeout'));
  assert.deepEqual(timeoutResult.targets.map((target) => target.hash), [newest]);
  assert.deepEqual(timeoutResult.targets[0].sources.map((source) => [source.sourceSide, source.origin]), [['ticket', 'direct']]);

  // 3) Raw-byte fuse: the direct SHA target survives even when the history stream is cut short.
  const bytePanel = await openPanel(t, repo, { gitOptions: { historyMaxBytes: 64 } });
  const byteResult = await ticketLinks(bytePanel, { id: `ticket:${directTicket}` });
  assert.equal(byteResult.status, 'partial');
  assert.equal(byteResult.complete, false);
  assert.ok(byteResult.reasons.some((reason) => reason.code === 'history-byte-limit'));
  assert.equal(byteResult.scanned.historyBytesRead, 64);
  assert.deepEqual(byteResult.targets.map((target) => target.hash), [newest]);
  assert.equal(byteResult.scanned.historyScanLimit, 5000);

  // 3b) A byte fuse reached after a full newest record still keeps that in-stream history hit as partial.
  const partialBytePanel = await openPanel(t, repo, { gitOptions: { historyMaxBytes: 500 } });
  const partialByteResult = await ticketLinks(partialBytePanel, { id: `ticket:${historyTicket}` });
  assert.equal(partialByteResult.status, 'partial');
  assert.equal(partialByteResult.complete, false);
  assert.ok(partialByteResult.reasons.some((reason) => reason.code === 'history-byte-limit'));
  assert.equal(partialByteResult.scanned.historyBytesRead, 500);
  assert.ok(partialByteResult.scanned.historyCommits >= 1);
  assert.deepEqual(partialByteResult.targets.map((target) => target.hash), [newest]);
  assert.deepEqual(partialByteResult.targets[0].sources.map((source) => [source.sourceSide, source.origin]), [['commit', 'reverse']]);

  // 4) History read failure via the real-Git-delegating runner injected at the panel server entry.
  const realRunner = createRealGitRunner();
  const failingRunner = (request) => (request.args.includes('log')
    ? { exitCode: 128, stdout: '', stderr: 'fatal: simulated history read failure\n' }
    : realRunner(request));
  const failingPanel = await openPanel(t, repo, { gitRunner: failingRunner });
  const failingResult = await ticketLinks(failingPanel, { id: `ticket:${directTicket}` });
  assert.equal(failingResult.status, 'partial');
  assert.equal(failingResult.complete, false);
  assert.ok(failingResult.reasons.some((reason) => reason.code === 'history-read-failed'));
  assert.match(
    failingResult.reasons.find((reason) => reason.code === 'history-read-failed').message,
    /simulated history read failure/,
  );
  assert.deepEqual(failingResult.targets.map((target) => target.hash), [newest]);
  assert.deepEqual(failingResult.targets[0].sources.map((source) => [source.sourceSide, source.origin]), [['ticket', 'direct']]);

  // 5) History read failure after the newest matching record was streamed keeps that history hit as partial.
  const realOutputRunner = createRealGitRunner();
  const failingAfterOutputRunner = async (request) => {
    const result = await realOutputRunner(request);
    if (request.args.includes('log') && request.args.includes('-z')) {
      return { ...result, exitCode: 128, stderr: 'fatal: simulated history read failure after output\n' };
    }
    return result;
  };
  const failingAfterOutputPanel = await openPanel(t, repo, { gitRunner: failingAfterOutputRunner });
  const failingAfterOutputResult = await ticketLinks(failingAfterOutputPanel, { id: `ticket:${historyTicket}` });
  assert.equal(failingAfterOutputResult.status, 'partial');
  assert.equal(failingAfterOutputResult.complete, false);
  assert.ok(failingAfterOutputResult.reasons.some((reason) => reason.code === 'history-read-failed'));
  assert.deepEqual(failingAfterOutputResult.targets.map((target) => target.hash), [newest, oldest]);
  for (const target of failingAfterOutputResult.targets) {
    assert.deepEqual(target.sources.map((source) => [source.sourceSide, source.origin]), [['commit', 'reverse']]);
  }
});

test('link endpoints enforce same-origin, instance validation, reject injected inputs, ignore client paths, and isolate sibling workspaces', async (t) => {
  const repoA = await initRepo(t);
  await putParent(repoA, 'alpha');
  const commitA = await commitFile(repoA, 'work.txt', 'a\n', 'feat: alpha#01 in workspace A\n');
  const ticketA = await putTicket(repoA, 'alpha', '01-a.md', { title: '1: Workspace A ticket', body: `Direct ${commitA}` });

  const repoB = await initRepo(t);
  await putParent(repoB, 'alpha');
  const commitB = await commitFile(repoB, 'work.txt', 'b\n', 'feat: alpha#02 in workspace B\n');
  const ticketB = await putTicket(repoB, 'alpha', '02-b.md', { title: '2: Workspace B secret ticket' });

  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  const selectA = await postJson(panel, '/api/select-root', { root: repoA }, { 'x-panel-instance': 'tab-links-a' });
  assert.equal(selectA.status, 200, selectA.text);
  const selectB = await postJson(panel, '/api/select-root', { root: repoB }, { 'x-panel-instance': 'tab-links-b' });
  assert.equal(selectB.status, 200, selectB.text);

  const origin = new URL(panel.url).origin;
  for (const [endpoint, payload] of [
    ['/api/git/ticket-links', { id: `ticket:${ticketA}` }],
    ['/api/git/commit-links', { hash: commitA }],
  ]) {
    const foreign = await fetch(`${origin}${endpoint}`, {
      method: 'POST',
      headers: { origin: 'http://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(foreign.status, 403);
    const badInstance = await post(panel, endpoint, payload, { 'x-panel-instance': 'bad id!' });
    assert.equal(badInstance.status, 400);
    const expired = await post(panel, endpoint, payload, { 'x-panel-instance': 'nonexistent-tab-123' });
    assert.equal(expired.status, 409);
    assert.equal((await expired.json()).code, 'INSTANCE_EXPIRED');
  }

  // Client-supplied root/path fields are ignored; the instance's confirmed project is used.
  const ticketFromA = await postJson(
    panel,
    '/api/git/ticket-links',
    { id: `ticket:${ticketA}`, root: repoB, path: ticketB, projectRoot: repoB },
    { 'x-panel-instance': 'tab-links-a' },
  );
  assert.equal(ticketFromA.status, 200, ticketFromA.text);
  assert.equal(ticketFromA.json.source.id, `ticket:${ticketA}`);
  assert.deepEqual(ticketFromA.json.targets.map((target) => target.hash), [commitA]);

  const commitFromA = await postJson(panel, '/api/git/commit-links', { hash: commitA, root: repoB }, { 'x-panel-instance': 'tab-links-a' });
  assert.equal(commitFromA.status, 200, commitFromA.text);
  assert.deepEqual(commitFromA.json.targets.map((target) => target.id), [`ticket:${ticketA}`]);
  assert.ok(commitFromA.json.targets.every((target) => target.id !== `ticket:${ticketB}`));

  // The sibling workspace identity and commit are not visible from tab A.
  const siblingTicket = await postJson(panel, '/api/git/ticket-links', { id: `ticket:${ticketB}` }, { 'x-panel-instance': 'tab-links-a' });
  assert.equal(siblingTicket.status, 404, siblingTicket.text);
  assert.equal(siblingTicket.json.code, 'TICKET_NOT_FOUND');
  const siblingCommit = await postJson(panel, '/api/git/commit-links', { hash: commitB }, { 'x-panel-instance': 'tab-links-a' });
  assert.equal(siblingCommit.status, 404, siblingCommit.text);

  // SHA/id input injection attempts are rejected or simply not found, never passed to a shell or path resolver.
  for (const hash of ['--all', 'HEAD', 'a'.repeat(41), 'g'.repeat(40), `${commitA};rm -rf /`, 123, null, '', ' 0123456 ']) {
    const bad = await postJson(panel, '/api/git/commit-links', { hash }, { 'x-panel-instance': 'tab-links-a' });
    assert.equal(bad.status, 400, `hash=${JSON.stringify(hash)} -> ${bad.status} ${bad.text}`);
  }
  for (const id of ['', '   ', 42, null, 'not-a-ticket', 'ticket:', `ticket:${ticketA}/../../b`, 'ticket:.scratch\\alpha\\issues\\01-a.md']) {
    const bad = await postJson(panel, '/api/git/ticket-links', { id }, { 'x-panel-instance': 'tab-links-a' });
    assert.ok([400, 404].includes(bad.status), `id=${JSON.stringify(id)} -> ${bad.status} ${bad.text}`);
    if (bad.status === 400) assert.ok(bad.json.error.length > 0);
    else assert.equal(bad.json.code, 'TICKET_NOT_FOUND');
  }
  for (const endpoint of ['/api/git/ticket-links', '/api/git/commit-links']) {
    const payload = endpoint.endsWith('ticket-links') ? { id: `ticket:${ticketA}` } : { hash: commitA };
    const badWorktree = await postJson(panel, endpoint, { ...payload, worktreeId: '../escape' }, { 'x-panel-instance': 'tab-links-a' });
    assert.equal(badWorktree.status, 400);
    const unknownWorktree = await postJson(panel, endpoint, { ...payload, worktreeId: 'wt_0123456789abcdef' }, { 'x-panel-instance': 'tab-links-a' });
    assert.equal(unknownWorktree.status, 409, unknownWorktree.text);
    assert.equal(unknownWorktree.json.code, 'WORKTREE_UNAVAILABLE');
  }

  // A plain non-Git directory cannot be queried; no fallback to another repository.
  const plainDir = await createTempDir(t, 'matt-git-links-plain-');
  await putParent(plainDir, 'alpha');
  const plainTicket = await putTicket(plainDir, 'alpha', '01-a.md', { title: '1: Plain dir ticket' });
  const plainPanel = await openPanel(t, plainDir);
  const nonRepo = await postJson(plainPanel, '/api/git/ticket-links', { id: `ticket:${plainTicket}` });
  assert.equal(nonRepo.status, 409, nonRepo.text);
  assert.equal(nonRepo.json.code ?? null, null);
  assert.match(nonRepo.json.error, /Git 仓库/);

  // Moving a ticket to another feature/number invalidates its old object identity instead of silently retargeting.
  const movingTicket = await putTicket(repoA, 'alpha', '03-c.md', { title: '3: Will move' });
  const panelA = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panelA.close());
  await postJson(panelA, '/api/select-root', { root: repoA });
  const beforeRefresh = await postJson(panelA, '/api/git/ticket-links', { id: `ticket:${movingTicket}` });
  assert.equal(beforeRefresh.status, 200, beforeRefresh.text);
  assert.equal(beforeRefresh.json.status, 'none');
  const movedContent = await readFile(path.join(repoA, ...movingTicket.split('/')), 'utf8');
  await rm(path.join(repoA, ...movingTicket.split('/')));
  const movedPath = path.join(repoA, '.scratch', 'beta', 'issues', '05-moved.md');
  await mkdir(path.dirname(movedPath), { recursive: true });
  await writeFile(movedPath, movedContent, 'utf8');
  const refreshed = await postJson(panelA, '/api/refresh', {});
  assert.equal(refreshed.status, 200, refreshed.text);
  const stale = await postJson(panelA, '/api/git/ticket-links', { id: `ticket:${movingTicket}` });
  assert.equal(stale.status, 404, stale.text);
  assert.equal(stale.json.code, 'TICKET_NOT_FOUND');
  const current = await postJson(panelA, '/api/git/ticket-links', { id: 'ticket:.scratch/beta/issues/05-moved.md' });
  assert.equal(current.status, 200, current.text);
  assert.equal(current.json.source.id, 'ticket:.scratch/beta/issues/05-moved.md');
  assert.equal(current.json.source.featureName, 'beta');
});

test('link endpoints read the requested observed worktree HEAD and reject unavailable worktrees or missing project subdirectories without fallback', async (t) => {
  const repo = await initRepo(t, 'main');
  const beforeProject = await commitFile(repo, 'README.md', 'readme\n', 'chore: before project dir\n');
  const projectRoot = path.join(repo, 'project');
  await mkdir(projectRoot, { recursive: true });
  await putParent(projectRoot, 'alpha');
  await commitFile(repo, 'project/base.txt', 'base\n', 'chore: add project directory\n');
  const mainCommit = await commitFile(repo, 'project/work.txt', 'main\n', 'feat: alpha#01 in main worktree\n');
  const ticketPath = await putTicket(projectRoot, 'alpha', '01-a.md', { title: '1: Worktree links' });

  const wtParent = await createTempDir(t, 'matt-git-links-wt-');
  const linkedDir = path.join(wtParent, 'linked-wt');
  await git(repo, ['worktree', 'add', '-b', 'wt-links-branch', linkedDir, 'main']);
  t.after(async () => {
    try { await git(repo, ['worktree', 'remove', '--force', linkedDir]); } catch { /* ignore */ }
  });
  const linkedCommit = await commitFile(linkedDir, 'project/work.txt', 'linked\n', 'feat: alpha#01 in linked worktree\n');
  assert.notEqual(linkedCommit, mainCommit);
  const oldWtDir = path.join(wtParent, 'old-wt');
  await git(repo, ['worktree', 'add', '-b', 'old-links-branch', oldWtDir, beforeProject]);
  t.after(async () => {
    try { await git(repo, ['worktree', 'remove', '--force', oldWtDir]); } catch { /* ignore */ }
  });

  const panel = await openPanel(t, projectRoot);
  const status = await postJson(panel, '/api/git/status', {});
  assert.equal(status.status, 200, status.text);
  const linked = status.json.worktrees.find((item) => String(item.path).includes('linked-wt'));
  const oldWt = status.json.worktrees.find((item) => String(item.path).includes('old-wt'));
  assert.ok(linked, '应发现 linked-wt 工作树');
  assert.ok(oldWt, '应发现 old-wt 工作树');
  assert.equal(status.json.observedWorktreeId, status.json.currentWorktreeId);

  const fromMain = await ticketLinks(panel, { id: `ticket:${ticketPath}` });
  assert.equal(fromMain.worktreeId, status.json.currentWorktreeId);
  assert.equal(fromMain.scopePrefix, 'project');
  assert.deepEqual(fromMain.targets.map((target) => target.hash), [mainCommit]);

  const fromLinked = await ticketLinks(panel, { id: `ticket:${ticketPath}`, worktreeId: linked.id });
  assert.equal(fromLinked.worktreeId, linked.id);
  assert.equal(fromLinked.scopePrefix, 'project');
  // linked 工作树 HEAD 基于 main，因此可见 linkedCommit（新）及其祖先 mainCommit（旧）。
  assert.deepEqual(fromLinked.targets.map((target) => target.hash), [linkedCommit, mainCommit]);
  assert.deepEqual(fromLinked.targets.map((target) => target.subject), [
    'feat: alpha#01 in linked worktree',
    'feat: alpha#01 in main worktree',
  ]);
  assert.equal(fromMain.source.id, fromLinked.source.id);

  // 观测工作树缺少项目子目录时拒绝放宽到全仓。
  const missingSubdir = await postJson(panel, '/api/git/ticket-links', { id: `ticket:${ticketPath}`, worktreeId: oldWt.id });
  assert.equal(missingSubdir.status, 409, missingSubdir.text);
  assert.equal(missingSubdir.json.code, 'SUBDIR_MISSING');
  const missingCommitSubdir = await postJson(panel, '/api/git/commit-links', { hash: mainCommit, worktreeId: oldWt.id });
  assert.equal(missingCommitSubdir.status, 409, missingCommitSubdir.text);
  assert.equal(missingCommitSubdir.json.code, 'SUBDIR_MISSING');

  // 失效观测工作树不自动回退到当前工作树。
  await rm(linkedDir, { recursive: true, force: true });
  const unavailableTicket = await postJson(panel, '/api/git/ticket-links', { id: `ticket:${ticketPath}`, worktreeId: linked.id });
  assert.equal(unavailableTicket.status, 409, unavailableTicket.text);
  assert.equal(unavailableTicket.json.code, 'WORKTREE_UNAVAILABLE');
  const unavailableCommit = await postJson(panel, '/api/git/commit-links', { hash: mainCommit, worktreeId: linked.id });
  assert.equal(unavailableCommit.status, 409, unavailableCommit.text);
  assert.equal(unavailableCommit.json.code, 'WORKTREE_UNAVAILABLE');

  const stillMain = await ticketLinks(panel, { id: `ticket:${ticketPath}` });
  assert.deepEqual(stillMain.targets.map((target) => target.hash), [mainCommit]);
});

test('MCP Apps session exposes symmetric app-only link query tools whose results and error mapping match HTTP', async (t) => {
  const repo = await initRepo(t);
  await putParent(repo, 'alpha');
  await putParent(repo, 'beta');
  const commit = await commitFile(repo, 'work.txt', 'one\n', 'feat: alpha#01 with body reference\n\nBody mentions alpha#01 again.\n');
  const ticketPath = await putTicket(repo, 'alpha', '01-a.md', {
    title: '1: MCP links ticket',
    body: `Direct ${commit}`,
    comments: [{ author: 'Alice', timestamp: '2026-01-02T00:00:00.000Z', text: `Review ${commit.slice(0, 8)} done.` }],
  });
  await putTicket(repo, 'beta', '01-b.md', { title: '1: Same number other feature' });

  const panel = await openPanel(t, repo);
  const httpCommit = await commitLinks(panel, { hash: commit });
  const httpTicket = await ticketLinks(panel, { id: `ticket:${ticketPath}` });
  assert.equal(httpCommit.status, 'found');
  assert.equal(httpTicket.status, 'found');
  assert.equal(httpCommit.targets.length, 1);
  assert.equal(httpTicket.targets.length, 1);

  const session = createMcpSession({ root: repo, dataDirectory: suiteDataDirectory, enableUi: true, env: {} });
  t.after(() => session.dispose());
  let rpcId = 1;
  await session.dispatchMessage({
    jsonrpc: '2.0',
    id: rpcId++,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {} },
  });
  const call = async (name, args = {}) => (await session.dispatchMessage({
    jsonrpc: '2.0',
    id: rpcId++,
    method: 'tools/call',
    params: { name, arguments: args },
  })).result;
  const selected = await call('panel_select_root', { instanceId: 'view-links', root: repo });
  assert.equal(selected.isError, false);

  const mcpCommit = await call('panel_git_commit_links', { instanceId: 'view-links', hash: commit });
  assert.equal(mcpCommit.isError, false, mcpCommit.content?.[0]?.text);
  assert.deepEqual(mcpCommit.structuredContent, httpCommit);
  const mcpTicket = await call('panel_git_ticket_links', { instanceId: 'view-links', id: `ticket:${ticketPath}` });
  assert.equal(mcpTicket.isError, false, mcpTicket.content?.[0]?.text);
  assert.deepEqual(mcpTicket.structuredContent, httpTicket);

  // Input validation and error classification match the HTTP endpoints.
  for (const [name, args] of [
    ['panel_git_commit_links', {}],
    ['panel_git_commit_links', { instanceId: 'view-links' }],
    ['panel_git_ticket_links', { instanceId: 'view-links' }],
    ['panel_git_ticket_links', { id: `ticket:${ticketPath}` }],
  ]) {
    const missing = await call(name, args);
    assert.equal(missing.isError, true);
    assert.equal(missing.structuredContent.status, 400);
  }
  const mcpBad = await call('panel_git_commit_links', { instanceId: 'view-links', hash: '--all' });
  assert.equal(mcpBad.isError, true);
  assert.equal(mcpBad.structuredContent.status, 400);
  const httpBad = await postJson(panel, '/api/git/commit-links', { hash: '--all' });
  assert.equal(httpBad.status, 400);
  assert.equal(mcpBad.structuredContent.error, httpBad.json.error);

  const expired = await call('panel_git_ticket_links', { instanceId: 'expired-view', id: `ticket:${ticketPath}` });
  assert.equal(expired.isError, true);
  assert.equal(expired.structuredContent.status, 409);
  assert.equal(expired.structuredContent.code, 'INSTANCE_EXPIRED');

  const list = await session.dispatchMessage({ jsonrpc: '2.0', id: rpcId++, method: 'tools/list' });
  const tools = list.result.tools;
  const commitTool = tools.find((tool) => tool.name === 'panel_git_commit_links');
  const ticketTool = tools.find((tool) => tool.name === 'panel_git_ticket_links');
  assert.ok(commitTool, 'panel_git_commit_links 应注册');
  assert.ok(ticketTool, 'panel_git_ticket_links 应注册');
  assert.deepEqual(commitTool._meta.ui.visibility, ['app']);
  assert.deepEqual(ticketTool._meta.ui.visibility, ['app']);
  assert.deepEqual(commitTool.inputSchema.required, ['instanceId', 'hash']);
  assert.deepEqual(ticketTool.inputSchema.required, ['instanceId', 'id']);
  assert.ok(commitTool.inputSchema.properties.worktreeId);
  assert.ok(ticketTool.inputSchema.properties.worktreeId);
  const modelVisible = tools
    .filter((tool) => {
      const visibility = tool._meta?.ui?.visibility;
      return !Array.isArray(visibility) || visibility.includes('model');
    })
    .map((tool) => tool.name);
  assert.equal(modelVisible.includes('panel_git_commit_links'), false);
  assert.equal(modelVisible.includes('panel_git_ticket_links'), false);
  assert.deepEqual(modelVisible, [
    'issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many', 'todo_list', 'todo_get', 'todo_create', 'todo_patch', 'open_panel',
  ]);
});

test('ticket-links ignores UI filter fields, includes completed tickets, marks unreadable tickets as partial (never none), and still returns commit-side hits for an unreadable source ticket', async (t) => {
  const repo = await initRepo(t);
  await putParent(repo, 'alpha');
  await putParent(repo, 'beta');
  await putParent(repo, 'gamma');
  const historyCommit = await commitFile(repo, 'work.txt', 'one\n', 'feat: alpha#01 history hit\n');
  const directCommit = await commitFile(repo, 'work.txt', 'two\n', 'chore: baseline for direct SHA\n');
  const alphaTicket = await putTicket(repo, 'alpha', '01-a.md', { title: '1: Alpha readable' });
  const completedTicket = await putTicket(repo, 'beta', '02-b.md', {
    title: '2: Beta completed',
    status: 'resolved',
    body: `Completed with ${directCommit}`,
  });
  await mkdir(path.join(repo, '.scratch', 'beta', 'issues', '03-broken.md'), { recursive: true });
  await mkdir(path.join(repo, '.scratch', 'gamma', 'issues', '04-unreadable.md'), { recursive: true });
  const unreadableSourceId = 'ticket:.scratch/gamma/issues/04-unreadable.md';

  const panel = await openPanel(t, repo);
  const alpha = await ticketLinks(panel, {
    id: `ticket:${alphaTicket}`,
    statusFilter: 'blocked',
    status: 'blocked',
    search: 'no-such-text',
    query: 'no-such-text',
    collapsed: true,
    hideCompleted: true,
    completedCollapsed: true,
    previewId: null,
    selectedId: null,
  });
  assert.equal(alpha.status, 'partial');
  assert.equal(alpha.complete, false);
  assert.ok(alpha.reasons.some((reason) => reason.code === 'ticket-unreadable' && reason.relativePath === '.scratch/beta/issues/03-broken.md'));
  assert.ok(alpha.reasons.some((reason) => reason.code === 'ticket-unreadable' && reason.ticketId === unreadableSourceId));
  assert.deepEqual(alpha.targets.map((target) => target.hash), [historyCommit]);
  assert.equal(alpha.targets[0].sources[0].sourceSide, 'commit');
  assert.equal(alpha.targets[0].sources[0].origin, 'reverse');

  const completed = await ticketLinks(panel, {
    id: `ticket:${completedTicket}`,
    statusFilter: 'ready-for-agent',
    query: 'only-alpha-matches',
    collapsed: true,
    hideCompleted: true,
  });
  assert.equal(completed.status, 'partial');
  assert.equal(completed.complete, false);
  assert.deepEqual(completed.targets.map((target) => target.hash), [directCommit]);
  assert.deepEqual(completed.targets[0].sources.map((source) => [source.sourceSide, source.origin, source.referenceType]), [
    ['ticket', 'direct', 'commit-sha'],
  ]);

  // 不可读的源票据仍然进入部分/受限状态，不能因为读不到正文就报告「未发现关联」。
  const unreadableSource = await ticketLinks(panel, { id: unreadableSourceId });
  assert.equal(unreadableSource.status, 'partial');
  assert.equal(unreadableSource.complete, false);
  assert.ok(unreadableSource.reasons.some((reason) => reason.code === 'ticket-unreadable' && reason.ticketId === unreadableSourceId));
  assert.deepEqual(unreadableSource.targets, []);
  assert.deepEqual(unreadableSource.candidates, []);
  assert.deepEqual(unreadableSource.unresolved, []);
  assert.equal(unreadableSource.scanned.ticketShaReferences, 0);
});

test('commit-links reports missing feature directories and missing numbers inside an existing feature without jumping to other features', async (t) => {
  const repo = await initRepo(t);
  await putParent(repo, 'alpha');
  const alphaTicket = await putTicket(repo, 'alpha', '01-a.md', { title: '1: Alpha only ticket' });
  await putTicket(repo, 'beta', '02-b.md', { title: '2: Beta only ticket' });
  await putParent(repo, 'beta');
  const commit = await commitFile(
    repo,
    'work.txt',
    'one\n',
    'chore: delta#01 and alpha#02 and beta#99\n',
  );

  const panel = await openPanel(t, repo);
  const result = await commitLinks(panel, { hash: commit });
  assert.equal(result.direction, 'commit-to-tickets');
  assert.equal(result.status, 'failed');
  assert.equal(result.complete, true);
  assert.deepEqual(result.targets, []);
  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.unresolved.map((entry) => [entry.reference, entry.reason.code]), [
    ['delta#01', 'feature-not-found'],
    ['alpha#02', 'ticket-not-found'],
    ['beta#99', 'ticket-not-found'],
  ]);
  assert.ok(result.unresolved.every((entry) => entry.sourceSide === 'commit' && entry.origin === 'direct'));
  assert.ok(result.unresolved.every((entry) => entry.location.field === 'subject' && entry.location.line === 1));
  assert.ok(result.targets.every((target) => target.id !== `ticket:${alphaTicket}`));

  // A clean feature reference in the same repository still resolves normally.
  const cleanCommit = await commitFile(repo, 'work.txt', 'two\n', 'feat: alpha#01\n');
  const clean = await commitLinks(panel, { hash: cleanCommit });
  assert.equal(clean.status, 'found');
  assert.deepEqual(clean.targets.map((target) => target.id), [`ticket:${alphaTicket}`]);
  assert.deepEqual(clean.unresolved, []);
});

test('link endpoints classify Git unavailable as an explicit failed read without falling back to another repository', async (t) => {
  const repo = await initRepo(t);
  await putParent(repo, 'alpha');
  const commit = await commitFile(repo, 'work.txt', 'one\n', 'feat: alpha#01\n');
  const ticket = await putTicket(repo, 'alpha', '01-a.md', { title: '1: Git unavailable' });
  const enoentRunner = async () => {
    const error = new Error('spawn git ENOENT');
    error.code = 'ENOENT';
    throw error;
  };
  const panel = await openPanel(t, repo, { gitRunner: enoentRunner });
  const ticketRes = await postJson(panel, '/api/git/ticket-links', { id: `ticket:${ticket}` });
  assert.equal(ticketRes.status, 500, ticketRes.text);
  assert.equal(ticketRes.json.code, 'GIT_UNAVAILABLE');
  assert.match(ticketRes.json.error, /git/i);
  const commitRes = await postJson(panel, '/api/git/commit-links', { hash: commit });
  assert.equal(commitRes.status, 500, commitRes.text);
  assert.equal(commitRes.json.code, 'GIT_UNAVAILABLE');
});

test('commit-ticket-links delegates every Git read to the shared read-only executor instead of spawning git itself', async () => {
  const source = await readFile(new URL('../commit-ticket-links.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /node:child_process/);
  assert.doesNotMatch(source, /\bspawn\s*\(/);
  assert.match(source, /from '\.\/git-readonly\.mjs'/);
});

test('link queries send show through the shared executor with mandatory diff safety args before and after the subcommand', async (t) => {
  const repo = await initRepo(t);
  const projectRoot = path.join(repo, 'project');
  await mkdir(projectRoot, { recursive: true });
  await putParent(projectRoot, 'alpha');
  const inside = await commitFile(repo, 'project/a.txt', 'a\n', 'feat: alpha#01 inside project\n');
  const outside = await commitFile(repo, 'other/b.txt', 'b\n', 'chore: outside only\n');
  const ticketPath = await putTicket(projectRoot, 'alpha', '01-a.md', {
    title: '1: Show safety',
    body: `Inside ${inside} and outside ${outside}.`,
  });

  const requests = [];
  const realRunner = createRealGitRunner();
  const recordingRunner = (request) => {
    requests.push({ args: [...request.args], cwd: request.cwd, env: request.env });
    return realRunner(request);
  };
  const panel = await openPanel(t, projectRoot, { gitRunner: recordingRunner });
  const ticketResult = await ticketLinks(panel, { id: `ticket:${ticketPath}` });
  assert.equal(ticketResult.status, 'found');
  assert.equal(ticketResult.scopePrefix, 'project');
  const commitResult = await commitLinks(panel, { hash: inside });
  assert.equal(commitResult.status, 'found');

  const fixedPrefix = [
    '--no-optional-locks',
    '--literal-pathspecs',
    '-c', 'core.quotepath=false',
    '-c', 'i18n.logOutputEncoding=utf-8',
    '-c', 'color.ui=never',
    '-c', 'core.fsmonitor=false',
  ];
  assert.ok(requests.length >= 3);
  for (const request of requests) {
    assert.deepEqual(request.args.slice(0, fixedPrefix.length), fixedPrefix);
  }
  const showRequests = requests.filter((request) => request.args.includes('show'));
  assert.ok(showRequests.length >= 2);
  for (const request of showRequests) {
    const showIndex = request.args.indexOf('show');
    assert.ok(showIndex >= 4, 'show subcommand must follow its -c config options');
    assert.deepEqual(
      request.args.slice(showIndex - 4, showIndex),
      ['-c', 'diff.external=', '-c', 'diff.renameLimit=1000'],
    );
    const commandArgs = request.args.slice(showIndex + 1);
    for (const flag of ['--no-ext-diff', '--no-textconv', '-M']) {
      assert.ok(commandArgs.includes(flag), `show must carry ${flag}`);
    }
  }
  assert.ok(showRequests.some((request) => request.args.includes('--first-parent') && request.args.includes('project')));
  const logRequests = requests.filter((request) => request.args.includes('log'));
  assert.ok(logRequests.length >= 1);
  assert.ok(logRequests.every((request) => request.args.includes('--literal-pathspecs')));
});

test('ticket references treat slash prefixes as cross-repo while hyphenated local feature directories still resolve', async (t) => {
  const workspace = await initRepo(t);
  await putParent(workspace, 'git-workflow-integration');
  const hyphenTicket = await putTicket(workspace, 'git-workflow-integration', '01-hyphen.md', {
    title: '1: Hyphenated feature',
  });
  const commitHash = await commitFile(
    workspace,
    'work.txt',
    'one\n',
    'feat: git-workflow-integration#01 with other/repo#01 and other-repo#01\n',
  );
  const panel = await openPanel(t, workspace);
  const result = await commitLinks(panel, { hash: commitHash });
  assert.deepEqual(result.targets.map((target) => target.id), [`ticket:${hyphenTicket}`]);
  const unresolved = new Map(result.unresolved.map((item) => [item.reference, item]));
  assert.equal(unresolved.get('other/repo#01').reason.code, 'out-of-local-scope');
  // A hyphen is a legal feature-directory character: `other-repo` is a local feature reference, not cross-repo.
  assert.equal(unresolved.get('other-repo#01').reason.code, 'feature-not-found');
  assert.equal(result.unresolved.length, 2);
});

test('commit-links reverse lookup prefilters ticket SHA tokens by the full target hash prefix and never resolves unrelated references', async (t) => {
  const workspace = await initRepo(t);
  await putParent(workspace, 'alpha');
  const other = await commitFile(workspace, 'work.txt', 'other\n', 'chore: other change\n');
  const target = await commitFile(workspace, 'work.txt', 'target\n', 'chore: target change\n');
  assert.notEqual(other, target);
  assert.equal(other.slice(0, 7) === target.slice(0, 7), false, 'test commits must not share a short prefix');

  const unrelatedTokens = [
    other,
    other.slice(0, 9),
    'deadbee',
    'cafebabe',
    '0badc0de',
    'f'.repeat(40),
    'a'.repeat(28),
    '1234567890abcdef',
  ];
  const misleading = await putTicket(workspace, 'alpha', '01-other.md', {
    title: '1: Unrelated hashes',
    body: unrelatedTokens.map((token) => `Unrelated ${token}`).join('\n'),
    comments: [{ author: 'Alice', timestamp: '2026-01-02T00:00:00.000Z', text: `Repeated ${unrelatedTokens[2]} and https://example.com/o/r/commit/${other}` }],
  });
  const matching = await putTicket(workspace, 'alpha', '02-target.md', {
    title: '2: Target hash',
    body: `Target ${target.slice(0, 8)} repeated ${target.slice(0, 8)}`,
    comments: [{ author: 'Bob', timestamp: '2026-01-03T00:00:00.000Z', text: `Full ${target}` }],
  });

  const requests = [];
  const realRunner = createRealGitRunner();
  const recordingRunner = (request) => {
    requests.push(request.args);
    return realRunner(request);
  };
  const panel = await openPanel(t, workspace, { gitRunner: recordingRunner });
  const result = await commitLinks(panel, { hash: target });

  assert.equal(result.status, 'found');
  assert.deepEqual(result.targets.map((item) => item.id), [`ticket:${matching}`]);
  assert.equal(result.candidates.length, 0, 'unrelated ticket references must not become candidates');
  const targetSources = result.targets[0].sources.filter((source) => source.reference === target.slice(0, 8));
  assert.equal(targetSources.length, 2);
  const disambiguations = requests
    .flatMap((args) => args.filter((arg) => arg.startsWith('--disambiguate=')))
    .map((arg) => arg.slice('--disambiguate='.length));
  assert.ok(disambiguations.length >= 1);
  assert.ok(
    disambiguations.every((reference) => target.startsWith(reference)),
    `only prefixes of the target commit may be disambiguated: ${disambiguations.join(', ')}`,
  );
  for (const token of [other, ...unrelatedTokens, misleading]) {
    assert.equal(
      requests.some((args) => args.includes(token)),
      false,
      `unrelated reference ${token} must not trigger a Git lookup`,
    );
  }
});

test('ticket-links batches disambiguation of repeated and unrelated SHA-like tokens while keeping every unresolved source', async (t) => {
  const workspace = await initRepo(t);
  await putParent(workspace, 'alpha');
  const first = await commitFile(workspace, 'work.txt', 'first\n', 'chore: first commit\n', {
    GIT_AUTHOR_DATE: '2026-01-01T00:00:01Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:01Z',
  });
  const second = await commitFile(workspace, 'work.txt', 'second\n', 'chore: second commit\n', {
    GIT_AUTHOR_DATE: '2026-01-01T00:00:02Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:02Z',
  });
  const firstShort = first.slice(0, 7);
  const secondShort = second.slice(0, 8);
  const invalidTokens = [
    'deadbee', 'cafeba0', '0badc0d', 'feedfac', 'abcdef1', 'badc0de',
    'decade0', 'faceb00', 'f00d123', 'c0ffee1', 'beef123', '8badf00',
  ];
  assert.equal(invalidTokens.some((token) => first.startsWith(token) || second.startsWith(token)), false);
  const ticket = await putTicket(workspace, 'alpha', '01-batch.md', {
    title: '1: Batched SHA references',
    body: [
      `First ${firstShort}`,
      `First again ${firstShort}`,
      `Second ${secondShort}`,
      `First comment ${firstShort}`,
      ...invalidTokens.map((token) => `Unrelated ${token}`),
      `Remote https://example.com/o/r/commit/${first}`,
    ].join('\n'),
    comments: [{
      author: 'Alice',
      timestamp: '2026-01-04T00:00:00.000Z',
      text: `Repeat ${firstShort} and ${firstShort}`,
    }],
  });

  const requests = [];
  const realRunner = createRealGitRunner();
  const recordingRunner = (request) => {
    requests.push(request.args);
    return realRunner(request);
  };
  const panel = await openPanel(t, workspace, { gitRunner: recordingRunner });
  const result = await ticketLinks(panel, { id: `ticket:${ticket}` });

  assert.equal(result.status, 'found');
  const disambiguationRequests = requests.filter((args) => args.some((arg) => arg.startsWith('--disambiguate=')));
  assert.equal(disambiguationRequests.length, 1, 'all short SHA-like tokens should share one Git disambiguation process');
  const batchArgs = disambiguationRequests[0].filter((arg) => arg.startsWith('--disambiguate='));
  assert.equal(batchArgs.length, 2 + invalidTokens.length);
  assert.equal(batchArgs.filter((arg) => arg === `--disambiguate=${firstShort}`).length, 1);
  assert.equal(batchArgs.filter((arg) => arg === `--disambiguate=${secondShort}`).length, 1);
  for (const token of invalidTokens) {
    assert.ok(batchArgs.includes(`--disambiguate=${token}`));
    assert.equal(requests.some((args) => args.includes(token)), false, `invalid token ${token} must not trigger a separate Git process`);
  }
  assert.deepEqual(result.targets.map((item) => item.hash), [second, first]);
  assert.deepEqual(
    result.targets.find((item) => item.hash === first).sources.map((source) => source.reference),
    [firstShort, firstShort, firstShort, firstShort, firstShort],
  );
  assert.equal(
    requests.some((args) => args.includes('cat-file') && invalidTokens.some((token) => args.includes(token))),
    false,
  );
  assert.equal(result.unresolved.filter((item) => item.reason.code === 'commit-not-found').length, invalidTokens.length);
  assert.equal(result.unresolved.some((item) => item.reason.code === 'out-of-local-scope' && item.reference === first), true);
});
