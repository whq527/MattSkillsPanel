// 提交 → 关联票据的只读界面状态模型：入口、独立关联浏览页、来源快照与返回恢复、作废代数。
// 纯状态，不读取 DOM、不访问网络、不导入 client.js；客户端只消费这里产出的描述符。

export const GIT_LINK_LOOKUP_STATUSES = Object.freeze(['idle', 'loading', 'found', 'none', 'partial', 'failed']);
export const GIT_LINK_PAGE = Object.freeze({ source: 'source', browse: 'browse' });

export const GIT_LINK_LOADING_TEXT = '正在查找关联票据…';
export const GIT_LINK_IDLE_TEXT = '尚未查找关联票据';
export const GIT_LINK_LOOKUP_BUTTON = '查找关联票据';
export const GIT_LINK_RETRY_BUTTON = '重新查找';
export const GIT_LINK_UNAVAILABLE_FALLBACK = '观测目标不可用，无法查找关联票据。';
export const GIT_LINK_NONE_TEXT = '已查完 · 未发现关联票据';
export const GIT_LINK_PARTIAL_TEXT = '结果可能不完整';
export const GIT_LINK_FAILED_TEXT = '查找失败';
export const GIT_LINK_UNRESOLVED_TEXT = '已查完 · 引用不可用';
export const GIT_LINK_TICKET_BUTTON_PREFIX = '打开';
export const GIT_LINK_BROWSE_BUTTON = '浏览关联票据';

export const GIT_LINK_HIDDEN_NOTE_SUFFIX = '此处单独展示，未修改原列表的筛选、折叠或已选对象。';

export const GIT_LINK_DETACHED_WORKTREE_MESSAGE = '观测工作树已切换，原提交及返回目标已作废；当前票据仍可查看，请关闭后按新工作树重新选择提交。';
export const GIT_LINK_DETACHED_FALLBACK_MESSAGE = '观测工作树已失效并回退，原提交及返回目标已作废；当前票据仍可查看，请关闭后按新工作树重新选择提交。';

const HASH_PATTERN = /^[0-9a-f]{7,40}$/i;

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (value && typeof value === 'object') {
    const copy = {};
    for (const [key, item] of Object.entries(value)) copy[key] = cloneValue(item);
    return copy;
  }
  return value;
}

function normalizeProjectRoot(root) {
  if (typeof root !== 'string') return null;
  const trimmed = root.trim();
  return trimmed || null;
}

function sameProjectRoot(left, right) {
  const a = normalizeProjectRoot(left);
  const b = normalizeProjectRoot(right);
  if (!a || !b) return a === b;
  const windowsStyle = /^[A-Za-z]:[\\/]/.test(a) || /^[A-Za-z]:[\\/]/.test(b);
  const normalize = (value) => value.replace(/\\/g, '/').replace(/\/+$/, '');
  const na = normalize(a);
  const nb = normalize(b);
  return windowsStyle ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

// 关联浏览的查询目标只从共享 Git 目标上下文（gitTargetContext.target）派生：
// projectRoot / requestedWorktreeId / observedWorktreeId / relativeSubdir / availability。
// 独立的 projectRoot/worktreeId 选项仅保留给不接共享上下文的纯状态单测，生产路径不再传入。
function normalizeSharedLinkTarget(rawTarget, options = {}) {
  if (!rawTarget || typeof rawTarget !== 'object') return null;
  const projectRoot = normalizeProjectRoot(rawTarget.projectRoot);
  const worktreeId = typeof rawTarget.requestedWorktreeId === 'string' && rawTarget.requestedWorktreeId.trim()
    ? rawTarget.requestedWorktreeId.trim()
    : null;
  const observedWorktreeId = typeof rawTarget.observedWorktreeId === 'string' && rawTarget.observedWorktreeId.trim()
    ? rawTarget.observedWorktreeId.trim()
    : null;
  const associationsAvailable = options.associationsAvailable !== undefined
    ? Boolean(options.associationsAvailable)
    : ((Object.prototype.hasOwnProperty.call(rawTarget, 'repoState') && rawTarget.repoState == null)
      || rawTarget.availability?.associations?.available !== false);
  const associationsReason = typeof options.associationsReason === 'string' && options.associationsReason
    ? options.associationsReason
    : (rawTarget.availability?.associations?.reason
      || (typeof rawTarget.message === 'string' ? rawTarget.message : ''));
  const executionDir = typeof rawTarget.executionDir === 'string' && rawTarget.executionDir ? rawTarget.executionDir : null;
  const sameTarget = typeof rawTarget.sameTarget === 'boolean'
    ? rawTarget.sameTarget
    : Boolean(projectRoot && executionDir && sameProjectRoot(projectRoot, executionDir));
  return {
    projectRoot,
    worktreeId,
    observedWorktreeId,
    observedWorktreeRoot: typeof rawTarget.observedWorktreeRoot === 'string' && rawTarget.observedWorktreeRoot
      ? rawTarget.observedWorktreeRoot
      : null,
    relativeSubdir: typeof rawTarget.relativeSubdir === 'string' ? rawTarget.relativeSubdir : '',
    available: rawTarget.available !== false,
    associationsAvailable,
    associationsReason,
    executionDir,
    sameTarget,
  };
}

function normalizeCommitSource(source) {
  if (!source || typeof source !== 'object') return null;
  const hash = typeof source.hash === 'string' ? source.hash.trim() : '';
  if (!HASH_PATTERN.test(hash)) return null;
  const shortHash = typeof source.shortHash === 'string' && source.shortHash.trim()
    ? source.shortHash.trim()
    : hash.slice(0, 7);
  return {
    kind: 'commit',
    hash: hash.toLowerCase(),
    shortHash,
    subject: typeof source.subject === 'string' ? source.subject : '',
    authorName: typeof source.authorName === 'string' ? source.authorName : '',
    authorEmail: typeof source.authorEmail === 'string' ? source.authorEmail : '',
    authoredAt: source.authoredAt ?? null,
  };
}

export function formatGitLinkSourceLabel(source) {
  const commit = normalizeCommitSource(source);
  if (!commit) return '提交';
  return `提交 ${commit.shortHash}`;
}

export function formatGitLinkTicketLabel(target) {
  if (!target || typeof target !== 'object') return '票据';
  const feature = typeof target.featureName === 'string' ? target.featureName.trim() : '';
  const number = target.ticketNumber !== undefined && target.ticketNumber !== null
    ? String(target.ticketNumber).trim()
    : '';
  if (feature && number) return `${feature}#${number}`;
  if (number) return `#${number}`;
  if (typeof target.title === 'string' && target.title.trim()) return target.title.trim();
  if (typeof target.id === 'string' && target.id.trim()) return target.id.trim();
  return '票据';
}

function createEmptyLookup() {
  return {
    status: 'idle',
    generation: 0,
    complete: true,
    reasons: [],
    unresolved: [],
    result: null,
    failure: null,
  };
}

function createEmptyPreview() {
  return {
    ticketId: null,
    status: 'idle',
    generation: 0,
    markdown: null,
    object: null,
    error: null,
  };
}

function createEmptyView() {
  return {
    openedAs: null,
    entries: [],
    activeTicketId: null,
    activeTarget: null,
    preview: createEmptyPreview(),
    splits: { rail: null },
  };
}

function resolveLookupTargetContext(options, fallbackProjectRoot) {
  const sharedTarget = normalizeSharedLinkTarget(options.target, options);
  const projectRoot = sharedTarget
    ? sharedTarget.projectRoot
    : normalizeProjectRoot(options.projectRoot ?? fallbackProjectRoot);
  if (!projectRoot) return null;
  const targetContext = sharedTarget
    ? { ...sharedTarget }
    : {
      projectRoot,
      worktreeId: typeof options.worktreeId === 'string' && options.worktreeId ? options.worktreeId : null,
      observedWorktreeId: null,
      relativeSubdir: '',
      available: true,
      associationsAvailable: options.associationsAvailable !== undefined ? Boolean(options.associationsAvailable) : true,
      associationsReason: typeof options.associationsReason === 'string' ? options.associationsReason : '',
      executionDir: null,
    };
  return { sharedTarget, projectRoot, targetContext };
}

function linkTargetAvailability(state, fallbackReason) {
  const context = state.targetContext;
  const available = context ? context.associationsAvailable !== false : true;
  return {
    available,
    reason: available ? '' : (context?.associationsReason || fallbackReason),
  };
}

function sameLinkTargetContext(previous, next) {
  return sameLinkTargetIdentity(previous, next)
    && (previous.associationsReason || '') === (next.associationsReason || '')
    && (previous.executionDir || null) === (next.executionDir || null);
}

function sameLinkTargetIdentity(previous, next) {
  if (!previous || !next) return false;
  return sameProjectRoot(previous.projectRoot, next.projectRoot)
    && (previous.worktreeId || null) === (next.worktreeId || null)
    && (previous.observedWorktreeId || null) === (next.observedWorktreeId || null)
    && (previous.relativeSubdir || '') === (next.relativeSubdir || '')
    && Boolean(previous.available) === Boolean(next.available)
    && Boolean(previous.associationsAvailable) === Boolean(next.associationsAvailable);
}

function createEmptySourceList() {
  return { visibleIds: [], settingsText: '' };
}

function normalizeSourceList(sourceList) {
  if (!sourceList || typeof sourceList !== 'object') return null;
  const visibleIds = Array.isArray(sourceList.visibleIds)
    ? sourceList.visibleIds.filter((item) => typeof item === 'string')
    : [];
  const settingsText = typeof sourceList.settingsText === 'string' ? sourceList.settingsText.trim() : '';
  return { visibleIds, settingsText };
}

function normalizeReasons(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => item && typeof item === 'object')
    .map((item) => cloneValue(item));
}

function reasonMessage(reason) {
  if (typeof reason === 'string') return reason;
  if (reason && typeof reason === 'object' && typeof reason.message === 'string') return reason.message;
  return '';
}

function normalizeFailure(failure, fallbackMessage = '无法查询关联票据。') {
  if (typeof failure === 'string' && failure.trim()) return { code: 'lookup-failed', message: failure.trim() };
  if (failure && typeof failure === 'object') {
    return {
      code: typeof failure.code === 'string' && failure.code ? failure.code : 'lookup-failed',
      message: typeof failure.message === 'string' && failure.message.trim()
        ? failure.message.trim()
        : fallbackMessage,
    };
  }
  return { code: 'lookup-failed', message: fallbackMessage };
}

function collectEntryHiddenNote(sourceList) {
  const settings = typeof sourceList?.settingsText === 'string' ? sourceList.settingsText.trim() : '';
  return settings
    ? `原任务列表当前设置（${settings}）未包含该票据；${GIT_LINK_HIDDEN_NOTE_SUFFIX}`
    : `原任务列表当前设置未包含该票据；${GIT_LINK_HIDDEN_NOTE_SUFFIX}`;
}

