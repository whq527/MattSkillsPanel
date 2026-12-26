import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildActionPrompt,
  buildMapAdvancePrompt,
  buildMapToSpecPrompt,
  buildParentClosePrompt,
  buildSpecImplementPrompt,
  buildSpecSplitPrompt,
  buildSpecSupplementPrompt,
} from '../actions.mjs';
import { loadPromptConfiguration } from '../prompt-templates.mjs';
import { buildForClipboard } from '../prompts.mjs';

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.className = '';
    this.textContent = '';
    this.hidden = false;
    this.classList = { add: (name) => { this.className = `${this.className} ${name}`.trim(); } };
  }

  appendChild(child) {
    this.children.push(child);
    return child;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  addEventListener(type, listener) {
    (this.listeners[type] ||= []).push(listener);
  }
}

globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));
const clientSource = await readFile(path.join(extensionDirectory, 'client.js'), 'utf8');
const functionStart = (name) => {
  const index = clientSource.indexOf(`function ${name}`);
  assert.ok(index >= 0, `client.js 缺少 function ${name}`);
  return clientSource.slice(Math.max(0, index - 'async '.length), index) === 'async '
    ? index - 'async '.length
    : index;
};
const slice = (name, nextName) => clientSource.slice(functionStart(name), functionStart(nextName));
const { appendObjectGroups } = new Function(
  'makeIcon',
  `${slice('makeElement', 'promptTemplateIsDirty')}\n`
  + `${slice('appendObjectGroups', 'renderList')}\n`
  + 'return { appendObjectGroups };',
)((name) => {
  const icon = new FakeElement('span');
  icon.attributes.icon = name;
  return icon;
});

function collect(node, predicate, found = []) {
  if (predicate(node)) found.push(node);
  for (const child of node.children) collect(child, predicate, found);
  return found;
}

test('renders a dual-parent folder with tiered children and one collapse key', () => {
  const key = 'feature:deploy';
  const parentStack = [
    { parent: { id: 'spec', title: '部署规格' }, matched: true },
    { parent: { id: 'map', title: '部署地图' }, matched: false },
  ];
  const implementation = [{ id: 'task-2' }, { id: 'task-10' }];
  const decision = [{ id: 'research-1' }];
  const group = {
    key,
    featureName: 'deploy',
    virtual: false,
    parents: parentStack,
    childTiers: [
      { key: 'implementation', label: '实施票', children: implementation },
      { key: 'decision', label: '决策票', children: decision },
    ],
    children: [...implementation, ...decision],
    totalChildCount: 3,
  };
  const createCard = (item, child = false) => {
    const card = new FakeElement('article');
    card.dataset.objectId = item.id;
    card.dataset.child = String(child);
    card.dataset.parent = String(!child);
    return card;
  };

  for (const collapsed of [false, true]) {
    const host = new FakeElement('div');
    appendObjectGroups(host, [group], createCard, (candidate) => collapsed && candidate === key);

    const section = host.children[0];
    assert.equal(section.dataset.groupKey, key);
    const collapseButton = collect(section, (node) => node.className === 'collapse-button')[0];
    assert.equal(collapseButton.dataset.collapseParent, key);
    assert.equal(collapseButton.attributes['aria-controls'], `children-${key}`);
    assert.equal(collapseButton.attributes['aria-expanded'], String(!collapsed));

    const renderedParents = collect(section, (node) => node.dataset.parent === 'true')
      .map((node) => node.dataset.objectId);
    assert.deepEqual(renderedParents, ['spec', 'map']);

    const childList = collect(section, (node) => node.className === 'child-list')[0];
    assert.equal(childList.id, `children-${key}`);
    assert.equal(childList.hidden, collapsed);
    assert.deepEqual(
      collect(childList, (node) => node.dataset.child === 'true').map((node) => node.dataset.objectId),
      ['task-2', 'task-10', 'research-1'],
    );
    assert.deepEqual(
      collect(childList, (node) => typeof node.dataset.childTier === 'string').map((node) => node.dataset.childTier),
      ['implementation', 'decision'],
    );
  }
});

