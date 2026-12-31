// 「待办」一级视图的纯函数与状态迁移：无 DOM、无 Node 依赖，浏览器与测试共用。
import { splitTodoSourceLines } from './todo-source-lines.mjs';

export { splitTodoSourceLines };

export const TODO_FILTERS = Object.freeze(['all', 'pending', 'linked']);

export const TODO_FILTER_LABELS = Object.freeze({
  all: '全部',
  pending: '待处理',
  linked: '已关联',
});

const TODO_GROUP_LABELS = Object.freeze({
  pending: '待处理',
  linked: '已关联',
});

const TODO_DIGEST = /^[a-f0-9]{64}$/;

export function createTodoViewState() {
  return {
    root: null,
    status: 'idle', // idle | loading | ready | stale | error
    error: null,
    exists: false,
    digest: null,
    text: '',
    diagnostics: [],
    items: [],
    filter: 'all',
    editing: null, // null | { id, title, notes, expectedDigest }
    editingError: null,
    quickTitle: '',
    quickError: null,
    pendingDelete: null, // null | { id, title, expectedDigest }
    deleteError: null,
    saving: false,
    conflict: null, // null | { kind, args, draft, latest, loading, error }
    discussion: false,
    selected: new Set(),
    request: 0,
  };
}

// 换项目时整体复位：旧清单、草稿、筛选、确认删除和在途请求都不再属于新项目。
export function resetTodoViewState(state) {
  state.root = null;
  state.status = 'idle';
  state.error = null;
  state.exists = false;
  state.digest = null;
  state.text = '';
  state.diagnostics = [];
  state.items = [];
  state.filter = 'all';
  state.editing = null;
  state.editingError = null;
  state.quickTitle = '';
  state.quickError = null;
  state.pendingDelete = null;
  state.deleteError = null;
  state.saving = false;
  state.conflict = null;
  state.discussion = false;
  state.selected = new Set();
  state.request += 1;
  return state;
}

// 快照落地时对账：根目录为空或变化时复位；同项目保留筛选与未保存草稿。
export function applyTodoRoot(state, root) {
  const next = typeof root === 'string' && root.trim() ? root : null;
  if (!next) {
    if (state.root !== null) {
      resetTodoViewState(state);
      return true;
    }
    return false;
  }
  if (state.root !== null && state.root !== next) {
    resetTodoViewState(state);
    state.root = next;
    return true;
  }
  state.root = next;
  return false;
}

export function todoItemStatus(item) {
  if (item?.status === 'linked' || item?.status === 'pending') return item.status;
  return Array.isArray(item?.refs) && item.refs.length ? 'linked' : 'pending';
}

export function todoCounts(items) {
  const list = Array.isArray(items) ? items : [];
  const linked = list.filter((item) => todoItemStatus(item) === 'linked').length;
  return { all: list.length, pending: list.length - linked, linked };
}

// 固定「待处理在前、已关联在后」，组内保持清单原序；筛选只缩小可见集合。
export function groupTodoItems(items, filter = 'all') {
  const list = Array.isArray(items) ? items : [];
  const selected = TODO_FILTERS.includes(filter) ? filter : 'all';
  const visible = selected === 'all' ? list : list.filter((item) => todoItemStatus(item) === selected);
  const groups = [];
  for (const status of ['pending', 'linked']) {
    const members = visible.filter((item) => todoItemStatus(item) === status);
    if (members.length) groups.push({ status, label: TODO_GROUP_LABELS[status], items: members });
  }
  return groups;
}

function visibleTodoItems(state) {
  return groupTodoItems(state.items, state.filter).flatMap((group) => group.items);
}

export function formatTodoTime(iso) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '时间未知';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function normalizeRef(ref) {
  if (typeof ref === 'string') return { path: ref, available: true };
  return {
    path: typeof ref?.path === 'string' ? ref.path : '',
    available: ref?.available !== false,
  };
}

function normalizeItem(item) {
  return {
    ...item,
    notes: typeof item?.notes === 'string' ? item.notes : '',
    refs: Array.isArray(item?.refs) ? item.refs.map(normalizeRef) : [],
  };
}

function snapshotTodoPayload(payload) {
  return {
    exists: Boolean(payload?.exists),
    digest: typeof payload?.digest === 'string' ? payload.digest : null,
    text: typeof payload?.text === 'string' ? payload.text : '',
    diagnostics: Array.isArray(payload?.diagnostics) ? payload.diagnostics.map((entry) => ({ ...entry })) : [],
    items: Array.isArray(payload?.items) ? payload.items.map(normalizeItem) : [],
  };
}

