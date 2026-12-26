import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LIST_SCROLL_ANCHOR_PADDING,
  captureListAnchor,
  resolveListScrollAnchor,
} from '../list-scroll-anchor.mjs';

const card = (id, top, { height = 100, parentId = null } = {}) => ({
  id,
  top,
  bottom: top + height,
  parentId,
});

const viewport = { top: 200 };

test('captureListAnchor records the first ticket intersecting the viewport top and its relative offset', () => {
  const anchor = captureListAnchor({
    cards: [
      card('above', 0),
      card('top-partial', 150, { height: 100 }),
      card('child', 260, { parentId: 'spec' }),
      card('below', 400),
    ],
    viewportTop: viewport.top,
  });

  assert.deepEqual(anchor, {
    id: 'top-partial',
    parentId: null,
    offset: -50,
    order: ['above', 'top-partial', 'child', 'below'],
  });
  assert.deepEqual(
    captureListAnchor({
      cards: [card('only', 300, { parentId: 'spec' })],
      viewportTop: viewport.top,
    }),
    { id: 'only', parentId: 'spec', offset: 100, order: ['only'] },
  );
  assert.equal(captureListAnchor({ cards: [card('above', 0)], viewportTop: viewport.top }), null);
  assert.equal(captureListAnchor({ cards: [], viewportTop: viewport.top }), null);
});

test('resolveListScrollAnchor keeps a surviving ticket at its exact relative offset', () => {
  const anchor = captureListAnchor({
    cards: [card('above', 0), card('top-partial', 150, { height: 100 }), card('below', 300)],
    viewportTop: viewport.top,
  });
  const resolved = resolveListScrollAnchor({
    anchor,
    cards: [card('above', 40), card('top-partial', 280, { height: 120 }), card('below', 430)],
    viewportTop: viewport.top,
    currentScrollTop: 500,
    scrollHeight: 2000,
    clientHeight: 500,
  });

  assert.deepEqual(resolved, { scrollTop: 630, targetId: 'top-partial', kind: 'anchor' });
  // 滚动后卡片顶边 280 - (630 - 500) = 150，仍是视口顶 200 上方 50px。
  assert.equal(280 - (resolved.scrollTop - 500) - viewport.top, -50);
});

test('resolveListScrollAnchor falls back to the owning parent before nearby tickets', () => {
  const anchor = captureListAnchor({
    cards: [
      card('parent', 0, { height: 80 }),
      card('survivor', 70, { height: 130 }),
      card('done-child', 180, { parentId: 'spec' }),
      card('other', 320),
    ],
    viewportTop: viewport.top,
  });
  const resolved = resolveListScrollAnchor({
    anchor,
    cards: [
      card('before', 80),
      card('spec', 700, { height: 120 }),
      card('survivor', 850),
    ],
    viewportTop: viewport.top,
    currentScrollTop: 500,
    scrollHeight: 2000,
    clientHeight: 500,
  });

  assert.deepEqual(resolved, {
    scrollTop: 500 + (700 - 200) - LIST_SCROLL_ANCHOR_PADDING,
    targetId: 'spec',
    kind: 'parent',
  });
});

test('resolveListScrollAnchor uses the nearest surviving ticket in the old visible order when ticket and parent are gone', () => {
  const anchor = captureListAnchor({
    cards: [
      card('prev', 80),
      card('gone-child', 180, { parentId: 'ended-parent' }),
      card('next-gone', 300),
      card('next-survivor', 390),
    ],
    viewportTop: viewport.top,
  });
  const resolved = resolveListScrollAnchor({
    anchor,
    cards: [
      card('prev', 100),
      card('next-survivor', 520),
    ],
    viewportTop: viewport.top,
    currentScrollTop: 400,
    scrollHeight: 1600,
    clientHeight: 500,
  });

  // 后一项已不存在，前一项是旧顺序里最近仍可见的票据。
  assert.deepEqual(resolved, {
    scrollTop: 400 + (100 - 200) - LIST_SCROLL_ANCHOR_PADDING,
    targetId: 'prev',
    kind: 'neighbor',
  });

  const tieAnchor = captureListAnchor({
    cards: [
      card('prev', 80),
      card('gone-child', 180, { parentId: 'ended-parent' }),
      card('next-survivor', 300),
    ],
    viewportTop: viewport.top,
  });
  const prefersNextOnTie = resolveListScrollAnchor({
    anchor: tieAnchor,
    cards: [
      card('prev', 100),
      card('next-survivor', 500),
    ],
    viewportTop: viewport.top,
    currentScrollTop: 300,
    scrollHeight: 1600,
    clientHeight: 500,
  });
  assert.equal(prefersNextOnTie.targetId, 'next-survivor');
  assert.equal(prefersNextOnTie.kind, 'neighbor');
  assert.equal(prefersNextOnTie.scrollTop, 300 + (500 - 200) - LIST_SCROLL_ANCHOR_PADDING);
});

