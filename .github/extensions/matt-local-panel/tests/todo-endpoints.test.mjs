import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMcpSession } from '../mcp-server.mjs';
import { createPanelServer } from '../server.mjs';

async function createWorkspace(t, prefix = 'matt-todo-ws-') {
  const rawRoot = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(rawRoot, { recursive: true, force: true }));
  const root = await realpath(rawRoot);
  const feature = path.join(root, '.scratch', 'demo');
  await mkdir(path.join(feature, 'issues'), { recursive: true });
  await writeFile(path.join(feature, 'spec.md'), '# Demo\n\nStatus: ready-for-agent\n');
  await writeFile(
    path.join(feature, 'issues', '01-sample.md'),
    '# 01: Sample\n\nType: task\nStatus: ready-for-agent\n',
  );
  return root;
}

async function createPanel(t, options = {}) {
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-todo-data-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const panel = await createPanelServer({ dataDirectory, ...options });
  t.after(() => panel.close());
  return panel;
}

async function postJson(panel, endpoint, body = {}) {
  const origin = new URL(panel.url).origin;
  const response = await fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const ENTRY_ID = 'abcdef123456';
const ENTRY_ID2 = '123456789abc';
const ENTRY_TIME = '2026-01-02T03:04:05Z';

function entry({ id = ENTRY_ID, title = '示例待办', refs = [] } = {}) {
  return [
    `## [${id}] ${title}`,
    `Updated: ${ENTRY_TIME}`,
    `Source: manual`,
    `Created: ${ENTRY_TIME}`,
    ...refs.map((ref) => `Ref: ${ref}`),
    '',
    '### 备注',
    '',
    '第一行',
    '第二行',
    '',
    '<!-- todo:end -->',
    '',
  ].join('\n');
}

test('待办 HTTP 端点沿用工作区校验，写入回执、冲突保护与二次确认删除共享同一内核', async (t) => {
  const root = await createWorkspace(t);
  const file = path.join(root, '.scratch', 'todos.md');
  const panel = await createPanel(t, { todoNow: () => new Date('2026-01-02T03:04:05Z') });

  const noRoot = await postJson(panel, '/api/todos/list');
  assert.equal(noRoot.status, 409, '未确认工作区时不得读取待办');
  const selected = await postJson(panel, '/api/select-root', { root });
  assert.equal(selected.status, 200);

  const empty = await postJson(panel, '/api/todos/list');
  assert.equal(empty.status, 200);
  assert.equal(empty.body.root, root);
  assert.equal(empty.body.exists, false);
  assert.equal(empty.body.digest, 'absent');
  assert.equal(empty.body.text, '');
  assert.deepEqual(empty.body.items, []);
  assert.deepEqual(empty.body.diagnostics, []);
  // 空态读取不得创建清单文件。
  await assert.rejects(access(file));

  for (const bad of [
    { title: 'x', expectedDigest: 'absent', source: 'manual' },
    { title: 'x', expectedDigest: 'absent', addRefs: ['.scratch/demo/spec.md'] },
    { title: 'x', expectedDigest: 'not-a-digest' },
    { expectedDigest: 'absent' },
    { title: 'x', notes: 1, expectedDigest: 'absent' },
  ]) {
    const rejected = await postJson(panel, '/api/todos/create', bad);
    assert.equal(rejected.status, 400, JSON.stringify(bad));
    assert.match(rejected.body.error, /待办|title|notes|expectedDigest|不接受|缺少|须为/);
  }
  await assert.rejects(access(file));

  const conflict = await postJson(panel, '/api/todos/create', { title: 'x', expectedDigest: '0'.repeat(64) });
  assert.equal(conflict.status, 200);
  assert.equal(conflict.body.status, 'rejected');
  assert.equal(conflict.body.data.execution, 'conflict');
  await assert.rejects(access(file));

  const created = await postJson(panel, '/api/todos/create', {
    title: '第一条',
    notes: '第一行\n第二行',
    expectedDigest: 'absent',
  });
  assert.equal(created.body.status, 'saved', created.body.message);
  const id = created.body.data.id;
  assert.match(id, /^[a-f0-9]{12}$/);
  assert.equal(created.body.data.operation, 'create');
  assert.equal(created.body.data.digestBefore, 'absent');
  assert.equal(created.body.data.verification, 'verified');
  const bytes = await readFile(file);
  assert.equal(created.body.data.digestAfter, createHash('sha256').update(bytes).digest('hex'));
  assert.match(bytes.toString('utf8'), /Source: manual/);

  const read1 = await postJson(panel, '/api/todos/list');
  assert.equal(read1.body.exists, true);
  assert.equal(read1.body.digest, created.body.data.digestAfter);
  assert.equal(read1.body.items.length, 1);
  assert.equal(read1.body.items[0].id, id);
  assert.equal(read1.body.items[0].title, '第一条');
  assert.equal(read1.body.items[0].source, 'manual');
  assert.equal(read1.body.items[0].status, 'pending');
  assert.equal(read1.body.items[0].notes, '第一行\r\n第二行');
  assert.deepEqual(read1.body.items[0].refs, []);

  const stale = await postJson(panel, '/api/todos/patch', {
    id,
    expectedDigest: '0'.repeat(64),
    title: '不应保存',
  });
  assert.equal(stale.status, 200);
  assert.equal(stale.body.status, 'rejected');
  assert.equal(stale.body.data.execution, 'conflict');
  assert.deepEqual(await readFile(file), bytes);

  for (const bad of [
    { id, expectedDigest: read1.body.digest, addRefs: ['.scratch/demo/spec.md'] },
    { id, expectedDigest: read1.body.digest },
    { id: 'nope', expectedDigest: read1.body.digest, title: 'x' },
    { id, expectedDigest: 'absent', title: 'x' },
    { id, expectedDigest: read1.body.digest, title: 42 },
  ]) {
    assert.equal((await postJson(panel, '/api/todos/patch', bad)).status, 400, JSON.stringify(bad));
  }

  const patched = await postJson(panel, '/api/todos/patch', {
    id,
    expectedDigest: read1.body.digest,
    title: '改后标题',
    notes: '新备注',
  });
  assert.equal(patched.body.status, 'saved', patched.body.message);
  const read2 = await postJson(panel, '/api/todos/list');
  assert.equal(read2.body.items[0].id, id);
  assert.equal(read2.body.items[0].title, '改后标题');
  assert.equal(read2.body.items[0].notes, '新备注');
  assert.equal(read2.body.items[0].source, 'manual');

  const missing = await postJson(panel, '/api/todos/patch', {
    id: 'ffffffffffff',
    expectedDigest: read2.body.digest,
    title: 'x',
  });
  assert.equal(missing.body.status, 'rejected');
  assert.match(missing.body.message, /未找到/);

  assert.equal((await postJson(panel, '/api/todos/delete', { id, expectedDigest: read2.body.digest, extra: true })).status, 400);
  const deleteConflict = await postJson(panel, '/api/todos/delete', { id, expectedDigest: '0'.repeat(64) });
  assert.equal(deleteConflict.body.status, 'rejected');
  assert.equal(deleteConflict.body.data.execution, 'conflict');
  assert.equal((await postJson(panel, '/api/todos/list')).body.items.length, 1);

  const deleted = await postJson(panel, '/api/todos/delete', { id, expectedDigest: read2.body.digest });
  assert.equal(deleted.body.status, 'saved', deleted.body.message);
  assert.equal(deleted.body.data.operation, 'delete');
  assert.equal((await stat(file)).isFile(), true, '删除最后一条不得删除清单文件');
  assert.doesNotMatch(await readFile(file, 'utf8'), new RegExp(id));
  const read3 = await postJson(panel, '/api/todos/list');
  assert.equal(read3.body.exists, true);
  assert.deepEqual(read3.body.items, []);
  assert.equal(read3.body.digest, deleted.body.data.digestAfter);
});

test('切换项目隔离待办清单，旧项目的 ID 与指纹不能写入新项目', async (t) => {
  const rootA = await createWorkspace(t, 'matt-todo-ws-a-');
  const rootB = await createWorkspace(t, 'matt-todo-ws-b-');
  await mkdir(path.join(rootA, '.scratch'), { recursive: true });
  await mkdir(path.join(rootB, '.scratch'), { recursive: true });
  await writeFile(path.join(rootA, '.scratch', 'todos.md'), entry({ id: ENTRY_ID, title: '甲项目待办' }));
  await writeFile(path.join(rootB, '.scratch', 'todos.md'), entry({ id: ENTRY_ID2, title: '乙项目待办' }));
  const panel = await createPanel(t);

  await postJson(panel, '/api/select-root', { root: rootA });
  const listA = await postJson(panel, '/api/todos/list');
  assert.deepEqual(listA.body.items.map((item) => item.title), ['甲项目待办']);
  assert.equal(listA.body.root, rootA);

  await postJson(panel, '/api/select-root', { root: rootB });
  const listB = await postJson(panel, '/api/todos/list');
  assert.deepEqual(listB.body.items.map((item) => item.title), ['乙项目待办']);
  assert.equal(listB.body.root, rootB);
  assert.equal(listB.body.items.some((item) => item.id === ENTRY_ID), false);

  const crossProject = await postJson(panel, '/api/todos/patch', {
    id: ENTRY_ID,
    expectedDigest: listB.body.digest,
    title: '串项目',
  });
  assert.equal(crossProject.body.status, 'rejected');
  assert.equal(crossProject.body.data.execution, 'not_executed');
  assert.match(await readFile(path.join(rootB, '.scratch', 'todos.md'), 'utf8'), /乙项目待办/);
  assert.match(await readFile(path.join(rootA, '.scratch', 'todos.md'), 'utf8'), /甲项目待办/);

  await postJson(panel, '/api/select-root', { root: rootA });
  const backA = await postJson(panel, '/api/todos/list');
  assert.deepEqual(backA.body.items.map((item) => item.title), ['甲项目待办']);
  assert.equal(backA.body.digest, listA.body.digest);
});

test('待办列表保留只读引用并标出不可用目标，编辑标题与备注不改变身份和引用', async (t) => {
  const root = await createWorkspace(t);
  const file = path.join(root, '.scratch', 'todos.md');
  const spec = '.scratch/demo/spec.md';
  const gone = '.scratch/demo/issues/99-gone.md';
  await writeFile(file, entry({ title: '带引用的待办', refs: [spec, gone] }));
  const panel = await createPanel(t);

  await postJson(panel, '/api/select-root', { root });
  const listed = await postJson(panel, '/api/todos/list');
  assert.equal(listed.body.diagnostics.length, 0, JSON.stringify(listed.body.diagnostics));
  const entryView = listed.body.items[0];
  assert.equal(entryView.status, 'linked');
  assert.deepEqual(entryView.refs, [
    { path: spec, available: true },
    { path: gone, available: false },
  ]);

  const patched = await postJson(panel, '/api/todos/patch', {
    id: ENTRY_ID,
    expectedDigest: listed.body.digest,
    title: '保留引用',
    notes: '新的\n多行备注',
  });
  assert.equal(patched.body.status, 'saved', patched.body.message);
  const after = await postJson(panel, '/api/todos/list');
  const updated = after.body.items[0];
  assert.equal(updated.id, ENTRY_ID);
  assert.equal(updated.title, '保留引用');
  assert.equal(updated.status, 'linked');
  assert.deepEqual(updated.refs, [
    { path: spec, available: true },
    { path: gone, available: false },
  ]);
  assert.match(updated.notes, /新的\r?\n多行备注/);
  assert.match(await readFile(file, 'utf8'), /Ref: \.scratch\/demo\/issues\/99-gone\.md/);
});

test('清单结构异常时列表给出定位诊断，创建、编辑与删除都整份拒写', async (t) => {
  const root = await createWorkspace(t);
  const file = path.join(root, '.scratch', 'todos.md');
  const brokenText = entry({ title: '仍可读的条目' }) + '## [] broken\n';
  await writeFile(file, brokenText);
  const panel = await createPanel(t);

  await postJson(panel, '/api/select-root', { root });
  const listed = await postJson(panel, '/api/todos/list');
  assert.equal(listed.status, 200);
  assert.equal(listed.body.items.length, 1);
  assert.equal(listed.body.items[0].id, ENTRY_ID);
  assert.ok(listed.body.diagnostics.length > 0);
  assert.ok(listed.body.diagnostics[0].line > 0);
  assert.equal(listed.body.text, brokenText);

  for (const [endpoint, body] of [
    ['/api/todos/create', { title: '不应写入', expectedDigest: listed.body.digest }],
    ['/api/todos/patch', { id: ENTRY_ID, expectedDigest: listed.body.digest, title: '不应写入' }],
    ['/api/todos/delete', { id: ENTRY_ID, expectedDigest: listed.body.digest }],
  ]) {
    const rejected = await postJson(panel, endpoint, body);
    assert.equal(rejected.status, 200, endpoint);
    assert.equal(rejected.body.status, 'rejected', endpoint);
    assert.match(rejected.body.message, /结构异常/, endpoint);
    assert.equal(rejected.body.data.execution, 'not_executed', endpoint);
    assert.ok(Array.isArray(rejected.body.data.diagnostics) && rejected.body.data.diagnostics.length > 0, endpoint);
    assert.equal(await readFile(file, 'utf8'), brokenText, endpoint);
  }

  // 修复文件后刷新读取恢复条目，并以最新指纹继续写入。
  const repairedText = entry({ title: '修复后的条目' });
  await writeFile(file, repairedText);
  const repaired = await postJson(panel, '/api/todos/list');
  assert.equal(repaired.status, 200);
  assert.deepEqual(repaired.body.diagnostics, []);
  assert.equal(repaired.body.text, repairedText);
  assert.notEqual(repaired.body.digest, listed.body.digest);
  assert.deepEqual(repaired.body.items.map((item) => item.title), ['修复后的条目']);
  const savedAfterRepair = await postJson(panel, '/api/todos/patch', {
    id: ENTRY_ID,
    expectedDigest: repaired.body.digest,
    title: '修复后更新',
  });
  assert.equal(savedAfterRepair.body.status, 'saved');
  assert.equal(savedAfterRepair.body.data.verification, 'verified');
});

test('保存冲突后重新读取最新内容与指纹，再用最新指纹重试', async (t) => {
  const root = await createWorkspace(t);
  const file = path.join(root, '.scratch', 'todos.md');
  await writeFile(file, entry({ title: '面板草稿前' }));
  const panel = await createPanel(t);
  await postJson(panel, '/api/select-root', { root });
  const stale = await postJson(panel, '/api/todos/list');

  // 另一会话先改清单：旧指纹保存被拒，磁盘内容不被覆盖。
  const externalText = entry({ title: '外部修改' });
  await writeFile(file, externalText);
  const conflict = await postJson(panel, '/api/todos/patch', {
    id: ENTRY_ID,
    expectedDigest: stale.body.digest,
    title: '面板草稿',
    notes: '面板备注',
  });
  assert.equal(conflict.status, 200);
  assert.equal(conflict.body.status, 'rejected');
  assert.equal(conflict.body.data.execution, 'conflict');
  assert.equal(await readFile(file, 'utf8'), externalText);

  // 重叠展示所需的最新内容与指纹来自重新读取。
  const latest = await postJson(panel, '/api/todos/list');
  assert.notEqual(latest.body.digest, stale.body.digest);
  assert.equal(latest.body.text, externalText);
  assert.equal(latest.body.items[0].title, '外部修改');

  const retried = await postJson(panel, '/api/todos/patch', {
    id: ENTRY_ID,
    expectedDigest: latest.body.digest,
    title: '面板草稿',
    notes: '面板备注',
  });
  assert.equal(retried.body.status, 'saved');
  assert.equal(retried.body.data.verification, 'verified');
  const after = await postJson(panel, '/api/todos/list');
  assert.equal(after.body.items[0].title, '面板草稿');
  assert.equal(after.body.items[0].notes, '面板备注');
});

test('仅 App 可见的 panel_* 待办工具与 HTTP 端点共享读取、编辑、删除与冲突回执', async (t) => {
  const root = await createWorkspace(t);
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-todo-mcp-data-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const fixedNow = () => new Date('2026-01-02T03:04:05Z');
  const session = createMcpSession({
    root,
    dataDirectory,
    enableUi: true,
    env: {},
    panelServiceOptions: { todoNow: fixedNow },
  });
  t.after(() => session.dispose());
  const init = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } },
    },
  });
  assert.ok(init.result);

  let rpcId = 1;
  const callTool = async (name, args = {}) => {
    const response = await session.dispatchMessage({
      jsonrpc: '2.0',
      id: rpcId++,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    assert.equal(response.error, undefined, `${name} 不应返回 JSON-RPC 错误`);
    return response.result;
  };

  const selected = await callTool('panel_select_root', { instanceId: 'view-1', root });
  assert.equal(selected.isError, false);

  const listed = await callTool('panel_list_todos', { instanceId: 'view-1' });
  assert.equal(listed.isError, false);
  assert.equal(listed.structuredContent.exists, false);
  assert.equal(listed.structuredContent.digest, 'absent');

  const created = await callTool('panel_create_todo', {
    instanceId: 'view-1',
    title: '工具新增',
    notes: '来自面板',
    expectedDigest: 'absent',
  });
  assert.equal(created.isError, false, JSON.stringify(created.structuredContent));
  assert.equal(created.structuredContent.status, 'saved');
  const id = created.structuredContent.data.id;
  const firstDigest = created.structuredContent.data.digestAfter;

  const listedAfterCreate = await callTool('panel_list_todos', { instanceId: 'view-1' });
  const createdItem = listedAfterCreate.structuredContent.items[0];
  assert.equal(createdItem.id, id);
  assert.equal(createdItem.source, 'manual');
  assert.equal(createdItem.title, '工具新增');
  assert.match(createdItem.notes, /来自面板/);

  const patched = await callTool('panel_patch_todo', {
    instanceId: 'view-1',
    id,
    expectedDigest: firstDigest,
    title: '工具改名',
    notes: '改后备注',
  });
  assert.equal(patched.isError, false);
  assert.equal(patched.structuredContent.status, 'saved');
  const secondDigest = patched.structuredContent.data.digestAfter;

  const stale = await callTool('panel_patch_todo', {
    instanceId: 'view-1',
    id,
    expectedDigest: firstDigest,
    title: '过期保存',
  });
  assert.equal(stale.isError, false);
  assert.equal(stale.structuredContent.status, 'rejected');
  assert.equal(stale.structuredContent.data.execution, 'conflict');

  const denied = await callTool('panel_patch_todo', {
    instanceId: 'view-1',
    id,
    expectedDigest: secondDigest,
    addRefs: ['.scratch/demo/spec.md'],
  });
  assert.equal(denied.isError, true);
  assert.equal(denied.structuredContent.status, 400);

  const deleted = await callTool('panel_delete_todo', {
    instanceId: 'view-1',
    id,
    expectedDigest: secondDigest,
  });
  assert.equal(deleted.isError, false);
  assert.equal(deleted.structuredContent.status, 'saved');
  assert.equal((await callTool('panel_list_todos', { instanceId: 'view-1' })).structuredContent.items.length, 0);

  // 面板工具与 HTTP 读到的是同一份磁盘清单（另一入口新写后，这里能读到新指纹）。
  const panel = await createPanel(t, { todoNow: fixedNow });
  await postJson(panel, '/api/select-root', { root });
  const httpCreated = await postJson(panel, '/api/todos/create', {
    title: 'HTTP 新增',
    expectedDigest: deleted.structuredContent.data.digestAfter,
  });
  assert.equal(httpCreated.body.status, 'saved');
  const finalList = await callTool('panel_list_todos', { instanceId: 'view-1' });
  assert.equal(finalList.structuredContent.digest, httpCreated.body.data.digestAfter);
  assert.deepEqual(finalList.structuredContent.items.map((item) => item.title), ['HTTP 新增']);
});