function buildEntries(targets, candidates, sourceList) {
  const visible = new Set(Array.isArray(sourceList?.visibleIds) ? sourceList.visibleIds : []);
  const hiddenNote = collectEntryHiddenNote(sourceList);
  const entries = [];
  const seen = new Set();
  const add = (target, ambiguous) => {
    if (!target || typeof target !== 'object' || typeof target.id !== 'string' || !target.id) return;
    if (seen.has(target.id)) return;
    seen.add(target.id);
    const hiddenFromSource = Boolean(sourceList) && !visible.has(target.id);
    const ambiguity = ambiguous
      ? (target.ambiguity && typeof target.ambiguity === 'object'
        ? cloneValue(target.ambiguity)
        : { code: 'ambiguous-target', message: '该引用同时对应多个可能票据，需手动核对选择。' })
      : null;
    entries.push({
      ...cloneValue(target),
      kind: 'ticket',
      ambiguous: Boolean(ambiguous),
      ambiguity,
      ambiguityNote: ambiguity ? (reasonMessage(ambiguity) || '该引用同时对应多个可能票据，需手动核对选择。') : null,
      label: formatGitLinkTicketLabel(target),
      sources: Array.isArray(target.sources) ? cloneValue(target.sources) : [],
      hiddenFromSource,
      hiddenNote: hiddenFromSource ? hiddenNote : null,
    });
  };
  for (const target of Array.isArray(targets) ? targets : []) add(target, false);
  for (const target of Array.isArray(candidates) ? candidates : []) add(target, true);
  return entries;
}

function lookupStatusFromResult(status, counts, reasons, unresolved) {
  const hasTarget = counts.targets + counts.candidates > 0;
  if (status === 'partial') return 'partial';
  if (status === 'failed') return hasTarget ? 'partial' : 'failed';
  if (status === 'found') {
    if (hasTarget) return 'found';
    if (unresolved > 0) return reasons > 0 ? 'partial' : 'failed';
    return reasons > 0 ? 'partial' : 'none';
  }
  if (status === 'none') {
    if (hasTarget) return reasons > 0 ? 'partial' : 'found';
    if (unresolved > 0) return reasons > 0 ? 'partial' : 'failed';
    return reasons > 0 ? 'partial' : 'none';
  }
  if (hasTarget) return reasons > 0 ? 'partial' : 'found';
  if (unresolved > 0) return reasons > 0 ? 'partial' : 'failed';
  return reasons > 0 ? 'partial' : 'none';
}

function describeLookup(lookup) {
  const status = lookup.status;
  const result = lookup.result && typeof lookup.result === 'object' ? lookup.result : {};
  const targets = Array.isArray(result.targets) ? result.targets : [];
  const candidates = Array.isArray(result.candidates) ? result.candidates : [];
  const entries = targets.length + candidates.length;
  const failure = lookup.failure ? cloneValue(lookup.failure) : null;
  const reasons = lookup.reasons.map(reasonMessage).filter(Boolean);
  const unresolvedMessages = lookup.unresolved
    .map((item) => reasonMessage(item?.reason))
    .filter(Boolean);
  const allReasons = [...reasons, ...unresolvedMessages];
  let statusText = GIT_LINK_IDLE_TEXT;
  if (status === 'loading') statusText = GIT_LINK_LOADING_TEXT;
  else if (status === 'none') statusText = GIT_LINK_NONE_TEXT;
  else if (status === 'failed') {
    statusText = failure && failure.message
      ? `${GIT_LINK_FAILED_TEXT}：${failure.message}`
      : (lookup.unresolved.length > 0 ? GIT_LINK_UNRESOLVED_TEXT : GIT_LINK_FAILED_TEXT);
  } else if (status === 'partial') {
    statusText = entries > 0 ? `${GIT_LINK_PARTIAL_TEXT} · 已找到 ${entries} 张关联票据` : GIT_LINK_PARTIAL_TEXT;
  } else if (status === 'found') {
    statusText = `已查完 · 找到 ${entries} 张关联票据`;
  }
  return {
    status,
    statusText,
    busy: status === 'loading',
    complete: Boolean(lookup.complete),
    incomplete: status === 'partial' || status === 'failed' || !lookup.complete,
    reasons: allReasons,
    reasonDetails: lookup.reasons.map(cloneValue),
    unresolved: cloneValue(lookup.unresolved),
    failure,
    entriesCount: entries,
    hasDetails: entries > 0 || lookup.unresolved.length > 0 || status === 'partial' || status === 'failed',
  };
}

function clearAssociationState(state) {
  state.page = GIT_LINK_PAGE.source;
  state.source = null;
  state.targetContext = null;
  state.sourceList = null;
  state.lookup = createEmptyLookup();
  state.generations.lookup += 1;
  state.lookup.generation = state.generations.lookup;
  state.view = createEmptyView();
  state.generations.preview += 1;
  state.view.preview.generation = state.generations.preview;
  state.returnSnapshot = null;
  state.returnFocus = null;
  state.detached = null;
}

function startPreviewLocked(state, entry) {
  state.generations.preview += 1;
  state.view.activeTicketId = entry.id;
  state.view.activeTarget = cloneValue(entry);
  state.view.preview = {
    ticketId: entry.id,
    status: 'loading',
    generation: state.generations.preview,
    markdown: null,
    object: null,
    error: null,
  };
  return state.generations.preview;
}

export function createGitLinkViewState(options = {}) {
  const state = {
    isWide: options.isWide !== false,
    projectRoot: normalizeProjectRoot(options.projectRoot),
    page: GIT_LINK_PAGE.source,
    source: null,
    targetContext: null,
    sourceList: null,
    lookup: createEmptyLookup(),
    view: createEmptyView(),
    returnSnapshot: null,
    returnFocus: null,
    detached: null,
    generations: { lookup: 0, preview: 0 },
  };
  return state;
}

export function prepareGitCommitLinkSource(state, options = {}) {
  if (!state.isWide) return { prepared: false, reason: 'narrow', generation: state.generations.lookup };
  const source = normalizeCommitSource(options.source);
  if (!source) return { prepared: false, reason: 'invalid-source', generation: state.generations.lookup };
  const resolved = resolveLookupTargetContext(options, state.projectRoot);
  if (!resolved) return { prepared: false, reason: 'no-project', generation: state.generations.lookup };
  const { projectRoot, targetContext } = resolved;
  if (state.projectRoot && !sameProjectRoot(state.projectRoot, projectRoot)) {
    switchGitLinkProject(state, projectRoot);
  }
  state.projectRoot = projectRoot;
  state.source = source;
  state.targetContext = targetContext;
  state.sourceList = normalizeSourceList(options.sourceList) || createEmptySourceList();
  state.generations.lookup += 1;
  state.lookup = createEmptyLookup();
  state.lookup.generation = state.generations.lookup;
  state.page = GIT_LINK_PAGE.source;
  state.detached = null;
  state.returnSnapshot = null;
  state.returnFocus = null;
  state.view = createEmptyView();
  state.generations.preview += 1;
  state.view.preview.generation = state.generations.preview;
  return {
    prepared: true,
    generation: state.generations.lookup,
    source: cloneValue(state.source),
    targetContext: cloneValue(state.targetContext),
  };
}

export function syncGitCommitLinkTarget(state, options = {}) {
  if (!state.source) return { changed: false, reset: false, closedBrowse: false, reason: 'no-source' };
  const resolved = resolveLookupTargetContext(options, state.projectRoot);
  if (!resolved) return { changed: false, reset: false, closedBrowse: false, reason: 'no-project' };
  if (state.projectRoot && !sameProjectRoot(state.projectRoot, resolved.projectRoot)) {
    return { changed: false, reset: false, closedBrowse: false, reason: 'project-changed' };
  }
  const previous = state.targetContext;
  const next = resolved.targetContext;
  const changed = !sameLinkTargetContext(previous, next);
  if (!changed) return { changed: false, reset: false, closedBrowse: false };
  const identityChanged = !sameLinkTargetIdentity(previous, next);
  const hasLookupState = state.lookup.status !== 'idle'
    || Boolean(state.lookup.result)
    || Boolean(state.lookup.failure)
    || state.lookup.generation !== state.generations.lookup
    || state.view.entries.length > 0
    || Boolean(state.view.activeTicketId)
    || state.view.preview.status !== 'idle'
    || state.page === GIT_LINK_PAGE.browse;
  state.projectRoot = resolved.projectRoot;
  state.targetContext = cloneValue(next);
  if (identityChanged && hasLookupState) {
    state.generations.lookup += 1;
    state.lookup = createEmptyLookup();
    state.lookup.generation = state.generations.lookup;
    if (state.page === GIT_LINK_PAGE.browse) {
      resetBrowseToSource(state);
      return { changed: true, reset: true, closedBrowse: true };
    }
    state.view = createEmptyView();
    state.generations.preview += 1;
    state.view.preview.generation = state.generations.preview;
    state.returnSnapshot = null;
    state.returnFocus = null;
    state.detached = null;
    return { changed: true, reset: true, closedBrowse: false };
  }
  return { changed: true, reset: false, closedBrowse: false };
}

export function setGitLinkViewportWide(state, isWide) {
  const next = Boolean(isWide);
  const changed = state.isWide !== next;
  state.isWide = next;
  if (next) return { changed, isWide: true, invalidated: false, closedBrowse: false };
  const closedBrowse = state.page === GIT_LINK_PAGE.browse;
  const invalidated = Boolean(
    closedBrowse
    || state.source
    || state.lookup.status !== 'idle'
    || state.returnSnapshot
    || state.detached,
  );
  if (invalidated) clearAssociationState(state);
  return { changed, isWide: false, invalidated, closedBrowse };
}

export function beginGitCommitLinkLookup(state, options = {}) {
  if (!state.isWide) return { started: false, reason: 'narrow', generation: state.generations.lookup };
  const source = normalizeCommitSource(options.source);
  if (!source) return { started: false, reason: 'invalid-source', generation: state.generations.lookup };
  const resolved = resolveLookupTargetContext(options, state.projectRoot);
  if (!resolved) return { started: false, reason: 'no-project', generation: state.generations.lookup };
  const { projectRoot, targetContext } = resolved;
  if (targetContext.associationsAvailable === false) {
    return { started: false, reason: 'target-unavailable', generation: state.generations.lookup };
  }
  if (state.projectRoot && !sameProjectRoot(state.projectRoot, projectRoot)) {
    switchGitLinkProject(state, projectRoot);
  }
  const previousSourceHash = state.source?.hash || null;
  if (state.page === GIT_LINK_PAGE.browse && previousSourceHash !== source.hash) {
    // 关联页打开期间不可能换来源提交；若发生则按新来源重置，不保留旧返回快照。
    resetBrowseToSource(state);
  }
  state.projectRoot = projectRoot;
  state.source = source;
  state.targetContext = targetContext;
  state.sourceList = normalizeSourceList(options.sourceList) || createEmptySourceList();
  state.generations.lookup += 1;
  state.lookup = {
    status: 'loading',
    generation: state.generations.lookup,
    complete: false,
    reasons: [],
    unresolved: [],
    result: null,
    failure: null,
  };
  if (state.page === GIT_LINK_PAGE.source) {
    state.view = createEmptyView();
    state.view.preview.generation = state.generations.preview;
  }
  return {
    started: true,
    generation: state.generations.lookup,
    source: cloneValue(state.source),
    targetContext: cloneValue(state.targetContext),
  };
}