// 只接受入口传入的列表快照；保留仍在清单中的编辑草稿和删除确认。
export function applyTodoList(state, payload) {
  const snapshot = snapshotTodoPayload(payload);
  state.exists = snapshot.exists;
  state.digest = snapshot.digest;
  state.text = snapshot.text;
  state.diagnostics = snapshot.diagnostics;
  state.items = snapshot.items;
  state.status = 'ready';
  state.error = null;
  const validIds = new Set(state.items.map((item) => item.id));
  for (const id of [...state.selected]) {
    if (!validIds.has(id)) state.selected.delete(id);
  }
  if (state.editing && !state.items.some((item) => item.id === state.editing.id)) {
    state.editing = null;
    state.editingError = null;
  }
  if (state.pendingDelete && !state.items.some((item) => item.id === state.pendingDelete.id)) {
    state.pendingDelete = null;
    state.deleteError = null;
  }
  return state;
}

// 卡片只读展示模型：标题、备注、本地时间与只读引用及其失效标记。
export function todoCardView(item) {
  const refs = Array.isArray(item?.refs) ? item.refs.map(normalizeRef) : [];
  const linked = todoItemStatus(item) === 'linked';
  return {
    id: String(item?.id ?? ''),
    title: String(item?.title ?? ''),
    notes: typeof item?.notes === 'string' ? item.notes : '',
    status: linked ? 'linked' : 'pending',
    statusLabel: linked ? `已关联 ${refs.length}` : '待处理',
    sourceLabel: item?.source === 'agent' ? '助手' : '手动',
    createdText: formatTodoTime(item?.createdAt),
    updatedText: formatTodoTime(item?.updatedAt),
    refs: refs.map((ref) => ({
      path: ref.path,
      available: ref.available,
      hint: ref.available ? '在任务视图中打开' : '引用失效：目标不可用，引用已保留',
    })),
    hasUnavailableRefs: refs.some((ref) => !ref.available),
  };
}

export function todoEmptyMessage(state) {
  if (state.status === 'loading' && state.items.length === 0) return '正在读取待办…';
  if (state.status !== 'ready') return '';
  if (state.diagnostics.length) return '';
  if (state.items.length === 0) {
    return state.exists
      ? '还没有待办，写下第一条想法吧。'
      : '项目还没有清单。首次添加时创建 .scratch/todos.md。';
  }
  if (!groupTodoItems(state.items, state.filter).length) return '没有符合筛选的待办。';
  return '';
}

export function todoCanWrite(state) {
  if (state.status !== 'ready') return false;
  if (state.diagnostics.length) return false;
  return state.digest === 'absent' || (typeof state.digest === 'string' && TODO_DIGEST.test(state.digest));
}

export function todoErrorLines(state) {
  const diagnostics = Array.isArray(state?.diagnostics) ? state.diagnostics : [];
  return [...new Set(diagnostics
    .map((entry) => entry?.line)
    .filter((line) => Number.isInteger(line) && line > 0))]
    .sort((left, right) => left - right);
}

export function firstTodoErrorLine(state) {
  return todoErrorLines(state)[0] ?? null;
}

export function todoSourceLines(state) {
  const errors = new Set(todoErrorLines(state));
  return splitTodoSourceLines(state?.text).map((line) => ({ ...line, error: errors.has(line.number) }));
}

// 原文复制只给 Markdown 正文，不带任何行号或行号列。
export function todoSourceCopyText(state) {
  return typeof state?.text === 'string' ? state.text : '';
}

function diagnosticText(entry) {
  const message = typeof entry?.message === 'string' && entry.message.trim()
    ? entry.message.trim().replace(/[。.]+$/, '')
    : '内容不符合格式';
  return Number.isInteger(entry?.line) && entry.line > 0 ? `第 ${entry.line} 行：${message}` : message;
}

export function todoDiagnosticSummary(state) {
  const diagnostics = Array.isArray(state?.diagnostics) ? state.diagnostics : [];
  return [
    ...diagnostics.map((entry) => `${diagnosticText(entry)}。`),
    '结构化写入已暂停；请修复 .scratch/todos.md 后点击「刷新」。',
  ].join('\n');
}

