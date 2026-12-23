import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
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
