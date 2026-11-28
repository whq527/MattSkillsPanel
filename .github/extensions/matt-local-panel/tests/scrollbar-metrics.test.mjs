import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TICK_LIMIT,
  MORE_TICK_THICKNESS,
  TICK_THICKNESS,
  resolveScrollbarRail,
  scrollExtent,
  scrollRange,
  thumbMetrics,
  maxThumbScrollStep,
  tickPlacement,
  tickRatioAt,
  tickRatioForOffset,
  tickSamples,
} from '../scrollbar-metrics.mjs';

test('a long document keeps the rail at the system scrollbar width', () => {
  // 宽版面两条滚动链：内容远高于容器时使用自定义滚动条，轨道宽度固定，
  // 滚动条出现前后内容区宽度不变，行宽不跳。
  const rail = resolveScrollbarRail({ contentHeight: 3200, clientHeight: 640, systemWidth: 15 });
  assert.equal(rail.mode, 'custom');
  assert.equal(rail.width, 15);
  const before = rail.width;
  const after = resolveScrollbarRail({ contentHeight: 640, clientHeight: 640, systemWidth: 15 });
  assert.equal(after.mode, 'custom');
  assert.equal(after.width, before);
});

test('content that fits stays custom too, so the rail never appears or disappears', () => {
  const rail = resolveScrollbarRail({ contentHeight: 300, clientHeight: 640, systemWidth: 12 });
  assert.equal(rail.mode, 'custom');
  assert.equal(rail.width, 12);
});

test('an unknown system width falls back to a readable default width', () => {
  for (const systemWidth of [0, -1, Number.NaN, undefined, null]) {
    const rail = resolveScrollbarRail({ contentHeight: 2000, clientHeight: 600, systemWidth });
    assert.equal(rail.mode, 'custom');
    assert.ok(rail.width >= 10 && rail.width <= 20, `unexpected width ${rail.width}`);
  }
});

test('scroll extent and range describe how much is left to scroll', () => {
  assert.equal(scrollExtent({ scrollHeight: 2000, clientHeight: 800 }), 1200);
  assert.equal(scrollExtent({ scrollHeight: 800, clientHeight: 800 }), 0);
  // 亚像素舍入导致的负值按 0 处理。
  assert.equal(scrollExtent({ scrollHeight: 799.4, clientHeight: 800 }), 0);
  assert.equal(scrollRange({ scrollHeight: 2000, clientHeight: 800, scrollTop: 300 }), 0.25);
  assert.equal(scrollRange({ scrollHeight: 800, clientHeight: 800, scrollTop: 0 }), 0);
  // 内容不足一屏时超出范围的 scrollTop 也不会越界。
  assert.equal(scrollRange({ scrollHeight: 800, clientHeight: 800, scrollTop: 400 }), 0);
});

test('the thumb follows Chromium\'s own scroll-position mapping', () => {
  // H=800, C=2000：滑块 320 长，可走距离 800 - 320×0.4 = 672；滚到一半走 336。
  const top = thumbMetrics({ scrollHeight: 2000, clientHeight: 800, scrollTop: 0, railWidth: 15 });
  assert.ok(Math.abs(top.length - 320) < 1);
  assert.equal(top.offset, 0);

  const mid = thumbMetrics({ scrollHeight: 2000, clientHeight: 800, scrollTop: 600, railWidth: 15 });
  assert.ok(Math.abs(mid.offset - 336) < 1);

  const end = thumbMetrics({ scrollHeight: 2000, clientHeight: 800, scrollTop: 1200, railWidth: 15 });
  assert.ok(Math.abs(end.offset - 672) < 1);
  assert.ok(Math.abs(end.offset + end.length - 992) < 1);
});

test('a very long document keeps a visible, draggable thumb with side guides', () => {
  const short = thumbMetrics({ scrollHeight: 20000, clientHeight: 400, scrollTop: 0, railWidth: 15 });
  assert.ok(short.length >= 28, `thumb too short: ${short.length}`);
  assert.equal(short.offset, 0);
  assert.equal(short.inert, false);
  // 滑块够宽时才画两侧细线（命中刻度的对齐参考）。
  assert.equal(short.showGuides, true);
  const thin = thumbMetrics({ scrollHeight: 2000, clientHeight: 800, scrollTop: 0, railWidth: 5 });
  assert.equal(thin.showGuides, false);
});