export function todoRepairPrompt(state) {
  const diagnostics = Array.isArray(state?.diagnostics) ? state.diagnostics : [];
  const detail = diagnostics.length
    ? diagnostics.map((entry) => `- ${diagnosticText(entry)}`).join('\n')
    : '- 清单内容无法解析。';
  return [
    '请检查当前项目 .scratch/todos.md（待办清单）的 Markdown 结构。',
    '结构诊断：',
    detail,
    '请先分析并说明修复方案；确认后仅修复结构，保留原有条目内容、备注、引用与未修改的原文排版，不要重排、补写或删除条目。',
    '修复后请重新读取并核对清单可正常解析，再回到面板点击「刷新」。',
  ].join('\n');
}

export function setTodoFilter(state, filter) {
  if (TODO_FILTERS.includes(filter)) state.filter = filter;
  return state.filter;
}

export function todoCanDiscuss(state) {
  return state.status === 'ready' && !(Array.isArray(state.diagnostics) && state.diagnostics.length);
}

export function setTodoDiscussion(state, active) {
  if (active) {
    if (todoCanDiscuss(state)) state.discussion = true;
  } else {
    state.discussion = false;
    state.selected.clear();
  }
  return state.discussion;
}

export function toggleTodoSelection(state, id) {
  if (!state.discussion || !todoCanDiscuss(state)) return false;
  if (!state.items.some((item) => item.id === id)) return false;
  if (state.selected.has(id)) state.selected.delete(id);
  else state.selected.add(id);
  return state.selected.has(id);
}

export function selectAllTodoVisible(state) {
  if (!state.discussion || !todoCanDiscuss(state)) return [];
  const visible = visibleTodoItems(state);
  for (const item of visible) state.selected.add(item.id);
  return visible.map((item) => item.id);
}

export function clearTodoSelection(state) {
  state.selected.clear();
  return state.selected.size;
}

// 按清单原序返回有效选择，供复制与选择计数共用。
export function todoSelectedItems(state) {
  const items = Array.isArray(state.items) ? state.items : [];
  return items.filter((item) => state.selected.has(item.id));
}

export function todoSelectionSummary(state) {
  const selected = todoSelectedItems(state);
  const visible = visibleTodoItems(state);
  const visibleIds = new Set(visible.map((item) => item.id));
  return {
    count: selected.length,
    hiddenCount: selected.filter((item) => !visibleIds.has(item.id)).length,
    visibleCount: visible.length,
    canDiscuss: todoCanDiscuss(state),
  };
}

// 提示词材料保留清单顺序、完整备注和相对路径；所有条目随快照一起交给当前选中集合筛选。
export function todoPromptItems(state) {
  const items = Array.isArray(state.items) ? state.items : [];
  return items.map((item) => {
    const normalized = normalizeItem(item);
    return {
      ...normalized,
      refs: normalized.refs.map((ref) => ref.path).filter(Boolean),
    };
  });
}

export function beginTodoEdit(state, id) {
  if (!todoCanWrite(state)) return false;
  const item = state.items.find((entry) => entry.id === id);
  if (!item) return false;
  // 普通刷新只更新列表，不能替草稿或删除确认接受新版本。
  state.editing = { id: item.id, title: item.title, notes: item.notes, expectedDigest: state.digest };
  state.editingError = null;
  return true;
}

export function updateTodoEdit(state, patch = {}) {
  if (!state.editing) return null;
  if (typeof patch.title === 'string') state.editing.title = patch.title;
  if (typeof patch.notes === 'string') state.editing.notes = patch.notes;
  return state.editing;
}

export function cancelTodoEdit(state) {
  state.editing = null;
  state.editingError = null;
}

function todoWriteBlockedMessage(state) {
  if (state.diagnostics.length) return '清单结构异常，已暂停写入；请先修复 .scratch/todos.md。';
  return '清单尚未读取完成，暂不能写入。';
}

export function prepareTodoCreate(state) {
  if (!todoCanWrite(state)) return { ok: false, field: 'form', error: todoWriteBlockedMessage(state) };
  const title = typeof state.quickTitle === 'string' ? state.quickTitle.trim() : '';
  if (!title) return { ok: false, field: 'title', error: '标题不能为空。' };
  if (/[\r\n]/.test(title)) return { ok: false, field: 'title', error: '标题须为非空单行。' };
  return { ok: true, args: { title, expectedDigest: state.digest } };
}

