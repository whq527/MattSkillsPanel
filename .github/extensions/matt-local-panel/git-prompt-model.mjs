// Git 提示词纯模型：无 DOM、无 Node 依赖，浏览器、宿主与测试共用。
// 输入来自面板最近一次加载的目标上下文与 Git 快照；这里不读取文件、不调用 Git、不写配置。

import { GIT_TEMPLATES } from './action-templates.mjs';
import { expandShared } from './prompts.mjs';
import { promptSharedSections, promptTemplateText } from './prompt-overrides.mjs';

export const GIT_PROMPT_READ_ONLY_BOUNDARY = '执行时只读取上述范围的实际内容。若目标失效或范围为空，请说明并停止，不得扩大范围。只读，不修改文件、不提交、不推送、不建票。';

export const GIT_PROMPT_COMMIT_BOUNDARY = '执行时只处理上述范围内的改动。若目标失效或范围为空，请说明并停止，不得扩大范围。不推送、不改动范围外内容、不建票。';

export const GIT_PROMPT_REASONS = Object.freeze({
  notLoaded: '尚未加载 Git 数据。',
  targetUnavailable: '观测目标不可用。',
  noChanges: '没有未提交改动。',
  noStaged: '没有已暂存改动。',
  conflict: '有未解决的冲突，无法提交。',
  noFileSelected: '请先在未提交清单中选择文件。',
  fileMissing: '所选文件已不存在或不在可操作分组，请重新选择。',
  narrowCommit: '请在宽屏的「历史」中选择提交后再复制审查提示词。',
  notHistory: '请先在宽屏的「历史」中选择提交。',
  noCommitSelected: '请先在历史中选择提交。',
  commitMissing: '所选提交已不存在，请重新选择。',
  unborn: '尚无首次提交，无法审查指定提交。',
  commitDetailPending: '正在读取该提交在项目内的变更，请稍后再试。',
  commitDetailError: '读取该提交在项目内的变更失败，无法确认范围，请刷新或重新选择提交后重试。',
  commitNoChanges: '该提交在当前项目目录内没有变更。',
  commitNoFullHash: '所选提交缺少完整 SHA，无法生成审查提示词。',
});

export const GIT_PROMPT_ENTRIES_TRUNCATED_NOTICE = '未提交清单展示已截断；生成范围仍按完整目录与完整范围定位。';
export const GIT_PROMPT_COMMIT_FILES_TRUNCATED_NOTICE = '提交变更文件展示已截断；生成范围仍按该提交在项目目录内的完整变更定位。';
export const GIT_PROMPT_CONFLICT_NOTICE = '存在未解决的冲突：审查与总结包含冲突内容，提交类动作不可用。';

const ALL_UNCOMMITTED_SCOPE_TEXT = '全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）';

const GIT_PROMPT_DEFINITIONS = Object.freeze({
  reviewAll: Object.freeze({
    id: 'reviewAll',
    label: '审查全部',
    templateId: GIT_TEMPLATES.review.template,
    surface: 'toolbar',
    kind: 'global',
    readOnly: true,
    scopeText: ALL_UNCOMMITTED_SCOPE_TEXT,
  }),
  summaryAll: Object.freeze({
    id: 'summaryAll',
    label: '总结全部',
    templateId: GIT_TEMPLATES.summary.template,
    surface: 'toolbar',
    kind: 'global',
    readOnly: true,
    scopeText: ALL_UNCOMMITTED_SCOPE_TEXT,
  }),
  commit: Object.freeze({
    id: 'commit',
    label: '提交',
    templateId: GIT_TEMPLATES.commit.template,
    surface: 'toolbar',
    kind: 'global',
    readOnly: false,
    scopeText: '全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）',
  }),
  commitStaged: Object.freeze({
    id: 'commitStaged',
    label: '提交已暂存',
    templateId: GIT_TEMPLATES.commit.template,
    surface: 'toolbar',
    kind: 'global',
    readOnly: false,
    scopeText: '仅限本目录内已暂存的部分（不含未暂存、未跟踪和未解决冲突）',
  }),
  reviewFile: Object.freeze({
    id: 'reviewFile',
    label: '审查此文件',
    templateId: GIT_TEMPLATES.review.template,
    surface: 'fileRow',
    kind: 'file',
    readOnly: true,
  }),
  summaryFile: Object.freeze({
    id: 'summaryFile',
    label: '总结此文件',
    templateId: GIT_TEMPLATES.summary.template,
    surface: 'fileRow',
    kind: 'file',
    readOnly: true,
  }),
  reviewCommit: Object.freeze({
    id: 'reviewCommit',
    label: '复制审查提示词',
    templateId: GIT_TEMPLATES.reviewCommit.template,
    surface: 'historyCommit',
    kind: 'commit',
    readOnly: true,
  }),
});

