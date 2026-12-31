import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTodos } from '../todo-markdown.mjs';
import {
  TODO_FILTERS, TODO_FILTER_LABELS, applyTodoConflictLatest, applyTodoList, applyTodoRoot, beginTodoConflict,
  beginTodoEdit, cancelTodoDelete, cancelTodoEdit, clearTodoSelection, createTodoViewState, dismissTodoConflict,
  failTodoConflict, firstTodoErrorLine, groupTodoItems, isTodoConflict, prepareTodoCreate, prepareTodoDelete,
  prepareTodoPatch, requestTodoDelete, resetTodoViewState, selectAllTodoVisible, setTodoDiscussion, setTodoFilter,
  splitTodoSourceLines, todoCanDiscuss, todoCanWrite, todoCardView, todoConflictRetry, todoConflictView, todoCounts,
  todoDiagnosticSummary, todoEmptyMessage, todoErrorLines, todoPromptItems, todoRepairPrompt,
  todoSelectedItems, todoSelectionSummary, todoSourceCopyText, todoSourceLines, todoWriteFailed,
  todoWriteSucceeded, toggleTodoSelection, updateTodoEdit,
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

test('普通刷新不替编辑和删除确认接受新指纹，核对后仅沿用已展示的版本', () => {
  const state = readyState({ items: [item(), item({ id: ID2 })] });
  beginTodoEdit(state, ID);
  updateTodoEdit(state, { title: '我的草稿' });
  requestTodoDelete(state, ID2);
  const latest = {
    exists: true, digest: 'b'.repeat(64), diagnostics: [],
    items: [item({ notes: '外部更新' }), item({ id: ID2, title: '外部改名' })],
  };
  applyTodoList(state, latest);
  const patch = prepareTodoPatch(state).args;
  assert.equal(patch.expectedDigest, HASH);
  assert.equal(patch.title, '我的草稿');
  assert.equal(prepareTodoDelete(state).args.expectedDigest, HASH);

  beginTodoConflict(state, 'patch', patch);
  applyTodoConflictLatest(state, latest);
  applyTodoList(state, { ...latest, digest: 'c'.repeat(64) });
  dismissTodoConflict(state);
  assert.equal(prepareTodoPatch(state).args.expectedDigest, latest.digest);
  assert.equal(prepareTodoDelete(state).args.expectedDigest, HASH);
  cancelTodoDelete(state);
  requestTodoDelete(state, ID2);
  assert.equal(prepareTodoDelete(state).args.expectedDigest, 'c'.repeat(64));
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
  assert.deepEqual(state.editing, { id: ID, title: '示例待办', notes: '原备注', expectedDigest: HASH });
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

test('结构异常按实际源行定位首错，原文复制不带行号，修复提示词带诊断与保真要求', () => {
  const broken = [
    '\uFEFF# 待办清单',
    '',
    `## [${ID}] 第一条`,
    '',
    'Source: manual',
    `Created: ${TIME}`,
    `Updated: ${TIME}`,
    '',
    '### 备注',
    '',
    '保留原文',
    '',
    '<!-- todo:end -->',
    '',
    `## [${ID2}] 未结束条目`,
    '',
    'Source: manual',
    '',
  ].join('\r\n');
  const parsed = parseTodos(broken);
  assert.ok(parsed.diagnostics.length > 0);
  const diagnostics = parsed.diagnostics.map((entry) => ({ ...entry }));
  // 解析器给出的行号指向第二个条目标题所在物理行（含前面的空行与换行）。
  assert.equal(diagnostics[0].line, 15);
  assert.match(diagnostics[0].message, /缺少结束标记/);
  assert.deepEqual(parsed.records.map((record) => record.item.id), [ID]);

  const state = readyState({
    exists: true,
    digest: HASH,
    text: broken,
    diagnostics,
    items: parsed.records.map((record) => record.item),
  });
  const lines = todoSourceLines(state);
  assert.equal(lines.length, 17, '末尾换行不额外生成空行');
  assert.equal(lines[0].number, 1);
  assert.equal(lines[0].text, '# 待办清单', 'BOM 不进入正文与行号');
  assert.equal(lines[1].number, 2);
  assert.equal(lines[1].text, '');
  assert.equal(lines[2].text, `## [${ID}] 第一条`);
  assert.equal(lines[14].number, 15);
  assert.equal(lines[14].text, `## [${ID2}] 未结束条目`);
  assert.equal(lines[14].error, true);
  assert.equal(lines.filter((line) => line.error).length, todoErrorLines(state).length);
  assert.equal(firstTodoErrorLine(state), 15);
  assert.deepEqual(todoErrorLines(state), [15]);

  // 诊断顺序打乱后首错仍取最小行号，高亮行与提示行号一致。
  const reversed = { ...state, diagnostics: [{ line: 15, message: '后一错误' }, { line: 3, message: '前一错误' }] };
  assert.deepEqual(todoErrorLines(reversed), [3, 15]);
  assert.equal(firstTodoErrorLine(reversed), 3);
  assert.deepEqual(todoSourceLines(reversed).filter((line) => line.error).map((line) => line.number), [3, 15]);
  assert.equal(todoSourceLines(reversed).find((line) => line.number === 15).text, `## [${ID2}] 未结束条目`);
  assert.equal(firstTodoErrorLine(readyState()), null);

  // 原文复制等于源文本，不含行号列。
  assert.equal(todoSourceCopyText(state), broken);
  assert.doesNotMatch(todoSourceCopyText(state), /^\s*15\s/m);
  assert.equal(todoSourceCopyText({ text: null }), '');

  // 摘要与修复提示词使用同一行号与诊断。
  assert.match(todoDiagnosticSummary(state), /第 15 行：缺少结束标记/);
  assert.match(todoDiagnosticSummary(state), /结构化写入已暂停/);
  const prompt = todoRepairPrompt(state);
  assert.match(prompt, /\.scratch\/todos\.md/);
  assert.match(prompt, /第 15 行：缺少结束标记/);
  assert.match(prompt, /保留原有条目内容、备注、引用/);
  assert.match(prompt, /「刷新」/);
  assert.equal(state.text, broken);
  assert.equal(todoCanWrite(state), false);

  // 非诊断文本按同样规则拆分：单个换行结尾不多编号，CR-only 也算行。
  assert.deepEqual(splitTodoSourceLines('a\rb\n\nc\n').map((line) => [line.number, line.text]), [
    [1, 'a'], [2, 'b'], [3, ''], [4, 'c'],
  ]);
});

test('异常期间停写，修复后刷新恢复卡片与可写状态', () => {
  const state = readyState({
    exists: true,
    digest: HASH,
    text: '坏内容',
    diagnostics: [{ line: 1, message: '缺少结束标记' }],
    items: [],
  });
  assert.equal(todoCanWrite(state), false);
  state.quickTitle = '异常期间草稿';
  assert.equal(prepareTodoCreate(state).ok, false);
  assert.equal(beginTodoEdit(state, ID), false);
  assert.equal(requestTodoDelete(state, ID), false);
  assert.match(todoDiagnosticSummary(state), /第 1 行/);

  // 修复后重新读取：诊断清空，卡片与写入同时恢复。
  applyTodoList(state, {
    exists: true,
    digest: 'b'.repeat(64),
    text: '修好的内容',
    diagnostics: [],
    items: [item({ title: '恢复的卡片' })],
  });
  assert.deepEqual(state.diagnostics, []);
  assert.deepEqual(state.items.map((entry) => entry.title), ['恢复的卡片']);
  assert.equal(state.text, '修好的内容');
  assert.equal(todoCanWrite(state), true);
  assert.equal(todoEmptyMessage(state), '');
  assert.deepEqual(prepareTodoCreate(state), {
    ok: true,
    args: { title: '异常期间草稿', expectedDigest: 'b'.repeat(64) },
  });
  assert.equal(beginTodoEdit(state, ID), true);
});

test('保存冲突保留草稿、并列展示最新内容并用最新指纹重试', () => {
  const state = readyState({ items: [item({ title: '原标题', notes: '原备注' })] });
  assert.equal(beginTodoEdit(state, ID), true);
  updateTodoEdit(state, { title: '我的改稿', notes: '第一行\n第二行' });
  const prepared = prepareTodoPatch(state);
  assert.equal(prepared.ok, true);
  const conflictResult = {
    status: 'rejected',
    message: '清单版本冲突，请重新读取。',
    data: { id: ID, operation: 'patch', execution: 'conflict', digestBefore: HASH, digestAfter: null },
  };
  assert.equal(isTodoConflict(conflictResult), true);
  assert.equal(isTodoConflict({ status: 'saved', data: { execution: 'conflict' } }), false);
  assert.equal(isTodoConflict({ status: 'rejected', data: { execution: 'not_executed' } }), false);
  assert.equal(isTodoConflict(null), false);

  const conflict = beginTodoConflict(state, 'patch', prepared.args);
  assert.ok(conflict);
  assert.equal(state.editing.title, '我的改稿');
  assert.equal(state.editing.notes, '第一行\n第二行');
  let view = todoConflictView(state);
  assert.equal(view.loading, true);
  assert.equal(view.canRetry, false);
  assert.equal(view.latest, null);
  assert.equal(view.draft.kindLabel, '编辑待办');
  assert.equal(view.draft.title, '我的改稿');
  assert.equal(view.draft.notes, '第一行\n第二行');
  assert.equal(todoConflictRetry(state), null);

  const latestDigest = 'c'.repeat(64);
  applyTodoConflictLatest(state, {
    exists: true,
    digest: latestDigest,
    text: '最新原文',
    diagnostics: [],
    items: [item({ title: '其他会话标题', notes: '其他会话备注', updatedAt: '2026-02-03T04:05:06.000Z' })],
  });
  assert.equal(state.digest, latestDigest);
  assert.equal(state.editing.title, '我的改稿', '最新内容落地不覆盖草稿');
  assert.equal(state.editing.notes, '第一行\n第二行');
  view = todoConflictView(state);
  assert.equal(view.loading, false);
  assert.equal(view.canRetry, true);
  assert.equal(view.latest.digest, latestDigest);
  assert.equal(view.latest.items[0].title, '其他会话标题');
  assert.equal(view.latest.items[0].notes, '其他会话备注');
  assert.equal(view.draft.title, '我的改稿');
  assert.equal(view.draft.notes, '第一行\n第二行');
  assert.match(view.retryLabel, /重试保存/);
  assert.match(view.dismissLabel, /返回继续编辑/);
  const retry = todoConflictRetry(state);
  assert.deepEqual(retry, {
    kind: 'patch',
    args: { id: ID, expectedDigest: latestDigest, title: '我的改稿', notes: '第一行\n第二行' },
  });

  // 返回继续编辑：草稿仍在，后续保存使用已读到的最新指纹。
  dismissTodoConflict(state);
  assert.equal(state.conflict, null);
  assert.equal(state.editing.title, '我的改稿');
  assert.deepEqual(prepareTodoPatch(state).args.expectedDigest, latestDigest);

  // 再次冲突后重试成功：清理草稿、冲突状态并采用新指纹。
  beginTodoConflict(state, 'patch', prepareTodoPatch(state).args);
  applyTodoConflictLatest(state, {
    exists: true,
    digest: 'd'.repeat(64),
    text: '',
    diagnostics: [],
    items: [item({ title: '再次变化', notes: '再次变化的备注' })],
  });
  assert.equal(state.editing.title, '我的改稿');
  assert.equal(todoWriteSucceeded(state, 'patch', { status: 'saved', data: { id: ID, digestAfter: 'e'.repeat(64) } }), true);
  assert.equal(state.conflict, null);
  assert.equal(state.editing, null);
  assert.equal(state.digest, 'e'.repeat(64));
});

test('新增、删除冲突与最新读取失败都保留草稿，最新结构异常时禁止重试', () => {
  const state = readyState({ digest: 'absent', exists: false, items: [] });
  state.quickTitle = '  新想法  ';
  const prepared = prepareTodoCreate(state);
  assert.equal(prepared.ok, true);
  assert.equal(beginTodoConflict(state, 'create', prepared.args).kind, 'create');
  assert.equal(state.quickTitle, '  新想法  ');
  let view = todoConflictView(state);
  assert.equal(view.draft.kindLabel, '新增待办');
  assert.equal(view.draft.title, '新想法');

  // 最新读取失败：保留草稿与错误，不能盲目重试。
  failTodoConflict(state, '网络中断');
  view = todoConflictView(state);
  assert.equal(view.loading, false);
  assert.equal(view.canRetry, false);
  assert.match(view.error, /网络中断/);
  assert.match(view.message, /草稿已保留/);
  assert.equal(todoConflictRetry(state), null);
  assert.equal(state.quickTitle, '  新想法  ');

  // 重新读取成功后可重试，指纹来自最新内容而不是失败前草稿。
  const latestDigest = 'f'.repeat(64);
  applyTodoConflictLatest(state, {
    exists: true,
    digest: latestDigest,
    text: '最新原文',
    diagnostics: [],
    items: [item({ title: '其他会话新增' })],
  });
  assert.deepEqual(todoConflictRetry(state), {
    kind: 'create',
    args: { title: '新想法', expectedDigest: latestDigest },
  });
  assert.equal(todoConflictView(state).latest.items[0].title, '其他会话新增');
  dismissTodoConflict(state);
  assert.equal(state.quickTitle, '  新想法  ');
  assert.equal(prepareTodoCreate(state).args.expectedDigest, latestDigest);

  // 删除冲突保留待确认草稿，按最新指纹与同一 ID 重试。
  assert.equal(requestTodoDelete(state, ID), true);
  const deletePrepared = prepareTodoDelete(state);
  assert.equal(deletePrepared.ok, true);
  beginTodoConflict(state, 'delete', deletePrepared.args);
  assert.equal(state.pendingDelete.id, ID);
  applyTodoConflictLatest(state, {
    exists: true,
    digest: '1'.repeat(64),
    text: '',
    diagnostics: [],
    items: [item({ title: '最新标题' })],
  });
  view = todoConflictView(state);
  assert.equal(view.draft.kindLabel, '删除待办');
  assert.equal(view.draft.title, '其他会话新增', '删除草稿记录冲突时的待删标题');
  assert.equal(view.draft.id, ID);
  assert.match(view.retryLabel, /重新删除/);
  assert.deepEqual(todoConflictRetry(state), {
    kind: 'delete',
    args: { id: ID, expectedDigest: '1'.repeat(64) },
  });
  assert.equal(state.pendingDelete.id, ID);
  assert.equal(todoWriteSucceeded(state, 'delete', { status: 'saved', data: { id: ID, digestAfter: '2'.repeat(64) } }), true);
  assert.equal(state.conflict, null);
  assert.equal(state.pendingDelete, null);
  assert.equal(state.items.length, 0);

  // 最新清单仍有结构异常：不能结构化重试，草稿保留等待修复刷新。
  state.quickTitle = '缺字段草稿';
  beginTodoConflict(state, 'create', prepareTodoCreate(state).args);
  applyTodoConflictLatest(state, {
    exists: true,
    digest: '3'.repeat(64),
    text: '## [bad] 坏条目\r\n',
    diagnostics: [{ line: 1, message: '缺少或非法的 ID / 标题' }],
    items: [],
  });
  view = todoConflictView(state);
  assert.equal(view.canRetry, false);
  assert.equal(todoConflictRetry(state), null);
  assert.match(view.error, /结构异常/);
  assert.equal(view.draft.title, '缺字段草稿');
  assert.equal(state.quickTitle, '缺字段草稿');
  assert.equal(todoCanWrite(state), false);
  assert.equal(view.latest.diagnostics[0].line, 1);
  assert.equal(view.latest.text, '## [bad] 坏条目\r\n');

  // 换项目整体复位冲突。
  resetTodoViewState(state);
  assert.equal(state.conflict, null);
  assert.equal(todoConflictView(state), null);
});

test('冲突最新清单删掉目标时保留草稿并禁止重试，修复后仍能恢复编辑', () => {
  // 编辑目标已被其他会话删除：返回继续编辑仍保留草稿，不再盲目重试。
  const state = readyState({ items: [item({ title: '原标题', notes: '原备注' })] });
  assert.equal(beginTodoEdit(state, ID), true);
  updateTodoEdit(state, { title: '改稿标题', notes: '改稿备注' });
  const prepared = prepareTodoPatch(state);
  assert.equal(prepared.ok, true);
  beginTodoConflict(state, 'patch', prepared.args);
  applyTodoConflictLatest(state, {
    exists: true,
    digest: 'b'.repeat(64),
    text: '最新原文',
    diagnostics: [],
    items: [item({ id: ID2, title: '另一条' })],
  });
  assert.equal(state.editing.id, ID);
  assert.equal(state.editing.title, '改稿标题');
  assert.equal(state.editing.notes, '改稿备注');
  let view = todoConflictView(state);
  assert.equal(view.canRetry, false);
  assert.equal(todoConflictRetry(state), null);
  assert.match(view.error, /没有这条待办/);
  assert.match(view.message, /草稿仍会保留/);
  assert.equal(view.draft.title, '改稿标题');
  assert.equal(view.draft.notes, '改稿备注');
  dismissTodoConflict(state);
  assert.equal(state.conflict, null);
  assert.equal(state.editing.title, '改稿标题');
  assert.equal(state.editing.notes, '改稿备注');

  // 结构异常时没有可核对的有效版本，修复并刷新后仍须用原指纹触发冲突核对。
  const broken = readyState({ items: [item({ title: '原标题', notes: '原备注' })] });
  assert.equal(beginTodoEdit(broken, ID), true);
  updateTodoEdit(broken, { title: '修复后草稿', notes: '保留备注' });
  beginTodoConflict(broken, 'patch', prepareTodoPatch(broken).args);
  applyTodoConflictLatest(broken, {
    exists: true,
    digest: 'c'.repeat(64),
    text: '## [bad] 坏条目\r\n',
    diagnostics: [{ line: 1, message: '缺少或非法的 ID / 标题' }],
    items: [],
  });
  assert.equal(broken.editing.title, '修复后草稿');
  assert.equal(broken.editing.notes, '保留备注');
  assert.equal(todoConflictView(broken).canRetry, false);
  dismissTodoConflict(broken);
  assert.equal(broken.editing.title, '修复后草稿');
  applyTodoList(broken, {
    exists: true,
    digest: 'd'.repeat(64),
    text: '修好的清单',
    diagnostics: [],
    items: [item({ title: '最新原标题' })],
  });
  assert.deepEqual(broken.diagnostics, []);
  assert.equal(broken.editing.title, '修复后草稿');
  assert.equal(broken.editing.notes, '保留备注');
  assert.equal(prepareTodoPatch(broken).args.expectedDigest, HASH);

  // 删除目标已被其他会话删除：不提供无意义的重试，关闭冲突时清理删除确认。
  const deleted = readyState({ items: [item({ title: '待删' })] });
  assert.equal(requestTodoDelete(deleted, ID), true);
  beginTodoConflict(deleted, 'delete', prepareTodoDelete(deleted).args);
  applyTodoConflictLatest(deleted, {
    exists: true,
    digest: 'e'.repeat(64),
    text: '',
    diagnostics: [],
    items: [item({ id: ID2, title: '另一条' })],
  });
  view = todoConflictView(deleted);
  assert.equal(view.canRetry, false);
  assert.equal(todoConflictRetry(deleted), null);
  assert.match(view.error, /无需重试删除/);
  assert.equal(view.draft.title, '待删');
  assert.equal(deleted.pendingDelete.id, ID);
  dismissTodoConflict(deleted);
  assert.equal(deleted.pendingDelete, null);
  assert.equal(deleted.conflict, null);
});

test('讨论态才可选择，全选只作用于当前筛选并保留隐藏选择', () => {
  const linked = item({ id: ID2, title: '已关联', status: 'linked', refs: [{ path: '.scratch/demo/spec.md', available: true }] });
  const state = readyState({
    items: [
      linked,
      item({ id: ID, title: '待办一' }),
      item({ id: '000000000003', title: '待办二' }),
    ],
  });
  assert.equal(todoCanDiscuss(state), true);
  assert.equal(toggleTodoSelection(state, ID), false);
  assert.equal(state.selected.size, 0);
  assert.equal(setTodoDiscussion(state, true), true);
  assert.equal(toggleTodoSelection(state, 'ffffffffffff'), false);
  assert.equal(toggleTodoSelection(state, ID), true);
  assert.equal(state.selected.has(ID), true);
  assert.equal(toggleTodoSelection(state, ID), false);
  assert.equal(state.selected.has(ID), false);

  // 先选已关联，再切到待处理并全选：隐藏选择保留，选择顺序不影响清单原序。
  assert.equal(toggleTodoSelection(state, '000000000003'), true);
  assert.equal(toggleTodoSelection(state, ID2), true);
  assert.deepEqual([...state.selected], ['000000000003', ID2]);
  setTodoFilter(state, 'pending');
  let summary = todoSelectionSummary(state);
  assert.equal(summary.count, 2);
  assert.equal(summary.hiddenCount, 1);
  assert.equal(summary.visibleCount, 2);
  assert.deepEqual(todoSelectedItems(state).map((entry) => entry.id), [ID2, '000000000003']);
  assert.deepEqual(selectAllTodoVisible(state), [ID, '000000000003']);
  summary = todoSelectionSummary(state);
  assert.equal(summary.count, 3);
  assert.equal(summary.hiddenCount, 1);
  setTodoFilter(state, 'linked');
  summary = todoSelectionSummary(state);
  assert.equal(summary.count, 3);
  assert.equal(summary.hiddenCount, 2);

  clearTodoSelection(state);
  assert.equal(state.discussion, true);
  assert.equal(todoSelectionSummary(state).count, 0);
  setTodoFilter(state, 'all');
  selectAllTodoVisible(state);
  assert.equal(todoSelectionSummary(state).count, 3);
  assert.equal(setTodoDiscussion(state, false), false);
  assert.equal(state.selected.size, 0);
  assert.equal(toggleTodoSelection(state, ID), false);
  assert.equal(setTodoDiscussion(state, true), true);
  assert.equal(state.selected.size, 0);
});

test('编辑、刷新和删除按 ID 保留有效选择，换项目清空讨论态', () => {
  const state = readyState({
    items: [
      item({ id: ID, title: '第一条', notes: '第一行\n第二行', refs: [{ path: '.scratch/demo/spec.md', available: false }] }),
      item({ id: ID2, title: '第二条' }),
    ],
  });
  setTodoDiscussion(state, true);
  toggleTodoSelection(state, ID);
  toggleTodoSelection(state, ID2);
  assert.equal(beginTodoEdit(state, ID), true);
  updateTodoEdit(state, { title: '编辑中的草稿' });
  assert.deepEqual([...state.selected].sort(), [ID, ID2].sort());
  assert.equal(state.discussion, true);

  // 刷新后按 ID 保留仍存在的选择，已删除条目的选择自动失效；编辑草稿也保留。
  applyTodoList(state, {
    exists: true,
    digest: 'b'.repeat(64),
    text: '刷新后的清单',
    diagnostics: [],
    items: [
      item({ id: ID, title: '服务端新标题', notes: '服务端备注', refs: ['0000000000aa'] }),
      item({ id: '000000000003', title: '新条目' }),
    ],
  });
  assert.equal(state.discussion, true);
  assert.deepEqual([...state.selected], [ID]);
  assert.equal(state.editing.title, '编辑中的草稿');
  assert.equal(todoSelectionSummary(state).count, 1);
  assert.deepEqual(todoSelectedItems(state).map((entry) => entry.id), [ID]);

  // 讨论材料映射回相对路径字符串，保留完整备注与清单顺序。
  const materials = todoPromptItems(state);
  assert.deepEqual(materials.map((entry) => entry.id), [ID, '000000000003']);
  assert.equal(materials[0].title, '服务端新标题');
  assert.equal(materials[0].notes, '服务端备注');
  assert.deepEqual(materials[0].refs, ['0000000000aa']);
  assert.equal(typeof materials[0].refs[0], 'string');

  cancelTodoEdit(state);
  assert.equal(todoWriteSucceeded(state, 'delete', {
    status: 'saved',
    data: { id: ID, digestAfter: 'c'.repeat(64) },
  }), true);
  assert.equal(state.selected.size, 0);
  assert.equal(state.discussion, true);

  // 换项目整体复位，旧项目选择不会带入新清单。
  setTodoFilter(state, 'linked');
  toggleTodoSelection(state, '000000000003');
  assert.equal(applyTodoRoot(state, 'E:/other'), true);
  assert.equal(state.discussion, false);
  assert.equal(state.selected.size, 0);
  assert.equal(state.filter, 'all');
});
