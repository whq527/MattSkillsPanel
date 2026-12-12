import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { createPanelServer, isFetchBlockedPort } from '../server.mjs';

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

test('createPanelServer never hands out a port that fetch refuses to call', async (t) => {
  // port 0 由内核随机分配，可能命中 WHATWG 禁用端口（如 4045），node 的 fetch 会直接抛 bad port。
  assert.equal(isFetchBlockedPort(4045), true);
  assert.equal(isFetchBlockedPort(8080), false);

  const panels = [];
  t.after(async () => {
    await Promise.all(panels.map((panel) => panel.close()));
  });
  // 连续多次绑定才能覆盖随机分配：每次都必须落在可 fetch 的端口上，且服务可用。
  for (let i = 0; i < 20; i += 1) {
    const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
    panels.push(panel);
    const port = Number(new URL(panel.url).port);
    assert.equal(isFetchBlockedPort(port), false, `端口 ${port} 不能被 fetch 访问`);
    const response = await fetch(new URL('/api/skills', panel.url));
    assert.equal(response.status, 200);
    await panel.close();
    panels.pop();
  }

  // 显式指定禁用端口要明确报错，而不是绑上后让浏览器访问失败。
  await assert.rejects(
    () => createPanelServer({ dataDirectory: suiteDataDirectory, port: 4045 }),
    /端口 4045 被 fetch 规范列为禁用端口/,
  );
});

