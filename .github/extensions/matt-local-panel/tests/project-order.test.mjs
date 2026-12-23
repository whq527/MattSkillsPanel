import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  PROJECT_ORDER_FILENAME,
  defaultProjectOrder,
  normalizeProjectOrder,
  resetProjectOrder,
  resolveProjectOrder,
  sanitizeProjectOrder,
  saveProjectOrder,
  validateProjectOrderSubmission,
} from '../project-order.mjs';

async function makeTempDir(t, prefix) {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function orderFile(dir) {
  return path.join(dir, PROJECT_ORDER_FILENAME);
}

async function readStoredOrder(dir) {
  return JSON.parse(await readFile(orderFile(dir), 'utf8'));
}

async function writeStoredOrder(dir, entries) {
  await writeFile(orderFile(dir), `${JSON.stringify(entries, null, 2)}\n`, 'utf8');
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

test('resolveProjectOrder treats missing, empty, corrupt and non-array files as no stored order and recovers with the default', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-load-');
  assert.deepEqual(
    await resolveProjectOrder(dir, { recent: ['D:\\A'], currentRoot: 'D:\\A', platform: 'win32' }),
    { order: ['D:\\A'], projectOrderError: null },
  );

  for (const contents of ['', '   ', '{corrupt', '{"order":["D:\\\\A"]}', '"D:\\\\A"', '42', 'null']) {
    await writeFile(orderFile(dir), contents, 'utf8');
    const recovered = await resolveProjectOrder(dir, {
      recent: ['D:\\A', 'D:\\B'],
      currentRoot: 'D:\\A',
      platform: 'win32',
    });
    assert.deepEqual(recovered, { order: ['D:\\A', 'D:\\B'], projectOrderError: null }, `contents: ${contents}`);
    assert.deepEqual(await readStoredOrder(dir), ['D:\\A', 'D:\\B']);
  }

  await writeFile(orderFile(dir), JSON.stringify([' D:\\A ', 'd:\\a', 'D:\\B']), 'utf8');
  const normalized = await resolveProjectOrder(dir, {
    recent: ['D:\\A', 'D:\\B'],
    currentRoot: 'D:\\A',
    platform: 'win32',
  });
  assert.deepEqual(normalized, { order: ['D:\\A', 'D:\\B'], projectOrderError: null });
  assert.deepEqual(await readStoredOrder(dir), ['D:\\A', 'D:\\B']);
});

test('normalizeProjectOrder seeds from recent history (newest first) and prepends a current root missing from history', () => {
  // 没有有效顺序：按最近历史最新在前建立种子。
  assert.deepEqual(
    normalizeProjectOrder({ stored: [], recent: ['D:\\B', 'D:\\A'], currentRoot: 'D:\\B', platform: 'win32' }),
    { order: ['D:\\B', 'D:\\A'], usesStoredOrder: false },
  );
  // 当前项目不在最近历史里：补在最前。
  assert.deepEqual(
    normalizeProjectOrder({ stored: [], recent: ['D:\\B', 'D:\\A'], currentRoot: 'D:\\C', platform: 'win32' }),
    { order: ['D:\\C', 'D:\\B', 'D:\\A'], usesStoredOrder: false },
  );
  // 损坏/对象等由读取层退化为 []，与空存储同一分支。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['not-json'], recent: ['/srv/b', '/srv/a'], currentRoot: '/srv/a', platform: 'linux' }).order,
    ['/srv/b', '/srv/a'],
  );
  // 与候选集完全无交集的存储顺序同样按无有效顺序处理。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\Gone'], recent: ['D:\\B'], currentRoot: 'D:\\B', platform: 'win32' }),
    { order: ['D:\\B'], usesStoredOrder: false },
  );
  // 没有任何候选：不产生非空顺序。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\Gone'], recent: [], currentRoot: null, platform: 'win32' }),
    { order: [], usesStoredOrder: false },
  );
});

