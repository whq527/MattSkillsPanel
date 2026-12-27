import assert from 'node:assert/strict';
import test from 'node:test';
import {
  anyParentExpanded,
  deriveCardFilterView,
  extraCompletedCardIds,
  filterCandidateIds,
} from '../card-filter.mjs';

function parent(id, kind, status, childIds, labels = [], overrides = {}) {
  const featureName = overrides.featureName ?? 'deploy';
  return {
    id,
    kind,
    status,
    title: `${id} title`,
    childIds,
    labels,
    featureName,
    relativePath: `.scratch/${featureName}/${kind === 'map' ? 'map' : 'spec'}.md`,
    updatedAt: 1,
    ...overrides,
  };
}

function ticket(id, ticketType, status, parentId, labels = [], overrides = {}) {
  const number = /(\d+)$/.exec(id)?.[1];
  return {
    id,
    kind: 'ticket',
    ticketType,
    status,
    parentId,
    labels,
    ticketNumber: number ? number.padStart(2, '0') : undefined,
    featureName: 'deploy',
    relativePath: `.scratch/deploy/issues/${number || id}-${id}.md`,
    updatedAt: 1,
    ...overrides,
  };
}

function fixture() {
  const spec = parent('spec', 'spec', 'open', ['t1', 't2', 't3', 'r1', 't5'], ['bug', 'ui'], {
    title: '部署规格',
    updatedAt: 100,
  });
  const map = parent('map', 'map', 'open', ['t4', 'r2'], ['ui'], {
    title: '部署地图',
    updatedAt: 200,
  });
  const tickets = [
    ticket('t1', 'task', 'in-progress', spec.id, ['bug', 'ui'], { title: '专项实施', updatedAt: 1 }),
    ticket('t2', 'task', 'done', spec.id, ['bug'], { title: '专项收尾', updatedAt: 2 }),
    ticket('r1', 'research', 'resolved', spec.id, ['ops'], { title: '调研收尾', updatedAt: 3 }),
    ticket('t3', 'task', 'wontfix', spec.id, ['ops'], { title: '其他任务', updatedAt: 4 }),
    ticket('t5', 'task', 'closed', spec.id, [], { title: '第五张完成', updatedAt: 5 }),
    ticket('t4', 'task', 'done', map.id, ['bug'], { title: '地图完成票', updatedAt: 6 }),
    ticket('r2', 'research', 'resolved', map.id, ['ui'], { title: '地图调研完成', updatedAt: 7 }),
  ];
  const snapshot = { parents: [spec, map], tickets, unowned: [] };
  return { spec, map, snapshot };
}

test('one folder merges both parents’ completed children in tier and ticket order', () => {
  const { spec, map, snapshot } = fixture();
  map.status = 'closed';
  map.childIds.push('t2');
  const view = deriveCardFilterView(snapshot, { status: 'unfinished' });
  const [group] = view.groups;
  assert.deepEqual(group.children.map(child => child.id), ['t1']);
  assert.equal(view.visibleCount, 3);
  assert.equal(view.totalCount, 9);
  assert.deepEqual(group.completedChildren.map(child => [child.id, child.parentId]), [
    ['t2', spec.id], ['t3', spec.id], ['t4', map.id], ['t5', spec.id], ['r1', spec.id], ['r2', map.id],
  ]);
  const desc = deriveCardFilterView(snapshot, {
    status: 'unfinished', sort: { child: { by: 'number', direction: 'desc' } },
  });
  assert.deepEqual(extraCompletedCardIds(desc, { expandedCompleted: new Set(['feature:deploy']) }),
    ['t5', 't4', 't3', 't2', 'r2', 'r1']);
});

