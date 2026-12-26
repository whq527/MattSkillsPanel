// 「更多」筛选浮层的位置：贴在状态工具栏下方，并夹进视口，窄窗与矮窗都不裁切控件。
const MENU_MARGIN = 8;
const MENU_GAP = 4;
const MENU_MIN_WIDTH = 200;
const MENU_MIN_HEIGHT = 120;

export function placeCardFilterMenu({ anchor, viewport }) {
  const maxWidth = Math.max(0, viewport.width - MENU_MARGIN * 2);
  const width = Math.min(Math.max(MENU_MIN_WIDTH, anchor.width), maxWidth);
  const maxLeft = Math.max(MENU_MARGIN, viewport.width - width - MENU_MARGIN);
  const left = Math.min(Math.max(anchor.left, MENU_MARGIN), maxLeft);
  const maxTop = Math.max(MENU_MARGIN, viewport.height - MENU_MARGIN - MENU_MIN_HEIGHT);
  const top = Math.min(Math.max(anchor.bottom + MENU_GAP, MENU_MARGIN), maxTop);
  const maxHeight = Math.max(0, viewport.height - top - MENU_MARGIN);
  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(width),
    maxHeight: Math.round(maxHeight),
  };
}
