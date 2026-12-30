import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { previewRetained } from '../card-search-keyboard.mjs';
import { anyParentExpanded, filterCandidateIds, deriveCardFilterView, extraCompletedCardIds, viewVisibleIds } from '../card-filter.mjs';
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

  closest(selector) {
    const field = /\[data-([\w-]+)\]/.exec(selector)?.[1].replace(/-(\w)/g, (_, c) => c.toUpperCase());
    if (field && field in this.dataset) return this;
    return this.parentElement?.closest(selector);
  }

  querySelectorAll(selector) {
    return collect(this, node => node.closest(selector) === node);
  }

  contains(target) {
    return collect(this, node => node === target).length > 0;
  }

  focus() {
    document.activeElement = this;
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
      { id: 'map', kind: 'map', featureName: 'deploy', status: 'closed', childIds: ['resolved'] },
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
    expandedCompletedGroups: new Set(), collapsedParents: new Set(),
    childrenMasterToggle: new FakeElement('button'), cardFilterControls: new FakeElement('div'),
    busy: false, anyParentExpanded, filterCandidateIds, previewRetained, makeIcon: stub,
    findObject: id => snapshot.tickets.find(ticket => ticket.id === id),
    dropExcludedPreview: () => assert.fail('收起已完成区不应清除预览'),
    captureListScrollAnchor: noop, promptConfiguration: {}, rootInput: {}, preview: new FakeElement('div'),
    projectBadges: null,
    syncViewVisibility: noop, updateDirectoryButton: noop, syncDocsWithSnapshot: noop, syncTodosWithSnapshot: noop,
    syncGitWithSnapshot: noop,
    gitTargetContext: {}, gitSharedContext: {}, switchSharedGitProject: () => ({ changed: false }), clearGitPromptDisplay: noop,
    gitLinkState: {}, gitTicketLinkState: {},
    switchGitLinkProject: () => ({ invalidated: false, closedBrowse: false }),
    switchGitTicketLinkProject: () => ({ invalidated: false, closedBrowse: false }),
    abortGitLinkRequests: noop, abortGitTicketLinkRequests: noop,
    hideGitLinkViewDom: noop, hideGitTicketLinkViewDom: noop,
    dropGitTicketLinkSourceForPreview: noop,
    updateResponsiveView: noop, renderErrors: noop, syncSearchControls: noop, hideBackToParent: noop, narrowPreviewOpen: false,
    objectList: new FakeElement('div'), listSummary: {}, bodySearchCounts: {}, bodySearchResult: {}, bodySearchSwitchAll: {},
    deriveCardFilterView, extraCompletedCardIds, viewVisibleIds, bodyHitHits, bodySearchBusy, bodySearchSummary,
    appendObjectGroups, makeTypeChip: stub, createCardTools: stub, createCardAction: stub,
    window: { scrollTo: noop }, listScrollTop: noop, setListScrollTop: noop, pendingListScrollAnchor: undefined,
    cardFilterSections: {}, renderCardFilterControls: noop,
    syncSearchResetButton: noop, updateBodySearchStatus: noop, refreshTickRails: noop, refreshBackToParent: noop,
  };
  const between = (start, end) => clientSource.slice(clientSource.indexOf(start), clientSource.indexOf(end, clientSource.indexOf(start)));
  const handlers = new Function(...Object.keys(panel), [
    slice('makeElement', 'promptTemplateIsDirty'),
    slice('addChip', 'createCardTools'),
    slice('listView', 'dropExcludedPreview'),
    slice('renderBodySearchResult', 'updateBodySearchStatus'),
    slice('renderList()', 'renderSnapshot'),
    between('function resetListExpansion()', 'let pendingListScrollAnchor'),
    slice('syncChildrenMasterToggle', 'collectListAnchorCards'),
    slice('syncPreviewVisibility', 'appendObjectGroups'),
    between("objectList.addEventListener('click'", "cardSearchInput.addEventListener('keydown'"),
    between("cardFilterControls.addEventListener('click'", 'function updateCopyCardHeading'),
    'function renderListAtAnchor() { renderList(); }',
    'function loadPreview(id) { selectedId = id; renderList(); }',
    between('function renderSnapshot(', 'let selectedPreviewRecord ='),
    'return { renderList, renderSnapshot };',
  ].join('\n'))(...Object.values(panel));
  const elements = name => collect(panel.objectList, node => node.className === name);
  const click = target => panel.objectList.listeners.click[0]({ target });
  const status = filterValue => {
    const target = new FakeElement('button');
    target.dataset = { filterGroup: 'status', filterValue };
    panel.cardFilterControls.appendChild(target);
    panel.cardFilterControls.listeners.click[0]({ target });
  };
  return { ...panel, ...handlers, elements, click, status };
}

