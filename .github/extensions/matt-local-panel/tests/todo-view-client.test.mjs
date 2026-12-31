import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const extensionDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
