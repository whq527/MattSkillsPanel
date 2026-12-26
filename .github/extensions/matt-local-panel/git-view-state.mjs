// 「Git」视图的纯状态与过滤函数：无 DOM、无 Node 依赖，浏览器与测试共用。

export const GIT_SUBTABS = Object.freeze(['uncommitted', 'history']);

export const GIT_NARROW_BREAKPOINT = 800;

export const GIT_NARROW_HINT_TEXT = '窄栏仅展示未提交文件清单；如需查看 Diff 或历史，请在宽屏 / 全页入口打开。';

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
  T: '类型变更',
  '?': '未跟踪',
});

export const DEFAULT_WORKTREE_FALLBACK_MESSAGE = '原观测工作树已失效或不可访问，已自动回退到当前项目工作树。';

const SWITCHER_REPO_STATES = new Set(['ready', 'unborn', 'subdir-missing']);

export const GIT_SPLIT_DEFAULTS = Object.freeze({
  u: 320,
  uCompact: 280,
  h: 38,
  hf: 260,
  hfCompact: 200,
});

export const GIT_DIFF_SCOPE_LABELS = Object.freeze({
  staged: '已暂存变更 · 暂存区 vs HEAD',
  unstaged: '未暂存变更 · 工作区 vs 暂存区',
  untracked: '未跟踪文件（只读预览）',
  conflict: '合并冲突 · 工作区文本（含冲突标记）',
});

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
    diffStatus: 'idle', // idle | loading | ready | error
    diffData: null,
    diffError: null,
    diffTargetKey: null,
    historyStatus: 'idle', // idle | loading | loading-more | ready | stale | error
    historyError: null,
    historyCommits: [],
    historyHasMore: false,
    historySearchTruncated: false,
    historyScannedCount: 0,
    historyQuery: '',
    historyAppliedQuery: '',
    historySelectedHash: null,
    historyDetailStatus: 'idle', // idle | loading | ready | error
    historyDetail: null,
    historyDetailError: null,
    historySelectedFile: null,
    historyDiffStatus: 'idle', // idle | loading | ready | error
    historyDiffData: null,
    historyDiffError: null,
    historyDiffTargetKey: null,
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
  state.diffStatus = 'idle';
  state.diffData = null;
  state.diffError = null;
  state.diffTargetKey = null;
  state.historyStatus = 'idle';
  state.historyError = null;
  state.historyCommits = [];
  state.historyHasMore = false;
  state.historySearchTruncated = false;
  state.historyScannedCount = 0;
  state.historyQuery = '';
  state.historyAppliedQuery = '';
  state.historySelectedHash = null;
  state.historyDetailStatus = 'idle';
  state.historyDetail = null;
  state.historyDetailError = null;
  state.historySelectedFile = null;
  state.historyDiffStatus = 'idle';
  state.historyDiffData = null;
  state.historyDiffError = null;
  state.historyDiffTargetKey = null;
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

// 作废未提交 Diff 与提交历史缓存，同时保留选中项（selectedEntry / historySelectedHash / historySelectedFile），
// 确保重新进入 Git 视图或跨二级页签切换时重新拉取最新数据。
export function invalidateGitCaches(state) {
  state.diffStatus = 'idle';
  state.diffData = null;
  state.diffError = null;
  state.diffTargetKey = null;
  if (state.historyStatus !== 'idle') {
    state.historyStatus = 'stale';
  }
  state.historyError = null;
  state.historyDetailStatus = 'idle';
  state.historyDetail = null;
  state.historyDetailError = null;
  state.historyDiffStatus = 'idle';
  state.historyDiffData = null;
  state.historyDiffError = null;
  state.historyDiffTargetKey = null;
  state.requests.diff += 1;
  state.requests.commits += 1;
  state.requests.commitDetail += 1;
  state.requests.commitDiff += 1;
  return state;
}

export function markGitViewStale(state) {
  if (state.status === 'ready' || state.status === 'error' || state.status === 'stale') {
    state.status = 'stale';
    invalidateGitCaches(state);
  }
  return state;
}

export function shouldLoadGitOnEnter(state) {
  return state.status === 'idle' || state.status === 'stale';
}