test('a thumb where everything fits fills the rail and is inert', () => {
  const metrics = thumbMetrics({ scrollHeight: 640, clientHeight: 640, scrollTop: 0, railWidth: 15 });
  assert.equal(metrics.length, 640);
  assert.equal(metrics.offset, 0);
  assert.equal(metrics.inert, true);
  assert.equal(maxThumbScrollStep({ scrollHeight: 640, clientHeight: 640, railWidth: 15 }), 0);
});

test('dragging maps one rail pixel to the same step the thumb uses', () => {
  // 范围 1200，可走距离 672，所以每像素约 1.786。
  const step = maxThumbScrollStep({ scrollHeight: 2000, clientHeight: 800, railWidth: 15 });
  assert.ok(Math.abs(step - 1200 / 672) < 1e-9);
  // 亚像素舍入让可走距离变小时，步长也不能变成无穷大。
  const tiny = maxThumbScrollStep({ scrollHeight: 2001, clientHeight: 800, railWidth: 15 });
  assert.ok(Number.isFinite(tiny) && tiny > 0);
});

// #10 命中刻度：刻度只记一个比例，位置与点击都用它，所以不需要真浏览器也能验证两者一致。

test('a tick sits at the same rail fraction as the hit is in the document', () => {
  // 命中在文档 1/4 处 → 轨道 1/4 处；同一份内容滚动后比例不变，刻度自然跟着滑块走。
  assert.equal(tickRatioForOffset({ offset: 500, contentHeight: 2000 }), 0.25);
  const tile = tickPlacement({ ratio: 0.25, railHeight: 800 });
  assert.ok(Math.abs(tile.top + tile.size / 2 - 200) < 1e-9);
  assert.equal(tile.size, TICK_THICKNESS);
});

test('clicking a tick lands on the fraction the tick was drawn at', () => {
  // 点击换算只有一条：轨道比例 × 滚动范围，画与点用的是同一个比例。
  assert.equal(0.25 * scrollExtent({ scrollHeight: 2000, clientHeight: 800 }), 300);
  assert.equal(tickRatioAt({ railPosition: 200, railHeight: 800 }), 0.25);
  assert.equal(tickRatioAt({ railPosition: -20, railHeight: 800 }), 0);
  assert.equal(tickRatioAt({ railPosition: 900, railHeight: 800 }), 1);
});

test('a ratio stays inside the rail for positions beyond the content', () => {
  assert.equal(tickRatioForOffset({ offset: 5000, contentHeight: 1000 }), 1);
  assert.equal(tickRatioForOffset({ offset: -30, contentHeight: 1000 }), 0);
  // 内容总高未知时不画：没有比例可言。
  assert.equal(tickRatioForOffset({ offset: 100, contentHeight: 0 }), 0);
});

test('ticks stay inside the rail at both ends', () => {
  const top = tickPlacement({ ratio: 0, railHeight: 800 });
  const bottom = tickPlacement({ ratio: 1, railHeight: 800 });
  assert.equal(top.top, 0);
  assert.ok(bottom.top + bottom.size <= 800);
  // 轨道比刻度还薄时厚度收缩到轨道高度，不会溢出。
  assert.equal(tickPlacement({ ratio: 0.5, railHeight: 2 }).size, 2);
  assert.deepEqual(tickPlacement({ ratio: 0.5, railHeight: 0 }), { top: 0, size: 0 });
});

test('many hits are cut by document order and the last tick is the thicker more marker', () => {
  const ratios = Array.from({ length: 50 }, (_, index) => index / 100);
  const samples = tickSamples(ratios, { limit: 5 });
  assert.equal(samples.length, 5);
  // 按文档顺序取前 5 处，只有最后一块标成「还有更多」。
  assert.deepEqual(samples.map((sample) => sample.offset), [0, 0.01, 0.02, 0.03, 0.04]);
  assert.deepEqual(samples.map((sample) => sample.more), [false, false, false, false, true]);
  const more = tickPlacement({ ratio: 0.04, railHeight: 800, more: true });
  assert.equal(more.size, MORE_TICK_THICKNESS);
  assert.ok(more.size > TICK_THICKNESS);
  // 数量不超过上限时原样返回，且不标「还有更多」。
  const few = tickSamples([10, 20]);
  assert.deepEqual(few.map((sample) => sample.more), [false, false]);
  assert.equal(tickSamples(ratios).length, DEFAULT_TICK_LIMIT);
  assert.deepEqual(tickSamples([]), []);
});
