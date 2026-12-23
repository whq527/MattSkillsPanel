import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createPanelService } from '../panel-service.mjs';
import { createPanelServer } from '../server.mjs';
import { PROJECT_ORDER_FILENAME } from '../project-order.mjs';
import { RECENT_WORKSPACES_FILENAME } from '../recent-workspaces.mjs';
import {
  getApi,
  makeTempDir,
  makeWorkspace,
  orderOnDisk,
  postApi,
  recentOnDisk,
} from './panel-http-harness.mjs';

test('HTTP view lifecycle: first seed, click-existing keeps order, new project goes first, failure writes nothing, restart keeps order', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-order-http-data-');
  const rootA = await makeWorkspace(t, 'matt-order-http-a-');
  const rootB = await makeWorkspace(t, 'matt-order-http-b-');
  const rootC = await makeWorkspace(t, 'matt-order-http-c-');

  const server1 = await createPanelServer({ dataDirectory: dataDir });
  try {
    const initial = await getApi(server1.url, '/api/session', 'tab-1');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.json.projectOrder, []);
    assert.deepEqual(initial.json.recentWorkspaces, []);
    assert.equal(existsSync(path.join(dataDir, PROJECT_ORDER_FILENAME)), false, '无候选时不写非空顺序文件');

    const selectA = await postApi(server1.url, '/api/select-root', { root: rootA }, 'tab-1');
    assert.equal(selectA.status, 200);
    assert.deepEqual(selectA.json.projectOrder, [rootA]);
    assert.deepEqual(selectA.json.recentWorkspaces, [rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA]);

    const selectB = await postApi(server1.url, '/api/select-root', { root: rootB }, 'tab-1');
    assert.equal(selectB.status, 200);
    assert.deepEqual(selectB.json.recentWorkspaces, [rootB, rootA]);
    assert.deepEqual(selectB.json.projectOrder, [rootB, rootA], '第一次进入候选集的新项目排第一');

    // 普通点击已有标签：最近历史置顶，但顺序原样保留。
    const clickA = await postApi(server1.url, '/api/select-root', { root: rootA }, 'tab-1');
    assert.equal(clickA.status, 200);
    assert.deepEqual(clickA.json.recentWorkspaces, [rootA, rootB]);
    assert.deepEqual(clickA.json.projectOrder, [rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootB, rootA]);

    const selectC = await postApi(server1.url, '/api/select-root', { root: rootC }, 'tab-1');
    assert.equal(selectC.status, 200);
    assert.deepEqual(selectC.json.recentWorkspaces, [rootC, rootA, rootB]);
    assert.deepEqual(selectC.json.projectOrder, [rootC, rootB, rootA], '新项目第一，旧项相对顺序不变');
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootB, rootA]);

    const beforeInvalid = {
      order: await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8'),
      recent: await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8'),
    };
    const invalid = await postApi(server1.url, '/api/select-root', { root: path.join(rootA, 'missing-child') }, 'tab-1');
    assert.equal(invalid.status, 400);
    assert.equal(await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8'), beforeInvalid.order);
    assert.equal(await readFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), 'utf8'), beforeInvalid.recent);

    const session = await getApi(server1.url, '/api/session', 'tab-1');
    assert.equal(session.status, 200);
    assert.deepEqual(session.json.projectOrder, [rootC, rootB, rootA]);
    assert.deepEqual(session.json.recentWorkspaces, [rootC, rootA, rootB]);
  } finally {
    await server1.close();
  }

  // 重启 + 换端口：已保存顺序保持，并随会话读取返回。
  const server2 = await createPanelServer({ dataDirectory: dataDir });
  try {
    assert.notEqual(new URL(server2.url).port, new URL(server1.url).port);
    const restarted = await getApi(server2.url, '/api/session', 'tab-2');
    assert.equal(restarted.status, 200);
    assert.deepEqual(restarted.json.projectOrder, [rootC, rootB, rootA]);
    assert.deepEqual(restarted.json.recentWorkspaces, [rootC, rootA, rootB]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootB, rootA]);
  } finally {
    await server2.close();
  }
});

