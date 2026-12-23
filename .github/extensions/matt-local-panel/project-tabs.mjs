// 项目标签的纯派生规则：路径身份、顺序清洗与规范化顺序的候选投影。
// 服务端顺序存储与浏览器标签条共用同一份身份口径，避免 Windows/带盘符大小写规则漂移。
// 本模块不依赖 node: 或 DOM，可直接被浏览器与 Node 测试同时加载。

export const NO_PROJECT_LABEL = '未选择项目';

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

/** 标签默认显示的工作区根目录文件夹名，兼容 Windows 与 POSIX 分隔符、尾分隔符。 */
export function projectFolderName(root) {
  const normalized = normalizeProjectRoot(root);
  if (!normalized) return NO_PROJECT_LABEL;
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || normalized;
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
 * 返回 [{ root, key, label, current }]；根路径写法使用顺序文件里的首次写法。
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
  return sanitizeProjectOrder(order, platform)
    .filter((root) => candidates.has(projectRootKey(root, platform)))
    .map((root) => {
      const key = projectRootKey(root, platform);
      return {
        root,
        key,
        label: projectFolderName(root),
        current: Boolean(currentKey && key === currentKey),
        inHistory: recentKeys.has(key),
      };
    });
}

/**
 * 键盘逐位重排的纯步骤：把 root 沿给定可见顺序移动 delta（仅 ±1）一位。
 * 返回新数组与前后索引（不修改输入）；未知根、非法步长或端点越界返回 null（无操作）。
 */
export function moveProjectTabStep(order, root, delta, platform = detectPlatform()) {
  if (delta !== -1 && delta !== 1) return null;
  const list = sanitizeProjectOrder(order, platform);
  const key = projectRootKey(root, platform);
  if (!key) return null;
  const previousIndex = list.findIndex((item) => projectRootKey(item, platform) === key);
  if (previousIndex < 0) return null;
  const index = previousIndex + delta;
  if (index < 0 || index >= list.length) return null;
  const next = [...list];
  const [moved] = next.splice(previousIndex, 1);
  next.splice(index, 0, moved);
  return { order: next, previousIndex, index };
}
