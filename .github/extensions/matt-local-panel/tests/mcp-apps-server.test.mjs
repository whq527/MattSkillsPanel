import assert from 'node:assert/strict';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createMcpSession, parseMcpServerArgs, startStdioServer } from '../mcp-server.mjs';
import { createPanelServer } from '../server.mjs';
import { DATA_DIRECTORY_ENV_VAR } from '../data-directory.mjs';
import { PROMPT_CONFIGURATION_FILENAME, PROMPT_DEFAULTS_FILENAME } from '../prompt-templates.mjs';
import { RECENT_WORKSPACES_FILENAME } from '../recent-workspaces.mjs';
import { PROJECT_ORDER_FILENAME } from '../project-order.mjs';
import { SKILLS_DIRECTORY_ENV_VAR } from '../skills.mjs';
import { UI_PREFERENCES_FILENAME } from '../ui-preferences.mjs';
import { createPanelMcpTools } from '../mcp-apps.mjs';

const extensionDirectory = fileURLToPath(new URL('..', import.meta.url));

test('Codex plugin open_panel declares thread and global entrypoints without changing standard UI metadata', () => {
  const ordinary = createPanelMcpTools({ getPanelService: async () => ({}), codexPlugin: false })[0];
  const codex = createPanelMcpTools({ getPanelService: async () => ({}), codexPlugin: true })[0];

  assert.equal(ordinary._meta['openai/ui'], undefined);
  assert.deepEqual(codex._meta['openai/ui'], {
    resourceUri: 'ui://matt-panel/app.html',
    entrypoints: [
      { type: 'thread', title: 'Matt Panel' },
      { type: 'global', title: 'Matt Panel' },
    ],
  });
  assert.deepEqual(codex._meta.ui, { resourceUri: 'ui://matt-panel/app.html', visibility: ['app'] });
});

test('Codex plugin open_panel identifies the app host mode explicitly', async (t) => {
  const root = await createScratchWorkspace(t, 'codex-mode');
  const dataDir = await createTempDir(t, 'matt-codex-mode-data-');
  const session = createMcpSession({ root, dataDirectory: dataDir, codexPlugin: true, enableUi: true, env: {} });
  t.after(() => session.dispose());
  const result = await session.dispatchMessage({
    jsonrpc: '2.0', id: 8, method: 'tools/call',
    params: { name: 'open_panel', arguments: {} },
  });
  assert.equal(result.result.structuredContent.hostMode, 'codex-plugin');
});

test('Codex plugin stdio separates entrypoint discovery from MCP App rendering', async (t) => {
  const root = await createScratchWorkspace(t, 'codex-discovery');
  const dataDir = await createTempDir(t, 'matt-codex-discovery-data-');
  const run = async (initializeParams) => {
    const input = new PassThrough();
    const output = new PassThrough();
    const errorOutput = new PassThrough();
    let stdout = '';
    let stderr = '';
    output.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    errorOutput.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    const messages = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: initializeParams },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      { jsonrpc: '2.0', id: 3, method: 'resources/list' },
      { jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'ui://matt-panel/app.html' } },
    ];
    const running = startStdioServer({ input, output, errorOutput, root, dataDirectory: dataDir, codexPlugin: true });
    input.end(`${messages.map((message) => JSON.stringify(message)).join('\n')}\n`);
    await running;
    assert.equal(stderr, '');
    return stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  };

  const probe = await run({ capabilities: {} });
  const probeTools = probe[1].result.tools;
  assert.deepEqual(probeTools.map((tool) => tool.name), ['issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many', 'todo_list', 'todo_get', 'todo_create', 'todo_patch', 'open_panel']);
  const openPanel = probeTools.find((tool) => tool.name === 'open_panel');
  assert.deepEqual(openPanel._meta['openai/ui'].entrypoints.map((entry) => entry.type), ['thread', 'global']);
  assert.deepEqual(openPanel._meta.ui.visibility, ['app']);
  assert.equal(probe[2].result.resources[0].uri, 'ui://matt-panel/app.html');
  assert.equal(probe[3].error.code, -32601, 'discovery alone does not enable resource rendering');

  const compatible = await run({ capabilities: { extensions: { 'io.modelcontextprotocol/ui': {} } } });
  assert.ok(compatible[1].result.tools.some((tool) => tool.name === 'panel_get_session'));
  assert.ok(compatible[1].result.tools.find((tool) => tool.name === 'panel_get_session')._meta.ui.visibility.includes('app'));
  assert.equal(compatible[3].result.contents[0].mimeType, 'text/html;profile=mcp-app');

  const incompatible = await run({ capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html'] } } } });
  assert.deepEqual(incompatible[1].result.tools.map((tool) => tool.name), probeTools.map((tool) => tool.name));
  assert.equal(incompatible[3].error.code, -32601);
});

async function fileExists(targetPath) {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function createTempDir(t, prefix = 'matt-mcp-apps-') {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function createScratchWorkspace(t, feature = 'demo') {
  const root = await createTempDir(t, 'matt-ws-');
  const featureDir = path.join(root, '.scratch', feature);
  await mkdir(path.join(featureDir, 'issues'), { recursive: true });
  await writeFile(
    path.join(featureDir, 'spec.md'),
    `# ${feature} spec\n\nStatus: open\n\nSpec description for ${feature}.\n`,
    'utf8',
  );
  await writeFile(
    path.join(featureDir, 'issues', '01-first-task.md'),
    `# 01: First task in ${feature}\n\nType: task\nStatus: ready-for-agent\nBlocked by: —\n\nTask body for ${feature}.\n`,
    'utf8',
  );
  return root;
}

test('default mode keeps VS Code issue and todo tools without advertising resources or UI tools', async (t) => {
  const root = await createScratchWorkspace(t, 'default-mode');
  const dataDir = await createTempDir(t, 'matt-data-');
  const session = createMcpSession({ root, dataDirectory: dataDir });
  t.after(() => session.dispose());

  const init = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {} },
  });
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.equal(Object.hasOwn(init.result.capabilities, 'resources'), false);

  const list = await session.dispatchMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(
    list.result.tools.map((tool) => tool.name),
    ['issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many', 'todo_list', 'todo_get', 'todo_create', 'todo_patch'],
  );
  assert.ok(list.result.tools.every((tool) => !Object.hasOwn(tool, '_meta')));

  const readOnly = list.result.tools.filter((tool) => tool.annotations?.readOnlyHint);
  assert.deepEqual(readOnly.map(({ name }) => name), ['issue_context', 'issue_get', 'issue_get_many', 'issue_list', 'todo_list', 'todo_get']);
  const properties = readOnly.find(({ name }) => name === 'issue_list').inputSchema.properties;
  for (const key of ['compact', 'pageSize', 'cursor']) assert.ok(properties[key]);
  const batch = await session.dispatchMessage({
    jsonrpc: '2.0', id: 7, method: 'tools/call',
    params: { name: 'issue_get_many', arguments: { root, items: [{ feature: 'default-mode', kind: 'spec' }] } },
  });
  assert.match(JSON.parse(batch.result.content[0].text).data.items[0].markdown, /default-mode spec/);

  const resList = await session.dispatchMessage({ jsonrpc: '2.0', id: 3, method: 'resources/list' });
  assert.equal(resList.error.code, -32601);

  const resRead = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'resources/read',
    params: { uri: 'ui://matt-panel/app.html' },
  });
  assert.equal(resRead.error.code, -32601);

  const unknownOpen = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'open_panel', arguments: {} },
  });
  assert.equal(unknownOpen.error.code, -32602);

  const issueList = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: { name: 'issue_list', arguments: { root } },
  });
  assert.equal(issueList.result.isError, false);
  const parsed = JSON.parse(issueList.result.content[0].text);
  assert.equal(parsed.status, 'saved');
  assert.ok(parsed.data.items.length >= 2);
});

test('UI mode enabled via flag or MCP Apps capability exposes resources, model-visible tools, and app-only tools', async (t) => {
  const root = await createScratchWorkspace(t, 'ui-mode');
  const dataDir = await createTempDir(t, 'matt-data-');

  const modes = [
    {
      name: 'explicit enableUi flag',
      sessionOptions: { root, dataDirectory: dataDir, enableUi: true },
      clientCapabilities: {},
    },
    {
      name: 'negotiated SEP-1865 extensions capability',
      sessionOptions: { root, dataDirectory: dataDir, enableUi: false },
      clientCapabilities: {
        extensions: {
          'io.modelcontextprotocol/ui': {
            mimeTypes: ['text/html;profile=mcp-app'],
          },
        },
      },
    },
  ];

  for (const mode of modes) {
    const session = createMcpSession(mode.sessionOptions);
    t.after(() => session.dispose());

    const init = await session.dispatchMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: mode.clientCapabilities },
    });
    assert.deepEqual(init.result.capabilities, { tools: {}, resources: {} }, mode.name);

    const list = await session.dispatchMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = list.result.tools;
    const modelVisible = tools.filter((tool) => {
      const visibility = tool._meta?.ui?.visibility;
      return !Array.isArray(visibility) || visibility.includes('model');
    });
    const appOnly = tools.filter((tool) => {
      const visibility = tool._meta?.ui?.visibility;
      return Array.isArray(visibility) && visibility.length === 1 && visibility[0] === 'app';
    });

    assert.deepEqual(
      modelVisible.map((tool) => tool.name),
      ['issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many', 'todo_list', 'todo_get', 'todo_create', 'todo_patch', 'open_panel'],
      mode.name,
    );
    assert.deepEqual(
      appOnly.map((tool) => tool.name).sort(),
      [
        'panel_create_todo',
        'panel_delete_todo',
        'panel_get_handoff',
        'panel_get_prompt_template_config',
        'panel_get_prompt_templates',
        'panel_get_session',
        'panel_get_skill_detail',
        'panel_get_ui_preferences',
        'panel_git_commit',
        'panel_git_commit_diff',
        'panel_git_commit_links',
        'panel_git_commits',
        'panel_git_diff',
        'panel_git_status',
        'panel_git_ticket_links',
        'panel_list_directories',
        'panel_list_docs',
        'panel_list_recent_workspaces',
        'panel_list_skills',
        'panel_list_todos',
        'panel_open_workspace',
        'panel_patch_todo',
        'panel_preview_prompt_template',
        'panel_project_badges',
        'panel_read_doc',
        'panel_read_object',
        'panel_refresh',
        'panel_remove_recent_workspace',
        'panel_reset_project_order',
        'panel_resolve_doc',
        'panel_resolve_file',
        'panel_resolve_git_file',
        'panel_save_project_order',
        'panel_save_prompt_template',
        'panel_save_ui_preferences',
        'panel_search',
        'panel_select_root',
        'panel_write_clipboard',
      ],
      mode.name,
    );
    assert.equal(modelVisible.length + appOnly.length, tools.length, mode.name);
  }
});

