import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTodoTools } from '../todo-tools.mjs';

async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matt-todo-tools-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tools = createTodoTools();
  const call = (name, args = {}) => tools.find(t => t.name === 'todo_' + name).handler({ root, ...args });
  return { root, tools, call };
}

test('public tools require explicit roots, own system fields and expose no deletion', async t => {
  const { root, tools, call } = await setup(t);
  assert.deepEqual(tools.map(tool => tool.name), ['todo_list', 'todo_get', 'todo_create', 'todo_patch']);
  for (const tool of tools) {
    assert.ok(tool.parameters.required.includes('root'));
    assert.equal(tool.parameters.additionalProperties, false);
    assert.equal((await tool.handler({})).status, 'rejected');
  }
  assert.equal((await call('list', { root: '.' })).status, 'rejected');
  const create = { expectedDigest: 'absent', title: '想法', notes: 'first\nsecond' };
  for (const bad of [{ title: ' ' }, { title: 'a\nb' }, { notes: 1 }, { source: 'manual' },
    { addRefs: [] }, { refs: [] }, { root: undefined }, { id: '000000000000' }, { notes: '<!-- todo:end -->' }]) {
    assert.equal((await call('create', { ...create, ...bad })).status, 'rejected');
  }
  assert.deepEqual(await fs.readdir(root), []);
  const saved = await call('create', create);
  assert.equal(saved.status, 'saved', saved.message);
  const { id, digestAfter: expectedDigest } = saved.data;
  const get = await call('get', { id });
  assert.equal(get.data.source, 'agent');
  assert.equal(get.data.notes, 'first\r\nsecond');
  assert.equal(get.data.digest, expectedDigest);
  for (const bad of [{ delete: true }, { bodyDigest: expectedDigest }, { createdAt: 'x' },
    { status: 'linked' }, { source: 'manual' }, { unknown: 0 }, { expectedDigest: 'absent' }]) {
    assert.equal((await call('patch', { id, expectedDigest, title: 'bad', ...bad })).status, 'rejected');
  }
  assert.equal((await call('patch', { id, expectedDigest })).status, 'rejected');
  assert.equal((await call('patch', { id, expectedDigest, title: 'new' })).status, 'saved');
  assert.equal((await call('get', { id })).data.notes, get.data.notes);
});

test('list and detail pages respect budgets, original order, totals and snapshot cursors', async t => {
  const { call, root } = await setup(t);
  const empty = (await call('list')).data;
  assert.equal(empty.exists, false);
  assert.equal(empty.scanComplete, true);
  const notes = '😀"一'.repeat(900);
  const one = await call('create', { expectedDigest: 'absent', title: 'B', notes });
  const two = await call('create', { expectedDigest: one.data.digestAfter, title: 'A' });
  const id = one.data.id;
  const ref = '.scratch/demo/map.md';
  await fs.mkdir(path.join(root, '.scratch/demo'));
  await fs.writeFile(path.join(root, ref), '# Demo\n\nStatus: open\n');
  const linked = await call('patch', { id, expectedDigest: two.data.digestAfter, addRefs: [ref] });
  assert.equal(linked.status, 'saved', linked.message);
  const first = (await call('list', { pageSize: 1 })).data;
  assert.equal(first.scanComplete, false);
  assert.deepEqual(first.items, [{ id, title: 'B', status: 'linked', source: 'agent',
    updatedAt: first.items[0].updatedAt, hasNotes: true, refCount: 1 }]);
  const last = (await call('list', { cursor: first.nextCursor })).data;
  assert.equal(last.items[0].title, 'A');
  assert.equal(last.nextCursor, null);
  assert.equal(last.scanComplete, true);
  const pending = (await call('list', { status: 'pending' })).data;
  assert.deepEqual(pending.totals, { all: 2, pending: 1, linked: 1 });
  assert.deepEqual(pending.items.map(i => i.id), [two.data.id]);
  for (const bad of [{ status: 'bad' }, { pageSize: 201 }, { maxChars: 64001 }, { cursor: 'bad' },
    { cursor: first.nextCursor, status: 'linked' }]) assert.equal((await call('list', bad)).status, 'rejected');
  const get = args => call('get', { id, maxChars: 1024, ...args });
  let page = (await get()).data;
  assert.deepEqual(page.refs, [{ path: ref, available: true }]);
  const cursor = page.nextCursor;
  assert.ok(cursor);
  let full = '';
  for (;;) {
    assert.ok(JSON.stringify(page).length <= 1024);
    assert.ok(page.notes.isWellFormed());
    full += page.notes;
    if (!page.nextCursor) break;
    page = (await get({ cursor: page.nextCursor })).data;
  }
  assert.equal(page.complete, true);
  assert.equal(full, notes);
  await fs.unlink(path.join(root, ref));
  assert.equal((await get()).data.refs[0].available, false);
  await call('patch', { id, expectedDigest: first.digest, notes: 'change' });
  assert.equal((await get({ cursor })).status, 'rejected');
  assert.equal((await call('list', { cursor: first.nextCursor })).status, 'rejected');
});

test('default page size, budget and diagnostics never imply a complete partial scan', async t => {
  const { root, call } = await setup(t);
  const file = path.join(root, '.scratch/todos.md');
  await fs.mkdir(path.dirname(file));
  const entries = Array.from({ length: 51 }, (_, i) => [
    '## [' + i.toString(16).padStart(12, '0') + '] title', 'Created: 2026-01-01T00:00:00Z',
    'Updated: 2026-01-01T00:00:00Z', 'Source: agent', '<!-- todo:end -->', '',
  ].join('\n')).join('');
  await fs.writeFile(file, entries);
  const initial = (await call('list')).data;
  assert.equal(initial.items.length, 50);
  const small = (await call('list', { maxChars: 1024 })).data;
  assert.ok(small.items.length > 0 && small.nextCursor && JSON.stringify(small).length <= 1024);
  await fs.appendFile(file, '## [] broken\n');
  const broken = (await call('list', { pageSize: 200 })).data;
  assert.equal(broken.items.length, 51);
  assert.equal(broken.nextCursor, null);
  assert.equal(broken.scanComplete, false);
  assert.equal(broken.diagnostics[0].line, 256);
});

test('invalid Unicode is never silently rewritten and rejected writes identify the request', async t => {
  const { call } = await setup(t);
  const expectedDigest = 'absent';
  const bad = await call('create', { expectedDigest, title: 'x', notes: '\uD800' });
  assert.equal(bad.status, 'rejected');
  const denied = await call('create', { expectedDigest, title: 'x', source: 'manual' });
  assert.equal(denied.data.digestBefore, expectedDigest);
  assert.equal(denied.data.execution, 'not_executed');
  assert.equal((await call('list')).data.exists, false);
});
