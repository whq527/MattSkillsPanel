// 类型的图标与显示名：卡片、预览、筛选与回到父票共用这一处映射。
// 只做对象 → 视觉描述，不依赖 DOM；下面的 SVG 路径都画在 16×16 的 viewBox 内，按描边绘制（fill: none）。
const TYPE_ICONS = Object.freeze({
  spec: 'M4.5 1.5h5L13 5v9.5H4.5Z M9.5 1.5V5H13 M6.5 8h4.5 M6.5 10.5h4.5',
  map: 'M5 14V4.5 M3.5 14a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0 M5 10.5h3.5a2.5 2.5 0 0 0 2.5-2.5V4.5 M9.5 4.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0',
  implementation: 'M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z M5.5 8l2 2 3.5-3.5',
  research: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 1 0 0-9Z M10.5 10.5l3 3',
  prototype: 'M3 3h7v7H3Z M6 6h7v7H6Z',
  grilling: 'M3.5 2.5h9a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H7.5L4.5 14v-2.5h-1a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z M6.5 5.5a1.5 1.5 0 1 1 2.2 1.4c-.4.3-.7.6-.7 1.1 M8 10h.01',
  unclassified: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 1 0 0-11Z',
});

const TYPE_VISUALS = Object.freeze({
  spec: { key: 'spec', label: '规格', tone: 'info' },
  map: { key: 'map', label: '探索地图', tone: 'accent' },
  implementation: { key: 'implementation', label: '实施票', tone: 'accent-line' },
  research: { key: 'research', label: '调研票', tone: 'info-line' },
  prototype: { key: 'prototype', label: '原型票', tone: 'warning' },
  grilling: { key: 'grilling', label: '盘问票', tone: 'danger' },
  unclassified: { key: 'unclassified', label: '未分类票据', tone: 'muted' },
});

const TICKET_TYPE_KEYS = new Map([
  ['task', 'implementation'],
  ['research', 'research'],
  ['prototype', 'prototype'],
  ['grilling', 'grilling'],
]);

const UNCLASSIFIED = 'unclassified';

function normalizedType(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-');
}

/**
 * 规格与探索地图按 kind 判定，票据按 Type 判定；其余（含缺失、未知 Type）统一落到 unclassified。
 */
export function typeKeyOf(item) {
  if (item?.kind === 'spec') return 'spec';
  if (item?.kind === 'map') return 'map';
  return TICKET_TYPE_KEYS.get(normalizedType(item?.ticketType)) || UNCLASSIFIED;
}

export function typeVisualOf(item) {
  const key = typeKeyOf(item);
  return { ...TYPE_VISUALS[key], icon: TYPE_ICONS[key] };
}

/**
 * 筛选键 → 类型视觉。键的形态由 card-filter.mjs 决定，这里只解读，不参与生成；
 * 未知键（含 `ticket:unknown`）一律落到 unclassified，与卡片上的判定口径一致。
 */
export function typeVisualForValue(value) {
  const text = String(value ?? '');
  if (text === 'spec' || text === 'map') return typeVisualOf({ kind: text });
  if (text.startsWith('ticket:')) {
    const ticketType = text.slice('ticket:'.length);
    return typeVisualOf({ kind: 'ticket', ticketType: ticketType === 'unknown' ? '' : ticketType });
  }
  return typeVisualOf({ kind: text.replace(/^kind:/, '') });
}

export function typeIconPath(key) {
  return TYPE_ICONS[key] || TYPE_ICONS[UNCLASSIFIED];
}
