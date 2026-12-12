import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveCardFilterView, deriveCardSearchView, renderedCardIds, viewVisibleIds } from '../card-filter.mjs';
import { previewRetained } from '../card-search-keyboard.mjs';
import { countHeaderHits, splitSearchTerms } from '../card-search.mjs';

function spec(id, status, childIds, overrides = {}) {
  return {
    id, kind: 'spec', status, title: `${id} title`, typeLabel: '规格', childIds, labels: [],
    featureName: overrides.featureName ?? 'demo',
    relativePath: `.scratch/${overrides.featureName ?? 'demo'}/spec.md`,
    ...overrides,
  };
}

function map(id, status, childIds, overrides = {}) {
  return {
    id, kind: 'map', status, title: `${id} title`, typeLabel: '探索地图', childIds, labels: [],
    featureName: overrides.featureName ?? 'demo',
    relativePath: `.scratch/${overrides.featureName ?? 'demo'}/map.md`,
    ...overrides,
  };
}

function ticket(id, status, parentId, overrides = {}) {
  const number = /(\d+)$/.exec(id)?.[1];
  return {
    id, kind: 'ticket', ticketType: 'task', status, parentId, labels: [],
    ticketNumber: number ? number.padStart(2, '0') : undefined,
    featureName: 'demo',
    relativePath: `.scratch/demo/issues/-.md`,
    updatedAt: 0,
    ...overrides,
  };
}

function snapshotOf(parents, tickets, unowned) {
  return { parents, tickets, unowned: unowned ?? tickets.filter((item) => item.parentId === null) };
}

const ids = (view) => [
  ...view.groups.flatMap(({ parents, children }) => [
    ...parents.filter(({ matched }) => matched).map(({ parent }) => parent.id),
    ...children.map(({ id }) => id),
  ]),
  ...view.unowned.map(({ id }) => id),
];

test('a numeric term keeps only that ticket number and never reaches titles or numberless cards', () => {
  const parent = spec('spec', 'open', ['t1', 't10', 't21', 't100']);
  const tickets = [
    ticket('t1', 'open', parent.id, { ticketNumber: '01', title: '第一位' }),
    ticket('t10', 'open', parent.id, { ticketNumber: '10', title: '第十位' }),
    ticket('t21', 'open', parent.id, { ticketNumber: 21, title: '第二十一' }),
    ticket('t100', 'open', parent.id, { ticketNumber: 100, title: '第 1 百' }),
  ];
  const snapshot = snapshotOf([parent], tickets);

  assert.deepEqual(ids(deriveCardFilterView(snapshot, { status: 'all', text: '1' })), ['t1']);
  assert.deepEqual(ids(deriveCardFilterView(snapshot, { status: 'all', text: '01' })), ['t1']);
  assert.deepEqual(ids(deriveCardFilterView(snapshot, { status: 'all', text: '10' })), ['t10']);
  assert.deepEqual(ids(deriveCardFilterView(snapshot, { status: 'all', text: '0' })), []);
});

test('several numeric terms take a union, and numberless specs and maps never appear', () => {
  const parent = map('map', 'open', ['t2', 't5', 't9']);
  const tickets = [
    ticket('t2', 'open', parent.id, { ticketNumber: 2, title: '二' }),
    ticket('t5', 'open', parent.id, { ticketNumber: 5, title: '五' }),
    ticket('t9', 'open', parent.id, { ticketNumber: 9, title: '九' }),
  ];
  const snapshot = snapshotOf([parent], tickets);

  assert.deepEqual(ids(deriveCardFilterView(snapshot, { status: 'all', text: '5, 9' })), ['t5', 't9']);
  assert.deepEqual(ids(deriveCardFilterView(snapshot, { status: 'all', text: '2 7 9' })), ['t2', 't9']);
  assert.deepEqual(ids(deriveCardFilterView(snapshot, { status: 'all', text: '7' })), []);
});

test('text with any non-digit matches titles as substrings after normalization', () => {
  const parent = spec('spec', 'open', ['alpha', 'beta'], { title: '票据 Task 更新' });
  const tickets = [
    ticket('alpha', 'open', parent.id, { ticketNumber: 3, title: 'Ｔａｓｋ　更新流程' }),
    ticket('beta', 'open', parent.id, { ticketNumber: 4, title: 'taskx3 混合词条' }),
  ];
  const snapshot = snapshotOf([parent], tickets);
  const shown = (text) => ids(deriveCardFilterView(snapshot, { status: 'all', text }));

  assert.deepEqual(shown('task'), ['spec', 'alpha', 'beta']);
  assert.deepEqual(shown('taskx3'), ['beta']);
  assert.deepEqual(shown('TASKX3'), ['beta']);
  assert.deepEqual(shown('更新'), ['spec', 'alpha']);
});

