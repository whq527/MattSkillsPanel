import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CARD_SORT_BY_OPTIONS,
  CARD_SORT_DIRECTION_OPTIONS,
  DEFAULT_CARD_SORT,
  DEFAULT_CHILD_SORT,
  DEFAULT_PARENT_SORT,
  cardSortOf,
  childSortOf,
  orderChildren,
  orderGroups,
  parentSortOf,
  sortNote,
  updateCardSort,
} from '../group-order.mjs';

const parent = (id, featureName, updatedAt, extra = {}) => ({
  id,
  kind: 'spec',
  featureName,
  relativePath: `.scratch/${featureName}/spec.md`,
  updatedAt,
  ...extra,
});
const ticket = (id, number, updatedAt, featureName = 'demo', extra = {}) => ({
  id,
  kind: 'ticket',
  featureName,
  ticketNumber: number,
  relativePath: `.scratch/${featureName}/issues/${number}-${id}.md`,
  updatedAt,
  ...extra,
});

const ids = (items) => items.map(({ id }) => id);

test('the default sort orders parents newest-first and children ascending by ticket number', () => {
  assert.deepEqual(DEFAULT_PARENT_SORT, { direction: 'desc' });
  assert.deepEqual(DEFAULT_CHILD_SORT, { by: 'number', direction: 'asc' });
  assert.deepEqual(DEFAULT_CARD_SORT, {
    parent: { direction: 'desc' },
    child: { by: 'number', direction: 'asc' },
  });
  assert.deepEqual(cardSortOf(undefined), DEFAULT_CARD_SORT);
  assert.deepEqual(cardSortOf({}), DEFAULT_CARD_SORT);
  assert.deepEqual(parentSortOf({ direction: 'asc' }), { direction: 'asc' });
  assert.deepEqual(parentSortOf({ by: 'number', direction: 'sideways' }), { direction: 'desc' });
  assert.deepEqual(childSortOf({ by: 'updated', direction: 'desc' }), { by: 'updated', direction: 'desc' });
  assert.deepEqual(childSortOf({ by: 'title', direction: 'sideways' }), { by: 'number', direction: 'asc' });
  assert.deepEqual(childSortOf({ by: 'updated' }), { by: 'updated', direction: 'asc' });
  assert.deepEqual(
    cardSortOf({ parent: { direction: 'asc' }, child: { by: 'updated', direction: 'desc' } }),
    { parent: { direction: 'asc' }, child: { by: 'updated', direction: 'desc' } },
  );
});

test('updating one sort axis never disturbs the other axis', () => {
  const flippedParent = updateCardSort(DEFAULT_CARD_SORT, 'parent-direction', 'asc');
  assert.deepEqual(flippedParent, {
    parent: { direction: 'asc' },
    child: { by: 'number', direction: 'asc' },
  });

  const switchedChildBy = updateCardSort(flippedParent, 'child-by', 'updated');
  assert.deepEqual(switchedChildBy, {
    parent: { direction: 'asc' },
    child: { by: 'updated', direction: 'asc' },
  });

  const flippedChildDirection = updateCardSort(switchedChildBy, 'child-direction', 'desc');
  assert.deepEqual(flippedChildDirection, {
    parent: { direction: 'asc' },
    child: { by: 'updated', direction: 'desc' },
  });

  // 未知键或非法取值保持当前合法状态或回落默认值，不污染另一维。
  assert.deepEqual(updateCardSort(flippedChildDirection, 'unknown', 'asc'), flippedChildDirection);
  assert.deepEqual(updateCardSort(flippedChildDirection, 'parent-direction', 'bogus'), {
    parent: { direction: 'desc' },
    child: { by: 'updated', direction: 'desc' },
  });
});

test('parent sorting always orders by update time and puts missing times last in both directions', () => {
  const groups = [
    parent('b', 'beta', null),
    parent('a', 'alpha', 100),
    parent('c', 'gamma', 300),
    parent('d', 'delta', 200),
  ];
  assert.deepEqual(ids(orderGroups(groups)), ['c', 'd', 'a', 'b']);
  assert.deepEqual(ids(orderGroups(groups, { direction: 'asc' })), ['a', 'd', 'c', 'b']);
  // 即使调用方误传 by: 'number'，父票仍固定按更新时间排。
  assert.deepEqual(ids(orderGroups(groups, { by: 'number', direction: 'desc' })), ['c', 'd', 'a', 'b']);
  // 传入整份 cardSort 对象时读取其 parent 分支，不被 child 分支影响。
  assert.deepEqual(
    ids(orderGroups(groups, { parent: { direction: 'asc' }, child: { by: 'number', direction: 'desc' } })),
    ['a', 'd', 'c', 'b'],
  );
});

