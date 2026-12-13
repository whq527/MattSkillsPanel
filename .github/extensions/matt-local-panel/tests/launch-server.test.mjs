import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DATA_DIRECTORY_ENV_VAR } from '../data-directory.mjs';

const launcher = fileURLToPath(new URL('../launch-server.mjs', import.meta.url));
const QUICK_EXIT_MS = 8000;

// 启动的子进程不带显式 --data-dir，会让数据目录回退到扩展安装目录下的 .data。
// 用 MATT_PANEL_DATA_DIR 指向系统临时目录（os.tmpdir() 读取 TEMP），套件结束即删除。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

// 启动真实子进程：只核对「能不能起来、报不报地址、收 SIGTERM 退不退出」，不碰浏览器。
async function startLauncher(t, args) {
  const child = spawn(process.execPath, [launcher, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, [DATA_DIRECTORY_ENV_VAR]: suiteDataDirectory },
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

async function reserveFreePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

test('launcher supports --port <port>, --port=<port>, and --port 0', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-panel-port-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, '.scratch'), { recursive: true });

  const port1 = await reserveFreePort();
  const run1 = await startLauncher(t, ['--root', root, '--port', String(port1), '--no-open']);
  const url1 = await waitForUrl(run1.result);
  assert.ok(url1, `未输出面板地址。stdout=${run1.result.stdout} stderr=${run1.result.stderr}`);
  assert.equal(Number(new URL(url1).port), port1);
  run1.result.child.kill('SIGTERM');
  await run1.exited;

  const port2 = await reserveFreePort();
  const run2 = await startLauncher(t, ['--root', root, `--port=${port2}`, '--no-open']);
  const url2 = await waitForUrl(run2.result);
  assert.ok(url2, `未输出面板地址。stdout=${run2.result.stdout} stderr=${run2.result.stderr}`);
  assert.equal(Number(new URL(url2).port), port2);
  run2.result.child.kill('SIGTERM');
  await run2.exited;

  const run3 = await startLauncher(t, ['--root', root, '--port', '0', '--no-open']);
  const url3 = await waitForUrl(run3.result);
  assert.ok(url3, `未输出面板地址。stdout=${run3.result.stdout} stderr=${run3.result.stderr}`);
  assert.ok(Number(new URL(url3).port) > 0);
  run3.result.child.kill('SIGTERM');
  await run3.exited;
});

test('launcher rejects invalid --port values with usage and non-zero exit', async (t) => {
  const invalidCases = [
    ['--port'],
    ['--no-open', '--port'],
    ['--port', '--no-open'],
    ['--port=', '--no-open'],
    ['--port', '-1', '--no-open'],
    ['--port', '65536', '--no-open'],
    ['--port', '3000.5', '--no-open'],
    ['--port', 'abc', '--no-open'],
    ['--port=99999', '--no-open'],
  ];
  for (const args of invalidCases) {
    const { result, exited } = await startLauncher(t, args);
    const exit = await exited;
    assert.notEqual(exit.code, 0, `参数 ${args.join(' ')} 应非零退出`);
    assert.match(result.stderr, /端口|用法/);
    assert.doesNotMatch(result.stdout, /http:\/\//);
  }
});

test('launcher exits with clear Chinese error when --port is already in use', async (t) => {
  const blocker = createServer();
  await new Promise((resolve, reject) => {
    blocker.once('error', reject);
    blocker.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => blocker.close(resolve)));
  const occupiedPort = blocker.address().port;

  const { result, exited } = await startLauncher(t, ['--port', String(occupiedPort), '--no-open']);
  const exit = await exited;
  assert.notEqual(exit.code, 0);
  assert.match(result.stderr, /已被占用/);
  assert.doesNotMatch(result.stdout, /http:\/\//);
});
