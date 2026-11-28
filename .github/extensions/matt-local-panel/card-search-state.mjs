// 正文检索的控件纪律：快照不可信时停手，并按请求序号丢弃过期响应。
// 纯状态转换，无 DOM 与网络，便于在 node:test 中以受控时序断言。

export function createBodySearchState() {
  // seq 只增不减：已结算的结果仍保留最新序号，后续乱序响应一定比它旧。
  return {
    seq: 0,
    requestId: 0,
    hits: {},
    totalHits: 0,
    unreadable: 0,
    text: '',
    viewText: '',
    searching: false,
    error: '',
  };
}

export function searchControlsUsable(snapshot = {}) {
  const { root, stale } = snapshot || {};
  return !!root && !stale;
}

function normalizeQuery(text) {
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
}

// 空检索词等价于没有检索：不占用请求序号，也不保留旧结果。
export function beginBodySearch(state = createBodySearchState(), text) {
  const seq = state.seq ?? 0;
  const trimmed = normalizeQuery(text);
  // viewText 跟着输入走：即使不发起请求，命中标记也应立刻停用。
  if (trimmed === '') return { state: { ...createBodySearchState(), seq, viewText: '' }, requestId: 0 };
  // 在途期间保留上一次结果：界面先显示旧命中再加上「正在搜索」，不清空再填满。
  const requestId = seq + 1;
  return {
    state: { ...state, seq: requestId, requestId, text: trimmed, viewText: trimmed, searching: true, error: '' },
    requestId,
  };
}

// result: { hits?, totalHits?, unreadable?, text? }；error 为非空字符串时表示本次检索失败。
// 只有「当前在途请求」的响应才被接受；先前发起的请求即使晚到也被丢弃。
export function applyBodySearchResult(state = createBodySearchState(), requestId, result = {}) {
  if (requestId === 0 || requestId !== state.requestId) return state;
  const seq = Math.max(state.seq ?? 0, requestId);
  if (result.stale) return applySnapshotStale({ ...state, seq });
  const viewText = typeof result.text === 'string' ? result.text : (state.text ?? '');
  if (result.error) {
    // 失败不冒充「没有命中」：保留上一次结算的命中，只把错误讲清楚。
    return { ...state, seq, requestId: 0, searching: false, viewText, error: String(result.error) };
  }
  return {
    ...createBodySearchState(),
    seq,
    hits: result.hits && typeof result.hits === 'object' ? { ...result.hits } : {},
    totalHits: Number.isFinite(result.totalHits) ? result.totalHits : 0,
    unreadable: Number.isFinite(result.unreadable) ? result.unreadable : 0,
    text: viewText,
    viewText,
  };
}

/**
 * 当前要展示的命中标记：只在搜索模式、快照可信、输入非空时生效。
 * 改动输入或追加一次新请求都不清掉已结算的结果——那是「保留上一次结果」，不是过期数据。
 */
export function bodyHitHits(state = createBodySearchState(), { mode, stale } = {}) {
  if (stale || mode !== 'search') return {};
  if (normalizeQuery(state.viewText) === '') return {};
  return state.hits && typeof state.hits === 'object' ? state.hits : {};
}

// 「正在搜索」跟着在途请求走：清空输入与快照过期都会把在途请求作废。
export function bodySearchBusy(state = createBodySearchState(), { mode, stale } = {}) {
  if (stale || mode !== 'search') return false;
  return state.searching === true && normalizeQuery(state.viewText) !== '';
}

// 刷新失败：清除已显示的命中，并作废在途请求，避免迟到响应把结果填回来。
export function applySnapshotStale(state = {}) {
  const seq = state.seq ?? 0;
  const idle = state.requestId === 0
    && Object.keys(state.hits ?? {}).length === 0
    && (state.totalHits ?? 0) === 0
    && (state.unreadable ?? 0) === 0
    && (state.text ?? '') === ''
    && (state.viewText ?? '') === ''
    && (state.searching ?? false) === false
    && (state.error ?? '') === '';
  return idle ? state : { ...createBodySearchState(), seq };
}