test('normalizeProjectOrder keeps an established order on clicks, prepends newcomers and drops candidates that left', () => {
  // 普通点击已有项目：最近历史 [B, A] 置顶，但顺序原样保留。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\A'], recent: ['D:\\B', 'D:\\A'], currentRoot: 'D:\\A', platform: 'win32' }),
    { order: ['D:\\B', 'D:\\A'], usesStoredOrder: true },
  );
  // 新项目（不在存储顺序里）排前，其余已存项目相对顺序不变。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\A'], recent: ['D:\\C', 'D:\\A', 'D:\\B'], currentRoot: 'D:\\C', platform: 'win32' }),
    { order: ['D:\\C', 'D:\\B', 'D:\\A'], usesStoredOrder: true },
  );
  // 多个缺失项按最近历史从新到旧排在已存项之前。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B'], recent: ['D:\\E', 'D:\\D', 'D:\\A', 'D:\\B'], currentRoot: 'D:\\A', platform: 'win32' }),
    { order: ['D:\\E', 'D:\\D', 'D:\\A', 'D:\\B'], usesStoredOrder: true },
  );
  // 当前项目不在历史里但已在顺序中：原位保留，不被置前。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\C', 'D:\\A'], recent: ['D:\\B', 'D:\\A'], currentRoot: 'D:\\C', platform: 'win32' }),
    { order: ['D:\\B', 'D:\\C', 'D:\\A'], usesStoredOrder: true },
  );
  // 当前项目不在历史里也不在顺序中：缺失项最前。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\A'], recent: ['D:\\A'], currentRoot: 'D:\\C', platform: 'win32' }),
    { order: ['D:\\C', 'D:\\A'], usesStoredOrder: true },
  );
  // 候选离开（被移出历史且不是当前）：从投影与写回结果剔除。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\C', 'D:\\A'], recent: ['D:\\A', 'D:\\B'], currentRoot: 'D:\\B', platform: 'win32' }),
    { order: ['D:\\B', 'D:\\A'], usesStoredOrder: true },
  );
  // 离开后重新进入：按新加入排最前，不恢复旧位置。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['D:\\B', 'D:\\A'], recent: ['D:\\C', 'D:\\A', 'D:\\B'], currentRoot: 'D:\\B', platform: 'win32' }),
    { order: ['D:\\C', 'D:\\B', 'D:\\A'], usesStoredOrder: true },
  );
  // 大小写身份一致：存储里的写法按首次出现保留，不会重复补入。
  assert.deepEqual(
    normalizeProjectOrder({ stored: ['d:\\a', 'D:\\B'], recent: ['D:\\A', 'D:\\B'], currentRoot: 'D:\\A', platform: 'win32' }),
    { order: ['d:\\a', 'D:\\B'], usesStoredOrder: true },
  );
});