async function createSampleWorkspace(t, prefix, { feature, ticketTitle, ticketBody, handoffText } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  const feat = feature || 'demo-feature';
  await mkdir(path.join(root, '.scratch', feat, 'issues'), { recursive: true });
  await writeFile(
    path.join(root, '.scratch', feat, 'spec.md'),
    `# ${feat}\n\nStatus: open\n\nSpec body for ${feat}.\n`,
    'utf8',
  );
  await writeFile(
    path.join(root, '.scratch', feat, 'issues', '01-sample.md'),
    `# 1: ${ticketTitle || 'Sample ticket'}\n\nType: task\nStatus: ready-for-agent\n\n${ticketBody || 'Default body'}\n`,
    'utf8',
  );
  if (handoffText) {
    await mkdir(path.join(root, '.scratch', 'handoff'), { recursive: true });
    await writeFile(
      path.join(root, '.scratch', 'handoff', `20261201-220000-001-${feat}.md`),
      handoffText,
      'utf8',
    );
  }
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

test('two tab instances isolate workspace selection, refresh, read, search, open and handoff', async (t) => {
  const rootA = await createSampleWorkspace(t, 'matt-tab-a-', {
    feature: 'alpha',
    ticketTitle: 'Alpha Ticket',
    ticketBody: 'unique-alpha-keyword',
    handoffText: '# Alpha Handoff\n',
  });
  const rootB = await createSampleWorkspace(t, 'matt-tab-b-', {
    feature: 'beta',
    ticketTitle: 'Beta Ticket',
    ticketBody: 'unique-beta-keyword',
    handoffText: '# Beta Handoff\n',
  });

  const openedDirs = [];
  const openedFiles = [];
  const panel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    sessionWorkingDirectory: rootA,
    openDirectory: async (dir) => { openedDirs.push(dir); },
    openFile: async (filePath) => { openedFiles.push(filePath); },
  });
  t.after(() => panel.close());

  const selectA = await postApi(panel.url, '/api/select-root', { root: rootA }, 'tab-a');
  assert.equal(selectA.status, 200);
  assert.equal(selectA.json.root, rootA);

  const selectB = await postApi(panel.url, '/api/select-root', { root: rootB }, 'tab-b');
  assert.equal(selectB.status, 200);
  assert.equal(selectB.json.root, rootB);

  // Tab A must still be on rootA even after Tab B switched to rootB.
  const sessionA = await getApi(panel.url, '/api/session', 'tab-a');
  assert.equal(sessionA.status, 200);
  assert.equal(sessionA.json.root, rootA);

  const refreshA = await postApi(panel.url, '/api/refresh', {}, 'tab-a');
  assert.equal(refreshA.status, 200);
  assert.equal(refreshA.json.root, rootA);
  assert.equal(refreshA.json.tickets[0].title, 'Alpha Ticket');

  const searchA = await postApi(panel.url, '/api/search', { text: 'unique-alpha-keyword' }, 'tab-a');
  assert.equal(searchA.status, 200);
  assert.equal(searchA.json.totalHits, 1);

  const searchBForAlpha = await postApi(panel.url, '/api/search', { text: 'unique-alpha-keyword' }, 'tab-b');
  assert.equal(searchBForAlpha.status, 200);
  assert.equal(searchBForAlpha.json.totalHits, 0);

  const readA = await postApi(panel.url, '/api/read', { id: refreshA.json.tickets[0].id }, 'tab-a');
  assert.equal(readA.status, 200);
  assert.match(readA.json.markdown, /unique-alpha-keyword/);

  const readB = await postApi(panel.url, '/api/read', { id: selectB.json.tickets[0].id }, 'tab-b');
  assert.equal(readB.status, 200);
  assert.match(readB.json.markdown, /unique-beta-keyword/);

  const openDirA = await postApi(panel.url, '/api/open-workspace', {}, 'tab-a');
  assert.equal(openDirA.status, 200);
  const openDirB = await postApi(panel.url, '/api/open-workspace', {}, 'tab-b');
  assert.equal(openDirB.status, 200);
  assert.deepEqual(openedDirs, [rootA, rootB]);

  const openFileA = await postApi(panel.url, '/api/open-file', { id: refreshA.json.tickets[0].id }, 'tab-a');
  assert.equal(openFileA.status, 200);
  const openFileB = await postApi(panel.url, '/api/open-file', { id: selectB.json.tickets[0].id }, 'tab-b');
  assert.equal(openFileB.status, 200);
  assert.ok(openedFiles[0].startsWith(rootA));
  assert.ok(openedFiles[1].startsWith(rootB));

  const handoffA = await postApi(panel.url, '/api/handoff', {}, 'tab-a');
  assert.equal(handoffA.status, 200);
  assert.equal(handoffA.json.file, '20261201-220000-001-alpha.md');
  assert.ok(handoffA.json.path.startsWith(rootA));

  const handoffB = await postApi(panel.url, '/api/handoff', {}, 'tab-b');
  assert.equal(handoffB.status, 200);
  assert.equal(handoffB.json.file, '20261201-220000-001-beta.md');
  assert.ok(handoffB.json.path.startsWith(rootB));

  // Default instance (no header) stays untouched by tab B.
  assert.equal(await panel.getRoot(), rootA);
  const defaultSession = await getApi(panel.url, '/api/session');
  assert.equal(defaultSession.status, 200);
  assert.equal(defaultSession.json.root, rootA);
});

test('two tab instances on the same workspace remain independent', async (t) => {
  const rootA = await createSampleWorkspace(t, 'matt-same-', {
    feature: 'shared',
    ticketTitle: 'Initial Title',
    ticketBody: 'initial-token',
  });
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory, sessionWorkingDirectory: rootA });
  t.after(() => panel.close());

  const s1 = await getApi(panel.url, '/api/session', 'tab-1');
  const s2 = await getApi(panel.url, '/api/session', 'tab-2');
  assert.equal(s1.json.root, rootA);
  assert.equal(s2.json.root, rootA);

  // Update file on disk and refresh only tab-1; tab-2's cached search reflects its own snapshot until refreshed.
  await writeFile(
    path.join(rootA, '.scratch', 'shared', 'issues', '01-sample.md'),
    '# 1: Updated Title\n\nType: task\nStatus: ready-for-agent\n\nupdated-token\n',
    'utf8',
  );
  const r1 = await postApi(panel.url, '/api/refresh', {}, 'tab-1');
  assert.equal(r1.status, 200);
  assert.equal(r1.json.tickets[0].title, 'Updated Title');

  const search1 = await postApi(panel.url, '/api/search', { text: 'updated-token' }, 'tab-1');
  assert.equal(search1.json.totalHits, 1);

  const search2 = await postApi(panel.url, '/api/search', { text: 'initial-token' }, 'tab-2');
  assert.equal(search2.json.totalHits, 1);
});

