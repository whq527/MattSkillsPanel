import assert from 'node:assert/strict';
import http from 'node:http';
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPanelServer } from '../server.mjs';
import { PROJECT_ORDER_FILENAME } from '../project-order.mjs';
import { RECENT_WORKSPACES_FILENAME } from '../recent-workspaces.mjs';

async function makeTempDir(t, prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function makeWorkspace(t, prefix, feature = 'demo') {
  const raw = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(raw, { recursive: true, force: true }));
  const root = await realpath(raw);
  await mkdir(path.join(root, '.scratch', feature, 'issues'), { recursive: true });
  await writeFile(path.join(root, '.scratch', feature, 'spec.md'), `# ${feature}\n\nStatus: open\n`, 'utf8');
  await writeFile(
    path.join(root, '.scratch', feature, 'issues', '01-sample.md'),
    '# 1: Sample\n\nType: task\nStatus: ready-for-agent\n\nbody\n',
    'utf8',
  );
  return root;
}

function apiHeaders(origin, instanceId) {
  const headers = {
    'Content-Type': 'application/json',
    Origin: origin,
    'Sec-Fetch-Site': 'same-origin',
  };
  if (instanceId !== undefined) headers['X-Panel-Instance'] = instanceId;
  return headers;
}

async function postApi(url, pathname, body, instanceId) {
  const origin = new URL(url).origin;
  const response = await fetch(new URL(pathname, url), {
    method: 'POST',
    headers: apiHeaders(origin, instanceId),
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

async function getApi(url, pathname, instanceId) {
  const headers = {};
  if (instanceId !== undefined) headers['X-Panel-Instance'] = instanceId;
  const response = await fetch(new URL(pathname, url), { headers });
  return { status: response.status, json: await response.json() };
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

async function orderOnDisk(dir) {
  return readJson(path.join(dir, PROJECT_ORDER_FILENAME));
}

async function recentOnDisk(dir) {
  return readJson(path.join(dir, RECENT_WORKSPACES_FILENAME));
}

async function leftoverTemps(dir) {
  return (await readdir(dir)).filter((name) => name.startsWith('.project-order-') && name.endsWith('.tmp'));
}

function rawRequest(url, { method = 'POST', pathname, headers = {}, body = '' }) {
  const target = new URL(url);
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: target.hostname,
      port: target.port,
      method,
      path: pathname,
      headers,
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* keep raw text */ }
        resolve({ status: response.statusCode, text, json });
      });
    });
    request.on('error', reject);
    request.end(body);
  });
}

function withoutOrderFields(payload) {
  const { projectOrder: _order, projectOrderError: _error, ...rest } = payload;
  return rest;
}

test('HTTP reset derives the default from the latest on-disk recent history, overwrites project-order.json, and leaves current, scan snapshot and recent history unchanged', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-reset-data-');
  const rootA = await makeWorkspace(t, 'matt-reset-a-', 'alpha');
  const rootB = await makeWorkspace(t, 'matt-reset-b-', 'beta');
  const rootC = await makeWorkspace(t, 'matt-reset-c-', 'gamma');
  const rootD = await makeWorkspace(t, 'matt-reset-d-', 'delta');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-a');
    await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-b');
    await postApi(server.url, '/api/select-root', { root: rootC }, 'tab-b');
    // tab-a explicitly moves its own tab to the head; this is the confirmed order on disk.
    const saved = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB, rootC] }, 'tab-a');
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.projectOrder, [rootA, rootB, rootC]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB, rootC]);

    // Another view writes a newer recent history after tab-a's last confirmed order.
    const selectedD = await postApi(server.url, '/api/select-root', { root: rootD }, 'tab-b');
    assert.equal(selectedD.status, 200);
    assert.deepEqual(await recentOnDisk(dataDir), [rootD, rootC, rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootD, rootA, rootB, rootC], 'new candidate goes first, stored relative order stays');

    const beforeSession = await getApi(server.url, '/api/session', 'tab-a');
    assert.equal(beforeSession.status, 200);
    assert.equal(beforeSession.json.root, rootA);
    assert.deepEqual(beforeSession.json.projectOrder, [rootD, rootA, rootB, rootC]);
    const recentBefore = await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8');

    const reset = await postApi(server.url, '/api/project-order/reset', {}, 'tab-a');
    assert.equal(reset.status, 200);
    assert.deepEqual(reset.json, { projectOrder: [rootD, rootC, rootB, rootA] });
    assert.deepEqual(await orderOnDisk(dataDir), [rootD, rootC, rootB, rootA], 'overwritten with the default built from the latest recent history');
    assert.equal(await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8'), recentBefore, 'reset never rewrites recent history');
    assert.deepEqual(await recentOnDisk(dataDir), [rootD, rootC, rootB, rootA]);
    const files = await readdir(dataDir);
    assert.ok(files.includes(PROJECT_ORDER_FILENAME), 'reset overwrites the file instead of deleting it');
    assert.deepEqual(await leftoverTemps(dataDir), []);

    // The initiating view keeps its current project and scanned snapshot; only the order changed.
    const afterSession = await getApi(server.url, '/api/session', 'tab-a');
    assert.equal(afterSession.status, 200);
    assert.equal(afterSession.json.root, rootA);
    assert.deepEqual(afterSession.json.projectOrder, [rootD, rootC, rootB, rootA]);
    assert.equal('projectOrderError' in afterSession.json, false);
    assert.deepEqual(withoutOrderFields(afterSession.json), withoutOrderFields(beforeSession.json));

    // Another view sees the same persisted order on its next read.
    const otherSession = await getApi(server.url, '/api/session', 'tab-b');
    assert.equal(otherSession.status, 200);
    assert.equal(otherSession.json.root, rootD);
    assert.deepEqual(otherSession.json.projectOrder, [rootD, rootC, rootB, rootA]);
  } finally {
    await server.close();
  }
});