test('completed matches retain just their owning context even under a closed parent', () => {
  const { snapshot, map, spec } = fixture();
  map.status = 'closed';
  const view = filters => deriveCardFilterView(snapshot, { status: 'unfinished', ...filters });
  const ids = filters => extraCompletedCardIds(view(filters), { expandedCompleted: new Set(['feature:deploy']) });
  assert.deepEqual(ids({ types: ['ticket:task'] }), ['t2', 't3', 't4', 't5']);
  assert.deepEqual(ids({ labels: ['bug'] }), ['t2', 't4']);
  assert.deepEqual(ids({ text: '专项实施' }), []);
  assert.deepEqual(ids({ text: '02' }), ['t2', 'r2']);
  const filters = { text: '地图调研', types: ['ticket:research'], labels: ['ui'] };
  assert.deepEqual(ids(filters), ['r2']);
  assert.deepEqual(view(filters).groups[0].parents.map(({ parent, matched }) => [parent.id, matched]), [[map.id, false]]);
  assert.equal(view(filters).visibleCount, 1);
  assert.equal(view({ labels: ['no-such-label'] }).groups.length, 0);

  spec.status = 'closed';
  assert.deepEqual(ids(filters), ['r2'], '未结束子票仍使目录符合条件');
  snapshot.tickets[0].status = 'done';
  assert.deepEqual(view(filters).groups, [], '全目录结束后历史命中不再带出目录');
  map.status = 'open';
  assert.deepEqual(ids({ text: '专项收尾' }), ['t2']);
  assert.deepEqual(ids({}), ['t1', 't2', 't3', 't4', 't5', 'r1', 'r2']);
});

test('only the unfinished mode derives completed child sections', () => {
  const { snapshot } = fixture();
  for (const status of ['all', 'ended', 'blocked']) {
    const view = deriveCardFilterView(snapshot, { status });
    if (status !== 'blocked') assert.ok(view.groups.length > 0, status);
    assert.ok(view.groups.every((group) => group.completedChildren.length === 0), status);
  }
  const all = deriveCardFilterView(snapshot, { status: 'all' });
  assert.equal(all.visibleCount, all.totalCount);
  assert.ok(all.groups.flatMap((group) => group.children).some((item) => item.status === 'done'));
});

test('only expanded, uncollapsed completed sections are counted as extra displayed cards', () => {
  const { snapshot } = fixture();
  const view = deriveCardFilterView(snapshot, { status: 'unfinished' });
  const expanded = new Set(['feature:deploy']);

  assert.deepEqual(extraCompletedCardIds(view), []);
  assert.deepEqual(
    extraCompletedCardIds(view, { expandedCompleted: expanded }),
    ['t2', 't3', 't4', 't5', 'r1', 'r2'],
  );
  assert.deepEqual(
    extraCompletedCardIds(view, {
      expandedCompleted: expanded,
      isCollapsed: (key) => key === 'feature:deploy',
    }),
    [],
    '折叠分组时已完成子票实际不在列表里',
  );
  assert.ok(anyParentExpanded(view, { expandedCompleted: expanded }));
  assert.equal(
    anyParentExpanded(view, { expandedCompleted: expanded, isCollapsed: (key) => key === 'feature:deploy' }),
    false,
  );
});

test('preview candidates include completed children but not cards excluded by the filters', () => {
  const { snapshot } = fixture();
  const view = deriveCardFilterView(snapshot, { status: 'unfinished' });
  const candidates = filterCandidateIds(view);
  for (const id of ['spec', 'map', 't1', 't2', 'r1', 't3', 't5', 't4', 'r2']) {
    assert.ok(candidates.includes(id), `${id} 仍属于当前筛选下的未完成视图候选`);
  }
  const filtered = deriveCardFilterView(snapshot, { status: 'unfinished', labels: ['ui'] });
  const filteredCandidates = filterCandidateIds(filtered);
  assert.ok(filteredCandidates.includes('t2') === false);
  assert.ok(filteredCandidates.includes('t4') === false);
  assert.ok(filteredCandidates.includes('r2'), '地图下 UI 标签的已完成子票仍匹配');
});
