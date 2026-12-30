// 项目标签的纯派生规则：路径身份、顺序清洗与规范化顺序的候选投影。
// 服务端顺序存储与浏览器标签条共用同一份身份口径，避免 Windows/带盘符大小写规则漂移。
// 本模块不依赖 node: 或 DOM，可直接被浏览器与 Node 测试同时加载。

import { NO_WORKSPACE_LABEL, workspaceLabel } from './directory-control.mjs';

export { NO_WORKSPACE_LABEL as NO_PROJECT_LABEL };

export function projectBadgeLabels(data) {
  const compact = n => n > 99 ? '...' : String(n);
  const badges = [];
  const { parents, tickets } = data?.tasks ?? {};
  if (parents || tickets) badges.push({
    kind: 'tasks',
    text: `${compact(parents)}[${compact(tickets)}]`,
    title: `未处理父票 ${parents}，未处理子票 ${tickets}`,
  });
  if (data?.git > 0) badges.push({
    kind: 'git', text: compact(data.git), title: `Git 未提交文件 ${data.git}`,
  });
  return badges;
}

// 每个标签只保留最新请求。切换项目时优先处理，移除后丢弃迟到的响应。
export function createProjectBadgeQueue(load, publish) {
  const entries = new Map();
  let active = 0;
  let paused = false;

  async function read(entry) {
    active++;
    entry.pending = false;
    entry.running = true;
    try {
      let result;
      try { result = await load(entry.root); } catch { result = null; }
      if (entries.get(entry.key) !== entry || entry.pending) return;
      const labels = projectBadgeLabels(result);
      if (labels.length === entry.labels.length && labels.every((label, i) => label.title === entry.labels[i].title)) return;
      entry.labels = labels;
      publish(entry.root, entry.labels);
    } finally {
      active--;
      entry.running = false;
      pump();
    }
  }

  function pump() {
    if (paused) return;
    const ready = [...entries.values()].filter(item => item.pending && !item.running);
    ready.sort((a, b) => Number(b.current) - Number(a.current));
    for (const entry of ready) {
      if (active >= 2) break;
      void read(entry);
    }
  }

  return {
    sync(tabs, refresh = 'new') {
      const keys = new Set(tabs.map(tab => tab.key));
      for (const key of entries.keys()) if (!keys.has(key)) entries.delete(key);
      for (const { key, root, current } of tabs) {
        const entry = entries.get(key) ?? { key, root, pending: true, labels: [] };
        entry.current = current;
        if ((refresh === 'all' && !entry.running) || (refresh === 'current' && current)) entry.pending = true;
        entries.set(key, entry);
      }
      queueMicrotask(pump);
    },
    labels: key => entries.get(key)?.labels ?? [],
    pause(value) { paused = value; },
    dispose() { entries.clear(); paused = true; },
  };
}

function detectPlatform() {
  const fromProcess = typeof globalThis.process?.platform === 'string' ? globalThis.process.platform : '';
  if (fromProcess) return fromProcess;
  const navigatorObj = globalThis.navigator;
  const hint = `${navigatorObj?.userAgentData?.platform || ''} ${navigatorObj?.platform || ''}`;
  if (/win/i.test(hint)) return 'win32';
  if (/mac/i.test(hint)) return 'darwin';
  return 'linux';
}

