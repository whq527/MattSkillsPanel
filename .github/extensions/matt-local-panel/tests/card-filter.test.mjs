import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveCardFilterView, folderGroupKey } from '../card-filter.mjs';

function parent(id, kind, status, childIds, labels = [], overrides = {}) {
  const featureName = overrides.featureName ?? id;
  return {
    id,
    kind,
    status,
    title: `${id} title`,
    typeLabel: kind === 'spec' ? '规格' : kind === 'map' ? '探索地图' : kind,
    childIds,
    labels,
    featureName,
    relativePath: `.scratch/${featureName}/${kind === 'map' ? 'map' : 'spec'}.md`,
    updatedAt: 1,
    ...overrides,
  };
}

function groupSummary(view) {
  return view.groups.map((group) => ({
    key: group.key,
    featureName: group.featureName,
    parents: group.parents.map(({ parent: item, matched }) => ({ id: item.id, matched })),
    childIds: group.children.map(({ id }) => id),
  }));
}

function ticket(id, ticketType, status, parentId = null, labels = [], overrides = {}) {
  const number = /(\d+)$/.exec(id)?.[1];
  return {
    id,
    kind: 'ticket',
    ticketType,
    status,
    parentId,
    labels,
    ticketNumber: number ? number.padStart(2, '0') : undefined,
    relativePath: `.scratch/${parentId || 'demo'}/issues/${number || id}-${id}.md`,
    updatedAt: 1,
    ...overrides,
  };
}

test('groups and children follow independent parent and child sorts inside a filtered view', () => {
  // 父级时间由票 34 取自身与子票最大值，因此这里按「父级 = 其子票最新」构造，与真实快照一致。
  const older = parent('zeta', 'spec', 'open', ['t10', 't2'], [], { updatedAt: 500 });
  const newer = parent('alpha', 'spec', 'open', ['t3'], [], { updatedAt: 900 });
  const tickets = [
    ticket('t10', 'task', 'open', 'zeta', [], { updatedAt: 300 }),
    ticket('t2', 'task', 'open', 'zeta', [], { updatedAt: 500 }),
    ticket('t3', 'task', 'open', 'alpha', [], { updatedAt: 900 }),
    ticket('u10', 'task', 'open', null, [], { updatedAt: 200 }),
    ticket('u2', 'task', 'open', null, [], { updatedAt: 700 }),
  ];
  const snapshot = { parents: [older, newer], tickets, unowned: tickets.slice(3) };

  // 默认：父票按更新倒序，组内子票与归属不明确区按编号正序。
  const plain = deriveCardFilterView(snapshot, { status: 'all' });
  assert.deepEqual(plain.groups.map(({ featureName, children }) => [featureName, children.map(({ id }) => id)]), [
    ['alpha', ['t3']],
    ['zeta', ['t2', 't10']],
  ]);
  assert.deepEqual(plain.unowned.map(({ id }) => id), ['u2', 'u10']);

  // 只改父票为正序：分组翻面，子票与归属不明确区保持默认编号正序。
  const parentAsc = deriveCardFilterView(snapshot, {
    status: 'all',
    sort: { parent: { direction: 'asc' }, child: { by: 'number', direction: 'asc' } },
  });
  assert.deepEqual(parentAsc.groups.map(({ featureName, children }) => [featureName, children.map(({ id }) => id)]), [
    ['zeta', ['t2', 't10']],
    ['alpha', ['t3']],
  ]);
  assert.deepEqual(parentAsc.unowned.map(({ id }) => id), ['u2', 'u10']);

  // 子票 4 种组合（更新/票号 × 倒序/正序）互不影响父票分组顺序。
  const childCases = [
    [{ by: 'updated', direction: 'desc' }, ['t2', 't10'], ['u2', 'u10']],
    [{ by: 'updated', direction: 'asc' }, ['t10', 't2'], ['u10', 'u2']],
    [{ by: 'number', direction: 'asc' }, ['t2', 't10'], ['u2', 'u10']],
    [{ by: 'number', direction: 'desc' }, ['t10', 't2'], ['u10', 'u2']],
  ];
  for (const [childSort, expectedZetaChildren, expectedUnowned] of childCases) {
    const view = deriveCardFilterView(snapshot, {
      status: 'all',
      sort: { parent: { direction: 'desc' }, child: childSort },
    });
    assert.deepEqual(view.groups.map(({ featureName }) => featureName), ['alpha', 'zeta']);
    assert.deepEqual(view.groups[1].children.map(({ id }) => id), expectedZetaChildren);
    assert.deepEqual(view.unowned.map(({ id }) => id), expectedUnowned);
    assert.equal(view.visibleCount, plain.visibleCount);
    assert.equal(view.totalCount, plain.totalCount);
    assert.deepEqual(view.typeOptions.map(({ value }) => value), plain.typeOptions.map(({ value }) => value));
  }
});

