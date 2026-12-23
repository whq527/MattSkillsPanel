import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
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

test('HTTP remove with instance context: non-current leaves immediately, current stays until that view switches, then re-enters history on reload', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-remove-data-');
  const rootA = await makeWorkspace(t, 'matt-remove-a-');
  const rootB = await makeWorkspace(t, 'matt-remove-b-');
  const rootC = await makeWorkspace(t, 'matt-remove-c-');

  const server = await createPanelServer({ dataDirectory: dataDir, sessionWorkingDirectory: rootA });
  let serverForRestart = null;
  try {
    const selectB = await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-1');
    assert.equal(selectB.status, 200);
    assert.deepEqual(selectB.json.projectOrder, [rootB, rootA]);
    const selectC = await postApi(server.url, '/api/select-root', { root: rootC }, 'tab-1');
    assert.equal(selectC.status, 200);
    assert.deepEqual(selectC.json.projectOrder, [rootC, rootB, rootA]);
    assert.deepEqual(selectC.json.recentWorkspaces, [rootC, rootB, rootA]);

    // 移除非当前项目 B（当前 C）：立即离开历史、候选与顺序文件，其余相对顺序不变。
    const removedB = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootB }, 'tab-1');
    assert.equal(removedB.status, 200);
    assert.deepEqual(removedB.json.workspaces, [rootC, rootA]);
    assert.deepEqual(removedB.json.projectOrder, [rootC, rootA]);
    assert.equal('projectOrderError' in removedB.json, false);
    assert.deepEqual(await recentOnDisk(dataDir), [rootC, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootA]);

    // 切到 A（已是当前）：顺序不变；再移除当前 A：历史去掉 A，但标签/顺序原位保留。
    const selectA = await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-1');
    assert.equal(selectA.status, 200);
    assert.deepEqual(selectA.json.projectOrder, [rootC, rootA]);
    const removedCurrentA = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootA }, 'tab-1');
    assert.equal(removedCurrentA.status, 200);
    assert.deepEqual(removedCurrentA.json.workspaces, [rootC]);
    assert.deepEqual(removedCurrentA.json.projectOrder, [rootC, rootA], '当前项目被移除后仍因当前身份留在候选与顺序原位');
    assert.deepEqual(await recentOnDisk(dataDir), [rootC]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootA], '当前项暂留时顺序文件不剔除 A');

    const sessionWhileCurrent = await getApi(server.url, '/api/session', 'tab-1');
    assert.equal(sessionWhileCurrent.status, 200);
    assert.equal(sessionWhileCurrent.json.root, rootA);
    assert.deepEqual(sessionWhileCurrent.json.recentWorkspaces, [rootC], '当前项目已不在最近历史（客户端据此隐藏 ×）');
    assert.deepEqual(sessionWhileCurrent.json.projectOrder, [rootC, rootA], '当前仍保留原位');

    // 手动切到 C：旧当前 A 离开候选，顺序文件才清理 A。
    const switchToC = await postApi(server.url, '/api/select-root', { root: rootC }, 'tab-1');
    assert.equal(switchToC.status, 200);
    assert.deepEqual(switchToC.json.recentWorkspaces, [rootC]);
    assert.deepEqual(switchToC.json.projectOrder, [rootC]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootC], '切走后旧当前才从顺序文件剔除');

    // 重新选回 A：按新加入排第一。
    const reselectA = await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-1');
    assert.equal(reselectA.status, 200);
    assert.deepEqual(reselectA.json.recentWorkspaces, [rootA, rootC]);
    assert.deepEqual(reselectA.json.projectOrder, [rootA, rootC], '重新进入候选集按新项目排第一');
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootC]);

    // 再移除当前 A，然后模拟带 ?root=A 的刷新：选择即记录，A 重新入史并置顶。
    const removeAgain = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootA }, 'tab-1');
    assert.equal(removeAgain.status, 200);
    assert.deepEqual(removeAgain.json.workspaces, [rootC]);
    assert.deepEqual(removeAgain.json.projectOrder, [rootA, rootC]);
    const reloaded = await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-2');
    assert.equal(reloaded.status, 200);
    assert.deepEqual(reloaded.json.recentWorkspaces, [rootA, rootC], '刷新经 URL 确认当前项目会重新入最近历史并置顶');
    assert.deepEqual(reloaded.json.projectOrder, [rootA, rootC]);
    assert.deepEqual(await recentOnDisk(dataDir), [rootA, rootC]);

    // 再移除当前 A（tab-2），关闭后用同一数据目录、sessionWorkingDirectory=A 重启：自动发现补记入史并置顶。
    const removeForRestart = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootA }, 'tab-2');
    assert.equal(removeForRestart.status, 200);
    assert.deepEqual(removeForRestart.json.workspaces, [rootC]);
    assert.deepEqual(removeForRestart.json.projectOrder, [rootA, rootC]);
    await server.close();

    serverForRestart = await createPanelServer({ dataDirectory: dataDir, sessionWorkingDirectory: rootA });
    assert.deepEqual(await recentOnDisk(dataDir), [rootA, rootC], '重启自动发现当前项目会补记进最近历史并置顶');
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootC]);
    const restartedSession = await getApi(serverForRestart.url, '/api/session', 'tab-3');
    assert.equal(restartedSession.status, 200);
    assert.equal(restartedSession.json.root, rootA);
    assert.deepEqual(restartedSession.json.recentWorkspaces, [rootA, rootC]);
    assert.deepEqual(restartedSession.json.projectOrder, [rootA, rootC]);
  } finally {
    await server.close();
    await serverForRestart?.close();
  }
});

