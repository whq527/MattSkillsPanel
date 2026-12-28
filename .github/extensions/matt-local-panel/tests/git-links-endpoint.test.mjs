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
  const { stdout } = await execFileAsync('git', args, {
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
    const child = spawn('git', args, {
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

async function postJson(panel, endpoint, body = {}) {
  const response = await post(panel, endpoint, body);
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
  assert.equal(olderTarget.sources.length, 2);
  assert.deepEqual(olderTarget.sources.map((source) => source.reference), [older.hash, older.hash]);
  const newerTarget = alpha.targets.find((target) => target.hash === newer.hash);
  assert.deepEqual(newerTarget.sources.map((source) => source.reference), [newer.hash.toUpperCase()]);
  // Both commits are already definite targets, so the ambiguous prefix does not duplicate them as candidates.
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
  assert.deepEqual(fromCommit.targets[0].sources.map((source) => source.reference), [older.hash, older.hash]);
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
