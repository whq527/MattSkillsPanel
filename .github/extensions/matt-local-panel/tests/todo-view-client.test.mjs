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