function resetBrowseToSource(state) {
  state.page = GIT_LINK_PAGE.source;
  state.returnSnapshot = null;
  state.returnFocus = null;
  state.detached = null;
  state.view = createEmptyView();
  state.generations.preview += 1;
  state.view.preview.generation = state.generations.preview;
}

export function applyGitCommitLinkLookup(state, generation, result) {
  if (generation !== state.generations.lookup) {
    return { applied: false, stale: true, reason: 'generation', lookup: cloneValue(state.lookup) };
  }
  if (!result || typeof result !== 'object') {
    return { applied: false, stale: false, reason: 'invalid-result', lookup: cloneValue(state.lookup) };
  }
  const resultSource = normalizeCommitSource(result.source);
  if (resultSource && state.source && resultSource.hash !== state.source.hash) {
    return { applied: false, stale: true, reason: 'source-mismatch', lookup: cloneValue(state.lookup) };
  }
  const rawTargets = Array.isArray(result.targets) ? result.targets : [];
  const rawCandidates = Array.isArray(result.candidates) ? result.candidates : [];
  const unresolved = normalizeReasons(result.unresolved);
  const reasons = normalizeReasons(result.reasons);
  const counts = { targets: rawTargets.length, candidates: rawCandidates.length };
  const status = lookupStatusFromResult(
    typeof result.status === 'string' ? result.status : '',
    counts,
    reasons.length,
    unresolved.length,
  );
  const entries = buildEntries(rawTargets, rawCandidates, state.sourceList);
  const entryIds = new Set(entries.map((entry) => entry.id));
  state.lookup = {
    status,
    generation,
    complete: Boolean(result.complete ?? reasons.length === 0) && reasons.length === 0 && status !== 'partial',
    reasons,
    unresolved,
    result: cloneValue(result),
    failure: null,
  };
  if (resultSource && state.source) {
    state.source = { ...state.source, ...resultSource, hash: resultSource.hash, shortHash: resultSource.shortHash || state.source.shortHash };
  }
  const view = state.view;
  if (state.page === GIT_LINK_PAGE.browse) {
    view.entries = entries;
    const activeId = view.activeTicketId;
    const stillThere = activeId ? entries.find((entry) => entry.id === activeId) : null;
    if (stillThere) {
      view.activeTarget = cloneValue(stillThere);
    } else {
      const firstDefinite = entries.find((entry) => !entry.ambiguous) || null;
      if (firstDefinite) {
        startPreviewLocked(state, firstDefinite);
      } else {
        view.activeTicketId = null;
        view.activeTarget = null;
        state.generations.preview += 1;
        view.preview = createEmptyPreview();
        view.preview.generation = state.generations.preview;
      }
    }
  } else {
    view.entries = entries;
    view.activeTicketId = null;
    view.activeTarget = null;
  }
  return {
    applied: true,
    stale: false,
    generation,
    status,
    complete: Boolean(state.lookup.complete),
    entries: cloneValue(entries),
    entryIds: [...entryIds],
    activeTicketId: view.activeTicketId,
    previewGeneration: view.activeTicketId ? view.preview.generation : null,
  };
}

export function failGitCommitLinkLookup(state, generation, failure) {
  if (generation !== state.generations.lookup) {
    return { applied: false, stale: true, reason: 'generation', lookup: cloneValue(state.lookup) };
  }
  const normalized = normalizeFailure(failure);
  state.lookup = {
    status: 'failed',
    generation,
    complete: false,
    reasons: [cloneValue(normalized)],
    unresolved: [],
    result: null,
    failure: normalized,
  };
  state.view.entries = [];
  state.view.activeTicketId = null;
  state.view.activeTarget = null;
  state.generations.preview += 1;
  state.view.preview = createEmptyPreview();
  state.view.preview.generation = state.generations.preview;
  return { applied: true, stale: false, generation, failure: cloneValue(normalized), status: 'failed' };
}

export function getGitLinkLauncher(state) {
  const lookup = describeLookup(state.lookup);
  const availability = linkTargetAvailability(state, GIT_LINK_UNAVAILABLE_FALLBACK);
  const visible = Boolean(state.isWide && state.page === GIT_LINK_PAGE.source && state.source);
  const launcher = {
    visible,
    available: availability.available,
    unavailableReason: availability.reason,
    canLookup: false,
    lookupLabel: null,
    status: lookup.status,
    statusText: lookup.statusText,
    busy: lookup.busy,
    complete: lookup.complete,
    incomplete: lookup.incomplete,
    reasons: lookup.reasons,
    unresolved: lookup.unresolved,
    failure: lookup.failure,
    canAct: false,
    action: null,
    buttonLabel: null,
    targetId: null,
  };
  if (!visible) return launcher;
  if (!availability.available) {
    launcher.statusText = availability.reason;
    return launcher;
  }
  const status = state.lookup.status;
  launcher.canLookup = status !== 'loading';
  launcher.lookupLabel = launcher.canLookup
    ? (status === 'idle' ? GIT_LINK_LOOKUP_BUTTON : GIT_LINK_RETRY_BUTTON)
    : null;
  const entries = buildEntries(
    state.lookup.result?.targets,
    state.lookup.result?.candidates,
    state.sourceList,
  );
  const definiteTargets = entries.filter((entry) => !entry.ambiguous);
  const candidates = entries.filter((entry) => entry.ambiguous);
  const unresolvedCount = state.lookup.unresolved.length;
  const allReasons = lookup.reasons;
  const directTarget = status !== 'loading' && status !== 'failed'
    && definiteTargets.length === 1
    && candidates.length === 0
    && unresolvedCount === 0
    ? definiteTargets[0]
    : null;
  if (directTarget) {
    launcher.canAct = true;
    launcher.action = 'open';
    launcher.buttonLabel = `${GIT_LINK_TICKET_BUTTON_PREFIX} ${directTarget.label}`;
    launcher.targetId = directTarget.id;
    return launcher;
  }
  const browsable = status === 'found' || status === 'partial' || status === 'failed'
    || (status === 'none' && allReasons.length > 0);
  if (browsable) {
    // 零命中且完整时没有可浏览内容；否则让多目标、歧义、受限与失败都能进入页面查看原因并返回。
    const hasAnyReason = allReasons.length > 0 || unresolvedCount > 0 || lookup.failure;
    if (entries.length > 0 || hasAnyReason) {
      launcher.canAct = true;
      launcher.action = 'browse';
      launcher.buttonLabel = GIT_LINK_BROWSE_BUTTON;
      launcher.targetId = null;
    }
  }
  return launcher;
}

function snapshotOrNull(value) {
  if (value === undefined || value === null) return null;
  return cloneValue(value);
}

function enterBrowse(state, { openedAs, selectedEntry = null, snapshot = null, focus = null }) {
  state.page = GIT_LINK_PAGE.browse;
  state.detached = null;
  state.returnSnapshot = snapshotOrNull(snapshot);
  state.returnFocus = snapshotOrNull(focus);
  state.view = createEmptyView();
  state.view.openedAs = openedAs;
  state.view.entries = buildEntries(
    state.lookup.result?.targets,
    state.lookup.result?.candidates,
    state.sourceList,
  );
  state.generations.preview += 1;
  let previewGeneration = null;
  if (selectedEntry) {
    previewGeneration = startPreviewLocked(state, selectedEntry);
  } else {
    state.view.preview.generation = state.generations.preview;
  }
  return {
    opened: true,
    page: GIT_LINK_PAGE.browse,
    openedAs,
    entries: cloneValue(state.view.entries),
    activeTicketId: state.view.activeTicketId,
    previewGeneration,
  };
}

export function openGitLinkTarget(state, options = {}) {
  if (!state.isWide) return { opened: false, reason: 'narrow' };
  if (state.page !== GIT_LINK_PAGE.source) return { opened: false, reason: 'already-browsing' };
  const launcher = getGitLinkLauncher(state);
  if (launcher.action !== 'open') return { opened: false, reason: 'no-unique-target' };
  const targetId = options.targetId ?? launcher.targetId;
  if (!targetId || targetId !== launcher.targetId) return { opened: false, reason: 'target-mismatch' };
  const entries = buildEntries(
    state.lookup.result?.targets,
    state.lookup.result?.candidates,
    state.sourceList,
  );
  const selected = entries.find((entry) => entry.id === targetId && !entry.ambiguous);
  if (!selected) return { opened: false, reason: 'no-unique-target' };
  return enterBrowse(state, {
    openedAs: 'target',
    selectedEntry: selected,
    snapshot: options.snapshot,
    focus: options.focus,
  });
}

export function openGitLinkBrowse(state, options = {}) {
  if (!state.isWide) return { opened: false, reason: 'narrow' };
  if (state.page !== GIT_LINK_PAGE.source) return { opened: false, reason: 'already-browsing' };
  const launcher = getGitLinkLauncher(state);
  if (launcher.action !== 'browse') return { opened: false, reason: 'not-browsable' };
  const entries = buildEntries(
    state.lookup.result?.targets,
    state.lookup.result?.candidates,
    state.sourceList,
  );
  // 多个确定目标时先选第一张确定票据；只有歧义候选时不自动打开任何候选。
  const selected = entries.find((entry) => !entry.ambiguous) || null;
  return enterBrowse(state, {
    openedAs: 'browse',
    selectedEntry: selected,
    snapshot: options.snapshot,
    focus: options.focus,
  });
}

export function getGitLinkView(state) {
  const lookup = describeLookup(state.lookup);
  const visible = Boolean(state.page === GIT_LINK_PAGE.browse && state.isWide);
  const detached = state.detached ? cloneValue(state.detached) : null;
  const source = state.source ? cloneValue(state.source) : null;
  const returnBar = visible && !detached && source
    ? { label: `← 返回 ${formatGitLinkSourceLabel(source)}`, sourceLabel: formatGitLinkSourceLabel(source) }
    : null;
  const entries = cloneValue(state.view.entries);
  return {
    visible,
    page: state.page,
    isWide: state.isWide,
    source,
    detached,
    returnBar,
    closeLabel: detached ? '关闭关联视图' : null,
    lookup,
    entries,
    activeTicketId: state.view.activeTicketId,
    activeTarget: state.view.activeTarget ? cloneValue(state.view.activeTarget) : null,
    preview: cloneValue(state.view.preview),
    splits: cloneValue(state.view.splits),
    openedAs: state.view.openedAs,
    hiddenTickets: entries
      .filter((entry) => entry.hiddenFromSource)
      .map((entry) => ({ id: entry.id, label: entry.label, hiddenNote: entry.hiddenNote })),
    canSelect: visible && entries.length > 0,
  };
}

