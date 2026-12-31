import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { readTodos, createTodo, patchTodo, deletePanelTodo } from '../todo-store.mjs';

async function workspace(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matt-todos-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { root, file: path.join(root, '.scratch', 'todos.md') };
}

test('empty reads do not create .scratch and competing first creates publish one whole manual item', async t => {
  const { root, file } = await workspace(t);
  const before = await readTodos(root);
  assert.equal(before.exists, false);
  assert.equal(before.digest, 'absent');
  assert.deepEqual(before.items, []);
  assert.deepEqual(await fs.readdir(root), []);
  const results = await Promise.all(['one', 'two'].map(title =>
    createTodo(root, { title, expectedDigest: 'absent' }, 'manual')));
  assert.deepEqual(results.map(r => r.status).sort(), ['rejected', 'saved']);
  const { data } = results.find(r => r.status === 'saved');
  const bytes = await fs.readFile(file);
  assert.equal(data.digestBefore, 'absent');
  assert.equal(data.digestAfter, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(data.verification, 'verified');
  assert.match(data.id, /^[a-f0-9]{12}$/);
  assert.match(bytes.toString(), /^# 待办清单\r\n\r\n## \[[a-f0-9]{12}\] (one|two)\r\n\r\nSource: manual\r\n/);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['todos.md']);
  assert.equal((await readTodos(root)).items.length, 1);
});

const id = 'abcdef123456';
const time = '2026-01-02T03:04:05Z';
const entry = ['## [' + id + ']   old  ', 'Updated:  ' + time + '  ', 'Custom: keep', '<!-- keep -->',
  'Source: manual', 'Created: ' + time, '', '### 备注', '', '~~~~md', '~~~', '<!-- todo:end -->',
  '## [000000000000] fake', '~~~~', '', '<!-- todo:end -->', ''].join('\n');

async function existing(t, text) {
  const { root, file } = await workspace(t);
  await fs.mkdir(path.dirname(file));
  await fs.writeFile(file, text);
  return { root, file, expectedDigest: createHash('sha256').update(text).digest('hex') };
}

test('localized patch preserves original bytes, fenced notes, BOM, custom fields and stale writes fail', async t => {
  const text = '\uFEFF# Mine\n' + entry + 'after\n';
  const { root, file, expectedDigest } = await existing(t, text);
  const result = await patchTodo(root, { id, expectedDigest, title: 'new' }, () => new Date('2026-01-03Z'));
  assert.equal(result.status, 'saved', result.message);
  const changed = text.replace('old', 'new').replace(time, '2026-01-03T00:00:00.000Z');
  assert.equal(await fs.readFile(file, 'utf8'), changed);
  assert.equal((await patchTodo(root, { id, expectedDigest, notes: '' })).data.execution, 'conflict');
  const same = await patchTodo(root, { id, expectedDigest: result.data.digestAfter, title: 'new' });
  assert.equal(same.data.execution, 'unchanged');
  assert.equal(await fs.readFile(file, 'utf8'), changed);
  const cleared = await patchTodo(root, { id, expectedDigest: same.data.digestAfter, notes: '' });
  assert.equal((await readTodos(root)).items[0].notes, '');
  assert.equal((await deletePanelTodo(root, { id, expectedDigest: cleared.data.digestAfter })).status, 'saved');
  assert.equal(await fs.readFile(file, 'utf8'), '\uFEFF# Mine\nafter\n');
});

test('reports line numbers and keeps good items readable but refuses all writes on malformed files', async t => {
  const bad = entry.replace(id, '123456789abc');
  for (const broken of [bad.replace(time, '2026-02-30T00:00:00Z'), bad.replace('manual', 'user'),
    bad.replace('Source: manual', ''), bad.replace('123456789abc', ''), bad + bad, bad.slice(0, -18)]) {
    const { root, file, expectedDigest } = await existing(t, broken + '\n' + entry);
    const state = await readTodos(root);
    assert.deepEqual(state.items.map(i => i.id), [id]);
    assert.ok(state.diagnostics[0].line > 0);
    assert.equal((await deletePanelTodo(root, { id, expectedDigest })).status, 'rejected');
    assert.equal((await createTodo(root, { expectedDigest, title: 'x' }, 'manual')).status, 'rejected');
    assert.equal(await fs.readFile(file, 'utf8'), broken + '\n' + entry);
  }
});

test('only recognized local targets can be added, stale refs survive and deletion leaves targets intact', async t => {
  const { root, file, expectedDigest } = await existing(t, entry);
  const ref = '.scratch/demo/spec.md';
  const target = path.join(root, ref);
  await fs.mkdir(path.dirname(target));
  const other = await workspace(t);
  await fs.writeFile(path.join(other.root, 'spec.md'), '# Outside\n\nStatus: open\n');
  await fs.symlink(other.root, path.join(root, '.scratch', 'escape'), 'junction');
  await fs.writeFile(target, 'not a spec');
  for (const bad of [ref, target, '../other/spec.md', '.scratch/escape/spec.md', '.scratch/demo/../demo/spec.md',
    '.scratch/demo/map.md', '.scratch/todos.md', '.scratch/demo/spec.md\nRef: extra']) {
    assert.equal((await patchTodo(root, { id, expectedDigest, addRefs: [bad] })).status, 'rejected', bad);
  }
  await fs.writeFile(target, '# Demo\n\nStatus: ready-for-agent\n');
  const linked = await patchTodo(root, { id, expectedDigest, addRefs: [ref, ref] });
  assert.equal(linked.status, 'saved', linked.message);
  const patch = changes => patchTodo(root, { id, expectedDigest: linked.data.digestAfter, ...changes });
  assert.equal((await patch({ addRefs: [ref], removeRefs: [ref] })).status, 'rejected');
  assert.equal((await patch({ addRefs: [ref] })).data.execution, 'unchanged');
  assert.equal((await patch({ removeRefs: ['.scratch/absent/spec.md'] })).data.execution, 'unchanged');
  await fs.unlink(target);
  const stale = await patch({ title: 'keep refs' });
  const { items } = await readTodos(root);
  assert.deepEqual(items[0].refs, [ref]);
  assert.equal(items[0].status, 'linked');
  const removed = await patchTodo(root, { id, expectedDigest: stale.data.digestAfter, removeRefs: [ref] });
  assert.equal((await readTodos(root)).items[0].status, 'pending');
  await fs.writeFile(target, '# Demo\n\nStatus: ready-for-agent\n');
  const again = await patchTodo(root, { id, expectedDigest: removed.data.digestAfter, addRefs: [ref] });
  await deletePanelTodo(root, { id, expectedDigest: again.data.digestAfter });
  assert.equal(await fs.readFile(file, 'utf8'), '');
  assert.match(await fs.readFile(target, 'utf8'), /Demo/);
});

test('a change after the initial read is detected before replacing the file', async t => {
  const { root, file, expectedDigest } = await existing(t, entry);
  const { writeFileSync } = await import('node:fs');
  const changed = entry + 'another editor\n';
  const result = await patchTodo(root, { id, expectedDigest, title: 'new' }, () => {
    writeFileSync(file, changed);
    return new Date();
  });
  assert.equal(result.data.execution, 'conflict');
  assert.equal(await fs.readFile(file, 'utf8'), changed);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ['todos.md']);
});

test('an entry missing its ID and terminator must not be mistaken for free text', async t => {
  const broken = '## missing ID\nSource: manual\nCreated: ' + time + '\nUpdated: ' + time + '\n';
  const { root, expectedDigest } = await existing(t, broken + entry);
  const state = await readTodos(root);
  assert.equal(state.diagnostics[0]?.line, 1);
  assert.deepEqual(state.items.map(i => i.id), [id]);
  assert.equal((await patchTodo(root, { id, expectedDigest, title: 'no' })).status, 'rejected');
});

test('a linked .scratch cannot be used to create or read a list outside the project', async t => {
  const { root } = await workspace(t);
  const external = await workspace(t);
  await fs.symlink(external.root, path.join(root, '.scratch'), 'junction');
  await assert.rejects(readTodos(root));
  const result = await createTodo(root, { expectedDigest: 'absent', title: 'x' }, 'manual');
  assert.equal(result.status, 'rejected');
  assert.deepEqual(await fs.readdir(external.root), []);
});

test('compact notes preserve leading and trailing newlines across edits and readback', async t => {
  for (const eol of ['\n', '\r\n']) {
    const text = ['## [' + id + '] title', 'Created: ' + time, 'Source: manual', 'Updated: ' + time,
      '### 备注', 'old', '<!-- todo:end -->', 'after'].join(eol);
    const { root } = await existing(t, text);
    let state = await readTodos(root);
    for (const notes of ['new' + eol, eol + 'next' + eol + eol, '', eol, 'final']) {
      const saved = await patchTodo(root, { id, expectedDigest: state.digest, notes });
      assert.equal(saved.status, 'saved', saved.message);
      state = await readTodos(root);
      assert.equal(state.items[0].notes, notes);
      assert.ok(state.text.endsWith('<!-- todo:end -->' + eol + 'after'));
    }
  }
});

test('compact hand-written entry accepts notes and a task link together without reordering fields', async t => {
  const text = ['## [' + id + '] title', 'Created: ' + time, 'Source: manual', 'Updated: ' + time,
    '<!-- todo:end -->'].join('\n');
  const { root, expectedDigest } = await existing(t, text);
  await fs.mkdir(path.join(root, '.scratch/demo/issues'), { recursive: true });
  const ref = '.scratch/demo/issues/01-example.md';
  await fs.writeFile(path.join(root, '.scratch/demo/spec.md'), '# Example\n\nStatus: ready-for-agent\n');
  await fs.writeFile(path.join(root, ref), '# 01: Example\n\nType: task\nStatus: ready-for-agent\n');
  const saved = await patchTodo(root, { id, expectedDigest, notes: 'new', addRefs: [ref] });
  assert.equal(saved.status, 'saved', saved.message);
  const state = await readTodos(root);
  assert.deepEqual(state.items[0].refs, [ref]);
  assert.equal(state.items[0].notes, 'new');
  assert.ok(state.text.includes('Created: ' + time + '\nSource: manual\nUpdated: '));
});
