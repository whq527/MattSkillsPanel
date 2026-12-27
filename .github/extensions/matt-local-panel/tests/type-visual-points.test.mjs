import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseMattMarkdown } from '../markdown.mjs';
import { typeIconPath, typeVisualForValue, typeVisualOf } from '../type-visual.mjs';

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    this.title = '';
    this.hidden = false;
    this.classList = {
      add: (...names) => {
        this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...names])].join(' ');
      },
      contains: (name) => this.className.split(/\s+/).includes(name),
      toggle: (name, force) => {
        const want = force === undefined ? !this.classList.contains(name) : Boolean(force);
        if (want) this.classList.add(name);
        else this.className = this.className.split(/\s+/).filter((part) => part && part !== name).join(' ');
        return want;
      },
    };
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  get childNodes() {
    return this.children;
  }

  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }

  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
}

globalThis.document = {
  createElement: (tagName) => new FakeElement(tagName),
  createElementNS: (_namespace, tagName) => new FakeElement(tagName),
};

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const clientSource = await readFile(path.join(extensionDirectory, 'client.js'), 'utf8');

function slice(name, nextName) {
  const start = clientSource.indexOf(`function ${name}`, 0);
  const end = clientSource.indexOf(nextName, start);
  assert.ok(start >= 0, `client.js 缺少 ${name}`);
  assert.ok(end > start, `client.js 缺少 ${name} 之后的 ${nextName}`);
  return clientSource.slice(start, end);
}

function sliceFrom(token, nextName) {
  const start = clientSource.indexOf(token);
  const end = clientSource.indexOf(nextName, start);
  assert.ok(start >= 0, `client.js 缺少 ${token}`);
  assert.ok(end > start, `client.js 缺少 ${token} 之后的 ${nextName}`);
  return clientSource.slice(start, end);
}

const makeElementSource = slice('makeElement', 'function promptTemplateIsDirty');
const iconSource = sliceFrom('const ICON_PATHS', 'function addChip');
const chipGroupSource = sliceFrom('const cardChip', 'function renderCardFilterControls');
const chipAndStatusSource = slice('addChip', 'function progressLabel');
const flagsSource = sliceFrom('const showsProgress', 'function createCard(');
const cardSource = slice('createCard', 'function createCardTools(');

const createStub = (tagName = 'div') => () => new FakeElement(tagName);

const iconApi = new Function(
  'typeIconPath',
  'typeVisualOf',
  'typeVisualForValue',
  `${makeElementSource}\n${iconSource}\n${chipGroupSource}\n`
    + 'return { makeTypeChip, makeTypeValue, typeChipOption, cardChip, appendMultiChipGroup };',
)(typeIconPath, typeVisualOf, typeVisualForValue);

const { createCard } = new Function(
  'makeTypeChip',
  'createCardTools',
  'createCardAction',
  `let selectedId = null;\n${makeElementSource}\n${chipAndStatusSource}\n${flagsSource}\n${cardSource}\n`
    + 'return { createCard };',
)(
  iconApi.makeTypeChip,
  createStub('div'),
  createStub('div'),
);

function collect(node, predicate, found = []) {
  if (predicate(node)) found.push(node);
  for (const child of node.children || []) collect(child, predicate, found);
  return found;
}

const TYPES = [
  { item: { kind: 'spec' }, key: 'spec', label: '规格', tone: 'info' },
  { item: { kind: 'map' }, key: 'map', label: '探索地图', tone: 'accent' },
  {
    item: { kind: 'ticket', ticketType: 'task', ticketTypeSource: 'visible' },
    key: 'implementation', label: '实施票', tone: 'accent-line',
  },
  {
    item: { kind: 'ticket', ticketType: 'research', ticketTypeSource: 'visible' },
    key: 'research', label: '调研票', tone: 'info-line',
  },
  {
    item: { kind: 'ticket', ticketType: 'prototype', ticketTypeSource: 'visible' },
    key: 'prototype', label: '原型票', tone: 'warning',
  },
  {
    item: { kind: 'ticket', ticketType: 'grilling', ticketTypeSource: 'visible' },
    key: 'grilling', label: '盘问票', tone: 'danger',
  },
  { item: { kind: 'ticket' }, key: 'unclassified', label: '未分类票据', tone: 'muted' },
];