export function shouldLoadGitHistory(state) {
  return state.historyStatus === 'idle' || state.historyStatus === 'stale';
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
  state.diffStatus = 'idle';
  state.diffData = null;
  state.diffError = null;
  state.diffTargetKey = null;
  state.historyStatus = 'idle';
  state.historyError = null;
  state.historyCommits = [];
  state.historyHasMore = false;
  state.historySearchTruncated = false;
  state.historyScannedCount = 0;
  state.historySelectedHash = null;
  state.historyDetailStatus = 'idle';
  state.historyDetail = null;
  state.historyDetailError = null;
  state.historySelectedFile = null;
  state.historyDiffStatus = 'idle';
  state.historyDiffData = null;
  state.historyDiffError = null;
  state.historyDiffTargetKey = null;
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

export function getDefaultGitSplit(id, containerWidth = 1100) {
  const isCompactWide = containerWidth > 800 && containerWidth <= 960;
  if (id === 'u') return isCompactWide ? GIT_SPLIT_DEFAULTS.uCompact : GIT_SPLIT_DEFAULTS.u;
  if (id === 'hf') return isCompactWide ? GIT_SPLIT_DEFAULTS.hfCompact : GIT_SPLIT_DEFAULTS.hf;
  return GIT_SPLIT_DEFAULTS.h;
}

export function clampGitSplit(id, value, containerRect) {
  const width = Math.max(1, Number(containerRect?.width) || 0);
  const height = Math.max(1, Number(containerRect?.height) || 0);
  const numeric = Number(value);
  const safeVal = Number.isFinite(numeric) ? numeric : getDefaultGitSplit(id, width);

  if (id === 'u') {
    const maxPx = Math.max(200, Math.min(width - 280, width * 0.65));
    return Math.round(Math.max(200, Math.min(maxPx, safeVal)));
  }
  if (id === 'hf') {
    const maxPx = Math.max(160, Math.min(width - 280, width * 0.55));
    return Math.round(Math.max(160, Math.min(maxPx, safeVal)));
  }
  const minPct = Math.max(18, (110 / height) * 100);
  const maxPct = Math.max(minPct, Math.min(72, 100 - (140 / height) * 100));
  return Math.round(Math.max(minPct, Math.min(maxPct, safeVal)) * 10) / 10;
}

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parseUnifiedDiff(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  if (!normalized) return { rows: [], additions: 0, deletions: 0 };

  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const rows = [];
  let oldLine = 0;
  let newLine = 0;
  let additions = 0;
  let deletions = 0;
  let inHunk = false;

  for (const line of lines) {
    const hunkMatch = HUNK_HEADER_RE.exec(line);
    if (hunkMatch) {
      oldLine = Number(hunkMatch[1]);
      newLine = Number(hunkMatch[2]);
      inHunk = true;
      rows.push({ type: 'hunk', oldLine: null, newLine: null, prefix: '', text: line });
      continue;
    }
    if (!inHunk) continue;
    const ch = line.charAt(0);
    if (ch === '+') {
      rows.push({ type: 'add', oldLine: null, newLine, prefix: '+', text: line.slice(1) });
      newLine += 1;
      additions += 1;
    } else if (ch === '-') {
      rows.push({ type: 'del', oldLine, newLine: null, prefix: '-', text: line.slice(1) });
      oldLine += 1;
      deletions += 1;
    } else if (ch === '\\') {
      rows.push({ type: 'meta', oldLine: null, newLine: null, prefix: '', text: line });
    } else if (line.startsWith('diff --git ')) {
      inHunk = false;
    } else {
      rows.push({
        type: 'ctx',
        oldLine,
        newLine,
        prefix: ' ',
        text: ch === ' ' ? line.slice(1) : line,
      });
      oldLine += 1;
      newLine += 1;
    }
  }

  return { rows, additions, deletions };
}

export function parsePlainTextLines(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  if (!normalized) return [];
  const lines = normalized.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.map((line, index) => ({
    type: 'plain',
    oldLine: null,
    newLine: index + 1,
    prefix: '',
    text: line,
  }));
}

export function parseConflictTextLines(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n');
  if (!normalized) return [];
  const lines = normalized.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  let section = '';
  return lines.map((line, index) => {
    const lineNo = index + 1;
    if (/^<{7}(?:\s|$)/.test(line)) {
      section = 'ours';
      return { type: 'conflict-marker', oldLine: null, newLine: lineNo, prefix: '◀', text: line };
    }
    if (/^\|{7}(?:\s|$)/.test(line)) {
      section = 'base';
      return { type: 'conflict-marker', oldLine: null, newLine: lineNo, prefix: '‖', text: line };
    }
    if (/^={7}$/.test(line)) {
      section = 'theirs';
      return { type: 'conflict-marker', oldLine: null, newLine: lineNo, prefix: '‖', text: line };
    }
    if (/^>{7}(?:\s|$)/.test(line)) {
      section = '';
      return { type: 'conflict-marker', oldLine: null, newLine: lineNo, prefix: '▶', text: line };
    }
    if (section === 'ours') {
      return { type: 'conflict-ours', oldLine: null, newLine: lineNo, prefix: '1', text: line };
    }
    if (section === 'base') {
      return { type: 'conflict-ours', oldLine: null, newLine: lineNo, prefix: '0', text: line };
    }
    if (section === 'theirs') {
      return { type: 'conflict-theirs', oldLine: null, newLine: lineNo, prefix: '2', text: line };
    }
    return { type: 'plain', oldLine: null, newLine: lineNo, prefix: '', text: line };
  });
}

export function getOppositeUncommittedScope(entry) {
  if (!entry || !entry.hasBothSides) return null;
  if (entry.group === 'staged') return 'unstaged';
  if (entry.group === 'unstaged') return 'staged';
  return null;
}

export function canOpenUncommittedEntry(entry, hostCanOpenGitFile, { workingTreeDeleted = false } = {}) {
  if (!entry) return { enabled: false, reason: '未选择文件。' };
  if (entry.code === 'D' || workingTreeDeleted) {
    return { enabled: false, reason: '已删除文件在磁盘上不存在，无法打开原文件。' };
  }
  if (entry.isSubmodule) {
    return { enabled: false, reason: '子模块不支持作为单个文件打开，请改用「复制相对路径」。' };
  }
  if (!hostCanOpenGitFile) {
    return { enabled: false, reason: '当前宿主不支持直接打开工作树文件，请改用「复制相对路径」。' };
  }
  return { enabled: true, reason: '' };
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

export function formatGitFullTime(timestampMs) {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) return '';
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function formatGitRelativeTime(timestampMs, nowMs = Date.now()) {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) return '';
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.floor((nowMs - timestampMs) / 1000);
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 30 * 86400) return `${Math.floor(diffSec / 86400)} 天前`;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function sliceCommitRefs(refs, maxVisible = 2) {
  const list = Array.isArray(refs) ? refs : [];
  const cap = Math.max(0, Number.isInteger(maxVisible) ? maxVisible : 2);
  const visible = list.slice(0, cap);
  const overflow = list.slice(cap);
  return {
    visible,
    overflow,
    overflowCount: overflow.length,
    overflowTooltip: overflow.map((ref) => (typeof ref === 'string' ? ref : ref?.name || '')).filter(Boolean).join(', '),
  };
}

export function reconcileSelectedCommit(commits, selectedHash) {
  if (!selectedHash || !Array.isArray(commits)) {
    return { found: false, commit: null };
  }
  const match = commits.find((item) => item?.hash === selectedHash) || null;
  return { found: Boolean(match), commit: match };
}

export function reconcileSelectedCommitFile(files, selectedPath) {
  if (!Array.isArray(files) || files.length === 0) return null;
  if (selectedPath) {
    const matched = files.find((file) => file?.path === selectedPath);
    if (matched) return matched;
  }
  return files[0] || null;
}

export function buildCommitSummaryCopyText(commit) {
  if (!commit || typeof commit !== 'object') return '';
  const shortHash = commit.shortHash || (typeof commit.hash === 'string' ? commit.hash.slice(0, 7) : '');
  const subject = typeof commit.subject === 'string' ? commit.subject.trim() : '';
  const author = typeof commit.authorName === 'string' ? commit.authorName.trim() : '';
  const timeText = formatGitFullTime(commit.authoredAt);
  const metaParts = [author, timeText].filter(Boolean).join(', ');
  const head = [shortHash, subject].filter(Boolean).join(' ');
  return metaParts ? `${head} (${metaParts})` : head;
}

// 窄栏（≤800px）自动隐藏「历史」仅展示未提交清单，同时保留内存中 gitState.subtab，扩宽回 >800px 自动恢复。
export function getEffectiveGitSubtab(subtab, isNarrow) {
  if (isNarrow) return 'uncommitted';
  return subtab === 'history' ? 'history' : 'uncommitted';
}

export function formatGitScopeBadge(scopePrefix, isNarrow) {
  if (typeof scopePrefix !== 'string' || !scopePrefix.trim()) return null;
  const trimmed = scopePrefix.trim();
  const fullLabel = `仅限子目录：${trimmed}`;
  return {
    label: isNarrow ? '子目录' : fullLabel,
    tooltip: `${fullLabel}（pathspec 限定，不展示上级仓库其他目录）`,
  };
}

export function getWorktreePopoverItemOptions(isNarrow) {
  const narrow = Boolean(isNarrow);
  return {
    showShortPath: !narrow,
    showCopyPath: !narrow,
  };
}

export function getNarrowRowActionState(entry, isSelected, isNarrow, hostCanOpenGitFile, options = {}) {
  if (!isNarrow || !isSelected || !entry) return null;
  return {
    showCopyPath: true,
    copyPathLabel: '复制路径',
    copyPathTitle: `复制相对路径：${entry.path}`,
    openLabel: '打开',
    open: canOpenUncommittedEntry(entry, hostCanOpenGitFile, options),
  };
}
