import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveCardFilterView } from '../card-filter.mjs';

function parent(id, kind, status, childIds, labels = [], overrides = {}) {
  return { id, kind, status, title: `${id} title`, typeLabel: kind, childIds, labels, ...overrides };
}

function ticket(id, ticketType, status, parentId = null, labels = [], overrides = {}) {
  return { id, kind: 'ticket', ticketType, status, parentId, labels, ...overrides };
}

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
    { id: 'spec', showParent: true, childIds: ['task-open'] },
    { id: 'map', showParent: false, childIds: ['decision-open'] },
  ]);
  assert.deepEqual(view.unowned.map(({ id }) => id), ['unknown']);
  assert.equal(view.visibleCount, 4);
  assert.equal(view.totalCount, 8);
});

test('done specs and maps appear in ended view instead of unfinished', () => {
  const spec = parent('spec-done', 'spec', 'done', []);
  const map = parent('map-done', 'map', 'done', []);
  const snapshot = { parents: [spec, map], tickets: [], unowned: [] };

  const unfinished = deriveCardFilterView(snapshot, { status: 'unfinished' });
  assert.deepEqual(unfinished.groups, []);

  const ended = deriveCardFilterView(snapshot, { status: 'ended' });
  assert.deepEqual(ended.groups.map(({ parent: item, showParent }) => [item.id, showParent]), [
    ['spec-done', true],
    ['map-done', true],
  ]);
});

test('ended view uses type-specific terminal states while all view retains every card', () => {
  const spec = parent('spec', 'spec', 'open', ['task-done', 'task-closed']);
  const map = parent('map', 'map', 'closed', ['decision-resolved', 'decision-done']);
  const tickets = [
    ticket('task-done', 'task', 'done', spec.id),
    ticket('task-closed', 'task', 'closed', spec.id),
    ticket('decision-resolved', 'research', 'resolved', map.id),
    ticket('decision-done', 'research', 'done', map.id),
    ticket('wontfix', 'task', 'wontfix'),
    ticket('unknown', 'task', 'unrecognized'),
  ];
  const snapshot = {
    parents: [spec, map],
    tickets,
    unowned: tickets.slice(-2),
  };

  const ended = deriveCardFilterView(snapshot, { status: 'ended' });
  assert.deepEqual(ended.groups.map(({ parent: item, showParent, children }) => ({
    id: item.id,
    showParent,
    childIds: children.map(({ id }) => id),
  })), [
    { id: 'spec', showParent: false, childIds: ['task-done'] },
    { id: 'map', showParent: true, childIds: ['decision-resolved'] },
  ]);
  assert.deepEqual(ended.unowned.map(({ id }) => id), ['wontfix']);
  assert.equal(ended.visibleCount, 4);

  const all = deriveCardFilterView(snapshot, { status: 'all' });
  assert.deepEqual(all.groups.map(({ showParent, children }) => [
    showParent,
    children.length,
  ]), [[true, 2], [true, 2]]);
  assert.equal(all.unowned.length, 2);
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

  assert.deepEqual(view.groups.map(({ parent: item, showParent, children }) => ({
    id: item.id,
    showParent,
    childIds: children.map(({ id }) => id),
  })), [
    { id: 'spec', showParent: false, childIds: ['target', 'blocker'] },
  ]);
  assert.deepEqual(view.unowned, []);
  assert.equal(view.visibleCount, 2);
});