export const GIT_PROMPT_ACTIONS = GIT_PROMPT_DEFINITIONS;

export const GIT_PROMPT_SURFACES = Object.freeze({
  toolbar: Object.freeze(['reviewAll', 'summaryAll', 'commit', 'commitStaged']),
  fileRow: Object.freeze(['reviewFile', 'summaryFile']),
  historyCommit: Object.freeze(['reviewCommit']),
});

const GROUP_LABELS = Object.freeze({
  conflict: '合并冲突',
  staged: '已暂存',
  unstaged: '未暂存',
  untracked: '未跟踪',
});

const ALL_GROUPS = Object.freeze(['conflict', 'staged', 'unstaged', 'untracked']);

const GIT_PROMPT_PREVIEW_ACTIONS = Object.freeze({
  [GIT_TEMPLATES.review.template]: 'reviewFile',
  [GIT_TEMPLATES.summary.template]: 'summaryAll',
  [GIT_TEMPLATES.commit.template]: 'commit',
  [GIT_TEMPLATES.reviewCommit.template]: 'reviewCommit',
});

function sanitizeLine(value) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ');
}

function resolveView(input = {}) {
  const context = input.context && typeof input.context === 'object' ? input.context : null;
  const target = input.target ?? context?.target ?? null;
  const snapshot = input.snapshot ?? context?.snapshot ?? null;
  const selection = input.selection ?? context?.selection ?? null;
  return {
    target,
    snapshot,
    selection: selection && typeof selection === 'object' ? selection : {},
    configuration: input.configuration,
    isNarrow: Boolean(input.isNarrow),
    subtab: input.subtab === 'history' ? 'history' : 'uncommitted',
    commitDetail: input.commitDetail && typeof input.commitDetail === 'object' ? input.commitDetail : null,
    commitDetailError: typeof input.commitDetailError === 'string' && input.commitDetailError.trim()
      ? input.commitDetailError.trim()
      : null,
    action: input.action,
  };
}

function targetUnavailableReason(target) {
  if (!target || typeof target !== 'object') return GIT_PROMPT_REASONS.notLoaded;
  const knownAvailable = target.available === true
    || (target.available === undefined
      && Boolean(target.executionDir)
      && (target.repoState === 'ready' || target.repoState === 'unborn'));
  if (knownAvailable && target.executionDir) return '';
  return target.message
    || target.availability?.uncommittedActions?.reason
    || target.availability?.git?.reason
    || GIT_PROMPT_REASONS.targetUnavailable;
}

function targetContextLines(target) {
  // 纯 Git 提示词只描述实际执行目标，不携带票据归属项目目录（票据归属仅与涉及票据的文本有关）。
  // 执行目录始终是观测目标下解析后的绝对路径；目标与观测工作树不同时保留观测方位说明。
  const lines = [];
  if (target?.sameTarget === false) {
    if (target.observedWorktreeRoot) lines.push(`观测工作树：${target.observedWorktreeRoot}`);
    if (target.relativeSubdir) lines.push(`项目相对子目录：${target.relativeSubdir}`);
  }
  lines.push(`执行目录：${target?.executionDir ?? ''}`);
  return lines.map(sanitizeLine);
}