test('auto-discovered current workspace is recorded into recent history and stays selectable after switching away', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-order-auto-data-');
  const rootA = await makeWorkspace(t, 'matt-order-auto-a-');
  const rootB = await makeWorkspace(t, 'matt-order-auto-b-');

  const server = await createPanelServer({ dataDirectory: dataDir, sessionWorkingDirectory: rootA });
  try {
    // 启动时自动发现已确认当前项目：落盘进最近历史并成为标签种子。
    assert.deepEqual(await recentOnDisk(dataDir), [rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA]);

    const session = await getApi(server.url, '/api/session', 'tab-auto');
    assert.equal(session.status, 200);
    assert.equal(session.json.root, rootA);
    assert.deepEqual(session.json.projectOrder, [rootA]);
    assert.deepEqual(session.json.recentWorkspaces, [rootA]);

    const selectB = await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-auto');
    assert.equal(selectB.status, 200);
    assert.deepEqual(selectB.json.projectOrder, [rootB, rootA]);
    assert.deepEqual(selectB.json.recentWorkspaces, [rootB, rootA]);
    assert.deepEqual(await recentOnDisk(dataDir), [rootB, rootA], '切走后旧自动项目仍在最近历史里，可以再切回');

    const backToA = await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-auto');
    assert.equal(backToA.status, 200);
    assert.equal(backToA.json.root, rootA);
    assert.deepEqual(backToA.json.recentWorkspaces, [rootA, rootB]);
    assert.deepEqual(backToA.json.projectOrder, [rootB, rootA], '再切回已有项目不改变已建立顺序');
  } finally {
    await server.close();
  }
});

test('recent history cap of 20 evicts the oldest candidate and cleans project order; a re-entering project goes first again', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-order-cap-data-');
  const roots = [];
  for (let index = 0; index < 21; index += 1) {
    roots.push(await makeWorkspace(t, `matt-order-cap-${index}-`, `f${index}`));
  }
  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    for (let index = 0; index < 21; index += 1) {
      const selected = await postApi(server.url, '/api/select-root', { root: roots[index] }, 'tab-cap');
      assert.equal(selected.status, 200, `select ${index}`);
      assert.equal(selected.json.projectOrder[0], roots[index]);
    }
    const recent = await recentOnDisk(dataDir);
    assert.equal(recent.length, 20);
    assert.equal(recent.includes(roots[0]), false, '第 21 次选择把最早候选挤出最近历史');
    const order = await orderOnDisk(dataDir);
    assert.equal(order.length, 20);
    assert.equal(order.includes(roots[0]), false, '顺序文件同步清理离开候选集的旧条目');
    assert.deepEqual(order, [...roots.slice(1)].reverse());

    // 点击仍存在的已有项目：最近历史置顶，顺序不变。
    const clickExisting = await postApi(server.url, '/api/select-root', { root: roots[5] }, 'tab-cap');
    assert.equal(clickExisting.status, 200);
    assert.deepEqual(clickExisting.json.projectOrder, order);
    assert.equal(clickExisting.json.recentWorkspaces[0], roots[5]);

    // 被挤出的项目再次进入候选集：按新加入排第一，不恢复旧位置。
    const reenter = await postApi(server.url, '/api/select-root', { root: roots[0] }, 'tab-cap');
    assert.equal(reenter.status, 200);
    assert.equal(reenter.json.projectOrder[0], roots[0]);
    assert.equal(reenter.json.projectOrder.length, 20);
    assert.equal(reenter.json.projectOrder.includes(roots[1]), false, '最新一次历史挤出把 roots[1] 从顺序里清掉');
    assert.deepEqual(await orderOnDisk(dataDir), reenter.json.projectOrder);
  } finally {
    await server.close();
  }
});

test('seed write failure still returns the seed order and an error; candidate changes succeed with a projection; later save cleans the disk', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-order-fault-data-');
  const rootA = await makeWorkspace(t, 'matt-order-fault-a-');
  const rootB = await makeWorkspace(t, 'matt-order-fault-b-');
  const rootC = await makeWorkspace(t, 'matt-order-fault-c-');
  // 真实目录冲突：project-order.json 这个目标路径是目录，任何原子重命名都会失败。
  await mkdir(path.join(dataDir, PROJECT_ORDER_FILENAME));

  const server = await createPanelServer({ dataDirectory: dataDir, sessionWorkingDirectory: rootA });
  try {
    const session = await getApi(server.url, '/api/session');
    assert.equal(session.status, 200);
    assert.equal(session.json.root, rootA);
    assert.deepEqual(session.json.projectOrder, [rootA], '种子写盘失败仍返回可显示的种子顺序');
    assert.match(session.json.projectOrderError, /保存项目标签顺序失败/);
    assert.deepEqual(session.json.recentWorkspaces, [rootA]);

    const selectB = await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-fault');
    assert.equal(selectB.status, 200, '顺序写盘失败不撤销已成功的选择');
    assert.equal(selectB.json.root, rootB);
    assert.deepEqual(selectB.json.projectOrder, [rootB, rootA], '响应仍给出候选规范投影');
    assert.match(selectB.json.projectOrderError, /保存项目标签顺序失败/);
    assert.deepEqual(await recentOnDisk(dataDir), [rootB, rootA], '主操作（最近历史）照常落盘');
    assert.deepEqual((await readdir(dataDir)).filter((name) => name.startsWith('.project-order-')), [], '失败后不残留临时文件');

    // 故障解除后的下一次成功选择把磁盘清理成规范顺序。
    await rm(path.join(dataDir, PROJECT_ORDER_FILENAME), { recursive: true, force: true });
    const selectC = await postApi(server.url, '/api/select-root', { root: rootC }, 'tab-fault');
    assert.equal(selectC.status, 200);
    assert.equal('projectOrderError' in selectC.json, false);
    assert.deepEqual(selectC.json.projectOrder, [rootC, rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootB, rootA]);
  } finally {
    await server.close();
  }
});