test('HTTP reset prepends a current root missing from recent history and resolves each tab from its own current project', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-reset-current-data-');
  const rootA = await makeWorkspace(t, 'matt-reset-current-a-');
  const rootB = await makeWorkspace(t, 'matt-reset-current-b-');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-a');
    await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-b');
    assert.deepEqual(await recentOnDisk(dataDir), [rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootB, rootA]);

    // Removing tab-a's current project from history keeps it as a candidate for tab-a only.
    const removed = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootA }, 'tab-a');
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.json.workspaces, [rootB]);
    assert.deepEqual(removed.json.projectOrder, [rootB, rootA], 'removed current project stays in its confirmed position');

    const resetA = await postApi(server.url, '/api/project-order/reset', {}, 'tab-a');
    assert.equal(resetA.status, 200);
    assert.deepEqual(resetA.json.projectOrder, [rootA, rootB], 'current project missing from history is prepended');
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB]);
    assert.deepEqual(await recentOnDisk(dataDir), [rootB], 'reset does not add the current project back into recent history');

    const sessionA = await getApi(server.url, '/api/session', 'tab-a');
    assert.equal(sessionA.json.root, rootA);
    assert.deepEqual(sessionA.json.projectOrder, [rootA, rootB]);

    // For tab-b only B is a candidate (its history is [B] and its current is B), so its default is just [B].
    const resetB = await postApi(server.url, '/api/project-order/reset', {}, 'tab-b');
    assert.equal(resetB.status, 200);
    assert.deepEqual(resetB.json.projectOrder, [rootB], 'tab-b default follows its own candidates: history [B] with current B');
    assert.deepEqual(await orderOnDisk(dataDir), [rootB]);

    // tab-a still keeps A as a candidate through its current project, so the stored [B] is normalized for it to [A, B].
    const afterB = await getApi(server.url, '/api/session', 'tab-a');
    assert.equal(afterB.status, 200);
    assert.equal(afterB.json.root, rootA);
    assert.deepEqual(afterB.json.projectOrder, [rootA, rootB], 'missing current project is prepended for tab-a only');
  } finally {
    await server.close();
  }
});

