import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { createPanelServer, scanWorkspace } from '../server.mjs';
import { countBodyHits, searchableMarkdownText, splitSearchTerms } from '../card-search.mjs';

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

async function createWorkspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-local-panel-cache-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function createPanel(t) {
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  return panel;
}

async function post(panel, endpoint, body = {}) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function writeFeature(root, feature, spec, tickets) {
  const dir = path.join(root, '.scratch', feature);
  await mkdir(path.join(dir, 'issues'), { recursive: true });
  await writeFile(path.join(dir, 'spec.md'), spec);
  for (const [name, markdown] of Object.entries(tickets)) {
    await writeFile(path.join(dir, 'issues', name), markdown);
  }
}

test('scan keeps a read-only body for every readable object and skips unreadable ones', async (t) => {
  const root = await createWorkspace(t);
  await writeFeature(root, 'demo', '# Demo\n\nspec body\n', {
    '01-first.md': '# First\n\nType: task\nStatus: ready-for-agent\n\nfirst body\n',
    '02-second.md': '# Second\n\nType: task\nStatus: ready-for-agent\n\nsecond body\n',
  });
  await writeFile(path.join(root, '.scratch', 'demo', 'issues', '03-big.md'), '# Big\n\n' + 'x'.repeat(1024 * 1024 + 1));

  const { result, internals, bodies } = await scanWorkspace(root);
  // 合成的虚拟父级没有对应文件，本来就没有正文；这里只断言真实可读的对象。
  const readable = [...result.parents, ...result.tickets]
    .filter((item) => !item.readError && !item.virtual);
  assert.equal(readable.length, 3);
  for (const item of readable) {
    const cached = bodies.get(item.id);
    assert.ok(cached, `expected a cached body for ${item.id}`);
    assert.equal(cached.contentHash, item.contentHash);
    assert.equal(typeof cached.markdown, 'string');
    assert.ok(internals.has(item.id));
  }
  for (const item of [...result.parents, ...result.tickets].filter((entry) => entry.virtual)) {
    assert.equal(bodies.has(item.id), false);
  }

  const oversized = result.tickets.find((item) => /03-big/.test(item.relativePath));
  assert.ok(oversized.readError);
  assert.equal(bodies.has(oversized.id), false);
});

test('detail read refreshes the cached body and its hash, and re-counting reflects the new text', async (t) => {
  const root = await createWorkspace(t);
  await writeFeature(root, 'demo', '# Demo\n\nspec body\n', {
    '01-first.md': '# First\n\nType: task\nStatus: ready-for-agent\n\n命中的一段正文\n',
  });

  const panel = await createPanel(t);
  const selected = await (await post(panel, '/api/select-root', { root })).json();
  const ticket = selected.tickets.find((item) => item.ticketNumber === '01');
  assert.ok(ticket);

  const before = await (await post(panel, '/api/read', { id: ticket.id })).json();
  assert.equal(before.bodyChanged, false);
  assert.equal(countBodyHits(searchableMarkdownText(before.markdown), splitSearchTerms('命中')), 1);

  await writeFile(
    path.join(root, '.scratch', 'demo', 'issues', '01-first.md'),
    '# First\n\nType: task\nStatus: ready-for-agent\n\n命中的一段正文\n\n命中的另一段正文\n',
    'utf8',
  );
  const after = await (await post(panel, '/api/read', { id: ticket.id })).json();
  assert.equal(after.bodyChanged, true);
  assert.notEqual(after.contentHash, before.contentHash);
  assert.equal(after.object.contentHash, after.contentHash);
  assert.equal(countBodyHits(searchableMarkdownText(after.markdown), splitSearchTerms('命中')), 2);
});