test('every one of the seven types renders its own tone class and icon path', () => {
  for (const { item, key, label, tone } of TYPES) {
    const chip = iconApi.makeTypeChip(item);
    assert.equal(chip.className, `type-chip type-tone-${tone}`, label);
    const svg = chip.children[0];
    assert.equal(svg.tagName, 'SVG');
    assert.match(svg.className, /type-icon/);
    assert.equal(svg.attributes.viewBox, '0 0 16 16');
    assert.equal(svg.attributes['aria-hidden'], 'true');
    const pathNode = svg.children[0];
    assert.equal(pathNode.attributes.d, typeIconPath(key), label);
    assert.equal(pathNode.attributes.stroke, 'currentColor');
    assert.equal(pathNode.attributes['stroke-width'], '1.6');
    assert.equal(pathNode.attributes.fill, 'none');
    assert.equal(chip.children[1].textContent, label);
  }
});

test('the type chip keeps the written Type value in its title and aria-label', () => {
  const visible = iconApi.makeTypeChip({ kind: 'ticket', ticketType: 'research', ticketTypeSource: 'visible' });
  assert.equal(visible.title, '调研票（Type: research）');
  assert.equal(visible.attributes['aria-label'], '调研票（Type: research）');
  // span 是 generic 角色，按 ARIA 规范不能命名；挂 role="img" 后 aria-label 才生效。
  assert.equal(visible.attributes.role, 'img');

  // 推断出来的 Type 不是文件里的事实，不能写进 title。
  const inferred = iconApi.makeTypeChip({ kind: 'ticket', ticketType: 'task', ticketTypeSource: 'inferred' });
  assert.equal(inferred.title, '实施票');

  const spec = iconApi.makeTypeChip({ kind: 'spec' });
  assert.equal(spec.title, '规格');
  assert.equal(spec.attributes['aria-label'], '规格');
});

test('the preview type row shows the short name plus the written Type value', () => {
  const row = iconApi.makeTypeValue({ kind: 'ticket', ticketType: 'research', ticketTypeSource: 'visible' });
  assert.equal(row.className, 'preview-type type-tone-info-line');
  assert.equal(row.children[0].tagName, 'SVG');
  assert.equal(row.children[0].children[0].attributes.d, typeIconPath('research'));
  assert.equal(row.children[1].textContent, '调研票');
  assert.equal(row.children[2].textContent, 'Type: research');

  const unclassified = iconApi.makeTypeValue({ kind: 'ticket' });
  assert.equal(unclassified.children[1].textContent, '未分类票据');
  assert.equal(unclassified.children.length, 2, '没有原始 Type 时只显示短名');
});

test('type filter chips show icon plus short name and keep the raw filter key as title', () => {
  const host = new FakeElement('div');
  const options = [{ value: 'ticket:research', label: '调研票' }, { value: 'spec', label: '规格' }];
  iconApi.appendMultiChipGroup(host, 'types', 'Type', options, ['ticket:research'], {}, iconApi.typeChipOption);

  const group = host.children[0];
  assert.equal(group.attributes['aria-label'], 'Type筛选');
  const buttons = collect(group, (node) => node.tagName === 'BUTTON');
  assert.equal(buttons[0].dataset.filterClear, 'true');

  const research = buttons[1];
  // 筛选键与 dataset 形态一字未动。
  assert.equal(research.dataset.filterGroup, 'types');
  assert.equal(research.dataset.filterValue, 'ticket:research');
  assert.equal(research.attributes['aria-pressed'], 'true');
  assert.equal(research.title, 'ticket:research');
  assert.equal(research.attributes['aria-label'], '调研票（ticket:research）');
  assert.equal(research.children[0].children[0].children[0].attributes.d, typeIconPath('research'));
  assert.equal(research.children[0].children[1].textContent, '调研票');

  const spec = buttons[2];
  assert.equal(spec.dataset.filterValue, 'spec');
  assert.equal(spec.title, 'spec');
  assert.equal(spec.attributes['aria-label'], '规格（spec）');
  assert.equal(spec.attributes['aria-pressed'], 'false');
  assert.equal(spec.children[0].children[1].textContent, '规格');
});

test('type visuals resolve from raw filter keys without touching the key itself', () => {
  assert.equal(typeVisualForValue('spec').key, 'spec');
  assert.equal(typeVisualForValue('map').key, 'map');
  assert.equal(typeVisualForValue('ticket:task').key, 'implementation');
  assert.equal(typeVisualForValue('ticket:research').key, 'research');
  assert.equal(typeVisualForValue('ticket:prototype').key, 'prototype');
  assert.equal(typeVisualForValue('ticket:grilling').key, 'grilling');
  assert.equal(typeVisualForValue('ticket:unknown').key, 'unclassified');
  assert.equal(typeVisualForValue('kind:virtual-parent').key, 'unclassified');
});

