// 两张滚动条票（#09 统一外观、#10 命中刻度）共用的几何计算。
// 这里只做数字：不碰 DOM、不读样式，浏览器侧只负责把算出的宽高换成样式。

const DEFAULT_RAIL_WIDTH = 15;
const MIN_RAIL_WIDTH = 6;
const MAX_RAIL_WIDTH = 32;

// 总是自定义：滚动条出现或消失时内容区宽度不变，卡片与正文的行宽不跟着跳。
// 轨道宽度跟随系统滚动条宽度，换系统或缩放后不会再出现「同屏两种粗细」。
export function resolveScrollbarRail({ systemWidth } = {}) {
  const width = Number.isFinite(systemWidth) && systemWidth > 0
    ? Math.min(MAX_RAIL_WIDTH, Math.max(MIN_RAIL_WIDTH, Math.round(systemWidth * 100) / 100))
    : DEFAULT_RAIL_WIDTH;
  return { mode: 'custom', width };
}

export function scrollExtent({ scrollHeight, clientHeight }) {
  return Math.max(0, (scrollHeight || 0) - (clientHeight || 0));
}

// 滑块还能走多远。内容不足一屏时为 0，此时滚动条没有可拖的东西。
export function scrollRange({ scrollHeight, clientHeight, scrollTop }) {
  const extent = scrollExtent({ scrollHeight, clientHeight });
  if (!extent) return 0;
  return clamp((scrollTop || 0) / extent, 0, 1);
}

// 滑块长度按「可见高度 / 内容高度」缩放，并保留一个最小可拖长度。
// 内容不足一屏时滑块铺满轨道并标记为 inert：拖它不会改变任何东西。
export function thumbMetrics({ scrollHeight, clientHeight, scrollTop, railWidth }) {
  const height = clientHeight || 0;
  const extent = scrollExtent({ scrollHeight, clientHeight });
  const width = resolveScrollbarRail({ systemWidth: railWidth }).width;
  const showGuides = width >= 12;
  if (!extent || !height) {
    return { length: height, offset: 0, showGuides, inert: true, range: 0 };
  }
  const length = Math.min(height, Math.max(MIN_THUMB_LENGTH, (height * height) / (height + extent)));
  // 与 Chromium 自己的滑块算法一致：滑块长度 L 时，可走距离是 H - L·H/C（不是 H - L），
  // 于是「滚到 40%」在轨道上停在略高于 40% 处；#10 的命中刻度按同一映射对齐。
  const reach = Math.max(0, height - (length * height) / (height + extent));
  const range = scrollRange({ scrollHeight, clientHeight, scrollTop });
  return { length, offset: reach * range, showGuides, inert: false, range };
}

// 拖动时轨道上每走一个像素，滚动容器应该滚多少（与滑块自身的映射一致）。
export function maxThumbScrollStep({ scrollHeight, clientHeight }) {
  const extent = scrollExtent({ scrollHeight, clientHeight });
  if (!extent) return 0;
  const height = clientHeight || 0;
  const { length } = thumbMetrics({ scrollHeight, clientHeight, scrollTop: 0, railWidth: 15 });
  const reach = Math.max(0, height - (length * height) / (height + extent));
  return reach > 0 ? extent / reach : extent;
}

const MIN_THUMB_LENGTH = 28;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

