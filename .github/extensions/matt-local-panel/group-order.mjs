// 浏览器端排序：只放排序规则本身，不把服务端模块拖进页面。
// 两个维度可独立组合——依据（更新 / 编号）与方向（倒序 / 正序）；默认「更新 · 倒序」，
// 即最近动过的分组排在最前，组内子票同样按时倒序。

export const DEFAULT_CARD_SORT = Object.freeze({ by: 'updated', direction: 'desc' });

// 选项表由这里一份提供，面板只负责按表画胶囊；新增取值不必再改前端字面量。
export const CARD_SORT_BY_OPTIONS = Object.freeze([
  Object.freeze({ value: 'updated', label: '按更新' }),
  Object.freeze({ value: 'number', label: '按编号' }),
]);
export const CARD_SORT_DIRECTION_OPTIONS = Object.freeze([
  Object.freeze({ value: 'desc', label: '倒序' }),
  Object.freeze({ value: 'asc', label: '正序' }),
]);

const SORT_BY = new Set(CARD_SORT_BY_OPTIONS.map(({ value }) => value));
const SORT_DIRECTION = new Set(CARD_SORT_DIRECTION_OPTIONS.map(({ value }) => value));
const labelOf = (options, value) => options.find((option) => option.value === value).label;

// 只认两个维度的合法取值；缺省或非法一律回落到默认值，调用方不必自己校验。
export function cardSortOf(sort) {
  return {
    by: SORT_BY.has(sort?.by) ? sort.by : DEFAULT_CARD_SORT.by,
    direction: SORT_DIRECTION.has(sort?.direction) ? sort.direction : DEFAULT_CARD_SORT.direction,
  };
}

export function sortNote(sort) {
  const normalized = cardSortOf(sort);
  return `${labelOf(CARD_SORT_BY_OPTIONS, normalized.by)} · ${labelOf(CARD_SORT_DIRECTION_OPTIONS, normalized.direction)}`;
}

const hasTime = (item) => typeof item.updatedAt === 'number';

const pathOf = (item) => String(item.relativePath || '').toLowerCase();
const featureOf = (item) => item.featureName || pathOf(item).split('/')[1] || '';
const numberRank = (item) => {
  const digits = String(item.ticketNumber ?? '').replace(/^0+(?=\d)/, '');
  return /^\d+$/.test(digits) ? Number(digits) : Number.POSITIVE_INFINITY;
};

// 稳定兜底键：父级用路径、子票用票号再路径，并列与重复票号都不会在刷新前后翻面。
// 它与方向无关——方向只反转主依据，不让兜底键跟着翻面，否则同一份数据换个方向就成了另一套顺序。
function compareFallback(left, right) {
  const featureDelta = featureOf(left).localeCompare(featureOf(right), 'zh-Hans-CN');
  if (featureDelta) return featureDelta;
  const pathDelta = pathOf(left).localeCompare(pathOf(right), 'zh-Hans-CN');
  if (pathDelta) return pathDelta;
  return left.id.localeCompare(right.id);
}

// 主依据：编号维度只看「票号数值 → 目录名」，完全不读时间；
// 更新维度只看时间。返回 0 表示并列，交由 compareFallback。
function comparePrimary(by, left, right) {
  if (by === 'number') {
    const leftRank = numberRank(left);
    const rightRank = numberRank(right);
    if (leftRank !== rightRank) return leftRank - rightRank;
    // 父级没有票号（两端都是 Infinity）：按目录名文本排。
    if (!Number.isFinite(leftRank)) return featureOf(left).localeCompare(featureOf(right), 'zh-Hans-CN');
    return 0;
  }
  // 缺时间由 compareWith 统一处理（任何方向都垫底），这里只比较两侧都有时间的情况。
  if (!hasTime(left) || !hasTime(right)) return 0;
  return left.updatedAt - right.updatedAt;
}

function compareWith(sort, left, right) {
  const { by, direction } = sort;
  // 缺值永远垫底：方向不能把它翻到最前，所以这条判定先于方向。
  if (by === 'updated' && hasTime(left) !== hasTime(right)) return hasTime(left) ? -1 : 1;
  const primary = comparePrimary(by, left, right);
  if (primary) return direction === 'desc' ? -primary : primary;
  return compareFallback(left, right);
}

export function orderGroups(groups, sort = DEFAULT_CARD_SORT) {
  const normalized = cardSortOf(sort);
  return [...groups].sort((left, right) => compareWith(normalized, left, right));
}

export function orderChildren(children, sort = DEFAULT_CARD_SORT) {
  const normalized = cardSortOf(sort);
  return [...children].sort((left, right) => compareWith(normalized, left, right));
}
