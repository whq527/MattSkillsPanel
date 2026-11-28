// 检索流程的键盘闭环：决定 Enter 该不该导航、以及当前预览的卡片是否还该留在预览里。
// 纯判定，无 DOM 与网络：分支一旦落到客户端就很难在 node:test 里断言。

// 只在搜索模式、词条非空且有卡片算命中时，Enter 才打开首个命中。
export function primarySearchHitId({ mode, terms = [], visibleIds = [], hits = {} } = {}) {
  if (mode !== 'search' || !terms.length) return null;
  for (const id of visibleIds) {
    const count = hits[id];
    if (Number.isFinite(count) && count > 0) return id;
  }
  return null;
}

// 预览停留的条件：仍是当前选中、重算后依然可见、且文件本身还在。
// 文本筛选、药丸、状态切换与刷新都会重新算可见集合，因此不必逐条拦截各个入口。
export function previewRetained({ selectedId, visibleIds = [], exists = () => true } = {}) {
  if (!selectedId) return true;
  const visible = new Set(visibleIds);
  return visible.has(selectedId) && exists(selectedId) !== false;
}
