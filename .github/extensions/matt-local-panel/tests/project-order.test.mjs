import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  PROJECT_ORDER_FILENAME,
  defaultProjectOrder,
  loadProjectOrder,
  normalizeProjectOrder,
  resolveProjectOrder,
  sanitizeProjectOrder,
  writeProjectOrder,
} from '../project-order.mjs';

async function makeTempDir(t, prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function orderFile(dir) {
  return path.join(dir, PROJECT_ORDER_FILENAME);
}

async function leftoverTemps(dir) {
  return (await readdir(dir)).filter((name) => name.startsWith('.project-order-') && name.endsWith('.tmp'));
}

test('sanitizeProjectOrder trims, drops invalid entries, dedupes by platform identity and has no 20 item cap', () => {
  const raw = [
    '  E:\\Work\\Alpha  ', 'e:\\work\\alpha', '', '   ', null, 42, {}, 'E:\\Work\\Beta',
  ];
  assert.deepEqual(sanitizeProjectOrder(raw, 'win32'), ['E:\\Work\\Alpha', 'E:\\Work\\Beta']);

  // 有盘符的路径在其他平台也大小写不敏感；POSIX 普通路径大小写敏感。
  assert.deepEqual(
    sanitizeProjectOrder(['C:/Repos/A', 'c:/repos/a', '/srv/App', '/srv/app'], 'linux'),
    ['C:/Repos/A', '/srv/App', '/srv/app'],
  );

  const many = Array.from({ length: 35 }, (_, index) => `D:\\Projects\\Repo-${index + 1}`);
  const cleaned = sanitizeProjectOrder(many, 'win32');
  assert.equal(cleaned.length, 35, '顺序不设 20 条硬上限');
  assert.equal(cleaned[0], 'D:\\Projects\\Repo-1');
  assert.equal(cleaned[34], 'D:\\Projects\\Repo-35');
  assert.deepEqual(sanitizeProjectOrder('not-an-array', 'win32'), []);
});

test('loadProjectOrder treats missing, empty, corrupt and non-array files as no stored order', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-load-');
  assert.deepEqual(await loadProjectOrder(dir, 'win32'), []);

  for (const contents of ['', '   ', '{corrupt', '{"order":["D:\\\\A"]}', '"D:\\\\A"', '42', 'null']) {
    await writeFile(orderFile(dir), contents, 'utf8');
    assert.deepEqual(await loadProjectOrder(dir, 'win32'), [], `contents: ${contents}`);
  }

  await writeFile(orderFile(dir), JSON.stringify([' D:\\A ', 'd:\\a', 'D:\\B']), 'utf8');
  assert.deepEqual(await loadProjectOrder(dir, 'win32'), ['D:\\A', 'D:\\B']);
});

test('normalizeProjectOrder seeds from recent history (newest first) and prepends a current root missing from history', () => {
  // 没有有效顺序：按最近历史最新在前建立种子。
  assert.deepEqual(
    normalizeProjectOrder({ stored: [], recent: ['D:\\B', 'D:\\A'], currentRoot: 'D:\\B', platform: 'win32' }),
    { order: ['D:\\B', 'D:\\A'], valid: false },
  );
  // 当前项目不在最近历史里：补在最前。
  assert.deepEqual(
    normalizeProjectOrder({ stored: [], recent: ['D:\\B', 'D:\\A'], currentRoot: 'D:\\C', platform: 'win32' }),
    { order: ['D:\\C', 'D:\\B', 'D:\\A'], valid: false },
  );
  // 损坏/对象等由读取层退化为 []，与空存储同一分支。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['not-json'], recent: ['/srv/b', '/srv/a'], currentRoot: '/srv/a', platform: 'linux' }).order,
    ['/srv/b', '/srv/a'],
  );
  // 与候选集完全无交集的存储顺序同样按无有效顺序处理。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\Gone'], recent: ['D:\\B'], currentRoot: 'D:\\B', platform: 'win32' }),
    { order: ['D:\\B'], valid: false },
  );
  // 没有任何候选：不产生非空顺序。
  assert.deepEqual(normalizeProjectOrder({ stored: ['D:\\Gone'], recent: [], currentRoot: null, platform: 'win32' }), { order: [], valid: false });
});