test('GET / allows only whitelisted root query parameter and rejects others', async (t) => {
  const rootA = await createSampleWorkspace(t, 'matt-query-');
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory, sessionWorkingDirectory: rootA });
  t.after(() => panel.close());

  const okRoot = await fetch(new URL(`/?root=${encodeURIComponent(rootA)}`, panel.url));
  assert.equal(okRoot.status, 200);
  assert.match(await okRoot.text(), /<html/i);

  const okEmptyRoot = await fetch(new URL('/?root=', panel.url));
  assert.equal(okEmptyRoot.status, 200);

  const badExtra = await fetch(new URL(`/?root=${encodeURIComponent(rootA)}&extra=1`, panel.url));
  assert.equal(badExtra.status, 400);

  const badUnknown = await fetch(new URL('/?foo=bar', panel.url));
  assert.equal(badUnknown.status, 400);

  const badDuplicate = await fetch(new URL('/?root=a&root=b', panel.url));
  assert.equal(badDuplicate.status, 400);

  const badAssetQuery = await fetch(new URL('/client.js?root=a', panel.url));
  assert.equal(badAssetQuery.status, 400);

  const badApiQuery = await fetch(new URL('/api/session?root=a', panel.url));
  assert.equal(badApiQuery.status, 400);
});

test('LRU evicts least recently used tab instance and returns INSTANCE_EXPIRED for recovery', async (t) => {
  const rootA = await createSampleWorkspace(t, 'matt-lru-a-', { feature: 'fa', ticketBody: 'body-a' });
  const rootB = await createSampleWorkspace(t, 'matt-lru-b-', { feature: 'fb', ticketBody: 'body-b' });
  const rootC = await createSampleWorkspace(t, 'matt-lru-c-', { feature: 'fc', ticketBody: 'body-c' });

  const panel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    sessionWorkingDirectory: rootA,
    maxTabInstances: 2,
  });
  t.after(() => panel.close());

  await postApi(panel.url, '/api/select-root', { root: rootA }, 'tab-1');
  await postApi(panel.url, '/api/select-root', { root: rootB }, 'tab-2');

  // Touch tab-1 so tab-2 becomes least recently used.
  const touched = await postApi(panel.url, '/api/search', { text: 'body-a' }, 'tab-1');
  assert.equal(touched.status, 200);

  // Adding tab-3 should evict tab-2, keeping tab-1 and tab-3.
  const select3 = await postApi(panel.url, '/api/select-root', { root: rootC }, 'tab-3');
  assert.equal(select3.status, 200);

  // tab-1 is still alive.
  const alive1 = await postApi(panel.url, '/api/refresh', {}, 'tab-1');
  assert.equal(alive1.status, 200);
  assert.equal(alive1.json.root, rootA);

  // tab-2 was evicted -> returns 409 INSTANCE_EXPIRED.
  const expired2 = await postApi(panel.url, '/api/refresh', {}, 'tab-2');
  assert.equal(expired2.status, 409);
  assert.equal(expired2.json.code, 'INSTANCE_EXPIRED');

  // tab-2 recovers by re-selecting its known root.
  const remount2 = await postApi(panel.url, '/api/select-root', { root: rootB }, 'tab-2');
  assert.equal(remount2.status, 200);
  assert.equal(remount2.json.root, rootB);

  // Default instance (no header) is never evicted by tab churn.
  const defaultRefresh = await postApi(panel.url, '/api/refresh', {});
  assert.equal(defaultRefresh.status, 200);
  assert.equal(defaultRefresh.json.root, rootA);
});

