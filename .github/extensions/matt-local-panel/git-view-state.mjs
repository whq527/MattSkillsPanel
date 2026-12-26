// 「Git」视图的纯状态与过滤函数：无 DOM、无 Node 依赖，浏览器与测试共用。

export const GIT_SUBTABS = Object.freeze(['uncommitted', 'history']);

export const GIT_REPO_STATES = Object.freeze([
  'ready',
  'unborn',
  'not-a-repo',
  'git-unavailable',
  'git-error',
  'subdir-missing',
]);

export const GIT_UNCOMMITTED_GROUPS = Object.freeze([
  Object.freeze({ id: 'conflict', label: '合并冲突' }),
  Object.freeze({ id: 'staged', label: '已暂存' }),
  Object.freeze({ id: 'unstaged', label: '未暂存' }),
  Object.freeze({ id: 'untracked', label: '未跟踪' }),
]);

export const GIT_STATUS_CODE_LABELS = Object.freeze({
  U: '合并冲突',
  M: '已修改',
  A: '新增',
  D: '已删除',
  R: '重命名',
  C: '复制',
  '?': '未跟踪',
});

export const DEFAULT_WORKTREE_FALLBACK_MESSAGE = '原观测工作树已失效或不可访问，已自动回退到当前项目工作树。';

const SWITCHER_REPO_STATES = new Set(['ready', 'unborn', 'subdir-missing']);

export function createGitViewState() {
  return {
    root: null,
    status: 'idle', // idle | loading | ready | stale | error
    error: null,
    data: null,
    worktreeId: null,
    worktreeMenuOpen: false,
    subtab: 'uncommitted',
    filter: '',
    selectedEntry: null, // { group, path } | null
    historyQuery: '',
    historySelectedHash: null,
    historySelectedFile: null,
    metaOpen: false,
    wrap: false,
    splits: { u: null, h: null, hf: null },
    scroll: { listTop: 0, diffTop: 0, historyListTop: 0, historyFilesTop: 0, windowY: 0 },
    fallbackNotice: null,
    requests: {
      status: 0,
      diff: 0,
      commits: 0,
      commitDetail: 0,
      commitDiff: 0,
    },
  };
}

// 切换顶栏当前项目后的整体复位：清空旧项目状态，并递增全部作用域请求代数作废在途响应。
export function resetGitViewState(state) {
  state.root = null;
  state.status = 'idle';
  state.error = null;
  state.data = null;
  state.worktreeId = null;
  state.worktreeMenuOpen = false;
  state.subtab = 'uncommitted';
  state.filter = '';
  state.selectedEntry = null;
  state.historyQuery = '';
  state.historySelectedHash = null;
  state.historySelectedFile = null;
  state.metaOpen = false;
  state.wrap = false;
  state.splits = { u: null, h: null, hf: null };
  state.scroll = { listTop: 0, diffTop: 0, historyListTop: 0, historyFilesTop: 0, windowY: 0 };
  state.fallbackNotice = null;
  for (const key of Object.keys(state.requests)) {
    state.requests[key] += 1;
  }
  return state;
}

export function markGitViewStale(state) {
  if (state.status === 'ready' || state.status === 'error') {
    state.status = 'stale';
  }
  return state;
}

export function shouldLoadGitOnEnter(state) {
  return state.status === 'idle' || state.status === 'stale';
}

export function beginGitRequest(state, scope) {
  state.requests[scope] = (state.requests[scope] || 0) + 1;
  return state.requests[scope];
}

export function isGitRequestCurrent(state, scope, generation) {
  return state.requests[scope] === generation;
}

export function splitGitPath(relPath) {
  const value = String(relPath ?? '');
  const index = value.lastIndexOf('/');
  if (index < 0) return { dir: '', name: value };
  return {
    dir: value.slice(0, index + 1),
    name: value.slice(index + 1),
  };
}

// 本地多词路径过滤：空白分隔多词需同时命中（不分大小写），支持匹配 path 与 oldPath；
// 严格按「合并冲突 → 已暂存 → 未暂存 → 未跟踪」顺序返回，并自动隐藏空分组。
export function filterUncommittedGroups(groups, query) {
  const source = groups && typeof groups === 'object' ? groups : {};
  const tokens = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const result = [];

  for (const def of GIT_UNCOMMITTED_GROUPS) {
    const rawItems = Array.isArray(source[def.id]) ? source[def.id] : [];
    const entries = tokens.length === 0
      ? rawItems
      : rawItems.filter((item) => {
        const haystack = `${item.path || ''} ${item.oldPath || ''}`.toLowerCase();
        return tokens.every((token) => haystack.includes(token));
      });
    if (entries.length > 0) {
      result.push({
        id: def.id,
        label: def.label,
        entries,
        totalInGroup: rawItems.length,
      });
    }
  }
  return result;
}

