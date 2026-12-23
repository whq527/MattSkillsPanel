import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createPanelServer } from '../server.mjs';
import { PROJECT_ORDER_FILENAME } from '../project-order.mjs';
import { RECENT_WORKSPACES_FILENAME } from '../recent-workspaces.mjs';
import {
  getApi,
  leftoverTemps,
  makeTempDir,
  makeWorkspace,
  orderOnDisk,
  postApi,
  rawRequest,
  recentOnDisk,
} from './panel-http-harness.mjs';

test('HTTP explicit save overwrites the complete normalized order, persists across restart, and leaves current, recent history and scan snapshot unchanged', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-save-data-');
  const rootA = await makeWorkspace(t, 'matt-save-a-', 'alpha');
  const rootB = await makeWorkspace(t, 'matt-save-b-', 'beta');
  const rootC = await makeWorkspace(t, 'matt-save-c-', 'gamma');

  const server1 = await createPanelServer({ dataDirectory: dataDir });
  try {
    for (const root of [rootA, rootB, rootC]) {
      const selected = await postApi(server1.url, '/api/select-root', { root }, 'tab-1');
      assert.equal(selected.status, 200);
    }
    assert.deepEqual(await recentOnDisk(dataDir), [rootC, rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootB, rootA]);
    const beforeSession = await getApi(server1.url, '/api/session', 'tab-1');
    assert.equal(beforeSession.json.root, rootC);
    assert.equal(beforeSession.json.tickets.length, 1);
    const beforeRecent = await recentOnDisk(dataDir);

    // 显式保存完整顺序：重复项清洗后按候选集规范化，整体覆盖磁盘。
    const saved = await postApi(server1.url, '/api/project-order', {
      projectOrder: [`  ${rootA}  `, rootB, rootA, rootC, rootB],
    }, 'tab-1');
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.projectOrder, [rootA, rootB, rootC]);
    assert.deepEqual(saved.json.recentWorkspaces, [rootC, rootB, rootA], '保存响应回传磁盘最新最近历史');
    assert.equal('projectOrderError' in saved.json, false);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB, rootC]);
    assert.deepEqual(await recentOnDisk(dataDir), beforeRecent, '显式保存不改写最近工作区历史');

    const afterSession = await getApi(server1.url, '/api/session', 'tab-1');
    assert.equal(afterSession.status, 200);
    assert.equal(afterSession.json.root, rootC, '保存顺序不切换当前项目');
    assert.equal(afterSession.json.workspaceSource, beforeSession.json.workspaceSource);
    assert.equal(afterSession.json.tickets.length, beforeSession.json.tickets.length);
    assert.equal(afterSession.json.tickets[0].id, beforeSession.json.tickets[0].id);
    assert.deepEqual(afterSession.json.projectOrder, [rootA, rootB, rootC]);
    assert.deepEqual(afterSession.json.recentWorkspaces, [rootC, rootB, rootA]);

    // 缺少的候选按最新最近历史补在最前；不在候选集里的提交项被剔除。
    const partial = await postApi(server1.url, '/api/project-order', {
      projectOrder: [rootB, 'D:\\Not-A-Candidate\\Ghost'],
    }, 'tab-1');
    assert.equal(partial.status, 200);
    assert.deepEqual(partial.json.projectOrder, [rootC, rootA, rootB], '缺失项按最近历史从新到旧前置；未知项剔除');
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootA, rootB]);

    // 再次完整保存用于重启断言。
    const finalSave = await postApi(server1.url, '/api/project-order', {
      projectOrder: [rootC, rootA, rootB],
    }, 'tab-1');
    assert.equal(finalSave.status, 200);
    assert.deepEqual(finalSave.json.projectOrder, [rootC, rootA, rootB]);
  } finally {
    await server1.close();
  }

  const server2 = await createPanelServer({ dataDirectory: dataDir });
  try {
    assert.notEqual(new URL(server2.url).port, new URL(server1.url).port);
    const restarted = await getApi(server2.url, '/api/session', 'tab-2');
    assert.equal(restarted.status, 200);
    assert.deepEqual(restarted.json.projectOrder, [rootC, rootA, rootB]);
    assert.deepEqual(restarted.json.recentWorkspaces, [rootC, rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootA, rootB]);
  } finally {
    await server2.close();
  }
});