test('three finished tasks and two closed-map decisions share one filtered list', () => {
  const { snapshot, cardFilters, cardSearch, elements, click, renderList } = searchList();
  cardFilters.labels = [];
  const [spec, map] = snapshot.parents;
  spec.childIds.push('third');
  map.childIds.push('decision', 'resolved');
  snapshot.tickets.find(item => item.id === 'resolved').ticketType = 'research';
  snapshot.tickets.push(
    { id: 'third', kind: 'ticket', ticketType: 'task', status: 'done', parentId: spec.id },
    { id: 'decision', kind: 'ticket', ticketType: 'research', status: 'resolved', parentId: map.id, title: '历史依据' },
  );
  const check = (text, expected) => {
    Object.assign(cardSearch, { mode: 'filter', text });
    renderList();
    assert.deepEqual(elements('completed-children-toggle').map(textOf), expected);
  };
  check('', ['已完成 5']);
  click(elements('completed-children-toggle')[0]);
  assert.deepEqual(elements('completed-section-toggle').map(textOf), ['已完成 (5)']);
  const [list] = elements('completed-child-list');
  assert.deepEqual(collect(list, node => node.dataset.objectId).map(node => node.dataset.objectId).sort(),
    ['decision', 'done', 'other', 'resolved', 'third']);
  check('历史依据', ['已完成 1']);
  check('不存在的标题', []);
  check('', ['已完成 5']);
  click(elements('completed-children-toggle')[0]);
  assert.equal(elements('completed-child-list').length, 0);
});

test('folder hits survive collapse while only displayed completed cards count as extra', () => {
  const panel = searchList();
  panel.bodySearch.hits.b = 2;
  panel.bodySearch.totalHits = 11;
  const check = (hits, extra) => {
    assert.equal(panel.bodySearchCounts.textContent, `本视图命中 ${hits} · 全库命中 11`);
    assert.equal(panel.listSummary.textContent, '显示 4 / 共 7 张卡片' + (extra ? ` · 额外展开 ${extra} 张已完成` : ''));
  };
  panel.renderList();
  check(3, 0);
  const toggle = () => panel.elements('completed-children-toggle')[0];
  panel.click(toggle());
  check(6, 2);
  panel.click(panel.elements('collapse-button')[0]);
  check(6, 0);
  assert.deepEqual(panel.elements('group-hit-count').map(textOf), ['6 处命中']);
  panel.click(toggle());
  check(6, 2);
  panel.click(panel.elements('completed-section-toggle')[0]);
  check(3, 0);
  assert.equal(document.activeElement, toggle());
});