function normalizeGroups(snapshot) {
  const groups = snapshot?.groups && typeof snapshot.groups === 'object' ? snapshot.groups : {};
  return {
    conflict: Array.isArray(groups.conflict) ? groups.conflict : [],
    staged: Array.isArray(groups.staged) ? groups.staged : [],
    unstaged: Array.isArray(groups.unstaged) ? groups.unstaged : [],
    untracked: Array.isArray(groups.untracked) ? groups.untracked : [],
  };
}

function resolveCounts(snapshot, groups) {
  const counts = snapshot?.counts && typeof snapshot.counts === 'object' ? snapshot.counts : {};
  const numeric = (key) => {
    const value = Number(counts[key]);
    const fromCounts = Number.isFinite(value) && value >= 0 ? value : 0;
    return Math.max(fromCounts, groups[key].length);
  };
  const conflict = numeric('conflict');
  const staged = numeric('staged');
  const unstaged = numeric('unstaged');
  const untracked = numeric('untracked');
  const total = Math.max(Number(counts.total) || 0, conflict + staged + unstaged + untracked);
  return { conflict, staged, unstaged, untracked, total };
}

function unavailableResult(definition, reason, view, actionId = definition?.id ?? null) {
  return {
    id: definition?.id ?? actionId,
    label: definition?.label ?? null,
    templateId: definition?.templateId ?? null,
    surface: definition?.surface ?? null,
    kind: definition?.kind ?? null,
    readOnly: definition?.readOnly ?? null,
    available: false,
    disabledReason: reason,
    scope: null,
    scopeText: typeof definition?.scopeText === 'string' ? definition.scopeText : '',
    target: view.target ?? null,
    executionDir: view.target?.executionDir ?? null,
    paths: [],
    oldPath: null,
    sha: null,
    group: null,
    path: null,
    hash: null,
    boundary: definition ? (definition.readOnly ? GIT_PROMPT_READ_ONLY_BOUNDARY : GIT_PROMPT_COMMIT_BOUNDARY) : '',
    conflictWarning: false,
    notices: [],
    truncation: {
      entries: Boolean(view.snapshot?.entriesTruncated),
      commitFiles: Boolean(view.commitDetail?.filesTruncated),
    },
    text: undefined,
  };
}

function renderTaskBody(configuration, templateId) {
  if (!configuration || typeof configuration !== 'object') {
    throw new Error('缺少提示词模板配置。');
  }
  const source = promptTemplateText(configuration, templateId);
  const expanded = expandShared(source, promptSharedSections(configuration));
  const transformed = configuration.transformPromptText?.(expanded) ?? expanded;
  return String(transformed);
}

function availableResult(definition, view, {
  scope,
  scopeText,
  conflictWarning = false,
  notices = [],
}) {
  const boundary = definition.readOnly ? GIT_PROMPT_READ_ONLY_BOUNDARY : GIT_PROMPT_COMMIT_BOUNDARY;
  const taskBody = renderTaskBody(view.configuration, definition.templateId);
  const contextLines = [...targetContextLines(view.target), `范围：${scopeText}`];
  const paths = scope.paths.map(sanitizeLine);
  const oldPath = scope.oldPath ? sanitizeLine(scope.oldPath) : null;
  if (paths.length) {
    for (const item of paths) contextLines.push(`相对路径：${item}`);
  }
  if (oldPath && !paths.includes(oldPath)) contextLines.push(`原路径：${oldPath}`);
  if (scope.commitHash) contextLines.push(`完整 SHA：${scope.commitHash}`);
  if (conflictWarning) contextLines.push('存在合并冲突，请重点关注冲突内容。');
  const text = `${taskBody}\n\n${contextLines.join('\n')}\n${boundary}`;
  const isFile = scope.kind === 'file';
  return {
    id: definition.id,
    label: definition.label,
    templateId: definition.templateId,
    surface: definition.surface,
    kind: definition.kind,
    readOnly: definition.readOnly,
    available: true,
    disabledReason: '',
    scope,
    scopeText,
    target: view.target,
    executionDir: view.target.executionDir,
    paths,
    oldPath,
    sha: scope.commitHash,
    group: isFile ? scope.groups[0] : null,
    path: isFile ? paths[0] : null,
    hash: scope.commitHash,
    boundary,
    conflictWarning: Boolean(conflictWarning),
    notices: [...notices],
    truncation: {
      entries: Boolean(view.snapshot?.entriesTruncated),
      commitFiles: Boolean(view.commitDetail?.filesTruncated),
    },
    text,
  };
}