test('resolveListScrollAnchor returns to the top only when no anchor, parent or neighbor is available', () => {
  const anchor = captureListAnchor({
    cards: [card('a', 180), card('b', 300)],
    viewportTop: viewport.top,
  });

  assert.deepEqual(
    resolveListScrollAnchor({
      anchor,
      cards: [],
      viewportTop: viewport.top,
      currentScrollTop: 500,
      scrollHeight: 1200,
      clientHeight: 500,
    }),
    { scrollTop: 0, targetId: null, kind: 'top' },
  );
  assert.deepEqual(
    resolveListScrollAnchor({
      anchor,
      cards: [card('new', 180)],
      viewportTop: viewport.top,
      currentScrollTop: 500,
      scrollHeight: 1200,
      clientHeight: 500,
    }),
    { scrollTop: 0, targetId: null, kind: 'top' },
  );
  assert.deepEqual(
    resolveListScrollAnchor({
      anchor: null,
      cards: [card('a', 180)],
      viewportTop: viewport.top,
      currentScrollTop: 500,
      scrollHeight: 1200,
      clientHeight: 500,
    }),
    { scrollTop: 0, targetId: null, kind: 'top' },
  );
});

test('resolveListScrollAnchor never treats a hidden ticket as an anchor and clamps at both list boundaries', () => {
  const anchor = captureListAnchor({
    cards: [card('a', 180), card('b', 300)],
    viewportTop: viewport.top,
  });

  const hiddenAnchor = resolveListScrollAnchor({
    anchor,
    cards: [card('a', 180, { height: 0 }), card('b', 300)],
    viewportTop: viewport.top,
    currentScrollTop: 0,
    scrollHeight: 1600,
    clientHeight: 500,
  });
  assert.equal(hiddenAnchor.targetId, 'b');
  assert.equal(hiddenAnchor.kind, 'neighbor');

  const topClamp = resolveListScrollAnchor({
    anchor,
    cards: [card('a', 170), card('b', 300)],
    viewportTop: viewport.top,
    currentScrollTop: 0,
    scrollHeight: 1600,
    clientHeight: 500,
  });
  assert.equal(topClamp.kind, 'anchor');
  assert.equal(topClamp.scrollTop, 0);

  const bottomClamp = resolveListScrollAnchor({
    anchor,
    cards: [card('a', 900), card('b', 1200)],
    viewportTop: viewport.top,
    currentScrollTop: 500,
    scrollHeight: 1500,
    clientHeight: 500,
  });
  assert.equal(bottomClamp.kind, 'anchor');
  assert.equal(bottomClamp.scrollTop, 1000);

  const bottomEmpty = resolveListScrollAnchor({
    anchor: null,
    cards: [card('a', 900)],
    viewportTop: viewport.top,
    currentScrollTop: 1000,
    scrollHeight: 550,
    clientHeight: 500,
  });
  assert.equal(bottomEmpty.scrollTop, 0);

  assert.deepEqual(
    resolveListScrollAnchor({
      anchor,
      cards: [card('a', 180)],
      viewportTop: viewport.top,
      currentScrollTop: NaN,
      scrollHeight: 1500,
      clientHeight: 500,
    }),
    { scrollTop: 0, targetId: null, kind: 'top' },
  );
});
