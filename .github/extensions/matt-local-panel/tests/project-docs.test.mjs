import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { discoverProjectDocs, readProjectDoc } from '../project-docs.mjs';
import { MAX_MARKDOWN_BYTES } from '../workspace.mjs';

async function makeWorkspace(files) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'matt-docs-')));
  for (const [relative, content] of Object.entries(files)) {
    const absolute = path.join(root, ...relative.split('/'));
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, content);
  }
  return root;
}

function pathsOf(result) {
  return Object.fromEntries(result.groups.map((group) => [group.id, group.docs.map((doc) => doc.path)]));
}

test('空工作区没有任何分组，空分组隐藏', async () => {
  const root = await makeWorkspace({ 'README.txt': 'x' });
  const result = await discoverProjectDocs(root);
  assert.deepEqual(result.groups, []);
});

test('5 类默认分组按约定发现，且不硬编码 .scratch 顶层文件名', async () => {
  const root = await makeWorkspace({
    'AGENTS.md': '# a',
    'CLAUDE.md': '# c',
    'docs/agents/domain.md': '# d',
    'docs/agents/label-colors.yaml': 'a: 1',
    'docs/agents/ignored.txt': 'no',
    'GLOSSARY.md': '# g',
    'docs/adr/0001-x.md': '# adr',
    'docs/architecture/deep/overview.md': '# arch',
    'docs/research/r.md': '# r',
    'docs/overview.md': '# o',
    '.scratch/任意名字的总览.md': '# plan',
    '.scratch/feat/research/调研.md': '# fr',
    '.scratch/feat/spec.md': '# spec',
    '.scratch/handoff/20260101-000000-000-x.md': '# h',
    '.out-of-scope/a.md': '# o',
    'teach/MISSION.md': '# m',
    'teach/lessons/l1.md': '# l',
    'src/other.md': '# ignored',
  });
  const result = await discoverProjectDocs(root);
  assert.deepEqual(result.groups.map((group) => group.id), ['agents', 'domain', 'research', 'boundary', 'learning']);
  const byGroup = pathsOf(result);
  assert.deepEqual(byGroup.agents, ['AGENTS.md', 'CLAUDE.md', 'docs/agents/domain.md', 'docs/agents/label-colors.yaml']);
  assert.deepEqual(byGroup.domain, ['GLOSSARY.md', 'docs/adr/0001-x.md']);
  assert.ok(byGroup.research.includes('docs/architecture/deep/overview.md'));
  assert.ok(byGroup.research.includes('docs/research/r.md'));
  assert.ok(byGroup.research.includes('docs/overview.md'));
  assert.ok(byGroup.research.includes('.scratch/任意名字的总览.md'));
  assert.ok(byGroup.research.includes('.scratch/feat/research/调研.md'));
  assert.ok(!byGroup.research.includes('.scratch/feat/spec.md'), '规格不是项目文档');
  assert.deepEqual(byGroup.boundary, ['.out-of-scope/a.md', '.scratch/handoff/20260101-000000-000-x.md']);
  assert.deepEqual([...byGroup.learning].sort(), ['teach/MISSION.md', 'teach/lessons/l1.md']);
  const feature = result.groups.find((group) => group.id === 'research').docs
    .find((doc) => doc.path === '.scratch/feat/research/调研.md');
  assert.equal(feature.feature, 'feat');
  assert.equal(feature.kind, 'markdown');
  const yaml = result.groups[0].docs.find((doc) => doc.name === 'label-colors.yaml');
  assert.equal(yaml.kind, 'yaml');
  assert.equal(typeof yaml.mtimeMs, 'number');
});

test('GLOSSARY-MAP.md 按映射发现各上下文的 GLOSSARY.md 与 docs/adr', async () => {
  const root = await makeWorkspace({
    'GLOSSARY-MAP.md': '- ordering: `src/ordering/GLOSSARY.md`\n- billing: [x](src/billing/GLOSSARY.md)\n- bad: `../outside/GLOSSARY.md`',
    'src/ordering/GLOSSARY.md': '# o',
    'src/ordering/docs/adr/0001.md': '# a',
    'src/billing/GLOSSARY.md': '# b',
    'outside/GLOSSARY.md': '# no',
    'src/unmapped/GLOSSARY.md': '# no',
  });
  const result = await discoverProjectDocs(root);
  assert.deepEqual(pathsOf(result).domain, [
    'GLOSSARY-MAP.md',
    'src/billing/GLOSSARY.md',
    'src/ordering/GLOSSARY.md',
    'src/ordering/docs/adr/0001.md',
  ]);
});

test('读取返回正文与元信息；未被发现的路径、穿越路径一律拒绝', async () => {
  const root = await makeWorkspace({ 'AGENTS.md': '# hi', 'src/secret.md': '# no' });
  const read = await readProjectDoc(root, 'AGENTS.md');
  assert.equal(read.content, '# hi');
  assert.equal(read.doc.path, 'AGENTS.md');
  assert.equal(read.doc.size, 4);
  for (const bad of ['src/secret.md', '../AGENTS.md', 'docs/../AGENTS.md', '/etc/passwd', '', 42]) {
    await assert.rejects(() => readProjectDoc(root, bad), (error) => error.status === 404 || error.status === 400);
  }
});