test('a mixed alphanumeric term is a title substring, never a ticket number', () => {
  const parent = spec('spec', 'open', ['a', 'b', 'c'], { title: '检索 03 号规格' });
  const tickets = [
    ticket('a', 'open', parent.id, { ticketNumber: 3, title: '第三条' }),
    ticket('b', 'open', parent.id, { ticketNumber: 4, title: 'TASK3 路由' }),
    ticket('c', 'open', parent.id, { ticketNumber: 5, title: '无关' }),
  ];
  const snapshot = snapshotOf([parent], tickets);
  const shown = (text) => ids(deriveCardFilterView(snapshot, { status: 'all', text }));

  assert.deepEqual(shown('task3'), ['b']);
  assert.deepEqual(shown('03'), ['a']);
  assert.deepEqual(shown('3'), ['a']);
});

test('text filtering stacks with status, type and label pills and keeps the totals unchanged', () => {
  const parent = spec('spec', 'open', ['a', 'b'], { labels: ['enhancement'] });
  const tickets = [
    ticket('a', 'open', parent.id, { ticketNumber: 1, title: '检索入口', labels: ['bug'] }),
    ticket('b', 'in-progress', parent.id, { ticketNumber: 2, title: '检索端点', labels: ['bug'] }),
    ticket('c', 'done', null, { ticketNumber: 3, title: '检索收尾', labels: ['bug'] }),
  ];
  const snapshot = snapshotOf([parent], tickets);

  const combined = deriveCardFilterView(snapshot, {
    status: 'unfinished', types: ['ticket:task'], labels: ['bug'], text: '检索',
  });
  assert.deepEqual(ids(combined), ['a', 'b']);
  // spec 作为命中子票 a/b 的上下文父卡保留（matched: false），计入展示卡片总数。
  assert.deepEqual(combined.groups[0].parents.map(({ parent: p, matched }) => [p.id, matched]), [['spec', false]]);
  assert.equal(combined.visibleCount, 3);
  assert.equal(combined.totalCount, 4);

  const byNumber = deriveCardFilterView(snapshot, { status: 'unfinished', types: ['ticket:task'], text: '3' });
  assert.deepEqual(ids(byNumber), []);

  const noMatch = deriveCardFilterView(snapshot, { status: 'unfinished', text: '没有这张票' });
  assert.deepEqual(ids(noMatch), []);
  assert.equal(noMatch.visibleCount, 0);
  assert.equal(noMatch.totalCount, 4);
});

test('blocked view still searches only inside its own visible set', () => {
  const parent = spec('spec', 'open', ['target', 'blocker']);
  const target = ticket('target', 'in-progress', parent.id, {
    ticketNumber: 7, title: '被阻塞的检索票', featureName: 'demo', blocked: true, blockedBy: [1],
  });
  const blocker = ticket('blocker', 'open', parent.id, {
    ticketNumber: 1, title: '前置检索票', featureName: 'demo',
  });
  const snapshot = snapshotOf([parent], [target, blocker]);

  // 被阻塞视图的可见集合就是它的候选集合：文本筛选在该集合内再收窄一层。
  // 默认排序是「更新 · 倒序」，这里两端 updatedAt 相同，于是按子票兜底顺序（票号 01 在 07 之前）。
  assert.deepEqual(ids(deriveCardFilterView(snapshot, { status: 'blocked', text: '检索' })), ['blocker', 'target']);
  assert.deepEqual(ids(deriveCardFilterView(snapshot, { status: 'blocked', text: '7' })), ['target']);
});

test('blank, whitespace-only and separator-only text are the same as no text filter', () => {
  const parent = spec('spec', 'open', ['t1']);
  const tickets = [ticket('t1', 'open', parent.id, { ticketNumber: 1, title: '一' })];
  const snapshot = snapshotOf([parent], tickets);
  const plain = deriveCardFilterView(snapshot, { status: 'all' });

  for (const text of ['', '   ', ' , ，  ']) {
    assert.deepEqual(ids(deriveCardFilterView(snapshot, { status: 'all', text })), ids(plain));
  }
});

test('the shared matcher and the visibility rule agree on the same numberless card', () => {
  const card = { ticketNumber: 2, title: '检索 Term' };
  const snapshot = snapshotOf([], [ticket('nt2', 'open', null, { ticketNumber: 2, title: '检索 Term' })]);
  for (const text of ['2', '02', 'term', '检', 'tm 3', '01']) {
    const terms = splitSearchTerms(text);
    const hits = countHeaderHits(card, terms);
    const view = deriveCardFilterView(snapshot, { status: 'all', text });
    assert.equal(ids(view).includes('nt2'), hits > 0, `text: ${text}`);
  }
});

test('the toolbar search view answers visibility and header hit counts for the current text', () => {
  const parent = spec('spec', 'open', ['kt1', 'kt2']);
  const tickets = [
    ticket('kt1', 'open', parent.id, { ticketNumber: 4, title: '检索 检索' }),
    ticket('kt2', 'open', parent.id, { ticketNumber: 5, title: '其他' }),
  ];
  const snapshot = snapshotOf([parent], tickets);

  const filtered = deriveCardSearchView(snapshot, { text: '检索', mode: 'filter' });
  assert.deepEqual(ids(filtered.view), ['kt1']);
  assert.equal(filtered.mode, 'filter');
  assert.equal(filtered.headerHits.get('kt1'), 2);
  assert.equal(filtered.headerHits.get('kt2'), undefined);

  // 搜索模式的词条只改命中数、不改可见集合；正文命中由后续票补上。
  const searched = deriveCardSearchView(snapshot, { text: '检索', mode: 'search' });
  assert.deepEqual(ids(searched.view), ['spec', 'kt1', 'kt2']);
  assert.equal(searched.mode, 'search');
  assert.equal(searched.headerHits.get('kt1'), 2);

  const unfiltered = deriveCardSearchView(snapshot, {});
  assert.deepEqual(ids(unfiltered.view), ids(deriveCardFilterView(snapshot, { status: 'unfinished' })));
  assert.equal(unfiltered.headerHits.size, 0);
});