test('a read-only confirmed order file makes a candidate-change write fail non-blockingly and the next successful select rewrites it', { skip: process.platform !== 'win32' }, async (t) => {
  const dataDir = await makeTempDir(t, 'matt-order-ro-data-');
  const rootA = await makeWorkspace(t, 'matt-order-ro-a-');
  const rootB = await makeWorkspace(t, 'matt-order-ro-b-');
  const rootC = await makeWorkspace(t, 'matt-order-ro-c-');
  await writeFile(path.join(dataDir, RECENT_WORKSPACES_FILENAME), `${JSON.stringify([rootB, rootA], null, 2)}\n`, 'utf8');
  await writeFile(path.join(dataDir, PROJECT_ORDER_FILENAME), `${JSON.stringify([rootB, rootA], null, 2)}\n`, 'utf8');
  await chmod(path.join(dataDir, PROJECT_ORDER_FILENAME), 0o444);
  t.after(() => chmod(path.join(dataDir, PROJECT_ORDER_FILENAME), 0o666).catch(() => {}));

  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    const session = await getApi(server.url, '/api/session', 'tab-ro');
    assert.equal(session.status, 200);
    assert.deepEqual(session.json.projectOrder, [rootB, rootA]);
    assert.equal('projectOrderError' in session.json, false, '已是规范顺序时不需要写盘');

    const selectC = await postApi(server.url, '/api/select-root', { root: rootC }, 'tab-ro');
    assert.equal(selectC.status, 200);
    assert.deepEqual(selectC.json.projectOrder, [rootC, rootB, rootA]);
    assert.match(selectC.json.projectOrderError, /保存项目标签顺序失败/);
    assert.deepEqual(await orderOnDisk(dataDir), [rootB, rootA], '磁盘仍是操作前已确认顺序');
    assert.deepEqual((await readdir(dataDir)).filter((name) => name.startsWith('.project-order-')), []);

    await chmod(path.join(dataDir, PROJECT_ORDER_FILENAME), 0o666);
    const selectB = await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-ro');
    assert.equal(selectB.status, 200);
    assert.equal('projectOrderError' in selectB.json, false);
    assert.deepEqual(selectB.json.projectOrder, [rootC, rootB, rootA]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootC, rootB, rootA]);
  } finally {
    await server.close();
  }
});

// 让 project-order.json 的原子写失败，同时旧文件仍可读：用于模拟清理失败留下的陈旧条目。
// Windows 用只读目标文件；POSIX 用只读数据目录（因此最近历史放在另一个可写目录）。
async function breakOrderWrite(orderDir, platform = process.platform) {
  if (platform === 'win32') {
    await chmod(path.join(orderDir, PROJECT_ORDER_FILENAME), 0o444);
    return () => chmod(path.join(orderDir, PROJECT_ORDER_FILENAME), 0o666).catch(() => {});
  }
  await chmod(orderDir, 0o555);
  return () => chmod(orderDir, 0o755).catch(() => {});
}

