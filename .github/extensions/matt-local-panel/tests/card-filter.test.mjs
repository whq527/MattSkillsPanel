import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveCardFilterView } from '../card-filter.mjs';

function parent(id, kind, status, childIds) {
  return { id, kind, status, title: `${id} title`, typeLabel: kind, childIds };
}

function ticket(id, ticketType, status, parentId = null) {
  return { id, kind: 'ticket', ticketType, status, parentId };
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

  const ended = deriveCardFilterView(snapshot, 'ended');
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

  const all = deriveCardFilterView(snapshot, 'all');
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
  }, 'ended');

  assert.deepEqual(view.groups, []);
  assert.equal(view.visibleCount, 0);
  assert.equal(view.totalCount, 1);
});
