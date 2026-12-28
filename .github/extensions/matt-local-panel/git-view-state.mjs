// 「Git」视图的纯状态与过滤函数：无 DOM、无 Node 依赖，浏览器与测试共用。

import {
  handleGitLinkWorktreeChange,
  handleGitTicketLinkWorktreeChange,
  setGitLinkViewportWide,
  setGitTicketLinkViewportWide,
  switchGitLinkProject,
  switchGitTicketLinkProject,
} from './git-link-view-state.mjs';

export const GIT_SUBTABS = Object.freeze(['uncommitted', 'history']);

export const GIT_NARROW_BREAKPOINT = 800;

export const GIT_NARROW_HINT_TEXT = '窄栏仅展示未提交文件清单；如需查看 Diff 或历史，请在宽屏 / 全页入口打开。审查指定提交需在宽屏的「历史」中选择提交后复制审查提示词。';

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

// ── 共享目标上下文：顶栏当前项目、观测工作树、已加载 Git 快照与作废规则 ──
// 无 DOM、无 Node 依赖；关联浏览与 Git 提示词共用这一份上下文模型。

export const GIT_TARGET_LABELS = Object.freeze({
  project: '当前项目',
  observedWorktree: '观测工作树',
  relativeSubdir: '项目相对子目录',
  executionDir: '执行目录',
});

export const GIT_TARGET_UNLOADED_REASON = '尚未加载 Git 数据。';

export const GIT_TARGET_PROMPT_CLEARED_MESSAGE = '刷新后所选文件或提交已不存在，相关未复制提示词结果已清空，请重新选择。';

export const GIT_TARGET_SELECTION_CLEARED_MESSAGE = '刷新后所选文件或提交已不存在，选择已清空，请重新选择。';

export const GIT_TARGET_ASSOCIATION_CLEARED_MESSAGE = '刷新后关联对象已不存在，关联结果已清空。';

export const GIT_TARGET_WORKTREE_CHANGED_MESSAGE = '观测工作树已切换，旧选择、关联结果与未复制提示词已作废，请重新选择。';

export const GIT_TARGET_TARGET_UNAVAILABLE_MESSAGE = '观测目标不可用，旧选择、关联结果与未复制提示词已作废。';

function normalizeGitAbsolutePath(rawPath) {
  const text = typeof rawPath === 'string' ? rawPath.trim().replace(/\\/g, '/') : '';
  if (!text) return null;
  if (text === '/') return '/';
  if (/^[A-Za-z]:\/+$/.test(text)) return `${text.slice(0, 2)}/`;
  return text.replace(/\/+$/, '');
}

