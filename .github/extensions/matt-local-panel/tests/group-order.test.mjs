import assert from 'node:assert/strict';
import test from 'node:test';
import { CARD_SORT_BY_OPTIONS, CARD_SORT_DIRECTION_OPTIONS, DEFAULT_CARD_SORT, cardSortOf, orderChildren, orderGroups, sortNote } from '../group-order.mjs';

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

test('the default sort is newest update first', () => {
  assert.deepEqual(DEFAULT_CARD_SORT, { by: 'updated', direction: 'desc' });
  assert.deepEqual(cardSortOf(undefined), DEFAULT_CARD_SORT);
  assert.deepEqual(cardSortOf({}), DEFAULT_CARD_SORT);
  assert.deepEqual(cardSortOf({ by: 'number', direction: 'asc' }), { by: 'number', direction: 'asc' });
  // 只认这两个维度的合法取值，其余一律回落到默认值。
  assert.deepEqual(cardSortOf({ by: 'title', direction: 'sideways' }), { by: 'updated', direction: 'desc' });
  assert.deepEqual(cardSortOf({ by: 'number' }), { by: 'number', direction: 'desc' });
});

test('update sorting puts the newest first and the missing time last in both directions', () => {
  const groups = [
    parent('b', 'beta', null),
    parent('a', 'alpha', 100),
    parent('c', 'gamma', 300),
    parent('d', 'delta', 200),
  ];
  assert.deepEqual(ids(orderGroups(groups, DEFAULT_CARD_SORT)), ['c', 'd', 'a', 'b']);
  assert.deepEqual(ids(orderGroups(groups, { by: 'updated', direction: 'asc' })), ['a', 'd', 'c', 'b']);
});

test('update sorting breaks ties by path so repeated refreshes stay stable', () => {
  const groups = [
    parent('p-zeta', 'zeta', 100),
    parent('p-alpha', 'alpha', 100),
    parent('p-beta', 'beta', 100),
  ];
  const expected = ['p-alpha', 'p-beta', 'p-zeta'];
  for (let round = 0; round < 5; round += 1) {
    assert.deepEqual(ids(orderGroups([...groups].reverse(), DEFAULT_CARD_SORT)), expected);
  }
});

test('number sorting orders children numerically and parents by directory name', () => {
  const children = [
    ticket('t10', '10', 500),
    ticket('t2', '02', null),
    ticket('t1', '1', 100),
  ];
  assert.deepEqual(ids(orderChildren(children, { by: 'number', direction: 'asc' })), ['t1', 't2', 't10']);
  assert.deepEqual(ids(orderChildren(children, { by: 'number', direction: 'desc' })), ['t10', 't2', 't1']);

  const groups = [parent('s2', 'zeta-recent', 900), parent('s1', '2-older-work', 10)];
  assert.deepEqual(ids(orderGroups(groups, { by: 'number', direction: 'asc' })), ['s1', 's2']);
  assert.deepEqual(ids(orderGroups(groups, { by: 'number', direction: 'desc' })), ['s2', 's1']);
});

test('repeated ticket numbers fall back to path instead of flipping on refresh', () => {
  const twins = [
    ticket('dup-b', '03', 100, 'demo', { relativePath: '.scratch/demo/issues/03-b.md' }),
    ticket('dup-a', '03', 100, 'demo', { relativePath: '.scratch/demo/issues/03-a.md' }),
  ];
  assert.deepEqual(ids(orderChildren(twins, { by: 'number', direction: 'asc' })), ['dup-a', 'dup-b']);
  assert.deepEqual(ids(orderChildren([...twins].reverse(), { by: 'number', direction: 'asc' })), ['dup-a', 'dup-b']);
});

test('the sort note tells the reader what the current order means', () => {
  assert.equal(sortNote(DEFAULT_CARD_SORT), '按更新 · 倒序');
  assert.equal(sortNote({ by: 'number', direction: 'asc' }), '按编号 · 正序');
});

test('number sorting never reads updatedAt, so duplicate numbers fall back to path', () => {
  // 同一数值票号、不同更新时间：编号维度下时间不能插队，只能按路径定序。
  const early = ticket('a-twin', '03', 900, 'demo', { relativePath: '.scratch/demo/issues/03-a.md' });
  const late = ticket('b-twin', '03', 100, 'demo', { relativePath: '.scratch/demo/issues/03-b.md' });
  assert.deepEqual(ids(orderChildren([late, early], { by: 'number', direction: 'asc' })), ['a-twin', 'b-twin']);
  // 更新维度下同一份数据确实按时间排，证明两个维度互不串味。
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