test('createCardAction renders commandless parent closeout at any progress and deduplicates at 100%', async () => {
  const { config: promptConfiguration } = await loadPromptConfiguration(extensionDirectory);
  const { createCardAction } = new Function(
    'makeIcon',
    'buildActionPrompt',
    'buildMapToSpecPrompt',
    'buildMapAdvancePrompt',
    'buildSpecImplementPrompt',
    'buildSpecSplitPrompt',
    'buildSpecSupplementPrompt',
    'buildParentClosePrompt',
    'promptConfiguration',
    'snapshot',
    'copyObjectAction',
    `${slice('makeElement', 'promptTemplateIsDirty')}\n`
    + `${slice('actionBuildersFor', 'renderErrors')}\n`
    + 'return { createCardAction };',
  )(
    (name) => {
      const icon = new FakeElement('span');
      icon.attributes.icon = name;
      return icon;
    },
    buildActionPrompt,
    buildMapToSpecPrompt,
    buildMapAdvancePrompt,
    buildSpecImplementPrompt,
    buildSpecSplitPrompt,
    buildSpecSupplementPrompt,
    buildParentClosePrompt,
    promptConfiguration,
    { root: 'D:\\work\\demo' },
    () => {},
  );

  const buttonSummary = (row) => collect(row, (node) => node.tagName === 'BUTTON').map((button) => ({
    secondary: button.className.includes('card-action-button--secondary'),
    texts: button.children.filter((child) => child.textContent).map((child) => child.textContent),
  }));

  const makeParent = (overrides = {}) => ({
    id: 'parent:.scratch/demo/spec.md',
    relativePath: '.scratch/demo/spec.md',
    kind: 'spec',
    typeLabel: '规格',
    ticketType: null,
    title: '示例父级',
    status: 'open',
    assignee: '未记录',
    blockedBy: [],
    blocked: false,
    labels: [],
    parentKind: null,
    parentId: null,
    ownershipConfirmed: true,
    recognition: '已识别',
    findings: [],
    childrenKnown: true,
    progress: { done: 1, total: 3, percent: 33 },
    ...overrides,
  });

  // 未拆票 0/0 规格：拆票为主，直接实施 /implement 为次，随后补充规格并建票与收口。
  assert.deepEqual(buttonSummary(createCardAction(makeParent({ progress: { done: 0, total: 0, percent: 0 } }))), [
    { secondary: false, texts: ['拆票', '/to-tickets'] },
    { secondary: true, texts: ['实施', '/implement'] },
    { secondary: true, texts: ['补充规格并建票', '/grill-with-docs'] },
    { secondary: true, texts: ['收口'] },
  ]);

  for (const [done, total] of [[0, 1], [0, 3], [1, 3], [1, 1], [3, 3]]) {
    const progress = { done, total, percent: Math.round(done / total * 100) };
    const buttons = buttonSummary(createCardAction(makeParent({ progress })));
    assert.deepEqual(buttons, [
      { secondary: false, texts: done === total ? ['收口'] : ['执行', '/implement-spec'] },
      { secondary: true, texts: ['拆票', '/to-tickets'] },
      { secondary: true, texts: ['补充规格并建票', '/grill-with-docs'] },
      ...(done === total ? [] : [{ secondary: true, texts: ['收口'] }]),
    ], `${done}/${total}`);
  }

  for (const status of ['done', 'resolved', 'closed', 'wontfix']) {
    for (const progress of [{ done: 0, total: 0 }, { done: 0, total: 1 }, { done: 1, total: 1 }]) {
      assert.deepEqual(buttonSummary(createCardAction(makeParent({ status, progress }))), [
        { secondary: true, texts: ['补充规格并建票', '/grill-with-docs'] },
      ], status);
    }
  }

  for (const invalid of [{ virtual: true }, { readError: 'error' }, { status: '未读取' }, { recognition: '格式冲突' }]) {
    assert.deepEqual(buttonSummary(createCardAction(makeParent(invalid))), []);
  }
  assert.deepEqual(buttonSummary(createCardAction(makeParent({ childrenKnown: false, progress: null }))), [
    { secondary: true, texts: ['拆票', '/to-tickets'] },
  ]);

  // 0/0 探索地图：主按钮「转规格 /to-spec」+ 次级「检查 /wayfinder」与「收口」，不重复第二个 /wayfinder。
  const mapBase = { kind: 'map', relativePath: '.scratch/demo/map.md', typeLabel: '探索地图', status: 'needs-triage' };
  assert.deepEqual(buttonSummary(createCardAction(makeParent({ ...mapBase, progress: { done: 0, total: 0, percent: 0 } }))), [
    { secondary: false, texts: ['转规格', '/to-spec'] },
    { secondary: true, texts: ['检查', '/wayfinder'] },
    { secondary: true, texts: ['收口'] },
  ]);

  // 未满 100% 探索地图：主按钮「转规格 /to-spec」+ 次级「推进/补充 /wayfinder」与「收口」。
  assert.deepEqual(buttonSummary(createCardAction(makeParent(mapBase))), [
    { secondary: false, texts: ['转规格', '/to-spec'] },
    { secondary: true, texts: ['推进/补充', '/wayfinder'] },
    { secondary: true, texts: ['收口'] },
  ]);

  // 100% 未收口探索地图：主按钮「转规格 /to-spec」+ 次级「收口」与「推进/补充 /wayfinder」，不重复「收口」。
  assert.deepEqual(buttonSummary(createCardAction(makeParent({ ...mapBase, progress: { done: 9, total: 9, percent: 100 } }))), [
    { secondary: false, texts: ['转规格', '/to-spec'] },
    { secondary: true, texts: ['收口'] },
    { secondary: true, texts: ['推进/补充', '/wayfinder'] },
  ]);

  // 已收口探索地图（closed / resolved / done）：仍以「转规格 /to-spec」为主按钮，保留次级「推进/补充 /wayfinder」，不再显示「收口」。
  for (const status of ['closed', 'resolved', 'done']) {
    assert.deepEqual(buttonSummary(createCardAction(makeParent({
      ...mapBase,
      status,
      progress: { done: 9, total: 9, percent: 100 },
    }))), [
      { secondary: false, texts: ['转规格', '/to-spec'] },
      { secondary: true, texts: ['推进/补充', '/wayfinder'] },
    ], status);
  }

  // 子票按钮同样统一显示中文说明 + 命令。
  assert.deepEqual(buttonSummary(createCardAction(makeParent({
    id: 'ticket:.scratch/demo/issues/01-demo.md',
    relativePath: '.scratch/demo/issues/01-demo.md',
    kind: 'ticket',
    typeLabel: '实施票',
    ticketType: 'task',
    status: 'ready-for-agent',
    parentKind: 'spec',
    parentId: 'parent:.scratch/demo/spec.md',
    progress: undefined,
  }))), [
    { secondary: false, texts: ['实施', '/implement'] },
  ]);

  // wontfix 探索地图：无按钮，只显示不可用说明。
  const wontfixMapRow = createCardAction(makeParent({ ...mapBase, status: 'wontfix', progress: { done: 9, total: 9, percent: 100 } }));
  assert.deepEqual(buttonSummary(wontfixMapRow), []);
  assert.equal(collect(wontfixMapRow, (node) => node.className === 'action-unavailable').length, 1);
});

