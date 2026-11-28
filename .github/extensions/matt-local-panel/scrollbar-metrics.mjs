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

// #10 命中刻度：刻度只是「命中在这段内容里的位置」投影到轨道上。
// 只用一个量：比例。画刻度与点击都用它，两者天然互为反函数，指针与位置不会错位。

// 命中停在容器 40% 高度处（略高于中线），与 #06「首个命中滚到略高于中线」同一手感，
// 刻度画在同一处，所以滚到命中后刻度正好落在滑块对应的位置。
export const TICK_ANCHOR_RATIO = 0.4;

// 一帧里最多画这么多块：再多轨道就被涂满，读不出「哪里有命中」。
export const DEFAULT_TICK_LIMIT = 24;
export const TICK_THICKNESS = 3;
export const MORE_TICK_THICKNESS = 5;

// 一处命中 → 轨道比例：命中停在可视区 40% 高度处时，刻度正好压在轨道 40% 处。
// 比例按「内容绝对位置 / 内容总高」算，所以滚动后只需重画、不需重解：
// 滑块走到哪、刻度就跟着在同一处出现或离开，指针下的刻度永远对得上内容。
export function tickRatioForOffset({ offset, contentHeight }) {
  const total = contentHeight > 0 ? contentHeight : 0;
  if (!total) return 0;
  return clamp((offset || 0) / total, 0, 1);
}

// 一帧里要画哪些命中：超过上限只取前 limit-1 处，剩下还有命中时再补一块更厚的「更多」刻度。
// 按文档顺序取前若干处，不重排：最后一块的位置就是「从这里起还有更多」。
export function tickSamples(offsets, { limit = DEFAULT_TICK_LIMIT } = {}) {
  const max = Math.max(1, Math.floor(limit));
  const list = offsets || [];
  if (list.length <= max) return list.map((offset) => ({ offset, more: false }));
  return [
    ...list.slice(0, max - 1).map((offset) => ({ offset, more: false })),
    { offset: list[max - 1], more: true },
  ];
}

// 一块刻度在轨道上的像素位置：比例 × 轨道高度，减去半个厚度让刻度中心压在比例点上。
export function tickPlacement({ ratio, railHeight, more = false }) {
  const height = Math.max(0, railHeight || 0);
  const size = Math.min(more ? MORE_TICK_THICKNESS : TICK_THICKNESS, height);
  const top = clamp((ratio || 0) * height - size / 2, 0, Math.max(0, height - size));
  return { top, size };
}

// 点击轨道：轨道上的像素位置换算回比例，再由调用方乘上滚动范围。
export function tickRatioAt({ railPosition, railHeight }) {
  const height = Math.max(1, railHeight || 0);
  return clamp((railPosition || 0) / height, 0, 1);
}

const MIN_THUMB_LENGTH = 28;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

