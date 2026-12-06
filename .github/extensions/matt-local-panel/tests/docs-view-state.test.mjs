import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDocReferencePrompt, countDocs, createDocsViewState, docDirectory, docPreviewMarkdown, docsFilteredSummaryText,
  docsSummaryText, featureDocs, filterDocGroups, filterDocsByFeature, findDocByPath, formatDocMtime, formatDocSize,
  planFeatureDocsJump, resetDocsViewState,
} from '../docs-view-state.mjs';

test('yaml 以代码块呈现，围栏长于正文里的反引号串', () => {
  assert.equal(docPreviewMarkdown({ kind: 'yaml' }, 'a: 1\n'), '```yaml\na: 1\n```\n');
  assert.equal(docPreviewMarkdown({ kind: 'yaml' }, 'a: "```"\n'), '````yaml\na: "```"\n````\n');
  assert.equal(docPreviewMarkdown({ kind: 'markdown' }, '# hi'), '# hi');
});

test('reset 清空文档状态并作废在途请求', () => {
  const state = createDocsViewState();
  state.root = '/x';
  state.status = 'ready';
  state.groups = [{ id: 'agents', label: 'a', docs: [{ path: 'AGENTS.md' }] }];
  state.selectedPath = 'AGENTS.md';
  state.collapsed.add('agents');
  const before = [state.listRequest, state.readRequest];
  resetDocsViewState(state);
  assert.equal(state.root, null);
  assert.equal(state.status, 'idle');
  assert.deepEqual(state.groups, []);
  assert.equal(state.selectedPath, null);
  assert.equal(state.collapsed.size, 0);
  assert.ok(state.listRequest > before[0] && state.readRequest > before[1]);
});

test('辅助格式化与查找', () => {
  const groups = [{ id: 'a', label: 'A', docs: [{ path: 'x/y.md' }] }];
  assert.equal(findDocByPath(groups, 'x/y.md').path, 'x/y.md');
  assert.equal(findDocByPath(groups, 'nope.md'), null);
  assert.equal(docDirectory('x/y/z.md'), 'x/y');
  assert.equal(docDirectory('z.md'), '');
  assert.equal(formatDocSize(512), '512 B');
  assert.equal(formatDocSize(2048), '2.0 KiB');
  assert.equal(formatDocMtime(null), '未知');
  assert.match(formatDocMtime(Date.UTC(2026, 0, 2, 3, 4)), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(docsSummaryText([]), '未发现约定位置的项目文档。');
  assert.equal(docsSummaryText(groups), '1 个分组，共 1 份文档');
});

test('filterDocGroups 按文件名/路径多词过滤并隐藏空分组', () => {
  const groups = [
    { id: 'agents', label: 'a', docs: [{ path: 'AGENTS.md' }, { path: 'docs/agents/label-colors.yaml' }] },
    { id: 'research', label: 'r', docs: [{ path: '.scratch/demo/research/Notes.md' }] },
  ];
  assert.equal(filterDocGroups(groups, ''), groups);
  assert.equal(filterDocGroups(groups, '   '), groups);
  assert.deepEqual(filterDocGroups(groups, 'AGENTS').map((g) => [g.id, g.docs.length]), [['agents', 2]]);
  assert.deepEqual(filterDocGroups(groups, 'docs colors')[0].docs.map((d) => d.path), ['docs/agents/label-colors.yaml']);
  assert.deepEqual(filterDocGroups(groups, 'notes').map((g) => g.id), ['research']);
  assert.deepEqual(filterDocGroups(groups, 'nothing-here'), []);
  assert.equal(groups[0].docs.length, 2, '过滤不得修改原始分组');
  assert.equal(countDocs(groups), 3);
  assert.match(docsFilteredSummaryText(groups, filterDocGroups(groups, 'notes')), /匹配 1 \/ 3/);
  assert.match(docsFilteredSummaryText(groups, []), /没有.*匹配.*共 3 份/);
});

test('过滤词属于文档视图状态，reset 时清空', () => {
  const state = createDocsViewState();
  assert.equal(state.filter, '');
  state.filter = 'agents';
  resetDocsViewState(state);
  assert.equal(state.filter, '');
});

test('引用提示词引导阅读该文档，含绝对路径与相对路径且不含正文', () => {
  const doc = { path: 'docs/a.md', name: 'a.md' };
  const withAbs = buildDocReferencePrompt(doc, 'D:\\ws\\docs\\a.md');
  assert.match(withAbs, /请先阅读项目文档：D:\\ws\\docs\\a\.md/);
  assert.match(withAbs, /工作区相对路径：docs\/a\.md/);
  const relOnly = buildDocReferencePrompt(doc, '');
  assert.match(relOnly, /请先阅读项目文档：docs\/a\.md/);
  assert.doesNotMatch(relOnly, /工作区相对路径/);
});

test('特性过滤独立于文件名过滤，reset 时一并清空', () => {
  const groups = [{ id: 'research', label: 'r', docs: [
    { path: '.scratch/a/research/1.md', feature: 'a' },
    { path: '.scratch/a/research/2.md', feature: 'a' },
    { path: '.scratch/b/research/3.md', feature: 'b' },
    { path: 'docs/x.md' },
  ] }];
  assert.equal(filterDocsByFeature(groups, null), groups);
  assert.deepEqual(featureDocs(groups, 'a').map((doc) => doc.path), ['.scratch/a/research/1.md', '.scratch/a/research/2.md']);
  assert.deepEqual(filterDocsByFeature(groups, 'zzz'), []);
  const both = filterDocGroups(filterDocsByFeature(groups, 'a'), '2.md');
  assert.deepEqual(both[0].docs.map((doc) => doc.path), ['.scratch/a/research/2.md']);
  const state = createDocsViewState();
  state.featureFilter = 'a';
  state.filter = 'x';
  resetDocsViewState(state);
  assert.equal(state.featureFilter, null);
});

test('跳转计划：单份直接打开，多份过滤并打开首份，无文档返回 null', () => {
  const groups = [{ id: 'research', label: 'r', docs: [
    { path: '.scratch/a/research/1.md', feature: 'a' },
    { path: '.scratch/a/research/2.md', feature: 'a' },
    { path: '.scratch/b/research/3.md', feature: 'b' },
  ] }];
  assert.deepEqual(planFeatureDocsJump(groups, 'b'), { openPath: '.scratch/b/research/3.md', applyFeatureFilter: false, count: 1 });
  assert.deepEqual(planFeatureDocsJump(groups, 'a'), { openPath: '.scratch/a/research/1.md', applyFeatureFilter: true, count: 2 });
  assert.equal(planFeatureDocsJump(groups, 'c'), null);
});
