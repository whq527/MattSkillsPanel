import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveScrollbarRail,
  scrollExtent,
  scrollRange,
  thumbMetrics,
  maxThumbScrollStep,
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
