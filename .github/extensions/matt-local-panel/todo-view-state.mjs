// 「待办」一级视图的纯函数与状态迁移：无 DOM、无 Node 依赖，浏览器与测试共用。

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
    editing: null, // null | { id, title, notes }
    editingError: null,
    quickTitle: '',
    quickError: null,
    pendingDelete: null, // null | { id, title }
    deleteError: null,
    saving: false,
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

// 只接受入口传入的列表快照；保留仍在清单中的编辑草稿和删除确认。
export function applyTodoList(state, payload) {
  state.exists = Boolean(payload?.exists);
  state.digest = typeof payload?.digest === 'string' ? payload.digest : null;
  state.text = typeof payload?.text === 'string' ? payload.text : '';
  state.diagnostics = Array.isArray(payload?.diagnostics) ? payload.diagnostics : [];
  state.items = Array.isArray(payload?.items) ? payload.items.map(normalizeItem) : [];
  state.status = 'ready';
  state.error = null;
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

export function setTodoFilter(state, filter) {
  if (TODO_FILTERS.includes(filter)) state.filter = filter;
  return state.filter;
}

export function beginTodoEdit(state, id) {
  if (!todoCanWrite(state)) return false;
  const item = state.items.find((entry) => entry.id === id);
  if (!item) return false;
  state.editing = { id: item.id, title: item.title, notes: item.notes };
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
      expectedDigest: state.digest,
      title,
      notes: state.editing.notes,
    },
  };
}

export function requestTodoDelete(state, id) {
  if (!todoCanWrite(state)) return false;
  const item = state.items.find((entry) => entry.id === id);
  if (!item) return false;
  state.pendingDelete = { id: item.id, title: item.title };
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
  return { ok: true, args: { id: state.pendingDelete.id, expectedDigest: state.digest } };
}

// 成功回执只清除对应成功动作的草稿/确认；失败时任何草稿都保持原样。
export function todoWriteSucceeded(state, kind, result) {
  if (!result || result.status !== 'saved') return false;
  const data = result.data ?? {};
  if (typeof data.digestAfter === 'string') state.digest = data.digestAfter;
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