test('non-matching client UI mimeTypes does not activate UI mode', async (t) => {
  const root = await createScratchWorkspace(t, 'mismatch-mime');
  const dataDir = await createTempDir(t, 'matt-data-');
  const session = createMcpSession({ root, dataDirectory: dataDir, enableUi: false });
  t.after(() => session.dispose());

  const init = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      capabilities: {
        extensions: {
          'io.modelcontextprotocol/ui': {
            mimeTypes: ['text/plain'],
          },
        },
      },
    },
  });
  assert.deepEqual(init.result.capabilities, { tools: {} });
  const list = await session.dispatchMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(
    list.result.tools.map((tool) => tool.name),
    ['issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many', 'todo_list', 'todo_get', 'todo_create', 'todo_patch'],
  );
});

test('resources/list and resources/read expose ui:// metadata and hot-reload MATT_PANEL_APP_HTML override', async (t) => {
  const root = await createTempDir(t, 'matt-empty-root-');
  const dataDir = await createTempDir(t, 'matt-data-');
  const overrideDir = await createTempDir(t, 'matt-html-');
  const overridePath = path.join(overrideDir, 'dev-app.html');
  const missingDefaultPath = path.join(overrideDir, 'not-built-yet.html');

  const baseSession = createMcpSession({
    root,
    dataDirectory: dataDir,
    enableUi: true,
    defaultHtmlPath: missingDefaultPath,
    env: {},
  });
  t.after(() => baseSession.dispose());

  const resList = await baseSession.dispatchMessage({ jsonrpc: '2.0', id: 1, method: 'resources/list' });
  assert.equal(resList.result.resources.length, 1);
  const descriptor = resList.result.resources[0];
  assert.equal(descriptor.uri, 'ui://matt-panel/app.html');
  assert.equal(descriptor.mimeType, 'text/html;profile=mcp-app');
  assert.equal(descriptor._meta?.ui?.prefersBorder, false);
  assert.ok(descriptor._meta?.ui?.permissions && Object.hasOwn(descriptor._meta.ui.permissions, 'clipboardWrite'));

  const placeholderRead = await baseSession.dispatchMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'resources/read',
    params: { uri: 'ui://matt-panel/app.html' },
  });
  assert.equal(placeholderRead.result.contents.length, 1);
  assert.equal(placeholderRead.result.contents[0].uri, 'ui://matt-panel/app.html');
  assert.equal(placeholderRead.result.contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.equal(placeholderRead.result.contents[0]._meta?.ui?.prefersBorder, false);
  assert.ok(Object.hasOwn(placeholderRead.result.contents[0]._meta.ui.permissions, 'clipboardWrite'));
  assert.match(placeholderRead.result.contents[0].text, /<!DOCTYPE html>/i);

  const unknownUri = await baseSession.dispatchMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'resources/read',
    params: { uri: 'ui://matt-panel/unknown.html' },
  });
  assert.equal(unknownUri.error.code, -32002);

  await writeFile(overridePath, '<!DOCTYPE html><html><body>v1-hot-reload</body></html>\n', 'utf8');
  const env = { MATT_PANEL_APP_HTML: overridePath };
  const devSession = createMcpSession({
    root,
    dataDirectory: dataDir,
    enableUi: true,
    defaultHtmlPath: missingDefaultPath,
    env,
  });
  t.after(() => devSession.dispose());

  const firstRead = await devSession.dispatchMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'resources/read',
    params: { uri: 'ui://matt-panel/app.html' },
  });
  assert.match(firstRead.result.contents[0].text, /v1-hot-reload/);

  // Update the file on disk without restarting the session; next read immediately serves v2.
  await writeFile(overridePath, '<!DOCTYPE html><html><body>v2-hot-reload</body></html>\n', 'utf8');
  const secondRead = await devSession.dispatchMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'resources/read',
    params: { uri: 'ui://matt-panel/app.html' },
  });
  assert.match(secondRead.result.contents[0].text, /v2-hot-reload/);

  // Empty override file returns an explicit RPC error rather than silent blank HTML.
  await writeFile(overridePath, '   \n', 'utf8');
  const emptyRead = await devSession.dispatchMessage({
    jsonrpc: '2.0',
    id: 6,
    method: 'resources/read',
    params: { uri: 'ui://matt-panel/app.html' },
  });
  assert.equal(emptyRead.error.code, -32603);
});

test('open_panel advertises aux_pane and global Matt Panel entrypoints and handles {}, valid, and invalid root', async (t) => {
  const wsWithScratch = await createScratchWorkspace(t, 'alpha');
  const wsWithoutScratch = await createTempDir(t, 'matt-no-scratch-');
  const dataDir = await createTempDir(t, 'matt-data-');

  const session = createMcpSession({
    root: wsWithoutScratch,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => session.dispose());

  const list = await session.dispatchMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const openPanel = list.result.tools.find((tool) => tool.name === 'open_panel');
  assert.ok(openPanel);
  assert.equal(openPanel._meta?.ui?.resourceUri, 'ui://matt-panel/app.html');
  assert.deepEqual(openPanel._meta?.['com.google.antigravity/ui']?.entrypoints, [
    { type: 'aux_pane', title: 'Matt Panel' },
    { type: 'global', title: 'Matt Panel' },
  ]);

  // {} with no .scratch in cwd and no recent workspaces enters empty guidance state.
  const emptyCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'open_panel', arguments: {} },
  });
  assert.equal(emptyCall.result.isError, false);
  assert.equal(emptyCall.result.structuredContent.status, 'empty');
  assert.equal(emptyCall.result.structuredContent.root, null);
  assert.equal(emptyCall.result.structuredContent.workspaceSource, 'empty');
  assert.equal(emptyCall.result.structuredContent.needsWorkspaceSelection, true);
  assert.match(emptyCall.result.content[0].text, /Matt Panel/);

  // Explicit invalid root returns isError: true and does not silently fall back.
  const invalidCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'open_panel', arguments: { root: 'relative/path/not-allowed' } },
  });
  assert.equal(invalidCall.result.isError, true);
  assert.equal(invalidCall.result.structuredContent.status, 'error');
  assert.equal(invalidCall.result.structuredContent.workspaceSource, 'invalid-explicit-root');
  assert.equal(invalidCall.result.structuredContent.root, null);
  assert.match(invalidCall.result.content[0].text, /绝对目录/);

  // Explicit valid root with .scratch returns compact summary without embedding full markdown bodies.
  const validCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'open_panel', arguments: { root: wsWithScratch } },
  });
  assert.equal(validCall.result.isError, false);
  assert.equal(validCall.result.structuredContent.status, 'ready');
  assert.equal(validCall.result.structuredContent.workspaceSource, 'explicit');
  assert.equal(validCall.result.structuredContent.scratchPresent, true);
  assert.equal(validCall.result.structuredContent.counts.parents, 1);
  assert.equal(validCall.result.structuredContent.counts.tickets, 1);
  assert.equal(validCall.result.structuredContent.needsWorkspaceSelection, false);
  assert.equal(JSON.stringify(validCall.result.structuredContent).includes('Task body for alpha'), false);

  // Explicit valid root without .scratch is also accepted cleanly (empty project).
  const emptyProjectCall = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'open_panel', arguments: { root: wsWithoutScratch } },
  });
  assert.equal(emptyProjectCall.result.isError, false);
  assert.equal(emptyProjectCall.result.structuredContent.status, 'ready');
  assert.equal(emptyProjectCall.result.structuredContent.scratchPresent, false);
  assert.equal(emptyProjectCall.result.structuredContent.workspaceSource, 'explicit');
});