test('an unrecognized sort falls back to parent newest-first and child ascending by ticket number', () => {
  const a = parent('alpha', 'spec', 'open', ['t1', 't2'], [], { updatedAt: 100 });
  const b = parent('beta', 'spec', 'open', ['t3'], [], { updatedAt: 500 });
  const tickets = [
    ticket('t1', 'task', 'open', 'alpha', [], { updatedAt: 100 }),
    ticket('t2', 'task', 'open', 'alpha', [], { updatedAt: 50 }),
    ticket('t3', 'task', 'open', 'beta', [], { updatedAt: 500 }),
  ];
  const view = deriveCardFilterView({ parents: [a, b], tickets, unowned: [] }, {
    status: 'all',
    sort: { parent: { by: 'number', direction: 'nope' }, child: { by: 'nope', direction: 'nope' } },
  });
  assert.deepEqual(view.groups.map(({ featureName, children }) => [featureName, children.map(({ id }) => id)]), [
    ['beta', ['t3']],
    ['alpha', ['t1', 't2']],
  ]);
});

test('unfinished view filters terminal cards by type and keeps context parent for matching children', () => {
  const spec = parent('spec', 'spec', 'open', ['task-done', 'task-open']);
  const map = parent('map', 'map', 'closed', ['decision-done', 'decision-open']);
  const tickets = [
    ticket('task-done', 'task', 'done', spec.id),
    ticket('task-open', 'task', 'in-progress', spec.id),
    ticket('decision-done', 'research', 'resolved', map.id),
    ticket('decision-open', 'research', 'claimed', map.id),
    ticket('wontfix', 'task', 'wontfix'),
    ticket('unknown', 'task', 'unrecognized'),
  ];

  const view = deriveCardFilterView({
    parents: [spec, map],
    tickets,
    unowned: tickets.slice(-2),
  });

  assert.deepEqual(groupSummary(view), [
    { key: 'feature:map', featureName: 'map', parents: [{ id: 'map', matched: false }], childIds: ['decision-open'] },
    { key: 'feature:spec', featureName: 'spec', parents: [{ id: 'spec', matched: true }], childIds: ['task-open'] },
  ]);
  assert.deepEqual(view.unowned.map(({ id }) => id), ['unknown']);
  assert.equal(view.visibleCount, 5);
  assert.equal(view.totalCount, 8);
});

test('ended view keeps every terminal status and leaves non-terminal tickets unfinished', () => {
  const spec = parent('spec', 'spec', 'open', ['task-done', 'task-open']);
  const map = parent('map', 'map', 'closed', ['decision-resolved', 'decision-wontfix']);
  const closedSpec = parent('spec-closed', 'spec', 'closed', []);
  const doneMap = parent('map-done', 'map', 'done', []);
  const tickets = [
    ticket('task-done', 'task', 'done', spec.id),
    ticket('task-open', 'task', 'ready-for-agent', spec.id),
    ticket('decision-resolved', 'research', 'resolved', map.id),
    ticket('decision-wontfix', 'grilling', 'wontfix', map.id),
    ticket('task-claimed', 'task', 'claimed', spec.id),
    ticket('unknown', 'task', 'unrecognized'),
  ];
  const snapshot = {
    parents: [spec, map, closedSpec, doneMap],
    tickets,
    unowned: tickets.slice(-1),
  };

  const ended = deriveCardFilterView(snapshot, { status: 'ended' });
  assert.deepEqual(groupSummary(ended), [
    { key: 'feature:map', featureName: 'map', parents: [{ id: 'map', matched: true }], childIds: ['decision-resolved', 'decision-wontfix'] },
    { key: 'feature:map-done', featureName: 'map-done', parents: [{ id: 'map-done', matched: true }], childIds: [] },
    { key: 'feature:spec', featureName: 'spec', parents: [{ id: 'spec', matched: false }], childIds: ['task-done'] },
    { key: 'feature:spec-closed', featureName: 'spec-closed', parents: [{ id: 'spec-closed', matched: true }], childIds: [] },
  ]);
  assert.deepEqual(ended.unowned, []);
  assert.equal(ended.visibleCount, 7);

  const unfinished = deriveCardFilterView(snapshot, { status: 'unfinished' });
  assert.deepEqual(groupSummary(unfinished), [
    { key: 'feature:spec', featureName: 'spec', parents: [{ id: 'spec', matched: true }], childIds: ['task-open'] },
  ]);
  assert.deepEqual(unfinished.unowned.map(({ id }) => id), ['unknown']);

  const all = deriveCardFilterView(snapshot, { status: 'all' });
  assert.equal(all.visibleCount, all.totalCount);
});

