import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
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

test('same-sample MCP comparison includes relisting and continuation in the read-only budget', async (t) => {
  const root = await createWorkspace(t);
  const body = '历史自由文本、实施和收口。\n'.repeat(240) + '\n## Comments\n\n保留原文。';
  // 固定合成样本沿用规格中的分类数量，避免依赖开发者的当前票据或改动工作区。
  for (let i = 1; i <= 17; i++) {
    const directory = path.join(root, '.scratch', 'feature-' + i);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'spec.md'), '# Spec ' + i + '\n\nStatus: open\n\n' + body);
    if (i <= 6) await writeFile(path.join(directory, 'map.md'), '# Map ' + i + '\n\nStatus: closed\n\n' + body);
  }
  for (let i = 1; i <= 136; i++) await put(root, i, ticket('Item ' + i, i === 1 ? body.repeat(24) : body));
  const before = await readdir(root, { recursive: true });
  const call = makeCaller(root);
  const measure = async (run) => {
    const list = { calls: 0, chars: 0 };
    const read = { calls: 0, chars: 0 };
    const attempted = new Set();
    let retries = 0;
    let singles = 0;
    const started = performance.now();
    const result = await run(async (name, args) => {
      assert.ok(['issue_list', 'issue_get', 'issue_get_many'].includes(name));
      const reply = await call(name, args);
      if (name === 'issue_get') singles++;
      if (name !== 'issue_list') {
        const processed = name === 'issue_get' ? [args] : args.items.slice(0, reply.data.items.length);
        for (const { feature, kind, number, cursor } of processed) {
          const key = JSON.stringify([feature, kind, number, cursor]);
          if (attempted.has(key)) retries++;
          attempted.add(key);
        }
      }
      const group = name === 'issue_list' ? list : read;
      group.calls++;
      group.chars += JSON.stringify(reply).length;
      assert.equal(reply.status, 'saved', reply.message);
      return reply;
    });
    const metrics = { list, read, retries, singles, calls: list.calls + read.calls, chars: list.chars + read.chars,
      elapsedMs: Math.round(performance.now() - started) };
    return { result, metrics };
  };
  const legacy = await measure(async (request) => {
    const documents = new Map();
    const { data } = await request('issue_list', {});
    for (const { kind, number, relativePath } of data.items) {
      const feature = relativePath.split('/')[1];
      const single = await request('issue_get', { feature, kind, ...(number ? { number } : {}) });
      documents.set(relativePath, single.data.markdown);
    }
    return documents;
  });
  const current = await measure(readWorkspace);
  assert.equal(legacy.result.size, 159);
  assert.deepEqual(current.result.errors, []);
  assert.ok(current.result.scanComplete && current.result.readComplete);
  assert.deepEqual(current.result.documents, legacy.result);
  assert.deepEqual(current.result.changes, { added: [], modified: [], deleted: [] });
  assert.deepEqual((await readdir(root, { recursive: true })).sort(), before.sort());
  const callReduction = 1 - current.metrics.calls / legacy.metrics.calls;
  const charReduction = 1 - current.metrics.chars / legacy.metrics.chars;
  t.diagnostic(JSON.stringify({ legacy: legacy.metrics, current: current.metrics, callReduction, charReduction,
    covered: current.result.documents.size, sample: legacy.result.size, fallback: current.metrics.singles > 0 }));
  assert.equal(current.metrics.retries, 0);
  assert.equal(current.metrics.singles, 0);
  assert.ok(callReduction >= 0.8, '总调用次数应至少减少 80%');
  assert.ok(charReduction >= 0.4, '总 JSON 回执字符量应至少减少 40%');
});
