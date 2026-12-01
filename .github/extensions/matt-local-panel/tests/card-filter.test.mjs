import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveCardFilterView } from '../card-filter.mjs';

function parent(id, kind, status, childIds, labels = [], overrides = {}) {
  const featureName = id;
  return {
    id,
    kind,
    status,
    title: `${id} title`,
    typeLabel: kind,
    childIds,
    labels,
    featureName,
    relativePath: `.scratch/${featureName}/spec.md`,
    updatedAt: 1,
    ...overrides,
  };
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
  assert.deepEqual(plain.groups.map(({ parent: item, children }) => [item.id, children.map(({ id }) => id)]), [
    ['alpha', ['t3']],
    ['zeta', ['t2', 't10']],
  ]);
  assert.deepEqual(plain.unowned.map(({ id }) => id), ['u2', 'u10']);

  // 只改父票为正序：分组翻面，子票与归属不明确区保持默认编号正序。
  const parentAsc = deriveCardFilterView(snapshot, {
    status: 'all',
    sort: { parent: { direction: 'asc' }, child: { by: 'number', direction: 'asc' } },
  });
  assert.deepEqual(parentAsc.groups.map(({ parent: item, children }) => [item.id, children.map(({ id }) => id)]), [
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
    assert.deepEqual(view.groups.map(({ parent: item }) => item.id), ['alpha', 'zeta']);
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
  assert.deepEqual(view.groups.map(({ parent: item, children }) => [item.id, children.map(({ id }) => id)]), [
    ['beta', ['t3']],
    ['alpha', ['t1', 't2']],
  ]);
});

test('unfinished view filters terminal cards by type and keeps unknown states and matching child groups', () => {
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

  assert.deepEqual(view.groups.map(({ parent: item, showParent, children }) => ({
    id: item.id,
    showParent,
    childIds: children.map(({ id }) => id),
  })), [
    { id: 'map', showParent: false, childIds: ['decision-open'] },
    { id: 'spec', showParent: true, childIds: ['task-open'] },
  ]);
  assert.deepEqual(view.unowned.map(({ id }) => id), ['unknown']);
  assert.equal(view.visibleCount, 4);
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
  assert.deepEqual(ended.groups.map(({ parent: item, showParent, children }) => ({
    id: item.id,
    showParent,
    childIds: children.map(({ id }) => id),
  })), [
    { id: 'map', showParent: true, childIds: ['decision-resolved', 'decision-wontfix'] },
    { id: 'map-done', showParent: true, childIds: [] },
    { id: 'spec', showParent: false, childIds: ['task-done'] },
    { id: 'spec-closed', showParent: true, childIds: [] },
  ]);
  assert.deepEqual(ended.unowned, []);
  assert.equal(ended.visibleCount, 6);

  const unfinished = deriveCardFilterView(snapshot, { status: 'unfinished' });
  assert.deepEqual(unfinished.groups.map(({ parent: item, showParent, children }) => ({
    id: item.id,
    showParent,
    childIds: children.map(({ id }) => id),
  })), [{ id: 'spec', showParent: true, childIds: ['task-open'] }]);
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

  assert.deepEqual(view.groups.map(({ parent: item, showParent, children }) => ({
    id: item.id,
    showParent,
    childIds: children.map(({ id }) => id),
  })), [
    { id: 'spec', showParent: true, childIds: ['task'] },
  ]);
  assert.deepEqual(view.unowned, []);
  assert.equal(view.visibleCount, 2);
  assert.equal(view.totalCount, 4);
  assert.deepEqual(view.typeOptions.map(({ value }) => value), [
    'spec', 'map', 'ticket:task', 'ticket:research',
  ]);
  assert.deepEqual(new Set(view.labelOptions), new Set(['bug', 'enhancement']));
});

test('blocked view includes only matching blocked tickets and their direct unfinished blockers', () => {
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

  // 默认「更新 · 倒序」；这几张票的 updatedAt 相同，于是按子票兜底顺序：先比数值票号再比路径。
  assert.deepEqual(view.groups.map(({ parent: item, showParent, children }) => ({
    id: item.id,
    showParent,
    childIds: children.map(({ id }) => id),
  })), [
    { id: 'spec', showParent: false, childIds: ['blocker', 'target'] },
  ]);
  assert.deepEqual(view.unowned, []);
  assert.equal(view.visibleCount, 2);
});