test('an empty filtered view keeps the underlying total for a filter-specific empty state', () => {
  const view = deriveCardFilterView({
    parents: [parent('spec', 'spec', 'open', [])],
    tickets: [],
    unowned: [],
  }, { status: 'ended' });

  assert.deepEqual(view.groups, []);
  assert.equal(view.visibleCount, 0);
  assert.equal(view.totalCount, 1);
});

test('type and label facets OR within each group and AND across groups', () => {
  const spec = parent('spec', 'spec', 'open', ['task'], ['enhancement']);
  const map = parent('map', 'map', 'closed', [], ['bug']);
  const task = ticket('task', 'task', 'done', spec.id, ['bug']);
  const research = ticket('research', 'research', 'claimed', null, ['enhancement']);

  const view = deriveCardFilterView({
    parents: [spec, map],
    tickets: [task, research],
    unowned: [research],
  }, {
    status: 'all',
    types: ['spec', 'ticket:task'],
    labels: ['enhancement', 'bug'],
  });

  assert.deepEqual(groupSummary(view), [
    { key: 'feature:spec', featureName: 'spec', parents: [{ id: 'spec', matched: true }], childIds: ['task'] },
  ]);
  assert.deepEqual(view.unowned, []);
  assert.equal(view.visibleCount, 2);
  assert.equal(view.totalCount, 4);
  assert.deepEqual(view.typeOptions, [
    { value: 'spec', label: '规格' },
    { value: 'map', label: '探索地图' },
    { value: 'ticket:task', label: '实施票' },
    { value: 'ticket:research', label: '调研票' },
  ]);
  assert.deepEqual(new Set(view.labelOptions), new Set(['bug', 'enhancement']));
});

test('filter labels fall back to the same short names for unknown or unselected values', () => {
  const spec = parent('spec', 'spec', 'open', []);
  const unknown = ticket('unknown', 'spike', 'open', spec.id);
  const view = deriveCardFilterView({ parents: [spec], tickets: [unknown] }, {
    status: 'all',
    types: ['ticket:spike', 'kind:virtual-parent', 'ticket:research'],
  });
  assert.deepEqual(view.typeOptions, [
    { value: 'spec', label: '规格' },
    { value: 'ticket:spike', label: '未分类票据' },
    { value: 'kind:virtual-parent', label: '未分类票据' },
    { value: 'ticket:research', label: '调研票' },
  ]);
});

test('blocked view includes only matching blocked tickets and their direct unfinished blockers with implementation tier first', () => {
  const spec = parent('spec', 'spec', 'open', ['target', 'blocker', 'completed', 'transitive', 'claimed']);
  const target = ticket('target', 'task', 'in-progress', spec.id, ['bug'], {
    featureName: 'demo',
    ticketNumber: '3',
    blocked: true,
    blockedBy: [1, 2, 1],
  });
  const blocker = ticket('blocker', 'research', 'claimed', spec.id, ['ops'], {
    featureName: 'demo',
    ticketNumber: '01',
    blocked: true,
    blockedBy: [4],
  });
  const completed = ticket('completed', 'task', 'done', spec.id, ['ops'], {
    featureName: 'demo',
    ticketNumber: '2',
  });
  const transitive = ticket('transitive', 'task', 'in-progress', spec.id, ['ops'], {
    featureName: 'demo',
    ticketNumber: '4',
  });
  const claimed = ticket('claimed', 'task', 'claimed', spec.id, ['bug'], {
    featureName: 'demo',
    ticketNumber: '5',
    assignee: 'alice',
  });
  const otherFeature = ticket('other-feature', 'task', 'in-progress', null, ['ops'], {
    featureName: 'other',
    ticketNumber: '1',
  });

  const view = deriveCardFilterView({
    parents: [spec],
    tickets: [target, blocker, completed, transitive, claimed, otherFeature],
    unowned: [otherFeature],
  }, {
    status: 'blocked',
    types: ['ticket:task'],
    labels: ['bug'],
  });

  // 实施票（target: task）优先于决策票（blocker: research），且 spec 作为命中子票的上下文父卡保留。
  assert.deepEqual(groupSummary(view), [
    { key: 'feature:spec', featureName: 'spec', parents: [{ id: 'spec', matched: false }], childIds: ['target', 'blocker'] },
  ]);
  assert.deepEqual(view.unowned, []);
  assert.equal(view.visibleCount, 3);
});

