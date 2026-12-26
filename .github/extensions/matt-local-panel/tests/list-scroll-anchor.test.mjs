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

const unfinishedToAll = {
  fromStatus: 'unfinished',
  toStatus: 'all',
  viewportTop: 200,
  viewportHeight: 400,
};

test('unfinished → all keeps the visible selection in place when completed tickets appear above it', () => {
  const anchor = captureListAnchor({
    ...unfinishedToAll,
    selectedId: '11',
    cards: [card('parent', 150), card('11', 260), card('12', 370), card('13', 480)],
  });
  assert.equal(anchor.id, '11');
  assert.equal(anchor.offset, 60);
  assert.deepEqual(anchor.order, ['parent', '11', '12', '13']);

  const resolved = resolveListScrollAnchor({
    anchor,
    cards: [
      card('parent', 150),
      ...Array.from({ length: 10 }, (_, i) => card(String(i + 1), 260 + i * 110)),
      card('11', 1360), card('12', 1470), card('13', 1580),
    ],
    viewportTop: 200,
    currentScrollTop: 500,
    scrollHeight: 2600,
    clientHeight: 400,
  });
  assert.deepEqual(resolved, { scrollTop: 1600, targetId: '11', kind: 'anchor' });
});

test('unfinished → all ignores offscreen and hidden selections and keeps the card crossing the midpoint', () => {
  const cards = [
    card('above', 100), card('sliver', 200, { height: 1 }), card('hidden', 280, { height: 0 }),
    card('middle', 210, { height: 220 }), card('lower', 440), card('below', 600),
  ];
  for (const selectedId of [null, 'above', 'hidden', 'below']) {
    const anchor = captureListAnchor({ ...unfinishedToAll, cards, selectedId });
    assert.equal(anchor.id, 'middle');
    assert.equal(anchor.offset, 10);
    assert.deepEqual(anchor.order, ['above', 'sliver', 'middle', 'lower', 'below']);
  }
  assert.equal(captureListAnchor({ ...unfinishedToAll, cards, selectedId: 'sliver' }).id, 'sliver');
});

test('unfinished → all uses the nearest visible card edge in a gap and respects the scroll limit', () => {
  const anchor = captureListAnchor({
    ...unfinishedToAll,
    cards: [card('upper', 210, { height: 170 }), card('lower', 408)],
  });
  assert.equal(anchor.id, 'lower');
  assert.equal(anchor.offset, 208);
  const resolved = resolveListScrollAnchor({
    anchor, cards: [card('lower', 550)], viewportTop: 200,
    currentScrollTop: 500, scrollHeight: 980, clientHeight: 400,
  });
  assert.equal(resolved.scrollTop, 580);
  assert.equal(captureListAnchor({ ...unfinishedToAll, cards: [] }), null);
});

test('other status switches still anchor the top ticket even with a visible selection', () => {
  for (const [fromStatus, toStatus] of [['all', 'unfinished'], ['unfinished', 'blocked'], ['ended', 'all']]) {
    const anchor = captureListAnchor({
      ...unfinishedToAll, fromStatus, toStatus, selectedId: 'selected',
      cards: [card('top', 150, { parentId: 'parent' }), card('selected', 370)],
    });
    assert.equal(anchor.id, 'top');
    assert.equal(anchor.parentId, 'parent');
    assert.equal(anchor.offset, -50);
  }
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