test('normalizeProjectOrder treats explicitly entered roots as newcomers even when a stale stored order still lists them', () => {
  // 纯复现：B 被移出候选后清理写盘失败留下陈旧条目 ['C:','B:','A:']；再选 B 时按新加入排最前。
  assert.deepEqual(
    normalizeProjectOrder({
      stored: ['C:', 'B:', 'A:'],
      recent: ['B:', 'C:', 'A:'],
      currentRoot: 'B:',
      platform: 'win32',
      enteredRoots: ['B:'],
    }),
    { order: ['B:', 'C:', 'A:'], usesStoredOrder: true },
  );
  // 点击已在候选集里的项目（没有根目录新进入）：顺序必须原样保留。
  assert.deepEqual(
    normalizeProjectOrder({
      stored: ['C:', 'B:', 'A:'],
      recent: ['B:', 'C:', 'A:'],
      currentRoot: 'B:',
      platform: 'win32',
      enteredRoots: [],
    }),
    { order: ['C:', 'B:', 'A:'], usesStoredOrder: true },
  );
  // 重新进入的当前项目不在最近历史里、但陈旧存储仍列着它：按当前缺失项排最前，不沿用旧位置。
  assert.deepEqual(
    normalizeProjectOrder({
      stored: ['D:\\C', 'D:\\B', 'D:\\A'],
      recent: ['D:\\A', 'D:\\C'],
      currentRoot: 'D:\\B',
      platform: 'win32',
      enteredRoots: ['d:\\b'],
    }),
    { order: ['D:\\B', 'D:\\C', 'D:\\A'], usesStoredOrder: true },
  );
  // 陈旧存储只含重新进入的项目：按默认种子返回，不把旧位置当作有效已确认顺序。
  assert.deepEqual(
    normalizeProjectOrder({
      stored: ['/srv/b'],
      recent: ['/srv/b', '/srv/a'],
      currentRoot: '/srv/b',
      platform: 'linux',
      enteredRoots: ['/srv/b'],
    }),
    { order: ['/srv/b', '/srv/a'], usesStoredOrder: false },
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

test('resolveProjectOrder rewrites non-canonical project-order.json even when the sanitized order equals the normalized target', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-canonical-');
  // 未 trim/含重复项/大小写变体的原始内容：清洗后是 ['D:\\B','D:\\A']，但文件与规范目标不同，必须写回。
  await writeStoredOrder(dir, [' D:\\B ', 'd:\\b', 'D:\\A']);
  const normalized = await resolveProjectOrder(dir, {
    recent: ['D:\\B', 'D:\\A'],
    currentRoot: 'D:\\B',
    platform: 'win32',
  });
  assert.deepEqual(normalized, { order: ['D:\\B', 'D:\\A'], projectOrderError: null });
  assert.equal(
    await readFile(orderFile(dir), 'utf8'),
    `${JSON.stringify(['D:\\B', 'D:\\A'], null, 2)}\n`,
    '规范化结果与原始解析值不同必须写回规范 JSON',
  );

  // 已经逐项等于规范目标的已确认文件（即使格式紧凑）不重复写盘。
  await writeFile(orderFile(dir), JSON.stringify(['D:\\B', 'D:\\A']), 'utf8');
  const stable = await resolveProjectOrder(dir, {
    recent: ['D:\\B', 'D:\\A'],
    currentRoot: 'D:\\B',
    platform: 'win32',
  });
  assert.deepEqual(stable, { order: ['D:\\B', 'D:\\A'], projectOrderError: null });
  assert.equal(await readFile(orderFile(dir), 'utf8'), JSON.stringify(['D:\\B', 'D:\\A']), '已是规范顺序不写盘');
});

test('resolveProjectOrder respects enteredRoots against a stale readable file and projects the newcomer first', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-entered-');
  await writeStoredOrder(dir, ['C:', 'B:', 'A:']);
  const resolved = await resolveProjectOrder(dir, {
    recent: ['B:', 'C:', 'A:'],
    currentRoot: 'B:',
    platform: 'win32',
    enteredRoots: ['B:'],
  });
  assert.deepEqual(resolved, { order: ['B:', 'C:', 'A:'], projectOrderError: null });
  assert.deepEqual(await readStoredOrder(dir), ['B:', 'C:', 'A:']);
});

test('concurrent resolve/write calls are serialized and never leave partial JSON or temp files', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-concurrent-');
  const recent = Array.from({ length: 12 }, (_, index) => `D:\\Concurrent\\Repo-${index + 1}`);
  await Promise.all(recent.map((root) => resolveProjectOrder(dir, {
    recent: [root],
    currentRoot: root,
    platform: 'win32',
  })));
  const loaded = await readStoredOrder(dir);
  assert.equal(new Set(loaded).size, loaded.length);
  assert.ok(loaded.length > 0 && loaded.length <= 12);
  assert.deepEqual(await leftoverTemps(dir), []);

  const writes = Array.from({ length: 16 }, (_, index) => {
    const root = `D:\\Write\\Repo-${index}`;
    return saveProjectOrder(dir, [root], { recent: [root], currentRoot: root, platform: 'win32' });
  });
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

  // 写盘失败时报告磁盘残留但已被本次有效投影剔除的旧条目（供服务层记住它离开过有效顺序）。
  const dropped = await resolveProjectOrder(dir, {
    recent: ['D:\\C', 'D:\\A'],
    currentRoot: 'D:\\C',
    platform: 'win32',
  });
  assert.deepEqual(dropped.order, ['D:\\C', 'D:\\A']);
  assert.match(dropped.projectOrderError, /保存项目标签顺序失败/);
  assert.deepEqual(dropped.staleStoredRoots, ['D:\\B'], 'B 已不在有效投影中，但只读旧文件仍残留其原位置');

  await chmod(orderFile(dir), 0o666);
  const recovered = await resolveProjectOrder(dir, {
    recent: ['D:\\C', 'D:\\B', 'D:\\A'],
    currentRoot: 'D:\\C',
    platform: 'win32',
  });
  assert.deepEqual(recovered, { order: ['D:\\C', 'D:\\B', 'D:\\A'], projectOrderError: null });
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['D:\\C', 'D:\\B', 'D:\\A']);
});

test('explicit save rejects non-arrays and non-string or blank entries without touching the confirmed file', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-save-invalid-');
  await saveProjectOrder(dir, ['/srv/confirmed-b', '/srv/confirmed-a'], {
    recent: ['/srv/confirmed-b', '/srv/confirmed-a'],
    currentRoot: '/srv/confirmed-b',
    platform: 'linux',
  });
  const before = await readFile(orderFile(dir), 'utf8');
  for (const invalid of [undefined, null, 42, 'not-an-array', { order: ['/srv/a'] }, new Set(['/srv/a'])]) {
    assert.throws(() => validateProjectOrderSubmission(invalid, 'linux'), TypeError);
    await assert.rejects(
      () => saveProjectOrder(dir, invalid, { recent: ['/srv/a', '/srv/b'], currentRoot: '/srv/a', platform: 'linux' }),
      TypeError,
    );
  }
  for (const invalidEntry of [
    ['/srv/a', 42],
    ['/srv/a', null],
    ['/srv/a', undefined],
    ['/srv/a', {}],
    ['/srv/a', ''],
    ['/srv/a', '   '],
    ['  '],
  ]) {
    assert.throws(() => validateProjectOrderSubmission(invalidEntry, 'linux'), TypeError);
    await assert.rejects(
      () => saveProjectOrder(dir, invalidEntry, { recent: ['/srv/a', '/srv/b'], currentRoot: '/srv/a', platform: 'linux' }),
      TypeError,
    );
  }
  assert.equal(await readFile(orderFile(dir), 'utf8'), before, '被拒绝的载荷不改动磁盘');
  assert.deepEqual(await leftoverTemps(dir), []);
});