function sameGitFsPath(a, b) {
  const left = normalizeGitAbsolutePath(a);
  const right = normalizeGitAbsolutePath(b);
  if (!left || !right) return false;
  const windowsStyle = /^[A-Za-z]:\//.test(left) || /^[A-Za-z]:\//.test(right);
  return windowsStyle ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function normalizeGitRelativeSubdir(rawPath) {
  return String(rawPath ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function joinGitFsPath(root, relative) {
  const base = normalizeGitAbsolutePath(root);
  if (!base) return null;
  const rel = normalizeGitRelativeSubdir(relative);
  if (!rel) return base;
  return `${base.replace(/\/+$/, '')}/${rel}`;
}

function createEmptyGitSnapshot() {
  return {
    loaded: false,
    repoState: null,
    message: null,
    errorCode: null,
    scopePrefix: '',
    observedWorktreeRoot: null,
    observedWorktreeId: null,
    currentWorktreeId: null,
    worktreeFallback: null,
    groups: { conflict: [], staged: [], unstaged: [], untracked: [] },
    counts: { conflict: 0, staged: 0, unstaged: 0, untracked: 0, total: 0, shown: 0 },
    isClean: true,
    entriesTruncated: false,
    commits: [],
    historyHasMore: false,
    historySearchTruncated: false,
    historyScannedCount: 0,
    truncation: { entries: false, historySearch: false, historyHasMore: false },
    head: null,
    shortHead: null,
    branch: null,
    detached: false,
    worktrees: [],
    upstream: null,
    ahead: 0,
    behind: 0,
    inProgressOp: null,
    isShallow: false,
  };
}

function createEmptyGitAssociation() {
  return { key: null, status: 'idle', result: null, error: null };
}

function createGitTargetDescriptor(state) {
  const snapshot = state.snapshot;
  const projectRoot = state.projectRoot;
  const loaded = snapshot.loaded;
  const repoState = loaded ? snapshot.repoState : null;
  const observedWorktreeRoot = loaded ? snapshot.observedWorktreeRoot : null;
  const relativeSubdir = loaded ? snapshot.scopePrefix : '';
  const repoTargetAvailable = loaded && (repoState === 'ready' || repoState === 'unborn');
  const executionDir = repoTargetAvailable ? joinGitFsPath(observedWorktreeRoot, relativeSubdir) : null;
  const available = Boolean(repoTargetAvailable && executionDir);
  const statusMessage = loaded ? snapshot.message : GIT_TARGET_UNLOADED_REASON;
  const sameTarget = Boolean(available && executionDir && projectRoot && sameGitFsPath(projectRoot, executionDir));
  const isOtherWorktree = Boolean(
    loaded && snapshot.observedWorktreeId && snapshot.currentWorktreeId
      && snapshot.observedWorktreeId !== snapshot.currentWorktreeId,
  );
  const unavailableReason = () => {
    if (available) return '';
    if (!loaded || repoState === 'ready' || repoState === 'unborn') {
      return statusMessage || '无法确定执行目录。';
    }
    return statusMessage || '观测目标不可用。';
  };
  const message = available ? (statusMessage || null) : unavailableReason();
  const git = { available, reason: unavailableReason() };
  const uncommittedActions = { available, reason: unavailableReason() };
  const history = {
    available: available && repoState === 'ready',
    reason: available && repoState === 'ready'
      ? ''
      : (available ? '尚无首次提交，无法查看提交历史。' : unavailableReason()),
  };
  const associations = {
    available: available && repoState === 'ready',
    reason: available && repoState === 'ready'
      ? ''
      : (available ? '尚无首次提交，无法查找提交关联。' : unavailableReason()),
  };
  const commitReview = {
    available: available && repoState === 'ready',
    reason: available && repoState === 'ready'
      ? ''
      : (available ? '尚无首次提交，无法审查指定提交。' : unavailableReason()),
  };

  let display;
  if (!available) {
    const lines = [`${GIT_TARGET_LABELS.project}：${projectRoot || '未选择'}`];
    if (observedWorktreeRoot) {
      lines.push(`${GIT_TARGET_LABELS.observedWorktree}：${observedWorktreeRoot}`);
      if (relativeSubdir) lines.push(`${GIT_TARGET_LABELS.relativeSubdir}：${relativeSubdir}`);
    }
    lines.push(`${GIT_TARGET_LABELS.executionDir}不可用：${unavailableReason()}`);
    display = { mode: 'unavailable', lines };
  } else if (sameTarget) {
    display = { mode: 'same', lines: [`${GIT_TARGET_LABELS.executionDir}：${executionDir}`] };
  } else {
    const lines = [
      `${GIT_TARGET_LABELS.project}（票据归属）：${projectRoot || '未选择'}`,
      `${GIT_TARGET_LABELS.observedWorktree}：${observedWorktreeRoot}`,
    ];
    if (relativeSubdir) lines.push(`${GIT_TARGET_LABELS.relativeSubdir}：${relativeSubdir}`);
    lines.push(`${GIT_TARGET_LABELS.executionDir}：${executionDir}`);
    display = { mode: 'split', lines };
  }

  return {
    projectRoot,
    requestedWorktreeId: state.requestedWorktreeId,
    observedWorktreeId: loaded ? snapshot.observedWorktreeId : null,
    observedWorktreeRoot,
    relativeSubdir,
    executionDir,
    repoState,
    available,
    message,
    errorCode: loaded ? snapshot.errorCode : null,
    sameTarget,
    isOtherWorktree,
    labels: GIT_TARGET_LABELS,
    display,
    availability: { git, uncommittedActions, history, associations, commitReview },
  };
}

function refreshGitTarget(state) {
  state.target = createGitTargetDescriptor(state);
  return state.target;
}

export function createGitTargetContext(options = {}) {
  const state = {
    projectRoot: normalizeGitAbsolutePath(options.projectRoot),
    requestedWorktreeId: options.worktreeId ? String(options.worktreeId) : null,
    target: null,
    snapshot: createEmptyGitSnapshot(),
    selection: { file: null, commit: null },
    association: createEmptyGitAssociation(),
    pendingPrompts: [],
    nextPromptId: 1,
    notice: null,
    generations: { target: 0, snapshot: 0, association: 0, selection: 0 },
  };
  refreshGitTarget(state);
  return state;
}

function normalizeGitRepoState(rawState) {
  return GIT_REPO_STATES.includes(rawState) ? rawState : 'git-error';
}

function cloneGitList(list) {
  if (!Array.isArray(list)) return [];
  return list.map((item) => (item && typeof item === 'object' ? { ...item } : item));
}

function defaultGitRepoMessage(repoState, scopePrefix) {
  if (repoState === 'not-a-repo') return '当前目录不是 Git 仓库。';
  if (repoState === 'git-unavailable') return '未找到可用的 Git，无法读取仓库状态。';
  if (repoState === 'git-error') return '读取 Git 状态失败。';
  if (repoState === 'subdir-missing') {
    return scopePrefix
      ? `观测工作树中不存在项目对应的子目录 \`${scopePrefix}\`，已停止，未回退到仓库根目录。`
      : '观测工作树中不存在项目对应的目录，已停止，未回退到仓库根目录。';
  }
  return null;
}

function findGitWorktreePath(status, worktreeId) {
  if (!status || !worktreeId || !Array.isArray(status.worktrees)) return null;
  const matched = status.worktrees.find((item) => item?.id === worktreeId);
  return matched?.path || null;
}

function buildGitSnapshot(status, commits, historyMeta = {}) {
  if (!status || typeof status !== 'object') {
    return {
      ...createEmptyGitSnapshot(),
      loaded: true,
      repoState: 'git-error',
      message: '读取 Git 状态失败。',
    };
  }
  const repoState = normalizeGitRepoState(status.repoState);
  const scopePrefix = normalizeGitRelativeSubdir(status.scopePrefix);
  const rawGroups = status.groups && typeof status.groups === 'object' ? status.groups : {};
  const groups = {
    conflict: cloneGitList(rawGroups.conflict),
    staged: cloneGitList(rawGroups.staged),
    unstaged: cloneGitList(rawGroups.unstaged),
    untracked: cloneGitList(rawGroups.untracked),
  };
  const fallbackCounts = {
    conflict: groups.conflict.length,
    staged: groups.staged.length,
    unstaged: groups.unstaged.length,
    untracked: groups.untracked.length,
  };
  const total = fallbackCounts.conflict + fallbackCounts.staged + fallbackCounts.unstaged + fallbackCounts.untracked;
  const counts = { ...fallbackCounts, total, shown: total, ...(status.counts && typeof status.counts === 'object' ? status.counts : {}) };
  const observedWorktreeRoot = normalizeGitAbsolutePath(
    status.toplevel || findGitWorktreePath(status, status.observedWorktreeId),
  );
  const message = typeof status.message === 'string' && status.message.trim()
    ? status.message.trim()
    : defaultGitRepoMessage(repoState, scopePrefix);
  const entriesTruncated = Boolean(status.entriesTruncated);
  const historyHasMore = Boolean(historyMeta.hasMore);
  const historySearchTruncated = Boolean(historyMeta.searchTruncated);
  const scannedRaw = Number(historyMeta.scannedCount);
  const historyScannedCount = Number.isFinite(scannedRaw) && scannedRaw >= 0 ? scannedRaw : 0;
  return {
    loaded: true,
    repoState,
    message,
    errorCode: status.errorCode ?? null,
    scopePrefix,
    observedWorktreeRoot,
    observedWorktreeId: status.observedWorktreeId ?? null,
    currentWorktreeId: status.currentWorktreeId ?? null,
    worktreeFallback: status.worktreeFallback ? cloneGitValue(status.worktreeFallback) : null,
    groups,
    counts,
    isClean: typeof status.isClean === 'boolean' ? status.isClean : total === 0,
    entriesTruncated,
    commits: cloneGitList(commits),
    historyHasMore,
    historySearchTruncated,
    historyScannedCount,
    truncation: {
      entries: entriesTruncated,
      historySearch: historySearchTruncated,
      historyHasMore,
    },
    head: status.head ?? null,
    shortHead: status.shortHead ?? null,
    branch: status.branch ?? null,
    detached: Boolean(status.detached),
    worktrees: cloneGitList(status.worktrees),
    upstream: status.upstream ?? null,
    ahead: Number.isFinite(Number(status.ahead)) ? Number(status.ahead) : 0,
    behind: Number.isFinite(Number(status.behind)) ? Number(status.behind) : 0,
    inProgressOp: status.inProgressOp ?? null,
    isShallow: Boolean(status.isShallow),
  };
}

export function beginGitSnapshotRequest(state) {
  state.generations.snapshot += 1;
  return state.generations.snapshot;
}

export function applyGitSnapshot(state, generation, payload = {}) {
  if (generation !== state.generations.snapshot) {
    return {
      applied: false,
      stale: true,
      reason: 'generation',
      clearedPromptIds: [],
      clearedSelection: null,
      clearedAssociation: false,
      notice: state.notice,
      target: state.target,
    };
  }
  const payloadObject = payload && typeof payload === 'object' ? payload : {};
  const { status } = payloadObject;
  const historySource = payloadObject.history && typeof payloadObject.history === 'object'
    ? payloadObject.history
    : {};
  const commits = Array.isArray(payloadObject.commits)
    ? payloadObject.commits
    : (Array.isArray(historySource.commits) ? historySource.commits : []);
  const historyMeta = {
    hasMore: Boolean(payloadObject.hasMore ?? historySource.hasMore ?? false),
    searchTruncated: Boolean(payloadObject.searchTruncated ?? historySource.searchTruncated ?? false),
    scannedCount: payloadObject.scannedCount ?? historySource.scannedCount ?? 0,
  };
  if (status?.root && state.projectRoot && !sameGitFsPath(status.root, state.projectRoot)) {
    return {
      applied: false,
      stale: true,
      reason: 'root-mismatch',
      clearedPromptIds: [],
      clearedSelection: null,
      clearedAssociation: false,
      notice: state.notice,
      target: state.target,
    };
  }
  const oldSnapshot = state.snapshot;
  const newSnapshot = buildGitSnapshot(status, commits, historyMeta);
  const oldTargetAvailable = oldSnapshot.loaded
    && (oldSnapshot.repoState === 'ready' || oldSnapshot.repoState === 'unborn')
    && Boolean(oldSnapshot.observedWorktreeRoot);
  const newTargetAvailable = newSnapshot.loaded
    && (newSnapshot.repoState === 'ready' || newSnapshot.repoState === 'unborn')
    && Boolean(newSnapshot.observedWorktreeRoot);
  const fallbackInfo = newSnapshot.worktreeFallback;
  const hadObservableWorktree = oldSnapshot.loaded
    && Boolean(oldSnapshot.observedWorktreeRoot || oldSnapshot.observedWorktreeId);
  const newHasObservableWorktree = newSnapshot.loaded
    && Boolean(newSnapshot.observedWorktreeRoot || newSnapshot.observedWorktreeId);
  const worktreeIdentityChanged = hadObservableWorktree && newHasObservableWorktree && (
    (oldSnapshot.observedWorktreeId || null) !== (newSnapshot.observedWorktreeId || null)
    || !sameGitFsPath(oldSnapshot.observedWorktreeRoot, newSnapshot.observedWorktreeRoot)
    || (oldSnapshot.scopePrefix || '') !== (newSnapshot.scopePrefix || '')
  );

  let cleared = {
    clearedPromptIds: [],
    clearedSelection: { file: null, commit: null },
    clearedAssociation: false,
    clearedReturnSnapshot: false,
  };
  let nextNotice = null;
  let mode = 'refresh';

  if (fallbackInfo) {
    mode = 'worktree-fallback';
    cleared = invalidateGitScopedState(state);
    state.requestedWorktreeId = null;
    nextNotice = {
      code: 'worktree-fallback',
      message: typeof fallbackInfo?.message === 'string' && fallbackInfo.message.trim()
        ? fallbackInfo.message.trim()
        : DEFAULT_WORKTREE_FALLBACK_MESSAGE,
      clearedPromptIds: [...cleared.clearedPromptIds],
      clearedSelection: cloneGitValue(cleared.clearedSelection),
    };
  } else if (worktreeIdentityChanged) {
    mode = 'worktree-changed';
    cleared = invalidateGitScopedState(state);
    state.requestedWorktreeId = newSnapshot.observedWorktreeId
      && newSnapshot.observedWorktreeId !== newSnapshot.currentWorktreeId
      ? newSnapshot.observedWorktreeId
      : null;
    state.generations.target += 1;
    nextNotice = {
      code: 'worktree-changed',
      message: GIT_TARGET_WORKTREE_CHANGED_MESSAGE,
      clearedPromptIds: [...cleared.clearedPromptIds],
      clearedSelection: cloneGitValue(cleared.clearedSelection),
    };
  } else if (oldSnapshot.loaded && oldTargetAvailable && !newTargetAvailable) {
    mode = 'target-unavailable';
    cleared = invalidateGitScopedState(state);
    state.generations.target += 1;
    nextNotice = {
      code: 'target-unavailable',
      message: newSnapshot.message || GIT_TARGET_TARGET_UNAVAILABLE_MESSAGE,
      clearedPromptIds: [...cleared.clearedPromptIds],
      clearedSelection: cloneGitValue(cleared.clearedSelection),
    };
  } else if (oldSnapshot.loaded && newTargetAvailable) {
    mode = 'refresh';
    const reconciled = reconcileGitSnapshotState(state, newSnapshot);
    cleared = {
      clearedPromptIds: reconciled.clearedPromptIds,
      clearedSelection: reconciled.clearedSelection,
      clearedAssociation: reconciled.clearedAssociation,
      clearedReturnSnapshot: false,
    };
    nextNotice = reconciled.notice;
  } else if (oldSnapshot.loaded && !newTargetAvailable) {
    mode = 'unavailable';
    const clearedPromptIds = clearPendingPrompts(state, () => true);
    if (clearedPromptIds.length > 0) {
      cleared = {
        clearedPromptIds,
        clearedSelection: { file: null, commit: null },
        clearedAssociation: false,
        clearedReturnSnapshot: false,
      };
    }
  }

  if (!nextNotice && state.notice?.code === 'worktree-fallback') {
    nextNotice = state.notice;
  }
  state.snapshot = newSnapshot;
  state.notice = nextNotice;
  refreshGitTarget(state);
  return {
    applied: true,
    stale: false,
    mode,
    clearedPromptIds: [...cleared.clearedPromptIds],
    clearedSelection: cloneGitValue(cleared.clearedSelection),
    clearedAssociation: Boolean(cleared.clearedAssociation),
    clearedReturnSnapshot: Boolean(cleared.clearedReturnSnapshot),
    notice: state.notice,
    target: state.target,
  };
}

function cloneGitValue(value) {
  if (Array.isArray(value)) return value.map(cloneGitValue);
  if (value && typeof value === 'object') {
    const copy = {};
    for (const [key, item] of Object.entries(value)) copy[key] = cloneGitValue(item);
    return copy;
  }
  return value;
}

function resetAssociation(state) {
  state.association = createEmptyGitAssociation();
  state.generations.association += 1;
}

function clearGitAssociationState(state) {
  const active = Boolean(
    state.association.key
    || state.association.status !== 'idle'
    || state.association.result
    || state.association.error,
  );
  if (active) {
    state.association = createEmptyGitAssociation();
    state.generations.association += 1;
  }
  return active;
}

function clearPendingPrompts(state, predicate) {
  const cleared = [];
  state.pendingPrompts = state.pendingPrompts.filter((prompt) => {
    if (!predicate(prompt)) return true;
    cleared.push(prompt.id);
    return false;
  });
  return cleared;
}

function normalizeGitPrompt(prompt) {
  const source = prompt && typeof prompt === 'object' ? prompt : {};
  return {
    ...source,
    kind: typeof source.kind === 'string' ? source.kind : 'global',
    hash: typeof source.hash === 'string' ? source.hash.trim().toLowerCase() : null,
  };
}

function gitGroupsContainEntry(groups, entry) {
  if (!entry || !entry.group || !entry.path) return false;
  if (!GIT_UNCOMMITTED_GROUPS.some((def) => def.id === entry.group)) return false;
  const items = Array.isArray(groups?.[entry.group]) ? groups[entry.group] : [];
  return items.some((item) => item && item.path === entry.path);
}

function gitCommitsContainHash(commits, hash) {
  if (!hash || !Array.isArray(commits)) return false;
  return commits.some((commit) => String(commit?.hash || '').toLowerCase() === hash);
}

function invalidateGitScopedState(state) {
  const clearedPromptIds = state.pendingPrompts.map((prompt) => prompt.id);
  const clearedSelection = {
    file: state.selection.file ? cloneGitValue(state.selection.file) : null,
    commit: state.selection.commit ?? null,
  };
  state.pendingPrompts = [];
  state.selection = { file: null, commit: null };
  resetAssociation(state);
  state.generations.selection += 1;
  return {
    clearedPromptIds,
    clearedSelection,
    clearedAssociation: true,
    clearedReturnSnapshot: false,
  };
}

function reconcileGitSnapshotState(state, snapshot) {
  const clearedPromptIds = clearPendingPrompts(state, (prompt) => {
    if (prompt.kind === 'file') return !gitGroupsContainEntry(snapshot.groups, prompt);
    if (prompt.kind === 'commit') {
      return snapshot.repoState !== 'ready' || !gitCommitsContainHash(snapshot.commits, prompt.hash);
    }
    return false;
  });
  const clearedSelection = { file: null, commit: null };
  let selectionCleared = false;
  if (state.selection.file && !gitGroupsContainEntry(snapshot.groups, state.selection.file)) {
    clearedSelection.file = cloneGitValue(state.selection.file);
    state.selection.file = null;
    selectionCleared = true;
  }
  if (
    state.selection.commit
    && (snapshot.repoState !== 'ready' || !gitCommitsContainHash(snapshot.commits, state.selection.commit))
  ) {
    clearedSelection.commit = state.selection.commit;
    state.selection.commit = null;
    selectionCleared = true;
  }
  if (selectionCleared) state.generations.selection += 1;

  let clearedAssociation = false;
  const dependency = state.association.dependency;
  if (dependency && dependency.kind === 'commit') {
    const dependencyHash = String(dependency.hash || '').toLowerCase();
    const dependencyMissing = snapshot.repoState !== 'ready'
      || !gitCommitsContainHash(snapshot.commits, dependencyHash);
    if (dependencyMissing) clearedAssociation = clearGitAssociationState(state);
  }

  let notice = null;
  if (clearedPromptIds.length > 0) {
    notice = {
      code: 'refresh-invalidated',
      message: GIT_TARGET_PROMPT_CLEARED_MESSAGE,
      clearedPromptIds: [...clearedPromptIds],
      clearedSelection: cloneGitValue(clearedSelection),
    };
  } else if (selectionCleared) {
    notice = {
      code: 'refresh-invalidated',
      message: GIT_TARGET_SELECTION_CLEARED_MESSAGE,
      clearedPromptIds: [],
      clearedSelection: cloneGitValue(clearedSelection),
    };
  } else if (clearedAssociation) {
    notice = {
      code: 'refresh-invalidated',
      message: GIT_TARGET_ASSOCIATION_CLEARED_MESSAGE,
      clearedPromptIds: [],
      clearedSelection: { file: null, commit: null },
      clearedAssociation: true,
    };
  }
  return { clearedPromptIds, clearedSelection, clearedAssociation, notice };
}

export function selectGitFile(state, fileSelection = null) {
  const hasInput = Boolean(
    fileSelection && typeof fileSelection === 'object' && (fileSelection.group || fileSelection.path),
  );
  const next = hasInput
    ? { group: fileSelection.group || null, path: fileSelection.path || null }
    : null;
  const previous = state.selection.file;
  if (next && (!state.target.available || !gitGroupsContainEntry(state.snapshot.groups, next))) {
    return {
      changed: false,
      accepted: false,
      reason: 'file-not-found',
      clearedPromptIds: [],
      clearedAssociation: false,
      selection: { ...state.selection },
    };
  }
  const same = Boolean(previous && next && previous.group === next.group && previous.path === next.path);
  if (!previous && !next) {
    return {
      changed: false,
      accepted: true,
      reason: '',
      clearedPromptIds: [],
      clearedAssociation: false,
      selection: { ...state.selection },
    };
  }
  if (same) {
    return {
      changed: false,
      accepted: true,
      reason: '',
      clearedPromptIds: [],
      clearedAssociation: false,
      selection: { ...state.selection },
    };
  }
  state.selection.file = next;
  state.generations.selection += 1;
  const clearedPromptIds = previous
    ? clearPendingPrompts(
      state,
      (prompt) => prompt.kind === 'file'
        && prompt.group === previous.group && prompt.path === previous.path,
    )
    : [];
  return {
    changed: true,
    accepted: true,
    reason: '',
    clearedPromptIds,
    clearedAssociation: false,
    selection: { ...state.selection },
  };
}

export function selectGitCommit(state, commitHash = null) {
  const next = typeof commitHash === 'string' && commitHash.trim()
    ? commitHash.trim().toLowerCase()
    : null;
  const previous = state.selection.commit;
  if (
    next
    && (
      !state.target.available
      || state.snapshot.repoState !== 'ready'
      || !gitCommitsContainHash(state.snapshot.commits, next)
    )
  ) {
    return {
      changed: false,
      accepted: false,
      reason: 'commit-not-found',
      clearedPromptIds: [],
      clearedAssociation: false,
      selection: { ...state.selection },
    };
  }
  if (previous === next) {
    return {
      changed: false,
      accepted: true,
      reason: '',
      clearedPromptIds: [],
      clearedAssociation: false,
      selection: { ...state.selection },
    };
  }
  state.selection.commit = next;
  state.generations.selection += 1;
  const clearedPromptIds = previous
    ? clearPendingPrompts(state, (prompt) => prompt.kind === 'commit' && prompt.hash === previous)
    : [];
  const clearedAssociation = state.association.dependency?.kind === 'commit'
    ? clearGitAssociationState(state)
    : false;
  return {
    changed: true,
    accepted: true,
    reason: '',
    clearedPromptIds,
    clearedAssociation,
    selection: { ...state.selection },
  };
}

export function stageGitPromptResult(state, prompt) {
  const entry = normalizeGitPrompt(prompt);
  if (!entry.id) {
    entry.id = `git-prompt-${state.nextPromptId}`;
    state.nextPromptId += 1;
  }
  state.pendingPrompts = state.pendingPrompts.filter((item) => item.id !== entry.id);
  state.pendingPrompts.push(entry);
  return { staged: true, id: entry.id, prompt: cloneGitValue(entry) };
}

export function markGitPromptResultCopied(state, id) {
  const index = state.pendingPrompts.findIndex((item) => item.id === id);
  if (index < 0) return { found: false, prompt: null };
  const [prompt] = state.pendingPrompts.splice(index, 1);
  return { found: true, prompt: cloneGitValue(prompt) };
}

export function beginGitAssociationRequest(state, key, options = {}) {
  state.generations.association += 1;
  let dependency;
  if (options && typeof options.kind === 'string') {
    dependency = { ...options };
    if (dependency.kind === 'commit' && !dependency.hash && typeof key === 'string' && /^commit:/i.test(key)) {
      dependency.hash = key.slice('commit:'.length).trim().toLowerCase();
    }
  } else if (typeof key === 'string' && /^commit:/i.test(key)) {
    dependency = { kind: 'commit', hash: key.slice('commit:'.length).trim().toLowerCase() };
  } else {
    dependency = { kind: 'other' };
  }
  state.association = {
    key: key ?? null,
    status: 'loading',
    result: null,
    error: null,
    dependency,
  };
  return state.generations.association;
}

export function applyGitAssociationResult(state, generation, key, result) {
  if (generation !== state.generations.association) {
    return {
      applied: false,
      stale: true,
      reason: 'generation',
      association: state.association,
    };
  }
  if (state.association.key !== key) {
    return {
      applied: false,
      stale: true,
      reason: 'key-mismatch',
      association: state.association,
    };
  }
  state.association = {
    ...state.association,
    status: typeof result?.status === 'string' ? result.status : 'ready',
    result: cloneGitValue(result ?? null),
    error: result?.error ?? null,
  };
  return { applied: true, stale: false, association: state.association };
}

export function clearGitAssociation(state, key = null) {
  if (key !== null && key !== undefined && state.association.key !== key) {
    return {
      cleared: false,
      association: cloneGitValue(state.association),
      generation: state.generations.association,
    };
  }
  const cleared = clearGitAssociationState(state);
  return {
    cleared,
    association: cloneGitValue(state.association),
    generation: state.generations.association,
  };
}

export function clearGitTargetNotice(state) {
  const notice = cloneGitValue(state.notice);
  state.notice = null;
  return { cleared: Boolean(notice), notice };
}

function canonicalWorktreeId(state, worktreeId) {
  const next = typeof worktreeId === 'string' && worktreeId.trim() ? worktreeId.trim() : null;
  if (next && state.snapshot.loaded && next === state.snapshot.currentWorktreeId) return null;
  return next;
}

export function switchGitWorktree(state, worktreeId) {
  const next = canonicalWorktreeId(state, worktreeId);
  let current = state.requestedWorktreeId;
  if (current && state.snapshot.loaded && current === state.snapshot.currentWorktreeId) current = null;
  if (current === next) {
    return {
      changed: false,
      worktreeId: next,
      clearedPromptIds: [],
      clearedSelection: { file: null, commit: null },
      clearedAssociation: false,
      clearedReturnSnapshot: false,
      target: state.target,
    };
  }
  const cleared = invalidateGitScopedState(state);
  state.requestedWorktreeId = next;
  state.snapshot = createEmptyGitSnapshot();
  state.notice = null;
  state.generations.target += 1;
  state.generations.snapshot += 1;
  refreshGitTarget(state);
  return {
    changed: true,
    worktreeId: next,
    clearedPromptIds: cleared.clearedPromptIds,
    clearedSelection: cloneGitValue(cleared.clearedSelection),
    clearedAssociation: cleared.clearedAssociation,
    clearedReturnSnapshot: cleared.clearedReturnSnapshot,
    generations: { ...state.generations },
    target: state.target,
  };
}

export function fallbackGitWorktree(state, fallback) {
  let message = DEFAULT_WORKTREE_FALLBACK_MESSAGE;
  if (typeof fallback === 'string' && fallback.trim()) {
    message = fallback.trim();
  } else if (fallback && typeof fallback === 'object' && typeof fallback.message === 'string' && fallback.message.trim()) {
    message = fallback.message.trim();
  }
  const cleared = invalidateGitScopedState(state);
  state.requestedWorktreeId = null;
  state.snapshot = createEmptyGitSnapshot();
  state.generations.target += 1;
  state.generations.snapshot += 1;
  state.notice = {
    code: 'worktree-fallback',
    message,
    clearedPromptIds: [...cleared.clearedPromptIds],
    clearedSelection: cloneGitValue(cleared.clearedSelection),
  };
  refreshGitTarget(state);
  return {
    changed: true,
    worktreeId: null,
    clearedPromptIds: cleared.clearedPromptIds,
    clearedSelection: cloneGitValue(cleared.clearedSelection),
    clearedAssociation: cleared.clearedAssociation,
    clearedReturnSnapshot: cleared.clearedReturnSnapshot,
    generations: { ...state.generations },
    notice: cloneGitValue(state.notice),
    target: state.target,
  };
}

export function switchGitProject(state, nextProjectRoot) {
  const next = normalizeGitAbsolutePath(nextProjectRoot);
  if (sameGitFsPath(state.projectRoot, next)) {
    return {
      changed: false,
      clearedPromptIds: [],
      clearedSelection: { file: null, commit: null },
      clearedAssociation: false,
      clearedReturnSnapshot: false,
      generations: { ...state.generations },
      target: state.target,
    };
  }
  const clearedPromptIds = state.pendingPrompts.map((prompt) => prompt.id);
  const clearedSelection = {
    file: state.selection.file ? cloneGitValue(state.selection.file) : null,
    commit: state.selection.commit ?? null,
  };
  state.projectRoot = next;
  state.requestedWorktreeId = null;
  state.snapshot = createEmptyGitSnapshot();
  state.selection = { file: null, commit: null };
  state.pendingPrompts = [];
  state.notice = null;
  resetAssociation(state);
  state.generations.target += 1;
  state.generations.snapshot += 1;
  state.generations.selection += 1;
  refreshGitTarget(state);
  return {
    changed: true,
    clearedPromptIds,
    clearedSelection,
    clearedAssociation: true,
    clearedReturnSnapshot: false,
    generations: { ...state.generations },
    target: state.target,
  };
}

// ── 共享目标生命周期：当前项目、观测工作树、宽窄栏与关联查询共用一套目标来源 ──
// 关联浏览的 projectRoot / worktreeId 参数与目标可用性只从 targetContext.target 派生，
// 关联结果、在途查询与提示词结果随同一目标变更一起作废。

function sharedLinkedStates(shared) {
  return {
    targetContext: shared.targetContext,
    gitLinkState: shared.gitLinkState,
    ticketLinkState: shared.ticketLinkState,
  };
}

export function getSharedGitTargetQuery(shared) {
  const { targetContext } = sharedLinkedStates(shared);
  const target = targetContext?.target ?? null;
  const associations = target?.availability?.associations ?? null;
  const available = targetContext?.target?.available === true;
  return {
    projectRoot: target?.projectRoot ?? targetContext?.projectRoot ?? null,
    worktreeId: targetContext?.requestedWorktreeId ?? target?.requestedWorktreeId ?? null,
    observedWorktreeId: target?.observedWorktreeId ?? null,
    relativeSubdir: target?.relativeSubdir ?? '',
    available,
    associationsAvailable: available && associations?.available !== false,
    associationsReason: associations?.reason || target?.message || '',
    targetGeneration: targetContext?.generations?.target ?? 0,
    target,
  };
}

export function switchSharedGitProject(shared, nextProjectRoot) {
  const { targetContext, gitLinkState, ticketLinkState } = sharedLinkedStates(shared);
  const change = switchGitProject(targetContext, nextProjectRoot);
  if (!change.changed) {
    return {
      ...change,
      linkInvalidated: false,
      linkClosedBrowse: false,
      ticketLinkInvalidated: false,
      ticketLinkClosedBrowse: false,
    };
  }
  const projectRoot = targetContext.target?.projectRoot ?? null;
  const linkChange = switchGitLinkProject(gitLinkState, projectRoot);
  const ticketChange = switchGitTicketLinkProject(ticketLinkState, projectRoot);
  return {
    ...change,
    linkInvalidated: linkChange.invalidated,
    linkClosedBrowse: linkChange.closedBrowse,
    ticketLinkInvalidated: ticketChange.invalidated,
    ticketLinkClosedBrowse: ticketChange.closedBrowse,
  };
}

export function applySharedGitWorktreeChange(shared, options = {}) {
  const { gitLinkState, ticketLinkState } = sharedLinkedStates(shared);
  const query = getSharedGitTargetQuery(shared);
  const reason = options.reason === 'worktree-fallback' ? 'worktree-fallback' : 'worktree-changed';
  const message = typeof options.message === 'string' ? options.message : '';
  const hadTicketSource = Boolean(ticketLinkState.source || ticketLinkState.page === 'browse');
  const linkChange = handleGitLinkWorktreeChange(gitLinkState, {
    reason,
    message,
    worktreeId: query.worktreeId,
  });
  const ticketChange = handleGitTicketLinkWorktreeChange(ticketLinkState, {
    reason,
    message,
    worktreeId: query.worktreeId,
  });
  return {
    reason,
    worktreeId: query.worktreeId,
    target: query.target,
    linkChange,
    ticketChange,
    hadTicketSource,
  };
}

export function switchSharedGitWorktree(shared, worktreeId) {
  const { targetContext } = sharedLinkedStates(shared);
  const change = switchGitWorktree(targetContext, worktreeId);
  if (!change.changed) {
    return {
      ...change,
      linkChange: null,
      ticketChange: null,
      hadTicketSource: false,
    };
  }
  return {
    ...change,
    ...applySharedGitWorktreeChange(shared, { reason: 'worktree-changed', message: '' }),
  };
}

export function fallbackSharedGitWorktree(shared, fallback) {
  const { targetContext } = sharedLinkedStates(shared);
  const change = fallbackGitWorktree(targetContext, fallback);
  return {
    ...change,
    ...applySharedGitWorktreeChange(shared, {
      reason: 'worktree-fallback',
      message: change.notice?.message || '',
    }),
  };
}

export function setSharedGitViewportWide(shared, isWide) {
  const { gitLinkState, ticketLinkState } = sharedLinkedStates(shared);
  const linkChange = setGitLinkViewportWide(gitLinkState, isWide);
  const ticketChange = setGitTicketLinkViewportWide(ticketLinkState, isWide);
  return {
    changed: Boolean(linkChange.changed || ticketChange.changed),
    isWide: Boolean(isWide),
    linkInvalidated: Boolean(linkChange.invalidated),
    linkClosedBrowse: Boolean(linkChange.closedBrowse),
    ticketLinkInvalidated: Boolean(ticketChange.invalidated),
    ticketLinkClosedBrowse: Boolean(ticketChange.closedBrowse),
  };
}