test('startup workspace 3-level fallback enforces explicit/cwd -> newest accessible recent -> empty guidance', async (t) => {
  const cwdWithScratch = await createScratchWorkspace(t, 'cwd-feature');
  const cwdWithoutScratch = await createTempDir(t, 'matt-cwd-plain-');
  const recentAccessible = await createScratchWorkspace(t, 'recent-ok');
  const recentDeleted = await createTempDir(t, 'matt-recent-deleted-');
  const explicitWs = await createScratchWorkspace(t, 'explicit-ws');
  const dataDir = await createTempDir(t, 'matt-data-');

  await rm(recentDeleted, { recursive: true, force: true });
  await writeFile(
    path.join(dataDir, 'recent-workspaces.json'),
    `${JSON.stringify([recentDeleted, recentAccessible], null, 2)}\n`,
    'utf8',
  );

  // Level 1A vs 1B vs 2: cwd with .scratch beats recent; explicit root beats cwd.
  const sessionWithScratchCwd = createMcpSession({
    root: cwdWithScratch,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => sessionWithScratchCwd.dispose());

  const fromCwd = await sessionWithScratchCwd.dispatchMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'open_panel', arguments: {} },
  });
  assert.equal(fromCwd.result.isError, false);
  assert.equal(fromCwd.result.structuredContent.workspaceSource, 'cwd');
  assert.equal(fromCwd.result.structuredContent.root.toLowerCase(), cwdWithScratch.toLowerCase());

  const fromExplicit = await sessionWithScratchCwd.dispatchMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'open_panel', arguments: { root: explicitWs } },
  });
  assert.equal(fromExplicit.result.isError, false);
  assert.equal(fromExplicit.result.structuredContent.workspaceSource, 'explicit');
  assert.equal(fromExplicit.result.structuredContent.root.toLowerCase(), explicitWs.toLowerCase());

  // Reset recent-workspaces to [deleted, recentAccessible] and start with plain cwd (no .scratch):
  // Level 2 automatically skips deleted path and selects recentAccessible.
  await writeFile(
    path.join(dataDir, 'recent-workspaces.json'),
    `${JSON.stringify([recentDeleted, recentAccessible], null, 2)}\n`,
    'utf8',
  );
  const sessionPlainCwd = createMcpSession({
    root: cwdWithoutScratch,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => sessionPlainCwd.dispose());

  const fromRecent = await sessionPlainCwd.dispatchMessage({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'panel_get_session', arguments: { instanceId: 'view-recent' } },
  });
  assert.equal(fromRecent.result.isError, false);
  assert.equal(fromRecent.result.structuredContent.workspaceSource, 'recent');
  assert.equal(fromRecent.result.structuredContent.root.toLowerCase(), recentAccessible.toLowerCase());
  assert.equal(fromRecent.result.structuredContent.parents.length, 1);

  // Level 3: when all recent paths are inaccessible and cwd has no .scratch -> empty guidance state.
  await writeFile(
    path.join(dataDir, 'recent-workspaces.json'),
    `${JSON.stringify([recentDeleted], null, 2)}\n`,
    'utf8',
  );
  const fromEmpty = await sessionPlainCwd.dispatchMessage({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'panel_get_session', arguments: { instanceId: 'view-empty' } },
  });
  assert.equal(fromEmpty.result.isError, false);
  assert.equal(fromEmpty.result.structuredContent.root, null);
  assert.equal(fromEmpty.result.structuredContent.workspaceSource, 'empty');
  assert.equal(fromEmpty.result.structuredContent.needsWorkspaceSelection, true);
  assert.ok(fromEmpty.result.structuredContent.workspaceMessage);
});

test('two concurrent view instances stay completely isolated across select, refresh, list-directories, and read-object', async (t) => {
  const wsA = await createScratchWorkspace(t, 'project-a');
  const wsB = await createScratchWorkspace(t, 'project-b');
  const plainCwd = await createTempDir(t, 'matt-cwd-iso-');
  const dataDir = await createTempDir(t, 'matt-data-iso-');
  await mkdir(path.join(wsA, 'sub-a'));
  await mkdir(path.join(wsB, 'sub-b'));

  let currentTime = 1_000;
  const session = createMcpSession({
    root: plainCwd,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
    panelServiceOptions: {
      idleInstanceTtlMs: 5_000,
      idleSweepIntervalMs: 0,
      now: () => currentTime,
    },
  });
  t.after(() => session.dispose());

  // Concurrently mount aux_pane and global views on two different workspaces.
  const [initA, initB] = await Promise.all([
    session.dispatchMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'panel_get_session', arguments: { instanceId: 'aux-view', root: wsA } },
    }),
    session.dispatchMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'panel_get_session', arguments: { instanceId: 'global-view', root: wsB } },
    }),
  ]);
  assert.equal(initA.result.isError, false);
  assert.equal(initB.result.isError, false);
  assert.equal(initA.result.structuredContent.root.toLowerCase(), wsA.toLowerCase());
  assert.equal(initB.result.structuredContent.root.toLowerCase(), wsB.toLowerCase());

  // Mutate a ticket in wsA and refresh only aux-view; global-view remains bound to wsB.
  await writeFile(
    path.join(wsA, '.scratch', 'project-a', 'issues', '02-second-task.md'),
    '# 02: Second task in project-a\n\nType: task\nStatus: done\nBlocked by: —\n\nNew ticket body.\n',
    'utf8',
  );

  const [refreshA, refreshB, dirsA, dirsB] = await Promise.all([
    session.dispatchMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'panel_refresh', arguments: { instanceId: 'aux-view' } },
    }),
    session.dispatchMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'panel_refresh', arguments: { instanceId: 'global-view' } },
    }),
    session.dispatchMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'panel_list_directories', arguments: { instanceId: 'aux-view' } },
    }),
    session.dispatchMessage({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'panel_list_directories', arguments: { instanceId: 'global-view' } },
    }),
  ]);

  assert.equal(refreshA.result.structuredContent.tickets.length, 2);
  assert.equal(refreshB.result.structuredContent.tickets.length, 1);
  assert.ok(dirsA.result.structuredContent.entries.some((entry) => entry.name === 'sub-a'));
  assert.ok(dirsB.result.structuredContent.entries.some((entry) => entry.name === 'sub-b'));

  const ticketAId = refreshA.result.structuredContent.tickets[0].id;
  const ticketBId = refreshB.result.structuredContent.tickets[0].id;

  const [readA, readB, crossRead] = await Promise.all([
    session.dispatchMessage({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'panel_read_object', arguments: { instanceId: 'aux-view', id: ticketAId } },
    }),
    session.dispatchMessage({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'panel_read_object', arguments: { instanceId: 'global-view', id: ticketBId } },
    }),
    session.dispatchMessage({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'panel_read_object', arguments: { instanceId: 'aux-view', id: ticketBId } },
    }),
  ]);

  assert.equal(readA.result.isError, false);
  assert.match(readA.result.structuredContent.markdown, /Task body for project-a/);
  assert.equal(readB.result.isError, false);
  assert.match(readB.result.structuredContent.markdown, /Task body for project-b/);
  assert.equal(crossRead.result.isError, true);
  assert.equal(crossRead.result.structuredContent.status, 404);

  // Switch global-view via panel_select_root to wsA without disturbing aux-view.
  const switched = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'panel_select_root', arguments: { instanceId: 'global-view', root: wsA } },
  });
  assert.equal(switched.result.isError, false);
  assert.equal(switched.result.structuredContent.root.toLowerCase(), wsA.toLowerCase());
  assert.ok(Array.isArray(switched.result.structuredContent.recentWorkspaces));

  // Missing instanceId is rejected so views cannot share defaultInstance.
  const missingInstance = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'panel_refresh', arguments: {} },
  });
  assert.equal(missingInstance.result.isError, true);
  assert.equal(missingInstance.result.structuredContent.status, 400);

  // Advance clock past idle TTL so INSTANCE_EXPIRED is surfaced structurally.
  currentTime += 10_000;
  const expired = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: { name: 'panel_refresh', arguments: { instanceId: 'aux-view' } },
  });
  assert.equal(expired.result.isError, true);
  assert.equal(expired.result.structuredContent.status, 409);
  assert.equal(expired.result.structuredContent.code, 'INSTANCE_EXPIRED');
});

