import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TODO_FILTERS, TODO_FILTER_LABELS, applyTodoList, applyTodoRoot, beginTodoEdit, cancelTodoDelete,
  cancelTodoEdit, createTodoViewState, groupTodoItems, prepareTodoCreate, prepareTodoDelete,
  prepareTodoPatch, requestTodoDelete, resetTodoViewState, setTodoFilter, todoCanWrite, todoCardView,
  todoCounts, todoEmptyMessage, todoWriteFailed, todoWriteSucceeded, updateTodoEdit,
} from '../todo-view-state.mjs';

const ID = '000000000001';
const ID2 = '000000000002';
const HASH = 'a'.repeat(64);
const TIME = '2026-01-02T03:04:05.000Z';

function item(overrides = {}) {
  return {
    id: ID,
    title: '示例待办',
    source: 'manual',
    createdAt: TIME,
    updatedAt: TIME,
    status: 'pending',
    notes: '',
    refs: [],
    ...overrides,
  };
}

function readyState(payload = {}) {
  const state = createTodoViewState();
  applyTodoRoot(state, 'D:/project');
  applyTodoList(state, {
    exists: true,
    digest: HASH,
    text: '',
    diagnostics: [],
    items: [],
    ...payload,
  });
  return state;
}

function localTimeText(iso) {
  const date = new Date(iso);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

test('空态区分缺文件、空文件与结构异常，快记只在可写时生成请求', () => {
  const state = createTodoViewState();
  assert.deepEqual(TODO_FILTERS, ['all', 'pending', 'linked']);
  assert.deepEqual(TODO_FILTER_LABELS, { all: '全部', pending: '待处理', linked: '已关联' });
  assert.equal(todoCanWrite(state), false);
  assert.equal(prepareTodoCreate({ ...state, quickTitle: '想法' }).ok, false);

  applyTodoRoot(state, 'D:/project');
  applyTodoList(state, { exists: false, digest: 'absent', text: '', diagnostics: [], items: [] });
  assert.equal(todoCanWrite(state), true);
  assert.match(todoEmptyMessage(state), /项目还没有清单|首次添加/);
  state.quickTitle = '  想法  ';
  assert.deepEqual(prepareTodoCreate(state), {
    ok: true,
    args: { title: '想法', expectedDigest: 'absent' },
  });

  applyTodoList(state, { exists: true, digest: HASH, text: '', diagnostics: [], items: [] });
  assert.equal(todoEmptyMessage(state), '还没有待办，写下第一条想法吧。');
  state.quickTitle = '   ';
  let prepared = prepareTodoCreate(state);
  assert.equal(prepared.ok, false);
  assert.equal(prepared.field, 'title');
  assert.match(prepared.error, /不能为空/);
  state.quickTitle = '第一行\n第二行';
  prepared = prepareTodoCreate(state);
  assert.equal(prepared.ok, false);
  assert.match(prepared.error, /非空单行/);

  applyTodoList(state, {
    exists: true,
    digest: HASH,
    text: '<!-- 原始内容 -->',
    diagnostics: [{ line: 7, message: '格式错误' }],
    items: [item()],
  });
  assert.equal(state.text, '<!-- 原始内容 -->');
  assert.equal(todoCanWrite(state), false);
  assert.equal(todoEmptyMessage(state), '');
  assert.match(prepareTodoCreate({ ...state, quickTitle: '标题' }).error, /结构异常/);
  assert.equal(beginTodoEdit(state, ID), false);
  assert.equal(requestTodoDelete(state, ID), false);

  applyTodoList(state, { exists: true, digest: HASH, text: '', diagnostics: [], items: [item()] });
  setTodoFilter(state, 'linked');
  assert.equal(todoEmptyMessage(state), '没有符合筛选的待办。');
  assert.equal(setTodoFilter(state, 'bad'), 'linked');
});

test('分组固定待处理在前、已关联在后，组内保序，筛选与计数一致', () => {
  const linked = item({ id: ID2, title: '已关联', status: 'linked', refs: [{ path: '.scratch/demo/spec.md', available: true }] });
  const items = [linked, item({ id: ID, title: '待办一' }), item({ id: '000000000003', title: '待办二' })];

  assert.deepEqual(todoCounts(items), { all: 3, pending: 2, linked: 1 });
  const all = groupTodoItems(items);
  assert.deepEqual(all.map((group) => [group.status, group.label]), [['pending', '待处理'], ['linked', '已关联']]);
  assert.deepEqual(all[0].items.map((entry) => entry.id), [ID, '000000000003']);
  assert.deepEqual(all[1].items.map((entry) => entry.id), [ID2]);
  assert.deepEqual(groupTodoItems(items, 'pending').map((group) => group.status), ['pending']);
  assert.deepEqual(groupTodoItems(items, 'linked').map((group) => group.status), ['linked']);
  assert.deepEqual(groupTodoItems(items, 'linked')[0].items.map((entry) => entry.id), [ID2]);
  assert.deepEqual(groupTodoItems([item()], 'linked'), []);
  assert.deepEqual(groupTodoItems(null), []);
});

test('卡片模型直显标题、备注、本地时间与只读引用，失效引用保留并标记', () => {
  const card = todoCardView(item({
    status: 'linked',
    title: '带引用',
    notes: '第一行\n第二行',
    source: 'agent',
    refs: [
      '.scratch/demo/spec.md',
      { path: '.scratch/demo/issues/99-gone.md', available: false },
    ],
  }));
  assert.equal(card.id, ID);
  assert.equal(card.title, '带引用');
  assert.equal(card.notes, '第一行\n第二行');
  assert.equal(card.status, 'linked');
  assert.equal(card.statusLabel, '已关联 2');
  assert.equal(card.sourceLabel, '助手');
  assert.equal(card.createdText, localTimeText(TIME));
  assert.equal(card.updatedText, localTimeText(TIME));
  assert.equal(card.refs.length, 2);
  assert.deepEqual(card.refs[0], {
    path: '.scratch/demo/spec.md',
    available: true,
    hint: '在任务视图中打开',
  });
  assert.equal(card.refs[1].available, false);
  assert.match(card.refs[1].hint, /引用失效/);
  assert.equal(card.hasUnavailableRefs, true);

  const plain = todoCardView(item({ refs: [] }));
  assert.equal(plain.statusLabel, '待处理');
  assert.equal(plain.sourceLabel, '手动');
  assert.equal(plain.hasUnavailableRefs, false);
  assert.equal(todoCardView(item({ updatedAt: 'not-a-time' })).updatedText, '时间未知');
});

test('换项目整体清空状态并作废旧请求；同项目与刷新保留有效草稿', () => {
  const state = readyState({ items: [item(), item({ id: ID2, title: '第二条' })] });
  setTodoFilter(state, 'linked');
  state.quickTitle = '快记草稿';
  assert.equal(beginTodoEdit(state, ID), true);
  updateTodoEdit(state, { title: '编辑草稿', notes: '备注草稿' });
  assert.equal(requestTodoDelete(state, ID2), true);
  state.quickError = '快记错误';
  state.editingError = '编辑错误';
  state.deleteError = '删除错误';
  const requestBefore = state.request;

  assert.equal(applyTodoRoot(state, 'E:/other'), true);
  assert.equal(state.root, 'E:/other');
  assert.equal(state.status, 'idle');
  assert.equal(state.exists, false);
  assert.equal(state.digest, null);
  assert.equal(state.text, '');
  assert.deepEqual(state.diagnostics, []);
  assert.deepEqual(state.items, []);
  assert.equal(state.filter, 'all');
  assert.equal(state.editing, null);
  assert.equal(state.quickTitle, '');
  assert.equal(state.pendingDelete, null);
  assert.equal(state.quickError, null);
  assert.equal(state.editingError, null);
  assert.equal(state.deleteError, null);
  assert.equal(state.request, requestBefore + 1);

  applyTodoList(state, { exists: true, digest: HASH, text: '', diagnostics: [], items: [item(), item({ id: ID2 })] });
  setTodoFilter(state, 'linked');
  state.quickTitle = '保留';
  beginTodoEdit(state, ID);
  updateTodoEdit(state, { title: '同项目草稿' });
  requestTodoDelete(state, ID2);
  assert.equal(applyTodoRoot(state, 'E:/other'), false);
  assert.equal(state.filter, 'linked');
  assert.equal(state.quickTitle, '保留');
  assert.equal(state.editing.title, '同项目草稿');
  assert.equal(state.pendingDelete.id, ID2);

  // 刷新读到更新的指纹和清单，但正在编辑/确认删除的条目仍存在：草稿与确认不丢。
  applyTodoList(state, {
    exists: true,
    digest: 'b'.repeat(64),
    text: '新正文',
    diagnostics: [],
    items: [
      item({ title: '服务端标题', notes: '服务端备注', updatedAt: '2026-02-03T04:05:06.000Z' }),
      item({ id: ID2, title: '服务端第二条' }),
    ],
  });
  assert.equal(state.digest, 'b'.repeat(64));
  assert.equal(state.text, '新正文');
  assert.equal(state.items[0].title, '服务端标题');
  assert.equal(state.editing.title, '同项目草稿');
  assert.equal(state.editing.notes, '');
  assert.equal(state.quickTitle, '保留');
  assert.equal(state.pendingDelete.id, ID2);

  // 刷新后发现正在编辑的条目已消失：只清掉对应编辑草稿，删除确认与其他草稿保留。
  applyTodoList(state, { exists: true, digest: 'c'.repeat(64), text: '', diagnostics: [], items: [item({ id: ID2 })] });
  assert.equal(state.editing, null);
  assert.equal(state.editingError, null);
  assert.equal(state.pendingDelete.id, ID2);
  assert.equal(state.quickTitle, '保留');
  // 待确认删除的条目也消失后，确认状态才清掉。
  applyTodoList(state, { exists: true, digest: 'd'.repeat(64), text: '', diagnostics: [], items: [item()] });
  assert.equal(state.pendingDelete, null);
  assert.equal(state.deleteError, null);
  assert.equal(state.quickTitle, '保留');

  resetTodoViewState(state);
  assert.equal(state.root, null);
  assert.equal(state.items.length, 0);
});

test('快记、编辑与删除确认：成功后清理对应草稿，失败保留已输入内容', () => {
  const state = readyState({ exists: false, digest: 'absent', items: [] });
  state.quickTitle = '  第一条  ';
  let prepared = prepareTodoCreate(state);
  assert.deepEqual(prepared.args, { title: '第一条', expectedDigest: 'absent' });
  assert.equal(todoWriteSucceeded(state, 'create', { status: 'saved', data: { id: ID, digestAfter: HASH } }), true);
  assert.equal(state.quickTitle, '');
  assert.equal(state.quickError, null);
  assert.equal(state.digest, HASH);

  state.quickTitle = '失败草稿';
  assert.equal(todoWriteSucceeded(state, 'create', {
    status: 'rejected', message: '清单版本冲突，请重新读取。', data: { execution: 'conflict' },
  }), false);
  todoWriteFailed(state, 'create', '清单版本冲突，请重新读取。');
  assert.equal(state.quickTitle, '失败草稿');
  assert.equal(state.quickError, '清单版本冲突，请重新读取。');

  applyTodoList(state, {
    exists: true,
    digest: HASH,
    text: '',
    diagnostics: [],
    items: [item({ notes: '原备注', refs: [{ path: '.scratch/demo/spec.md', available: true }] })],
  });
  assert.equal(beginTodoEdit(state, ID), true);
  assert.equal(beginTodoEdit(state, 'ffffffffffff'), false);
  assert.deepEqual(state.editing, { id: ID, title: '示例待办', notes: '原备注' });
  updateTodoEdit(state, { title: '  改后标题  ', notes: '第一行\n第二行' });
  prepared = prepareTodoPatch(state);
  assert.deepEqual(prepared.args, {
    id: ID,
    expectedDigest: HASH,
    title: '改后标题',
    notes: '第一行\n第二行',
  });
  todoWriteFailed(state, 'patch', '清单版本冲突，请重新读取。');
  assert.equal(state.editing.title, '  改后标题  ');
  assert.equal(state.editing.notes, '第一行\n第二行');
  assert.equal(state.editingError, '清单版本冲突，请重新读取。');
  assert.equal(todoWriteSucceeded(state, 'patch', { status: 'partial', message: '待核实', data: {} }), false);
  assert.equal(state.editing.title, '  改后标题  ');
  assert.equal(todoWriteSucceeded(state, 'patch', { status: 'saved', data: { id: ID, digestAfter: 'b'.repeat(64) } }), true);
  assert.equal(state.editing, null);
  assert.equal(state.editingError, null);
  assert.equal(state.digest, 'b'.repeat(64));

  assert.equal(beginTodoEdit(state, ID), true);
  updateTodoEdit(state, { title: '   ' });
  prepared = prepareTodoPatch(state);
  assert.equal(prepared.ok, false);
  assert.match(prepared.error, /不能为空/);
  cancelTodoEdit(state);
  assert.equal(state.editing, null);
  assert.equal(state.editingError, null);

  assert.equal(requestTodoDelete(state, ID), true);
  assert.equal(state.pendingDelete.id, ID);
  assert.equal(state.pendingDelete.title, '示例待办');
  assert.equal(state.items.length, 1);
  prepared = prepareTodoDelete(state);
  assert.deepEqual(prepared.args, { id: ID, expectedDigest: 'b'.repeat(64) });
  cancelTodoDelete(state);
  assert.equal(state.pendingDelete, null);
  assert.equal(state.items.length, 1);
  assert.equal(prepareTodoDelete(state).ok, false);

  assert.equal(requestTodoDelete(state, ID), true);
  todoWriteFailed(state, 'delete', '清单版本冲突，请重新读取。');
  assert.equal(state.pendingDelete.id, ID);
  assert.equal(state.items.length, 1);
  assert.equal(state.deleteError, '清单版本冲突，请重新读取。');
  assert.equal(todoWriteSucceeded(state, 'delete', { status: 'saved', data: { id: ID, digestAfter: 'c'.repeat(64) } }), true);
  assert.equal(state.items.length, 0);
  assert.equal(state.pendingDelete, null);
  assert.equal(state.deleteError, null);
  assert.equal(state.digest, 'c'.repeat(64));
  assert.equal(requestTodoDelete(state, ID), false);
});
