import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { preflight } from '../module-preflight.mjs';
import { createPanelServer } from '../server.mjs';

async function withPanel(t) {
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-preflight-data-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const panel = await createPanelServer({ dataDirectory });
  t.after(() => panel.close());
  return { panel, origin: new URL(panel.url).origin };
}

test('module preflight loads every browser module and finds no missing export through the real server', async (t) => {
  const { origin } = await withPanel(t);
  const errors = [];
  const infos = [];
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  const originalInfo = console.info;
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' && input.startsWith('/') ? `${origin}${input}` : input;
    return originalFetch(url, init);
  };
  console.error = (...args) => { errors.push(args.map(String).join(' ')); };
  console.info = (...args) => { infos.push(args.map(String).join(' ')); };
  try {
    await preflight();
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalError;
    console.info = originalInfo;
  }
  assert.deepEqual(errors, [], '预检不得报告未加载模块或缺失导出');
  const summary = infos.find((line) => line.includes('自检完成'));
  assert.ok(summary, '预检应输出完成摘要');
  const counts = /自检完成：(\d+)\/(\d+) 个模块可加载/.exec(summary);
  assert.ok(counts, `预检摘要格式可解析：${summary}`);
  assert.equal(counts[1], counts[2], '清单里的每个浏览器模块都应成功加载');
  // client.js 导入的共享标签模型属于浏览器模块预检清单，漏列会在每次 HTTP 面板加载时打出缺模块错误。
  assert.ok(Number(counts[2]) >= 25, '预检清单应包含新增的共享浏览器模块');
});