test('HTTP reset on empty candidates and on an already-default order is idempotent with no error side effects', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-reset-idempotent-data-');
  const rootA = await makeWorkspace(t, 'matt-reset-idempotent-a-');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    const freshSession = await getApi(server.url, '/api/session', 'tab-empty');
    assert.equal(freshSession.status, 200);
    assert.deepEqual(freshSession.json.projectOrder, []);
    assert.equal((await readdir(dataDir)).includes(PROJECT_ORDER_FILENAME), false, 'no order file exists before the first candidate');

    const emptyFirst = await postApi(server.url, '/api/project-order/reset', {}, 'tab-empty');
    assert.equal(emptyFirst.status, 200);
    assert.deepEqual(emptyFirst.json, { projectOrder: [] });
    const emptySecond = await postApi(server.url, '/api/project-order/reset', {}, 'tab-empty');
    assert.equal(emptySecond.status, 200);
    assert.deepEqual(emptySecond.json, { projectOrder: [] });
    assert.equal((await readdir(dataDir)).includes(PROJECT_ORDER_FILENAME), false, 'empty reset does not create an order file');

    const selected = await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-1');
    assert.equal(selected.status, 200);
    assert.deepEqual(selected.json.projectOrder, [rootA]);
    const before = await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8');
    const equalReset = await postApi(server.url, '/api/project-order/reset', {}, 'tab-1');
    assert.equal(equalReset.status, 200);
    assert.deepEqual(equalReset.json, { projectOrder: [rootA] });
    assert.equal(await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8'), before, 'equal reset leaves the file untouched');

    const recentBefore = await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8');
    const session = await getApi(server.url, '/api/session', 'tab-1');
    assert.equal(session.json.root, rootA);
    assert.ok(session.json.recentWorkspaces.includes(rootA));
    assert.equal(await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8'), recentBefore);
  } finally {
    await server.close();
  }
});

test('HTTP reset write failure is a request error that keeps the old confirmed order readable and leaves no temp files; recovery overwrites with the default', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-reset-fault-data-');
  const rootA = await makeWorkspace(t, 'matt-reset-fault-a-');
  const rootB = await makeWorkspace(t, 'matt-reset-fault-b-');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-1');
    await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-2');
    const saved = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB] }, 'tab-1');
    assert.equal(saved.status, 200);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB]);
    const recentBefore = await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8');

    // Real filesystem fault: the target path is occupied by a directory, so the atomic replace must fail.
    await rm(path.join(dataDir, PROJECT_ORDER_FILENAME));
    await mkdir(path.join(dataDir, PROJECT_ORDER_FILENAME));
    const failed = await postApi(server.url, '/api/project-order/reset', {}, 'tab-1');
    assert.equal(failed.status, 500);
    assert.match(failed.json.error, /保存项目标签顺序失败/);
    assert.equal('projectOrder' in failed.json, false, 'a failed reset never returns a pseudo-success order');
    assert.deepEqual(await leftoverTemps(dataDir), []);
    assert.equal(await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8'), recentBefore);

    // While the order path is unreadable, the next read reports the default projection with a non-blocking error.
    const unreadable = await getApi(server.url, '/api/session', 'tab-1');
    assert.equal(unreadable.status, 200);
    assert.equal(unreadable.json.root, rootA);
    assert.deepEqual(unreadable.json.projectOrder, [rootB, rootA], 'unreadable order falls back to the default projection');
    assert.match(unreadable.json.projectOrderError, /保存项目标签顺序失败/);

    // Remove the fault and restore the previous confirmed content: the old confirmed order is readable again and
    // reset now succeeds, overwriting with the default.
    await rm(path.join(dataDir, PROJECT_ORDER_FILENAME), { recursive: true, force: true });
    await writeFile(path.join(dataDir, PROJECT_ORDER_FILENAME), `${JSON.stringify([rootA, rootB], null, 2)}\n`, 'utf8');
    const restoredSession = await getApi(server.url, '/api/session', 'tab-1');
    assert.equal(restoredSession.status, 200);
    assert.deepEqual(restoredSession.json.projectOrder, [rootA, rootB], 'the old confirmed order is back intact');
    assert.equal('projectOrderError' in restoredSession.json, false);

    const recovered = await postApi(server.url, '/api/project-order/reset', {}, 'tab-1');
    assert.equal(recovered.status, 200);
    assert.deepEqual(recovered.json.projectOrder, [rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootB, rootA]);
    assert.deepEqual(await leftoverTemps(dataDir), []);
  } finally {
    await server.close();
  }
});

