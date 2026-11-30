import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const launcher = fileURLToPath(new URL('../launch-server.mjs', import.meta.url));
const QUICK_EXIT_MS = 8000;

// 启动真实子进程：只核对「能不能起来、报不报地址、收 SIGTERM 退不退出」，不碰浏览器。
async function startLauncher(t, args) {
  const child = spawn(process.execPath, [launcher, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const result = { child, stdout: '', stderr: '', exit: null };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => { result.stdout += chunk; });
  child.stderr.on('data', (chunk) => { result.stderr += chunk; });
  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      result.exit = { code, signal };
      resolve(result.exit);
    });
  });
  t.after(() => {
    if (result.exit === null) child.kill();
  });
  return { result, exited };
}

async function waitForUrl(result, timeoutMs = QUICK_EXIT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (result.exit !== null) return null;
    const match = /http:\/\/127\.0\.0\.1:\d+\//.exec(result.stdout);
    if (match) return match[0];
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return null;
}

test('launcher serves the panel for an explicit workspace root', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-panel-launch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, '.scratch'), { recursive: true });

  const { result, exited } = await startLauncher(t, ['--root', root, '--no-open']);
  const url = await waitForUrl(result);
  assert.ok(url, `未输出面板地址。stdout=${result.stdout} stderr=${result.stderr}`);

  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /matt-local-panel|<html/i);

  const sessionResponse = await fetch(new URL('/api/session', url));
  assert.equal(sessionResponse.status, 200);
  const session = await sessionResponse.json();
  assert.equal(session.root, root, '会话根应是启动时指定的目录');
  assert.equal(session.workspaceSource, 'automatic');
  assert.equal(session.scratchPresent, true);

  result.child.kill('SIGTERM');
  const exit = await exited;
  assert.equal(exit.signal ?? exit.code, 'SIGTERM');
});

test('launcher rejects a missing directory with a readable message', async (t) => {
  const missing = path.join(os.tmpdir(), `matt-panel-missing-${process.pid}-${Date.now()}`);
  const { result, exited } = await startLauncher(t, ['--root', missing, '--no-open']);
  const exit = await exited;
  assert.notEqual(exit.code, 0);
  assert.match(result.stderr, /目录不可访问/);
  assert.doesNotMatch(result.stdout, /http:\/\//);
});

test('launcher rejects unknown arguments instead of guessing a root', async (t) => {
  const { result, exited } = await startLauncher(t, ['--open-panel']);
  const exit = await exited;
  assert.notEqual(exit.code, 0);
  assert.match(result.stderr, /未知参数/);
});

test('launcher still starts without .scratch and lets the user select a workspace manually', async (t) => {
  const emptyRoot = await mkdtemp(path.join(os.tmpdir(), 'matt-panel-empty-'));
  t.after(() => rm(emptyRoot, { recursive: true, force: true }));

  const { result, exited } = await startLauncher(t, ['--root', emptyRoot, '--no-open']);
  const url = await waitForUrl(result);
  assert.ok(url, `无 .scratch 时也应启动面板。stdout=${result.stdout} stderr=${result.stderr}`);

  const sessionResponse = await fetch(new URL('/api/session', url));
  assert.equal(sessionResponse.status, 200);
  const session = await sessionResponse.json();
  assert.equal(session.root, null);
  assert.equal(session.scratchPresent, false);
  assert.match(session.workspaceMessage, /手动选择/);

  const origin = new URL(url).origin;
  const selectResponse = await fetch(new URL('/api/select-root', url), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: origin,
      'Sec-Fetch-Site': 'same-origin',
    },
    body: JSON.stringify({ root: emptyRoot }),
  });
  assert.equal(selectResponse.status, 200);
  const selected = await selectResponse.json();
  assert.equal(selected.root, emptyRoot);
  assert.equal(selected.workspaceSource, 'manual');
  assert.equal(selected.scratchPresent, false);

  result.child.kill('SIGTERM');
  const exit = await exited;
  assert.equal(exit.signal ?? exit.code, 'SIGTERM');
});