test('HTTP remove judges "current" by the requesting instance: another view keeps its current project as a tab without history', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-remove-inst-data-');
  const rootX = await makeWorkspace(t, 'matt-remove-inst-x-');
  const rootY = await makeWorkspace(t, 'matt-remove-inst-y-');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    const selectX = await postApi(server.url, '/api/select-root', { root: rootX }, 'tab-a');
    assert.equal(selectX.status, 200);
    const selectY = await postApi(server.url, '/api/select-root', { root: rootY }, 'tab-b');
    assert.equal(selectY.status, 200);
    assert.deepEqual(selectY.json.projectOrder, [rootY, rootX]);
    assert.deepEqual(selectY.json.recentWorkspaces, [rootY, rootX]);

    // tab-b 的当前是 Y，因此从 tab-b 移除 X 按非当前处理：X 立即离开历史与顺序。
    const removedByB = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootX }, 'tab-b');
    assert.equal(removedByB.status, 200);
    assert.deepEqual(removedByB.json.workspaces, [rootY]);
    assert.deepEqual(removedByB.json.projectOrder, [rootY], '对发起实例 tab-b 而言 X 不是当前项，立即剔除');
    assert.deepEqual(await orderOnDisk(dataDir), [rootY]);

    // tab-a 的当前仍是 X：它不在历史里，但仍是该视图的候选标签（无 ×），下次会话读取按缺失当前项规则放最前。
    const sessionA = await getApi(server.url, '/api/session', 'tab-a');
    assert.equal(sessionA.status, 200);
    assert.equal(sessionA.json.root, rootX);
    assert.deepEqual(sessionA.json.recentWorkspaces, [rootY]);
    assert.deepEqual(sessionA.json.projectOrder, [rootX, rootY], 'X 对 tab-a 仍是当前候选；其他视图的删除不关闭它');

    // tab-a 手动切到 Y 后，旧当前 X 才离开候选并写回磁盘。
    const switchA = await postApi(server.url, '/api/select-root', { root: rootY }, 'tab-a');
    assert.equal(switchA.status, 200);
    assert.deepEqual(switchA.json.recentWorkspaces, [rootY]);
    assert.deepEqual(switchA.json.projectOrder, [rootY]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootY]);
  } finally {
    await server.close();
  }
});

