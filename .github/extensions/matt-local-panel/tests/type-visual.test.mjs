import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMattMarkdown } from '../markdown.mjs';
import { typeIconPath, typeKeyOf, typeVisualOf } from '../type-visual.mjs';

const CASES = [
  [{ kind: 'spec' }, 'spec', '规格', 'info'],
  [{ kind: 'map' }, 'map', '探索地图', 'accent'],
  [{ kind: 'ticket', ticketType: 'task' }, 'implementation', '实施票', 'accent-line'],
  [{ kind: 'ticket', ticketType: 'research' }, 'research', '调研票', 'info-line'],
  [{ kind: 'ticket', ticketType: 'prototype' }, 'prototype', '原型票', 'warning'],
  [{ kind: 'ticket', ticketType: 'grilling' }, 'grilling', '盘问票', 'danger'],
  [{ kind: 'ticket', ticketType: null }, 'unclassified', '未分类票据', 'muted'],
];

test('the seven object types each map to their own key, label and tone', () => {
  for (const [item, key, label, tone] of CASES) {
    const visual = typeVisualOf(item);
    assert.equal(visual.key, key, `key for ${JSON.stringify(item)}`);
    assert.equal(visual.label, label, `label for ${JSON.stringify(item)}`);
    assert.equal(visual.tone, tone, `tone for ${JSON.stringify(item)}`);
    assert.equal(typeKeyOf(item), key);
  }
});

test('an unknown or missing Type falls back to unclassified', () => {
  for (const item of [
    { kind: 'ticket', ticketType: null },
    { kind: 'ticket', ticketType: '' },
    { kind: 'ticket', ticketType: 'spike' },
    { kind: 'virtual-parent' },
    {},
  ]) {
    const visual = typeVisualOf(item);
    assert.equal(visual.key, 'unclassified', JSON.stringify(item));
    assert.equal(visual.label, '未分类票据');
    assert.equal(visual.tone, 'muted');
  }
  assert.equal(typeVisualOf(null).key, 'unclassified');
});

test('a task ticket owned by a map stays an implementation ticket', () => {
  const visual = typeVisualOf({ kind: 'map-ticket', ticketType: 'task', parentKind: 'map' });
  assert.equal(visual.key, 'implementation');
  assert.equal(visual.label, '实施票');
  assert.equal(visual.tone, 'accent-line');
});

function parsed({ kind, ticketType, parentKind = null, status = 'open' }) {
  const body = ticketType ? `Type: ${ticketType}\nStatus: ${status}` : `Status: ${status}`;
  return parseMattMarkdown({
    markdown: `# 01: Sample\n\n${body}\n\nBody.\n`,
    kind,
    relativePath: `.scratch/demo/${kind}.md`,
    featureName: 'demo',
    ticketNumber: kind === 'ticket' ? '01' : null,
    parentKind,
  });
}

test('parsed objects carry the converged short names', () => {
  assert.equal(parsed({ kind: 'spec' }).typeLabel, '规格');
  assert.equal(parsed({ kind: 'map' }).typeLabel, '探索地图');
  assert.equal(parsed({ kind: 'ticket', ticketType: 'task', parentKind: 'map' }).typeLabel, '实施票');
  assert.equal(parsed({ kind: 'ticket', ticketType: 'task', parentKind: 'spec' }).typeLabel, '实施票');
  assert.equal(parsed({ kind: 'ticket', ticketType: 'research', parentKind: 'map' }).typeLabel, '调研票');
  assert.equal(parsed({ kind: 'ticket', ticketType: 'prototype', parentKind: 'map' }).typeLabel, '原型票');
  assert.equal(parsed({ kind: 'ticket', ticketType: 'grilling', parentKind: 'map' }).typeLabel, '盘问票');
  assert.equal(parsed({ kind: 'ticket', ticketType: 'spike', parentKind: 'map' }).typeLabel, '未分类票据');
  // 缺 Type 时解析层先按归属推断（spec 目录 → task），推断不出才是未分类。
  assert.equal(parsed({ kind: 'ticket', parentKind: 'spec' }).typeLabel, '实施票');
  assert.equal(parsed({ kind: 'ticket', status: 'ready-for-agent' }).typeLabel, '未分类票据');
});

test('every type key has its own icon path data', () => {
  const paths = CASES.map(([, key]) => typeIconPath(key));
  for (const [index, path] of paths.entries()) {
    const key = CASES[index][1];
    assert.match(path, /^M/, `path for ${key}`);
    assert.doesNotMatch(path, /NaN|undefined/, `path for ${key}`);
    assert.equal(typeIconPath(key), path);
    assert.equal(typeVisualOf(CASES[index][0]).icon, path);
  }
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(typeIconPath('unknown-key'), typeIconPath('unclassified'));
});