test('normalizeProjectOrder keeps an established order on clicks, prepends newcomers and drops candidates that left', () => {
  // 普通点击已有项目：最近历史 [B, A] 置顶，但顺序原样保留。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\A'], recent: ['D:\\B', 'D:\\A'], currentRoot: 'D:\\A', platform: 'win32' }),
    { order: ['D:\\B', 'D:\\A'], valid: true },
  );
  // 新项目（不在存储顺序里）排前，其余已存项目相对顺序不变。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\A'], recent: ['D:\\C', 'D:\\A', 'D:\\B'], currentRoot: 'D:\\C', platform: 'win32' }),
    { order: ['D:\\C', 'D:\\B', 'D:\\A'], valid: true },
  );
  // 多个缺失项按最近历史从新到旧排在已存项之前。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B'], recent: ['D:\\E', 'D:\\D', 'D:\\A', 'D:\\B'], currentRoot: 'D:\\A', platform: 'win32' }),
    { order: ['D:\\E', 'D:\\D', 'D:\\A', 'D:\\B'], valid: true },
  );
  // 当前项目不在历史里但已在顺序中：原位保留，不被置前。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\C', 'D:\\A'], recent: ['D:\\B', 'D:\\A'], currentRoot: 'D:\\C', platform: 'win32' }),
    { order: ['D:\\B', 'D:\\C', 'D:\\A'], valid: true },
  );
  // 当前项目不在历史里也不在顺序中：缺失项最前。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\A'], recent: ['D:\\A'], currentRoot: 'D:\\C', platform: 'win32' }),
    { order: ['D:\\C', 'D:\\A'], valid: true },
  );
  // 候选离开（被移出历史且不是当前）：从投影与写回结果剔除。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\C', 'D:\\A'], recent: ['D:\\A', 'D:\\B'], currentRoot: 'D:\\B', platform: 'win32' }),
    { order: ['D:\\B', 'D:\\A'], valid: true },
  );
  // 离开后重新进入：按新加入排最前，不恢复旧位置。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\A'], recent: ['D:\\C', 'D:\\A', 'D:\\B'], currentRoot: 'D:\\B', platform: 'win32' }),
    { order: ['D:\\C', 'D:\\B', 'D:\\A'], valid: true },
  );
  // 大小写身份一致：存储里的写法按首次出现保留，不会重复补入。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['d:\\a', 'D:\\B'], recent: ['D:\\A', 'D:\\B'], currentRoot: 'D:\\A', platform: 'win32' }),
    { order: ['d:\\a', 'D:\\B'], valid: true },
  );
});

test('defaultProjectOrder is the recent list with a non-history current root prepended', () => {
  assert.deepEqual(defaultProjectOrder(['/srv/b', '/srv/a'], '/srv/a', 'linux'), ['/srv/b', '/srv/a']);
  assert.deepEqual(defaultProjectOrder(['/srv/b', '/srv/a'], '/srv/c', 'linux'), ['/srv/c', '/srv/b', '/srv/a']);
  assert.deepEqual(defaultProjectOrder([], null, 'linux'), []);
});

test('resolveProjectOrder writes the first seed, then leaves an already normalized file untouched', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-seed-');
  // 无候选：不写空顺序文件。
  const empty = await resolveProjectOrder(dir, { recent: [], currentRoot: null, platform: 'win32' });
  assert.deepEqual(empty, { order: [], projectOrderError: null });
  assert.deepEqual(await readdir(dir), []);

  const seeded = await resolveProjectOrder(dir, {
    recent: ['D:\\B', 'D:\\A'],
    currentRoot: 'D:\\C',
    platform: 'win32',
  });
  assert.deepEqual(seeded, { order: ['D:\\C', 'D:\\B', 'D:\\A'], projectOrderError: null });
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['D:\\C', 'D:\\B', 'D:\\A']);

  // 后续点击/置顶只改最近历史，不改顺序文件。
  const before = await readFile(orderFile(dir), 'utf8');
  const stable = await resolveProjectOrder(dir, {
    recent: ['D:\\A', 'D:\\C', 'D:\\B'],
    currentRoot: 'D:\\A',
    platform: 'win32',
  });
  assert.deepEqual(stable, { order: ['D:\\C', 'D:\\B', 'D:\\A'], projectOrderError: null });
  assert.equal(await readFile(orderFile(dir), 'utf8'), before);

  // 新项目排前并写回。
  const withNew = await resolveProjectOrder(dir, {
    recent: ['D:\\D', 'D:\\A', 'D:\\C', 'D:\\B'],
    currentRoot: 'D:\\D',
    platform: 'win32',
  });
  assert.deepEqual(withNew.order, ['D:\\D', 'D:\\C', 'D:\\B', 'D:\\A']);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['D:\\D', 'D:\\C', 'D:\\B', 'D:\\A']);
});