function buildAction(view, actionId) {
  const definition = GIT_PROMPT_DEFINITIONS[actionId];
  if (!definition) {
    return unavailableResult(null, `未知的 Git 提示词动作「${String(actionId ?? '')}」，没有复制任何内容。`, view, actionId ?? null);
  }
  const unavailable = targetUnavailableReason(view.target);
  if (unavailable) return unavailableResult(definition, unavailable, view);

  const snapshot = view.snapshot || {};
  const groups = normalizeGroups(snapshot);
  const counts = resolveCounts(snapshot, groups);
  const entriesNotice = snapshot.entriesTruncated ? [GIT_PROMPT_ENTRIES_TRUNCATED_NOTICE] : [];

  if (definition.id === 'reviewAll' || definition.id === 'summaryAll') {
    if (counts.total === 0) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.noChanges, view);
    }
    return availableResult(definition, view, {
      scope: {
        kind: 'allUncommitted',
        groups: [...ALL_GROUPS],
        includeConflicts: true,
        includeWorkingTree: true,
        paths: [],
        oldPath: null,
        commitHash: null,
      },
      scopeText: definition.scopeText,
      conflictWarning: counts.conflict > 0,
      notices: entriesNotice,
    });
  }

  if (definition.id === 'commit' || definition.id === 'commitStaged') {
    if (counts.conflict > 0) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.conflict, view);
    }
    if (counts.total === 0) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.noChanges, view);
    }
    if (definition.id === 'commitStaged' && counts.staged === 0) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.noStaged, view);
    }
    const stagedOnly = definition.id === 'commitStaged';
    return availableResult(definition, view, {
      scope: {
        kind: stagedOnly ? 'commitStaged' : 'commitAll',
        groups: stagedOnly ? ['staged'] : ['staged', 'unstaged', 'untracked'],
        includeConflicts: false,
        includeWorkingTree: true,
        paths: [],
        oldPath: null,
        commitHash: null,
      },
      scopeText: definition.scopeText,
      notices: entriesNotice,
    });
  }

  if (definition.id === 'reviewFile' || definition.id === 'summaryFile') {
    const selection = view.selection?.file;
    if (!selection || typeof selection !== 'object' || !selection.group || !selection.path) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.noFileSelected, view);
    }
    if (!Object.hasOwn(GROUP_LABELS, selection.group)) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.fileMissing, view);
    }
    const selectedEntry = groups[selection.group]
      .find((item) => item && item.path === selection.path);
    if (!selectedEntry) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.fileMissing, view);
    }
    const path = String(selectedEntry.path);
    const oldPath = typeof selectedEntry.oldPath === 'string'
      && selectedEntry.oldPath
      && selectedEntry.oldPath !== path
      ? selectedEntry.oldPath
      : null;
    const conflictWarning = selection.group === 'conflict'
      || selectedEntry.code === 'U'
      || Boolean(selectedEntry.conflictType);
    return availableResult(definition, view, {
      scope: {
        kind: 'file',
        groups: [selection.group],
        includeConflicts: conflictWarning,
        includeWorkingTree: true,
        paths: [path],
        oldPath,
        commitHash: null,
      },
      scopeText: `仅限文件 ${sanitizeLine(path)} 的${GROUP_LABELS[selection.group]}部分`,
      conflictWarning,
      notices: entriesNotice,
    });
  }

  if (definition.id === 'reviewCommit') {
    if (view.isNarrow) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.narrowCommit, view);
    }
    if (view.subtab !== 'history') {
      return unavailableResult(definition, GIT_PROMPT_REASONS.notHistory, view);
    }
    if (snapshot.repoState === 'unborn') {
      return unavailableResult(definition, GIT_PROMPT_REASONS.unborn, view);
    }
    const selected = typeof view.selection.commit === 'string'
      ? view.selection.commit.trim().toLowerCase()
      : '';
    if (!selected) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.noCommitSelected, view);
    }
    const commits = Array.isArray(snapshot.commits) ? snapshot.commits : [];
    const matched = commits.find((item) => String(item?.hash || '').trim().toLowerCase() === selected);
    if (!matched) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.commitMissing, view);
    }
    const detail = view.commitDetail;
    if (!detail) {
      if (view.commitDetailError) {
        return unavailableResult(definition, GIT_PROMPT_REASONS.commitDetailError, view);
      }
      return unavailableResult(definition, GIT_PROMPT_REASONS.commitDetailPending, view);
    }
    const selectedFull = /^[0-9a-f]{40}$/.test(selected) ? selected : null;
    const matchedFull = /^[0-9a-f]{40}$/.test(String(matched.hash || '').trim().toLowerCase())
      ? String(matched.hash).trim().toLowerCase()
      : null;
    const detailHash = typeof detail.hash === 'string' ? detail.hash.trim().toLowerCase() : '';
    const fullHash = matchedFull || selectedFull || (/^[0-9a-f]{40}$/.test(detailHash) ? detailHash : null);
    if (!fullHash) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.commitNoFullHash, view);
    }
    if (detailHash && detailHash !== fullHash) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.commitDetailPending, view);
    }
    const files = Array.isArray(detail.files) ? detail.files : [];
    const declaredCount = Number(detail.totalFileCount);
    const fileCount = Number.isFinite(declaredCount) ? declaredCount : files.length;
    if (fileCount <= 0) {
      return unavailableResult(definition, GIT_PROMPT_REASONS.commitNoChanges, view);
    }
    return availableResult(definition, view, {
      scope: {
        kind: 'commit',
        groups: [],
        includeConflicts: false,
        includeWorkingTree: false,
        paths: [],
        oldPath: null,
        commitHash: fullHash,
      },
      scopeText: '仅限指定提交在本目录内的全部变更（排除工作区改动和其他提交）',
      notices: detail.filesTruncated ? [GIT_PROMPT_COMMIT_FILES_TRUNCATED_NOTICE] : [],
    });
  }

  return unavailableResult(definition, '尚未实现。', view);
}