test('same-number tickets in different folders keep independent choices across collapse, refresh and preview', () => {
  const panel = searchList();
  const { snapshot, elements, click, childrenMasterToggle } = panel;
  snapshot.root = '/workspace';
  snapshot.tickets.find(ticket => ticket.id === 'done').ticketNumber = '01';
  snapshot.parents.push({ id: 'second', kind: 'spec', featureName: 'docs', status: 'open', childIds: ['docs-01'] });
  snapshot.tickets.push({ id: 'docs-01', kind: 'ticket', ticketNumber: '01', parentId: 'second', status: 'done', labels: ['bug'] });
  const toggle = name => elements('completed-children-toggle').find(button => button.title.includes(name));
  const card = id => collect(panel.objectList, node => node.dataset.objectId === id)[0];
  const master = () => childrenMasterToggle.listeners.click[0]();
  panel.renderList();
  click(toggle('docs'));
  assert.ok(card('docs-01'));
  assert.equal(card('done'), undefined);
  click(toggle('deploy'));
  click(card('done'));
  assert.equal(childrenMasterToggle.title, '折叠所有子票');
  master();
  assert.equal(childrenMasterToggle.title, '展开所有子票');
  assert.doesNotMatch(panel.listSummary.textContent, /额外展开/);
  master();
  assert.match(panel.listSummary.textContent, /额外展开 3 张已完成/);
  click(toggle('deploy'));
  panel.renderSnapshot(structuredClone(snapshot));
  assert.ok(card('docs-01'));
  assert.equal(card('done'), undefined);
  click(toggle('deploy'));
  assert.equal(card('done').attributes['aria-pressed'], 'true');
  panel.status('unfinished');
  assert.ok(card('done'));
  panel.status('all');
  assert.equal(elements('completed-children-toggle').length, 0);
  panel.status('unfinished');
  assert.equal(elements('completed-child-list').length, 0);
  click(toggle('docs'));
  panel.renderSnapshot(null);
  panel.renderSnapshot(structuredClone(snapshot));
  assert.equal(elements('completed-child-list').length, 0);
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
  panel.click(panel.elements('collapse-button')[0]);
  check('本视图命中 4 · 全库命中 12', { a: 1, b: 3 }, 0);
  panel.click(panel.elements('completed-children-toggle')[0]);
  check('本视图命中 7 · 全库命中 12', { a: 1, b: 3, done: 2, resolved: 1 }, 4);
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
    completedChildren: withCompleted ? [doneTask, doneResearch] : [],
    completedChildTiers: withCompleted ? [
      { key: 'implementation', label: '实施票', children: [doneTask] },
      { key: 'decision', label: '决策票', children: [doneResearch] },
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
    (key) => expandedSet.has(key),
    options.hitCounts,
  );
  return host.children[0];
}

test('one collapsed heading sums only its hidden children, excluding parent and unrelated hits', () => {
  const hitCounts = { 'task-2': 1, 'task-10': 2, 'done-task': 2, 'done-research': 4, spec: 8, map: 9, elsewhere: 10 };
  const check = (collapsed, expanded, expected) => {
    const section = render({ collapsed, expanded, hitCounts });
    const heading = collect(section, (node) => node.className === 'object-group-heading')[0];
    assert.deepEqual(collect(heading, (node) => node.className === 'group-hit-count').map(textOf), expected);
  };
  check(true, [], ['3 处命中']);
  check(true, ['feature:deploy'], ['9 处命中']);
  check(false, ['feature:deploy'], []);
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
    const section = render({ group, collapsed: true, expanded: ['feature:deploy'], hitCounts });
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

test('one directory switch controls a single completed list after unfinished cards', () => {
  const section = render({ expanded: ['feature:deploy'] });
  const actions = collect(section, node => node.className === 'object-group-heading-actions')[0];
  assert.deepEqual(actions.children.map(node => node.className), ['completed-children-toggle', 'collapse-button']);
  const [toggle] = actions.children;
  assert.equal(toggle.tagName, 'BUTTON');
  assert.equal(textOf(toggle), '已完成 2');
  assert.equal(toggle.attributes['aria-expanded'], 'true');
  assert.equal(toggle.title, '收起「deploy」的 2 张已完成子票');
  assert.equal(toggle.attributes['aria-label'], toggle.title);
  const parentCards = collect(section, (node) => node.className === 'object-group-parents')[0].children;
  assert.equal(parentCards.length, 2);
  assert.ok(parentCards.every((card) => collect(card, (node) => node.className === 'completed-children-toggle').length === 0), '父票卡片内不再多出已完成开关行');

  const childList = collect(section, (node) => node.className === 'child-list')[0];
  assert.deepEqual(
    collect(childList, (node) => node.dataset.child === 'true').map((node) => node.dataset.objectId),
    ['task-2', 'task-10', 'done-task', 'done-research'],
    '未完成子票保持在前，目录已完成子票追加在后面',
  );

  const dividers = collect(childList, (node) => ['completed-section-toggle', 'completed-child-list'].includes(node.className));
  const divider = dividers.find((node) => node.className === 'completed-section-toggle');
  assert.ok(divider, '展开的目录有已完成分隔栏');
  assert.equal(textOf(divider), '已完成 (2)');
  assert.equal(divider.attributes['aria-label'], toggle.title);
  assert.equal(divider.attributes['aria-expanded'], 'true');
  assert.equal(dividers.filter((node) => node.className === 'completed-section-toggle').length, 1);
  assert.equal(dividers.filter((node) => node.className === 'completed-child-list').length, 1);
  const completedList = dividers.find((node) => node.className === 'completed-child-list');
  assert.equal(completedList.id, toggle.attributes['aria-controls']);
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

test('collapsed completed sections keep the folder switch but remove the divider and extra cards; a collapsed group shows its folder switch collapsed too', () => {
  const closed = render({ expanded: [] });
  const closedToggles = collect(closed, (node) => node.className === 'completed-children-toggle');
  assert.deepEqual(closedToggles.map((node) => node.attributes['aria-expanded']), ['false']);
  assert.equal(closedToggles[0].attributes['aria-controls'], undefined);
  assert.equal(closedToggles[0].title, '展开「deploy」的 2 张已完成子票');
  assert.equal(collect(closed, (node) => node.className === 'completed-section-toggle').length, 0);
  assert.equal(collect(closed, (node) => node.className === 'completed-child-list').length, 0);
  const childList = collect(closed, (node) => node.className === 'child-list')[0];
  assert.deepEqual(
    collect(childList, (node) => node.dataset.child === 'true').map((node) => node.dataset.objectId),
    ['task-2', 'task-10'],
  );

  const groupCollapsed = render({ collapsed: true, expanded: ['feature:deploy'] });
  const collapsedChildList = collect(groupCollapsed, (node) => node.className === 'child-list')[0];
  assert.equal(collapsedChildList.hidden, true);
  assert.equal(collect(groupCollapsed, (node) => node.className === 'completed-section-toggle').length, 1);
  assert.equal(
    collect(groupCollapsed, (node) => node.className === 'completed-children-toggle')[0].attributes['aria-expanded'],
    'false',
    '分组折叠时目录开关呈收起态',
  );
  assert.equal(collect(groupCollapsed, (node) => node.className === 'collapse-button').length, 1);
  assert.equal(collect(groupCollapsed, (node) => node.className === 'completed-section-toggle').length, 1, '子票区仍在 DOM 中，分组重新展开即可恢复');
});

test('a group whose only children are completed ones still renders a collapsible child area', () => {
  const group = groupFixture();
  group.children = [];
  group.childTiers = [];
  const section = render({ group, expanded: ['feature:deploy'] });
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