/** 只做 trim 与字符串校验；非法或空串返回 ''。 */
export function normalizeProjectRoot(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * 路径身份键：Windows 平台或形如带盘符的路径大小写不敏感；其他平台大小写敏感。
 * 与 recent-workspaces.mjs 的比较口径一致（顺序端已改为复用本函数）。
 */
export function projectRootKey(value, platform = detectPlatform()) {
  const normalized = normalizeProjectRoot(value);
  if (!normalized) return '';
  if (platform === 'win32' || /^[a-zA-Z]:[\\/]/.test(normalized)) return normalized.toLowerCase();
  return normalized;
}

/** 清洗根目录字符串数组：trim、丢弃非字符串/空串、按路径身份去重并保留首次写法；不设条数上限。 */
export function sanitizeProjectOrder(rawList, platform = detectPlatform()) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const result = [];
  for (const item of rawList) {
    const normalized = normalizeProjectRoot(item);
    if (!normalized) continue;
    const key = projectRootKey(normalized, platform);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

/** 给定根目录列表（按路径身份比较）是否已包含某个根目录。 */
export function includesProjectRoot(roots, root, platform = detectPlatform()) {
  const key = projectRootKey(root, platform);
  if (!key) return false;
  return sanitizeProjectOrder(roots, platform).some((item) => projectRootKey(item, platform) === key);
}

function rootSeparator(root) {
  const backslashes = (root.match(/\\/g) || []).length;
  const slashes = (root.match(/\//g) || []).length;
  if (!backslashes) return '/';
  if (!slashes) return '\\';
  return root.lastIndexOf('\\') > root.lastIndexOf('/') ? '\\' : '/';
}

// 根路径拆成「文件夹名 + 祖先段」；盘符与 POSIX 根段都作为最上层祖先保留，方便必要时区分。
function describeRootSegments(root) {
  const normalized = normalizeProjectRoot(root);
  const parts = normalized ? normalized.split(/[\\/]+/).filter(Boolean) : [];
  const name = workspaceLabel(normalized);
  const parents = parts.length && name === parts.at(-1) ? parts.slice(0, -1) : [];
  return { name, parents, sep: rootSeparator(normalized) };
}

function parentChainAt(entry, depth) {
  if (!entry.parents.length) return '';
  return entry.parents.slice(-Math.min(depth, entry.parents.length)).join(entry.sep);
}

function isCaseInsensitiveRoot(root, platform) {
  return platform === 'win32' || /^[a-zA-Z]:[\\/]/.test(root);
}

/**
 * 纯标签文案模型：默认只取文件夹名；只有不同路径的文件夹名相同时，
 * 才为这个重名组逐级向上找「最短且能与其他每个同组成员区分」的父目录链（必要时带到盘符/根）。
 * 冲突消失后重新调用即恢复只显示文件夹名。返回与输入清洗结果对齐的
 * [{ root, key, name, parent, display }]，display 形如「文件夹名 · 父链」或仅文件夹名。
 */
export function projectTabLabelModels(rawRoots, platform = detectPlatform()) {
  const roots = sanitizeProjectOrder(rawRoots, platform);
  const entries = roots.map((root) => {
    const parsed = describeRootSegments(root);
    return {
      root,
      key: projectRootKey(root, platform),
      name: parsed.name,
      parents: parsed.parents,
      sep: parsed.sep,
      fold: isCaseInsensitiveRoot(root, platform),
    };
  });
  const contexts = new Array(entries.length).fill('');
  const groups = new Map();
  entries.forEach((entry, index) => {
    const groupKey = entry.fold ? entry.name.toLowerCase() : entry.name;
    if (!groups.has(groupKey)) groups.set(groupKey, []);
    groups.get(groupKey).push(index);
  });
  const sameChain = (leftIndex, leftChain, rightIndex, rightChain) => {
    const fold = entries[leftIndex].fold || entries[rightIndex].fold;
    return (fold ? leftChain.toLowerCase() : leftChain) === (fold ? rightChain.toLowerCase() : rightChain);
  };
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const pending = new Set(group);
    const maxDepth = Math.max(...group.map((index) => entries[index].parents.length));
    for (let depth = 1; depth <= maxDepth && pending.size; depth += 1) {
      const chains = new Map(group.map((index) => [index, parentChainAt(entries[index], depth)]));
      for (const index of [...pending]) {
        const mine = chains.get(index);
        if (!mine) continue;
        const distinct = group.every((other) => other === index || !sameChain(index, mine, other, chains.get(other)));
        if (distinct) {
          contexts[index] = mine;
          pending.delete(index);
        }
      }
    }
    for (const index of pending) {
      contexts[index] = parentChainAt(entries[index], entries[index].parents.length);
    }
  }
  return entries.map((entry, index) => {
    const parent = contexts[index];
    return {
      root: entry.root,
      key: entry.key,
      name: entry.name,
      parent,
      display: parent ? `${entry.name} · ${parent}` : entry.name,
    };
  });
}

/** 候选集 = 最近工作区历史 ∪ 当前项目，按路径身份去重。 */
export function projectCandidates(recentWorkspaces, currentRoot, platform = detectPlatform()) {
  const current = normalizeProjectRoot(currentRoot);
  return sanitizeProjectOrder(
    [...(Array.isArray(recentWorkspaces) ? recentWorkspaces : []), ...(current ? [current] : [])],
    platform,
  );
}

/**
 * 标签条显示模型：只信规范化项目顺序，取其中仍在候选集内的条目，保持顺序原样。
 * 返回 [{ root, key, label, parent, display, current, inHistory }]；根路径写法使用顺序文件里的首次写法。
 */
export function visibleProjectTabs({ order, recentWorkspaces = [], currentRoot = null, platform = detectPlatform() } = {}) {
  const candidates = new Set(projectCandidates(recentWorkspaces, currentRoot, platform).map((root) => projectRootKey(root, platform)));
  // 「移除最近工作区」只对确实还在最近历史里的标签显示 ×；当前项目被移除后仍是候选，但不再是历史项。
  const recentKeys = new Set(
    (Array.isArray(recentWorkspaces) ? recentWorkspaces : [])
      .map((root) => projectRootKey(root, platform))
      .filter(Boolean),
  );
  const currentKey = projectRootKey(currentRoot, platform);
  const visibleRoots = sanitizeProjectOrder(order, platform).filter((root) => candidates.has(projectRootKey(root, platform)));
  const labels = projectTabLabelModels(visibleRoots, platform);
  return labels.map((label) => ({
    root: label.root,
    key: label.key,
    label: label.name,
    parent: label.parent,
    display: label.display,
    current: Boolean(currentKey && label.key === currentKey),
    inHistory: recentKeys.has(label.key),
  }));
}

/**
 * 默认顺序（仅用于「恢复默认顺序」项可见性；服务端恢复时自己按当时历史重算）：
 * 最近历史最新在前；当前项目不在历史里时补在最前。
 */
export function projectDefaultOrder(recentWorkspaces = [], currentRoot = null, platform = detectPlatform()) {
  const recent = sanitizeProjectOrder(recentWorkspaces, platform);
  const current = normalizeProjectRoot(currentRoot);
  if (!current) return recent;
  if (includesProjectRoot(recent, current, platform)) return recent;
  return sanitizeProjectOrder([current, ...recent], platform);
}

/**
 * 恢复默认项可见性：至少有一个候选，且按当前确认顺序渲染出来的标签顺序
 * 与按最近历史/当前项目派生的默认列表按路径身份逐位不同。空态或相等时隐藏。
 */
export function shouldShowResetProjectOrder({
  order = [],
  recentWorkspaces = [],
  currentRoot = null,
  platform = detectPlatform(),
} = {}) {
  const defaultOrder = projectDefaultOrder(recentWorkspaces, currentRoot, platform);
  if (!defaultOrder.length) return false;
  const visible = visibleProjectTabs({ order, recentWorkspaces, currentRoot, platform });
  if (visible.length !== defaultOrder.length) return true;
  return visible.some(
    (tab, index) => projectRootKey(tab.root, platform) !== projectRootKey(defaultOrder[index], platform),
  );
}

/**
 * 键盘逐位重排的纯步骤：把 root 沿给定可见顺序移动 delta（仅 ±1）一位。
 * 返回新数组与前后索引（不修改输入）；未知根、非法步长或端点越界返回 null（无操作）。
 */
export function moveProjectTabStep(order, root, delta, platform = detectPlatform()) {
  if (delta !== -1 && delta !== 1) return null;
  const moved = moveRoot(order, root, (fromIndex, length) => {
    const index = fromIndex + delta;
    return index < 0 || index >= length ? null : index;
  }, platform);
  return moved ? { order: moved.order, previousIndex: moved.fromIndex, index: moved.index } : null;
}

/**
 * 鼠标/触控笔/触屏拖动的纯落点规则：只在当前可见的剩余标签几何上计算。
 * rects 为剩余标签（不含被拖源与占位）按 DOM 顺序的矩形；指针横坐标到达某标签中点前就插到它前面，
 * 否则最后。返回 0..rects.length。
 */
export function projectDragInsertionIndex(rects, pointerX) {
  if (!Array.isArray(rects)) return 0;
  for (let index = 0; index < rects.length; index += 1) {
    const rect = rects[index];
    if (!rect) continue;
    if (pointerX < rect.left + rect.width / 2) return index;
  }
  return rects.length;
}

/**
 * 拖放落定后的完整顺序：把 root 从已确认顺序取出后插到 targetIndex（夹在 0..length-1）。
 * 位置不变时 changed 为 false（调用方不得发保存请求）；未知/空 root 或非有限目标返回 null。
 * 输入数组不被修改，保留各根路径的已存储写法。
 */
export function moveProjectTabToIndex(order, root, targetIndex, platform = detectPlatform()) {
  const rawIndex = Number(targetIndex);
  if (!Number.isFinite(rawIndex)) return null;
  const moved = moveRoot(order, root, (fromIndex, length) => Math.max(0, Math.min(length - 1, Math.trunc(rawIndex))), platform);
  return moved
    ? { order: moved.order, fromIndex: moved.fromIndex, index: moved.index, changed: moved.index !== moved.fromIndex }
    : null;
}

/**
 * 按路径身份定位 root 并移动到 insertAt(fromIndex, length) 给出的位置；
 * root 未知/为空或 insertAt 返回 null 时返回 null（无操作），不修改输入数组。
 */
function moveRoot(order, root, insertAt, platform) {
  const list = sanitizeProjectOrder(order, platform);
  const key = projectRootKey(root, platform);
  if (!key) return null;
  const fromIndex = list.findIndex((item) => projectRootKey(item, platform) === key);
  if (fromIndex < 0) return null;
  const index = insertAt(fromIndex, list.length);
  if (!Number.isInteger(index) || index < 0 || index >= list.length) return null;
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(index, 0, moved);
  return { order: next, fromIndex, index };
}
