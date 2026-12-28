// 提交 → 关联票据的只读界面状态模型：入口、独立关联浏览页、来源快照与返回恢复、作废代数。
// 纯状态，不读取 DOM、不访问网络、不导入 client.js；客户端只消费这里产出的描述符。

export const GIT_LINK_LOOKUP_STATUSES = Object.freeze(['idle', 'loading', 'found', 'none', 'partial', 'failed']);
export const GIT_LINK_PAGE = Object.freeze({ source: 'source', browse: 'browse' });

export const GIT_LINK_LOADING_TEXT = '正在查找关联票据…';
export const GIT_LINK_IDLE_TEXT = '尚未查找关联票据';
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
  };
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

function normalizeFailure(failure) {
  if (typeof failure === 'string' && failure.trim()) return { code: 'lookup-failed', message: failure.trim() };
  if (failure && typeof failure === 'object') {
    return {
      code: typeof failure.code === 'string' && failure.code ? failure.code : 'lookup-failed',
      message: typeof failure.message === 'string' && failure.message.trim()
        ? failure.message.trim()
        : '无法查询关联票据。',
    };
  }
  return { code: 'lookup-failed', message: '无法查询关联票据。' };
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
  const projectRoot = normalizeProjectRoot(options.projectRoot ?? state.projectRoot);
  if (!projectRoot) return { started: false, reason: 'no-project', generation: state.generations.lookup };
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
  state.targetContext = {
    projectRoot,
    worktreeId: typeof options.worktreeId === 'string' && options.worktreeId ? options.worktreeId : null,
  };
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
  const visible = Boolean(state.isWide && state.page === GIT_LINK_PAGE.source && state.source);
  const launcher = {
    visible,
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
  const status = state.lookup.status;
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
    openedAs: state.view.openedAs,
    hiddenTickets: entries
      .filter((entry) => entry.hiddenFromSource)
      .map((entry) => ({ id: entry.id, label: entry.label, hiddenNote: entry.hiddenNote })),
    canSelect: visible && entries.length > 0,
  };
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