function mergeInput(input, options) {
  return {
    ...(input && typeof input === 'object' ? input : {}),
    ...(options && typeof options === 'object' ? options : {}),
  };
}

export function getGitPromptAction(input = {}, actionId, options = {}) {
  const merged = mergeInput(input, options);
  const view = resolveView(merged);
  const id = actionId ?? view.action;
  return buildAction(view, id);
}

export function buildGitPrompt(input = {}, options = {}) {
  const merged = mergeInput(input, options);
  const view = resolveView(merged);
  return buildAction(view, view.action);
}

export function getGitPromptModel(input = {}, options = {}) {
  const merged = mergeInput(input, options);
  const view = resolveView(merged);
  const toolbar = GIT_PROMPT_SURFACES.toolbar.map((id) => buildAction(view, id));
  const fileRow = GIT_PROMPT_SURFACES.fileRow.map((id) => buildAction(view, id));
  const historyCommit = GIT_PROMPT_SURFACES.historyCommit.map((id) => buildAction(view, id));
  const actions = [...toolbar, ...fileRow, ...historyCommit];
  const byId = Object.fromEntries(actions.map((item) => [item.id, item]));
  const notices = [];
  if (view.snapshot?.entriesTruncated) notices.push(GIT_PROMPT_ENTRIES_TRUNCATED_NOTICE);
  if (view.commitDetail?.filesTruncated) notices.push(GIT_PROMPT_COMMIT_FILES_TRUNCATED_NOTICE);
  if (actions.some((item) => item.disabledReason === GIT_PROMPT_REASONS.conflict)) {
    notices.push(GIT_PROMPT_CONFLICT_NOTICE);
  }
  return {
    target: view.target,
    toolbar,
    fileRow,
    historyCommit,
    actions,
    byId,
    notices,
  };
}

