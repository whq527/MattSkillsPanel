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
  await new Promise((resolve, reject) => {
    const child = spawn('git', args, {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`git ${args.join(' ')} failed (${code}): ${stderr}`));
    });
    child.stdin.end(input);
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