test('a failed detail read evicts only that body until a successful read or refresh', async (t) => {
  const root = await createWorkspace(t);
  const file = path.join(root, '.scratch', 'demo', 'issues', '01-first.md');
  const header = '# First\n\nType: task\nStatus: open\n\n';
  await writeFeature(root, 'demo', '# Demo\n', {
    '01-first.md': header + '独有词 独有词',
    '02-other.md': '# Other\n\nType: research\nStatus: open\n\n旁证词',
  });
  const panel = await createPanel(t);
  const selected = await (await post(panel, '/api/select-root', { root })).json();
  const { id } = selected.tickets.find((item) => item.ticketNumber === '01');
  const other = selected.tickets.find((item) => item.ticketNumber === '02');
  const virtual = selected.parents.find((item) => item.virtual);
  const read = async (target) => (await post(panel, '/api/read', { id: target })).json();
  const search = async (text) => (await post(panel, '/api/search', { text })).json();

  assert.equal((await read(virtual.id)).unavailable, true);
  assert.deepEqual(await search('独有词'), { hits: { [id]: 2 }, totalHits: 2, unreadable: 0 });
  await rm(file);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal((await read(id)).unavailable, true);
    assert.deepEqual(await search('独有词'), { hits: {}, totalHits: 0, unreadable: 1 });
    assert.deepEqual(await search('旁证词'), { hits: { [other.id]: 1 }, totalHits: 1, unreadable: 1 });
  }

  // 原样恢复时哈希与扫描时相同，搜索仍需从不可读恢复。
  await writeFile(file, header + '独有词 独有词');
  assert.equal((await read(id)).bodyChanged, true);
  assert.deepEqual(await search('独有词'), { hits: { [id]: 2 }, totalHits: 2, unreadable: 0 });
  await rm(file);
  assert.equal((await read(id)).unavailable, true);
  await writeFile(file, header + '重读词');
  assert.equal((await read(id)).bodyChanged, true);
  assert.deepEqual(await search('独有词'), { hits: {}, totalHits: 0, unreadable: 0 });
  assert.deepEqual(await search('重读词'), { hits: { [id]: 1 }, totalHits: 1, unreadable: 0 });

  await rm(file);
  assert.equal((await read(id)).unavailable, true);
  await writeFile(file, header + '刷新词');
  const refreshed = await (await post(panel, '/api/refresh')).json();
  const restored = refreshed.tickets.find((item) => item.ticketNumber === '01');
  assert.deepEqual(await search('重读词'), { hits: {}, totalHits: 0, unreadable: 0 });
  assert.deepEqual(await search('刷新词'), { hits: { [restored.id]: 1 }, totalHits: 1, unreadable: 0 });
});

test('rescanning a different root replaces the cached bodies instead of mixing them', async (t) => {
  const first = await createWorkspace(t);
  const second = await createWorkspace(t);
  await writeFeature(first, 'demo', '# Demo\n', {
    '01-first.md': '# First\n\nType: task\nStatus: ready-for-agent\n\nalpha body\n',
  });
  await writeFeature(second, 'other', '# Other\n', {
    '01-first.md': '# First\n\nType: task\nStatus: ready-for-agent\n\nbeta body\n',
  });

  const panel = await createPanel(t);
  const alpha = await (await post(panel, '/api/select-root', { root: first })).json();
  const alphaTicket = alpha.tickets.find((item) => item.ticketNumber === '01');
  await post(panel, '/api/read', { id: alphaTicket.id });
  await rm(path.join(first, '.scratch', 'demo', 'issues', '01-first.md'));
  const failed = await (await post(panel, '/api/read', { id: alphaTicket.id })).json();
  assert.equal(failed.unavailable, true);
  const missing = await (await post(panel, '/api/search', { text: 'alpha' })).json();
  assert.deepEqual(missing, { hits: {}, totalHits: 0, unreadable: 1 });

  const beta = await (await post(panel, '/api/select-root', { root: second })).json();
  assert.equal(beta.root, second);
  const betaTicket = beta.tickets.find((item) => item.ticketNumber === '01');
  assert.notEqual(betaTicket.id, alphaTicket.id);
  const search = await (await post(panel, '/api/search', { text: 'alpha beta' })).json();
  assert.deepEqual(search, { hits: { [betaTicket.id]: 1 }, totalHits: 1, unreadable: 0 });
  const betaBody = await (await post(panel, '/api/read', { id: betaTicket.id })).json();
  assert.match(betaBody.markdown, /beta body/);

  const stale = await post(panel, '/api/read', { id: alphaTicket.id });
  assert.equal(stale.status, 404);
});