const PREVIEW_COMMIT_HASH = '0123456789abcdef0123456789abcdef01234567';

function previewEntry(group, path, extra = {}) {
  return {
    group,
    code: group === 'untracked' ? '?' : (group === 'conflict' ? 'U' : 'M'),
    path,
    oldPath: null,
    hasBothSides: false,
    isSubmodule: false,
    ...extra,
  };
}

function previewTarget() {
  return {
    projectRoot: 'C:/example/project',
    observedWorktreeRoot: 'D:/worktrees/example',
    relativeSubdir: '',
    executionDir: 'D:/worktrees/example',
    repoState: 'ready',
    available: true,
    message: null,
    sameTarget: false,
    observedWorktreeId: 'wt_example',
    currentWorktreeId: 'wt_main',
    display: {
      mode: 'split',
      lines: [
        '当前项目（票据归属）：C:/example/project',
        '观测工作树：D:/worktrees/example',
        '执行目录：D:/worktrees/example',
      ],
    },
  };
}

function previewSnapshot({ includeConflict = true } = {}) {
  const groups = {
    conflict: includeConflict
      ? [previewEntry('conflict', 'src/conflict.js', {
        oldPath: 'src/legacy/conflict.js',
        conflictType: 'both modified',
      })]
      : [],
    staged: [
      previewEntry('staged', 'src/app.js'),
      previewEntry('staged', 'src/shared.js'),
    ],
    unstaged: [
      previewEntry('unstaged', 'src/shared.js'),
      previewEntry('unstaged', 'src/app.js'),
    ],
    untracked: [previewEntry('untracked', 'notes/todo.md')],
  };
  const counts = {
    conflict: groups.conflict.length,
    staged: groups.staged.length,
    unstaged: groups.unstaged.length,
    untracked: groups.untracked.length,
    total: groups.conflict.length + groups.staged.length + groups.unstaged.length + groups.untracked.length,
    shown: groups.conflict.length + groups.staged.length + groups.unstaged.length + groups.untracked.length,
  };
  return {
    loaded: true,
    repoState: 'ready',
    message: null,
    errorCode: null,
    scopePrefix: '',
    observedWorktreeRoot: 'D:/worktrees/example',
    observedWorktreeId: 'wt_example',
    currentWorktreeId: 'wt_main',
    worktreeFallback: null,
    groups,
    counts,
    isClean: counts.total === 0,
    entriesTruncated: false,
    commits: [{
      hash: PREVIEW_COMMIT_HASH,
      shortHash: PREVIEW_COMMIT_HASH.slice(0, 7),
      subject: '示例提交',
    }],
    historyHasMore: false,
    historySearchTruncated: false,
    historyScannedCount: 1,
    truncation: { entries: false, historySearch: false, historyHasMore: false },
    head: PREVIEW_COMMIT_HASH,
    shortHead: PREVIEW_COMMIT_HASH.slice(0, 7),
    branch: 'main',
    detached: false,
    worktrees: [],
    upstream: null,
    ahead: 0,
    behind: 0,
    inProgressOp: null,
    isShallow: false,
  };
}

