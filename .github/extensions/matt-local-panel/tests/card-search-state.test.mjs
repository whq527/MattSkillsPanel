import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyBodySearchResult,
  beginBodySearch,
  createBodySearchState,
  searchControlsUsable,
} from '../card-search-state.mjs';

test('search controls are usable only while the snapshot is trusted and a root is loaded', () => {
  assert.equal(searchControlsUsable({ root: 'C:/repo', stale: false }), true);
  assert.equal(searchControlsUsable({ root: 'C:/repo', stale: true }), false);
  assert.equal(searchControlsUsable({ root: null, stale: false }), false);
  assert.equal(searchControlsUsable(null), false);
});

test('a stale snapshot clears displayed hits and every later response is ignored as out-of-date', () => {
  const first = beginBodySearch(createBodySearchState(), '关键词');
  const shown = applyBodySearchResult(first.state, first.requestId, {
    hits: { a: 2 },
    totalHits: 2,
    unreadable: 1,
    text: '关键词',
  });
  assert.deepEqual(shown.hits, { a: 2 });

  // 刷新失败：快照不可信，已显示的命中必须清掉，并作废在途请求。
  const refreshing = beginBodySearch(shown, '关键词');
  const stale = applyBodySearchResult(refreshing.state, refreshing.requestId, {
    stale: true,
    text: '关键词',
  });
  assert.deepEqual(stale.hits, {});
  assert.equal(stale.totalHits, 0);
  assert.equal(stale.text, '');
  assert.equal(stale.requestId, 0, 'the in-flight request is cancelled, not just hidden');

  // 作废后到达的旧响应不得回填。
  const late = applyBodySearchResult(stale, refreshing.requestId, {
    hits: { a: 5 },
    totalHits: 5,
    unreadable: 0,
  });
  assert.deepEqual(late.hits, {});
  assert.equal(late.totalHits, 0);
});

test('out-of-order responses keep only the latest request, and empty terms never ask the server', () => {
  const started = createBodySearchState();
  const a = beginBodySearch(started, '早');
  const b = beginBodySearch(a.state, '晚');
  assert.ok(b.requestId > a.requestId);

  const lateA = applyBodySearchResult(b.state, a.requestId, { hits: { a: 1 }, totalHits: 1, unreadable: 0 });
  assert.deepEqual(lateA.hits, {}, 'the older response must be dropped');
  assert.equal(lateA.requestId, b.requestId);

  const doneB = applyBodySearchResult(lateA, b.requestId, { hits: { b: 3 }, totalHits: 3, unreadable: 0 });
  assert.deepEqual(doneB.hits, { b: 3 });
  assert.equal(doneB.requestId, 0, 'settling the latest request returns to idle');
  // 迟到但更旧的响应在结算后仍然被丢弃，不得覆盖已结算的结果。
  assert.deepEqual(
    applyBodySearchResult(doneB, a.requestId, { hits: { a: 9 }, totalHits: 9, unreadable: 0 }).hits,
    { b: 3 },
  );

  // 空白与非字母数字都算不出检索词：等价于无检索，不去打扰服务端。
  for (const blankText of ['', '   ']) {
    const blank = beginBodySearch(doneB, blankText);
    assert.equal(blank.requestId, 0);
    assert.deepEqual(blank.state.hits, {});
    assert.equal(blank.state.text, '');
  }

  // 非空检索词一定发起新请求：序号继续增长，不被上一次结算抹掉。
  const next = beginBodySearch(doneB, '新');
  assert.ok(next.requestId > b.requestId);
});
