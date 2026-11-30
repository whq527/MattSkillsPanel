// 浏览器端排序：只放排序规则本身，不把服务端模块拖进页面。
// 父票（分组）固定按更新时间排，默认倒序；子票可选按更新或按票号，默认按更新正序。

export const DEFAULT_PARENT_SORT = Object.freeze({ direction: 'desc' });
export const DEFAULT_CHILD_SORT = Object.freeze({ by: 'updated', direction: 'asc' });
export const DEFAULT_CARD_SORT = Object.freeze({
  parent: DEFAULT_PARENT_SORT,
  child: DEFAULT_CHILD_SORT,
});

// 选项表与维度键由这里一份提供，面板只负责按表画胶囊；新增取值不必再改前端字面量。
export const CARD_SORT_GROUP_KEYS = Object.freeze({
  parentDirection: 'parent-direction',
  childBy: 'child-by',
  childDirection: 'child-direction',
});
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

export function parentSortOf(sort) {
  return {
    direction: SORT_DIRECTION.has(sort?.direction) ? sort.direction : DEFAULT_PARENT_SORT.direction,
  };
}

export function childSortOf(sort) {
  return {
    by: SORT_BY.has(sort?.by) ? sort.by : DEFAULT_CHILD_SORT.by,
    direction: SORT_DIRECTION.has(sort?.direction) ? sort.direction : DEFAULT_CHILD_SORT.direction,
  };
}

// 只认各自维度的合法取值；缺省或非法一律回落到默认值，调用方不必自己校验。
export function cardSortOf(sort) {
  return {
    parent: parentSortOf(sort?.parent),
    child: childSortOf(sort?.child),
  };
}

export function updateCardSort(current, key, value) {
  const normalized = cardSortOf(current);
  if (key === CARD_SORT_GROUP_KEYS.parentDirection) {
    return cardSortOf({ parent: { direction: value }, child: normalized.child });
  }
  if (key === CARD_SORT_GROUP_KEYS.childBy) {
    return cardSortOf({ parent: normalized.parent, child: { ...normalized.child, by: value } });
  }
  if (key === CARD_SORT_GROUP_KEYS.childDirection) {
    return cardSortOf({ parent: normalized.parent, child: { ...normalized.child, direction: value } });
  }
  return normalized;
}

export function sortNote(sort) {
  const { parent, child } = cardSortOf(sort);
  const parentNote = `父票：按更新 · ${labelOf(CARD_SORT_DIRECTION_OPTIONS, parent.direction)}`;
  const childNote = `子票：${labelOf(CARD_SORT_BY_OPTIONS, child.by)} · ${labelOf(CARD_SORT_DIRECTION_OPTIONS, child.direction)}`;
  return `${parentNote}；${childNote}`;
}

const hasTime = (item) => typeof item.updatedAt === 'number';

const pathOf = (item) => String(item.relativePath || '').toLowerCase();
const featureOf = (item) => item.featureName || pathOf(item).split('/')[1] || '';
const numberRank = (item) => {
  const digits = String(item.ticketNumber ?? '').replace(/^0+(?=\d)/, '');
  return /^\d+$/.test(digits) ? Number(digits) : Number.POSITIVE_INFINITY;
};
const hasNumber = (item) => Number.isFinite(numberRank(item));

// 稳定兜底键：目录名 → 路径 → id，并列与重复票号都不会在刷新前后翻面。
// 它与方向无关——方向只反转主依据，不让兜底键跟着翻面，否则同一份数据换个方向就成了另一套顺序。
function compareFallback(left, right) {
  const featureDelta = featureOf(left).localeCompare(featureOf(right), 'zh-Hans-CN');
  if (featureDelta) return featureDelta;
  const pathDelta = pathOf(left).localeCompare(pathOf(right), 'zh-Hans-CN');
  if (pathDelta) return pathDelta;
  return left.id.localeCompare(right.id);
}

// 缺值永远垫底（先于方向判定）；两侧都有有效主键值时再按方向比较，并列交由 compareFallback。
function compareWith(sort, left, right) {
  const { by, direction } = sort;
  let primary = 0;
  if (by === 'number') {
    if (hasNumber(left) !== hasNumber(right)) return hasNumber(left) ? -1 : 1;
    if (hasNumber(left) && hasNumber(right)) primary = numberRank(left) - numberRank(right);
  } else {
    if (hasTime(left) !== hasTime(right)) return hasTime(left) ? -1 : 1;
    if (hasTime(left) && hasTime(right)) primary = left.updatedAt - right.updatedAt;
  }
  if (primary) return direction === 'desc' ? -primary : primary;
  return compareFallback(left, right);
}

export function orderGroups(groups, sort = DEFAULT_PARENT_SORT) {
  const { direction } = parentSortOf(sort?.parent ?? sort);
  return [...groups].sort((left, right) => compareWith({ by: 'updated', direction }, left, right));
}

export function orderChildren(children, sort = DEFAULT_CHILD_SORT) {
  const normalized = childSortOf(sort?.child ?? sort);
  return [...children].sort((left, right) => compareWith(normalized, left, right));
}
