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

test('type tones color only the icon, from the seven existing variables', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

  // 规格「颜色取现有 CSS 变量，不新增变量」：7 档一律引用已有语义色，且只染图标。
  const TONE_ICON_VARIABLES = {
    info: 'info',
    accent: 'accent',
    'accent-line': 'accent-line',
    'info-line': 'info-line',
    warning: 'warning',
    danger: 'danger',
    muted: 'muted',
  };
  for (const [tone, name] of Object.entries(TONE_ICON_VARIABLES)) {
    assert.match(
      css,
      new RegExp(`\\.type-tone-${tone} \\.type-icon \\{ color: var\\(--${name}\\)`),
      `${tone} 档图标必须用现有变量 --${name}`,
    );
  }
  // 文字不再按档染色：短名继承胶囊的 --muted，避免把 1.8–2.7:1 的描边色当 10px 文字色。
  for (const tone of Object.keys(TONE_ICON_VARIABLES)) {
    assert.doesNotMatch(css, new RegExp(`\\.type-tone-${tone} \\{ color: var\\(`), `${tone} 档不该给文字上色`);
  }
  assert.match(css, /\.preview-type-name \{ font-weight: 700; \}/);

  // 防回退：不新增第三套调色板。
  for (const name of ['accent-text', 'accent-line-text', 'info-text', 'warning-text']) {
    assert.doesNotMatch(css, new RegExp(`--${name}:`), `不应新增 --${name} 变量`);
  }

  const blockOf = (start) => css.slice(css.indexOf(start), css.indexOf('\n}', css.indexOf(start)));
  const variable = (block, name) => block.match(new RegExp(`--${name}:[^;\\n]*?(#[0-9A-Fa-f]{3,6})`))?.[1];
  const channels = (hex) => [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16) / 255);
  const luminance = (hex) => {
    const [r, g, b] = channels(hex).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  // 短名文字是 --muted on --surface-muted：亮暗两侧都必须过 4.5:1。
  for (const theme of [':root {', ':root[data-theme="dark"] {']) {
    const block = blockOf(theme);
    const ratio = contrast(variable(block, 'muted'), variable(block, 'surface-muted'));
    assert.ok(ratio >= 4.5, `${theme} 短名对比度只有 ${ratio.toFixed(2)}:1`);
  }
});