export function prepareTodoPatch(state) {
  if (!state.editing) return { ok: false, field: 'form', error: '没有正在编辑的待办。' };
  if (!todoCanWrite(state)) return { ok: false, field: 'form', error: todoWriteBlockedMessage(state) };
  const title = state.editing.title.trim();
  if (!title) return { ok: false, field: 'title', error: '标题不能为空。' };
  if (/[\r\n]/.test(title)) return { ok: false, field: 'title', error: '标题须为非空单行。' };
  return {
    ok: true,
    args: {
      id: state.editing.id,
      expectedDigest: state.editing.expectedDigest,
      title,
      notes: state.editing.notes,
    },
  };
}

export function requestTodoDelete(state, id) {
  if (!todoCanWrite(state)) return false;
  const item = state.items.find((entry) => entry.id === id);
  if (!item) return false;
  state.pendingDelete = { id: item.id, title: item.title, expectedDigest: state.digest };
  state.deleteError = null;
  return true;
}

export function cancelTodoDelete(state) {
  state.pendingDelete = null;
  state.deleteError = null;
}

export function prepareTodoDelete(state) {
  if (!state.pendingDelete) return { ok: false, field: 'form', error: '没有待确认删除的待办。' };
  if (!todoCanWrite(state)) return { ok: false, field: 'form', error: todoWriteBlockedMessage(state) };
  const { id, expectedDigest } = state.pendingDelete;
  return { ok: true, args: { id, expectedDigest } };
}

// 成功回执只清除对应成功动作的草稿/确认；失败时任何草稿都保持原样。
export function todoWriteSucceeded(state, kind, result) {
  if (!result || result.status !== 'saved') return false;
  const data = result.data ?? {};
  if (typeof data.digestAfter === 'string') state.digest = data.digestAfter;
  state.conflict = null;
  if (kind === 'create') {
    state.quickTitle = '';
    state.quickError = null;
  } else if (kind === 'patch') {
    if (!state.editing || state.editing.id === data.id) {
      state.editing = null;
      state.editingError = null;
    }
  } else if (kind === 'delete') {
    const id = typeof data.id === 'string' ? data.id : state.pendingDelete?.id;
    if (typeof id === 'string') {
      state.items = state.items.filter((item) => item.id !== id);
      state.selected.delete(id);
      if (state.editing?.id === id) {
        state.editing = null;
        state.editingError = null;
      }
      if (state.pendingDelete?.id === id) {
        state.pendingDelete = null;
        state.deleteError = null;
      }
    }
  }
  return true;
}

export function todoWriteFailed(state, kind, message) {
  const text = typeof message === 'string' && message.trim() ? message.trim() : '保存失败，请重试。';
  if (kind === 'create') state.quickError = text;
  else if (kind === 'patch') state.editingError = text;
  else if (kind === 'delete') state.deleteError = text;
  return text;
}

export function isTodoConflict(result) {
  return Boolean(result && result.status !== 'saved' && result.data?.execution === 'conflict');
}

// 冲突开始时只记录草稿快照和已提交意图，不清理任何输入；最新内容由独立读取补齐。
export function beginTodoConflict(state, kind, args) {
  if (!['create', 'patch', 'delete'].includes(kind)) return null;
  const input = args && typeof args === 'object' ? { ...args } : {};
  let draft;
  if (kind === 'create') {
    draft = { kind, title: String(input.title ?? state.quickTitle ?? ''), notes: '' };
  } else if (kind === 'patch') {
    const editing = state.editing?.id === input.id ? state.editing : null;
    draft = {
      kind,
      id: String(input.id ?? editing?.id ?? ''),
      title: String(editing?.title ?? input.title ?? ''),
      notes: String(editing?.notes ?? input.notes ?? ''),
    };
  } else {
    const item = state.items.find((entry) => entry.id === input.id);
    draft = {
      kind,
      id: String(input.id ?? ''),
      title: String(state.pendingDelete?.id === input.id
        ? state.pendingDelete.title
        : (item?.title ?? state.pendingDelete?.title ?? input.id ?? '')),
      notes: '',
    };
  }
  state.conflict = { kind, args: input, draft, latest: null, loading: true, error: null };
  return state.conflict;
}

