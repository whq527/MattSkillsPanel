import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import {
  MAX_RECENT_WORKSPACES,
  RECENT_WORKSPACES_FILENAME,
  loadRecentWorkspaces,
  recordRecentWorkspace,
  removeRecentWorkspace,
} from '../recent-workspaces.mjs';
import { createPanelServer } from '../server.mjs';

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

// 生产环境默认把运行时数据写在扩展安装目录下的 .data，扩展根目录只留受版本控制的静态文件。
// 这里的检查只针对扩展根目录：任何状态文件出现在根下都算回归（.data 里由目录自带 .gitignore 兜底）。
const installDirectory = path.resolve(import.meta.dirname, '..');
const dataDirectory = path.join(installDirectory, '.data');
const stateFileNames = new Set([
  RECENT_WORKSPACES_FILENAME,
  'prompt-templates.json',
  'ui-preferences.json',
]);

async function readFileOrNull(targetPath) {
  try {
    return await readFile(targetPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function makeTempDir(t, prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function apiHeaders(origin) {
  return {
    'Content-Type': 'application/json',
    Origin: origin,
    'Sec-Fetch-Site': 'same-origin',
  };
}

async function postApi(url, pathname, body, extraHeaders = {}) {
  const origin = new URL(url).origin;
  const response = await fetch(new URL(pathname, url), {
    method: 'POST',
    headers: { ...apiHeaders(origin), ...extraHeaders },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

async function getApi(url, pathname, headers = {}) {
  const response = await fetch(new URL(pathname, url), { headers });
  return { status: response.status, json: await response.json() };
}

test('loadRecentWorkspaces degrades to [] when file is missing, invalid JSON, or non-array, and recovers on write', async (t) => {
  const configDir = await makeTempDir(t, 'matt-recent-cfg-');
  const filePath = path.join(configDir, RECENT_WORKSPACES_FILENAME);

  assert.deepEqual(await loadRecentWorkspaces(configDir), []);

  await writeFile(filePath, '{not valid json', 'utf8');
  assert.deepEqual(await loadRecentWorkspaces(configDir), []);

  await writeFile(filePath, JSON.stringify({ workspaces: ['D:\\Repo'] }), 'utf8');
  assert.deepEqual(await loadRecentWorkspaces(configDir), []);

  await writeFile(filePath, JSON.stringify('just-a-string'), 'utf8');
  assert.deepEqual(await loadRecentWorkspaces(configDir), []);

  const recovered = await recordRecentWorkspace(configDir, 'D:\\RecoveredRepo');
  assert.deepEqual(recovered, ['D:\\RecoveredRepo']);
  assert.deepEqual(await loadRecentWorkspaces(configDir), ['D:\\RecoveredRepo']);
});

test('recordRecentWorkspace deduplicates case-insensitively on Windows paths, promotes to top, and caps at 20', async (t) => {
  const configDir = await makeTempDir(t, 'matt-recent-cap-');

  for (let index = 1; index <= 25; index += 1) {
    await recordRecentWorkspace(configDir, `D:\\Workspaces\\Project-${index}`);
  }

  let list = await loadRecentWorkspaces(configDir);
  assert.equal(list.length, MAX_RECENT_WORKSPACES);
  assert.equal(list[0], 'D:\\Workspaces\\Project-25');
  assert.equal(list[19], 'D:\\Workspaces\\Project-6');

  // Re-selecting with different casing promotes to top without duplicating
  list = await recordRecentWorkspace(configDir, 'd:\\workspaces\\project-10');
  assert.equal(list.length, MAX_RECENT_WORKSPACES);
  assert.equal(list[0], 'd:\\workspaces\\project-10');
  assert.equal(
    list.filter((item) => item.toLowerCase() === 'd:\\workspaces\\project-10').length,
    1,
  );
});

test('removeRecentWorkspace removes matching entry case-insensitively and is idempotent for missing entries', async (t) => {
  const configDir = await makeTempDir(t, 'matt-recent-rm-');
  await recordRecentWorkspace(configDir, 'D:\\Workspaces\\Alpha');
  await recordRecentWorkspace(configDir, 'D:\\Workspaces\\Beta');

  const afterRemove = await removeRecentWorkspace(configDir, 'd:\\workspaces\\alpha');
  assert.deepEqual(afterRemove, ['D:\\Workspaces\\Beta']);
  assert.deepEqual(await loadRecentWorkspaces(configDir), ['D:\\Workspaces\\Beta']);

  // Removing a non-existent entry succeeds idempotently
  const afterMissing = await removeRecentWorkspace(configDir, 'D:\\Workspaces\\DoesNotExist');
  assert.deepEqual(afterMissing, ['D:\\Workspaces\\Beta']);
});

test('concurrent recordRecentWorkspace calls are serialized without corrupting disk JSON', async (t) => {
  const configDir = await makeTempDir(t, 'matt-recent-concurrent-');
  await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      recordRecentWorkspace(configDir, `D:\\Concurrent\\Repo-${index + 1}`),
    ),
  );
  const loaded = await loadRecentWorkspaces(configDir);
  assert.equal(loaded.length, 12);
  const raw = JSON.parse(await readFile(path.join(configDir, RECENT_WORKSPACES_FILENAME), 'utf8'));
  assert.deepEqual(raw, loaded);
});

test('server persists /api/select-root history across restarts on different ports and supports persistent removal', async (t) => {
  const configDir = await makeTempDir(t, 'matt-recent-server-cfg-');
  const wsOne = await realpath(await makeTempDir(t, 'matt-recent-ws1-'));
  const wsTwo = await realpath(await makeTempDir(t, 'matt-recent-ws2-'));

  // Start server #1 with corrupted file — must still start and return []
  await writeFile(path.join(configDir, RECENT_WORKSPACES_FILENAME), 'corrupted!!!', 'utf8');
  const server1 = await createPanelServer({ dataDirectory: configDir, recentWorkspacesDirectory: configDir, port: 0 });
  const port1 = new URL(server1.url).port;

  try {
    const initial = await getApi(server1.url, '/api/recent-workspaces');
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.json.workspaces, []);

    // Invalid root must fail and NOT be recorded
    const invalid = await postApi(server1.url, '/api/select-root', {
      root: path.join(wsOne, 'does-not-exist-subdir'),
    });
    assert.equal(invalid.status, 400);
    const afterInvalid = await getApi(server1.url, '/api/recent-workspaces');
    assert.deepEqual(afterInvalid.json.workspaces, []);

    // Select wsOne then wsTwo
    const select1 = await postApi(server1.url, '/api/select-root', { root: wsOne });
    assert.equal(select1.status, 200);
    assert.deepEqual(select1.json.recentWorkspaces, [wsOne]);

    const select2 = await postApi(server1.url, '/api/select-root', { root: wsTwo });
    assert.equal(select2.status, 200);
    assert.deepEqual(select2.json.recentWorkspaces, [wsTwo, wsOne]);

    // Cross-origin remove must be rejected
    const crossOrigin = await postApi(
      server1.url,
      '/api/recent-workspaces/remove',
      { root: wsOne },
      { Origin: 'http://evil.example', 'Sec-Fetch-Site': 'cross-site' },
    );
    assert.equal(crossOrigin.status, 403);

    // Invalid payload for remove returns 400
    const badRemove = await postApi(
      server1.url,
      '/api/recent-workspaces/remove',
      { root: '   ' },
      { 'X-Panel-Instance': 'tab-recent' },
    );
    assert.equal(badRemove.status, 400);
  } finally {
    await server1.close();
  }

  // Start server #2 on a new random port — history must persist
  const server2 = await createPanelServer({ dataDirectory: configDir, recentWorkspacesDirectory: configDir, port: 0 });
  const port2 = new URL(server2.url).port;
  assert.notEqual(port1, port2);

  try {
    const afterRestart = await getApi(server2.url, '/api/recent-workspaces');
    assert.equal(afterRestart.status, 200);
    assert.deepEqual(afterRestart.json.workspaces, [wsTwo, wsOne]);

    // 移除最近工作区需要已注册的视图实例上下文；先登记一个视图实例。
    const registered = await getApi(server2.url, '/api/session', { 'X-Panel-Instance': 'tab-recent' });
    assert.equal(registered.status, 200);

    // Remove wsOne (with swapped casing on Windows)
    const removeTarget = process.platform === 'win32' ? wsOne.toLowerCase() : wsOne;
    const removed = await postApi(
      server2.url,
      '/api/recent-workspaces/remove',
      { root: removeTarget },
      { 'X-Panel-Instance': 'tab-recent' },
    );
    assert.equal(removed.status, 200);
    assert.deepEqual(removed.json.workspaces, [wsTwo]);

    // Removing again is idempotent
    const removedAgain = await postApi(
      server2.url,
      '/api/recent-workspaces/remove',
      { root: removeTarget },
      { 'X-Panel-Instance': 'tab-recent' },
    );
    assert.equal(removedAgain.status, 200);
    assert.deepEqual(removedAgain.json.workspaces, [wsTwo]);
  } finally {
    await server2.close();
  }

  // Start server #3 — removal must remain persisted
  const server3 = await createPanelServer({ dataDirectory: configDir, recentWorkspacesDirectory: configDir, port: 0 });
  try {
    const finalCheck = await getApi(server3.url, '/api/recent-workspaces');
    assert.equal(finalCheck.status, 200);
    assert.deepEqual(finalCheck.json.workspaces, [wsTwo]);
  } finally {
    await server3.close();
  }
});

test('no state file is written into the extension install directory root', async () => {
  const rootEntries = await readdir(installDirectory);
  const strayStateFiles = rootEntries.filter((name) => stateFileNames.has(name));
  assert.deepEqual(strayStateFiles, [], `扩展根目录不应再出现运行时状态文件，请写入 .data：${strayStateFiles.join(', ')}`);

  const leftoverTemps = (await readdir(installDirectory))
    .filter((name) => name.startsWith('.recent-workspaces-') && name.endsWith('.tmp'));
  assert.deepEqual(leftoverTemps, [], '测试在扩展安装目录留下了未清理的临时文件');

  let dataEntries = [];
  try {
    dataEntries = await readdir(dataDirectory);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  // .data 里允许存在真实运行时状态，但同样不应残留测试临时工作区或临时文件。
  const current = await readFileOrNull(path.join(dataDirectory, RECENT_WORKSPACES_FILENAME));
  if (current !== null) {
    let entries = [];
    try {
      const parsed = JSON.parse(current);
      if (Array.isArray(parsed)) entries = parsed;
    } catch {
      // 运行时数据损坏由 loadRecentWorkspaces 降级处理，这里不算测试污染。
    }
    const tempRoot = path.resolve(os.tmpdir()).toLowerCase();
    for (const entry of entries) {
      const resolved = path.resolve(String(entry)).toLowerCase();
      assert.ok(
        !(resolved.startsWith(`${tempRoot}${path.sep}`) && resolved.includes('matt-')),
        `默认数据目录里的最近工作区历史混入了测试临时工作区，请让 createPanelServer 指向临时数据目录：${entry}`,
      );
    }
  }
  const dataTemps = dataEntries.filter((name) => name.startsWith('.recent-workspaces-') && name.endsWith('.tmp'));
  assert.deepEqual(dataTemps, [], '测试在默认数据目录留下了未清理的临时文件');
});

test('client.js uses server recent-workspaces API instead of localStorage', async () => {
  const clientPath = path.resolve(import.meta.dirname, '..', 'client.js');
  const httpAdapterPath = path.resolve(import.meta.dirname, '..', 'http-host-adapter.mjs');
  const clientSource = await readFile(clientPath, 'utf8');
  const httpAdapterSource = await readFile(httpAdapterPath, 'utf8');
  assert.equal(clientSource.includes('matt-local-panel.recent-roots'), false);
  assert.equal(httpAdapterSource.includes('matt-local-panel.recent-roots'), false);
  assert.equal(clientSource.includes('listRecentWorkspaces'), true);
  assert.equal(clientSource.includes('removeRecentWorkspace'), true);
  assert.equal(httpAdapterSource.includes('/api/recent-workspaces'), true);
  assert.equal(httpAdapterSource.includes('/api/recent-workspaces/remove'), true);
});
