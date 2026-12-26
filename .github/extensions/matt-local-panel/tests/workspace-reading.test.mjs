import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createIssueTools } from '../tools.mjs';
import { dispatchMessage } from '../mcp-server.mjs';

async function createWorkspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-workspace-reading-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function ticket(title, body = 'Initial body') {
  return `# ${title}\n\nType: task\nStatus: needs-triage\nBlocked by: —\n\n${body}\n`;
}

async function put(root, number, markdown) {
  const directory = path.join(root, '.scratch', 'reading', 'issues');
  await mkdir(directory, { recursive: true });
  const relativePath = `.scratch/reading/issues/${String(number).padStart(2, '0')}-ticket-${number}.md`;
  await writeFile(path.join(root, relativePath), markdown, 'utf8');
  return relativePath;
}

function makeCaller(root) {
  const tools = createIssueTools();
  let id = 0;
  return async (name, args = {}) => {
    const response = await dispatchMessage({
      jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: { root, ...args } },
    }, tools);
    return JSON.parse(response.result.content[0].text);
  };
}

// 用公开工具重放盘点模板的核对步骤。只保留本轮已完整读回的原文。
async function enumerate(call) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const records = new Map();
    let cursor;
    do {
      const page = await call('issue_list', { compact: true, ...(cursor ? { cursor } : {}) });
      if (page.status !== 'saved') {
        if (cursor && attempt < 2) break;
        return { records, scanComplete: false, errors: [{ relativePath: '.scratch', reason: page.message }] };
      }
      for (const item of page.data.items) {
        const key = JSON.stringify([item.feature, item.kind, item.number]);
        assert.ok(!records.has(key), '分页不应重复返回同一事项');
        records.set(key, item);
      }
      cursor = page.data.nextCursor;
      if (!cursor) {
        assert.equal(records.size, page.data.totals.total);
        return { records, scanComplete: page.data.scanComplete, errors: page.data.errors };
      }
    } while (cursor);
  }
}

async function readWorkspace(call) {
  const documents = new Map();
  const changes = { added: [], modified: [], deleted: [] };
  const note = (type, file) => {
    if (!changes[type].includes(file)) changes[type].push(file);
  };
  let scan = await enumerate(call);
  const errors = [...scan.errors];
  const failures = new Map();
  let scanComplete = scan.scanComplete;
  for (let round = 0; round < 3; round++) {
    const pending = [...scan.records.values()].filter((record) => !documents.has(record.relativePath));
    const items = pending.map(({ feature, kind, number }) => ({ feature, kind, ...(number ? { number } : {}) }));
    let offset = 0;
    while (offset < pending.length) {
      const batch = await call('issue_get_many', { items: items.slice(offset, offset + 25) });
      assert.equal(batch.status, 'saved', batch.message);
      assert.ok(batch.data.items.length);
      for (let part of batch.data.items) {
        const index = offset + part.index;
        const { relativePath, digest } = pending[index];
        let text = '';
        while (true) {
          if (part.reason || part.digest !== digest || part.relativePath !== relativePath) {
            if (!part.reason) note('modified', relativePath);
            failures.set(relativePath, part.reason || '读取期间版本变化');
            break;
          }
          text += part.markdown;
          if (!part.nextCursor) {
            documents.set(relativePath, text);
            failures.delete(relativePath);
            break;
          }
          const next = await call('issue_get_many', { items: [{ ...items[index], cursor: part.nextCursor }] });
          assert.equal(next.status, 'saved', next.message);
          part = next.data.items[0];
        }
      }
      assert.equal(batch.data.nextIndex ?? batch.data.items.length, batch.data.items.length);
      offset += batch.data.items.length;
    }

    const after = await enumerate(call);
    scanComplete &&= after.scanComplete;
    errors.push(...after.errors);
    for (const [key, before] of scan.records) {
      const current = after.records.get(key);
      if (!current && !after.scanComplete) continue; // 部分扫描无法证明文件被删。
      if (!current || before.digest !== current.digest || before.relativePath !== current.relativePath) {
        documents.delete(before.relativePath);
        failures.delete(before.relativePath);
        note(current ? 'modified' : 'deleted', current?.relativePath ?? before.relativePath);
      }
    }
    for (const [key, current] of after.records) {
      if (!scan.records.has(key)) note('added', current.relativePath);
    }
    scan = after;
    if ([...scan.records.values()].every((item) => documents.has(item.relativePath))) break;
  }
  for (const { relativePath } of scan.records.values()) {
    if (!documents.has(relativePath)) errors.push({ relativePath, reason: failures.get(relativePath) || '持续变化，未能核实' });
  }
  const readComplete = [...scan.records.values()].every((item) => documents.has(item.relativePath));
  return { documents, changes, scanComplete, readComplete, errors };
}