test('explicit save cleans, dedupes, normalizes against candidates and overwrites the complete order', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-save-ok-');
  const saved = await saveProjectOrder(dir, [
    '  D:\\B  ', 'd:\\b', 'D:\\A', 'D:\\Gone', 'D:\\C',
  ], {
    recent: ['D:\\A', 'D:\\B', 'D:\\C'],
    currentRoot: 'D:\\A',
    platform: 'win32',
  });
  // 已有项目按提交顺序保留；不在候选里的 Gone 被剔除；无缺失项。
  assert.deepEqual(saved, ['D:\\B', 'D:\\A', 'D:\\C']);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['D:\\B', 'D:\\A', 'D:\\C']);
  assert.deepEqual(await leftoverTemps(dir), []);

  // 缺少的候选按最近历史排在最前；当前项目不在历史里时当前项目排最前。
  const withMissing = await saveProjectOrder(dir, ['D:\\A'], {
    recent: ['D:\\E', 'D:\\D', 'D:\\A'],
    currentRoot: 'D:\\F',
    platform: 'win32',
  });
  assert.deepEqual(withMissing, ['D:\\F', 'D:\\E', 'D:\\D', 'D:\\A']);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['D:\\F', 'D:\\E', 'D:\\D', 'D:\\A']);

  // 超过 20 个项目也能显式保存（无 20 条硬上限），且覆盖写入而不是追加。
  const many = Array.from({ length: 24 }, (_, index) => `D:\\Many\\Repo-${index + 1}`);
  const savedMany = await saveProjectOrder(dir, many, { recent: [...many].reverse(), currentRoot: many[0], platform: 'win32' });
  assert.deepEqual(savedMany, many);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), many);

  // 空候选 + 空数组覆盖为空数组。
  assert.deepEqual(await saveProjectOrder(dir, [], { recent: [], currentRoot: null, platform: 'win32' }), []);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), []);
});

test('explicit save propagates real filesystem write failures, leaves prior confirmed content intact and cleans temp files', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-save-fail-');
  await saveProjectOrder(dir, ['/srv/b', '/srv/a'], {
    recent: ['/srv/b', '/srv/a'],
    currentRoot: '/srv/b',
    platform: 'linux',
  });
  const before = await readFile(orderFile(dir), 'utf8');
  await rm(orderFile(dir));
  await mkdir(orderFile(dir));
  await assert.rejects(
    () => saveProjectOrder(dir, ['/srv/a', '/srv/b'], { recent: ['/srv/a', '/srv/b'], currentRoot: '/srv/a', platform: 'linux' }),
    /保存项目标签顺序失败/,
  );
  assert.deepEqual(await leftoverTemps(dir), []);

  await rm(orderFile(dir), { recursive: true, force: true });
  await writeFile(orderFile(dir), before, 'utf8');
  assert.deepEqual(
    await saveProjectOrder(dir, ['/srv/a', '/srv/b'], { recent: ['/srv/a', '/srv/b'], currentRoot: '/srv/a', platform: 'linux' }),
    ['/srv/a', '/srv/b'],
  );
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['/srv/a', '/srv/b']);
  assert.deepEqual(await leftoverTemps(dir), []);
});

test('concurrent explicit saves are serialized as complete atomic replacements', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-save-concurrent-');
  const candidates = ['/srv/a', '/srv/b', '/srv/c', '/srv/d'];
  const results = [];
  for (let index = 0; index < 12; index += 1) {
    const rotated = [...candidates.slice(index % candidates.length), ...candidates.slice(0, index % candidates.length)];
    results.push(saveProjectOrder(dir, rotated, { recent: candidates, currentRoot: '/srv/a', platform: 'linux' }));
  }
  await Promise.all(results);
  // 队列按调用顺序执行：最后提交的写入成为磁盘最终内容，且始终是完整合法 JSON。
  const last = [...candidates.slice(11 % candidates.length), ...candidates.slice(0, 11 % candidates.length)];
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), last);
  assert.deepEqual(await readStoredOrder(dir), last);
  assert.deepEqual(await leftoverTemps(dir), []);
});