test('CLI arg parser and stdio server support plugin UI mode cleanly', async (t) => {
  assert.deepEqual(parseMcpServerArgs([]), {
    enableUi: false,
    pluginUi: false,
    dataDirectory: undefined,
    appHtmlPath: undefined,
    root: undefined,
  });
  assert.deepEqual(
    parseMcpServerArgs(['--ui', '--data-dir=C:\\tmp\\data', '--app-html', 'C:\\tmp\\app.html', '--root=C:\\tmp\\ws']),
    {
      enableUi: true,
      pluginUi: false,
      dataDirectory: 'C:\\tmp\\data',
      appHtmlPath: 'C:\\tmp\\app.html',
      root: 'C:\\tmp\\ws',
    },
  );
  assert.deepEqual(parseMcpServerArgs(['--plugin-ui']), {
    enableUi: true,
    pluginUi: true,
    dataDirectory: undefined,
    appHtmlPath: undefined,
    root: undefined,
  }, '--plugin-ui 必须与普通 --ui 可区分，才能只对插件入口猜宿主默认目录');
  assert.throws(() => parseMcpServerArgs(['--data-dir=   ']), /--data-dir=/);
  assert.equal(parseMcpServerArgs(['--codex-plugin', '--data-dir', '']).dataDirectory, undefined);
  assert.equal(parseMcpServerArgs(['--codex-plugin', '--data-dir=']).dataDirectory, undefined);
  assert.throws(() => parseMcpServerArgs(['--unknown-flag']), /未知参数/);

  const root = await createScratchWorkspace(t, 'stdio-ui');
  const dataDir = await createTempDir(t, 'matt-stdio-data-');
  const input = new PassThrough();
  const output = new PassThrough();
  const errorOutput = new PassThrough();
  let stdout = '';
  let stderr = '';
  output.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
  errorOutput.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

  const running = startStdioServer({
    input,
    output,
    errorOutput,
    root,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  input.end([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
    { jsonrpc: '2.0', id: 2, method: 'resources/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'open_panel', arguments: {} } },
  ].map((msg) => JSON.stringify(msg)).join('\n') + '\n');
  await running;

  const responses = stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  assert.deepEqual(responses[0].result.capabilities, { tools: {}, resources: {} });
  assert.equal(responses[1].result.resources[0].uri, 'ui://matt-panel/app.html');
  assert.equal(responses[2].result.isError, false);
  assert.equal(responses[2].result.structuredContent.workspaceSource, 'cwd');
  assert.equal(stderr, '');
});

test('only plugin UI sessions fall back to the host-default skill directory; plain --ui stays unknown', async (t) => {
  const root = await createScratchWorkspace(t, 'skill-host-probe');
  const dataDir = await createTempDir(t, 'matt-skill-host-data-');
  let rpcId = 1;
  const listSkills = async (sessionOptions) => {
    const session = createMcpSession({ root, dataDirectory: dataDir, env: {}, ...sessionOptions });
    t.after(() => session.dispose());
    const response = await session.dispatchMessage({
      jsonrpc: '2.0',
      id: rpcId++,
      method: 'tools/call',
      params: { name: 'panel_list_skills', arguments: {} },
    });
    assert.equal(response.result.isError, false);
    return response.result.structuredContent;
  };

  const plainUi = await listSkills({ enableUi: true });
  assert.deepEqual(
    plainUi.environment,
    { skillsDirectory: null, provenance: 'unknown', installed: null },
    '普通 --ui 宿主不猜技能目录',
  );
  assert.equal(plainUi.skills.length, 27, '未知环境不影响技能行照常返回');

  const pluginUi = await listSkills({ enableUi: true, pluginUi: true });
  assert.equal(pluginUi.environment.provenance, 'host-default');
  assert.equal(
    path.resolve(pluginUi.environment.skillsDirectory),
    path.join(os.homedir(), '.gemini', 'config', 'skills'),
    '只有插件入口采用宿主默认目录',
  );
  assert.equal(pluginUi.skills.length, 27);

  const overrideDirectory = await createTempDir(t, 'matt-skill-host-explicit-');
  const overridden = await listSkills({
    enableUi: true,
    pluginUi: true,
    env: { [SKILLS_DIRECTORY_ENV_VAR]: overrideDirectory },
  });
  assert.equal(overridden.environment.provenance, 'explicit', '显式环境变量压过宿主默认目录');
  assert.equal(path.resolve(overridden.environment.skillsDirectory), path.resolve(overrideDirectory));
  assert.equal(overridden.environment.installed.implement, false);
});

test('app-only MCP tools match HTTP API semantics across search, handoff, prompt templates, skills, recent workspaces, and open workspace', async (t) => {
  const wsA = await createTempDir(t, 'matt-parity-a-');
  const wsB = await createTempDir(t, 'matt-parity-b-');
  const plainCwd = await createTempDir(t, 'matt-parity-cwd-');
  const mcpDataDir = await createTempDir(t, 'matt-parity-mcp-data-');
  const httpDataDir = await createTempDir(t, 'matt-parity-http-data-');
  const skillProbeDirectory = await createTempDir(t, 'matt-parity-skill-probe-');
  await mkdir(path.join(skillProbeDirectory, 'to-tickets'), { recursive: true });

  await mkdir(path.join(wsA, '.scratch', 'alpha', 'issues'), { recursive: true });
  await writeFile(
    path.join(wsA, '.scratch', 'alpha', 'spec.md'),
    '# Alpha 规格\n\nStatus: open\n\n规格包含统一检索词一次。\n',
    'utf8',
  );
  await writeFile(
    path.join(wsA, '.scratch', 'alpha', 'issues', '01-first.md'),
    '# 01: First\n\nType: task\nStatus: ready-for-agent\n\n统一检索词一次，统一检索词两次。\n',
    'utf8',
  );
  await writeFile(
    path.join(wsA, '.scratch', 'alpha', 'issues', '02-oversized.md'),
    `# 02: Oversized\n\nType: task\nStatus: ready-for-agent\n\n${'统一检索词'.repeat(400_000)}`,
    'utf8',
  );
  // Virtual parent candidate (research ticket without map.md) should not inflate unreadable count.
  await writeFile(
    path.join(wsA, '.scratch', 'alpha', 'issues', '03-virtual-orphan.md'),
    '# 03: Orphan\n\nType: research\nStatus: ready-for-agent\n\n只有别的内容。\n',
    'utf8',
  );

  await mkdir(path.join(wsB, '.scratch', 'beta', 'issues'), { recursive: true });
  await writeFile(
    path.join(wsB, '.scratch', 'beta', 'spec.md'),
    '# Beta 规格\n\nStatus: open\n\n新工作区独有词。\n',
    'utf8',
  );
  await writeFile(
    path.join(wsB, '.scratch', 'beta', 'issues', '01-beta.md'),
    '# 01: Beta task\n\nType: task\nStatus: open\n\n新工作区独有词二次。\n',
    'utf8',
  );

  const mcpOpenedDirs = [];
  const httpOpenedDirs = [];
  const session = createMcpSession({
    root: plainCwd,
    dataDirectory: mcpDataDir,
    enableUi: true,
    env: {},
    panelServiceOptions: {
      openDirectory: async (dir) => { mcpOpenedDirs.push(dir); },
      skillProbeDirectory,
    },
  });
  t.after(() => session.dispose());

  const httpServer = await createPanelServer({
    sessionWorkingDirectory: plainCwd,
    dataDirectory: httpDataDir,
    env: {},
    skillProbeDirectory,
    openDirectory: async (dir) => { httpOpenedDirs.push(dir); },
  });
  t.after(() => httpServer.close());

  const origin = new URL(httpServer.url).origin;
  const httpGet = async (endpoint) => {
    const res = await fetch(`${origin}${endpoint}`);
    return { status: res.status, body: await res.json() };
  };
  const httpPost = async (endpoint, body = {}, extraHeaders = {}) => {
    const res = await fetch(`${origin}${endpoint}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...extraHeaders },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  let rpcId = 1;
  const callTool = async (name, args = {}) => {
    const res = await session.dispatchMessage({
      jsonrpc: '2.0',
      id: rpcId++,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    assert.equal(res.error, undefined, `${name} should not return JSON-RPC error`);
    return res.result;
  };

  // Mount wsA on both MCP view instance and HTTP server.
  const mcpSelectedA = await callTool('panel_select_root', { instanceId: 'view-1', root: wsA });
  const httpSelectedA = await httpPost('/api/select-root', { root: wsA });
  assert.equal(mcpSelectedA.isError, false);
  assert.equal(httpSelectedA.status, 200);

  const firstTicket = mcpSelectedA.structuredContent.tickets.find((item) => item.ticketNumber === '01');
  const specObj = mcpSelectedA.structuredContent.parents.find((item) => item.kind === 'spec');
  assert.ok(firstTicket && specObj);

  // 1) Body search parity (whole library, scoped ids, unreadable count, no body text leaked, invalid input).
  const mcpSearchAll = await callTool('panel_search', { instanceId: 'view-1', text: '统一检索词' });
  const httpSearchAll = await httpPost('/api/search', { text: '统一检索词' });
  assert.equal(mcpSearchAll.isError, false);
  assert.deepEqual(mcpSearchAll.structuredContent, httpSearchAll.body);
  assert.equal(mcpSearchAll.structuredContent.hits[specObj.id], 1);
  assert.equal(mcpSearchAll.structuredContent.hits[firstTicket.id], 2);
  assert.equal(mcpSearchAll.structuredContent.totalHits, 3);
  assert.equal(mcpSearchAll.structuredContent.unreadable, 1);
  assert.doesNotMatch(JSON.stringify(mcpSearchAll), /统一检索词一次|markdown|snippet|offset|excerpt/i);

  const mcpSearchScoped = await callTool('panel_search', {
    instanceId: 'view-1',
    text: '统一检索词',
    ids: [firstTicket.id],
  });
  const httpSearchScoped = await httpPost('/api/search', { text: '统一检索词', ids: [firstTicket.id] });
  assert.equal(mcpSearchScoped.isError, false);
  assert.deepEqual(mcpSearchScoped.structuredContent, httpSearchScoped.body);
  assert.deepEqual(mcpSearchScoped.structuredContent.hits, { [firstTicket.id]: 2 });

  const mcpBadSearch = await callTool('panel_search', { instanceId: 'view-1', text: 42 });
  assert.equal(mcpBadSearch.isError, true);
  assert.equal(mcpBadSearch.structuredContent.status, 400);

  // 2) Latest handoff parity (absent -> present with newest selection).
  const mcpNoHandoff = await callTool('panel_get_handoff', { instanceId: 'view-1' });
  const httpNoHandoff = await httpPost('/api/handoff', {});
  assert.equal(mcpNoHandoff.isError, false);
  assert.deepEqual(mcpNoHandoff.structuredContent, httpNoHandoff.body);
  assert.equal(mcpNoHandoff.structuredContent.path, null);

  await mkdir(path.join(wsA, '.scratch', 'handoff'), { recursive: true });
  await writeFile(path.join(wsA, '.scratch', 'handoff', '20261201-090000-001-older.md'), '# Older\n', 'utf8');
  await writeFile(path.join(wsA, '.scratch', 'handoff', '20261202-100000-002-newer.md'), '# Newer\n', 'utf8');

  const mcpHandoff = await callTool('panel_get_handoff', { instanceId: 'view-1' });
  const httpHandoff = await httpPost('/api/handoff', {});
  assert.equal(mcpHandoff.isError, false);
  assert.deepEqual(mcpHandoff.structuredContent, httpHandoff.body);
  assert.equal(mcpHandoff.structuredContent.file, '20261202-100000-002-newer.md');

  // 3) Open workspace directory parity.
  const mcpOpenWs = await callTool('panel_open_workspace', { instanceId: 'view-1' });
  const httpOpenWs = await httpPost('/api/open-workspace', {});
  assert.equal(mcpOpenWs.isError, false);
  assert.deepEqual(mcpOpenWs.structuredContent, httpOpenWs.body);
  assert.deepEqual(mcpOpenedDirs, httpOpenedDirs);

  // 4) Switching root clears previous body cache so stale keywords do not leak across workspaces.
  const mcpSelectedB = await callTool('panel_select_root', { instanceId: 'view-1', root: wsB });
  assert.equal(mcpSelectedB.isError, false);
  const oldKeywordAfterSwitch = await callTool('panel_search', { instanceId: 'view-1', text: '统一检索词' });
  assert.equal(oldKeywordAfterSwitch.isError, false);
  assert.deepEqual(oldKeywordAfterSwitch.structuredContent, { hits: {}, totalHits: 0, unreadable: 0 });
  const newKeywordAfterSwitch = await callTool('panel_search', { instanceId: 'view-1', text: '新工作区独有词' });
  assert.equal(newKeywordAfterSwitch.isError, false);
  assert.equal(newKeywordAfterSwitch.structuredContent.totalHits, 2);
  assert.equal(newKeywordAfterSwitch.structuredContent.unreadable, 0);

  // 5) Prompt templates config, list, preview, validation error, and save parity.
  const mcpTplConfig = await callTool('panel_get_prompt_template_config');
  const httpTplConfig = await httpGet('/api/prompt-template-config');
  assert.equal(mcpTplConfig.isError, false);
  assert.deepEqual(mcpTplConfig.structuredContent, httpTplConfig.body);

  const mcpTemplates = await callTool('panel_get_prompt_templates');
  const httpTemplates = await httpGet('/api/prompt-templates');
  assert.equal(mcpTemplates.isError, false);
  assert.equal(mcpTemplates.structuredContent.templateSetVersion, httpTemplates.body.templateSetVersion);
  assert.deepEqual(mcpTemplates.structuredContent.items, httpTemplates.body.items);
  assert.equal(mcpTemplates.structuredContent.fileName, httpTemplates.body.fileName);
  assert.equal(mcpTemplates.structuredContent.filePath, path.resolve(mcpDataDir, PROMPT_CONFIGURATION_FILENAME));

  const targetItem = mcpTemplates.structuredContent.items.find((item) => item.id === 'newWayfinder');
  assert.ok(targetItem);
  const customDraft = `${targetItem.text}\nMCP 全量对齐自定义内容`;

  const mcpPreview = await callTool('panel_preview_prompt_template', { id: targetItem.id, text: customDraft });
  const httpPreview = await httpPost('/api/prompt-templates/preview', { id: targetItem.id, text: customDraft });
  assert.equal(mcpPreview.isError, false);
  assert.deepEqual(mcpPreview.structuredContent, httpPreview.body);
  assert.match(mcpPreview.structuredContent.text, /MCP 全量对齐自定义内容/);

  const mcpInvalidPreview = await callTool('panel_preview_prompt_template', {
    id: targetItem.id,
    text: '缺少必需占位符的无效草稿',
  });
  const httpInvalidPreview = await httpPost('/api/prompt-templates/preview', {
    id: targetItem.id,
    text: '缺少必需占位符的无效草稿',
  });
  assert.equal(mcpInvalidPreview.isError, true);
  assert.equal(mcpInvalidPreview.structuredContent.status, httpInvalidPreview.status);
  assert.equal(mcpInvalidPreview.structuredContent.error, httpInvalidPreview.body.error);

  const mcpSaved = await callTool('panel_save_prompt_template', { id: targetItem.id, text: customDraft });
  const httpSaved = await httpPost('/api/prompt-templates/save', { id: targetItem.id, text: customDraft });
  assert.equal(mcpSaved.isError, false);
  assert.deepEqual(mcpSaved.structuredContent, httpSaved.body);
  const reloadedConfig = await callTool('panel_get_prompt_template_config');
  assert.equal(reloadedConfig.structuredContent.config.overrides[targetItem.id], customDraft);

  // 6) Read-only skills catalog & bilingual detail parity (zh, en, and error cases).
  const mcpSkills = await callTool('panel_list_skills');
  const httpSkills = await httpGet('/api/skills');
  assert.equal(mcpSkills.isError, false);
  assert.deepEqual(mcpSkills.structuredContent, httpSkills.body);
  assert.ok(mcpSkills.structuredContent.skills.length > 0);
  assert.equal(mcpSkills.structuredContent.environment.provenance, 'explicit');
  assert.equal(
    path.resolve(mcpSkills.structuredContent.environment.skillsDirectory),
    path.resolve(skillProbeDirectory),
    'MCP 与 HTTP 返回同一个已解析的探测目录',
  );
  assert.equal(mcpSkills.structuredContent.environment.installed['to-tickets'], true);
  assert.equal(mcpSkills.structuredContent.environment.installed.implement, false);
  assert.equal(
    'find-skills' in mcpSkills.structuredContent.environment.installed,
    false,
    '不把本机其他第三方技能写进结果',
  );
  for (const skill of mcpSkills.structuredContent.skills) {
    assert.deepEqual(
      Object.keys(skill).sort(),
      ['command', 'invocation', 'name', 'summary'],
      `${skill.name} 行内仍只有四个键`,
    );
  }

  const sampleSkillName = mcpSkills.structuredContent.skills[0].name;
  for (const lang of ['zh', 'en']) {
    const mcpDetail = await callTool('panel_get_skill_detail', { name: sampleSkillName, lang });
    const httpDetail = await httpGet(`/api/skills/${encodeURIComponent(sampleSkillName)}/${lang}`);
    assert.equal(mcpDetail.isError, false, lang);
    assert.deepEqual(mcpDetail.structuredContent, httpDetail.body, lang);
  }
  const mcpMissingSkill = await callTool('panel_get_skill_detail', { name: 'non-existent-skill', lang: 'zh' });
  const httpMissingSkill = await httpGet('/api/skills/non-existent-skill/zh');
  assert.equal(mcpMissingSkill.isError, true);
  assert.equal(mcpMissingSkill.structuredContent.status, httpMissingSkill.status);

  // 7) Recent workspaces list & remove parity.
  await httpPost('/api/select-root', { root: wsB });
  // MCP 与 HTTP 各用独立数据目录/服务；为 HTTP 侧登记与 MCP view-1 同步的发起视图实例上下文。
  await httpPost('/api/select-root', { root: wsA }, { 'X-Panel-Instance': 'view-1' });
  await httpPost('/api/select-root', { root: wsB }, { 'X-Panel-Instance': 'view-1' });
  const mcpRecent = await callTool('panel_list_recent_workspaces');
  const httpRecent = await httpGet('/api/recent-workspaces');
  assert.equal(mcpRecent.isError, false);
  assert.deepEqual(mcpRecent.structuredContent, httpRecent.body);
  assert.equal(mcpRecent.structuredContent.workspaces.length, 2);

  const mcpRemoved = await callTool('panel_remove_recent_workspace', { instanceId: 'view-1', root: wsA });
  const httpRemoved = await httpPost('/api/recent-workspaces/remove', { root: wsA }, { 'X-Panel-Instance': 'view-1' });
  assert.equal(mcpRemoved.isError, false);
  assert.deepEqual(mcpRemoved.structuredContent, httpRemoved.body);
  assert.equal(mcpRemoved.structuredContent.workspaces.some((item) => item.toLowerCase() === wsA.toLowerCase()), false);

  const mcpBadRemove = await callTool('panel_remove_recent_workspace', { instanceId: 'view-1', root: '   ' });
  assert.equal(mcpBadRemove.isError, true);
  assert.equal(mcpBadRemove.structuredContent.status, 400);
});

test('panel_remove_recent_workspace requires the view instanceId and keeps the view current project in order until it switches', async (t) => {
  const wsA = await createScratchWorkspace(t, 'remove-a');
  const wsB = await createScratchWorkspace(t, 'remove-b');
  const dataDir = await createTempDir(t, 'matt-mcp-remove-data-');
  const session = createMcpSession({ root: wsA, dataDirectory: dataDir, enableUi: true, env: {} });
  t.after(() => session.dispose());

  let rpcId = 1;
  const call = async (name, args = {}) => {
    const res = await session.dispatchMessage({
      jsonrpc: '2.0',
      id: rpcId++,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    assert.equal(res.error, undefined, `${name} should not return a JSON-RPC error`);
    return res.result;
  };

  const listed = await session.dispatchMessage({ jsonrpc: '2.0', id: rpcId++, method: 'tools/list' });
  const removeTool = listed.result.tools.find((tool) => tool.name === 'panel_remove_recent_workspace');
  assert.ok(removeTool.inputSchema.required.includes('instanceId'), '移除工具必须显式要求 instanceId');
  assert.ok(removeTool.inputSchema.required.includes('root'));
  assert.deepEqual(removeTool._meta, { ui: { visibility: ['app'] } });

  const selectedA = await call('panel_select_root', { instanceId: 'view-remove', root: wsA });
  assert.equal(selectedA.isError, false);
  const selectedB = await call('panel_select_root', { instanceId: 'view-remove', root: wsB });
  assert.equal(selectedB.isError, false);
  assert.deepEqual(selectedB.structuredContent.recentWorkspaces, [wsB, wsA]);
  assert.deepEqual(selectedB.structuredContent.projectOrder, [wsB, wsA]);

  // 缺少实例标识：400，历史与顺序都不变。
  const missingInstance = await call('panel_remove_recent_workspace', { root: wsA });
  assert.equal(missingInstance.isError, true);
  assert.equal(missingInstance.structuredContent.status, 400);
  const afterMissing = await call('panel_list_recent_workspaces');
  assert.deepEqual(afterMissing.structuredContent.workspaces, [wsB, wsA]);
  assert.deepEqual(JSON.parse(await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8')), [wsB, wsA]);

  // 非当前项（该视图当前 B）：立即离开历史与顺序。
  const removedA = await call('panel_remove_recent_workspace', { instanceId: 'view-remove', root: wsA });
  assert.equal(removedA.isError, false);
  assert.deepEqual(removedA.structuredContent.workspaces, [wsB]);
  assert.deepEqual(removedA.structuredContent.projectOrder, [wsB]);

  // 当前项 B：历史删掉，但该视图的候选/顺序原位保留（标签保留、× 消失）。
  const removedCurrent = await call('panel_remove_recent_workspace', { instanceId: 'view-remove', root: wsB });
  assert.equal(removedCurrent.isError, false);
  assert.deepEqual(removedCurrent.structuredContent.workspaces, []);
  assert.deepEqual(removedCurrent.structuredContent.projectOrder, [wsB]);
  const whileCurrent = await call('panel_get_session', { instanceId: 'view-remove' });
  assert.equal(whileCurrent.structuredContent.root, wsB);
  assert.deepEqual(whileCurrent.structuredContent.recentWorkspaces, []);
  assert.deepEqual(whileCurrent.structuredContent.projectOrder, [wsB]);

  // 手动切走后旧当前才离开顺序；再选回 A 按新项排第一。
  const switched = await call('panel_select_root', { instanceId: 'view-remove', root: wsA });
  assert.equal(switched.isError, false);
  assert.deepEqual(switched.structuredContent.recentWorkspaces, [wsA]);
  assert.deepEqual(switched.structuredContent.projectOrder, [wsA]);
  assert.deepEqual(JSON.parse(await readFile(path.join(dataDir, PROJECT_ORDER_FILENAME), 'utf8')), [wsA]);
});

test('MCP write tools write strictly to configured dataDirectory or MATT_PANEL_DATA_DIR and never pollute workspace or read-only installDir', async (t) => {
  const wsA = await createScratchWorkspace(t, 'persist-a');
  const wsB = await createScratchWorkspace(t, 'persist-b');
  const installDir = await createTempDir(t, 'matt-ro-install-');
  const configuredDataDir = path.join(await createTempDir(t, 'matt-cfg-data-'), 'plugin data');
  const envOverrideDir = path.join(await createTempDir(t, 'matt-env-data-'), 'shared data');

  const defaultsJson = await readFile(path.join(extensionDirectory, PROMPT_DEFAULTS_FILENAME), 'utf8');
  await writeFile(path.join(installDir, PROMPT_DEFAULTS_FILENAME), defaultsJson, 'utf8');

  const runWriteSequence = async ({ dataDirectory, env, customLine }) => {
    const session = createMcpSession({
      root: installDir,
      dataDirectory,
      codexPlugin: true,
      enableUi: true,
      env,
      panelServiceOptions: { promptDefaultsDirectory: installDir },
    });
    t.after(() => session.dispose());

    let id = 1;
    const call = async (name, args = {}, peer = session) => {
      const response = await peer.dispatchMessage({
        jsonrpc: '2.0',
        id: id++,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      assert.equal(response.result.isError, false, `${name} failed: ${JSON.stringify(response)}`);
      return response.result.structuredContent;
    };

    await call('panel_select_root', { instanceId: 'v1', root: wsA });
    await call('panel_select_root', { instanceId: 'v1', root: wsB });
    const order = await call('panel_save_project_order', { instanceId: 'v1', projectOrder: [wsA, wsB] });
    const switched = await call('panel_select_root', { instanceId: 'v1', root: wsA });
    assert.deepEqual(switched.projectOrder, order.projectOrder);
    const tpl = await call('panel_get_prompt_templates');
    const target = tpl.items.find((item) => item.id === 'setupRun');
    await call('panel_save_prompt_template', { id: target.id, text: `${target.text}\n${customLine}` });
    await call('panel_save_ui_preferences', { theme: 'dark', baseFontSize: 16 });
    const restoredData = env[DATA_DIRECTORY_ENV_VAR] ?? dataDirectory;
    const otherHost = createMcpSession({ root: wsA, dataDirectory: restoredData, enableUi: true, env: {} });
    t.after(() => otherHost.dispose());
    const reloaded = createMcpSession({ codexPlugin: true, dataDirectory, enableUi: true, env });
    t.after(() => reloaded.dispose());
    for (const peer of [otherHost, reloaded]) {
      const view = await call('panel_get_session', { instanceId: 'reopened' }, peer);
      assert.equal(view.root.toLowerCase(), wsA.toLowerCase());
      assert.deepEqual(view.projectOrder, order.projectOrder);
      assert.deepEqual(view.recentWorkspaces, switched.recentWorkspaces);
      const prefs = await call('panel_get_ui_preferences', {}, peer);
      assert.equal(prefs.theme, 'dark');
      assert.equal(prefs.baseFontSize, 16);
      const templates = await call('panel_get_prompt_templates', {}, peer);
      assert.ok(templates.items.find((item) => item.id === target.id).text.includes(customLine));
    }
    return { tplFilePath: tpl.filePath };
  };

  // Case 1: explicit plugin dataDirectory (no env override).
  const resCfg = await runWriteSequence({
    dataDirectory: configuredDataDir,
    env: {},
    customLine: '写入插件数据目录',
  });
  assert.equal(resCfg.tplFilePath, path.resolve(configuredDataDir, PROMPT_CONFIGURATION_FILENAME));

  for (const filename of [PROMPT_CONFIGURATION_FILENAME, RECENT_WORKSPACES_FILENAME, UI_PREFERENCES_FILENAME, PROJECT_ORDER_FILENAME]) {
    assert.equal(await fileExists(path.join(configuredDataDir, filename)), true, `expected ${filename} in dataDirectory`);
    assert.equal(await fileExists(path.join(wsA, filename)), false, `must not write ${filename} to wsA`);
    assert.equal(await fileExists(path.join(wsB, filename)), false, `must not write ${filename} to wsB`);
    assert.equal(await fileExists(path.join(installDir, filename)), false, `must not write ${filename} to installDir`);
  }

  // Case 2: MATT_PANEL_DATA_DIR overrides dataDirectory cleanly.
  const resEnv = await runWriteSequence({
    dataDirectory: configuredDataDir,
    env: { [DATA_DIRECTORY_ENV_VAR]: envOverrideDir },
    customLine: '写入环境变量覆盖目录',
  });
  assert.equal(resEnv.tplFilePath, path.resolve(envOverrideDir, PROMPT_CONFIGURATION_FILENAME));

  for (const filename of [PROMPT_CONFIGURATION_FILENAME, RECENT_WORKSPACES_FILENAME, UI_PREFERENCES_FILENAME, PROJECT_ORDER_FILENAME]) {
    assert.equal(await fileExists(path.join(envOverrideDir, filename)), true, `expected ${filename} in envOverrideDir`);
    assert.equal(await fileExists(path.join(wsA, filename)), false, `must not write ${filename} to wsA`);
    assert.equal(await fileExists(path.join(wsB, filename)), false, `must not write ${filename} to wsB`);
    assert.equal(await fileExists(path.join(installDir, filename)), false, `must not write ${filename} to installDir`);
  }

  // Verify the two directories remained completely isolated.
  const cfgTemplates = JSON.parse(await readFile(path.join(configuredDataDir, PROMPT_CONFIGURATION_FILENAME), 'utf8'));
  const envTemplates = JSON.parse(await readFile(path.join(envOverrideDir, PROMPT_CONFIGURATION_FILENAME), 'utf8'));
  assert.match(cfgTemplates.overrides.setupRun, /写入插件数据目录/);
  assert.doesNotMatch(cfgTemplates.overrides.setupRun, /写入环境变量覆盖目录/);
  assert.match(envTemplates.overrides.setupRun, /写入环境变量覆盖目录/);
});

test('Codex missing data directory fails the panel lazily while explicit-root ticket tools keep working', async (t) => {
  const root = await createScratchWorkspace(t, 'codex-no-data');
  const session = createMcpSession({ codexPlugin: true, enableUi: true, env: {} });
  t.after(() => session.dispose());
  const call = async (name, args) => (await session.dispatchMessage({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
  })).result;
  const panel = await call('panel_get_session', { instanceId: 'data-error' });
  assert.equal(panel.isError, true);
  assert.match(panel.structuredContent.error, /MATT_PANEL_DATA_DIR.*--data-dir/);
  assert.equal((await call('issue_list', { root })).isError, false);
});

test('app-only clipboard, file URI resolution, and UI preferences tools enforce contracts and persist across restarts', async (t) => {
  const ws = await createScratchWorkspace(t, 'native-ops');
  await writeFile(
    path.join(ws, '.scratch', 'native-ops', 'issues', '02-中文 文件.md'),
    '# 02: 中文文件名\n\nType: task\nStatus: ready-for-agent\n\n正文。\n',
    'utf8',
  );
  await writeFile(
    path.join(ws, '.scratch', 'native-ops', 'issues', '03-virtual-orphan.md'),
    '# 03: 虚拟父级子票\n\nType: research\nStatus: ready-for-agent\n\n孤立研究票。\n',
    'utf8',
  );
  const dataDir = await createTempDir(t, 'matt-native-data-');
  const clipboardWrites = [];
  let shouldFailClipboard = false;

  const session1 = createMcpSession({
    root: ws,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
    panelServiceOptions: {
      writeClipboard: async (text) => {
        if (shouldFailClipboard) throw new Error('clipboard backend unavailable');
        clipboardWrites.push(text);
      },
    },
  });
  t.after(() => session1.dispose());

  let rpcId = 1;
  const callOn = async (session, name, args = {}) => {
    const res = await session.dispatchMessage({
      jsonrpc: '2.0',
      id: rpcId++,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    assert.equal(res.error, undefined);
    return res.result;
  };

  // 1) System clipboard fallback tool: UTF-8 success, invalid type, and backend error propagation.
  const multiLinePrompt = '/implement\n.scratch/native-ops/issues/02-中文 文件.md\n含中文与引号 "test"';
  const clipOk = await callOn(session1, 'panel_write_clipboard', { text: multiLinePrompt });
  assert.equal(clipOk.isError, false);
  assert.equal(clipOk.structuredContent.copied, true);
  assert.equal(clipOk.structuredContent.bytes, Buffer.byteLength(multiLinePrompt, 'utf8'));
  assert.deepEqual(clipboardWrites, [multiLinePrompt]);

  const clipBad = await callOn(session1, 'panel_write_clipboard', { text: 42 });
  assert.equal(clipBad.isError, true);
  assert.equal(clipBad.structuredContent.status, 400);

  shouldFailClipboard = true;
  const clipErr = await callOn(session1, 'panel_write_clipboard', { text: 'boom' });
  assert.equal(clipErr.isError, true);
  assert.match(clipErr.structuredContent.error, /clipboard backend unavailable/);

  // 2) Safe file URI resolution: encodes Chinese & spaces into valid file:// URI, blocks virtual parents & unknown ids.
  const snap = await callOn(session1, 'panel_select_root', { instanceId: 'v-file', root: ws });
  const zhTicket = snap.structuredContent.tickets.find((item) => item.ticketNumber === '02');
  const virtualParent = snap.structuredContent.parents.find((item) => item.virtual);
  assert.ok(zhTicket && virtualParent);

  const resolved = await callOn(session1, 'panel_resolve_file', { instanceId: 'v-file', id: zhTicket.id });
  assert.equal(resolved.isError, false);
  assert.equal(resolved.structuredContent.relativePath, '.scratch/native-ops/issues/02-中文 文件.md');
  assert.ok(resolved.structuredContent.uri.startsWith('file:///'));
  assert.equal(resolved.structuredContent.uri.includes(' '), false, 'URI 必须对空格进行百分号编码');
  assert.equal(decodeURIComponent(resolved.structuredContent.uri).endsWith('/02-中文 文件.md'), true);

  const virtualRes = await callOn(session1, 'panel_resolve_file', { instanceId: 'v-file', id: virtualParent.id });
  assert.equal(virtualRes.isError, true);
  assert.equal(virtualRes.structuredContent.status, 409);

  const missingRes = await callOn(session1, 'panel_resolve_file', { instanceId: 'v-file', id: 'ticket:nonexistent' });
  assert.equal(missingRes.isError, true);
  assert.equal(missingRes.structuredContent.status, 404);

  // 3) UI preferences read/write & persistence across a brand-new server session.
  const defaults = await callOn(session1, 'panel_get_ui_preferences');
  assert.equal(defaults.isError, false);
  assert.deepEqual(defaults.structuredContent, {
    theme: 'system',
    baseFontSize: 14,
    cardTitleFontSize: 13,
    cardLabelFontSize: 10,
  });

  const saved = await callOn(session1, 'panel_save_ui_preferences', {
    theme: 'dark',
    baseFontSize: 17,
    cardTitleFontSize: 15,
    cardLabelFontSize: 12,
  });
  assert.equal(saved.isError, false);
  assert.deepEqual(saved.structuredContent, {
    theme: 'dark',
    baseFontSize: 17,
    cardTitleFontSize: 15,
    cardLabelFontSize: 12,
  });

  const invalidPref = await callOn(session1, 'panel_save_ui_preferences', { baseFontSize: 99 });
  assert.equal(invalidPref.isError, true);
  assert.equal(invalidPref.structuredContent.status, 400);

  const session2 = createMcpSession({
    root: ws,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => session2.dispose());

  const restored = await callOn(session2, 'panel_get_ui_preferences');
  assert.equal(restored.isError, false);
  assert.deepEqual(restored.structuredContent, {
    theme: 'dark',
    baseFontSize: 17,
    cardTitleFontSize: 15,
    cardLabelFontSize: 12,
  });
});

test('MCP App session, selection and open_panel responses carry projectOrder and recentWorkspaces without changing the model-visible tool list', async (t) => {
  const wsA = await createScratchWorkspace(t, 'order-mcp-a');
  const wsB = await createScratchWorkspace(t, 'order-mcp-b');
  const dataDir = await createTempDir(t, 'matt-order-mcp-data-');
  const session = createMcpSession({ root: wsA, dataDirectory: dataDir, enableUi: true, env: {} });
  t.after(() => session.dispose());
  await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {} },
  });
  const call = async (name, args = {}) => (await session.dispatchMessage({
    jsonrpc: '2.0',
    id: Math.floor(Math.random() * 1e9),
    method: 'tools/call',
    params: { name, arguments: args },
  })).result;
  const lowered = (list) => list.map((root) => root.toLowerCase());

  const initial = await call('panel_get_session', { instanceId: 'view-order' });
  assert.equal(initial.isError, false);
  assert.deepEqual(lowered(initial.structuredContent.projectOrder), [wsA.toLowerCase()]);
  assert.deepEqual(lowered(initial.structuredContent.recentWorkspaces), [wsA.toLowerCase()], '自动发现的当前项目已落盘进最近历史');

  const selectedB = await call('panel_select_root', { instanceId: 'view-order', root: wsB });
  assert.equal(selectedB.isError, false);
  assert.deepEqual(lowered(selectedB.structuredContent.projectOrder), [wsB.toLowerCase(), wsA.toLowerCase()], '新项目排第一、旧项保持相对顺序');
  assert.deepEqual(lowered(selectedB.structuredContent.recentWorkspaces), [wsB.toLowerCase(), wsA.toLowerCase()]);

  const clickExisting = await call('panel_select_root', { instanceId: 'view-order', root: wsA });
  assert.equal(clickExisting.isError, false);
  assert.deepEqual(lowered(clickExisting.structuredContent.recentWorkspaces), [wsA.toLowerCase(), wsB.toLowerCase()]);
  assert.deepEqual(lowered(clickExisting.structuredContent.projectOrder), [wsB.toLowerCase(), wsA.toLowerCase()], '点击已有项目不改顺序');

  const opened = await call('open_panel', { root: wsB });
  assert.equal(opened.isError, false);
  assert.ok(lowered(opened.structuredContent.projectOrder).includes(wsB.toLowerCase()));
  assert.ok(lowered(opened.structuredContent.recentWorkspaces).includes(wsA.toLowerCase()));

  const list = await session.dispatchMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const modelVisible = list.result.tools.filter((tool) => {
    const visibility = tool._meta?.ui?.visibility;
    return !Array.isArray(visibility) || visibility.includes('model');
  }).map((tool) => tool.name);
  assert.deepEqual(modelVisible, ['issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many', 'todo_list', 'todo_get', 'todo_create', 'todo_patch', 'open_panel']);
});

test('panel_save_project_order is an app-only tool that validates string arrays, persists normalized order for its instance and leaves model-visible tools unchanged', async (t) => {
  const wsA = await createScratchWorkspace(t, 'save-order-a');
  const wsB = await createScratchWorkspace(t, 'save-order-b');
  const dataDir = await createTempDir(t, 'matt-save-order-mcp-data-');
  const session = createMcpSession({ root: wsA, dataDirectory: dataDir, enableUi: true, env: {} });
  t.after(() => session.dispose());
  await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {} },
  });
  const call = async (name, args = {}) => (await session.dispatchMessage({
    jsonrpc: '2.0',
    id: Math.floor(Math.random() * 1e9),
    method: 'tools/call',
    params: { name, arguments: args },
  })).result;
  const lowered = (list) => list.map((root) => root.toLowerCase());

  const initial = await call('panel_get_session', { instanceId: 'view-save' });
  assert.equal(initial.isError, false);
  assert.deepEqual(lowered(initial.structuredContent.projectOrder), [wsA.toLowerCase()]);
  const selectedB = await call('panel_select_root', { instanceId: 'view-save', root: wsB });
  assert.equal(selectedB.isError, false);
  assert.deepEqual(lowered(selectedB.structuredContent.projectOrder), [wsB.toLowerCase(), wsA.toLowerCase()]);

  const saved = await call('panel_save_project_order', {
    instanceId: 'view-save',
    projectOrder: [wsA, wsB, wsA],
  });
  assert.equal(saved.isError, false);
  assert.deepEqual(lowered(saved.structuredContent.projectOrder), [wsA.toLowerCase(), wsB.toLowerCase()]);
  const diskOrder = JSON.parse(await readFile(path.join(dataDir, 'project-order.json'), 'utf8'));
  assert.deepEqual(lowered(diskOrder), [wsA.toLowerCase(), wsB.toLowerCase()]);
  const after = await call('panel_get_session', { instanceId: 'view-save' });
  assert.equal(after.isError, false);
  assert.equal(after.structuredContent.root.toLowerCase(), wsB.toLowerCase(), '保存顺序不改变当前项目');
  assert.deepEqual(lowered(after.structuredContent.recentWorkspaces), [wsB.toLowerCase(), wsA.toLowerCase()], '保存顺序不改最近历史');
  assert.deepEqual(lowered(after.structuredContent.projectOrder), [wsA.toLowerCase(), wsB.toLowerCase()]);

  // 非法结构全部返回工具错误（400），磁盘顺序与最近历史保持不变，也不切换当前项目。
  const beforeOrder = await readFile(path.join(dataDir, 'project-order.json'), 'utf8');
  const beforeRecent = await readFile(path.join(dataDir, 'recent-workspaces.json'), 'utf8');
  const invalidArguments = [
    { instanceId: 'view-save' },
    { instanceId: 'view-save', order: [wsA, wsB] },
    { instanceId: 'view-save', projectOrder: null },
    { instanceId: 'view-save', projectOrder: 42 },
    { instanceId: 'view-save', projectOrder: 'not-an-array' },
    { instanceId: 'view-save', projectOrder: { 0: wsA } },
    { instanceId: 'view-save', projectOrder: [wsA, 42] },
    { instanceId: 'view-save', projectOrder: [wsA, null] },
    { instanceId: 'view-save', projectOrder: [wsA, ''] },
    { instanceId: 'view-save', projectOrder: [wsA, '   '] },
    { projectOrder: [wsA, wsB] },
    { instanceId: '   ', projectOrder: [wsA, wsB] },
  ];
  for (const args of invalidArguments) {
    const rejected = await call('panel_save_project_order', args);
    assert.equal(rejected.isError, true, `arguments: ${JSON.stringify(args)}`);
    assert.equal(rejected.structuredContent.status, 400);
    assert.equal(typeof rejected.structuredContent.error, 'string');
  }
  assert.equal(await readFile(path.join(dataDir, 'project-order.json'), 'utf8'), beforeOrder);
  assert.equal(await readFile(path.join(dataDir, 'recent-workspaces.json'), 'utf8'), beforeRecent);
  const stillB = await call('panel_get_session', { instanceId: 'view-save' });
  assert.equal(stillB.structuredContent.root.toLowerCase(), wsB.toLowerCase());
  assert.deepEqual(lowered(stillB.structuredContent.projectOrder), [wsA.toLowerCase(), wsB.toLowerCase()]);

  // 真实磁盘写盘失败作为工具错误回传（非伪成功）。
  await rm(path.join(dataDir, 'project-order.json'));
  await mkdir(path.join(dataDir, 'project-order.json'));
  const failedWrite = await call('panel_save_project_order', {
    instanceId: 'view-save',
    projectOrder: [wsB, wsA],
  });
  assert.equal(failedWrite.isError, true);
  assert.match(failedWrite.structuredContent.error, /保存项目标签顺序失败/);
  assert.equal('projectOrder' in failedWrite.structuredContent, false);

  const list = await session.dispatchMessage({ jsonrpc: '2.0', id: 99, method: 'tools/list' });
  const saveTool = list.result.tools.find((tool) => tool.name === 'panel_save_project_order');
  assert.ok(saveTool, 'panel_save_project_order 出现在工具清单中');
  assert.deepEqual(saveTool._meta?.ui?.visibility, ['app'], '保存顺序工具对模型不可见');
  const modelVisible = list.result.tools.filter((tool) => {
    const visibility = tool._meta?.ui?.visibility;
    return !Array.isArray(visibility) || visibility.includes('model');
  }).map((tool) => tool.name);
  assert.deepEqual(modelVisible, ['issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many', 'todo_list', 'todo_get', 'todo_create', 'todo_patch', 'open_panel']);
});

test('panel_reset_project_order is an app-only tool that recomputes the default from latest on-disk recent history for its instance and surfaces errors', async (t) => {
  const wsA = await createScratchWorkspace(t, 'reset-order-a');
  const wsB = await createScratchWorkspace(t, 'reset-order-b');
  const wsC = await createScratchWorkspace(t, 'reset-order-c');
  const dataDir = await createTempDir(t, 'matt-reset-order-mcp-data-');
  const session = createMcpSession({ root: wsA, dataDirectory: dataDir, enableUi: true, env: {} });
  t.after(() => session.dispose());
  await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {} },
  });
  const call = async (name, args = {}) => (await session.dispatchMessage({
    jsonrpc: '2.0',
    id: Math.floor(Math.random() * 1e9),
    method: 'tools/call',
    params: { name, arguments: args },
  })).result;
  const lowered = (list) => list.map((root) => root.toLowerCase());

  const initial = await call('panel_get_session', { instanceId: 'view-reset' });
  assert.equal(initial.isError, false);
  assert.deepEqual(lowered(initial.structuredContent.projectOrder), [wsA.toLowerCase()]);
  const selectedB = await call('panel_select_root', { instanceId: 'view-reset', root: wsB });
  assert.equal(selectedB.isError, false);
  assert.deepEqual(lowered(selectedB.structuredContent.projectOrder), [wsB.toLowerCase(), wsA.toLowerCase()]);
  const saved = await call('panel_save_project_order', { instanceId: 'view-reset', projectOrder: [wsA, wsB] });
  assert.equal(saved.isError, false);
  assert.deepEqual(lowered(saved.structuredContent.projectOrder), [wsA.toLowerCase(), wsB.toLowerCase()]);

  // Another view changes recent history on disk after that save; reset must read the latest history at request time.
  const otherSelected = await call('panel_select_root', { instanceId: 'view-reset-other', root: wsC });
  assert.equal(otherSelected.isError, false);
  const recentBefore = await readFile(path.join(dataDir, 'recent-workspaces.json'), 'utf8');
  assert.deepEqual(lowered(JSON.parse(recentBefore)), [wsC.toLowerCase(), wsB.toLowerCase(), wsA.toLowerCase()]);

  const reset = await call('panel_reset_project_order', { instanceId: 'view-reset' });
  assert.equal(reset.isError, false);
  assert.deepEqual(lowered(reset.structuredContent.projectOrder), [wsC.toLowerCase(), wsB.toLowerCase(), wsA.toLowerCase()], '按最新磁盘最近历史重算默认');
  const diskOrder = JSON.parse(await readFile(path.join(dataDir, 'project-order.json'), 'utf8'));
  assert.deepEqual(lowered(diskOrder), [wsC.toLowerCase(), wsB.toLowerCase(), wsA.toLowerCase()]);
  assert.equal(await readFile(path.join(dataDir, 'recent-workspaces.json'), 'utf8'), recentBefore, '恢复默认不改最近历史');

  const after = await call('panel_get_session', { instanceId: 'view-reset' });
  assert.equal(after.isError, false);
  assert.equal(after.structuredContent.root.toLowerCase(), wsB.toLowerCase(), '恢复默认不切换当前项目');
  assert.deepEqual(lowered(after.structuredContent.projectOrder), [wsC.toLowerCase(), wsB.toLowerCase(), wsA.toLowerCase()]);
  const afterRecent = await readFile(path.join(dataDir, 'recent-workspaces.json'), 'utf8');
  assert.equal(afterRecent, recentBefore);

  // Missing/blank instance id is rejected as a 400 tool error without touching disk.
  const beforeOrder = await readFile(path.join(dataDir, 'project-order.json'), 'utf8');
  for (const args of [{}, { instanceId: '   ' }, { instanceId: 42 }]) {
    const rejected = await call('panel_reset_project_order', args);
    assert.equal(rejected.isError, true, `arguments: ${JSON.stringify(args)}`);
    assert.equal(rejected.structuredContent.status, 400);
    assert.equal(typeof rejected.structuredContent.error, 'string');
  }
  assert.equal(await readFile(path.join(dataDir, 'project-order.json'), 'utf8'), beforeOrder);

  // Real filesystem failure comes back as a tool error without a pseudo-success order.
  await rm(path.join(dataDir, 'project-order.json'));
  await mkdir(path.join(dataDir, 'project-order.json'));
  const failed = await call('panel_reset_project_order', { instanceId: 'view-reset' });
  assert.equal(failed.isError, true);
  assert.match(failed.structuredContent.error, /保存项目标签顺序失败/);
  assert.equal('projectOrder' in failed.structuredContent, false);

  const list = await session.dispatchMessage({ jsonrpc: '2.0', id: 99, method: 'tools/list' });
  const resetTool = list.result.tools.find((tool) => tool.name === 'panel_reset_project_order');
  assert.ok(resetTool, 'panel_reset_project_order 出现在工具清单中');
  assert.deepEqual(resetTool._meta?.ui?.visibility, ['app'], '恢复默认顺序工具对模型不可见');
  assert.deepEqual(resetTool.inputSchema.required, ['instanceId']);
  const modelVisible = list.result.tools.filter((tool) => {
    const visibility = tool._meta?.ui?.visibility;
    return !Array.isArray(visibility) || visibility.includes('model');
  }).map((tool) => tool.name);
  assert.deepEqual(modelVisible, ['issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many', 'todo_list', 'todo_get', 'todo_create', 'todo_patch', 'open_panel']);
});