test('multi-tab shared data directory: last successful explicit save wins and every next response returns the latest disk order', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-save-multi-data-');
  const rootA = await makeWorkspace(t, 'matt-save-multi-a-');
  const rootB = await makeWorkspace(t, 'matt-save-multi-b-');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    const selectA = await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-a');
    assert.equal(selectA.status, 200);
    const selectB = await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-b');
    assert.equal(selectB.status, 200);
    assert.deepEqual(selectB.json.recentWorkspaces, [rootB, rootA]);
    assert.deepEqual(selectB.json.projectOrder, [rootB, rootA]);

    // 标签页 A 保存 [A, B]；它自己的当前仍是 A，未触碰任何视图快照。
    const savedByA = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB] }, 'tab-a');
    assert.equal(savedByA.status, 200);
    assert.deepEqual(savedByA.json.projectOrder, [rootA, rootB]);
    assert.deepEqual(savedByA.json.recentWorkspaces, [rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB]);

    // 标签页 B 的下一次会话响应看到磁盘最新顺序，而不是自己的陈旧内存顺序。
    const sessionB = await getApi(server.url, '/api/session', 'tab-b');
    assert.equal(sessionB.status, 200);
    assert.equal(sessionB.json.root, rootB);
    assert.deepEqual(sessionB.json.projectOrder, [rootA, rootB]);
    assert.deepEqual(sessionB.json.recentWorkspaces, [rootB, rootA]);

    // 标签页 B 随后显式保存 [B, A]：最后成功写入者生效。
    const savedByB = await postApi(server.url, '/api/project-order', { projectOrder: [rootB, rootA] }, 'tab-b');
    assert.equal(savedByB.status, 200);
    assert.deepEqual(savedByB.json.projectOrder, [rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootB, rootA]);
    const sessionA = await getApi(server.url, '/api/session', 'tab-a');
    assert.equal(sessionA.status, 200);
    assert.equal(sessionA.json.root, rootA);
    assert.deepEqual(sessionA.json.projectOrder, [rootB, rootA]);
    assert.deepEqual(sessionA.json.recentWorkspaces, [rootB, rootA], '保存不改变最近历史');
  } finally {
    await server.close();
  }
});

test('HTTP explicit save rejects non-arrays, non-string entries, blank roots, bad headers and unknown instances without writing anything', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-save-invalid-data-');
  const rootA = await makeWorkspace(t, 'matt-save-invalid-a-');
  const rootB = await makeWorkspace(t, 'matt-save-invalid-b-');
  const rootC = await makeWorkspace(t, 'matt-save-invalid-c-');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    for (const root of [rootA, rootB, rootC]) {
      const selected = await postApi(server.url, '/api/select-root', { root }, 'tab-1');
      assert.equal(selected.status, 200);
    }
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootB, rootA]);
    const orderBefore = await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8');
    const recentBefore = await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8');

    const invalidBodies = [
      {},
      { order: [rootA, rootB] },
      { projectOrder: null },
      { projectOrder: 42 },
      { projectOrder: true },
      { projectOrder: 'not-an-array' },
      { projectOrder: { 0: rootA } },
      { projectOrder: [rootA, 42] },
      { projectOrder: [rootA, null] },
      { projectOrder: [rootA, undefined] },
      { projectOrder: [rootA, ''] },
      { projectOrder: [rootA, '   '] },
      { projectOrder: [rootA, { root: rootB }] },
      { projectOrder: [rootA, true] },
      { projectOrder: [rootA, ['nested']] },
    ];
    for (const body of invalidBodies) {
      const rejected = await postApi(server.url, '/api/project-order', body, 'tab-1');
      assert.equal(rejected.status, 400, `body: ${JSON.stringify(body)}`);
      assert.equal(typeof rejected.json.error, 'string');
      assert.equal('projectOrder' in rejected.json, false);
    }

    // 顶层不是对象（直接数组）在 JSON 读取层被拒。
    const topLevelArray = await postApi(server.url, '/api/project-order', [rootA, rootB], 'tab-1');
    assert.equal(topLevelArray.status, 400);

    // 无效/未知实例头：被拒绝且不写盘。
    const badHeader = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB, rootC] }, 'bad id!');
    assert.equal(badHeader.status, 400);
    const unknownInstance = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB, rootC] }, 'ghost-tab');
    assert.equal(unknownInstance.status, 409);
    assert.equal(unknownInstance.json.code, 'INSTANCE_EXPIRED');
    for (const missing of [undefined, '']) {
      const missingHeader = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB, rootC] }, missing);
      assert.equal(missingHeader.status, 400, `missing/blank instance header (${JSON.stringify(missing)})`);
      assert.equal(typeof missingHeader.json.error, 'string');
      assert.equal('projectOrder' in missingHeader.json, false);
    }

    assert.equal(await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8'), orderBefore, '所有被拒请求不改顺序文件');
    assert.equal(await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8'), recentBefore, '所有被拒请求不改最近历史');
    assert.deepEqual(await leftoverTemps(dataDir), []);
    const session = await getApi(server.url, '/api/session', 'tab-1');
    assert.equal(session.json.root, rootC);
    assert.deepEqual(session.json.projectOrder, [rootC, rootB, rootA]);
  } finally {
    await server.close();
  }
});