test('map conversion and spec splitting copy only the prompt from the current template configuration', async () => {
  const { config: promptConfiguration } = await loadPromptConfiguration(extensionDirectory);
  const customized = {
    ...promptConfiguration,
    overrides: {
      ...promptConfiguration.overrides,
      mapToSpec: '/custom-to-spec\n{url}\n自定义转规格正文',
      specSplit: '/custom-split\n{url}\n自定义拆票正文',
    },
  };
  const clipboardWrites = [];
  const reads = [];
  const notices = [];
  const host = {
    writeClipboard: async (text) => { clipboardWrites.push(text); },
    transport: {
      getPromptTemplateConfig: async () => {
        reads.push('getPromptTemplateConfig');
        return { config: customized, notice: null };
      },
    },
  };
  const snapshot = { root: 'D:\\work\\demo' };
  const snapshotStale = { hidden: true };
  const { createCardAction } = new Function(
    'makeIcon',
    'buildActionPrompt',
    'buildMapToSpecPrompt',
    'buildMapAdvancePrompt',
    'buildParentClosePrompt',
    'buildSpecImplementPrompt',
    'buildSpecSplitPrompt',
    'buildSpecSupplementPrompt',
    'buildForClipboard',
    'promptConfiguration',
    'snapshot',
    'snapshotStale',
    'host',
    'setNotice',
    `${slice('refreshPromptConfiguration', 'promptTemplateIsDirty')}\n`
    + `${slice('actionBuildersFor', 'renderErrors')}\n`
    + `${slice('writeClipboard', 'copySkillCommand')}\n`
    + `${slice('copyPreparedPrompt', 'absoluteMarkdownPath')}\n`
    + 'return { createCardAction };',
  )(
    (name) => {
      const icon = new FakeElement('span');
      icon.attributes.icon = name;
      return icon;
    },
    buildActionPrompt,
    buildMapToSpecPrompt,
    buildMapAdvancePrompt,
    buildParentClosePrompt,
    buildSpecImplementPrompt,
    buildSpecSplitPrompt,
    buildSpecSupplementPrompt,
    buildForClipboard,
    promptConfiguration,
    snapshot,
    snapshotStale,
    host,
    (message, isError = false) => { notices.push({ message, isError }); },
  );

  const mapItem = {
    id: 'parent:.scratch/demo/map.md',
    relativePath: '.scratch/demo/map.md',
    kind: 'map',
    typeLabel: '探索地图',
    ticketType: null,
    title: '示例探索地图',
    status: 'closed',
    assignee: '未记录',
    blockedBy: [],
    blocked: false,
    labels: ['wayfinder:map'],
    parentKind: null,
    parentId: null,
    ownershipConfirmed: true,
    recognition: '已识别',
    findings: [],
    childrenKnown: true,
    progress: { done: 9, total: 9, percent: 100 },
  };
  const before = structuredClone(mapItem);
  const row = createCardAction(mapItem);
  const buttons = collect(row, (node) => node.tagName === 'BUTTON');
  assert.equal(buttons.length, 2);
  assert.equal(buttons[0].attributes['aria-label'], '执行「转规格」：复制提示词');
  assert.equal(buttons[0].listeners.click.length, 1);

  buttons[0].listeners.click[0]();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(notices.length, 1);
  assert.equal(notices[0].isError, false, notices[0].message);
  assert.deepEqual(clipboardWrites, ['/custom-to-spec\nD:/work/demo/.scratch/demo/map.md\n自定义转规格正文']);
  assert.deepEqual(reads, ['getPromptTemplateConfig']);
  assert.match(notices[0].message, /已复制「示例探索地图」提示词。仅复制，不会创建、切换、预填或发送会话。/);
  assert.deepEqual(mapItem, before, '点击复制提示词不得修改票据对象、正文或状态');

  const spec = {
    kind: 'spec', status: 'open', title: '示例规格', relativePath: '.scratch/demo/spec.md',
    childrenKnown: true, progress: { done: 0, total: 1, percent: 0 },
  };
  const specBefore = structuredClone(spec);
  const [split] = collect(createCardAction(spec), (node) => node.attributes['aria-label'] === '执行「拆票」：复制提示词');
  split.listeners.click[0]();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(notices.length, 2);
  assert.equal(notices[1].isError, false, notices[1].message);
  assert.deepEqual(clipboardWrites.slice(1), ['/custom-split\nD:/work/demo/.scratch/demo/spec.md\n自定义拆票正文']);
  assert.deepEqual(spec, specBefore);
});