export function applyTodoConflictLatest(state, payload) {
  if (!state.conflict) return null;
  const latest = snapshotTodoPayload(payload);
  // 最新清单可能删掉了对应条目或暂时无法解析；核对期间保留冲突草稿，由用户决定返回还是重试。
  const editing = state.editing;
  const editingError = state.editingError;
  const pendingDelete = state.pendingDelete;
  const deleteError = state.deleteError;
  applyTodoList(state, latest);
  state.editing = editing;
  state.editingError = editingError;
  state.pendingDelete = pendingDelete;
  state.deleteError = deleteError;
  state.conflict.latest = latest;
  state.conflict.loading = false;
  state.conflict.error = null;
  return state.conflict;
}

export function failTodoConflict(state, message) {
  if (!state.conflict) return null;
  state.conflict.loading = false;
  state.conflict.error = typeof message === 'string' && message.trim()
    ? message.trim()
    : '无法读取最新清单。';
  return state.conflict;
}

// 只有已重新读取到合法最新指纹、结构正常且目标仍存在时才允许重试；创建允许 absent，其余必须为整文件指纹。
export function todoConflictRetry(state) {
  const conflict = state.conflict;
  if (!conflict || conflict.loading || !conflict.latest) return null;
  if (conflict.latest.diagnostics.length) return null;
  if (conflict.kind !== 'create' && !conflict.latest.items.some((item) => item.id === conflict.draft.id)) return null;
  const digest = conflict.latest.digest;
  const valid = typeof digest === 'string' && (TODO_DIGEST.test(digest) || (conflict.kind === 'create' && digest === 'absent'));
  if (!valid) return null;
  return { kind: conflict.kind, args: { ...conflict.args, expectedDigest: digest } };
}

export function dismissTodoConflict(state) {
  const conflict = state.conflict;
  // 返回编辑仅沿用核对窗口展示的有效版本，不能采纳其间后台刷新的指纹。
  const retry = todoConflictRetry(state);
  if (retry?.kind === 'patch' && state.editing?.id === retry.args.id) {
    state.editing.expectedDigest = retry.args.expectedDigest;
  }
  state.conflict = null;
  if (conflict?.kind === 'delete' && state.pendingDelete && !state.items.some((item) => item.id === state.pendingDelete.id)) {
    state.pendingDelete = null;
    state.deleteError = null;
  }
  return state;
}

export function todoConflictView(state) {
  const conflict = state?.conflict;
  if (!conflict) return null;
  const { draft, latest } = conflict;
  const kindLabel = draft.kind === 'create' ? '新增待办' : draft.kind === 'patch' ? '编辑待办' : '删除待办';
  const targetMissing = Boolean(latest && !latest.diagnostics.length && draft.kind !== 'create'
    && !latest.items.some((item) => item.id === draft.id));
  const retry = todoConflictRetry(state);
  let message;
  if (latest && targetMissing) message = '已重新读取最新清单。这条待办已不在最新清单中（可能已被其他会话删除），本次操作无法继续；草稿仍会保留。';
  else if (latest) message = '已重新读取最新清单。请核对最新内容与草稿；可返回继续编辑，或核对后用最新指纹重试。';
  else if (conflict.error) message = '无法读取最新内容；草稿已保留，可返回继续编辑。';
  else message = '正在重新读取最新清单…';
  const error = conflict.error
    || (latest?.diagnostics?.length ? '最新清单结构异常，已暂停写入；请先修复并刷新，草稿已保留。' : '')
    || (targetMissing ? (draft.kind === 'delete' ? '最新清单中已没有这条待办，无需重试删除。' : '最新清单中已没有这条待办，无法重试本次修改；草稿已保留，可返回后继续编辑。') : '');
  return {
    heading: '清单已被其他会话修改 · 本次未保存',
    message,
    loading: Boolean(conflict.loading),
    error,
    canRetry: Boolean(retry),
    retryLabel: draft.kind === 'delete' ? '已核对，重新删除' : '已核对，重试保存',
    dismissLabel: '返回继续编辑',
    draft: {
      kind: draft.kind,
      kindLabel,
      id: draft.id || '',
      title: draft.title,
      notes: draft.notes || '',
    },
    latest: latest ? {
      exists: latest.exists,
      digest: latest.digest,
      text: latest.text,
      diagnostics: latest.diagnostics,
      items: latest.items.map((item) => todoCardView(item)),
    } : null,
  };
}
