import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { createPanelServer } from '../server.mjs';

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

async function createWorkspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-local-panel-docs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, '.scratch', 'demo', 'issues'), { recursive: true });
  await writeFile(path.join(root, '.scratch', 'demo', 'spec.md'), '# Demo spec\n');
  await writeFile(path.join(root, '.scratch', 'demo', 'issues', '01-a.md'), '# A\n\nType: task\nStatus: ready-for-agent\n\n独有词汇\n');
  await mkdir(path.join(root, '.scratch', 'demo', 'research'), { recursive: true });
  await writeFile(path.join(root, '.scratch', 'demo', 'research', 'r.md'), '# Research\n\n只在调研里出现\n');
  await writeFile(path.join(root, '.scratch', 'overview.md'), '# Overview\n');
  await writeFile(path.join(root, 'AGENTS.md'), '# Agents\n');
  await mkdir(path.join(root, 'docs', 'agents'), { recursive: true });
  await writeFile(path.join(root, 'docs', 'agents', 'label-colors.yaml'), 'ready: green\n');
  return root;
}

async function post(panel, endpoint, body = {}) {
  const origin = new URL(panel.url).origin;
  return fetch(`${origin}${endpoint}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('docs endpoints list grouped project docs and read them read-only', async (t) => {
  const root = await createWorkspace(t);
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());

  const noRoot = await post(panel, '/api/docs/list');
  assert.equal(noRoot.status, 409);

  const selected = await (await post(panel, '/api/select-root', { root })).json();
  const listed = await (await post(panel, '/api/docs/list')).json();
  assert.deepEqual(listed.groups.map((group) => group.id), ['agents', 'research']);
  const research = listed.groups.find((group) => group.id === 'research').docs.map((doc) => doc.path);
  assert.deepEqual(research.sort(), ['.scratch/demo/research/r.md', '.scratch/overview.md']);

  const markdown = await (await post(panel, '/api/docs/read', { path: 'AGENTS.md' })).json();
  assert.equal(markdown.content, '# Agents\n');
  assert.equal(markdown.doc.kind, 'markdown');
  const yaml = await (await post(panel, '/api/docs/read', { path: 'docs/agents/label-colors.yaml' })).json();
  assert.equal(yaml.doc.kind, 'yaml');
  assert.equal(yaml.content, 'ready: green\n');

  for (const bad of ['../AGENTS.md', '.scratch/demo/spec.md', 'nope.md']) {
    const rejected = await post(panel, '/api/docs/read', { path: bad });
    assert.ok([400, 404].includes(rejected.status), `${bad} -> ${rejected.status}`);
  }

  // 文档项不混入任务卡片，也不参与正文搜索。
  const ids = [...selected.parents, ...selected.tickets].map((item) => item.relativePath);
  assert.ok(!ids.includes('AGENTS.md'));
  assert.ok(!ids.includes('.scratch/overview.md'));
  assert.ok(!ids.includes('.scratch/demo/research/r.md'));
  const search = await (await post(panel, '/api/search', { text: '只在调研里出现' })).json();
  assert.equal(search.totalHits, 0);

  // 轻关联：数量只挂在该特性的规格卡片上，票据不带该字段，且文档项仍标注所属特性。
  const spec = selected.parents.find((item) => item.relativePath === '.scratch/demo/spec.md');
  assert.equal(spec.researchDocCount, 1);
  assert.ok(selected.tickets.every((item) => !('researchDocCount' in item)));
  const researchDoc = listed.groups.find((group) => group.id === 'research').docs
    .find((doc) => doc.path === '.scratch/demo/research/r.md');
  assert.equal(researchDoc.feature, 'demo');
});

test('docs endpoints reject cross-origin requests', async (t) => {
  const root = await createWorkspace(t);
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory });
  t.after(() => panel.close());
  await post(panel, '/api/select-root', { root });
  const origin = new URL(panel.url).origin;
  const foreign = await fetch(`${origin}/api/docs/list`, {
    method: 'POST',
    headers: { origin: 'http://evil.example', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(foreign.status, 403);
});

test('docs/open 只打开已发现文档，并拒绝未发现或越界路径', async (t) => {
  const root = await createWorkspace(t);
  const opened = [];
  const panel = await createPanelServer({ dataDirectory: suiteDataDirectory, openFile: async (filePath) => { opened.push(filePath); } });
  t.after(() => panel.close());

  const noRoot = await post(panel, '/api/docs/open', { path: 'AGENTS.md' });
  assert.equal(noRoot.status, 409);
  await post(panel, '/api/select-root', { root });

  const ok = await post(panel, '/api/docs/open', { path: 'docs/agents/label-colors.yaml' });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.requested, true);
  assert.equal(body.relativePath, 'docs/agents/label-colors.yaml');
  assert.equal(opened.length, 1);
  assert.ok(opened[0].endsWith(path.join('docs', 'agents', 'label-colors.yaml')));

  for (const bad of ['../AGENTS.md', '.scratch/demo/spec.md', 'nope.md', '', 42]) {
    const rejected = await post(panel, '/api/docs/open', { path: bad });
    assert.ok([400, 404].includes(rejected.status), `${String(bad)} -> ${rejected.status}`);
  }
  assert.equal(opened.length, 1, '被拒绝的路径不得触发宿主打开');

  const origin = new URL(panel.url).origin;
  const foreign = await fetch(`${origin}/api/docs/open`, {
    method: 'POST',
    headers: { origin: 'http://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify({ path: 'AGENTS.md' }),
  });
  assert.equal(foreign.status, 403);
});
