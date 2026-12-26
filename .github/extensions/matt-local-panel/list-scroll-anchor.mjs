// 全局状态切换时保持列表阅读位置。
// 切换前记下视口顶部票据及其相对偏移；切换后优先保留该票，其次回到它的所属父票，
// 再退到旧顺序里最近仍可见的票据，都没有才回顶部。这里只做 id 与几何计算，
// 不依赖 DOM，宽/窄版面共用同一套规则。

// 回退定位到父票或邻近票据时，在滚动容器顶部留出的呼吸空间。
export const LIST_SCROLL_ANCHOR_PADDING = 8;

const isId = (value) => typeof value === 'string' && value.length > 0;
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

function usableCard(card) {
  return Boolean(card)
    && isId(card.id)
    && isFiniteNumber(card.top)
    && isFiniteNumber(card.bottom)
    && card.bottom > card.top;
}

/**
 * 记录列表视口顶部票据：第一条与视口顶边相交（bottom 超过 viewportTop）的卡片。
 * order 保留切换前所有可见卡片的渲染顺序，供原票和父票都消失时寻找邻近锚点。
 */
export function captureListAnchor({ cards = [], viewportTop } = {}) {
  if (!Array.isArray(cards) || !isFiniteNumber(viewportTop)) return null;
  const order = [];
  const seen = new Set();
  let anchor = null;
  for (const card of cards) {
    if (!usableCard(card) || seen.has(card.id)) continue;
    seen.add(card.id);
    order.push(card.id);
    if (!anchor && card.bottom > viewportTop) anchor = card;
  }
  if (!anchor) return null;
  const parentId = isId(anchor.parentId) && anchor.parentId !== anchor.id ? anchor.parentId : null;
  return {
    id: anchor.id,
    parentId,
    offset: anchor.top - viewportTop,
    order,
  };
}

/**
 * 计算切换后的 scrollTop。原始票据还在就保留原相对偏移（可以是负数，保持读到的位置）；
 * 否则依次用所属父票、旧顺序里最近的幸存票据（距离相同时优先下方那张），
 * 并把它们放在滚动容器顶部留白之后。最后把结果夹到列表边界内。
 */
export function resolveListScrollAnchor({
  anchor,
  cards = [],
  viewportTop,
  currentScrollTop,
  scrollHeight,
  clientHeight,
  topPadding = LIST_SCROLL_ANCHOR_PADDING,
} = {}) {
  const toTop = { scrollTop: 0, targetId: null, kind: 'top' };
  if (!anchor || !isId(anchor.id)) return toTop;
  if (
    !Array.isArray(cards)
    || !isFiniteNumber(viewportTop)
    || !isFiniteNumber(currentScrollTop)
    || !isFiniteNumber(scrollHeight)
    || !isFiniteNumber(clientHeight)
  ) {
    return toTop;
  }

  const byId = new Map();
  for (const card of cards) {
    if (usableCard(card) && !byId.has(card.id)) byId.set(card.id, card);
  }
  if (!byId.size) return toTop;

  const maxScrollTop = Math.max(0, scrollHeight - clientHeight);
  const padding = isFiniteNumber(topPadding) && topPadding >= 0 ? topPadding : LIST_SCROLL_ANCHOR_PADDING;
  const targetAt = (targetId, desiredOffset, kind) => {
    const target = byId.get(targetId);
    const raw = currentScrollTop + (target.top - viewportTop) - desiredOffset;
    return {
      scrollTop: Math.min(Math.max(raw, 0), maxScrollTop),
      targetId,
      kind,
    };
  };

  if (byId.has(anchor.id)) {
    const offset = isFiniteNumber(anchor.offset) ? anchor.offset : 0;
    return targetAt(anchor.id, offset, 'anchor');
  }
  if (isId(anchor.parentId) && byId.has(anchor.parentId)) {
    return targetAt(anchor.parentId, padding, 'parent');
  }

  const order = Array.isArray(anchor.order) ? anchor.order.filter(isId) : [];
  const anchorIndex = order.indexOf(anchor.id);
  if (anchorIndex >= 0) {
    for (let distance = 1; distance < order.length; distance += 1) {
      const forward = order[anchorIndex + distance];
      if (isId(forward) && byId.has(forward)) return targetAt(forward, padding, 'neighbor');
      const backward = order[anchorIndex - distance];
      if (isId(backward) && byId.has(backward)) return targetAt(backward, padding, 'neighbor');
    }
  }
  return toTop;
}
