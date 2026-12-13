// 列表面板展开子票左侧导航浮层（「回到父票」↑ 与「跳到末尾子票」↓）的纯几何计算。
// 不依赖 DOM，便于在 tests/ 下直接做单元测试，也保证宽/窄双版面共用同一套判定规则。

import { typeVisualOf } from './type-visual.mjs';

export const BACK_TO_PARENT_BUTTON_SIZE = 28;
export const BACK_TO_PARENT_STACK_GAP = 6;
export const BACK_TO_PARENT_BOTTOM_MARGIN = 12;
export const BACK_TO_PARENT_GUTTER_GAP = 6;
export const BACK_TO_PARENT_MIN_EDGE_INSET = 4;
export const BACK_TO_PARENT_TOP_PADDING = 8;
export const BACK_TO_PARENT_BOTTOM_PADDING = 12;

export function formatBackToParentLabel(parentTitle) {
  const title = typeof parentTitle === 'string' ? parentTitle.trim() : '';
  return title ? `回到父票：${title}` : '回到父票';
}

export function formatJumpToLastChildLabel(parentTitle) {
  const title = typeof parentTitle === 'string' ? parentTitle.trim() : '';
  return title ? `跳到末尾子票：${title}` : '跳到末尾子票';
}

/**
 * 解析文件夹大框内「回到父票」应定位的具体父卡：
 * - 若当前已选中该大框内的某张子票，且该子票实际所属的父卡（parentId）在大框内可见，则优先指向那张父卡并标记需要选中；
 * - 否则回落到大框内首张可见父卡（或分组本身），仅滚动定位不强行改动当前预览选中态。
 */
export function resolveGroupParentTarget({
  groupKey,
  parents = [],
  selectedChild = null,
  fallbackTitle = '',
} = {}) {
  const normalizedFallback = typeof fallbackTitle === 'string' ? fallbackTitle.trim() : '';
  const visibleParents = Array.isArray(parents) ? parents.filter((item) => item && typeof item.id === 'string' && item.id) : [];
  if (selectedChild && typeof selectedChild.parentId === 'string' && selectedChild.parentId) {
    const owner = visibleParents.find((item) => item.id === selectedChild.parentId);
    if (owner) {
      return {
        groupKey: groupKey || owner.id,
        parentId: owner.id,
        parentTitle: (typeof owner.title === 'string' && owner.title.trim()) || normalizedFallback,
        shouldSelect: true,
      };
    }
  }
  const primary = visibleParents[0];
  if (primary) {
    return {
      groupKey: groupKey || primary.id,
      parentId: primary.id,
      parentTitle: (typeof primary.title === 'string' && primary.title.trim()) || normalizedFallback,
      shouldSelect: false,
    };
  }
  return {
    groupKey: groupKey || '',
    parentId: groupKey || '',
    parentTitle: normalizedFallback,
    shouldSelect: false,
  };
}

export function resolveScrollBehavior(prefersReducedMotion) {
  return prefersReducedMotion ? 'auto' : 'smooth';
}

export function computeBackToParentScrollTop({
  currentScrollTop,
  viewportTop,
  groupTop,
  topPadding = BACK_TO_PARENT_TOP_PADDING,
}) {
  if (!Number.isFinite(currentScrollTop) || !Number.isFinite(viewportTop) || !Number.isFinite(groupTop)) {
    return 0;
  }
  const padding = Number.isFinite(topPadding) ? topPadding : BACK_TO_PARENT_TOP_PADDING;
  return Math.max(0, currentScrollTop + (groupTop - viewportTop) - padding);
}

export function computeJumpToLastChildScrollTop({
  currentScrollTop,
  viewportTop,
  viewportBottom,
  targetTop,
  targetBottom,
  topPadding = BACK_TO_PARENT_TOP_PADDING,
  bottomPadding = BACK_TO_PARENT_BOTTOM_PADDING,
}) {
  if (
    !Number.isFinite(currentScrollTop)
    || !Number.isFinite(viewportTop)
    || !Number.isFinite(viewportBottom)
    || !Number.isFinite(targetTop)
    || !Number.isFinite(targetBottom)
  ) {
    return 0;
  }
  const topPad = Number.isFinite(topPadding) ? topPadding : BACK_TO_PARENT_TOP_PADDING;
  const bottomPad = Number.isFinite(bottomPadding) ? bottomPadding : BACK_TO_PARENT_BOTTOM_PADDING;
  const viewportHeight = viewportBottom - viewportTop;
  const targetHeight = targetBottom - targetTop;
  // 末尾子票卡片本身高于可视区时，对齐其顶部以完整露出标题与状态徽标。
  if (viewportHeight <= 0 || targetHeight + topPad + bottomPad > viewportHeight) {
    return Math.max(0, currentScrollTop + (targetTop - viewportTop) - topPad);
  }
  return Math.max(0, currentScrollTop + (targetBottom - viewportBottom) + bottomPad);
}