test('HTTP reset on a read-only confirmed order file fails as a request error and keeps the old bytes', { skip: process.platform !== 'win32' }, async (t) => {
  const dataDir = await makeTempDir(t, 'matt-reset-ro-data-');
  const rootA = await makeWorkspace(t, 'matt-reset-ro-a-');
  const rootB = await makeWorkspace(t, 'matt-reset-ro-b-');
  await writeFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), `${JSON.stringify([rootB, rootA], null, 2)}\n`, 'utf8');
  await writeFile(path.join(dataDir, PROJECT_ORDER_FILENAME), `${JSON.stringify([rootA, rootB], null, 2)}\n`, 'utf8');
  await chmod(path.join(dataDir, PROJECT_ORDER_FILENAME), 0o444);
  t.after(() => chmod(path.join(dataDir, PROJECT_ORDER_FILENAME), 0o666).catch(() => {}));
  const before = await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    const session = await getApi(server.url, '/api/session', 'tab-ro');
    assert.equal(session.status, 200);
    assert.deepEqual(session.json.projectOrder, [rootA, rootB]);
    const failed = await postApi(server.url, '/api/project-order/reset', {}, 'tab-ro');
    assert.equal(failed.status, 500);
    assert.match(failed.json.error, /保存项目标签顺序失败/);
    assert.equal('projectOrder' in failed.json, false);
    assert.equal(await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8'), before, 'disk keeps the old confirmed order bytes');
    assert.deepEqual(await leftoverTemps(dataDir), []);

    await chmod(path.join(dataDir, PROJECT_ORDER_FILENAME), 0o666);
    const reset = await postApi(server.url, '/api/project-order/reset', {}, 'tab-ro');
    assert.equal(reset.status, 200);
    assert.deepEqual(reset.json.projectOrder, [rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootB, rootA]);
  } finally {
    await server.close();
  }
});

test('HTTP reset enforces same-origin, same-site and local host guards and rejects invalid requests without touching the order file', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-reset-sec-data-');
  const rootA = await makeWorkspace(t, 'matt-reset-sec-a-');
  const rootB = await makeWorkspace(t, 'matt-reset-sec-b-');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-1');
    await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-1');
    const saved = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB] }, 'tab-1');
    assert.equal(saved.status, 200);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB]);
    const before = await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8');

    const origin = new URL(server.url).origin;
    const body = JSON.stringify({});
    const baseHeaders = {
      'Content-Type': 'application/json',
      'X-Panel-Instance': 'tab-1',
    };

    const crossOrigin = await fetch(new URL('/api/project-order/reset', server.url), {
      method: 'POST',
      headers: { ...baseHeaders, Origin: 'http://evil.example', 'Sec-Fetch-Site': 'cross-site' },
      body,
    });
    assert.equal(crossOrigin.status, 403);

    const wrongSite = await fetch(new URL('/api/project-order/reset', server.url), {
      method: 'POST',
      headers: { ...baseHeaders, Origin: origin, 'Sec-Fetch-Site': 'cross-site' },
      body,
    });
    assert.equal(wrongSite.status, 403);

    const missingOrigin = await fetch(new URL('/api/project-order/reset', server.url), {
      method: 'POST',
      headers: baseHeaders,
      body,
    });
    assert.equal(missingOrigin.status, 403);

    const spoofedHost = await rawRequest(server.url, {
      pathname: '/api/project-order/reset',
      headers: { ...baseHeaders, Host: 'evil.example', Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      body,
    });
    assert.equal(spoofedHost.status, 403);
    assert.match(spoofedHost.json.error, /非本地/);

    const wrongContentType = await fetch(new URL('/api/project-order/reset', server.url), {
      method: 'POST',
      headers: { ...baseHeaders, 'Content-Type': 'text/plain', Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      body,
    });
    assert.equal(wrongContentType.status, 415);

    const badJson = await fetch(new URL('/api/project-order/reset', server.url), {
      method: 'POST',
      headers: { ...baseHeaders, Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      body: '{oops',
    });
    assert.equal(badJson.status, 400);

    const topLevelArray = await postApi(server.url, '/api/project-order/reset', [rootB, rootA], 'tab-1');
    assert.equal(topLevelArray.status, 400);

    const badHeader = await postApi(server.url, '/api/project-order/reset', {}, 'bad id!');
    assert.equal(badHeader.status, 400);

    const unknownInstance = await postApi(server.url, '/api/project-order/reset', {}, 'ghost-tab');
    assert.equal(unknownInstance.status, 409);
    assert.equal(unknownInstance.json.code, 'INSTANCE_EXPIRED');
    assert.equal('projectOrder' in unknownInstance.json, false);

    const getReset = await getApi(server.url, '/api/project-order/reset', 'tab-1');
    assert.equal(getReset.status, 404);

    assert.equal(await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8'), before, 'rejected requests never change or delete the order file');

    // Legacy callers without an instance header use the default instance (current root empty): default is recent history.
    const legacy = await postApi(server.url, '/api/project-order/reset', {});
    assert.equal(legacy.status, 200);
    assert.deepEqual(legacy.json.projectOrder, [rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootB, rootA]);
  } finally {
    await server.close();
  }
});