test('POST /api/instance/release frees tab instance and ignores unknown or repeated releases', async (t) => {
  const rootA = await createSampleWorkspace(t, 'matt-release-');
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory, sessionWorkingDirectory: rootA });
  t.after(() => panel.close());

  await postApi(panel.url, '/api/select-root', { root: rootA }, 'tab-rel');
  const released = await postApi(panel.url, '/api/instance/release', { instanceId: 'tab-rel' });
  assert.equal(released.status, 200);
  assert.equal(released.json.released, true);

  // Repeated release is safely ignored.
  const repeated = await postApi(panel.url, '/api/instance/release', { instanceId: 'tab-rel' });
  assert.equal(repeated.status, 200);
  assert.equal(repeated.json.released, false);

  // Subsequent stateful request from released tab signals INSTANCE_EXPIRED.
  const afterRelease = await postApi(panel.url, '/api/refresh', {}, 'tab-rel');
  assert.equal(afterRelease.status, 409);
  assert.equal(afterRelease.json.code, 'INSTANCE_EXPIRED');
});

test('createPanelServer validates port option and rejects occupied ports with EADDRINUSE', async (t) => {
  await assert.rejects(() => createPanelServer({ port: -1 }), TypeError);
  await assert.rejects(() => createPanelServer({ port: 65536 }), TypeError);
  await assert.rejects(() => createPanelServer({ port: 3.14 }), TypeError);
  await assert.rejects(() => createPanelServer({ port: '3000' }), TypeError);
  await assert.rejects(() => createPanelServer({ maxTabInstances: 0 }), TypeError);

  const freePort = await reserveFreePort();
  const panel1 = await createPanelServer({ dataDirectory: suiteDataDirectory, port: freePort });
  t.after(() => panel1.close());
  assert.equal(Number(new URL(panel1.url).port), freePort);

  await assert.rejects(
    () => createPanelServer({ dataDirectory: suiteDataDirectory, port: freePort }),
    (error) => error && error.code === 'EADDRINUSE',
  );
});

test('server serves tab-instance.mjs, rejects invalid X-Panel-Instance, and invalid select-root does not evict LRU', async (t) => {
  const rootA = await createSampleWorkspace(t, 'matt-edge-');
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory, sessionWorkingDirectory: rootA, maxTabInstances: 1 });
  t.after(() => panel.close());

  const moduleRes = await fetch(new URL('/tab-instance.mjs', panel.url));
  assert.equal(moduleRes.status, 200);
  assert.match(moduleRes.headers.get('content-type') || '', /text\/javascript/);

  const badHeader = await getApi(panel.url, '/api/session', 'invalid header/..');
  assert.equal(badHeader.status, 400);

  const badRelease = await postApi(panel.url, '/api/instance/release', { instanceId: 'bad id/..' });
  assert.equal(badRelease.status, 400);

  // Occupy the single LRU slot with healthy tab-1.
  const healthy = await postApi(panel.url, '/api/select-root', { root: rootA }, 'tab-1');
  assert.equal(healthy.status, 200);

  // An invalid select-root from a new tab fails with 400 and does NOT evict tab-1.
  const missingDir = path.join(os.tmpdir(), `matt-nonexistent-${process.pid}-${Date.now()}`);
  const invalidSelect = await postApi(panel.url, '/api/select-root', { root: missingDir }, 'tab-invalid');
  assert.equal(invalidSelect.status, 400);

  const tab1StillAlive = await postApi(panel.url, '/api/refresh', {}, 'tab-1');
  assert.equal(tab1StillAlive.status, 200);
  assert.equal(tab1StillAlive.json.root, rootA);

  // Meanwhile, a fresh tab visiting /api/session without ?root= inherits rootA.
  const freshTab = await getApi(panel.url, '/api/session', 'tab-fresh');
  assert.equal(freshTab.status, 200);
  assert.equal(freshTab.json.root, rootA);
});