export function setGitLinkSplit(state, id, value) {
  if (id !== 'rail' || state.page !== GIT_LINK_PAGE.browse) {
    return { changed: false, splits: cloneValue(state.view.splits) };
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return { changed: false, splits: cloneValue(state.view.splits) };
  state.view.splits = { ...state.view.splits, [id]: numeric };
  return { changed: true, splits: cloneValue(state.view.splits) };
}

export function resetGitLinkSplit(state, id) {
  if (id !== 'rail' || state.page !== GIT_LINK_PAGE.browse) {
    return { changed: false, splits: cloneValue(state.view.splits) };
  }
  state.view.splits = { ...state.view.splits, [id]: null };
  return { changed: true, splits: cloneValue(state.view.splits) };
}

export function selectGitLinkTicket(state, ticketId, options = {}) {
  const currentGeneration = state.generations.preview;
  if (!state.isWide || state.page !== GIT_LINK_PAGE.browse) {
    return { changed: false, accepted: false, reason: 'not-browsing', previewGeneration: currentGeneration };
  }
  let entry = state.view.entries.find((item) => item.id === ticketId) || null;
  if (!entry && state.detached && state.view.activeTicketId === ticketId) entry = state.view.activeTarget;
  if (!entry) {
    return { changed: false, accepted: false, reason: 'not-in-list', previewGeneration: currentGeneration };
  }
  if (!options.force && state.view.activeTicketId === ticketId) {
    return {
      changed: false,
      accepted: true,
      reason: '',
      ticketId,
      target: cloneValue(entry),
      previewGeneration: currentGeneration,
    };
  }
  const previewGeneration = startPreviewLocked(state, entry);
  return {
    changed: true,
    accepted: true,
    reason: '',
    ticketId,
    target: cloneValue(entry),
    previewGeneration,
  };
}

export function applyGitLinkTicketPreview(state, generation, ticketId, result) {
  const preview = state.view.preview;
  if (state.page !== GIT_LINK_PAGE.browse || !state.isWide) {
    return { applied: false, stale: true, reason: 'not-browsing', preview: cloneValue(preview) };
  }
  if (generation !== preview.generation || preview.ticketId !== ticketId || state.view.activeTicketId !== ticketId) {
    return { applied: false, stale: true, reason: 'generation', preview: cloneValue(preview) };
  }
  const payload = result && typeof result === 'object' ? result : {};
  if (payload.unavailable || !payload.object || typeof payload.markdown !== 'string') {
    preview.status = 'unavailable';
    preview.markdown = null;
    preview.object = payload.object ? cloneValue(payload.object) : null;
    preview.error = typeof payload.message === 'string' && payload.message.trim()
      ? payload.message.trim()
      : '当前票据内容不可读取。';
    return { applied: true, stale: false, status: 'unavailable', ticketId, preview: cloneValue(preview) };
  }
  preview.status = 'ready';
  preview.markdown = payload.markdown;
  preview.object = cloneValue(payload.object);
  preview.error = null;
  return { applied: true, stale: false, status: 'ready', ticketId, preview: cloneValue(preview) };
}

export function failGitLinkTicketPreview(state, generation, ticketId, error) {
  const preview = state.view.preview;
  if (state.page !== GIT_LINK_PAGE.browse || !state.isWide) {
    return { applied: false, stale: true, reason: 'not-browsing', preview: cloneValue(preview) };
  }
  if (generation !== preview.generation || preview.ticketId !== ticketId || state.view.activeTicketId !== ticketId) {
    return { applied: false, stale: true, reason: 'generation', preview: cloneValue(preview) };
  }
  preview.status = 'error';
  preview.markdown = null;
  preview.error = error instanceof Error
    ? error.message
    : (typeof error === 'string' && error.trim() ? error.trim() : '读取票据内容失败。');
  return { applied: true, stale: false, status: 'error', ticketId, preview: cloneValue(preview) };
}

export function leaveGitLinkView(state) {
  if (state.page !== GIT_LINK_PAGE.browse) {
    return {
      left: false,
      page: state.page,
      named: false,
      restored: false,
      snapshot: null,
      focus: null,
      detached: false,
    };
  }
  const wasDetached = Boolean(state.detached);
  const snapshot = wasDetached ? null : snapshotOrNull(state.returnSnapshot);
  const focus = wasDetached ? null : snapshotOrNull(state.returnFocus);
  state.page = GIT_LINK_PAGE.source;
  state.view = createEmptyView();
  state.generations.preview += 1;
  state.view.preview.generation = state.generations.preview;
  state.returnSnapshot = null;
  state.returnFocus = null;
  state.detached = null;
  return {
    left: true,
    page: state.page,
    named: !wasDetached,
    restored: Boolean(snapshot),
    snapshot,
    focus,
    detached: wasDetached,
  };
}

export function dropGitLinkSource(state, options = {}) {
  const hadBrowse = state.page === GIT_LINK_PAGE.browse;
  const hadReturnSnapshot = Boolean(state.returnSnapshot || state.returnFocus);
  const hadSource = Boolean(state.source || state.lookup.status !== 'idle' || state.lookup.result || state.page === GIT_LINK_PAGE.browse);
  const message = typeof options.message === 'string' ? options.message : '';
  clearAssociationState(state);
  return {
    dropped: hadSource,
    closedBrowse: hadBrowse,
    clearedReturnSnapshot: hadReturnSnapshot,
    restored: false,
    reason: typeof options.reason === 'string' ? options.reason : 'commit-missing',
    message,
  };
}

export function switchGitLinkProject(state, nextProjectRoot) {
  const next = normalizeProjectRoot(nextProjectRoot);
  if (sameProjectRoot(state.projectRoot, next)) {
    return {
      changed: false,
      invalidated: false,
      closedBrowse: false,
      clearedReturnSnapshot: false,
      projectRoot: state.projectRoot,
    };
  }
  const hadBrowse = state.page === GIT_LINK_PAGE.browse;
  const hadReturnSnapshot = Boolean(state.returnSnapshot || state.returnFocus);
  const hadState = Boolean(
    hadBrowse
    || state.source
    || state.lookup.status !== 'idle'
    || state.lookup.result
    || state.returnSnapshot
    || state.detached,
  );
  clearAssociationState(state);
  state.projectRoot = next;
  return {
    changed: true,
    invalidated: hadState,
    closedBrowse: hadBrowse,
    clearedReturnSnapshot: hadReturnSnapshot,
    restored: false,
    projectRoot: state.projectRoot,
  };
}

export function handleGitLinkWorktreeChange(state, options = {}) {
  const reason = options.reason === 'worktree-fallback' ? 'worktree-fallback' : 'worktree-changed';
  const previousCommitHash = state.source?.hash || null;
  const wasBrowsing = state.page === GIT_LINK_PAGE.browse;
  const activeTarget = state.view.activeTarget ? cloneValue(state.view.activeTarget) : null;
  const preserveTicket = Boolean(wasBrowsing && state.view.activeTicketId && activeTarget);
  const hadReturnSnapshot = Boolean(state.returnSnapshot || state.returnFocus);
  state.source = null;
  state.targetContext = null;
  state.sourceList = null;
  state.generations.lookup += 1;
  state.lookup = createEmptyLookup();
  state.lookup.generation = state.generations.lookup;
  state.returnSnapshot = null;
  state.returnFocus = null;
  if (preserveTicket) {
    // 当前票据与预览保留；原提交、旧关联列表、在途查询与返回旧提交的快照全部作废。
    state.page = GIT_LINK_PAGE.browse;
    state.view.entries = [];
    state.view.activeTicketId = activeTarget.id;
    state.view.activeTarget = activeTarget;
    if (state.view.preview.ticketId !== activeTarget.id) {
      state.generations.preview += 1;
      state.view.preview = createEmptyPreview();
      state.view.preview.generation = state.generations.preview;
    }
    const message = typeof options.message === 'string' && options.message.trim()
      ? options.message.trim()
      : (reason === 'worktree-fallback' ? GIT_LINK_DETACHED_FALLBACK_MESSAGE : GIT_LINK_DETACHED_WORKTREE_MESSAGE);
    state.detached = {
      code: reason,
      message,
      previousCommitHash,
      worktreeId: options.worktreeId ?? null,
    };
  } else {
    state.page = GIT_LINK_PAGE.source;
    state.detached = null;
    state.view = createEmptyView();
    state.generations.preview += 1;
    state.view.preview.generation = state.generations.preview;
  }
  return {
    changed: true,
    invalidated: true,
    preservedTicket: preserveTicket,
    closedBrowse: wasBrowsing && !preserveTicket,
    clearedReturnSnapshot: hadReturnSnapshot,
    previousCommitHash,
    activeTicketId: state.view.activeTicketId,
    detached: state.detached ? cloneValue(state.detached) : null,
  };
}

// ---- 票据 → 关联提交（仅宽栏）：入口、独立浏览页、提交详情/Diff、具名返回与作废 ----
// 与提交 → 关联票据方向共用同一模块但不共用状态；来源票据保留在任务预览，提交失效与工作树切换按本方向规则处理。

export const GIT_TICKET_LINK_IDLE_TEXT = '尚未查找关联提交';
export const GIT_TICKET_LINK_LOADING_TEXT = '正在查找关联提交…';
export const GIT_TICKET_LINK_LOOKUP_BUTTON = '查找关联提交';
export const GIT_TICKET_LINK_RETRY_BUTTON = '重新查找';
export const GIT_TICKET_LINK_UNAVAILABLE_FALLBACK = '观测目标不可用，无法查找关联提交。';
export const GIT_TICKET_LINK_NONE_TEXT = '已查完 · 未发现关联提交';
export const GIT_TICKET_LINK_PARTIAL_TEXT = '结果可能不完整';
export const GIT_TICKET_LINK_FAILED_TEXT = '查找失败';
export const GIT_TICKET_LINK_UNRESOLVED_TEXT = '已查完 · 引用不可用';
export const GIT_TICKET_LINK_OPEN_PREFIX = '打开';
export const GIT_TICKET_LINK_BROWSE_BUTTON = '浏览关联提交';
export const GIT_TICKET_LINK_HIDDEN_NOTE_SUFFIX = '此处单独展示，未修改原历史列表的搜索、筛选或已选对象。';
export const GIT_TICKET_LINK_AMBIGUOUS_SHORT_SHA_BADGE = '同短 SHA';
export const GIT_TICKET_LINK_AMBIGUOUS_BADGE = '歧义候选';

function normalizeTicketSource(source) {
  if (!source || typeof source !== 'object') return null;
  const id = typeof source.id === 'string' ? source.id.trim() : '';
  if (!id) return null;
  const normalized = {
    kind: 'ticket',
    id,
    relativePath: typeof source.relativePath === 'string' ? source.relativePath : '',
    featureName: typeof source.featureName === 'string' ? source.featureName.trim() : '',
    ticketNumber: source.ticketNumber ?? null,
    title: typeof source.title === 'string' ? source.title : '',
  };
  if (typeof source.ticketType === 'string' && source.ticketType.trim()) normalized.ticketType = source.ticketType.trim();
  if (typeof source.status === 'string' && source.status.trim()) normalized.status = source.status.trim();
  return normalized;
}

export function formatGitTicketLinkSourceLabel(source) {
  if (!source || typeof source !== 'object') return '票据';
  const feature = typeof source.featureName === 'string' ? source.featureName.trim() : '';
  const ticketNumber = source.ticketNumber !== undefined && source.ticketNumber !== null
    ? String(source.ticketNumber).trim()
    : '';
  if (feature && ticketNumber) return `票据 ${feature}#${ticketNumber}`;
  if (ticketNumber) return `票据 #${ticketNumber}`;
  if (typeof source.title === 'string' && source.title.trim()) return `票据 ${source.title.trim()}`;
  if (typeof source.relativePath === 'string' && source.relativePath.trim()) return `票据 ${source.relativePath.trim()}`;
  return '票据';
}

export function formatGitTicketLinkAmbiguityBadge(entry) {
  const code = entry && typeof entry === 'object' && entry.ambiguity && typeof entry.ambiguity === 'object'
    ? entry.ambiguity.code
    : entry?.ambiguityCode;
  return code === 'ambiguous-short-sha' ? GIT_TICKET_LINK_AMBIGUOUS_SHORT_SHA_BADGE : GIT_TICKET_LINK_AMBIGUOUS_BADGE;
}

function normalizeCommitTargetEntry(target) {
  if (!target || typeof target !== 'object') return null;
  const hash = typeof target.hash === 'string' ? target.hash.trim().toLowerCase() : '';
  if (!HASH_PATTERN.test(hash)) return null;
  const shortHash = typeof target.shortHash === 'string' && target.shortHash.trim()
    ? target.shortHash.trim()
    : hash.slice(0, 7);
  const parents = Array.isArray(target.parents)
    ? target.parents.filter((item) => typeof item === 'string')
    : [];
  return {
    kind: 'commit',
    hash,
    shortHash,
    subject: typeof target.subject === 'string' ? target.subject : '',
    authorName: typeof target.authorName === 'string' ? target.authorName : '',
    authorEmail: typeof target.authorEmail === 'string' ? target.authorEmail : '',
    authoredAt: target.authoredAt ?? null,
    authoredIso: typeof target.authoredIso === 'string' ? target.authoredIso : null,
    committedAt: target.committedAt ?? null,
    parents,
    isMerge: Boolean(target.isMerge || parents.length > 1),
    sortKey: Array.isArray(target.sortKey) ? cloneValue(target.sortKey) : null,
    sources: Array.isArray(target.sources) ? cloneValue(target.sources) : [],
    ambiguity: target.ambiguity && typeof target.ambiguity === 'object' ? cloneValue(target.ambiguity) : null,
  };
}

function normalizeCommitSourceList(sourceList) {
  if (!sourceList || typeof sourceList !== 'object') return null;
  const visibleHashes = Array.isArray(sourceList.visibleHashes)
    ? [...new Set(sourceList.visibleHashes
      .filter((hash) => typeof hash === 'string' && hash.trim())
      .map((hash) => hash.trim().toLowerCase()))]
    : null;
  const settingsText = typeof sourceList.settingsText === 'string' ? sourceList.settingsText.trim() : '';
  if (!visibleHashes && !settingsText) return null;
  return { visibleHashes, settingsText };
}

function commitEntryOrder(entry, fallbackIndex) {
  const sortKey = Array.isArray(entry.sortKey) ? entry.sortKey : null;
  if (sortKey && sortKey.length > 0) {
    return {
      primary: Number.isFinite(Number(sortKey[0])) ? Number(sortKey[0]) : (entry.ambiguous ? 1 : 0),
      secondary: Number.isFinite(Number(sortKey[1])) ? Number(sortKey[1]) : 0,
      tertiary: Number.isFinite(Number(sortKey[2])) ? Number(sortKey[2]) : 0,
      quaternary: typeof sortKey[3] === 'string' ? sortKey[3] : entry.hash,
      fallback: fallbackIndex,
    };
  }
  const ts = Number(entry.committedAt ?? entry.authoredAt ?? 0);
  return {
    primary: entry.ambiguous ? 1 : 0,
    secondary: Number.isFinite(ts) ? -ts : 0,
    tertiary: Number.MAX_SAFE_INTEGER,
    quaternary: entry.hash,
    fallback: fallbackIndex,
  };
}

function compareCommitEntriesByHistory(left, right) {
  const keys = ['primary', 'secondary', 'tertiary'];
  for (const key of keys) {
    if (left[key] !== right[key]) return left[key] - right[key];
  }
  if (left.quaternary !== right.quaternary) return left.quaternary < right.quaternary ? -1 : 1;
  return left.fallback - right.fallback;
}

function buildCommitEntries(targets, candidates, sourceList) {
  const visible = new Set(Array.isArray(sourceList?.visibleHashes) ? sourceList.visibleHashes : []);
  const settings = typeof sourceList?.settingsText === 'string' ? sourceList.settingsText.trim() : '';
  const hiddenNote = settings
    ? `原 Git 历史列表当前设置（${settings}）未包含该提交；${GIT_TICKET_LINK_HIDDEN_NOTE_SUFFIX}`
    : `原 Git 历史列表当前设置未包含该提交；${GIT_TICKET_LINK_HIDDEN_NOTE_SUFFIX}`;
  const seen = new Set();
  const definite = [];
  const ambiguous = [];
  let fallbackIndex = 0;
  const collect = (list, candidateSide, bucket) => {
    if (!Array.isArray(list)) return;
    for (const raw of list) {
      const entry = normalizeCommitTargetEntry(raw);
      if (!entry) continue;
      if (seen.has(entry.hash)) continue;
      seen.add(entry.hash);
      const isAmbiguous = candidateSide || raw.ambiguous === true;
      const ambiguity = isAmbiguous
        ? (entry.ambiguity || { code: 'ambiguous-target', message: '该引用同时对应多个可能提交，需手动核对选择。' })
        : null;
      const ambiguityBadge = isAmbiguous
        ? (ambiguity.code === 'ambiguous-short-sha' ? GIT_TICKET_LINK_AMBIGUOUS_SHORT_SHA_BADGE : GIT_TICKET_LINK_AMBIGUOUS_BADGE)
        : null;
      const hiddenFromSource = Boolean(sourceList && Array.isArray(sourceList.visibleHashes) && !visible.has(entry.hash));
      const built = {
        ...entry,
        ambiguous: isAmbiguous,
        ambiguity,
        ambiguityBadge,
        ambiguityNote: ambiguity
          ? (reasonMessage(ambiguity) || '该引用同时对应多个可能提交，需手动核对选择。')
          : null,
        label: entry.shortHash,
        hiddenFromSource,
        hiddenNote: hiddenFromSource ? hiddenNote : null,
      };
      const order = commitEntryOrder(built, fallbackIndex++);
      bucket.push({ entry: built, order });
    }
  };
  collect(targets, false, definite);
  collect(candidates, true, ambiguous);
  definite.sort((a, b) => compareCommitEntriesByHistory(a.order, b.order));
  ambiguous.sort((a, b) => compareCommitEntriesByHistory(a.order, b.order));
  return [...definite, ...ambiguous].map((item) => item.entry);
}

function createEmptyTicketDetail() {
  return { hash: null, status: 'idle', generation: 0, data: null, error: null };
}

function createEmptyTicketDiff() {
  return { generation: 0, status: 'idle', hash: null, path: null, data: null, error: null };
}

function createEmptyTicketView() {
  return {
    openedAs: null,
    entries: [],
    activeCommitHash: null,
    activeTarget: null,
    detail: createEmptyTicketDetail(),
    selectedFile: null,
    diff: createEmptyTicketDiff(),
    wrap: false,
    metaOpen: false,
    splits: { h: null, hf: null },
  };
}

function clearTicketViewState(state) {
  state.generations.detail += 1;
  state.generations.diff += 1;
  state.view = createEmptyTicketView();
  state.view.detail.generation = state.generations.detail;
  state.view.diff.generation = state.generations.diff;
}

function clearTicketDetailLocked(state) {
  const view = state.view;
  view.activeCommitHash = null;
  view.activeTarget = null;
  view.selectedFile = null;
  state.generations.detail += 1;
  view.detail = { hash: null, status: 'idle', generation: state.generations.detail, data: null, error: null };
  state.generations.diff += 1;
  view.diff = { generation: state.generations.diff, status: 'idle', hash: null, path: null, data: null, error: null };
}

function clearTicketDiffLocked(state) {
  state.generations.diff += 1;
  state.view.diff = {
    generation: state.generations.diff,
    status: 'idle',
    hash: state.view.activeCommitHash,
    path: null,
    data: null,
    error: null,
  };
}

function startTicketDetailLocked(state, entry) {
  const view = state.view;
  view.activeCommitHash = entry.hash;
  view.activeTarget = cloneValue(entry);
  view.selectedFile = null;
  state.generations.detail += 1;
  view.detail = {
    hash: entry.hash,
    status: 'loading',
    generation: state.generations.detail,
    data: null,
    error: null,
  };
  state.generations.diff += 1;
  view.diff = {
    generation: state.generations.diff,
    status: 'idle',
    hash: entry.hash,
    path: null,
    data: null,
    error: null,
  };
  return state.generations.detail;
}

function describeTicketLookup(lookup) {
  const status = lookup.status;
  const result = lookup.result && typeof lookup.result === 'object' ? lookup.result : {};
  const targets = Array.isArray(result.targets) ? result.targets : [];
  const candidates = Array.isArray(result.candidates) ? result.candidates : [];
  const entries = targets.length + candidates.length;
  const failure = lookup.failure ? cloneValue(lookup.failure) : null;
  const reasons = lookup.reasons.map(reasonMessage).filter(Boolean);
  const unresolvedMessages = lookup.unresolved
    .map((item) => reasonMessage(item?.reason))
    .filter(Boolean);
  const allReasons = [...reasons, ...unresolvedMessages];
  let statusText = GIT_TICKET_LINK_IDLE_TEXT;
  if (status === 'loading') statusText = GIT_TICKET_LINK_LOADING_TEXT;
  else if (status === 'none') statusText = GIT_TICKET_LINK_NONE_TEXT;
  else if (status === 'failed') {
    statusText = failure && failure.message
      ? `${GIT_TICKET_LINK_FAILED_TEXT}：${failure.message}`
      : (lookup.unresolved.length > 0 ? GIT_TICKET_LINK_UNRESOLVED_TEXT : GIT_TICKET_LINK_FAILED_TEXT);
  } else if (status === 'partial') {
    statusText = entries > 0
      ? `${GIT_TICKET_LINK_PARTIAL_TEXT} · 已找到 ${entries} 个关联提交`
      : GIT_TICKET_LINK_PARTIAL_TEXT;
  } else if (status === 'found') {
    statusText = `已查完 · 找到 ${entries} 个关联提交`;
  }
  return {
    status,
    statusText,
    busy: status === 'loading',
    complete: Boolean(lookup.complete),
    incomplete: status === 'partial' || status === 'failed' || !lookup.complete,
    reasons: allReasons,
    reasonDetails: lookup.reasons.map(cloneValue),
    unresolved: cloneValue(lookup.unresolved),
    failure,
    entriesCount: entries,
    hasDetails: entries > 0 || lookup.unresolved.length > 0 || status === 'partial' || status === 'failed',
  };
}

function clearTicketAssociationState(state) {
  state.page = GIT_LINK_PAGE.source;
  state.source = null;
  state.targetContext = null;
  state.worktreeId = null;
  state.scopePrefix = '';
  state.sourceList = null;
  state.generations.lookup += 1;
  state.lookup = createEmptyLookup();
  state.lookup.generation = state.generations.lookup;
  clearTicketViewState(state);
  state.returnSnapshot = null;
  state.returnFocus = null;
}

export function createGitTicketLinkViewState(options = {}) {
  return {
    isWide: options.isWide !== false,
    projectRoot: normalizeProjectRoot(options.projectRoot),
    page: GIT_LINK_PAGE.source,
    source: null,
    targetContext: null,
    worktreeId: null,
    scopePrefix: '',
    sourceList: null,
    lookup: createEmptyLookup(),
    view: createEmptyTicketView(),
    returnSnapshot: null,
    returnFocus: null,
    generations: { lookup: 0, detail: 0, diff: 0 },
  };
}

export function prepareGitTicketLinkSource(state, options = {}) {
  if (!state.isWide) return { prepared: false, reason: 'narrow', generation: state.generations.lookup };
  const source = normalizeTicketSource(options.source);
  if (!source) return { prepared: false, reason: 'invalid-source', generation: state.generations.lookup };
  const resolved = resolveLookupTargetContext(options, state.projectRoot);
  if (!resolved) return { prepared: false, reason: 'no-project', generation: state.generations.lookup };
  const { sharedTarget, projectRoot, targetContext } = resolved;
  if (state.projectRoot && !sameProjectRoot(state.projectRoot, projectRoot)) {
    switchGitTicketLinkProject(state, projectRoot);
  }
  state.projectRoot = projectRoot;
  state.source = source;
  state.targetContext = targetContext;
  state.worktreeId = targetContext.worktreeId;
  state.scopePrefix = sharedTarget ? sharedTarget.relativeSubdir : '';
  state.sourceList = normalizeCommitSourceList(options.sourceList);
  state.page = GIT_LINK_PAGE.source;
  state.returnSnapshot = null;
  state.returnFocus = null;
  state.generations.lookup += 1;
  state.lookup = createEmptyLookup();
  state.lookup.generation = state.generations.lookup;
  clearTicketViewState(state);
  return {
    prepared: true,
    generation: state.generations.lookup,
    source: cloneValue(state.source),
    targetContext: cloneValue(state.targetContext),
  };
}

function hasTicketLinkLookupState(state) {
  return state.lookup.status !== 'idle'
    || Boolean(state.lookup.result)
    || Boolean(state.lookup.failure)
    || state.lookup.generation !== state.generations.lookup
    || state.view.entries.length > 0
    || Boolean(state.view.activeCommitHash)
    || state.view.detail.status !== 'idle'
    || state.view.diff.status !== 'idle';
}

export function syncGitTicketLinkTarget(state, options = {}) {
  if (!state.source) return { changed: false, reset: false, closedBrowse: false, reason: 'no-source' };
  const resolved = resolveLookupTargetContext(options, state.projectRoot);
  if (!resolved) return { changed: false, reset: false, closedBrowse: false, reason: 'no-project' };
  if (state.projectRoot && !sameProjectRoot(state.projectRoot, resolved.projectRoot)) {
    return { changed: false, reset: false, closedBrowse: false, reason: 'project-changed' };
  }
  const previous = state.targetContext;
  const next = resolved.targetContext;
  const changed = !sameLinkTargetContext(previous, next);
  if (!changed) return { changed: false, reset: false, closedBrowse: false };
  const identityChanged = !sameLinkTargetIdentity(previous, next);
  const hasLookupState = hasTicketLinkLookupState(state);
  const wasBrowsing = state.page === GIT_LINK_PAGE.browse;
  state.projectRoot = resolved.projectRoot;
  state.targetContext = cloneValue(next);
  state.worktreeId = next.worktreeId || state.worktreeId;
  state.scopePrefix = resolved.sharedTarget ? (next.relativeSubdir || '') : state.scopePrefix;
  if (identityChanged && hasLookupState) {
    state.generations.lookup += 1;
    state.lookup = createEmptyLookup();
    state.lookup.generation = state.generations.lookup;
    if (wasBrowsing) {
      state.view.entries = [];
      clearTicketDetailLocked(state);
      return { changed: true, reset: true, closedBrowse: false, keptBrowse: true };
    }
    clearTicketViewState(state);
    state.returnSnapshot = null;
    state.returnFocus = null;
    return { changed: true, reset: true, closedBrowse: false, keptBrowse: false };
  }
  return { changed: true, reset: false, closedBrowse: false, keptBrowse: wasBrowsing };
}

export function setGitTicketLinkViewportWide(state, isWide) {
  const next = Boolean(isWide);
  const changed = state.isWide !== next;
  state.isWide = next;
  if (next) return { changed, isWide: true, invalidated: false, closedBrowse: false };
  const closedBrowse = state.page === GIT_LINK_PAGE.browse;
  const invalidated = Boolean(
    closedBrowse
    || state.source
    || state.lookup.status !== 'idle'
    || state.returnSnapshot
    || state.targetContext,
  );
  if (invalidated) clearTicketAssociationState(state);
  return { changed, isWide: false, invalidated, closedBrowse };
}

export function beginGitTicketLinkLookup(state, options = {}) {
  if (!state.isWide) return { started: false, reason: 'narrow', generation: state.generations.lookup };
  const source = normalizeTicketSource(options.source);
  if (!source) return { started: false, reason: 'invalid-source', generation: state.generations.lookup };
  const resolved = resolveLookupTargetContext(options, state.projectRoot);
  if (!resolved) return { started: false, reason: 'no-project', generation: state.generations.lookup };
  const { sharedTarget, projectRoot, targetContext } = resolved;
  if (targetContext.associationsAvailable === false) {
    return { started: false, reason: 'target-unavailable', generation: state.generations.lookup };
  }
  if (state.projectRoot && !sameProjectRoot(state.projectRoot, projectRoot)) {
    switchGitTicketLinkProject(state, projectRoot);
  }
  const previousSourceId = state.source?.id || null;
  if (state.page === GIT_LINK_PAGE.browse && previousSourceId !== source.id) {
    // 关联页打开期间换来源票据：回到来源态并按新票据重置，不保留旧返回快照。
    state.page = GIT_LINK_PAGE.source;
    state.returnSnapshot = null;
    state.returnFocus = null;
    clearTicketViewState(state);
  }
  state.projectRoot = projectRoot;
  state.source = source;
  state.targetContext = targetContext;
  state.worktreeId = state.targetContext.worktreeId;
  state.scopePrefix = sharedTarget ? sharedTarget.relativeSubdir : '';
  state.sourceList = normalizeCommitSourceList(options.sourceList);
  state.generations.lookup += 1;
  state.lookup = {
    status: 'loading',
    generation: state.generations.lookup,
    complete: false,
    reasons: [],
    unresolved: [],
    result: null,
    failure: null,
  };
  if (state.page === GIT_LINK_PAGE.source) clearTicketViewState(state);
  return {
    started: true,
    generation: state.generations.lookup,
    source: cloneValue(state.source),
    targetContext: cloneValue(state.targetContext),
  };
}

export function applyGitTicketLinkLookup(state, generation, result) {
  if (generation !== state.generations.lookup) {
    return { applied: false, stale: true, reason: 'generation', lookup: cloneValue(state.lookup) };
  }
  if (!result || typeof result !== 'object') {
    return { applied: false, stale: false, reason: 'invalid-result', lookup: cloneValue(state.lookup) };
  }
  if (typeof result.direction === 'string' && result.direction !== 'ticket-to-commits') {
    return { applied: false, stale: false, reason: 'invalid-result', lookup: cloneValue(state.lookup) };
  }
  const resultSource = normalizeTicketSource(result.source);
  if (resultSource && state.source && resultSource.id !== state.source.id) {
    return { applied: false, stale: true, reason: 'source-mismatch', lookup: cloneValue(state.lookup) };
  }
  const rawTargets = Array.isArray(result.targets) ? result.targets : [];
  const rawCandidates = Array.isArray(result.candidates) ? result.candidates : [];
  const unresolved = normalizeReasons(result.unresolved);
  const reasons = normalizeReasons(result.reasons);
  const counts = { targets: rawTargets.length, candidates: rawCandidates.length };
  const status = lookupStatusFromResult(
    typeof result.status === 'string' ? result.status : '',
    counts,
    reasons.length,
    unresolved.length,
  );
  const entries = buildCommitEntries(rawTargets, rawCandidates, state.sourceList);
  state.lookup = {
    status,
    generation,
    complete: Boolean(result.complete ?? reasons.length === 0) && reasons.length === 0 && status !== 'partial',
    reasons,
    unresolved,
    result: cloneValue(result),
    failure: null,
  };
  if (resultSource && state.source) {
    state.source = { ...state.source, ...resultSource, id: state.source.id };
  }
  if (typeof result.worktreeId === 'string' && result.worktreeId) {
    state.worktreeId = result.worktreeId;
    if (state.targetContext) state.targetContext.worktreeId = result.worktreeId;
  }
  if (typeof result.scopePrefix === 'string') state.scopePrefix = result.scopePrefix;
  const view = state.view;
  let detailGeneration = null;
  if (state.page === GIT_LINK_PAGE.browse) {
    view.entries = entries;
    const activeHash = view.activeCommitHash;
    const stillThere = activeHash ? entries.find((entry) => entry.hash === activeHash) : null;
    if (stillThere) {
      view.activeTarget = cloneValue(stillThere);
      if (!view.detail || view.detail.hash !== activeHash || view.detail.status === 'idle') {
        detailGeneration = startTicketDetailLocked(state, stillThere);
      }
    } else {
      const firstDefinite = entries.find((entry) => !entry.ambiguous) || null;
      if (firstDefinite) detailGeneration = startTicketDetailLocked(state, firstDefinite);
      else clearTicketDetailLocked(state);
    }
  } else {
    view.entries = entries;
    clearTicketDetailLocked(state);
  }
  return {
    applied: true,
    stale: false,
    generation,
    status,
    complete: Boolean(state.lookup.complete),
    entries: cloneValue(entries),
    activeCommitHash: view.activeCommitHash,
    detailGeneration,
  };
}

export function failGitTicketLinkLookup(state, generation, failure) {
  if (generation !== state.generations.lookup) {
    return { applied: false, stale: true, reason: 'generation', lookup: cloneValue(state.lookup) };
  }
  const normalized = normalizeFailure(failure, '无法查询关联提交。');
  state.lookup = {
    status: 'failed',
    generation,
    complete: false,
    reasons: [cloneValue(normalized)],
    unresolved: [],
    result: null,
    failure: normalized,
  };
  state.view.entries = [];
  clearTicketDetailLocked(state);
  return { applied: true, stale: false, generation, failure: cloneValue(normalized), status: 'failed' };
}

export function getGitTicketLinkLauncher(state) {
  const lookup = describeTicketLookup(state.lookup);
  const availability = linkTargetAvailability(state, GIT_TICKET_LINK_UNAVAILABLE_FALLBACK);
  const visible = Boolean(state.isWide && state.page === GIT_LINK_PAGE.source && state.source);
  const launcher = {
    visible,
    available: availability.available,
    unavailableReason: availability.reason,
    canLookup: false,
    lookupLabel: null,
    status: lookup.status,
    statusText: lookup.statusText,
    busy: lookup.busy,
    complete: lookup.complete,
    incomplete: lookup.incomplete,
    reasons: lookup.reasons,
    unresolved: lookup.unresolved,
    failure: lookup.failure,
    canAct: false,
    action: null,
    buttonLabel: null,
    targetHash: null,
  };
  if (!visible) return launcher;
  if (!availability.available) {
    launcher.statusText = availability.reason;
    return launcher;
  }
  const status = state.lookup.status;
  launcher.canLookup = status !== 'loading';
  launcher.lookupLabel = launcher.canLookup
    ? (status === 'idle' ? GIT_TICKET_LINK_LOOKUP_BUTTON : GIT_TICKET_LINK_RETRY_BUTTON)
    : null;
  const entries = buildCommitEntries(
    state.lookup.result?.targets,
    state.lookup.result?.candidates,
    state.sourceList,
  );
  const definiteTargets = entries.filter((entry) => !entry.ambiguous);
  const candidates = entries.filter((entry) => entry.ambiguous);
  const unresolvedCount = state.lookup.unresolved.length;
  const allReasons = lookup.reasons;
  const directTarget = status !== 'loading' && status !== 'failed'
    && definiteTargets.length === 1
    && candidates.length === 0
    && unresolvedCount === 0
    ? definiteTargets[0]
    : null;
  if (directTarget) {
    launcher.canAct = true;
    launcher.action = 'open';
    launcher.buttonLabel = `${GIT_TICKET_LINK_OPEN_PREFIX} ${directTarget.label}`;
    launcher.targetHash = directTarget.hash;
    return launcher;
  }
  const browsable = status === 'found' || status === 'partial' || status === 'failed'
    || (status === 'none' && allReasons.length > 0);
  if (browsable) {
    const hasAnyReason = allReasons.length > 0 || unresolvedCount > 0 || lookup.failure;
    if (entries.length > 0 || hasAnyReason) {
      launcher.canAct = true;
      launcher.action = 'browse';
      launcher.buttonLabel = GIT_TICKET_LINK_BROWSE_BUTTON;
      launcher.targetHash = null;
    }
  }
  return launcher;
}

function enterTicketBrowse(state, { openedAs, selectedHash = null, snapshot = null, focus = null }) {
  state.page = GIT_LINK_PAGE.browse;
  state.returnSnapshot = snapshotOrNull(snapshot);
  state.returnFocus = snapshotOrNull(focus);
  state.view = createEmptyTicketView();
  state.view.openedAs = openedAs;
  state.view.entries = buildCommitEntries(
    state.lookup.result?.targets,
    state.lookup.result?.candidates,
    state.sourceList,
  );
  state.generations.detail += 1;
  state.view.detail.generation = state.generations.detail;
  state.generations.diff += 1;
  state.view.diff.generation = state.generations.diff;
  const wanted = typeof selectedHash === 'string' ? selectedHash.trim().toLowerCase() : '';
  const entry = openedAs === 'target' && wanted
    ? state.view.entries.find((item) => item.hash === wanted && !item.ambiguous) || null
    : state.view.entries.find((item) => !item.ambiguous) || null;
  let detailGeneration = null;
  if (entry) detailGeneration = startTicketDetailLocked(state, entry);
  return {
    opened: true,
    page: GIT_LINK_PAGE.browse,
    openedAs,
    entries: cloneValue(state.view.entries),
    activeCommitHash: state.view.activeCommitHash,
    detailGeneration,
  };
}

export function openGitTicketLinkTarget(state, options = {}) {
  if (!state.isWide) return { opened: false, reason: 'narrow' };
  if (state.page !== GIT_LINK_PAGE.source) return { opened: false, reason: 'already-browsing' };
  const launcher = getGitTicketLinkLauncher(state);
  if (launcher.action !== 'open') return { opened: false, reason: 'no-unique-target' };
  const targetHash = typeof options.targetHash === 'string' ? options.targetHash.trim().toLowerCase() : launcher.targetHash;
  if (!targetHash || targetHash !== launcher.targetHash) return { opened: false, reason: 'target-mismatch' };
  return enterTicketBrowse(state, {
    openedAs: 'target',
    selectedHash: targetHash,
    snapshot: options.snapshot,
    focus: options.focus,
  });
}

export function openGitTicketLinkBrowse(state, options = {}) {
  if (!state.isWide) return { opened: false, reason: 'narrow' };
  if (state.page !== GIT_LINK_PAGE.source) return { opened: false, reason: 'already-browsing' };
  const launcher = getGitTicketLinkLauncher(state);
  if (launcher.action !== 'browse') return { opened: false, reason: 'not-browsable' };
  return enterTicketBrowse(state, {
    openedAs: 'browse',
    snapshot: options.snapshot,
    focus: options.focus,
  });
}

export function selectGitTicketLinkCommit(state, hash, options = {}) {
  const currentGeneration = state.generations.detail;
  if (!state.isWide || state.page !== GIT_LINK_PAGE.browse) {
    return { changed: false, accepted: false, reason: 'not-browsing', detailGeneration: currentGeneration };
  }
  const normalized = typeof hash === 'string' ? hash.trim().toLowerCase() : '';
  const entry = state.view.entries.find((item) => item.hash === normalized) || null;
  if (!entry) {
    return { changed: false, accepted: false, reason: 'not-in-list', detailGeneration: currentGeneration };
  }
  if (!options.force && state.view.activeCommitHash === normalized) {
    return {
      changed: false,
      accepted: true,
      reason: '',
      commitHash: normalized,
      target: cloneValue(entry),
      detailGeneration: currentGeneration,
    };
  }
  const detailGeneration = startTicketDetailLocked(state, entry);
  return {
    changed: true,
    accepted: true,
    reason: '',
    commitHash: normalized,
    target: cloneValue(entry),
    detailGeneration,
  };
}

export function applyGitTicketLinkCommitDetail(state, generation, hash, result) {
  const view = state.view;
  const normalized = typeof hash === 'string' ? hash.trim().toLowerCase() : '';
  if (state.page !== GIT_LINK_PAGE.browse || !state.isWide) {
    return { applied: false, stale: true, reason: 'not-browsing', detail: cloneValue(view.detail) };
  }
  if (generation !== view.detail.generation || view.detail.hash !== normalized || view.activeCommitHash !== normalized) {
    return { applied: false, stale: true, reason: 'generation', detail: cloneValue(view.detail) };
  }
  const payload = result && typeof result === 'object' ? result : null;
  if (!payload || !Array.isArray(payload.files)) {
    view.detail.status = 'error';
    view.detail.data = null;
    view.detail.error = '无法解析提交详情：返回结果缺少变更文件清单。';
    view.selectedFile = null;
    clearTicketDiffLocked(state);
    return {
      applied: true,
      stale: false,
      status: 'error',
      hash: normalized,
      detail: cloneValue(view.detail),
      selectedFile: null,
      file: null,
      diffGeneration: null,
    };
  }
  view.detail.status = 'ready';
  view.detail.data = cloneValue(payload);
  view.detail.error = null;
  const files = payload.files.filter((file) => file && typeof file === 'object');
  if (Array.isArray(payload.files) && files.length !== payload.files.length) {
    view.detail.data.files = files;
  }
  let nextFile = view.selectedFile ? files.find((file) => file.path === view.selectedFile) || null : null;
  if (!nextFile) nextFile = files[0] || null;
  view.selectedFile = nextFile ? nextFile.path : null;
  if (nextFile) {
    state.generations.diff += 1;
    view.diff = {
      generation: state.generations.diff,
      status: 'loading',
      hash: normalized,
      path: nextFile.path,
      data: null,
      error: null,
    };
  } else {
    clearTicketDiffLocked(state);
    view.selectedFile = null;
  }
  return {
    applied: true,
    stale: false,
    status: 'ready',
    hash: normalized,
    detail: cloneValue(view.detail),
    selectedFile: view.selectedFile,
    file: nextFile ? cloneValue(nextFile) : null,
    diffGeneration: nextFile ? view.diff.generation : null,
  };
}

export function failGitTicketLinkCommitDetail(state, generation, hash, error) {
  const view = state.view;
  const normalized = typeof hash === 'string' ? hash.trim().toLowerCase() : '';
  if (state.page !== GIT_LINK_PAGE.browse || !state.isWide) {
    return { applied: false, stale: true, reason: 'not-browsing', detail: cloneValue(view.detail) };
  }
  if (generation !== view.detail.generation || view.detail.hash !== normalized || view.activeCommitHash !== normalized) {
    return { applied: false, stale: true, reason: 'generation', detail: cloneValue(view.detail) };
  }
  const message = error instanceof Error
    ? error.message
    : (typeof error === 'string' && error.trim() ? error.trim() : '读取提交详情失败。');
  view.detail.status = 'error';
  view.detail.data = null;
  view.detail.error = message.trim() || '读取提交详情失败。';
  view.selectedFile = null;
  clearTicketDiffLocked(state);
  return {
    applied: true,
    stale: false,
    status: 'error',
    hash: normalized,
    detail: cloneValue(view.detail),
    selectedFile: null,
    file: null,
    diffGeneration: null,
  };
}

export function selectGitTicketLinkFile(state, path, options = {}) {
  const view = state.view;
  if (!state.isWide || state.page !== GIT_LINK_PAGE.browse) {
    return { changed: false, accepted: false, reason: 'not-browsing', diffGeneration: state.generations.diff };
  }
  const detail = view.detail.status === 'ready' ? view.detail.data : null;
  if (!detail || view.activeCommitHash === null) {
    return { changed: false, accepted: false, reason: 'no-detail', diffGeneration: state.generations.diff };
  }
  const file = detail.files.find((item) => item && item.path === path) || null;
  if (!file) {
    return { changed: false, accepted: false, reason: 'not-in-list', diffGeneration: state.generations.diff };
  }
  if (!options.force && view.selectedFile === path) {
    return {
      changed: false,
      accepted: true,
      reason: '',
      hash: view.activeCommitHash,
      file: cloneValue(file),
      diffGeneration: view.diff.generation,
    };
  }
  view.selectedFile = path;
  state.generations.diff += 1;
  view.diff = {
    generation: state.generations.diff,
    status: 'loading',
    hash: view.activeCommitHash,
    path,
    data: null,
    error: null,
  };
  return {
    changed: true,
    accepted: true,
    reason: '',
    hash: view.activeCommitHash,
    file: cloneValue(file),
    diffGeneration: state.generations.diff,
  };
}

export function applyGitTicketLinkFileDiff(state, generation, hash, path, result) {
  const view = state.view;
  const normalized = typeof hash === 'string' ? hash.trim().toLowerCase() : '';
  if (state.page !== GIT_LINK_PAGE.browse || !state.isWide) {
    return { applied: false, stale: true, reason: 'not-browsing', diff: cloneValue(view.diff) };
  }
  if (generation !== view.diff.generation || view.diff.hash !== normalized
    || view.diff.path !== path || view.selectedFile !== path || view.activeCommitHash !== normalized) {
    return { applied: false, stale: true, reason: 'generation', diff: cloneValue(view.diff) };
  }
  if (!result || typeof result !== 'object') {
    view.diff.status = 'error';
    view.diff.data = null;
    view.diff.error = '无法解析提交文件 Diff。';
    return { applied: true, stale: false, status: 'error', hash: normalized, path, diff: cloneValue(view.diff) };
  }
  view.diff.status = 'ready';
  view.diff.data = cloneValue(result);
  view.diff.error = null;
  return { applied: true, stale: false, status: 'ready', hash: normalized, path, diff: cloneValue(view.diff) };
}

export function failGitTicketLinkFileDiff(state, generation, hash, path, error) {
  const view = state.view;
  const normalized = typeof hash === 'string' ? hash.trim().toLowerCase() : '';
  if (state.page !== GIT_LINK_PAGE.browse || !state.isWide) {
    return { applied: false, stale: true, reason: 'not-browsing', diff: cloneValue(view.diff) };
  }
  if (generation !== view.diff.generation || view.diff.hash !== normalized
    || view.diff.path !== path || view.selectedFile !== path || view.activeCommitHash !== normalized) {
    return { applied: false, stale: true, reason: 'generation', diff: cloneValue(view.diff) };
  }
  const message = error instanceof Error
    ? error.message
    : (typeof error === 'string' && error.trim() ? error.trim() : '读取提交文件 Diff 失败。');
  view.diff.status = 'error';
  view.diff.data = null;
  view.diff.error = message.trim() || '读取提交文件 Diff 失败。';
  return { applied: true, stale: false, status: 'error', hash: normalized, path, diff: cloneValue(view.diff) };
}

export function toggleGitTicketLinkMeta(state) {
  if (state.page !== GIT_LINK_PAGE.browse || !state.isWide) {
    return { changed: false, metaOpen: Boolean(state.view.metaOpen) };
  }
  state.view.metaOpen = !state.view.metaOpen;
  return { changed: true, metaOpen: state.view.metaOpen };
}

export function toggleGitTicketLinkWrap(state) {
  if (state.page !== GIT_LINK_PAGE.browse || !state.isWide) {
    return { changed: false, wrap: Boolean(state.view.wrap) };
  }
  state.view.wrap = !state.view.wrap;
  return { changed: true, wrap: state.view.wrap };
}

export function setGitTicketLinkSplit(state, id, value) {
  if ((id !== 'h' && id !== 'hf') || state.page !== GIT_LINK_PAGE.browse) {
    return { changed: false, splits: cloneValue(state.view.splits) };
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return { changed: false, splits: cloneValue(state.view.splits) };
  state.view.splits = { ...state.view.splits, [id]: numeric };
  return { changed: true, splits: cloneValue(state.view.splits) };
}

export function resetGitTicketLinkSplit(state, id) {
  if ((id !== 'h' && id !== 'hf') || state.page !== GIT_LINK_PAGE.browse) {
    return { changed: false, splits: cloneValue(state.view.splits) };
  }
  state.view.splits = { ...state.view.splits, [id]: null };
  return { changed: true, splits: cloneValue(state.view.splits) };
}

export function getGitTicketLinkView(state) {
  const lookup = describeTicketLookup(state.lookup);
  const availability = linkTargetAvailability(state, GIT_TICKET_LINK_UNAVAILABLE_FALLBACK);
  if (!availability.available) lookup.statusText = availability.reason;
  const visible = Boolean(state.page === GIT_LINK_PAGE.browse && state.isWide);
  const source = state.source ? cloneValue(state.source) : null;
  const sourceLabel = formatGitTicketLinkSourceLabel(source);
  const projectRoot = state.targetContext?.projectRoot || state.projectRoot || '';
  const observedWorktreeRoot = state.targetContext?.observedWorktreeRoot || '';
  const observedWorktreeLabel = observedWorktreeRoot
    || (state.targetContext?.sameTarget ? projectRoot : '')
    || state.targetContext?.observedWorktreeId
    || state.worktreeId
    || '当前工作树';
  const returnBar = visible && source
    ? { label: `← 返回 ${sourceLabel}`, sourceLabel }
    : null;
  const entries = cloneValue(state.view.entries);
  const canLookup = Boolean(visible && availability.available && state.lookup.status !== 'loading');
  return {
    visible,
    page: state.page,
    isWide: state.isWide,
    available: availability.available,
    unavailableReason: availability.reason,
    canLookup,
    lookupLabel: canLookup ? GIT_TICKET_LINK_RETRY_BUTTON : null,
    source,
    sourceLabel,
    sourcePath: typeof source?.relativePath === 'string' ? source.relativePath : '',
    sourceTitle: typeof source?.title === 'string' ? source.title : '',
    worktreeId: state.worktreeId || state.targetContext?.worktreeId || null,
    scopePrefix: state.scopePrefix || '',
    projectRoot,
    executionDir: state.targetContext?.executionDir || '',
    observedWorktreeRoot,
    observedWorktreeLabel,
    sameTarget: state.targetContext?.sameTarget === true,
    returnBar,
    lookup,
    entries,
    activeCommitHash: state.view.activeCommitHash,
    activeTarget: state.view.activeTarget ? cloneValue(state.view.activeTarget) : null,
    detail: cloneValue(state.view.detail),
    selectedFile: state.view.selectedFile,
    diff: cloneValue(state.view.diff),
    wrap: Boolean(state.view.wrap),
    metaOpen: Boolean(state.view.metaOpen),
    splits: cloneValue(state.view.splits),
    openedAs: state.view.openedAs,
    hiddenCommits: entries
      .filter((entry) => entry.hiddenFromSource)
      .map((entry) => ({ hash: entry.hash, shortHash: entry.shortHash, hiddenNote: entry.hiddenNote })),
    canSelect: visible && entries.length > 0,
  };
}

export function leaveGitTicketLinkView(state) {
  if (state.page !== GIT_LINK_PAGE.browse) {
    return {
      left: false,
      page: state.page,
      named: false,
      restored: false,
      snapshot: null,
      focus: null,
    };
  }
  const snapshot = snapshotOrNull(state.returnSnapshot);
  const focus = snapshotOrNull(state.returnFocus);
  state.page = GIT_LINK_PAGE.source;
  clearTicketViewState(state);
  state.returnSnapshot = null;
  state.returnFocus = null;
  return {
    left: true,
    page: state.page,
    named: Boolean(state.source),
    restored: Boolean(snapshot),
    snapshot,
    focus,
  };
}

export function dropGitTicketLinkSource(state, options = {}) {
  const hadBrowse = state.page === GIT_LINK_PAGE.browse;
  const hadReturnSnapshot = Boolean(state.returnSnapshot || state.returnFocus);
  const hadSource = Boolean(
    state.source
    || state.lookup.status !== 'idle'
    || state.lookup.result
    || hadBrowse
    || state.targetContext,
  );
  clearTicketAssociationState(state);
  return {
    dropped: hadSource,
    closedBrowse: hadBrowse,
    clearedReturnSnapshot: hadReturnSnapshot,
    restored: false,
    reason: typeof options.reason === 'string' ? options.reason : 'ticket-missing',
    message: typeof options.message === 'string' ? options.message : '',
  };
}

export function switchGitTicketLinkProject(state, nextProjectRoot) {
  const next = normalizeProjectRoot(nextProjectRoot);
  if (sameProjectRoot(state.projectRoot, next)) {
    return {
      changed: false,
      invalidated: false,
      closedBrowse: false,
      clearedReturnSnapshot: false,
      projectRoot: state.projectRoot,
    };
  }
  const hadBrowse = state.page === GIT_LINK_PAGE.browse;
  const hadReturnSnapshot = Boolean(state.returnSnapshot || state.returnFocus);
  const hadState = Boolean(
    hadBrowse
    || state.source
    || state.lookup.status !== 'idle'
    || state.lookup.result
    || state.returnSnapshot
    || state.targetContext,
  );
  clearTicketAssociationState(state);
  state.projectRoot = next;
  return {
    changed: true,
    invalidated: hadState,
    closedBrowse: hadBrowse,
    clearedReturnSnapshot: hadReturnSnapshot,
    restored: false,
    projectRoot: state.projectRoot,
  };
}

export function handleGitTicketLinkWorktreeChange(state, options = {}) {
  const hadSource = Boolean(state.source);
  const wasBrowsing = state.page === GIT_LINK_PAGE.browse;
  const stayedBrowsing = Boolean(wasBrowsing && hadSource);
  const hadReturnSnapshot = Boolean(state.returnSnapshot || state.returnFocus);
  const previousWorktreeId = state.worktreeId || state.targetContext?.worktreeId || null;
  const nextWorktreeId = typeof options.worktreeId === 'string' && options.worktreeId ? options.worktreeId : null;
  state.generations.lookup += 1;
  state.lookup = createEmptyLookup();
  state.lookup.generation = state.generations.lookup;
  clearTicketViewState(state);
  if (stayedBrowsing) {
    state.page = GIT_LINK_PAGE.browse;
  } else {
    state.page = GIT_LINK_PAGE.source;
    state.returnSnapshot = null;
    state.returnFocus = null;
  }
  state.targetContext = hadSource ? { projectRoot: state.projectRoot, worktreeId: nextWorktreeId } : null;
  state.worktreeId = nextWorktreeId;
  state.scopePrefix = '';
  state.sourceList = null;
  return {
    changed: true,
    invalidated: Boolean(hadSource || wasBrowsing),
    preservedTicket: hadSource,
    stayedBrowsing,
    closedBrowse: wasBrowsing && !stayedBrowsing,
    clearedReturnSnapshot: stayedBrowsing ? false : hadReturnSnapshot,
    previousWorktreeId,
    worktreeId: nextWorktreeId,
    startLookup: false,
    source: state.source ? cloneValue(state.source) : null,
  };
}