test('visible ids are the exact cards the list shows, in render order', () => {
  const parent = spec('spec', 'open', ['t1', 't2']);
  const siblingMap = map('map', 'open', ['r9']);
  const tickets = [
    ticket('t1', 'open', parent.id, { ticketNumber: 1, title: '甲' }),
    ticket('t2', 'open', parent.id, { ticketNumber: 2, title: '乙' }),
    ticket('r9', 'open', siblingMap.id, { ticketType: 'research', ticketNumber: 9, title: '丁' }),
    ticket('t3', 'open', null, { ticketNumber: 3, title: '丙' }),
  ];
  const snapshot = snapshotOf([parent, siblingMap], tickets);
  // 文本筛选命中乙时，保留乙及其实际所属上下文父卡 spec，不带出同目录未命中的 map。
  assert.deepEqual(viewVisibleIds(deriveCardFilterView(snapshot, { status: 'all', text: '乙' })), ['spec', 't2']);
  assert.deepEqual(viewVisibleIds(deriveCardFilterView(snapshot, { status: 'all' })), ['map', 'spec', 't1', 't2', 'r9', 't3']);
  // 搜索模式的词条不收窄集合。
  const searched = deriveCardSearchView(snapshot, { status: 'all', text: '乙', mode: 'search' });
  assert.deepEqual(viewVisibleIds(searched.view), ['map', 'spec', 't1', 't2', 'r9', 't3']);
  // 仅数字命中 t1 时，同样只保留其所属父卡 spec，不带出 map。
  assert.deepEqual(viewVisibleIds(deriveCardFilterView(snapshot, { status: 'all', text: '1' })), ['spec', 't1']);
});

test('switching status with a selected card keeps every card and exits the preview cleanly', () => {
  const parent = spec('spec', 'done', ['t1']);
  const openMap = map('map', 'open', ['t2'], { featureName: 'other' });
  const tickets = [
    ticket('t1', 'done', parent.id, { ticketNumber: 1 }),
    ticket('t2', 'open', openMap.id, { ticketNumber: 2, featureName: 'other' }),
    ticket('t3', 'open', null, { ticketNumber: 3 }),
  ];
  const snapshot = snapshotOf([parent, openMap], tickets);
  const idsFor = (status, isCollapsed) => renderedCardIds(
    deriveCardFilterView(snapshot, { status }),
    { isCollapsed },
  );
  const never = () => false;

  // 先选中一张已结束卡片，再切到「未完成」：它不再被渲染，预览应退出。
  for (const selectedId of ['spec', 't1']) {
    const before = idsFor('all', never);
    assert.ok(before.includes(selectedId));
    const after = idsFor('unfinished', never);
    assert.equal(previewRetained({ selectedId, visibleIds: after }), false, `${selectedId} 切到未完成后预览退出`);
    // 渲染集合非空，且与「未选中任何卡片时」的同一视图逐项一致：卡片数不变。
    assert.ok(after.length > 0);
    assert.deepEqual(after, viewVisibleIds(deriveCardFilterView(snapshot, { status: 'unfinished' })));
    assert.ok(after.includes('t2') && after.includes('t3'));
  }

  // 仍被渲染的卡片切回来后预览保留。
  assert.equal(previewRetained({ selectedId: 't2', visibleIds: idsFor('unfinished', never) }), true);
  assert.equal(previewRetained({ selectedId: 't3', visibleIds: idsFor('all', never) }), true);
});

test('rendered card ids drop children hidden by a collapsed folder group but keep all parent cards', () => {
  const specParent = spec('spec', 'open', ['t1']);
  const mapParent = map('map', 'open', ['r2']);
  const snapshot = snapshotOf([specParent, mapParent], [
    ticket('t1', 'open', specParent.id, { ticketNumber: 1 }),
    ticket('r2', 'open', mapParent.id, { ticketType: 'research', ticketNumber: 2 }),
  ]);
  const view = deriveCardFilterView(snapshot, { status: 'all' });
  assert.deepEqual(renderedCardIds(view, { isCollapsed: () => false }), ['map', 'spec', 't1', 'r2']);
  assert.deepEqual(renderedCardIds(view, { isCollapsed: (key) => key === 'feature:demo' }), ['map', 'spec']);
  // 结果行统计用的集合不受折叠影响：两套语义互不串用。
  assert.deepEqual(viewVisibleIds(view), ['map', 'spec', 't1', 'r2']);
});