test('relisting across pages reuses stable text and reads only additions and modifications', async (t) => {
  const root = await createWorkspace(t);
  const stable = await put(root, 1, ticket('Stable'));
  const modified = await put(root, 2, ticket('Before'));
  const deleted = await put(root, 3, ticket('Deleted'));
  const call = makeCaller(root);
  const batches = [];
  let added;
  const result = await readWorkspace(async (name, args) => {
    if (name === 'issue_list') return call(name, { ...args, pageSize: 1 });
    batches.push(args.items.map(({ number }) => number));
    const response = await call(name, args);
    if (batches.length === 1) {
      await put(root, 2, ticket('After'));
      await rm(path.join(root, deleted));
      added = await put(root, 4, ticket('New'));
    }
    return response;
  });
  assert.deepEqual(batches, [[1, 2, 3], [2, 4]]);
  assert.deepEqual(result.changes, { added: [added], modified: [modified], deleted: [deleted] });
  assert.equal(result.documents.get(stable), ticket('Stable'));
  assert.equal(result.documents.get(modified), ticket('After'));
  assert.equal(result.documents.get(added), ticket('New'));
  assert.ok(!result.documents.has(deleted));
  assert.ok(result.scanComplete && result.readComplete);
});

test('page invalidation restarts enumeration and a changed continuation discards the old prefix', async (t) => {
  const root = await createWorkspace(t);
  const target = await put(root, 1, ticket('Old', '旧'.repeat(3000)));
  await put(root, 2, ticket('Two'));
  const call = makeCaller(root);
  let inserted, replaced;
  const result = await readWorkspace(async (name, args) => {
    if (name === 'issue_list') {
      const page = await call(name, { ...args, pageSize: 1 });
      if (!inserted) inserted = await put(root, 3, ticket('Three'));
      return page;
    }
    if (args.items[0].cursor && !replaced) {
      replaced = ticket('New', '新'.repeat(3100));
      await put(root, 1, replaced);
    }
    return call(name, { ...args, maxChars: 1024 });
  });
  assert.ok(replaced);
  assert.equal(result.documents.get(target), replaced);
  assert.equal(result.documents.get(inserted), ticket('Three'));
  assert.ok(result.changes.modified.includes(target));
  assert.ok(result.scanComplete && result.readComplete);
});

test('unstable documents and partial scans remain identifiable without claiming full coverage', async (t) => {
  const root = await createWorkspace(t);
  const unstable = await put(root, 1, ticket('Changing'));
  const oversized = await put(root, 2, 'x'.repeat(1024 * 1024 + 1));
  const call = makeCaller(root);
  let version = 0;
  const result = await readWorkspace(async (name, args) => {
    if (name === 'issue_get_many') await put(root, 1, ticket('Version ' + ++version));
    return call(name, args);
  });
  assert.equal(result.scanComplete, false);
  assert.equal(result.readComplete, false);
  for (const file of [unstable, oversized]) assert.ok(result.errors.some((e) => e.relativePath === file && e.reason));
});

test('a failed item is retried separately without losing other documents', async (t) => {
  const root = await createWorkspace(t);
  const missing = await put(root, 1, ticket('Missing'));
  const stable = await put(root, 2, ticket('Stable'));
  const call = makeCaller(root);
  const batches = [];
  const result = await readWorkspace(async (name, args) => {
    if (name === 'issue_list') return call(name, args);
    batches.push(args.items.map(({ number }) => number));
    await rm(path.join(root, missing));
    const response = await call(name, args);
    await put(root, 1, ticket('Missing'));
    return response;
  });
  assert.equal(result.scanComplete, true);
  assert.equal(result.readComplete, false);
  assert.ok(result.errors.some((e) => e.relativePath === missing && e.reason));
  assert.equal(result.documents.get(stable), ticket('Stable'));
  assert.ok(batches.length > 1);
  assert.ok(batches.slice(1).every((batch) => batch.length === 1 && batch[0] === 1));
});