function previewInput(actionId, configuration) {
  const input = {
    target: previewTarget(),
    snapshot: previewSnapshot(),
    selection: { file: null, commit: null },
    configuration,
    isNarrow: false,
    subtab: 'uncommitted',
    commitDetail: null,
  };
  if (actionId === 'reviewFile') {
    input.selection.file = { group: 'conflict', path: 'src/conflict.js' };
  } else if (actionId === 'summaryAll') {
    input.selection.file = { group: 'staged', path: 'src/app.js' };
  } else if (actionId === 'commit') {
    input.snapshot = previewSnapshot({ includeConflict: false });
  } else if (actionId === 'reviewCommit') {
    input.subtab = 'history';
    input.selection.commit = PREVIEW_COMMIT_HASH;
    input.commitDetail = {
      hash: PREVIEW_COMMIT_HASH,
      files: [
        { status: 'M', path: 'src/app.js', oldPath: null },
        { status: 'R', path: 'src/new-name.js', oldPath: 'src/old-name.js' },
      ],
      filesTruncated: false,
      totalFileCount: 2,
    };
  }
  return input;
}

export function buildGitPromptPreview(templateId, configuration) {
  const actionId = GIT_PROMPT_PREVIEW_ACTIONS[templateId];
  if (!actionId) {
    throw new Error(`未知的 Git 提示词模板：${templateId}`);
  }
  const result = getGitPromptAction(previewInput(actionId, configuration), actionId);
  if (!result.available) {
    throw new Error(`Git 提示词示例上下文不可用：${result.disabledReason}`);
  }
  return result.text;
}

const GIT_PROMPT_UNKNOWN_CHANNEL = Object.freeze({
  channel: 'unknown',
  label: '宿主未报告复制通道',
});

function normalizeFeedbackChannel(channel) {
  if (typeof channel === 'string' && channel.trim()) {
    return Object.freeze({ channel: channel.trim(), label: channel.trim() });
  }
  if (channel && typeof channel === 'object' && typeof channel.channel === 'string' && channel.channel.trim()) {
    const id = channel.channel.trim();
    const label = typeof channel.label === 'string' && channel.label.trim()
      ? channel.label.trim()
      : id;
    return Object.freeze({ channel: id, label });
  }
  return GIT_PROMPT_UNKNOWN_CHANNEL;
}

function feedbackErrorMessage(error) {
  if (error && typeof error === 'object' && typeof error.message === 'string' && error.message.trim()) {
    return error.message.trim();
  }
  const text = String(error ?? '').trim();
  return text || '未知错误';
}

// 复制结果纯模型：复用全局浮动提示展示；成功写明动作、范围与真实通道，失败保留真实原因与手动复制标记。
export function buildGitPromptFeedback(options = {}) {
  const action = options.action && typeof options.action === 'object' ? options.action : null;
  if (!action) return null;
  const status = options.status === 'failed' ? 'failed' : 'success';
  const label = String(action.label || 'Git 提示词');
  const scopeText = String(action.scopeText || '');
  const text = typeof action.text === 'string' ? action.text : '';
  const base = {
    actionId: action.id ?? null,
    label,
    scopeText,
    text,
    pendingId: options.pendingId ?? null,
  };
  if (status === 'failed') {
    const reason = feedbackErrorMessage(options.error ?? action.disabledReason);
    return {
      ...base,
      status: 'failed',
      ok: false,
      channel: null,
      channelLabel: '',
      reason,
      manualCopyRequired: options.error?.code === 'MANUAL_CLIPBOARD_COPY_REQUIRED',
      note: `复制「${label}」失败：${reason}。未写入剪贴板。`,
    };
  }
  const channel = normalizeFeedbackChannel(options.channel);
  return {
    ...base,
    status: 'success',
    ok: true,
    channel,
    channelLabel: channel.label,
    reason: '',
    manualCopyRequired: false,
    note: `已复制「${label}」提示词。范围：${scopeText || '见提示词全文'}。复制通道：${channel.label}。仅复制，不会发送、填入会话或触发执行。`,
  };
}

// 待用（未成功复制）的结果条在其提示词被目标切换、工作树变化或刷新清理时作废；
// 已成功写入剪贴板的结果不再追踪作废。
export function isGitPromptResultInvalidated(result, clearedPromptIds = []) {
  if (!result || !result.pendingId) return false;
  return Array.isArray(clearedPromptIds) && clearedPromptIds.includes(result.pendingId);
}