test('HTTP explicit save enforces same-origin, same-site and local host guards', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-save-sec-data-');
  const rootA = await makeWorkspace(t, 'matt-save-sec-a-');
  const rootB = await makeWorkspace(t, 'matt-save-sec-b-');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-1');
    await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-1');
    assert.deepEqual(await orderOnDisk(dataDir), [rootB, rootA]);
    const origin = new URL(server.url).origin;
    const body = JSON.stringify({ projectOrder: [rootA, rootB] });
    const baseHeaders = {
      'Content-Type': 'application/json',
      'X-Panel-Instance': 'tab-1',
      'Content-Length': Buffer.byteLength(body),
    };

    const crossOrigin = await fetch(new URL('/api/project-order', server.url), {
      method: 'POST',
      headers: { ...baseHeaders, Origin: 'http://evil.example', 'Sec-Fetch-Site': 'cross-site' },
      body,
    });
    assert.equal(crossOrigin.status, 403);

    const wrongSite = await fetch(new URL('/api/project-order', server.url), {
      method: 'POST',
      headers: { ...baseHeaders, Origin: origin, 'Sec-Fetch-Site': 'cross-site' },
      body,
    });
    assert.equal(wrongSite.status, 403);

    const missingOrigin = await fetch(new URL('/api/project-order', server.url), {
      method: 'POST',
      headers: baseHeaders,
      body,
    });
    assert.equal(missingOrigin.status, 403);

    const spoofedHost = await rawRequest(server.url, {
      pathname: '/api/project-order',
      headers: { ...baseHeaders, Host: 'evil.example', Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      body,
    });
    assert.equal(spoofedHost.status, 403);
    assert.match(spoofedHost.json.error, /非本地/);

    const wrongContentType = await fetch(new URL('/api/project-order', server.url), {
      method: 'POST',
      headers: { ...baseHeaders, 'Content-Type': 'text/plain', Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      body,
    });
    assert.equal(wrongContentType.status, 415);

    assert.deepEqual(await orderOnDisk(dataDir), [rootB, rootA], '被拒的跨源/本地校验请求不改顺序文件');
  } finally {
    await server.close();
  }
});

test('HTTP explicit save write failure returns a request error, keeps the confirmed order readable and leaves no temp files; a later save recovers', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-save-fault-data-');
  const rootA = await makeWorkspace(t, 'matt-save-fault-a-');
  const rootB = await makeWorkspace(t, 'matt-save-fault-b-');
  const rootC = await makeWorkspace(t, 'matt-save-fault-c-');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    for (const root of [rootA, rootB, rootC]) {
      const selected = await postApi(server.url, '/api/select-root', { root }, 'tab-1');
      assert.equal(selected.status, 200);
    }
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootB, rootA]);
    const recentBefore = await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8');

    // 真实文件系统故障：目标路径被目录占据，原子替换必然失败。
    await rm(path.join(dataDir, PROJECT_ORDER_FILENAME));
    await mkdir(path.join(dataDir, PROJECT_ORDER_FILENAME));

    const failed = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB, rootC] }, 'tab-1');
    assert.equal(failed.status, 500);
    assert.match(failed.json.error, /保存项目标签顺序失败/);
    assert.equal('projectOrder' in failed.json, false, '显式保存失败不得返回看似成功的新顺序');
    assert.deepEqual(await leftoverTemps(dataDir), [], '失败后不残留临时文件');
    assert.equal(await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8'), recentBefore);

    // 该实例下一次会话读取仍返回操作前已确认的顺序（写盘失败只附带非阻塞错误，不改顺序）。
    const session = await getApi(server.url, '/api/session', 'tab-1');
    assert.equal(session.status, 200);
    assert.equal(session.json.root, rootC);
    assert.deepEqual(session.json.projectOrder, [rootC, rootB, rootA]);
    assert.match(session.json.projectOrderError, /保存项目标签顺序失败/);

    // 故障解除后的成功保存覆盖写回。
    await rm(path.join(dataDir, PROJECT_ORDER_FILENAME), { recursive: true, force: true });
    const recovered = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB, rootC] }, 'tab-1');
    assert.equal(recovered.status, 200);
    assert.deepEqual(recovered.json.projectOrder, [rootA, rootB, rootC]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB, rootC]);
    assert.deepEqual(await leftoverTemps(dataDir), []);
  } finally {
    await server.close();
  }
});

