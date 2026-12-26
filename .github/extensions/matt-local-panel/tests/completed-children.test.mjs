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

const sectionSummary = (group) => (group.completedSections || []).map((section) => ({
  parentId: section.parentId,
  count: section.count,
  children: section.children.map(({ id }) => id),
  tiers: section.childTiers.map((tier) => [tier.key, tier.children.map(({ id }) => id)]),
}));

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

test('unfinished view exposes matching completed children per shown parent without changing the original view', () => {
  const { spec, map, snapshot } = fixture();
  const view = deriveCardFilterView(snapshot, { status: 'unfinished' });
  const byKey = new Map(view.groups.map((group) => [group.key, group]));
  const deploy = byKey.get('feature:deploy');

  assert.ok(deploy, '部署目录可见');
  assert.deepEqual(deploy.parents.map(({ parent: item }) => item.id), [map.id, spec.id]);
  assert.deepEqual(deploy.children.map(({ id }) => id), ['t1']);
  assert.deepEqual(sectionSummary(deploy), [
    {
      parentId: map.id,
      count: 2,
      children: ['t4', 'r2'],
      tiers: [['implementation', ['t4']], ['decision', ['r2']]],
    },
    {
      parentId: spec.id,
      count: 4,
      children: ['t2', 't3', 't5', 'r1'],
      tiers: [['implementation', ['t2', 't3', 't5']], ['decision', ['r1']]],
    },
  ]);
  // Completed children are candidates only: the original counts and visible child list stay put.
  assert.equal(view.visibleCount, 3);
  assert.equal(view.totalCount, 9);
  assert.equal(view.unowned.length, 0);
});

test('completed child matching keeps applying text, type and label filters and disappears on zero matches', () => {
  const { map, spec, snapshot } = fixture();
  const deployOf = (filters) => deriveCardFilterView(snapshot, { status: 'unfinished', ...filters })
    .groups.find((group) => group.key === 'feature:deploy');

  const bothDone = deployOf({ types: ['ticket:task'] });
  assert.deepEqual(bothDone.children.map(({ id }) => id), ['t1']);
  assert.deepEqual(sectionSummary(bothDone).find((s) => s.parentId === spec.id), {
    parentId: spec.id,
    count: 3,
    children: ['t2', 't3', 't5'],
    tiers: [['implementation', ['t2', 't3', 't5']]],
  });

  const labeled = deployOf({ labels: ['bug'] });
  assert.deepEqual(sectionSummary(labeled).find((s) => s.parentId === spec.id).children, ['t2']);
  assert.deepEqual(sectionSummary(labeled).find((s) => s.parentId === spec.id).count, 1);

  const searched = deployOf({ text: '专项' });
  assert.deepEqual(searched.children.map(({ id }) => id), ['t1']);
  assert.deepEqual(sectionSummary(searched).find((s) => s.parentId === spec.id).children, ['t2']);
  assert.equal(sectionSummary(searched).find((s) => s.parentId === spec.id).count, 1);

  // The parent and its unfinished child remain visible, but no completed child matches "ui" under spec.
  const zeroMatch = deployOf({ labels: ['ui'] });
  assert.deepEqual(zeroMatch.children.map(({ id }) => id), ['t1']);
  assert.deepEqual(zeroMatch.parents.map(({ parent: item }) => item.id), [map.id, spec.id]);
  assert.deepEqual(sectionSummary(zeroMatch).find((s) => s.parentId === spec.id), undefined);
  assert.deepEqual(sectionSummary(zeroMatch).find((s) => s.parentId === map.id).children, ['r2']);
});

test('only the unfinished mode derives completed child sections', () => {
  const { snapshot } = fixture();
  for (const status of ['all', 'ended', 'blocked']) {
    const view = deriveCardFilterView(snapshot, { status });
    if (status !== 'blocked') assert.ok(view.groups.length > 0, status);
    assert.ok(view.groups.every((group) => group.completedSections.length === 0), status);
  }
  const all = deriveCardFilterView(snapshot, { status: 'all' });
  assert.equal(all.visibleCount, all.totalCount);
  assert.ok(all.groups.flatMap((group) => group.children).some((item) => item.status === 'done'));
});

test('completed children stay with the parent that owns them in a dual-parent folder', () => {
  const spec = parent('spec', 'spec', 'open', ['t1', 't2'], ['ui']);
  const map = parent('map', 'map', 'open', ['r1', 'r2'], ['ui']);
  const tickets = [
    ticket('t1', 'task', 'in-progress', spec.id, ['bug']),
    ticket('t2', 'task', 'done', spec.id, ['bug']),
    ticket('r1', 'research', 'claimed', map.id, ['bug']),
    ticket('r2', 'research', 'resolved', map.id, ['bug']),
  ];
  const snapshot = { parents: [spec, map], tickets, unowned: [] };
  const view = deriveCardFilterView(snapshot, { status: 'unfinished' });
  const deploy = view.groups.find((group) => group.key === 'feature:deploy');
  assert.deepEqual(
    (deploy.completedSections || []).map((section) => [section.parentId, section.children.map(({ id }) => id)]),
    [[map.id, ['r2']], [spec.id, ['t2']]],
  );
});

test('completed sections follow the current child sort inside each tier', () => {
  const { spec, snapshot } = fixture();
  const view = deriveCardFilterView(snapshot, {
    status: 'unfinished',
    sort: { child: { by: 'number', direction: 'desc' } },
  });
  const deploy = view.groups.find((group) => group.key === 'feature:deploy');
  const specSection = deploy.completedSections.find((section) => section.parentId === spec.id);
  assert.deepEqual(specSection.children.map(({ id }) => id), ['t5', 't3', 't2', 'r1']);
  assert.deepEqual(specSection.childTiers.map((tier) => [tier.key, tier.children.map(({ id }) => id)]), [
    ['implementation', ['t5', 't3', 't2']],
    ['decision', ['r1']],
  ]);
});

test('only expanded, uncollapsed completed sections are counted as extra displayed cards', () => {
  const { spec, map, snapshot } = fixture();
  const view = deriveCardFilterView(snapshot, { status: 'unfinished' });
  const expanded = new Set([spec.id, map.id]);

  assert.deepEqual(extraCompletedCardIds(view), []);
  assert.deepEqual(
    extraCompletedCardIds(view, { expandedCompleted: expanded }),
    ['t4', 'r2', 't2', 't3', 't5', 'r1'],
  );
  assert.deepEqual(
    extraCompletedCardIds(view, {
      expandedCompleted: new Set([spec.id]),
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
  const { spec, snapshot } = fixture();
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
