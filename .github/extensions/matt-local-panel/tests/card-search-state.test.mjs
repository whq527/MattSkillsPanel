import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyBodySearchResult,
  applySnapshotStale,
  beginBodySearch,
  bodyHitHits,
  bodySearchBusy,
  createBodySearchState,
  searchControlsUsable,
  bodySearchSummary,
  switchToAllResults,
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

  assert.equal(stale.unreadable, 0, '快照过期时不可读计数也随命中共存亡');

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

test('an in-flight search keeps the previous hits visible instead of blanking them first', () => {
  const first = beginBodySearch(createBodySearchState(), '旧词');
  const shown = applyBodySearchResult(first.state, first.requestId, { hits: { a: 2 }, totalHits: 2, unreadable: 0, text: '旧词' });
  assert.equal(bodySearchBusy(shown, { mode: 'search' }), false);

  // 改词后发起的请求还在路上：上一轮的命中仍在，同时报告「正在搜索」，不先清空再填满。
  const next = beginBodySearch(shown, '新词');
  assert.equal(next.state.searching, true);
  assert.deepEqual(bodyHitHits(next.state, { mode: 'search' }), { a: 2 });
  assert.equal(bodySearchBusy(next.state, { mode: 'search' }), true);

  const settled = applyBodySearchResult(next.state, next.requestId, { hits: { b: 4 }, totalHits: 4, unreadable: 0, text: '新词' });
  assert.equal(settled.searching, false);
  assert.deepEqual(bodyHitHits(settled, { mode: 'search' }), { b: 4 });
});

test('a failed search reports an error and keeps the previous result', () => {
  const first = beginBodySearch(createBodySearchState(), '关键词');
  const shown = applyBodySearchResult(first.state, first.requestId, { hits: { a: 2 }, totalHits: 2, unreadable: 0, text: '关键词' });

  const retry = beginBodySearch(shown, '关键词');
  const failed = applyBodySearchResult(retry.state, retry.requestId, { error: '服务不可用', text: '关键词' });
  assert.equal(failed.searching, false);
  assert.equal(failed.error, '服务不可用');
  assert.equal(failed.requestId, 0);
  assert.deepEqual(failed.hits, { a: 2 }, 'a failure must not masquerade as "no hit"');
  assert.equal(failed.totalHits, 2);

  // 再次成功即清掉错误。
  const again = beginBodySearch(failed, '关键词');
  const ok = applyBodySearchResult(again.state, again.requestId, { hits: { a: 3 }, totalHits: 3, unreadable: 0, text: '关键词' });
  assert.equal(ok.error, '');
  assert.deepEqual(ok.hits, { a: 3 });
});

test('hit marks only show in search mode over a trusted snapshot and the current term', () => {
  const started = beginBodySearch(createBodySearchState(), '关键词');
  const shown = applyBodySearchResult(started.state, started.requestId, { hits: { a: 1 }, totalHits: 1, unreadable: 0, text: '关键词' });

  assert.deepEqual(bodyHitHits(shown, { mode: 'search', stale: false }), { a: 1 });
  assert.deepEqual(bodyHitHits(shown, { mode: 'filter' }), {}, 'filter mode narrows the list, it does not mark hits');
  assert.deepEqual(bodyHitHits(shown, { mode: 'search', stale: true }), {});

  // 清空输入：请求与结果都作废，标记立刻消失。
  const cleared = beginBodySearch(shown, '');
  assert.deepEqual(bodyHitHits(cleared.state, { mode: 'search' }), {});
  assert.equal(bodySearchBusy(cleared.state, { mode: 'search' }), false);

  // 快照过期：一次调用同时清掉命中、在途状态与错误。
  const retrying = beginBodySearch(shown, '关键词');
  const stale = applySnapshotStale(retrying.state);
  assert.deepEqual(stale.hits, {});
  assert.equal(stale.searching, false);
  assert.equal(stale.error, '');
  assert.equal(stale.requestId, 0);
  assert.deepEqual(bodyHitHits(stale, { mode: 'search' }), {});
});

test('the result line reports view and library counts, and only a narrowed view offers switching to all', () => {
  const started = beginBodySearch(createBodySearchState(), '关键词');
  const shown = applyBodySearchResult(started.state, started.requestId, {
    hits: { a: 2, b: 1 },
    totalHits: 9,
    unreadable: 0,
    text: '关键词',
  });

  const narrowed = bodySearchSummary(shown, { mode: 'search', stale: false, visibleIds: ['a', 'b'], status: 'unfinished' });
  assert.equal(narrowed.viewHits, 3);
  assert.equal(narrowed.libraryHits, 9);
  assert.equal(narrowed.none, false);
  assert.equal(narrowed.canSwitchToAll, true, 'the library holds matches the current view hides');

  // 已经在「全部」就没有可切的地方；全库与视图一样多时也不给入口。
  assert.equal(bodySearchSummary(shown, {
    mode: 'search', stale: false, visibleIds: ['a', 'b'], status: 'all',
  }).canSwitchToAll, false);
  const covered = applyBodySearchResult(
    beginBodySearch(shown, '关键词').state,
    beginBodySearch(shown, '关键词').requestId,
    { hits: { a: 2 }, totalHits: 2, unreadable: 0, text: '关键词' },
  );
  assert.equal(bodySearchSummary(covered, {
    mode: 'search', stale: false, visibleIds: ['a'], status: 'unfinished',
  }).canSwitchToAll, false);

  // 视图里命中数只算当前可见集合，与列表上的徽标同源。
  assert.equal(bodySearchSummary(shown, {
    mode: 'search', stale: false, visibleIds: ['b'], status: 'unfinished',
  }).viewHits, 1);
  assert.equal(bodySearchSummary(shown, {
    mode: 'search', stale: false, visibleIds: [], status: 'unfinished',
  }).viewHits, 0);

  // 筛选模式、快照过期、无检索词：没有结果行可算。
  assert.equal(bodySearchSummary(shown, { mode: 'filter', visibleIds: ['a'] }), null);
  assert.equal(bodySearchSummary(shown, { mode: 'search', stale: true, visibleIds: ['a'] }), null);
  assert.equal(bodySearchSummary(createBodySearchState(), { mode: 'search', visibleIds: [] }), null);
});

test('a search that matches nothing anywhere says so without showing count numbers', () => {
  const started = beginBodySearch(createBodySearchState(), '无人命中');
  const shown = applyBodySearchResult(started.state, started.requestId, {
    hits: {}, totalHits: 0, unreadable: 2, text: '无人命中',
  });
  const summary = bodySearchSummary(shown, { mode: 'search', stale: false, visibleIds: ['a'], status: 'unfinished' });
  assert.equal(summary.none, true);
  assert.equal(summary.viewHits, 0);
  assert.equal(summary.libraryHits, 0);
  assert.equal(summary.canSwitchToAll, false);
  assert.equal(summary.unreadable, 2, 'unreadable cards are reported but never counted as hits');
});

test('switching to all is one explicit action: all status, cleared facets, kept search terms', () => {
  const next = switchToAllResults({
    status: 'blocked', types: ['ticket:task'], labels: ['bug'],
  });
  assert.deepEqual(next, { status: 'all', types: [], labels: [] });

  // 检索词与检索模式不在过滤状态里：切换范围不会替用户改写检索本身。
  const fromSearch = switchToAllResults({ status: 'unfinished', types: [], labels: [] });
  assert.deepEqual(fromSearch, { status: 'all', types: [], labels: [] });
});