test('HTTP explicit save on a read-only confirmed order file fails as a request error and keeps the old file bytes', { skip: process.platform !== 'win32' }, async (t) => {
  const dataDir = await makeTempDir(t, 'matt-save-ro-data-');
  const rootA = await makeWorkspace(t, 'matt-save-ro-a-');
  const rootB = await makeWorkspace(t, 'matt-save-ro-b-');
  await writeFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), `${JSON.stringify([rootB, rootA], null, 2)}\n`, 'utf8');
  await writeFile(path.join(dataDir, PROJECT_ORDER_FILENAME), `${JSON.stringify([rootB, rootA], null, 2)}\n`, 'utf8');
  await chmod(path.join(dataDir, PROJECT_ORDER_FILENAME), 0o444);
  t.after(() => chmod(path.join(dataDir, PROJECT_ORDER_FILENAME), 0o666).catch(() => {}));
  const before = await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    const session = await getApi(server.url, '/api/session', 'tab-ro');
    assert.equal(session.status, 200);
    const failed = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB] }, 'tab-ro');
    assert.equal(failed.status, 500);
    assert.match(failed.json.error, /保存项目标签顺序失败/);
    assert.equal(await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8'), before, '磁盘仍是操作前内容');
    assert.deepEqual(await leftoverTemps(dataDir), []);

    await chmod(path.join(dataDir, PROJECT_ORDER_FILENAME), 0o666);
    const saved = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB] }, 'tab-ro');
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.projectOrder, [rootA, rootB]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB]);
  } finally {
    await server.close();
  }
});

test('HTTP explicit save requires a valid initiating instance context and never falls back to the default instance', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-save-legacy-data-');
  const rootA = await makeWorkspace(t, 'matt-save-legacy-a-');
  const rootB = await makeWorkspace(t, 'matt-save-legacy-b-');
  await writeFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), `${JSON.stringify([rootB, rootA], null, 2)}\n`, 'utf8');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    const before = await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8');
    assert.deepEqual(JSON.parse(before), [rootB, rootA], '启动时按最近历史种子生成默认顺序');
    const missing = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB] });
    assert.equal(missing.status, 400, '缺少实例头必须被拒绝');
    assert.equal(typeof missing.json.error, 'string');
    const blank = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB] }, '');
    assert.equal(blank.status, 400, '空白实例头必须被拒绝');
    assert.equal(await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8'), before, '被拒请求不写顺序文件');
    assert.deepEqual(await recentOnDisk(dataDir), [rootB, rootA], '被拒请求不改最近历史');
    assert.deepEqual(await leftoverTemps(dataDir), []);

    const session = await getApi(server.url, '/api/session', 'tab-save');
    assert.equal(session.status, 200);
    const saved = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB] }, 'tab-save');
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.projectOrder, [rootA, rootB]);
    assert.deepEqual(saved.json.recentWorkspaces, [rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB]);
  } finally {
    await server.close();
  }
});

test('HTTP save and reset responses carry freshly-read recent history so a stale tab can show projects added in another tab', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-save-membership-data-');
  const rootA = await makeWorkspace(t, 'matt-save-membership-a-');
  const rootB = await makeWorkspace(t, 'matt-save-membership-b-');
  const rootC = await makeWorkspace(t, 'matt-save-membership-c-');
  const rootD = await makeWorkspace(t, 'matt-save-membership-d-');

  const server = await createPanelServer({ dataDirectory: dataDir, sessionWorkingDirectory: rootA });
  try {
    await getApi(server.url, '/api/session', 'tab-a');
    for (const root of [rootA, rootB, rootC]) {
      const selected = await postApi(server.url, '/api/select-root', { root }, 'tab-a');
      assert.equal(selected.status, 200);
    }
    // tab-b 选择了新项目 D：磁盘历史/顺序都包含 D，而 tab-a 的本地最近历史仍是 [C, B, A]。
    const selectedD = await postApi(server.url, '/api/select-root', { root: rootD }, 'tab-b');
    assert.equal(selectedD.status, 200);
    assert.deepEqual(selectedD.json.recentWorkspaces, [rootD, rootC, rootB, rootA]);
    assert.deepEqual(selectedD.json.projectOrder, [rootD, rootC, rootB, rootA]);
    const recentBefore = await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8');

    const saved = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB, rootC] }, 'tab-a');
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.recentWorkspaces, [rootD, rootC, rootB, rootA], '保存响应回传只读的最新磁盘历史');
    assert.deepEqual(saved.json.projectOrder, [rootD, rootA, rootB, rootC], '缺失的新候选 D 按最近历史排最前');
    assert.equal(await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8'), recentBefore, '保存不写最近历史');
    assert.deepEqual(await recentOnDisk(dataDir), [rootD, rootC, rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootD, rootA, rootB, rootC]);

    const reset = await postApi(server.url, '/api/project-order/reset', {}, 'tab-a');
    assert.equal(reset.status, 200);
    assert.deepEqual(reset.json.recentWorkspaces, [rootD, rootC, rootB, rootA], '恢复默认响应同样回传最新磁盘历史');
    assert.deepEqual(reset.json.projectOrder, [rootD, rootC, rootB, rootA]);
    assert.equal(await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8'), recentBefore, '恢复默认不写最近历史');
  } finally {
    await server.close();
  }
});
