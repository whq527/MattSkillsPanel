import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { deriveCardFilterView, extraCompletedCardIds, viewVisibleIds } from '../card-filter.mjs';
import { bodyHitHits, bodySearchBusy, bodySearchSummary } from '../card-search-state.mjs';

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
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  get childNodes() {
    return this.children;
  }

  replaceChildren(...children) {
    this.children = children;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  addEventListener(type, listener) {
    (this.listeners[type] ||= []).push(listener);
  }
}

globalThis.document = { createElement: (tagName) => new FakeElement(tagName) };

const extensionDirectory = new URL('..', import.meta.url);
const clientSource = await readFile(new URL('client.js', extensionDirectory), 'utf8');
const functionStart = (name) => {
  const index = clientSource.indexOf(`function ${name}`);
  assert.ok(index >= 0, `client.js 缺少 function ${name}`);
  return index;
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

const textOf = (node) => [node.textContent, ...node.children.map(textOf)].filter(Boolean).join(' ').trim();

function searchList() {
  const ticket = (id, parentId, status, labels = ['bug']) =>
    ({ id, kind: 'ticket', ticketType: 'task', parentId, status, labels });
  const snapshot = {
    parents: [
      { id: 'spec', kind: 'spec', featureName: 'deploy', status: 'open', childIds: ['a', 'b', 'done', 'other'] },
      { id: 'map', kind: 'map', featureName: 'deploy', status: 'open', childIds: ['resolved'] },
    ],
    tickets: [
      ticket('a', 'spec', 'open'), ticket('b', 'spec', 'open'), ticket('done', 'spec', 'done'),
      ticket('other', 'spec', 'closed', ['enhancement']), ticket('resolved', 'map', 'resolved'),
    ],
    errors: [],
  };
  const stub = () => new FakeElement('span');
  const noop = () => {};
  const panel = {
    snapshot, cardFilters: { status: 'unfinished', labels: ['bug'] }, cardSort: undefined,
    cardSearch: { mode: 'search' }, snapshotStale: { hidden: true }, selectedId: null,
    bodySearch: { viewText: '部署', hits: { a: 1, b: 3, done: 2, resolved: 1, other: 5 }, totalHits: 12 },
    expandedCompletedParents: new Set(), collapsedParents: new Set(),
    objectList: new FakeElement('div'), listSummary: {}, bodySearchCounts: {}, bodySearchResult: {}, bodySearchSwitchAll: {},
    deriveCardFilterView, extraCompletedCardIds, viewVisibleIds, bodyHitHits, bodySearchBusy, bodySearchSummary,
    appendObjectGroups, makeTypeChip: stub, createCardTools: stub, createCardAction: stub,
    window: { scrollTo: noop }, listScrollTop: noop, setListScrollTop: noop, pendingListScrollAnchor: undefined,
    cardFilterSections: {}, renderCardFilterControls: noop, syncPreviewVisibility: noop, syncChildrenMasterToggle: noop,
    syncSearchResetButton: noop, updateBodySearchStatus: noop, refreshTickRails: noop, refreshBackToParent: noop,
  };
  const renderList = new Function(...Object.keys(panel), [
    slice('makeElement', 'promptTemplateIsDirty'),
    slice('addChip', 'createCardTools'),
    slice('listView', 'dropExcludedPreview'),
    slice('renderBodySearchResult', 'updateBodySearchStatus'),
    slice('renderList()', 'renderSnapshot'),
    'return renderList;',
  ].join('\n'))(...Object.values(panel));
  return { ...panel, renderList };
}

test('body search counts only matching completed children enabled per parent, even under a collapsed group', () => {
  const panel = searchList();
  const check = (hits, extra) => {
    panel.renderList();
    assert.equal(panel.bodySearchCounts.textContent, `本视图命中 ${hits} · 全库命中 12`);
    assert.equal(panel.listSummary.textContent, '显示 4 / 共 7 张卡片' + (extra ? ` · 额外展开 ${extra} 张已完成` : ''));
  };
  check(4, 0);
  panel.expandedCompletedParents.add('spec');
  check(6, 1);
  panel.collapsedParents.add('feature:deploy');
  check(6, 0);
  panel.collapsedParents.clear();
  check(6, 1);
  panel.expandedCompletedParents.add('map');
  check(7, 2);
  panel.expandedCompletedParents.delete('spec');
  check(5, 1);
  panel.expandedCompletedParents.delete('map');
  check(4, 0);
});

test('group collapse hides child marks without removing them, and changing or clearing the query replaces marks', () => {
  const panel = searchList();
  const check = (counts, expected, visibleCount) => {
    panel.renderList();
    assert.equal(panel.bodySearchResult.hidden, !counts);
    assert.equal(panel.bodySearchCounts.textContent, counts);
    const marked = [];
    for (const card of collect(panel.objectList, (node) => node.dataset.objectId)) {
      const id = card.dataset.objectId;
      const chips = collect(card, (node) => node.className === 'hit-chip');
      const bars = collect(card.parentElement, (node) => node.className === 'entry-hit-bar');
      assert.deepEqual(chips.map((chip) => chip.textContent), expected[id] ? [`${expected[id]} 处命中`] : [], id);
      assert.equal(bars.length, chips.length, id);
      if (chips.length) marked.push(id);
    }
    assert.deepEqual(marked.sort(), Object.keys(expected).sort());
    const chips = collect(panel.objectList, (node) => node.className === 'hit-chip');
    assert.equal(chips.length, marked.length);
    assert.equal(chips.filter((chip) => {
      for (let node = chip; node; node = node.parentElement) if (node.hidden) return false;
      return true;
    }).length, visibleCount);
  };
  check('本视图命中 4 · 全库命中 12', { a: 1, b: 3 }, 2);
  panel.collapsedParents.add('feature:deploy');
  check('本视图命中 4 · 全库命中 12', { a: 1, b: 3 }, 0);
  panel.collapsedParents.clear();
  panel.expandedCompletedParents.add('spec');
  check('本视图命中 6 · 全库命中 12', { a: 1, b: 3, done: 2 }, 3);
  Object.assign(panel.bodySearch, { viewText: '规划', hits: { spec: 2 }, totalHits: 2 });
  check('本视图命中 2 · 全库命中 2', { spec: 2 }, 1);
  Object.assign(panel.bodySearch, { viewText: '', hits: {}, totalHits: 0 });
  check('', {}, 0);
});

function groupFixture({ withCompleted = true } = {}) {
  const task2 = { id: 'task-2' };
  const task10 = { id: 'task-10' };
  const doneTask = { id: 'done-task' };
  const doneResearch = { id: 'done-research' };
  return {
    key: 'feature:deploy',
    featureName: 'deploy',
    virtual: false,
    parents: [
      { parent: { id: 'spec', title: '部署规格' }, matched: true },
      { parent: { id: 'map', title: '部署地图' }, matched: true },
    ],
    childTiers: [
      { key: 'implementation', label: '实施票', children: [task2, task10] },
    ],
    children: [task2, task10],
    completedSections: withCompleted ? [
      {
        parentId: 'spec',
        count: 2,
        children: [doneTask, doneResearch],
        childTiers: [
          { key: 'implementation', label: '实施票', children: [doneTask] },
          { key: 'decision', label: '决策票', children: [doneResearch] },
        ],
      },
      {
        parentId: 'map',
        count: 1,
        children: [doneTask],
        childTiers: [{ key: 'implementation', label: '实施票', children: [doneTask] }],
      },
    ] : [],
    totalChildCount: 4,
  };
}

function render(options = {}) {
  const { collapsed = false, expanded = [], group = groupFixture() } = options;
  const host = new FakeElement('div');
  const expandedSet = new Set(expanded);
  appendObjectGroups(
    host,
    [group],
    (item, child = false) => {
      const card = new FakeElement('article');
      card.dataset.objectId = item.id;
      card.dataset.child = String(child);
      return card;
    },
    (candidate) => collapsed && candidate === group.key,
    (parentId) => expandedSet.has(parentId),
    options.hitCounts,
  );
  return host.children[0];
}

test('one collapsed heading sums only its hidden children, counting a shared completed ticket once', () => {
  const hitCounts = { 'task-2': 1, 'task-10': 2, 'done-task': 2, 'done-research': 4, spec: 8, map: 9, elsewhere: 10 };
  const check = (collapsed, expanded, expected) => {
    const section = render({ collapsed, expanded, hitCounts });
    const heading = collect(section, (node) => node.className === 'object-group-heading')[0];
    assert.deepEqual(collect(heading, (node) => node.className === 'group-hit-count').map(textOf), expected);
  };
  check(true, [], ['3 处命中']);
  check(true, ['map'], ['5 处命中']);
  check(false, ['map'], []);
  check(true, ['map'], ['5 处命中']);
  check(true, ['spec'], ['9 处命中']);
  check(true, ['spec', 'map'], ['9 处命中']);
  check(true, [], ['3 处命中']);
});

test('collapsed totals follow status and label filters and disappear with inactive or empty results', () => {
  const snapshot = {
    parents: [{ id: 'spec', kind: 'spec', featureName: 'deploy', status: 'open', childIds: ['a', 'b', 'c'] }],
    tickets: [
      { id: 'a', kind: 'ticket', parentId: 'spec', status: 'open', labels: ['bug'] },
      { id: 'b', kind: 'ticket', parentId: 'spec', status: 'done', labels: ['bug'] },
      { id: 'c', kind: 'ticket', parentId: 'spec', status: 'done', labels: ['enhancement'] },
    ],
  };
  const search = { viewText: '部署', hits: { a: 1, b: 2, c: 4 } };
  const summary = (status, mode = 'search', stale = false) => {
    const [group] = deriveCardFilterView(snapshot, { status, labels: ['bug'] }).groups;
    const hitCounts = bodyHitHits(search, { mode, stale });
    const section = render({ group, collapsed: true, expanded: ['spec'], hitCounts });
    return collect(section, (node) => node.className === 'group-hit-count').map(textOf);
  };
  assert.deepEqual(summary('unfinished'), ['3 处命中']);
  assert.deepEqual(summary('all'), ['3 处命中']);
  assert.deepEqual(summary('ended'), ['2 处命中']);
  assert.deepEqual(summary('all', 'filter'), []);
  assert.deepEqual(summary('all', 'search', true), []);
  Object.assign(search, { viewText: '规划', hits: { spec: 2, c: 4 } });
  assert.deepEqual(summary('all'), []);
  Object.assign(search, { viewText: '', hits: {} });
  assert.deepEqual(summary('all'), []);
});

test('unfinished parent cards carry a 已完成 N switch and only expanded parents append a 已完成 (N) section', () => {
  const section = render({ expanded: ['spec'] });
  const parentToggles = collect(section, (node) => node.className === 'completed-children-toggle');
  assert.deepEqual(
    parentToggles.map((node) => [node.dataset.completedParent, textOf(node), node.attributes['aria-expanded']]),
    [
      ['spec', '已完成 2', 'true'],
      ['map', '已完成 1', 'false'],
    ],
  );
  for (const toggle of parentToggles.filter((node) => node.attributes['aria-expanded'] === 'true')) {
    assert.match(toggle.attributes['aria-controls'], /^completed-feature:deploy-/);
    assert.match(toggle.attributes['aria-controls'], new RegExp(toggle.dataset.completedParent));
  }
  assert.equal(parentToggles.find((node) => node.attributes['aria-expanded'] === 'false').attributes['aria-controls'], undefined, '收起时不指向不存在的子票区');
  const heading = collect(section, (node) => node.className === 'object-group-heading')[0];
  const headingActions = collect(heading, (node) => node.className === 'object-group-heading-actions')[0];
  assert.ok(headingActions, '分组标题行有操作区');
  assert.deepEqual(
    headingActions.children.map((node) => node.className),
    ['completed-children-toggle', 'completed-children-toggle', 'collapse-button'],
    '已完成开关位于收起子票按钮左侧、同一行内',
  );
  assert.deepEqual(
    parentToggles.map((toggle) => [toggle.title, toggle.attributes['aria-label']]),
    [
      ['收起「部署规格」的 2 张已完成子票', '收起「部署规格」的 2 张已完成子票'],
      ['展开「部署地图」的 1 张已完成子票', '展开「部署地图」的 1 张已完成子票'],
    ],
    '多个父票的已完成开关用父票名区分',
  );
  const parentCards = collect(section, (node) => node.className === 'object-group-parents')[0].children;
  assert.equal(parentCards.length, 2);
  assert.ok(parentCards.every((card) => collect(card, (node) => node.className === 'completed-children-toggle').length === 0), '父票卡片内不再多出已完成开关行');

  const childList = collect(section, (node) => node.className === 'child-list')[0];
  assert.deepEqual(
    collect(childList, (node) => node.dataset.child === 'true').map((node) => node.dataset.objectId),
    ['task-2', 'task-10', 'done-task', 'done-research'],
    '未完成子票保持在前，只有 spec 的已完成子票追加在后面',
  );

  const dividers = collect(childList, (node) => ['completed-section-toggle', 'completed-child-list'].includes(node.className));
  const divider = dividers.find((node) => node.className === 'completed-section-toggle');
  assert.ok(divider, '展开的父票有已完成分隔栏');
  assert.equal(textOf(divider), '已完成 (2)');
  assert.equal(divider.dataset.completedParent, 'spec');
  assert.equal(divider.attributes['aria-expanded'], 'true');
  assert.equal(dividers.filter((node) => node.className === 'completed-section-toggle').length, 1);
  assert.equal(dividers.filter((node) => node.className === 'completed-child-list').length, 1);
  const completedList = dividers.find((node) => node.className === 'completed-child-list');
  assert.equal(completedList.id, divider.attributes['aria-controls']);
  assert.deepEqual(
    collect(completedList, (node) => node.dataset.child === 'true').map((node) => node.dataset.objectId),
    ['done-task', 'done-research'],
  );
  assert.deepEqual(
    collect(completedList, (node) => typeof node.dataset.childTier === 'string').map((node) => node.dataset.childTier),
    ['implementation', 'decision'],
    '已完成区沿用实施票/决策票分档与原排序',
  );
});

test('collapsed completed sections keep the parent switch but remove the divider and extra cards; a collapsed group shows its parent switch collapsed too', () => {
  const closed = render({ expanded: [] });
  const closedToggles = collect(closed, (node) => node.className === 'completed-children-toggle');
  assert.deepEqual(closedToggles.map((node) => node.attributes['aria-expanded']), ['false', 'false']);
  assert.equal(collect(closed, (node) => node.className === 'completed-section-toggle').length, 0);
  assert.equal(collect(closed, (node) => node.className === 'completed-child-list').length, 0);
  const childList = collect(closed, (node) => node.className === 'child-list')[0];
  assert.deepEqual(
    collect(childList, (node) => node.dataset.child === 'true').map((node) => node.dataset.objectId),
    ['task-2', 'task-10'],
  );

  const groupCollapsed = render({ collapsed: true, expanded: ['spec'] });
  const collapsedChildList = collect(groupCollapsed, (node) => node.className === 'child-list')[0];
  assert.equal(collapsedChildList.hidden, true);
  assert.equal(collect(groupCollapsed, (node) => node.className === 'completed-section-toggle').length, 1);
  assert.equal(
    collect(groupCollapsed, (node) => node.className === 'completed-children-toggle')[0].attributes['aria-expanded'],
    'false',
    '分组折叠时父票开关呈收起态',
  );
  assert.equal(collect(groupCollapsed, (node) => node.className === 'collapse-button').length, 1);
  assert.equal(collect(groupCollapsed, (node) => node.className === 'completed-section-toggle').length, 1, '子票区仍在 DOM 中，分组重新展开即可恢复');
});

test('a group whose only children are completed ones still renders a collapsible child area', () => {
  const group = groupFixture();
  group.children = [];
  group.childTiers = [];
  const section = render({ group, expanded: ['spec'] });
  const collapseButton = collect(section, (node) => node.className === 'collapse-button')[0];
  assert.ok(collapseButton, '只剩已完成子票时分组仍可收起');
  const childList = collect(section, (node) => node.className === 'child-list')[0];
  assert.ok(childList);
  assert.equal(childList.hidden, false);
  assert.equal(collect(childList, (node) => node.className === 'completed-section-toggle').length, 1);
});

test('appendObjectGroups with no completed sections keeps its original child rendering', () => {
  const section = render({ group: groupFixture({ withCompleted: false }) });
  assert.equal(collect(section, (node) => node.className === 'completed-children-toggle').length, 0);
  assert.equal(collect(section, (node) => node.className === 'completed-section-toggle').length, 0);
  const childList = collect(section, (node) => node.className === 'child-list')[0];
  assert.deepEqual(
    collect(childList, (node) => node.dataset.child === 'true').map((node) => node.dataset.objectId),
    ['task-2', 'task-10'],
  );
});