export function reconcileSelectedEntry(groups, selectedEntry) {
  if (!selectedEntry || !selectedEntry.group || !selectedEntry.path) {
    return { found: false, entry: null };
  }
  const items = Array.isArray(groups?.[selectedEntry.group]) ? groups[selectedEntry.group] : [];
  const match = items.find((item) => item.path === selectedEntry.path) || null;
  return { found: Boolean(match), entry: match };
}

export function formatGitBranchLabel(data) {
  if (!data) return 'HEAD';
  if (data.detached) return `detached @ ${data.shortHead || 'HEAD'}`;
  if (data.branch) return data.branch;
  return 'HEAD';
}

export function getGitBranchCopyText(data) {
  if (!data) return '';
  if (data.detached) return data.shortHead || data.head || '';
  return data.branch || '';
}

export function summarizeGitStatus(data) {
  if (!data) {
    return { kind: 'clean', conflictCount: 0, totalCount: 0, shownCount: 0, entriesTruncated: false };
  }
  const conflictCount = data.counts?.conflict || 0;
  const totalCount = data.counts?.total || 0;
  const shownCount = data.counts?.shown || totalCount;
  const entriesTruncated = Boolean(data.entriesTruncated);

  if (data.repoState === 'unborn' && totalCount === 0) {
    return { kind: 'unborn', conflictCount: 0, totalCount: 0, shownCount: 0, entriesTruncated: false };
  }
  if (data.isClean || totalCount === 0) {
    return { kind: 'clean', conflictCount: 0, totalCount: 0, shownCount: 0, entriesTruncated: false };
  }
  return { kind: 'dirty', conflictCount, totalCount, shownCount, entriesTruncated };
}

export function shouldShowWorktreeSwitcher(data) {
  if (!data || !SWITCHER_REPO_STATES.has(data.repoState)) return false;
  return Array.isArray(data.worktrees) && data.worktrees.length >= 2;
}

export function findObservedWorktree(data, worktreeId = null) {
  if (!data || !Array.isArray(data.worktrees) || data.worktrees.length === 0) return null;
  const targetId = worktreeId || data.observedWorktreeId || data.currentWorktreeId || null;
  if (targetId) {
    const matched = data.worktrees.find((item) => item.id === targetId);
    if (matched) return matched;
  }
  return data.worktrees.find((item) => item.isCurrent) || data.worktrees[0] || null;
}

export function isObservingOtherWorktree(data, worktreeId = null) {
  if (!data || !data.currentWorktreeId) return false;
  const activeId = worktreeId || data.observedWorktreeId || null;
  return Boolean(activeId && activeId !== data.currentWorktreeId);
}

export function formatWorktreeLabel(worktree) {
  if (!worktree) return 'HEAD';
  if (worktree.detached) {
    const shortHash = worktree.shortHead || (worktree.head ? worktree.head.slice(0, 7) : 'HEAD');
    return `detached @ ${shortHash}`;
  }
  if (worktree.branch) return worktree.branch;
  return '（空分支）';
}

export function getWorktreeBadges(worktree, observedWorktreeId) {
  if (!worktree) return [];
  const badges = [
    { kind: 'plain', label: worktree.isMain ? '主工作树' : '关联' },
  ];
  if (worktree.isCurrent) {
    badges.push({ kind: 'cur', label: '当前项目' });
  }
  if (observedWorktreeId && worktree.id === observedWorktreeId) {
    badges.push({ kind: 'obs', label: '观测中' });
  }
  if (worktree.locked) {
    badges.push({ kind: 'lock', label: '已锁定' });
  }
  if (worktree.prunable || worktree.available === false) {
    badges.push({ kind: 'bad', label: '已失效' });
  }
  return badges;
}

function invalidateGitRequests(state) {
  for (const key of Object.keys(state.requests)) {
    state.requests[key] += 1;
  }
}

function resetWorktreeScopedFields(state) {
  state.worktreeMenuOpen = false;
  state.selectedEntry = null;
  state.historySelectedHash = null;
  state.historySelectedFile = null;
  state.metaOpen = false;
  state.scroll = { listTop: 0, diffTop: 0, historyListTop: 0, historyFilesTop: 0, windowY: 0 };
  invalidateGitRequests(state);
}

// 切换观测工作树：仅更新 Git 视图内的 worktreeId 与工作树相关选态，绝不动当前项目 root、布局偏好或持久存储。
export function applyGitWorktreeSwitch(state, nextWorktreeId) {
  state.worktreeId = nextWorktreeId || null;
  state.fallbackNotice = null;
  resetWorktreeScopedFields(state);
  return state;
}

export function isWorktreeUnavailableError(error) {
  return Boolean(error && typeof error === 'object' && error.code === 'WORKTREE_UNAVAILABLE');
}

// 观测工作树失效回退：复位到当前项目工作树（worktreeId = null），清空选态并设置顶部非阻塞提示。
export function applyGitWorktreeFallback(state, message) {
  state.worktreeId = null;
  state.fallbackNotice = typeof message === 'string' && message.trim()
    ? message.trim()
    : DEFAULT_WORKTREE_FALLBACK_MESSAGE;
  resetWorktreeScopedFields(state);
  return state;
}