test('resolveProjectOrder recovers from corrupt files and cleans stale non-candidate entries', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-corrupt-');
  await writeFile(orderFile(dir), '{not-array', 'utf8');
  const recovered = await resolveProjectOrder(dir, { recent: ['/srv/a'], currentRoot: '/srv/a', platform: 'linux' });
  assert.deepEqual(recovered, { order: ['/srv/a'], projectOrderError: null });
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['/srv/a']);

  await writeFile(orderFile(dir), JSON.stringify(['/srv/b', '/srv/a', '/srv/gone', ' ', 5]), 'utf8');
  const cleaned = await resolveProjectOrder(dir, {
    recent: ['/srv/a', '/srv/b'],
    currentRoot: '/srv/b',
    platform: 'linux',
  });
  assert.deepEqual(cleaned, { order: ['/srv/b', '/srv/a'], projectOrderError: null });
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['/srv/b', '/srv/a']);
});

test('concurrent resolve/write calls are serialized and never leave partial JSON or temp files', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-concurrent-');
  const recent = Array.from({ length: 12 }, (_, index) => `D:\\Concurrent\\Repo-${index + 1}`);
  await Promise.all(recent.map((root) => resolveProjectOrder(dir, {
    recent: [root],
    currentRoot: root,
    platform: 'win32',
  })));
  const loaded = await loadProjectOrder(dir, 'win32');
  assert.equal(new Set(loaded).size, loaded.length);
  assert.ok(loaded.length > 0 && loaded.length <= 12);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), loaded);
  assert.deepEqual(await leftoverTemps(dir), []);

  const writes = Array.from({ length: 16 }, (_, index) => writeProjectOrder(dir, [`D:\\Write\\Repo-${index}`], 'win32'));
  await Promise.all(writes);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['D:\\Write\\Repo-15']);
  assert.deepEqual(await leftoverTemps(dir), []);
});

test('a target path that is a directory fails the seed write without blocking the projection, and the next save recovers', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-dir-conflict-');
  await mkdir(orderFile(dir));
  const failed = await resolveProjectOrder(dir, {
    recent: ['D:\\B', 'D:\\A'],
    currentRoot: 'D:\\C',
    platform: 'win32',
  });
  assert.deepEqual(failed.order, ['D:\\C', 'D:\\B', 'D:\\A'], '写盘失败仍返回可显示的规范投影');
  assert.match(failed.projectOrderError, /保存项目标签顺序失败/);
  assert.deepEqual(await leftoverTemps(dir), []);

  // 目录冲突解除后，下一次成功规范化覆盖写回完整顺序。
  await rm(orderFile(dir), { recursive: true, force: true });
  const recovered = await resolveProjectOrder(dir, {
    recent: ['D:\\B', 'D:\\A'],
    currentRoot: 'D:\\C',
    platform: 'win32',
  });
  assert.deepEqual(recovered, { order: ['D:\\C', 'D:\\B', 'D:\\A'], projectOrderError: null });
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['D:\\C', 'D:\\B', 'D:\\A']);
});

test('a read-only valid order file rejects the candidate-change write but keeps the confirmed order; clearing it lets the next save clean the disk', { skip: process.platform !== 'win32' }, async (t) => {
  const dir = await makeTempDir(t, 'matt-order-readonly-');
  await writeFile(orderFile(dir), JSON.stringify(['D:\\B', 'D:\\A']), 'utf8');
  await chmod(orderFile(dir), 0o444);
  t.after(() => chmod(orderFile(dir), 0o666).catch(() => {}));

  const failed = await resolveProjectOrder(dir, {
    recent: ['D:\\C', 'D:\\B', 'D:\\A'],
    currentRoot: 'D:\\C',
    platform: 'win32',
  });
  assert.deepEqual(failed.order, ['D:\\C', 'D:\\B', 'D:\\A'], '响应仍给出规范投影');
  assert.match(failed.projectOrderError, /保存项目标签顺序失败/);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['D:\\B', 'D:\\A'], '磁盘仍是操作前已确认顺序');
  assert.deepEqual(await leftoverTemps(dir), []);

  await chmod(orderFile(dir), 0o666);
  const recovered = await resolveProjectOrder(dir, {
    recent: ['D:\\C', 'D:\\B', 'D:\\A'],
    currentRoot: 'D:\\C',
    platform: 'win32',
  });
  assert.deepEqual(recovered, { order: ['D:\\C', 'D:\\B', 'D:\\A'], projectOrderError: null });
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['D:\\C', 'D:\\B', 'D:\\A']);
});