test('parent update sorting breaks ties by directory and path so repeated refreshes stay stable', () => {
  const groups = [
    parent('p-zeta', 'zeta', 100),
    parent('p-alpha', 'alpha', 100),
    parent('p-beta', 'beta', 100),
  ];
  const expected = ['p-alpha', 'p-beta', 'p-zeta'];
  for (let round = 0; round < 5; round += 1) {
    assert.deepEqual(ids(orderGroups([...groups].reverse(), { direction: 'desc' })), expected);
    assert.deepEqual(ids(orderGroups([...groups].reverse(), { direction: 'asc' })), expected);
  }
});

test('child update sorting puts missing times last in both directions', () => {
  const children = [
    ticket('t-none', '04', null),
    ticket('t-mid', '02', 200),
    ticket('t-new', '03', 300),
    ticket('t-old', '01', 100),
  ];
  assert.deepEqual(ids(orderChildren(children, { by: 'updated', direction: 'asc' })), ['t-old', 't-mid', 't-new', 't-none']);
  assert.deepEqual(ids(orderChildren(children, { by: 'updated', direction: 'desc' })), ['t-new', 't-mid', 't-old', 't-none']);
  // 传入整份 cardSort 对象时读取其 child 分支，不被 parent 分支影响。
  assert.deepEqual(
    ids(orderChildren(children, { parent: { direction: 'desc' }, child: { by: 'updated', direction: 'asc' } })),
    ['t-old', 't-mid', 't-new', 't-none'],
  );
});

test('child number sorting defaults to ascending and keeps missing ticket numbers last in both directions', () => {
  const children = [
    ticket('t-none', undefined, 900, 'demo', { relativePath: '.scratch/demo/issues/misc-b.md' }),
    ticket('t10', '10', 500),
    ticket('t2', '02', null),
    ticket('t1', '1', 100),
    ticket('t-none-a', undefined, 50, 'demo', { relativePath: '.scratch/demo/issues/misc-a.md' }),
  ];
  assert.deepEqual(
    ids(orderChildren(children)),
    ['t1', 't2', 't10', 't-none-a', 't-none'],
  );
  assert.deepEqual(
    ids(orderChildren(children, { by: 'number', direction: 'asc' })),
    ['t1', 't2', 't10', 't-none-a', 't-none'],
  );
  assert.deepEqual(
    ids(orderChildren(children, { by: 'number', direction: 'desc' })),
    ['t10', 't2', 't1', 't-none-a', 't-none'],
  );
});

test('repeated ticket numbers fall back to path instead of flipping on refresh or direction', () => {
  const twins = [
    ticket('dup-b', '03', 100, 'demo', { relativePath: '.scratch/demo/issues/03-b.md' }),
    ticket('dup-a', '03', 100, 'demo', { relativePath: '.scratch/demo/issues/03-a.md' }),
  ];
  assert.deepEqual(ids(orderChildren(twins, { by: 'number', direction: 'asc' })), ['dup-a', 'dup-b']);
  assert.deepEqual(ids(orderChildren([...twins].reverse(), { by: 'number', direction: 'asc' })), ['dup-a', 'dup-b']);
  assert.deepEqual(ids(orderChildren([...twins].reverse(), { by: 'number', direction: 'desc' })), ['dup-a', 'dup-b']);
});

test('the sort note summarizes parent and child sort selections separately', () => {
  assert.equal(sortNote(DEFAULT_CARD_SORT), '父票：按更新 · 倒序；子票：按编号 · 正序');
  assert.equal(
    sortNote({ parent: { direction: 'asc' }, child: { by: 'updated', direction: 'desc' } }),
    '父票：按更新 · 正序；子票：按更新 · 倒序',
  );
});

test('child number sorting never reads updatedAt, so duplicate numbers fall back to path', () => {
  const early = ticket('a-twin', '03', 900, 'demo', { relativePath: '.scratch/demo/issues/03-a.md' });
  const late = ticket('b-twin', '03', 100, 'demo', { relativePath: '.scratch/demo/issues/03-b.md' });
  assert.deepEqual(ids(orderChildren([late, early], { by: 'number', direction: 'asc' })), ['a-twin', 'b-twin']);
  assert.deepEqual(ids(orderChildren([late, early], { by: 'updated', direction: 'desc' })), ['a-twin', 'b-twin']);
  assert.deepEqual(ids(orderChildren([late, early], { by: 'updated', direction: 'asc' })), ['b-twin', 'a-twin']);
});

test('sort options come from one table so the panel cannot drift from the state', () => {
  assert.deepEqual(CARD_SORT_BY_OPTIONS.map(({ value }) => value), ['updated', 'number']);
  assert.deepEqual(CARD_SORT_DIRECTION_OPTIONS.map(({ value }) => value), ['desc', 'asc']);
  for (const option of [...CARD_SORT_BY_OPTIONS, ...CARD_SORT_DIRECTION_OPTIONS]) {
    assert.equal(typeof option.label, 'string');
    assert.ok(option.label.length > 0);
  }
});