test('a project re-entering candidates goes first even when order cleanup failed and the readable stale file still lists its old position', async (t) => {
  const orderDir = await makeTempDir(t, 'matt-order-reenter-data-');
  const recentDir = await makeTempDir(t, 'matt-order-reenter-recent-');
  const rootA = await makeWorkspace(t, 'matt-order-reenter-a-');
  const rootB = await makeWorkspace(t, 'matt-order-reenter-b-');
  const rootC = await makeWorkspace(t, 'matt-order-reenter-c-');

  const server = await createPanelServer({ dataDirectory: orderDir, recentWorkspacesDirectory: recentDir });
  let restore = async () => {};
  try {
    for (const root of [rootA, rootB, rootC]) {
      const selected = await postApi(server.url, '/api/select-root', { root }, 'tab-1');
      assert.equal(selected.status, 200);
    }
    assert.deepEqual(await orderOnDisk(orderDir), [rootC, rootB, rootA]);
    assert.deepEqual(await recentOnDisk(recentDir), [rootC, rootB, rootA]);

    restore = await breakOrderWrite(orderDir);

    // 移除 B（当前是 C）：B 离开候选；顺序清理写盘失败，但旧文件仍可读且仍列着 B 的原位置（第 2 位）。
    const removedB = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootB }, 'tab-1');
    assert.equal(removedB.status, 200);
    assert.deepEqual(removedB.json.workspaces, [rootC, rootA]);
    assert.deepEqual(removedB.json.projectOrder, [rootC, rootA], '投影不复活已离开候选的 B');
    assert.match(removedB.json.projectOrderError, /保存项目标签顺序失败/);
    assert.deepEqual(await orderOnDisk(orderDir), [rootC, rootB, rootA], '清理失败：可读的陈旧文件仍含 B');
    assert.deepEqual(await recentOnDisk(recentDir), [rootC, rootA]);

    // 再选 B：它在操作前不在候选集里，必须按新加入排最前，不能沿用陈旧文件里的第 2 位。
    const reentered = await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-1');
    assert.equal(reentered.status, 200);
    assert.equal(reentered.json.root, rootB);
    assert.deepEqual(reentered.json.recentWorkspaces, [rootB, rootC, rootA]);
    assert.deepEqual(reentered.json.projectOrder, [rootB, rootC, rootA], '重新进入候选集按新加入排最前');
    assert.match(reentered.json.projectOrderError, /保存项目标签顺序失败/);

    // 写盘仍失败期间点击已在候选集里的项目：保留本次内存投影顺序（B 继续在最前），不回落到陈旧文件。
    const clickedExisting = await postApi(server.url, '/api/select-root', { root: rootC }, 'tab-1');
    assert.equal(clickedExisting.status, 200);
    assert.deepEqual(clickedExisting.json.recentWorkspaces, [rootC, rootB, rootA]);
    assert.deepEqual(clickedExisting.json.projectOrder, [rootB, rootC, rootA], '点击已有候选不得恢复陈旧磁盘顺序');
    assert.match(clickedExisting.json.projectOrderError, /保存项目标签顺序失败/);

    // 故障解除后，下一次成功保存以规范投影覆盖写回陈旧文件。
    await restore();
    restore = async () => {};
    const saved = await postApi(server.url, '/api/project-order', { projectOrder: [rootB, rootC, rootA] }, 'tab-1');
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.projectOrder, [rootB, rootC, rootA]);
    assert.deepEqual(await orderOnDisk(orderDir), [rootB, rootC, rootA]);
  } finally {
    await restore();
    await server.close();
  }
});

test('auto-discovered session workspace re-entering candidates is projected first despite a readable stale stored position', async (t) => {
  const orderDir = await makeTempDir(t, 'matt-order-auto-reenter-data-');
  const recentDir = await makeTempDir(t, 'matt-order-auto-reenter-recent-');
  const rootA = await makeWorkspace(t, 'matt-order-auto-reenter-a-');
  const rootB = await makeWorkspace(t, 'matt-order-auto-reenter-b-');
  const rootC = await makeWorkspace(t, 'matt-order-auto-reenter-c-');
  await writeFile(path.join(recentDir, RECENT_WORKSPACES_FILENAME), `${JSON.stringify([rootC, rootB, rootA], null, 2)}\n`, 'utf8');
  await writeFile(path.join(orderDir, PROJECT_ORDER_FILENAME), `${JSON.stringify([rootC, rootB, rootA], null, 2)}\n`, 'utf8');

  const service = await createPanelService({
    sessionWorkingDirectory: rootC,
    dataDirectory: orderDir,
    recentWorkspacesDirectory: recentDir,
  });
  let restore = async () => {};
  try {
    const selected = await service.selectRoot(rootC, 'tab-1');
    assert.deepEqual(selected.projectOrder, [rootC, rootB, rootA]);

    restore = await breakOrderWrite(orderDir);
    // B 非当前，从最近历史移除后离开候选集；顺序清理写盘失败，可读陈旧文件仍保留 B 的原位置。
    const removedB = await service.removeRecentWorkspace(rootB, 'tab-1');
    assert.deepEqual(removedB.workspaces, [rootC, rootA]);
    assert.deepEqual(removedB.projectOrder, [rootC, rootA]);
    assert.match(removedB.projectOrderError, /保存项目标签顺序失败/);
    assert.deepEqual(await orderOnDisk(orderDir), [rootC, rootB, rootA]);

    // 自动发现把 B 重新确认为当前项目并补记历史：它必须作为重新进入的新项排最前，而非沿用陈旧第 2 位。
    const auto = await service.setSessionWorkspace(rootB);
    assert.equal(auto.root, rootB);
    assert.deepEqual(auto.recentWorkspaces, [rootB, rootC, rootA], '自动发现补记置顶进最近历史');
    assert.deepEqual(auto.projectOrder, [rootB, rootC, rootA], '自动发现重新进入候选集也按新加入排最前');
    assert.match(auto.projectOrderError, /保存项目标签顺序失败/);

    // 仍写盘失败期间创建新视图：内存投影必须保持在最前，不能从陈旧文件复活旧位置。
    const session = await service.getSession('tab-auto');
    assert.equal(session.root, rootB);
    assert.deepEqual(session.recentWorkspaces, [rootB, rootC, rootA]);
    assert.deepEqual(session.projectOrder, [rootB, rootC, rootA]);
    assert.match(session.projectOrderError, /保存项目标签顺序失败/);

    // 故障解除后下一次成功写盘清除残留。
    await restore();
    restore = async () => {};
    const reset = await service.resetProjectOrder('tab-1');
    assert.deepEqual(reset.projectOrder, [rootB, rootC, rootA]);
    assert.deepEqual(await orderOnDisk(orderDir), [rootB, rootC, rootA]);
  } finally {
    await restore();
    service.dispose();
  }
});