/**
 * 根据当前列表可视区与各分组几何信息，判定是否显示左侧浮动导航（回到父票 ↑ / 跳到末尾子票 ↓）、
 * 目标父票及浮层坐标。
 *
 * 规则：
 * 1. 仅展开且有可见子票的分组参与判定（.unowned-section 不在 groups 中）。
 * 2. showUp：父票锚点（父票卡片底边，或筛选隐藏父票卡片时的分组标题底边）滚出可视区顶部。
 * 3. showDown：该分组展开的子票列表延伸到可视区底部之外（末尾子票尚未完全进入可视区）。
 * 4. 浮层优先贴近可视区左下角，并严格夹紧在当前分组 .child-list 的可见纵向范围内，
 *    不遮挡父票卡片、不跨入下一分组；多分组同时可见时取可见子票高度最大的分组。
 */
export function resolveBackToParentTarget({
  viewport,
  groups,
  buttonSize = BACK_TO_PARENT_BUTTON_SIZE,
  buttonGap = BACK_TO_PARENT_STACK_GAP,
  marginBottom = BACK_TO_PARENT_BOTTOM_MARGIN,
  gutterGap = BACK_TO_PARENT_GUTTER_GAP,
  minEdgeInset = BACK_TO_PARENT_MIN_EDGE_INSET,
}) {
  if (!viewport || !Array.isArray(groups) || !groups.length) return null;
  const { top: viewportTop, bottom: viewportBottom, left: viewportLeft } = viewport;
  if (!Number.isFinite(viewportTop) || !Number.isFinite(viewportBottom) || !Number.isFinite(viewportLeft)) {
    return null;
  }
  if (viewportBottom <= viewportTop) return null;

  const size = Number.isFinite(buttonSize) && buttonSize > 0 ? buttonSize : BACK_TO_PARENT_BUTTON_SIZE;
  const stackGap = Number.isFinite(buttonGap) && buttonGap >= 0 ? buttonGap : BACK_TO_PARENT_STACK_GAP;
  const bottomGap = Number.isFinite(marginBottom) && marginBottom >= 0 ? marginBottom : BACK_TO_PARENT_BOTTOM_MARGIN;
  const gap = Number.isFinite(gutterGap) && gutterGap >= 0 ? gutterGap : BACK_TO_PARENT_GUTTER_GAP;
  const edgeInset = Number.isFinite(minEdgeInset) && minEdgeInset >= 0 ? minEdgeInset : BACK_TO_PARENT_MIN_EDGE_INSET;

  if (viewportBottom - viewportTop < size) return null;

  let best = null;
  let bestVisibleHeight = -1;

  for (const group of groups) {
    if (!group || !group.expanded || !(group.childCount > 0)) continue;
    const {
      groupKey,
      parentId,
      parentTitle,
      parentKind,
      parentTicketType,
      groupTitle,
      shouldSelect = false,
      parentBottom,
      childListTop,
      childListBottom,
      childContentLeft,
    } = group;
    const resolvedGroupKey = typeof groupKey === 'string' && groupKey ? groupKey : parentId;
    if (typeof resolvedGroupKey !== 'string' || !resolvedGroupKey) continue;
    if (!Number.isFinite(parentBottom) || !Number.isFinite(childListTop) || !Number.isFinite(childListBottom)) {
      continue;
    }
    if (childListBottom <= childListTop) continue;

    const visibleTop = Math.max(viewportTop, childListTop);
    const visibleBottom = Math.min(viewportBottom, childListBottom);
    const visibleHeight = visibleBottom - visibleTop;
    if (visibleHeight < size) continue;

    const showUp = parentBottom <= viewportTop;
    const showDown = childListBottom > viewportBottom;
    if (!showUp && !showDown) continue;

    const count = (showUp ? 1 : 0) + (showDown ? 1 : 0);
    const stackHeight = count === 2 ? size * 2 + stackGap : size;
    if (visibleHeight < stackHeight) continue;

    const maxBottom = Math.max(viewportTop + stackHeight, viewportBottom - bottomGap);
    const clampedBottom = Math.min(maxBottom, childListBottom);
    const top = clampedBottom - stackHeight;
    if (top < visibleTop) continue;

    if (visibleHeight <= bestVisibleHeight) continue;

    const preferredLeft = Number.isFinite(childContentLeft)
      ? childContentLeft - size - gap
      : viewportLeft + edgeInset;
    const left = Math.max(viewportLeft + edgeInset, preferredLeft);
    const title = typeof parentTitle === 'string' ? parentTitle.trim() : '';
    const bottomTitle = typeof groupTitle === 'string' && groupTitle.trim() ? groupTitle.trim() : title;

    bestVisibleHeight = visibleHeight;
    best = {
      groupKey: resolvedGroupKey,
      parentId: typeof parentId === 'string' && parentId ? parentId : resolvedGroupKey,
      parentTitle: title,
      type: typeVisualOf(parentKind ? { kind: parentKind } : { ticketType: parentTicketType }),
      shouldSelect: Boolean(shouldSelect),
      label: formatBackToParentLabel(title),
      bottomLabel: formatJumpToLastChildLabel(bottomTitle),
      showUp,
      showDown,
      top,
      left,
    };
  }

  return best;
}