test('the card facts row no longer repeats the Type value', () => {
  const card = createCard({
    id: 'ticket:1',
    kind: 'ticket',
    ticketNumber: '1',
    ticketType: 'task',
    ticketTypeSource: 'visible',
    title: '实施某票',
    relativePath: '.scratch/demo/issues/01-a.md',
    recognition: '已识别',
    status: 'open',
    labels: ['enhancement'],
  });
  const badges = collect(card, (node) => node.className === 'card-badges')[0];
  assert.equal(collect(badges, (node) => node.className.startsWith('type-chip')).length, 1);

  const facts = collect(card, (node) => node.className === 'card-facts')[0];
  const repeated = collect(facts, (node) => String(node.textContent).startsWith('Type:'));
  assert.deepEqual(repeated, []);
});

function ticketFacts(fields) {
  const item = parseMattMarkdown({
    markdown: `# 01: 示例\n\nType: task\nStatus: open\n${fields}\n`,
    kind: 'ticket', relativePath: '.scratch/demo/issues/01-demo.md',
    featureName: 'demo', ticketNumber: '01', ticketNumbers: ['01', '02'], parentKind: 'spec',
  });
  Object.freeze(item.labels);
  const card = createCard(Object.freeze(item));
  const facts = collect(card, (node) => node.className === 'card-facts')[0];
  return (facts?.children ?? []).map(({ textContent, className }) => [textContent, className]);
}

test('category deduplication precedes the six-label limit and preserves other facts', () => {
  assert.deepEqual(ticketFacts('Category: Bug\nLabel: a, bug, b, c, d, e, f, g\nAssignee: Alex\nBlocked by: 02'), [
    ['Category: Bug', 'label-chip category-bug'],
    ['Assignee: Alex', 'label-chip'],
    ...['a', 'b', 'c', 'd', 'e', 'f'].map((label) => [`Label: ${label}`, 'label-chip']),
    ['Blocked by: 02', 'label-chip'],
  ]);
});

test('explicit and label-derived categories use the same visual treatment', () => {
  for (const category of ['bug', 'enhancement']) {
    const expected = [[`Category: ${category}`, `label-chip category-${category}`]];
    assert.deepEqual(ticketFacts(`Category: ${category}`), expected);
    assert.deepEqual(ticketFacts(`Label: ${category}`), expected);
  }
});

test('only the category selected by the parser gets a category chip', () => {
  assert.deepEqual(ticketFacts('Label: docs'), [['Label: docs', 'label-chip']]);
  assert.deepEqual(ticketFacts('Label: bug, enhancement'), [
    ['Label: bug', 'label-chip'], ['Label: enhancement', 'label-chip'],
  ]);
  assert.deepEqual(ticketFacts('Category: enhancement\nLabel: bug, enhancement'), [
    ['Category: enhancement', 'label-chip category-enhancement'], ['Label: bug', 'label-chip'],
  ]);
  assert.deepEqual(ticketFacts('Category: custom\nLabel: bug'), [
    ['Category: custom', 'label-chip'], ['Label: bug', 'label-chip'],
  ]);
});

test('synthesized objects skip the type chip but keep the recognition chip', () => {
  // 虚拟父级不是票据，正文读取失败的对象类型不可知：两者都不该被标成「未分类票据」。
  for (const item of [
    {
      id: 'virtual:demo',
      kind: 'virtual-parent',
      title: '归属未确定',
      relativePath: '.scratch/demo',
      recognition: '部分识别',
      status: '不适用',
      virtual: true,
    },
    {
      id: 'ticket:unread',
      kind: 'ticket',
      ticketNumber: '7',
      title: '#7',
      relativePath: '.scratch/demo/issues/07-broken.md',
      recognition: '部分识别',
      status: '未读取',
      readError: '正文读取失败',
    },
  ]) {
    const card = createCard(item);
    const badges = collect(card, (node) => node.className === 'card-badges')[0];
    assert.deepEqual(collect(badges, (node) => node.className.startsWith('type-chip')), [], item.relativePath);
    // 识别胶囊仍在（测试里 addChip 是桩，只写 textContent），只是不再给这类对象补类型。
    assert.equal(badges.children.filter((node) => node.textContent === '部分识别').length, 1, item.relativePath);
  }
});
