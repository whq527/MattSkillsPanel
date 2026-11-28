// 正文检索的控件纪律：快照不可信时停手，并按请求序号丢弃过期响应。
// 纯状态转换，无 DOM 与网络，便于在 node:test 中以受控时序断言。

export function createBodySearchState() {
  // seq 只增不减：已结算的结果仍保留最新序号，后续乱序响应一定比它旧。
  return { seq: 0, requestId: 0, hits: {}, totalHits: 0, unreadable: 0, text: '' };
}

export function searchControlsUsable(snapshot = {}) {
  const { root, stale } = snapshot || {};
  return !!root && !stale;
}

// 空检索词等价于没有检索：不占用请求序号，也不保留旧结果。
export function beginBodySearch(state = createBodySearchState(), text) {
  const trimmed = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  const seq = state.seq ?? 0;
  if (trimmed === '') return { state: { ...createBodySearchState(), seq }, requestId: 0 };
  const requestId = seq + 1;
  return { state: { ...state, seq: requestId, requestId, text: trimmed }, requestId };
}

// result: { hits?, totalHits?, unreadable?, text? }
// 只有「当前在途请求」的响应才被接受；先前发起的请求即使晚到也被丢弃。
export function applyBodySearchResult(state = createBodySearchState(), requestId, result = {}) {
  if (requestId === 0 || requestId !== state.requestId) return state;
  const seq = Math.max(state.seq ?? 0, requestId);
  if (result.stale) return applySnapshotStale({ ...state, seq });
  return {
    ...createBodySearchState(),
    seq,
    hits: result.hits && typeof result.hits === 'object' ? { ...result.hits } : {},
    totalHits: Number.isFinite(result.totalHits) ? result.totalHits : 0,
    unreadable: Number.isFinite(result.unreadable) ? result.unreadable : 0,
    text: typeof result.text === 'string' ? result.text : (state.text ?? ''),
  };
}

// 刷新失败：清除已显示的命中，并作废在途请求，避免迟到响应把结果填回来。
export function applySnapshotStale(state = {}) {
  const seq = state.seq ?? 0;
  const idle = state.requestId === 0
    && Object.keys(state.hits ?? {}).length === 0
    && (state.totalHits ?? 0) === 0
    && (state.unreadable ?? 0) === 0
    && (state.text ?? '') === '';
  return idle ? state : { ...createBodySearchState(), seq };
}
