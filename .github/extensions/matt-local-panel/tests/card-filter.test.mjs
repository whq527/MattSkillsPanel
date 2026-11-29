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

test('groups and children follow the requested sort inside a filtered view', () => {
  // 父级时间由票 34 取自身与子票最大值，因此这里按「父级 = 其子票最新」构造，与真实快照一致。
  const older = parent('zeta', 'spec', 'open', ['t1', 't2'], [], { updatedAt: 500 });
  const newer = parent('alpha', 'spec', 'open', ['t3'], [], { updatedAt: 900 });
  const tickets = [
    ticket('t1', 'task', 'open', 'zeta', [], { updatedAt: 300 }),
    ticket('t2', 'task', 'open', 'zeta', [], { updatedAt: 500 }),
    ticket('t3', 'task', 'open', 'alpha', [], { updatedAt: 900 }),
    ticket('u1', 'task', 'open', null, [], { updatedAt: 700 }),
    ticket('u2', 'task', 'open', null, [], { updatedAt: 200 }),
  ];
  const snapshot = { parents: [older, newer], tickets, unowned: tickets.slice(3) };

  const byUpdate = deriveCardFilterView(snapshot, { status: 'all', sort: { by: 'updated', direction: 'desc' } });
  assert.deepEqual(byUpdate.groups.map(({ parent: item, children }) => [item.id, children.map(({ id }) => id)]), [
    ['alpha', ['t3']],
    ['zeta', ['t2', 't1']],
  ]);
  assert.deepEqual(byUpdate.unowned.map(({ id }) => id), ['u1', 'u2']);

  const byNumber = deriveCardFilterView(snapshot, { status: 'all', sort: { by: 'number', direction: 'asc' } });
  assert.deepEqual(byNumber.groups.map(({ parent: item, children }) => [item.id, children.map(({ id }) => id)]), [
    ['alpha', ['t3']],
    ['zeta', ['t1', 't2']],
  ]);
  assert.deepEqual(byNumber.unowned.map(({ id }) => id), ['u1', 'u2']);

  // 按编号时父级按目录名（featureName）文本排：alpha 在 zeta 之前，与更新时间无关。
  const byNumberDesc = deriveCardFilterView(snapshot, { status: 'all', sort: { by: 'number', direction: 'desc' } });
  assert.deepEqual(byNumberDesc.groups.map(({ parent: item }) => item.id), ['zeta', 'alpha']);
  // 排序只改渲染顺序：可见集合与计数与默认口径逐项相同。
  const plain = deriveCardFilterView(snapshot, { status: 'all' });
  assert.equal(byNumber.visibleCount, plain.visibleCount);
  assert.equal(byNumber.totalCount, plain.totalCount);
  assert.deepEqual([...byNumber.typeOptions].map(({ value }) => value), [...plain.typeOptions].map(({ value }) => value));
});

test('an unrecognized sort falls back to newest update first', () => {
  const a = parent('alpha', 'spec', 'open', ['t1'], [], { updatedAt: 100 });
  const b = parent('beta', 'spec', 'open', ['t2'], [], { updatedAt: 500 });
  const tickets = [
    ticket('t1', 'task', 'open', 'alpha', [], { updatedAt: 100 }),
    ticket('t2', 'task', 'open', 'beta', [], { updatedAt: 500 }),
  ];
  const view = deriveCardFilterView({ parents: [a, b], tickets, unowned: [] }, { status: 'all', sort: { by: 'nope' } });
  assert.deepEqual(view.groups.map(({ parent: item }) => item.id), ['beta', 'alpha']);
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