test('a current project removed only from history keeps its valid saved order position when reloaded or selected by a new view', async (t) => {
  const dataDir = await makeTempDir(t, 'matt-order-current-retained-');
  const rootA = await makeWorkspace(t, 'matt-order-current-retained-a-');
  const rootB = await makeWorkspace(t, 'matt-order-current-retained-b-');
  const rootC = await makeWorkspace(t, 'matt-order-current-retained-c-');
  const server = await createPanelServer({ dataDirectory: dataDir });
  try {
    for (const root of [rootC, rootA, rootB]) {
      const selected = await postApi(server.url, '/api/select-root', { root }, 'tab-old');
      assert.equal(selected.status, 200);
    }
    // 先把已确认顺序保存成 [A,B,C]（B 在中间，不在最前），B 为当前项目。
    const saved = await postApi(server.url, '/api/project-order', { projectOrder: [rootA, rootB, rootC] }, 'tab-old');
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.projectOrder, [rootA, rootB, rootC]);
    assert.deepEqual(saved.json.recentWorkspaces, [rootB, rootA, rootC]);

    // 移除当前项目的历史记录：B 仍因当前身份留在候选集与有效顺序原位，不触发顺序改写。
    const removedCurrent = await postApi(server.url, '/api/recent-workspaces/remove', { root: rootB }, 'tab-old');
    assert.equal(removedCurrent.status, 200);
    assert.deepEqual(removedCurrent.json.workspaces, [rootA, rootC]);
    assert.deepEqual(removedCurrent.json.projectOrder, [rootA, rootB, rootC], '当前项目保留在已保存位置');
    assert.equal('projectOrderError' in removedCurrent.json, false);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB, rootC]);

    // 新视图（等价于刷新页面带 ?root=B）重新选择 B：B 不在最近历史里，但有效顺序位置仍在，不得被误判为新进入。
    const reloaded = await postApi(server.url, '/api/select-root', { root: rootB }, 'tab-reloaded');
    assert.equal(reloaded.status, 200);
    assert.deepEqual(reloaded.json.recentWorkspaces, [rootB, rootA, rootC], '重新加载把 B 置顶补回最近历史');
    assert.deepEqual(reloaded.json.projectOrder, [rootA, rootB, rootC], '仍有有效已存位置的当前项目保持原位');
    assert.equal('projectOrderError' in reloaded.json, false);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB, rootC]);

    // 切到已有历史项 A 也不改变已确认顺序；B 作为历史标签留在原顺序位置。
    const switched = await postApi(server.url, '/api/select-root', { root: rootA }, 'tab-reloaded');
    assert.equal(switched.status, 200);
    assert.deepEqual(switched.json.recentWorkspaces, [rootA, rootB, rootC]);
    assert.deepEqual(switched.json.projectOrder, [rootA, rootB, rootC]);
    assert.deepEqual(await orderOnDisk(dataDir), [rootA, rootB, rootC]);
  } finally {
    await server.close();
  }
});