test('explicit reset overwrites project-order.json with the default derived from recent history plus a missing current root', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-reset-');
  await saveProjectOrder(dir, ['/srv/c', '/srv/b', '/srv/a'], {
    recent: ['/srv/c', '/srv/b', '/srv/a'],
    currentRoot: '/srv/c',
    platform: 'linux',
  });

  const reset = await resetProjectOrder(dir, {
    recent: ['/srv/b', '/srv/a', '/srv/c'],
    currentRoot: '/srv/c',
    platform: 'linux',
  });
  assert.deepEqual(reset, ['/srv/b', '/srv/a', '/srv/c']);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['/srv/b', '/srv/a', '/srv/c']);
  assert.deepEqual(await leftoverTemps(dir), []);
  assert.equal((await readdir(dir)).includes(PROJECT_ORDER_FILENAME), true, 'reset overwrites, never deletes the file');

  const withCurrent = await resetProjectOrder(dir, {
    recent: ['/srv/b', '/srv/a'],
    currentRoot: '/srv/current',
    platform: 'linux',
  });
  assert.deepEqual(withCurrent, ['/srv/current', '/srv/b', '/srv/a']);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['/srv/current', '/srv/b', '/srv/a']);
});

test('explicit reset is idempotent for empty candidates and when the stored order already equals the default', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-reset-idempotent-');
  assert.deepEqual(await resetProjectOrder(dir, { recent: [], currentRoot: null, platform: 'linux' }), []);
  assert.equal((await readdir(dir)).includes(PROJECT_ORDER_FILENAME), false, 'no order file is created for an empty candidate set');

  const order = ['/srv/a', '/srv/b'];
  await saveProjectOrder(dir, order, { recent: order, currentRoot: '/srv/a', platform: 'linux' });
  const before = await readFile(orderFile(dir), 'utf8');
  assert.deepEqual(
    await resetProjectOrder(dir, { recent: ['/srv/a', '/srv/b'], currentRoot: '/srv/a', platform: 'linux' }),
    order,
  );
  assert.equal(await readFile(orderFile(dir), 'utf8'), before);
  assert.deepEqual(await resetProjectOrder(dir, { recent: [], currentRoot: null, platform: 'linux' }), []);
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), [], 'empty reset keeps a valid array file instead of deleting it');

  // 非规范文件（未 trim/重复/大小写变体）在恢复默认时按原始解析值比较并写回规范 JSON。
  await writeStoredOrder(dir, [' /srv/a ', '/srv/a', '/srv/b']);
  assert.deepEqual(
    await resetProjectOrder(dir, { recent: ['/srv/a', '/srv/b'], currentRoot: '/srv/a', platform: 'linux' }),
    ['/srv/a', '/srv/b'],
  );
  assert.equal(
    await readFile(orderFile(dir), 'utf8'),
    `${JSON.stringify(['/srv/a', '/srv/b'], null, 2)}\n`,
    'reset rewrites non-canonical file contents',
  );
});

test('explicit reset propagates real filesystem failures without leaving temp files or a half-written file', async (t) => {
  const dir = await makeTempDir(t, 'matt-order-reset-fail-');
  await saveProjectOrder(dir, ['/srv/b', '/srv/a'], {
    recent: ['/srv/b', '/srv/a'],
    currentRoot: '/srv/b',
    platform: 'linux',
  });
  const before = await readFile(orderFile(dir), 'utf8');
  await rm(orderFile(dir));
  await mkdir(orderFile(dir));
  await assert.rejects(
    () => resetProjectOrder(dir, { recent: ['/srv/a', '/srv/b'], currentRoot: '/srv/a', platform: 'linux' }),
    /保存项目标签顺序失败/,
  );
  assert.deepEqual(await leftoverTemps(dir), []);

  await rm(orderFile(dir), { recursive: true, force: true });
  await writeFile(orderFile(dir), before, 'utf8');
  assert.deepEqual(
    await resetProjectOrder(dir, { recent: ['/srv/a', '/srv/b'], currentRoot: '/srv/a', platform: 'linux' }),
    ['/srv/a', '/srv/b'],
  );
  assert.deepEqual(JSON.parse(await readFile(orderFile(dir), 'utf8')), ['/srv/a', '/srv/b']);
  assert.deepEqual(await leftoverTemps(dir), []);
});
