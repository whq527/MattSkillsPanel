import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const extensionDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sliceFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `client.js 应包含函数 ${name}`);
  const candidates = [source.indexOf('\nfunction ', start + 10), source.indexOf('\nasync function ', start + 10)]
    .filter((position) => position >= 0);
  const end = candidates.length ? Math.min(...candidates) : source.length;
  return source.slice(start, end);
}

test('待办视图接入第四个一级标签、四端传输、面板工具与删除确认对话框', async () => {
  const [html, client, styles, server, mcpApps, host, httpAdapter, mcpAdapter, preflight] = await Promise.all([
    readFile(path.join(extensionDirectory, 'index.html'), 'utf8'),
    readFile(path.join(extensionDirectory, 'client.js'), 'utf8'),
    readFile(path.join(extensionDirectory, 'styles.css'), 'utf8'),
    readFile(path.join(extensionDirectory, 'server.mjs'), 'utf8'),
    readFile(path.join(extensionDirectory, 'mcp-apps.mjs'), 'utf8'),
    readFile(path.join(extensionDirectory, 'panel-host.mjs'), 'utf8'),
    readFile(path.join(extensionDirectory, 'http-host-adapter.mjs'), 'utf8'),
    readFile(path.join(extensionDirectory, 'mcp-app-host-adapter.mjs'), 'utf8'),
    readFile(path.join(extensionDirectory, 'module-preflight.mjs'), 'utf8'),
  ]);

  const tabPositions = ['tab-tasks', 'tab-docs', 'tab-git', 'tab-todos'].map((id) => html.indexOf(`id="${id}"`));
  assert.ok(tabPositions.every((position) => position > 0), '四个一级标签都应存在');
  for (let index = 1; index < tabPositions.length; index += 1) {
    assert.ok(tabPositions[index - 1] < tabPositions[index], '待办排在任务、文档、Git 之后');
  }
  assert.match(html, /id="tab-todos"[^>]*data-primary-view="todos"[^>]*aria-controls="todos-view"/s);
  assert.match(html, /<section id="todos-view"[^>]*role="tabpanel"[^>]*aria-labelledby="tab-todos"/s);
  for (const id of [
    'todos-filters', 'todos-error', 'todos-list', 'todos-quick-add', 'todos-quick-title',
    'todo-delete-dialog', 'todo-delete-title', 'todo-delete-cancel', 'todo-delete-confirm',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `缺少 ${id}`);
  }
  assert.ok(
    html.indexOf('id="todos-quick-submit"') < html.indexOf('id="todos-quick-title"'),
    '添加按钮应位于快记输入框左侧',
  );

  assert.match(client, /todosView\.hidden = !showTabs \|\| primaryView !== 'todos';/);
  assert.match(client, /syncDocsWithSnapshot\(\);\s+syncTodosWithSnapshot\(\);\s+syncGitWithSnapshot\(\);/);
  assert.match(client, /host\.transport\.listTodos\(\)/);
  assert.match(client, /host\.transport\.createTodo\(args\)/);
  assert.match(client, /host\.transport\.patchTodo\(args\)/);
  assert.match(client, /host\.transport\.deleteTodo\(args\)/);
  assert.match(client, /beginTodoEdit\(todoState, id\)/);
  assert.match(client, /requestTodoDelete\(todoState, id\)/);
  assert.match(client, /todoDeleteDialog\.addEventListener\('cancel'/);
  assert.match(client, /todoDeleteConfirm\.addEventListener\('click'/);
  assert.match(client, /todo-ref\$\{ref\.available \? '' : ' is-unavailable'\}/);
  assert.match(client, /hasUnavailableRefs/);

  assert.match(styles, /\.todos-grid \{[^}]*repeat\(auto-fill, minmax\(min\(280px, 100%\), 1fr\)\)/s);
  assert.match(styles, /@media \(max-width: 800px\) \{\s+\.todos-grid \{ grid-template-columns: 1fr; \}/);

  for (const endpoint of ['list', 'create', 'patch', 'delete']) {
    assert.match(server, new RegExp(`'\\/api\\/todos\\/${endpoint}'`));
  }
  assert.match(server, /\['\/todo-view-state\.mjs', 'todo-view-state\.mjs'/);
  assert.match(preflight, /'todo-view-state\.mjs'/);
  for (const name of ['panel_list_todos', 'panel_create_todo', 'panel_patch_todo', 'panel_delete_todo']) {
    assert.match(mcpApps, new RegExp(`name: '${name}'`));
  }
  assert.match(mcpAdapter, /callTool\(\s*'panel_create_todo'/);
  assert.match(mcpAdapter, /callTool\(\s*'panel_patch_todo'/);
  assert.match(mcpAdapter, /callTool\(\s*'panel_delete_todo'/);
  assert.match(httpAdapter, /postJson\('\/api\/todos\/list', \{\}\)/);
  assert.match(httpAdapter, /postJson\('\/api\/todos\/create', args\)/);
  assert.match(host, /'listTodos',\s+'createTodo',\s+'patchTodo',\s+'deleteTodo'/);
});

test('清单异常展示带行号的只读原文与修复操作，保存冲突提供并列核对和重试', async () => {
  const [html, client, styles] = await Promise.all([
    readFile(path.join(extensionDirectory, 'index.html'), 'utf8'),
    readFile(path.join(extensionDirectory, 'client.js'), 'utf8'),
    readFile(path.join(extensionDirectory, 'styles.css'), 'utf8'),
  ]);

  for (const id of [
    'todo-conflict-dialog', 'todo-conflict-heading', 'todo-conflict-message', 'todo-conflict-columns',
    'todo-conflict-error', 'todo-conflict-dismiss', 'todo-conflict-retry',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `缺少 ${id}`);
  }

  // 异常原文：按源行渲染、伪元素行号不参与复制、高亮错误行并滚到首错。
  assert.match(client, /todoSourceLines\(todoState\)/);
  assert.match(client, /row\.dataset\.todoLine = String\(line\.number\)/);
  assert.match(client, /firstError = firstTodoErrorLine\(todoState\)/);
  assert.match(client, /row\.scrollIntoView\(\{ block: 'center' \}\)/);
  assert.match(client, /todoDiagnosticSummary\(todoState\)/);
  for (const label of ['打开文件修复', '复制修复提示词', '复制原文', '刷新']) {
    assert.ok(client.includes(label), `缺少恢复操作：${label}`);
  }
  assert.match(client, /host\.openDocFile\(\{ path: '\.scratch\/todos\.md', name: 'todos\.md' \}\)/);
  assert.match(client, /writeClipboard\(todoSourceCopyText\(todoState\)\)/);
  assert.match(client, /writeClipboard\(todoRepairPrompt\(todoState\)\)/);
  assert.match(client, /data-todo-recovery/);
  assert.match(client, /data-todo-recovery\]'\)[\s\S]*?handleTodoRecoveryAction/);
  assert.match(styles, /\.todos-raw-pre \[data-todo-line\]::before[^{]*\{[^}]*content: attr\(data-todo-line\)[^}]*user-select: none/s);
  assert.match(
    styles,
    /\.todos-raw-pre \[data-todo-line\],\s*\.todo-conflict-raw \[data-todo-line\] \{[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere;/s,
  );
  assert.match(styles, /\.todos-raw-pre \[data-todo-line\]\.is-error/);

  // 冲突：先重读最新清单，再并列展示最新内容与草稿，可返回继续编辑或用最新指纹重试。
  assert.match(client, /isTodoConflict\(result\)/);
  assert.match(client, /beginTodoConflict\(todoState, kind, args\)/);
  assert.match(client, /host\.transport\.listTodos\(\)/);
  assert.match(client, /applyTodoConflictLatest\(todoState, latest\)/);
  assert.match(client, /todoConflictRetry\(todoState\)/);
  assert.match(client, /dismissTodoConflict\(todoState\)/);
  assert.match(
    client,
    /const retry = todoConflictRetry\(todoState\);\s*if \(!retry\) return;\s*void runTodoWrite\(retry\.kind, retry\.args\);/s,
  );
  assert.match(client, /todoConflictDismissButton\.addEventListener\('click', dismissTodoConflictForEdit\)/);
  assert.match(client, /renderTodoConflictPane\(todoConflictColumns, view\)/);
  assert.ok(client.includes("'最新内容'"));
  assert.ok(client.includes("'你的草稿'"));
  assert.match(styles, /\.todo-conflict-columns \{[^}]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\);/s);
  // 删除确认在保存成功前保留待确认草稿，不提前清空。
  assert.doesNotMatch(client, /cancelTodoDelete\(todoState\);\s*void runTodoWrite\('delete'/);

  // 读取失败也提供恢复入口（无原文可展示时不冒充原文）；最新清单删掉目标后草稿仍可继续编辑。
  assert.match(client, /todosList\.appendChild\(renderTodoRecovery\(\{ withSource: false \}\)\.wrap\)/);
  assert.match(client, /function renderTodoEditor\(view\)/);
  assert.match(client, /未保存的草稿/);
  assert.match(client, /已不在最新清单/);
  assert.match(styles, /\.todos-draft-note/);
});

test('讨论态浮栏与选择交互接入卡片、复选框和空格，复制失败提供手动复制', async () => {
  const [html, client, styles] = await Promise.all([
    readFile(path.join(extensionDirectory, 'index.html'), 'utf8'),
    readFile(path.join(extensionDirectory, 'client.js'), 'utf8'),
    readFile(path.join(extensionDirectory, 'styles.css'), 'utf8'),
  ]);

  for (const id of [
    'todos-discussion-toggle', 'todos-discussion-bar', 'todos-selected-count', 'todos-hidden-count',
    'todos-select-all', 'todos-clear-selection', 'todos-copy-discussion',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `缺少 ${id}`);
  }
  assert.match(html, /id="todos-discussion-toggle"[^>]*aria-pressed="false"/s);
  assert.match(html, /id="todos-discussion-toggle"[^>]*title="[^"]*grill-with-docs/s);
  assert.match(html, /id="todos-copy-discussion"[^>]*title="复制 grill-with-docs 讨论提示词"/s);
  assert.match(html, /id="todos-discussion-bar"[^>]*hidden/);
  assert.ok(html.indexOf('id="todos-discussion-bar"') < html.indexOf('id="todos-quick-add"'),
    '讨论浮栏与快记在底部按模式下切换');

  assert.match(client, /from '\.\/prompts\.mjs';/);
  assert.match(client, /buildTodoDiscussionPrompt/);
  for (const name of [
    'setTodoDiscussion', 'toggleTodoSelection', 'selectAllTodoVisible', 'clearTodoSelection',
    'todoSelectionSummary', 'todoPromptItems', 'todoSelectedItems',
  ]) {
    assert.match(client, new RegExp(`\\b${name}\\b`), `client.js 应使用 ${name}`);
  }
  assert.match(client, /todosDiscussionToggle\.textContent = todoState\.discussion \? '取消讨论' : '讨论'/);
  assert.match(client, /todosDiscussionBar\.hidden = !todoState\.discussion/);
  assert.match(client, /todosQuickForm\.hidden = todoState\.discussion/);
  assert.match(client, /todosSelectedCount\.textContent = `已选 \$\{selection\.count\} 条`/);
  assert.match(client, /todosHiddenCount\.textContent = selection\.hiddenCount \? `含筛选外 \$\{selection\.hiddenCount\} 条` : ''/);
  assert.match(client, /todosSelectAll\.disabled = !selection\.canDiscuss \|\| selection\.visibleCount === 0/);
  assert.match(client, /todosCopyDiscussion\.disabled = !selection\.canDiscuss \|\| selection\.count === 0/);

  // 编辑入口与票据链接各自消费点击并返回；只有卡片空白处落入选择切换。
  const clickStart = client.indexOf("todosList.addEventListener('click'");
  const clickEnd = client.indexOf("todosList.addEventListener('change'", clickStart);
  assert.ok(clickStart >= 0 && clickEnd > clickStart);
  const clickBlock = client.slice(clickStart, clickEnd);
  assert.match(clickBlock, /action\.dataset\.todoAction === 'edit'[\s\S]*?return;/);
  assert.match(clickBlock, /void jumpToTodoRef\(ref\.dataset\.todoRef\);\s+return;/);
  assert.match(clickBlock, /card\.dataset\.todoEditing === 'true'/);
  assert.match(clickBlock, /button, a, input, textarea, select, label, \[data-todo-action\], \[data-todo-ref\], \[data-todo-select\]/);
  assert.match(clickBlock, /toggleTodoSelection\(todoState, card\.dataset\.todoId\)/);
  assert.match(client, /todosList\.addEventListener\('change'[\s\S]*?\[data-todo-select\][\s\S]*?toggleTodoSelection\(todoState, checkbox\.dataset\.todoSelect\)/);
  assert.match(client, /todosList\.addEventListener\('keydown'[\s\S]*?event\.key !== ' '[\s\S]*?event\.target !== card[\s\S]*?toggleTodoSelection\(todoState, card\.dataset\.todoId\)/);
  assert.match(client, /checkbox\.dataset\.todoSelect = view\.id/);
  assert.match(client, /!\s*todoCanDiscuss\(todoState\)\s*\|\|\s*!todoState\.items\.some\(\(item\) => item\.id === view\.id\)/);
  assert.match(client, /if \(todoState\.discussion && todoState\.items\.some\(\(item\) => item\.id === view\.id\)\)/);
  assert.match(client, /card\.setAttribute\('role', 'group'\)/);
  assert.match(client, /todoState\.discussion && todoState\.selected\.has\(view\.id\)/);

  // 复制只走模板准备与剪贴板，按原序材料生成；失败打开手动复制且不清理选择。
  const copy = sliceFunction(client, 'copyTodoDiscussionPrompt');
  assert.match(copy, /todoPromptItems\(todoState\)/);
  assert.match(copy, /new Set\(todoState\.selected\)/);
  assert.match(copy, /await refreshPromptConfiguration\(\)/);
  assert.match(copy, /await prepareCopy\(/);
  assert.match(copy, /buildTodoDiscussionPrompt\(root, config, items, selectedIds\)/);
  assert.match(copy, /await writeClipboard\(text\)/);
  assert.match(copy, /openManualCopyDialog\(text\)/);
  assert.match(copy, /选择仍保留/);
  assert.doesNotMatch(copy, /createTodo|patchTodo|deleteTodo|sendMessage|selectRoot/);
  const manual = sliceFunction(client, 'openManualCopyDialog');
  assert.match(manual, /field\.value = text/);
  assert.match(manual, /dialog\.showModal\(\)/);
  assert.match(manual, /field\.select\(\)/);
  assert.match(client, /todosCopyDiscussion\.addEventListener\('click'/);

  assert.match(styles, /\.todo-card\.is-pickable\s*\{[^}]*cursor:\s*pointer/s);
  assert.match(styles, /\.todo-card\.is-selected\s*\{[^}]*background:\s*var\(--accent-soft\)/s);
  assert.match(styles, /\.todos-discussion-bar\s*\{[^}]*position:\s*sticky/s);
  assert.match(styles, /\.todos-discussion-bar\s*\{[^}]*bottom:\s*0/s);
  assert.match(styles, /@media \(max-width: 800px\)\s*\{[\s\S]*?\.todos-discussion-actions\s*\{[^}]*width:\s*100%/);
});