test('超过单文件上限的文档可见但正文不读取', async () => {
  const root = await makeWorkspace({ 'AGENTS.md': 'x'.repeat(MAX_MARKDOWN_BYTES + 1) });
  const result = await discoverProjectDocs(root);
  assert.equal(result.groups[0].docs[0].oversize, true);
  const read = await readProjectDoc(root, 'AGENTS.md');
  assert.equal(read.unavailable, true);
  assert.match(read.message, /1 MiB/);
});

test('符号链接文件与符号链接目录不被发现，也不能读取', async (t) => {
  const outside = await makeWorkspace({ 'out.md': '# outside', 'dir/in.md': '# in-dir' });
  const root = await makeWorkspace({ 'AGENTS.md': '# a' });
  let fileLinkCreated = true;
  try {
    await fs.symlink(path.join(outside, 'out.md'), path.join(root, 'CLAUDE.md'), 'file');
  } catch (error) {
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error;
    fileLinkCreated = false; // Windows 无开发者模式时不能建文件符号链接；目录联接仍可验证。
  }
  try {
    await fs.mkdir(path.join(root, 'docs'));
    await fs.symlink(path.join(outside, 'dir'), path.join(root, 'docs', 'agents'), 'junction');
    await fs.symlink(path.join(outside, 'dir'), path.join(root, 'teach'), 'junction');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') return t.skip('当前环境无权创建符号链接。');
    throw error;
  }
  const result = await discoverProjectDocs(root);
  assert.deepEqual(pathsOf(result), { agents: ['AGENTS.md'] });
  if (fileLinkCreated) await assert.rejects(() => readProjectDoc(root, 'CLAUDE.md'), (error) => error.status === 404);
  await assert.rejects(() => readProjectDoc(root, 'teach/in.md'), (error) => error.status === 404);
});

test('workspace.yaml 的 projectDocs 扩展：合并、去重、分组与回退', async () => {
  const root = await makeWorkspace({
    'docs/agents/workspace.yaml': [
      'version: 2',
      'backendId: markdown',
      'projectDocs:',
      '  - group: domain',
      '    paths:',
      '      - docs/design',
      '      - "notes/extra.md"',
      '      - AGENTS.md',
      '  - src/loose.md',
      '  - group: bogus',
      '    paths: [../outside.md, /abs.md, notes/x.txt, docs\\bad.md]',
      'layout: single',
      '',
    ].join('\r\n'),
    'AGENTS.md': '# a',
    'docs/design/a.md': '# a',
    'docs/design/sub/b.yaml': 'k: 1',
    'notes/extra.md': '# e',
    'notes/x.txt': 'x',
    'src/loose.md': '# l',
  });
  const byGroup = pathsOf(await discoverProjectDocs(root));
  assert.ok(byGroup.domain.includes('docs/design/a.md'));
  assert.ok(byGroup.domain.includes('docs/design/sub/b.yaml'));
  assert.ok(byGroup.domain.includes('notes/extra.md'));
  assert.ok(!byGroup.domain.includes('AGENTS.md'), '已被默认发现的文档不重复');
  assert.deepEqual(byGroup.agents.filter((item) => item === 'AGENTS.md'), ['AGENTS.md']);
  assert.ok(byGroup.research.includes('src/loose.md'));
  assert.ok(!Object.values(byGroup).flat().includes('notes/x.txt'));
  const before = await fs.readFile(path.join(root, 'docs/agents/workspace.yaml'), 'utf8');
  await discoverProjectDocs(root);
  assert.equal(await fs.readFile(path.join(root, 'docs/agents/workspace.yaml'), 'utf8'), before);
});

test('projectDocs 配置异常时不破坏默认发现', async () => {
  const root = await makeWorkspace({
    'docs/agents/workspace.yaml': 'projectDocs:\n  - : : [\n    paths: 5\n\t- \x00\n',
    'AGENTS.md': '# a',
  });
  const byGroup = pathsOf(await discoverProjectDocs(root));
  assert.ok(byGroup.agents.includes('AGENTS.md'));
});

test('projectDocs 拒绝目录穿越与符号链接越界', async () => {
  const outside = await makeWorkspace({ 'secret.md': '# s', 'dir/in.md': '# i' });
  const root = await makeWorkspace({
    'docs/agents/workspace.yaml': 'projectDocs:\n  - paths:\n      - ../secret.md\n      - linkdir\n      - linkfile.md\n      - linkdir/in.md\n',
  });
  try {
    await fs.symlink(path.join(outside, 'dir'), path.join(root, 'linkdir'), 'junction');
    await fs.symlink(path.join(outside, 'secret.md'), path.join(root, 'linkfile.md'), 'file');
  } catch {
    // 无符号链接权限时仅验证 .. 拒绝
  }
  const all = Object.values(pathsOf(await discoverProjectDocs(root))).flat();
  assert.ok(!all.some((item) => item.includes('secret') || item.startsWith('linkdir') || item === 'linkfile.md'));
});
