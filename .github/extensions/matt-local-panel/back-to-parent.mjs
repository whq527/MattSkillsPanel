// 列表面板「回到父票」浮动按钮的纯几何计算。
// 不依赖 DOM，便于在 tests/ 下直接做单元测试，也保证宽/窄双版面共用同一套判定规则。

export const BACK_TO_PARENT_BUTTON_SIZE = 28;
export const BACK_TO_PARENT_BOTTOM_MARGIN = 12;
export const BACK_TO_PARENT_GUTTER_GAP = 6;
export const BACK_TO_PARENT_MIN_EDGE_INSET = 4;
export const BACK_TO_PARENT_TOP_PADDING = 8;

export function formatBackToParentLabel(parentTitle) {
  const title = typeof parentTitle === 'string' ? parentTitle.trim() : '';
  return title ? `回到父票：${title}` : '回到父票';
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

/**
 * 根据当前列表可视区与各分组几何信息，判定是否显示「回到父票」按钮以及目标父票与浮动坐标。
 *
 * 规则：
 * 1. 仅展开且有可见子票的分组参与判定（.unowned-section 不在 groups 中）。
 * 2. 父票锚点（父票卡片底边，或筛选隐藏父票卡片时的分组标题底边）滚出可视区顶部后才触发。
 * 3. 按钮优先贴近可视区左下角，随展开子票底部向上收拢，不跨入下一分组或归属不明确区；
 *    当剩余可见子票区高度不足以容纳按钮时隐藏。
 */
export function resolveBackToParentTarget({
  viewport,
  groups,
  buttonSize = BACK_TO_PARENT_BUTTON_SIZE,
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
  const bottomGap = Number.isFinite(marginBottom) && marginBottom >= 0 ? marginBottom : BACK_TO_PARENT_BOTTOM_MARGIN;
  const gap = Number.isFinite(gutterGap) && gutterGap >= 0 ? gutterGap : BACK_TO_PARENT_GUTTER_GAP;
  const edgeInset = Number.isFinite(minEdgeInset) && minEdgeInset >= 0 ? minEdgeInset : BACK_TO_PARENT_MIN_EDGE_INSET;

  if (viewportBottom - viewportTop < size) return null;

  const maxBottom = Math.max(viewportTop + size, viewportBottom - bottomGap);

  for (const group of groups) {
    if (!group || !group.expanded || !(group.childCount > 0)) continue;
    const { parentId, parentTitle, parentBottom, childListTop, childListBottom, childContentLeft } = group;
    if (typeof parentId !== 'string' || !parentId) continue;
    if (!Number.isFinite(parentBottom) || !Number.isFinite(childListTop) || !Number.isFinite(childListBottom)) {
      continue;
    }
    if (childListBottom <= childListTop) continue;
    // 父票锚点仍在可视区内时，不显示按钮。
    if (parentBottom > viewportTop) continue;
    // 子票列表尚未进入可视区时，不显示按钮。
    if (childListTop >= viewportBottom) continue;

    // 按钮底边贴近可视区左下，但绝不超过当前展开子票列表的底边。
    const clampedBottom = Math.min(maxBottom, childListBottom);
    const top = clampedBottom - size;
    if (top < viewportTop) continue;

    const preferredLeft = Number.isFinite(childContentLeft)
      ? childContentLeft - size - gap
      : viewportLeft + edgeInset;
    const left = Math.max(viewportLeft + edgeInset, preferredLeft);
    const title = typeof parentTitle === 'string' ? parentTitle.trim() : '';

    return {
      parentId,
      parentTitle: title,
      label: formatBackToParentLabel(title),
      top,
      left,
    };
  }

  return null;
}