test('removal succeeds with a candidate projection when cleaning project-order.json fails; the next successful write removes the stale entry', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-remove-fault-data-');
  const rootA = await makeWorkspace(t, 'matt-remove-fault-a-');
  const rootB = await makeWorkspace(t, 'matt-remove-fault-b-');
  const rootC = await makeWorkspace(t, 'matt-remove-fault-c-');

  // 先建立一份已确认顺序 [C, B, A]。
  const seedServer = await createPanelServer({ dataDirectory: dataDir });
  try {
    for (const root of [rootA, rootB, rootC]) {
      const selected = await postApi(seedServer.url, '/api/select-root', { root }, 'tab-seed');
      assert.equal(selected.status, 200);
    }
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootB, rootA]);
  } finally {
    await seedServer.close();
  }

  // 真实文件系统故障：project-order.json 目标路径变成目录，原子重命名必然失败。
  await rm(path.join(dataDir, PROJECT_ORDER_FILENAME));
  await mkdir(path.join(dataDir, PROJECT_ORDER_FILENAME));

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    const session = await getApi(server.url, '/api/session', 'tab-fault');
    assert.equal(session.status, 200);
    assert.deepEqual(session.json.recentWorkspaces, [rootC, rootB, rootA]);
    assert.deepEqual(session.json.projectOrder, [rootC, rootB, rootA], '读不到顺序文件时按最近历史种子显示');
    assert.match(session.json.projectOrderError, /保存项目标签顺序失败/);

    const selectedA = await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-fault');
    assert.equal(selectedA.status, 200);
    assert.equal(selectedA.json.root, rootA);
    assert.deepEqual(selectedA.json.projectOrder, [rootA, rootC, rootB], '选择仍成功并返回内存规范投影');
    assert.match(selectedA.json.projectOrderError, /保存项目标签顺序失败/);

    // 移除当前项目 A：主操作（最近历史）照常落盘；顺序清理写盘失败只给非阻塞错误，投影仍保留 A 且不含已移除的其他项。
    const removedCurrent = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootA }, 'tab-fault');
    assert.equal(removedCurrent.status, 200, '顺序清理失败不撤销已成功的移除');
    assert.deepEqual(removedCurrent.json.workspaces, [rootC, rootB]);
    assert.deepEqual(removedCurrent.json.projectOrder, [rootA, rootC, rootB], '当前项仍因当前身份留在候选；不复活已离开项');
    assert.match(removedCurrent.json.projectOrderError, /保存项目标签顺序失败/);
    assert.deepEqual(await recentOnDisk(dataDir), [rootC, rootB], '最近历史已成功落盘');
    assert.deepEqual((await readdir(dataDir)).filter((name) => name.startsWith('.project-order-')), [], '失败后不残留临时文件');

    // 移除一个不在历史里的根（已删项目）不应产生变化，也不该复活任何条目。
    const removedMissing = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootB }, 'tab-fault');
    assert.equal(removedMissing.status, 200);
    assert.deepEqual(removedMissing.json.workspaces, [rootC]);
    assert.deepEqual(removedMissing.json.projectOrder, [rootA, rootC], '移除 B 后的规范投影不含 B');
    assert.match(removedMissing.json.projectOrderError, /保存项目标签顺序失败/);

    // 故障解除：下一次成功选择把规范投影写回磁盘，旧条目被清掉、不复活。
    await rm(path.join(dataDir, PROJECT_ORDER_FILENAME), { recursive: true, force: true });
    const selectedC = await postApi(server.url, '/api/select-root', { root: rootC }, 'tab-fault');
    assert.equal(selectedC.status, 200);
    assert.equal('projectOrderError' in selectedC.json, false);
    assert.deepEqual(selectedC.json.recentWorkspaces, [rootC]);
    assert.deepEqual(selectedC.json.projectOrder, [rootC]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootC], '后续成功写入清掉磁盘旧条目且不复活已移除项');
    assert.equal(existsSync(path.join(dataDir, PROJECT_ORDER_FILENAME)), true);
  } finally {
    await server.close();
  }
});

test('HTTP remove rejects cross-origin, invalid roots, invalid or unknown instance headers, and keeps old header-less callers working', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-remove-sec-data-');
  const rootA = await makeWorkspace(t, 'matt-remove-sec-a-');
  const rootB = await makeWorkspace(t, 'matt-remove-sec-b-');

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-1');
    const selectedB = await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-1');
    assert.deepEqual(selectedB.json.recentWorkspaces, [rootB, rootA]);

    const origin = new URL(server.url).origin;
    const crossOrigin = await fetch(new URL('/api/recent-workspaces/remove', server.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example', 'Sec-Fetch-Site': 'cross-site', 'X-Panel-Instance': 'tab-1' },
      body: JSON.stringify({ root: rootA }),
    });
    assert.equal(crossOrigin.status, 403);
    assert.deepEqual(await recentOnDisk(dataDir), [rootB, rootA], '跨源请求不得移除历史');

    const badRoot = await postApi(server.url, '/api/recent-workspaces/remove', { root: '   ' }, 'tab-1');
    assert.equal(badRoot.status, 400);
    const badHeader = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootA }, 'bad id!');
    assert.equal(badHeader.status, 400);
    const unknownInstance = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootA }, 'ghost-tab');
    assert.equal(unknownInstance.status, 409);
    assert.equal(unknownInstance.json.code, 'INSTANCE_EXPIRED');
    assert.deepEqual(await recentOnDisk(dataDir), [rootB, rootA], '被拒的请求不写最近历史或顺序');
    assert.deepEqual(await orderOnDisk(dataDir), [rootB, rootA]);

    // 无实例头的旧调用方继续按默认实例处理（默认实例当前为空 → 被删项按非当前处理）。
    const legacy = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootA });
    assert.equal(legacy.status, 200);
    assert.deepEqual(legacy.json.workspaces, [rootB]);
    assert.deepEqual(legacy.json.projectOrder, [rootB]);
  } finally {
    await server.close();
  }
});
