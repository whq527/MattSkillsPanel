import assert from 'node:assert/strict';
import test from 'node:test';
import { previewRetained, primarySearchHitId } from '../card-search-keyboard.mjs';

test('Enter navigates only in search mode with terms and opens the first hit in render order', () => {
  const visibleIds = ['spec', 't1', 't2', 't3'];
  const hits = { t2: 3, t1: 1 };
  assert.equal(primarySearchHitId({ mode: 'search', terms: ['甲'], visibleIds, hits }), 't1');
  // 首个可见卡片是未命中的父级时，不能被当成目标。
  assert.equal(primarySearchHitId({ mode: 'search', terms: ['乙'], visibleIds, hits: { t3: 1 } }), 't3');
});

test('Enter does nothing in filter mode, with empty terms, or when nothing is marked', () => {
  const visibleIds = ['spec', 't1'];
  assert.equal(primarySearchHitId({ mode: 'filter', terms: ['甲'], visibleIds, hits: { t1: 2 } }), null);
  assert.equal(primarySearchHitId({ mode: 'search', terms: [], visibleIds, hits: { t1: 2 } }), null);
  assert.equal(primarySearchHitId({ mode: 'search', terms: ['甲'], visibleIds, hits: {} }), null);
  // 命中只存在于已被筛掉的卡片上时同样不导航。
  assert.equal(primarySearchHitId({ mode: 'search', terms: ['甲'], visibleIds, hits: { gone: 5 } }), null);
});

test('a preview is retained while its card is still visible and still exists', () => {
  assert.equal(previewRetained({ selectedId: null }), true);
  assert.equal(previewRetained({ selectedId: 't1', visibleIds: ['spec', 't1'] }), true);
  assert.equal(previewRetained({ selectedId: 't1', visibleIds: ['spec'] }), false);
  assert.equal(previewRetained({ selectedId: 't1', visibleIds: ['t1'], exists: () => false }), false);
});