test('coexisting spec and map in the same feature folder put map above spec and tasks before decisions', () => {
  const mapParent = parent('parent:.scratch/deploy/map.md', 'map', 'open', ['r1', 'p3'], [], {
    featureName: 'deploy',
    updatedAt: 200,
  });
  const specParent = parent('parent:.scratch/deploy/spec.md', 'spec', 'open', ['t2', 't10'], [], {
    featureName: 'deploy',
    updatedAt: 100,
  });
  const virtualParent = parent('virtual:deploy', 'virtual-parent', '不适用', ['u4'], [], {
    featureName: 'deploy',
    virtual: true,
    relativePath: '.scratch/deploy',
    updatedAt: 50,
  });
  const otherSpec = parent('parent:.scratch/other/spec.md', 'spec', 'open', [], [], {
    featureName: 'other',
    updatedAt: 400,
  });
  const tickets = [
    ticket('r1', 'research', 'open', mapParent.id, [], { featureName: 'deploy', ticketNumber: '01', updatedAt: 600 }),
    ticket('t2', 'task', 'open', specParent.id, [], { featureName: 'deploy', ticketNumber: '02', updatedAt: 150 }),
    ticket('p3', 'prototype', 'open', mapParent.id, [], { featureName: 'deploy', ticketNumber: '03', updatedAt: 300 }),
    ticket('t10', 'task', 'open', specParent.id, [], { featureName: 'deploy', ticketNumber: '10', updatedAt: 250 }),
    ticket('u4', 'research', 'open', virtualParent.id, [], { featureName: 'deploy', ticketNumber: '04', updatedAt: 50 }),
  ];

  const view = deriveCardFilterView({
    parents: [mapParent, specParent, virtualParent, otherSpec],
    tickets,
    unowned: [],
  }, { status: 'all' });

  assert.equal(folderGroupKey(specParent), 'feature:deploy');
  assert.equal(folderGroupKey(mapParent), 'feature:deploy');
  assert.equal(folderGroupKey(virtualParent), 'virtual:deploy');

  // deploy 大框最大 updatedAt 来自 r1 (600)，排在 other (400) 与独立虚拟父级 (50) 之前。
  assert.deepEqual(view.groups.map((g) => g.key), ['feature:deploy', 'feature:other', 'virtual:deploy']);

  const deployGroup = view.groups[0];
  assert.equal(deployGroup.updatedAt, 600);
  assert.deepEqual(deployGroup.parents.map(({ parent: p }) => p.kind), ['map', 'spec']);
  assert.deepEqual(deployGroup.childTiers.map(({ key, children }) => [key, children.map(({ id }) => id)]), [
    ['implementation', ['t2', 't10']],
    ['decision', ['r1', 'p3']],
  ]);
  assert.deepEqual(deployGroup.children.map(({ id }) => id), ['t2', 't10', 'r1', 'p3']);
});

test('filtering a dual-parent folder keeps only matched parents and the actual parentId of matched children', () => {
  const specParent = parent('parent:.scratch/deploy/spec.md', 'spec', 'open', ['t1'], ['spec-only'], {
    featureName: 'deploy',
    title: '部署规格',
  });
  const mapParent = parent('parent:.scratch/deploy/map.md', 'map', 'open', ['r2'], ['map-only'], {
    featureName: 'deploy',
    title: '部署探索地图',
  });
  const t1 = ticket('t1', 'task', 'open', specParent.id, ['impl'], { featureName: 'deploy', ticketNumber: '01', title: '实施任务' });
  const r2 = ticket('r2', 'research', 'open', mapParent.id, ['explore'], { featureName: 'deploy', ticketNumber: '02', title: '技术调研' });
  const snapshot = { parents: [specParent, mapParent], tickets: [t1, r2], unowned: [] };

  // 仅命中 spec 下的实施票 -> 只保留 spec 作为上下文父卡，不误展示 map。
  const onlyTask = deriveCardFilterView(snapshot, { status: 'all', text: '实施任务' });
  assert.deepEqual(groupSummary(onlyTask), [
    { key: 'feature:deploy', featureName: 'deploy', parents: [{ id: specParent.id, matched: false }], childIds: ['t1'] },
  ]);

  // 仅命中 map 下的调研票 -> 只保留 map 作为上下文父卡，不误展示 spec。
  const onlyResearch = deriveCardFilterView(snapshot, { status: 'all', text: '技术调研' });
  assert.deepEqual(groupSummary(onlyResearch), [
    { key: 'feature:deploy', featureName: 'deploy', parents: [{ id: mapParent.id, matched: false }], childIds: ['r2'] },
  ]);

  // 仅命中 map 父卡本身 -> 只展示 map，不误展示 spec。
  const onlyMapParent = deriveCardFilterView(snapshot, { status: 'all', labels: ['map-only'] });
  assert.deepEqual(groupSummary(onlyMapParent), [
    { key: 'feature:deploy', featureName: 'deploy', parents: [{ id: mapParent.id, matched: true }], childIds: [] },
  ]);
});
