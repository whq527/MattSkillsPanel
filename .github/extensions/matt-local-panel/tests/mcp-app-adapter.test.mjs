import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import vm from 'node:vm';
import { createMcpSession } from '../mcp-server.mjs';
import {
  DEFAULT_MAX_CONCURRENT_TOOL_CALLS,
  TOGGLE_AUX_PANE_METHOD,
  createMcpAppHostAdapter,
} from '../mcp-app-host-adapter.mjs';
import {
  CLIPBOARD_CHANNELS,
  REQUIRED_TRANSPORT_METHODS,
  createHostSession,
  createPreferenceCoordinator,
} from '../panel-host.mjs';
import { deriveCardFilterView } from '../card-filter.mjs';
import {
  DEFAULT_OUTPUT_HTML_PATH,
  EXTENSION_SOURCE_DIR,
  assertSelfContainedAppHtml,
  buildSingleFileHtml,
} from '../../../../scripts/build-mcp-app.mjs';

const execFileAsync = promisify(execFile);

async function runGit(cwd, ...args) {
  const { stdout } = await execFileAsync('git', ['-c', 'core.fsmonitor=false', ...args], { cwd, windowsHide: true });
  return stdout;
}

async function createTempDir(t, prefix = 'matt-mcp-app-test-') {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function createSampleWorkspace(t, feature = 'alpha', { extraTickets = [] } = {}) {
  const root = await createTempDir(t, `matt-ws-${feature}-`);
  const featureDir = path.join(root, '.scratch', feature);
  await mkdir(path.join(featureDir, 'issues'), { recursive: true });
  await writeFile(
    path.join(featureDir, 'spec.md'),
    `# ${feature} 规格\n\nStatus: open\n\n规格正文：${feature}\n`,
    'utf8',
  );
  await writeFile(
    path.join(featureDir, 'issues', '01-open-task.md'),
    `# 01: ${feature} 进行中任务\n\nType: task\nStatus: ready-for-agent\nLabel: enhancement\nBlocked by: —\n\n任务正文：${feature} 细节内容。\n`,
    'utf8',
  );
  for (const ticket of extraTickets) {
    await writeFile(
      path.join(featureDir, 'issues', ticket.fileName),
      ticket.content,
      'utf8',
    );
  }
  return root;
}

function createMockMcpAppClient(session, { hostContext = null, onCall, onRequest } = {}) {
  const listeners = new Map();
  let rpcId = 1;
  let currentHostContext = hostContext;
  const callLog = [];
  const requestLog = [];

  const emit = (eventName, payload) => {
    const handlers = listeners.get(eventName);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      handler(payload);
    }
  };

  const app = {
    addEventListener(eventName, handler) {
      if (!listeners.has(eventName)) listeners.set(eventName, new Set());
      listeners.get(eventName).add(handler);
    },
    removeEventListener(eventName, handler) {
      listeners.get(eventName)?.delete(handler);
    },
    getHostContext() {
      return currentHostContext;
    },
    async callServerTool({ name, arguments: args }) {
      callLog.push({ name, arguments: args });
      if (onCall) {
        const intercepted = await onCall({ name, arguments: args });
        if (intercepted !== undefined) return intercepted;
      }
      const response = await session.dispatchMessage({
        jsonrpc: '2.0',
        id: rpcId++,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      if (response?.error) {
        throw new Error(response.error.message);
      }
      return response.result;
    },
  };

  if (onRequest !== null) {
    app.request = async (req, resultSchema) => {
      requestLog.push({ request: req, resultSchema });
      const raw = onRequest ? await onRequest(req, resultSchema) : {};
      if (resultSchema && typeof resultSchema.safeParse === 'function') {
        const parsed = resultSchema.safeParse(raw);
        if (!parsed.success) throw parsed.error;
        return parsed.data;
      }
      return raw;
    };
  }

  return {
    callLog,
    requestLog,
    app,
    emitToolInput(args) {
      emit('toolinput', { arguments: args });
    },
    emitToolResult(result) {
      emit('toolresult', result);
    },
    emitHostContextChanged(patch) {
      currentHostContext = {
        ...(currentHostContext || {}),
        ...patch,
        ...(patch?.styles ? { styles: patch.styles } : {}),
      };
      emit('hostcontextchanged', patch);
    },
    async invokeOpenPanel(args = {}) {
      emit('toolinput', { arguments: args });
      const response = await session.dispatchMessage({
        jsonrpc: '2.0',
        id: rpcId++,
        method: 'tools/call',
        params: { name: 'open_panel', arguments: args },
      });
      emit('toolresult', response.result);
      return response.result;
    },
  };
}

test('single-file HTML build produces CSP-safe artifact under 10 MiB without extension node_modules and wires resources/read', async (t) => {
  const outDir = await createTempDir(t, 'matt-build-out-');
  const outFile = path.join(outDir, 'app.html');
  const built = await buildSingleFileHtml({ outFile });

  assert.equal(built.outFile, outFile);
  assert.ok(built.bytes > 10_000, '单文件产物应包含完整前端与 SDK 打包代码');
  assert.ok(built.bytes < 2 * 1024 * 1024, `单文件产物体积应显著低于 10 MiB（当前 ${built.bytes} B）`);
  assertSelfContainedAppHtml(built.html);
  assert.doesNotMatch(built.html, /\/http-entry\.mjs/);
  assert.doesNotMatch(built.html, /\/module-preflight\.mjs/);
  assert.doesNotMatch(built.html, /href=["']\/styles\.css["']/);
  // Verify the single-file bundle wires all full-parity app-only tools and leaves no placeholder stubs.
  for (const toolName of [
    'panel_search',
    'panel_get_handoff',
    'panel_open_workspace',
    'panel_list_recent_workspaces',
    'panel_remove_recent_workspace',
    'panel_save_project_order',
    'panel_reset_project_order',
    'panel_get_prompt_template_config',
    'panel_get_prompt_templates',
    'panel_preview_prompt_template',
    'panel_save_prompt_template',
    'panel_list_skills',
    'panel_get_skill_detail',
    'panel_get_skill_reference',
    'panel_write_clipboard',
    'panel_resolve_file',
    'panel_resolve_doc',
    'panel_resolve_git_file',
    'panel_get_ui_preferences',
    'panel_save_ui_preferences',
    'panel_project_badges',
    'panel_git_status',
    'panel_git_diff',
    'panel_git_commits',
    'panel_git_commit',
    'panel_git_commit_diff',
  ]) {
    assert.ok(built.html.includes(toolName), `单文件构建产物应包含 ${toolName}`);
  }
  assert.doesNotMatch(built.html, /panel_git_open_file/, '单文件构建产物不得包含任意源码打开 MCP 工具');
  assert.match(built.html, /forced-colors:\s*active/, '单文件构建产物应保留 forced-colors 样式');
  assert.match(built.html, /prefers-reduced-motion:\s*reduce/, '单文件构建产物应保留 reduced-motion 样式');
  assert.match(built.html, /max-width:\s*800px/, '单文件构建产物应保留窄栏断点样式');
  assert.match(built.html, /gx-rowacts/, '单文件构建产物应包含窄栏选中行快捷动作');
  assert.match(built.html, /gx-v-D/, '单文件构建产物应包含原型 D 视觉类');
  assert.doesNotMatch(built.html, /尚未接入该接口/);
  assert.ok(built.html.includes(TOGGLE_AUX_PANE_METHOD), '单文件构建产物应包含侧边栏文件预览请求方法');
  assert.match(built.html, /getHostContext/, '单文件构建产物应保留 MCP App 宿主主题信号读取');

  // Verify panel source code strictly stays pure-clipboard without any sendMessage / updateModelContext calls.
  for (const filename of [
    'client.js',
    'mcp-app-entry.mjs',
    'mcp-app-host-adapter.mjs',
    'panel-host.mjs',
    'http-host-adapter.mjs',
    'mcp-apps.mjs',
  ]) {
    const source = await readFile(path.join(EXTENSION_SOURCE_DIR, filename), 'utf8');
    assert.doesNotMatch(source, /\bsendMessage\b/, `${filename} 不得引入 sendMessage 调用`);
    assert.doesNotMatch(source, /\bupdateModelContext\b/, `${filename} 不得引入 updateModelContext 调用`);
  }

  // Verify the inlined JS parses cleanly without syntax corruption from HTML escaping.
  const scriptMatches = [...built.html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
  assert.equal(scriptMatches.length, 1, '应仅含一个内联启动脚本');
  assert.doesNotThrow(() => new vm.Script(scriptMatches[0][1]), '内联脚本必须可被 JS 引擎完整解析');

  // Verify zero node_modules inside the legacy extension source directory.
  await assert.rejects(
    () => access(path.join(EXTENSION_SOURCE_DIR, 'node_modules')),
    { code: 'ENOENT' },
    '既有扩展源码目录不得写入 node_modules',
  );

  // Verify resources/read serves the built single-file HTML cleanly without touching repo dist/.
  const dataDir = await createTempDir(t, 'matt-res-data-');
  const session = createMcpSession({
    root: outDir,
    dataDirectory: dataDir,
    enableUi: true,
    defaultHtmlPath: outFile,
    env: {},
  });
  t.after(() => session.dispose());

  const readRes = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'resources/read',
    params: { uri: 'ui://matt-panel/app.html' },
  });
  assert.equal(readRes.result.contents.length, 1);
  const content = readRes.result.contents[0];
  assert.equal(content.uri, 'ui://matt-panel/app.html');
  assert.equal(content.mimeType, 'text/html;profile=mcp-app');
  assert.equal(content.text, built.html);
  assert.doesNotMatch(content.text, /MCP App 单文件前端尚未构建/);

  // Also verify default lookup automatically resolves BUILT_APP_HTML_PATH when present.
  let defaultAlreadyBuilt = true;
  try {
    await access(DEFAULT_OUTPUT_HTML_PATH);
  } catch {
    defaultAlreadyBuilt = false;
    await buildSingleFileHtml({ outFile: DEFAULT_OUTPUT_HTML_PATH });
    t.after(() => rm(DEFAULT_OUTPUT_HTML_PATH, { force: true }));
  }
  const defaultSession = createMcpSession({
    root: outDir,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => defaultSession.dispose());
  const defaultRead = await defaultSession.dispatchMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'resources/read',
    params: { uri: 'ui://matt-panel/app.html' },
  });
  assert.equal(defaultRead.result.contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.doesNotMatch(defaultRead.result.contents[0].text, /MCP App 单文件前端尚未构建/);
  assertSelfContainedAppHtml(defaultRead.result.contents[0].text);
  assert.equal(typeof defaultAlreadyBuilt, 'boolean');
});

test('MCP App adapter handles explicit root, invalid explicit root, recent fallback, empty guidance, and in-place open_panel root updates', async (t) => {
  const wsExplicit = await createSampleWorkspace(t, 'explicit-proj');
  const wsRecent = await createSampleWorkspace(t, 'recent-proj');
  const wsUpdated = await createSampleWorkspace(t, 'updated-proj');
  const plainCwd = await createTempDir(t, 'matt-plain-cwd-');
  const dataDir = await createTempDir(t, 'matt-startup-data-');

  await writeFile(
    path.join(dataDir, 'recent-workspaces.json'),
    `${JSON.stringify([wsRecent], null, 2)}\n`,
    'utf8',
  );

  const session = createMcpSession({
    root: plainCwd,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => session.dispose());

  // Path 1: Explicit root delivered by open_panel({ root }) + subsequent in-place root switch.
  const explicitClient = createMockMcpAppClient(session);
  const explicitAdapter = createMcpAppHostAdapter({ app: explicitClient.app });
  t.after(() => explicitAdapter.dispose());
  const explicitHost = createHostSession(explicitAdapter);

  assert.deepEqual(explicitHost.readInitialRoot(), { present: false, value: '' });
  await explicitClient.invokeOpenPanel({ root: wsExplicit });
  const explicitSnapshot = await explicitHost.transport.getSession();
  assert.equal(explicitSnapshot.root.toLowerCase(), wsExplicit.toLowerCase());
  assert.equal(explicitSnapshot.workspaceSource, 'explicit');
  assert.equal(explicitSnapshot.parents.length, 1);
  assert.equal(explicitSnapshot.tickets.length, 1);

  // Subsequent Agent call to open_panel({ root: wsUpdated }) pushes external root change in place.
  const externalRoots = [];
  const unbindExternal = explicitHost.subscribeExternalRootChange((nextRoot) => externalRoots.push(nextRoot));
  await explicitClient.invokeOpenPanel({ root: wsUpdated });
  unbindExternal();
  assert.equal(externalRoots.length, 1);
  assert.equal(externalRoots[0].toLowerCase(), wsUpdated.toLowerCase());

  const switchedSnapshot = await explicitHost.transport.selectRoot(externalRoots[0]);
  assert.equal(switchedSnapshot.root.toLowerCase(), wsUpdated.toLowerCase());
  assert.equal(switchedSnapshot.parents[0].featureName, 'updated-proj');

  // Path 1b: Invalid explicit root surfaces error guidance without silently falling back to recent.
  const invalidClient = createMockMcpAppClient(session);
  const invalidAdapter = createMcpAppHostAdapter({ app: invalidClient.app });
  t.after(() => invalidAdapter.dispose());
  const invalidHost = createHostSession(invalidAdapter);

  await invalidClient.invokeOpenPanel({ root: 'relative/not-allowed' });
  const invalidSnapshot = await invalidHost.transport.getSession();
  assert.equal(invalidSnapshot.root, null);
  assert.equal(invalidSnapshot.needsWorkspaceSelection, true);
  assert.equal(invalidSnapshot.workspaceSource, 'invalid-explicit-root');
  assert.match(invalidSnapshot.workspaceMessage, /绝对目录/);

  // Path 2: Recent workspace fallback when open_panel({}) runs with plain cwd.
  await writeFile(
    path.join(dataDir, 'recent-workspaces.json'),
    `${JSON.stringify([wsRecent], null, 2)}\n`,
    'utf8',
  );
  const recentClient = createMockMcpAppClient(session);
  const recentAdapter = createMcpAppHostAdapter({ app: recentClient.app });
  t.after(() => recentAdapter.dispose());
  const recentHost = createHostSession(recentAdapter);

  // Simulate async toolinput -> getSession() -> toolresult timing.
  recentClient.emitToolInput({});
  const recentSessionPromise = recentHost.transport.getSession();
  const openEmptyRes = await session.dispatchMessage({
    jsonrpc: '2.0',
    id: 99,
    method: 'tools/call',
    params: { name: 'open_panel', arguments: {} },
  });
  recentClient.emitToolResult(openEmptyRes.result);
  const recentSnapshot = await recentSessionPromise;
  assert.equal(recentSnapshot.root.toLowerCase(), wsRecent.toLowerCase());
  assert.equal(recentSnapshot.workspaceSource, 'recent');
  assert.equal(recentSnapshot.tickets.length, 1);

  // Path 3: Empty guidance state when no cwd .scratch and no recent workspace exists.
  const emptyDataDir = await createTempDir(t, 'matt-empty-data-');
  const emptySession = createMcpSession({
    root: plainCwd,
    dataDirectory: emptyDataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => emptySession.dispose());

  const emptyClient = createMockMcpAppClient(emptySession);
  const emptyAdapter = createMcpAppHostAdapter({ app: emptyClient.app });
  t.after(() => emptyAdapter.dispose());
  const emptyHost = createHostSession(emptyAdapter);

  const emptySnapshot = await emptyHost.transport.getSession();
  assert.equal(emptySnapshot.root, null);
  assert.equal(emptySnapshot.workspaceSource, 'empty');
  assert.equal(emptySnapshot.needsWorkspaceSelection, true);
  assert.ok(emptySnapshot.workspaceMessage);

  // Path 4: Late open_panel({ root }) arriving while initial panel_get_session is in flight must not be dropped.
  let releasePendingSession;
  const sessionGate = new Promise((resolve) => { releasePendingSession = resolve; });
  const inFlightClient = createMockMcpAppClient(emptySession, {
    onCall: async ({ name, arguments: args }) => {
      if (name === 'panel_get_session') {
        await sessionGate;
      }
      const response = await emptySession.dispatchMessage({
        jsonrpc: '2.0',
        id: 777,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      return response.result;
    },
  });
  const inFlightAdapter = createMcpAppHostAdapter({ app: inFlightClient.app });
  t.after(() => inFlightAdapter.dispose());
  const inFlightHost = createHostSession(inFlightAdapter);

  const lateExternalRoots = [];
  const unbindLate = inFlightHost.subscribeExternalRootChange((nextRoot) => lateExternalRoots.push(nextRoot));
  const pendingInit = inFlightHost.transport.getSession();
  // Wait a microtask so getSession enters the in-flight panel_get_session call.
  await Promise.resolve();
  await inFlightClient.invokeOpenPanel({ root: wsExplicit });
  releasePendingSession();
  await pendingInit;
  unbindLate();
  assert.equal(lateExternalRoots.length, 1, '在途 panel_get_session 期间到达的 open_panel 结果不得丢失');
  assert.equal(lateExternalRoots[0].toLowerCase(), wsExplicit.toLowerCase());
});

test('Codex mode ignores implicit recent-root open_panel updates while accepting explicit root updates', async (t) => {
  const rootA = await createSampleWorkspace(t, 'codex-a');
  const rootB = await createSampleWorkspace(t, 'codex-b');
  const dataDir = await createTempDir(t, 'matt-codex-view-data-');
  await writeFile(path.join(dataDir, 'recent-workspaces.json'), `${JSON.stringify([rootA])}\n`, 'utf8');
  const session = createMcpSession({ root: null, dataDirectory: dataDir, codexPlugin: true, enableUi: true, env: {} });
  t.after(() => session.dispose());
  const client = createMockMcpAppClient(session);
  const adapter = createMcpAppHostAdapter({ app: client.app });
  t.after(() => adapter.dispose());
  const host = createHostSession(adapter);
  const initial = await host.transport.getSession();
  assert.equal(initial.root.toLowerCase(), rootA.toLowerCase());
  assert.equal(initial.hostMode, 'codex-plugin');
  assert.deepEqual(await host.transport.getSkillReference('matt-fixture-absent'), { reference: '$matt-fixture-absent' });
  const otherClient = createMockMcpAppClient(session);
  const otherAdapter = createMcpAppHostAdapter({ app: otherClient.app });
  t.after(() => otherAdapter.dispose());
  const other = createHostSession(otherAdapter);
  await other.transport.getSession();
  await other.transport.selectRoot(rootB);

  const changes = [];
  t.after(host.subscribeExternalRootChange((root) => changes.push(root)));
  await client.invokeOpenPanel({});
  assert.equal(changes.length, 0, 'implicit recent root must not silently switch this view');
  assert.equal((await host.transport.getSession()).root.toLowerCase(), rootA.toLowerCase());
  assert.equal((await other.transport.getSession()).root.toLowerCase(), rootB.toLowerCase());
  await client.invokeOpenPanel({ root: rootB });
  assert.equal(changes.length, 1);
  assert.equal(changes[0].toLowerCase(), rootB.toLowerCase());
});

test('MCP App adapter runs directory browsing, workspace switch, refresh, markdown preview, concurrency limit, and host theme sync', async (t) => {
  const wsA = await createSampleWorkspace(t, 'browse-a');
  const wsB = await createSampleWorkspace(t, 'browse-b');
  await mkdir(path.join(wsA, 'nested-folder'));
  const plainCwd = await createTempDir(t, 'matt-plain-');
  const dataDir = await createTempDir(t, 'matt-flow-data-');

  const session = createMcpSession({
    root: plainCwd,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => session.dispose());

  let inFlight = 0;
  let peakInFlight = 0;
  const client = createMockMcpAppClient(session, {
    hostContext: {
      theme: 'dark',
      styles: { variables: { '--color-background-primary': '#1e1e1e' } },
    },
    onCall: async ({ name, arguments: args }) => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      try {
        const res = await session.dispatchMessage({
          jsonrpc: '2.0',
          id: Math.floor(Math.random() * 1e9),
          method: 'tools/call',
          params: { name, arguments: args },
        });
        return res.result;
      } finally {
        inFlight -= 1;
      }
    },
  });

  const adapter = createMcpAppHostAdapter({ app: client.app });
  t.after(() => adapter.dispose());
  const host = createHostSession(adapter);

  // Start empty -> browse directories -> select wsA.
  const initial = await host.transport.getSession();
  assert.equal(initial.root, null);
  assert.deepEqual(initial.projectOrder, []);
  assert.deepEqual(initial.recentWorkspaces, [], 'MCP App 空会话也带顺序字段');

  const listing = await host.transport.listDirectories(wsA);
  assert.equal(listing.path.toLowerCase(), wsA.toLowerCase());
  assert.ok(listing.entries.some((entry) => entry.name === 'nested-folder'));

  const selectedA = await host.transport.selectRoot(wsA);
  assert.equal(selectedA.root.toLowerCase(), wsA.toLowerCase());
  assert.equal(selectedA.tickets.length, 1);
  assert.deepEqual(selectedA.projectOrder.map((root) => root.toLowerCase()), [selectedA.root.toLowerCase()]);
  assert.deepEqual(selectedA.recentWorkspaces.map((root) => root.toLowerCase()), [selectedA.root.toLowerCase()]);

  // Add a second ticket on disk and refresh.
  await writeFile(
    path.join(wsA, '.scratch', 'browse-a', 'issues', '02-added.md'),
    '# 02: 新增票据\n\nType: task\nStatus: done\n\n新增正文内容。\n',
    'utf8',
  );
  const refreshedA = await host.transport.refresh();
  assert.equal(refreshedA.tickets.length, 2);

  // Read single Markdown object for preview.
  const preview = await host.transport.readObject(refreshedA.tickets[0].id);
  assert.match(preview.markdown, /任务正文：browse-a 细节内容/);

  // Switch workspace to wsB.
  const selectedB = await host.transport.selectRoot(wsB);
  assert.equal(selectedB.root.toLowerCase(), wsB.toLowerCase());
  assert.equal(selectedB.tickets.length, 1);
  assert.deepEqual(
    selectedB.projectOrder.map((root) => root.toLowerCase()),
    [selectedB.root.toLowerCase(), selectedA.root.toLowerCase()],
    'MCP App 适配层不丢 projectOrder，新项目第一',
  );

  // Concurrency cap: 8 simultaneous tool calls must never exceed default cap (4).
  peakInFlight = 0;
  const ticketBId = selectedB.tickets[0].id;
  const batch = await Promise.all(
    Array.from({ length: 8 }, () => host.transport.readObject(ticketBId)),
  );
  assert.equal(batch.length, 8);
  assert.ok(batch.every((item) => /browse-b/.test(item.markdown)));
  assert.ok(
    peakInFlight <= DEFAULT_MAX_CONCURRENT_TOOL_CALLS,
    `并发数 ${peakInFlight} 不得超过上限 ${DEFAULT_MAX_CONCURRENT_TOOL_CALLS}`,
  );
  assert.equal(peakInFlight, DEFAULT_MAX_CONCURRENT_TOOL_CALLS);

  // Host theme synchronization via createPreferenceCoordinator.
  const applied = { effective: null, vars: new Map() };
  const coordinator = createPreferenceCoordinator(host, {
    applyFontSizeValue: () => {},
    applyThemeSelection: (_selected, effective) => { applied.effective = effective; },
    setHostCssVariable: (key, value) => applied.vars.set(key, value),
    removeHostCssVariable: (key) => applied.vars.delete(key),
    setError: () => {},
  });
  const pendingRestore = coordinator.restore();
  const unbindTheme = coordinator.bindHostTheme();
  assert.equal(applied.effective, 'dark');
  assert.equal(applied.vars.get('--color-background-primary'), '#1e1e1e');
  await pendingRestore;

  client.emitHostContextChanged({
    theme: 'light',
    styles: { variables: { '--color-background-primary': '#ffffff' } },
  });
  assert.equal(applied.effective, 'light');
  assert.equal(applied.vars.get('--color-background-primary'), '#ffffff');
  unbindTheme();
});

test('MCP App adapter auto-recovers expired instances without looping when recovery fails or repeats', async (t) => {
  const ws = await createSampleWorkspace(t, 'recover-proj');
  const plainCwd = await createTempDir(t, 'matt-plain-');
  const dataDir = await createTempDir(t, 'matt-recover-data-');

  let currentTime = 10_000;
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

  const client = createMockMcpAppClient(session);
  const adapter = createMcpAppHostAdapter({ app: client.app });
  t.after(() => adapter.dispose());
  const host = createHostSession(adapter);

  const initial = await host.transport.selectRoot(ws);
  const ticketId = initial.tickets[0].id;
  const recoveredEvents = [];
  host.onInstanceRecovered((event) => recoveredEvents.push(event));

  // Expire the server-side view instance via idle TTL.
  currentTime += 10_000;
  client.callLog.length = 0;

  // Fire concurrent refresh & readObject against expired instance -> single deduplicated remount, both succeed.
  const [refreshed, preview] = await Promise.all([
    host.transport.refresh(),
    host.transport.readObject(ticketId),
  ]);
  assert.equal(refreshed.root.toLowerCase(), ws.toLowerCase());
  assert.match(preview.markdown, /recover-proj/);
  assert.equal(recoveredEvents.length, 1);
  const selectRootRecoverCalls = client.callLog.filter((entry) => entry.name === 'panel_select_root');
  assert.equal(selectRootRecoverCalls.length, 1, '并发过期应去重为单次 panel_select_root 重建');

  // Remove the workspace and expire again -> fails once with explicit message, never loops.
  await rm(ws, { recursive: true, force: true });
  currentTime += 10_000;
  client.callLog.length = 0;
  await assert.rejects(
    () => host.transport.refresh(),
    /工作区目录已不可用，无法自动恢复/,
  );
  assert.equal(client.callLog.filter((entry) => entry.name === 'panel_select_root').length, 1);

  // Even if server persistently returns INSTANCE_EXPIRED after a successful remount, stop after 1 retry (no loop).
  let persistentRefreshCalls = 0;
  let persistentSelectCalls = 0;
  const loopingHost = createHostSession(createMcpAppHostAdapter({
    instanceId: 'loop-guard',
    app: {
      async callServerTool({ name }) {
        if (name === 'panel_select_root') {
          persistentSelectCalls += 1;
          return {
            content: [{ type: 'text', text: '{}' }],
            structuredContent: { root: 'D:\\still-there', parents: [], tickets: [], errors: [] },
            isError: false,
          };
        }
        persistentRefreshCalls += 1;
        return {
          content: [{ type: 'text', text: 'expired' }],
          structuredContent: { error: '实例持续过期', status: 409, code: 'INSTANCE_EXPIRED' },
          isError: true,
        };
      },
    },
  }));
  loopingHost.setRecoveryRootProvider(() => 'D:\\still-there');
  await assert.rejects(() => loopingHost.transport.refresh(), /实例持续过期/);
  assert.equal(persistentSelectCalls, 1, '只允许重建一次，禁止死循环');
  assert.equal(persistentRefreshCalls, 2, '原请求最多执行初始一次 + 恢复后重试一次');
});

test('two MCP App view instances stay completely isolated across workspaces and independent filter states', async (t) => {
  const wsA = await createSampleWorkspace(t, 'iso-alpha', {
    extraTickets: [{
      fileName: '02-done-alpha.md',
      content: '# 02: Alpha Done\n\nType: task\nStatus: done\nLabel: bug\n\nAlpha done body.\n',
    }],
  });
  const wsB = await createSampleWorkspace(t, 'iso-beta', {
    extraTickets: [{
      fileName: '02-done-beta.md',
      content: '# 02: Beta Done\n\nType: task\nStatus: done\nLabel: enhancement\n\nBeta done body.\n',
    }],
  });
  const plainCwd = await createTempDir(t, 'matt-plain-iso-');
  const dataDir = await createTempDir(t, 'matt-iso-data-');

  const session = createMcpSession({
    root: plainCwd,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => session.dispose());

  const clientA = createMockMcpAppClient(session);
  const clientB = createMockMcpAppClient(session);
  const adapterA = createMcpAppHostAdapter({ app: clientA.app });
  const adapterB = createMcpAppHostAdapter({ app: clientB.app });
  t.after(() => {
    adapterA.dispose();
    adapterB.dispose();
  });

  const viewA = createHostSession(adapterA);
  const viewB = createHostSession(adapterB);
  assert.notEqual(viewA.instanceId, viewB.instanceId, '两个视图实例应生成不同 instanceId');

  // Initialize both views concurrently on different workspaces.
  await Promise.all([
    clientA.invokeOpenPanel({ root: wsA }),
    clientB.invokeOpenPanel({ root: wsB }),
  ]);
  const [snapA, snapB] = await Promise.all([
    viewA.transport.getSession(),
    viewB.transport.getSession(),
  ]);
  assert.equal(snapA.root.toLowerCase(), wsA.toLowerCase());
  assert.equal(snapB.root.toLowerCase(), wsB.toLowerCase());

  // Apply different filter states to each view independently.
  const filteredA = deriveCardFilterView(snapA, { status: 'unfinished', types: [], labels: [] });
  const filteredB = deriveCardFilterView(snapB, { status: 'ended', types: [], labels: [] });
  assert.equal(filteredA.groups[0].children.length, 1);
  assert.match(filteredA.groups[0].children[0].title, /iso-alpha 进行中任务/);
  assert.equal(filteredB.groups[0].children.length, 1);
  assert.match(filteredB.groups[0].children[0].title, /Beta Done/);

  // Cross-workspace reads are rejected and switching viewB does not mutate viewA.
  const ticketAId = snapA.tickets[0].id;
  const ticketBId = snapB.tickets[0].id;
  await assert.rejects(() => viewA.transport.readObject(ticketBId), /不在当前工作区/);

  await viewB.transport.selectRoot(wsA);
  const refreshedA = await viewA.transport.refresh();
  const readA = await viewA.transport.readObject(ticketAId);
  assert.equal(refreshedA.root.toLowerCase(), wsA.toLowerCase());
  assert.match(readA.markdown, /iso-alpha/);
});

test('MCP App adapter covers full-parity search, handoff, prompt templates, skills, recent workspaces, openWorkspace, and expired-instance recovery', async (t) => {
  const wsA = await createSampleWorkspace(t, 'full-alpha', {
    extraTickets: [
      {
        fileName: '02-search-target.md',
        content: '# 02: 检索目标\n\nType: task\nStatus: done\nLabel: bug\n\n适配器正文命中词 适配器正文命中词\n',
      },
      {
        fileName: '03-oversized.md',
        content: `# 03: 超限\n\nType: task\nStatus: open\n\n${'适配器正文命中词'.repeat(400_000)}`,
      },
    ],
  });
  const wsB = await createSampleWorkspace(t, 'full-beta');
  const plainCwd = await createTempDir(t, 'matt-full-cwd-');
  const dataDir = await createTempDir(t, 'matt-full-data-');
  const openedDirs = [];
  const skillProbeDirectory = await createTempDir(t, 'matt-full-skill-probe-');
  await mkdir(path.join(skillProbeDirectory, 'to-tickets'), { recursive: true });

  let currentTime = 50_000;
  const session = createMcpSession({
    root: plainCwd,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
    panelServiceOptions: {
      openDirectory: async (dir) => { openedDirs.push(dir); },
      idleInstanceTtlMs: 5_000,
      idleSweepIntervalMs: 0,
      now: () => currentTime,
      skillProbeDirectory,
    },
  });
  t.after(() => session.dispose());

  const client = createMockMcpAppClient(session);
  const adapter = createMcpAppHostAdapter({ app: client.app });
  t.after(() => adapter.dispose());
  const host = createHostSession(adapter);

  const snapA = await host.transport.selectRoot(wsA);
  const targetTicket = snapA.tickets.find((item) => item.ticketNumber === '02');
  assert.ok(targetTicket);

  // 1) Body search (full + scoped + unreadable).
  const fullSearch = await host.transport.search('适配器正文命中词');
  assert.equal(fullSearch.hits[targetTicket.id], 2);
  assert.equal(fullSearch.totalHits, 2);
  assert.equal(fullSearch.unreadable, 1);

  const scopedSearch = await host.transport.search('适配器正文命中词', [snapA.parents[0].id]);
  assert.deepEqual(scopedSearch.hits, {});
  assert.equal(scopedSearch.totalHits, 2);
  assert.equal(scopedSearch.unreadable, 1);

  // 2) Handoff (absent -> created).
  assert.equal((await host.transport.getHandoff()).path, null);
  await mkdir(path.join(wsA, '.scratch', 'handoff'), { recursive: true });
  await writeFile(
    path.join(wsA, '.scratch', 'handoff', '20261202-230000-001-full.md'),
    '# Handoff\n',
    'utf8',
  );
  const handoff = await host.transport.getHandoff();
  assert.equal(handoff.file, '20261202-230000-001-full.md');
  assert.equal(
    handoff.path.toLowerCase(),
    path.join(wsA, '.scratch', 'handoff', '20261202-230000-001-full.md').toLowerCase(),
  );

  // 3) Prompt templates config, list, preview, and save into dataDir.
  const initialConfig = await host.transport.getPromptTemplateConfig();
  assert.ok(initialConfig.config?.templates);
  const templateList = await host.transport.getPromptTemplates();
  assert.equal(templateList.filePath, path.resolve(dataDir, 'prompt-templates.json'));
  const targetTpl = templateList.items.find((item) => item.id === 'setupRun');
  const nextDraft = `${targetTpl.text}\n适配层契约测试保存`;
  const preview = await host.transport.previewPromptTemplate(targetTpl.id, nextDraft);
  assert.match(preview.text, /适配层契约测试保存/);
  const saved = await host.transport.savePromptTemplate(targetTpl.id, nextDraft);
  assert.equal(saved.config.overrides[targetTpl.id], nextDraft);
  const reloaded = await host.transport.getPromptTemplateConfig();
  assert.equal(reloaded.config.overrides[targetTpl.id], nextDraft);

  // 4) Skills catalog & bilingual detail (zh & en).
  const skills = await host.transport.listSkills();
  assert.ok(skills.skills.length > 0);
  assert.equal(skills.environment.provenance, 'explicit', 'MCP App 适配器原样透传环境信封');
  assert.equal(
    path.resolve(skills.environment.skillsDirectory),
    path.resolve(skillProbeDirectory),
    'MCP App 适配器透传已解析的探测目录',
  );
  assert.equal(skills.environment.installed['to-tickets'], true);
  assert.equal(skills.environment.installed.implement, false);
  assert.equal('find-skills' in skills.environment.installed, false, '不把本机其他第三方技能写进结果');
  for (const skill of skills.skills) {
    assert.deepEqual(
      Object.keys(skill).sort(),
      ['command', 'invocation', 'name', 'summary'],
      `${skill.name} 行内仍只有四个键`,
    );
  }
  const skillName = skills.skills[0].name;
  const zhDetail = await host.transport.getSkillDetail(skillName, 'zh');
  const enDetail = await host.transport.getSkillDetail(skillName, 'en');
  assert.equal(zhDetail.lang, 'zh');
  assert.equal(enDetail.lang, 'en');
  assert.ok(zhDetail.body.length > 0 && enDetail.body.length > 0);
  assert.ok(Array.isArray(zhDetail.headings) && Array.isArray(enDetail.headings));

  // 5) Open workspace directory + recent workspaces list & remove + root switch clears body search cache.
  const opened = await host.transport.openWorkspace();
  assert.equal(opened.requested, true);
  assert.equal(opened.root.toLowerCase(), wsA.toLowerCase());
  assert.equal(openedDirs.length, 1);

  await host.transport.selectRoot(wsB);
  const searchAfterSwitch = await host.transport.search('适配器正文命中词');
  assert.deepEqual(searchAfterSwitch, { hits: {}, totalHits: 0, unreadable: 0 });

  const recentBeforeRemove = await host.transport.listRecentWorkspaces();
  assert.equal(recentBeforeRemove.workspaces.length, 2);
  const recentAfterRemove = await host.transport.removeRecentWorkspace(wsA);
  assert.equal(recentAfterRemove.workspaces.length, 1);
  assert.equal(recentAfterRemove.workspaces[0].toLowerCase(), wsB.toLowerCase());
  assert.deepEqual(
    recentAfterRemove.projectOrder.map((item) => item.toLowerCase()),
    [wsB.toLowerCase()],
    '移除响应同时返回按实例上下文规范化的 projectOrder',
  );
  const removeCall = [...client.callLog].reverse().find((entry) => entry.name === 'panel_remove_recent_workspace');
  assert.deepEqual(
    removeCall.arguments,
    { root: wsA, instanceId: adapter.instanceId },
    'MCP App 适配器必须把视图实例标识传给移除工具',
  );

  // 6) Instance expiration auto-recovery also works seamlessly for search, getHandoff, and openWorkspace.
  await host.transport.selectRoot(wsA);
  const recovered = [];
  host.onInstanceRecovered((event) => recovered.push(event));
  currentTime += 10_000;
  const [recoveredSearch, recoveredHandoff, recoveredOpen] = await Promise.all([
    host.transport.search('适配器正文命中词'),
    host.transport.getHandoff(),
    host.transport.openWorkspace(),
  ]);
  assert.equal(recovered.length, 1, '并发过期应去重为单次恢复');
  assert.equal(recoveredSearch.totalHits, 2);
  assert.equal(recoveredHandoff.file, '20261202-230000-001-full.md');
  assert.equal(recoveredOpen.requested, true);
  assert.equal(openedDirs.length, 2);
});

test('MCP App adapter enforces 3-tier clipboard fallback without falsely claiming success when both tiers fail', async (t) => {
  const plainCwd = await createTempDir(t, 'matt-clip-cwd-');
  const dataDir = await createTempDir(t, 'matt-clip-data-');
  const systemClipboardWrites = [];
  let failSystemClipboard = false;

  const session = createMcpSession({
    root: plainCwd,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
    panelServiceOptions: {
      writeClipboard: async (text) => {
        if (failSystemClipboard) throw new Error('powershell clipboard failed');
        systemClipboardWrites.push(text);
      },
    },
  });
  t.after(() => session.dispose());

  // Path 1: Browser clipboard succeeds -> never calls local fallback tool.
  const browserWrites = [];
  const client1 = createMockMcpAppClient(session);
  const adapter1 = createMcpAppHostAdapter({
    app: client1.app,
    clipboard: {
      writeText: async (text) => { browserWrites.push(text); },
    },
  });
  t.after(() => adapter1.dispose());
  const host1 = createHostSession(adapter1);

  assert.equal(host1.transport.getSkillReference, undefined);
  const browserResult = await host1.writeClipboard('/implement\n.scratch/demo/issues/01.md');
  assert.deepEqual(browserResult, CLIPBOARD_CHANNELS.browser);
  assert.deepEqual(browserWrites, ['/implement\n.scratch/demo/issues/01.md']);
  assert.equal(client1.callLog.filter((entry) => entry.name === 'panel_write_clipboard').length, 0);
  assert.deepEqual(systemClipboardWrites, []);

  // Path 2a: Browser clipboard rejected (sandbox permission denied) -> falls back to panel_write_clipboard and succeeds.
  const client2 = createMockMcpAppClient(session);
  const adapter2 = createMcpAppHostAdapter({
    app: client2.app,
    clipboard: {
      writeText: async () => { throw new Error('NotAllowedError: Write permission denied'); },
    },
  });
  t.after(() => adapter2.dispose());
  const host2 = createHostSession(adapter2);

  const chinesePrompt = '/implement\n中文多行提示词 "quoted"\n第三行';
  const fallbackResult = await host2.writeClipboard(chinesePrompt);
  assert.deepEqual(fallbackResult, CLIPBOARD_CHANNELS.system);
  assert.equal(client2.callLog.filter((entry) => entry.name === 'panel_write_clipboard').length, 1);
  assert.deepEqual(systemClipboardWrites, [chinesePrompt]);

  // Path 2b: Browser clipboard API absent -> also falls back to panel_write_clipboard and succeeds.
  const client2b = createMockMcpAppClient(session);
  const adapter2b = createMcpAppHostAdapter({
    app: client2b.app,
    clipboard: null,
  });
  t.after(() => adapter2b.dispose());
  const host2b = createHostSession(adapter2b);

  const fallbackAbsentResult = await host2b.writeClipboard('/tdd');
  assert.deepEqual(fallbackAbsentResult, CLIPBOARD_CHANNELS.system);
  assert.equal(client2b.callLog.filter((entry) => entry.name === 'panel_write_clipboard').length, 1);
  assert.deepEqual(systemClipboardWrites, [chinesePrompt, '/tdd']);

  // Path 3: Both browser clipboard and local system clipboard fail -> rejects explicitly (never reports copied).
  failSystemClipboard = true;
  await assert.rejects(
    () => host2.writeClipboard('will fail'),
    /NotAllowedError: Write permission denied.*powershell clipboard failed/,
  );
  assert.equal(systemClipboardWrites.length, 2);
});

test('Codex clipboard and file actions use host protocols and retain preview fallback paths', async (t) => {
  const root = await createSampleWorkspace(t, 'codex-file-actions');
  const dataDir = await createTempDir(t, 'matt-codex-file-actions-');
  let clipboardWrites = 0;
  let denyClipboard = false;
  const session = createMcpSession({
    root, dataDirectory: dataDir, codexPlugin: true, enableUi: true, env: {},
    panelServiceOptions: { writeClipboard: async () => {
      if (denyClipboard) throw new Error('clipboard refused');
      clipboardWrites += 1;
    } },
  });
  t.after(() => session.dispose());
  const path = 'C:\\workspace\\.scratch\\ticket.md';
  const makeClient = (capabilities, onRequest) => {
    const client = createMockMcpAppClient(session, { onRequest });
    client.app.getHostCapabilities = () => capabilities ? { experimental: { 'openai/files': true } } : { experimental: {} };
    return client;
  };

  const client = makeClient(true, async () => ({}));
  const adapter = createMcpAppHostAdapter({ app: client.app, clipboard: { writeText: async () => assert.fail('Codex must bypass iframe clipboard') } });
  t.after(() => adapter.dispose());
  await createHostSession(adapter).transport.getSession();
  const codexResult = await adapter.clipboard.writeText('prompt text');
  assert.deepEqual(codexResult, CLIPBOARD_CHANNELS.codex);
  assert.equal(clipboardWrites, 1);
  denyClipboard = true;
  await assert.rejects(adapter.clipboard.writeText('select this complete prompt'), { code: 'MANUAL_CLIPBOARD_COPY_REQUIRED' });
  const result = await adapter.files.openMarkdown({ id: 'fixture-object' }).catch((error) => error);
  // File resolution is covered by a stubbed public MCP response in the protocol cases below.
  assert.equal(result instanceof Error, true);

  const resolvedCall = async (capability, reject) => {
    const c = createMockMcpAppClient(session, {
      onCall: async ({ name }) => ['panel_resolve_file', 'panel_resolve_doc'].includes(name)
        ? { content: [{ type: 'text', text: JSON.stringify({ relativePath: '.scratch/x.md', filePath: path, uri: 'file:///C:/workspace/.scratch/ticket.md' }) }] }
        : undefined,
      onRequest: reject ? async () => { throw Object.assign(new Error('denied'), { code: -32603 }); } : async () => ({}),
    });
    c.app.getHostCapabilities = () => capability ? { experimental: { 'openai/files': true } } : { experimental: {} };
    const a = createMcpAppHostAdapter({ app: c.app });
    await createHostSession(a).transport.getSession();
    return { c, a, result: await a.files.openMarkdown({ id: 'fixture-object' }) };
  };
  const success = await resolvedCall(true, false);
  assert.deepEqual(success.c.requestLog[0].request, { method: 'openai/files/open', params: { path } });
  assert.equal(success.result.openedIn, 'file');
  assert.equal((await success.a.files.openDoc({ path: 'notes.md' })).openedIn, 'file');
  assert.ok(success.c.callLog.some((call) => call.name === 'panel_resolve_doc' && call.arguments.path === 'notes.md'));
  assert.deepEqual(success.c.requestLog[1].request, { method: 'openai/files/open', params: { path } });
  success.a.dispose();
  const rejected = await resolvedCall(true, true);
  assert.equal(rejected.result.fallback, 'preview');
  assert.equal(rejected.result.filePath, path);
  rejected.a.dispose();
  const missing = await resolvedCall(false, false);
  assert.equal(missing.c.requestLog.length, 0);
  assert.equal(missing.result.fallback, 'preview');
  assert.equal(missing.result.filePath, path);
  missing.a.dispose();
});

test('Codex follows host theme changes without retaining colors from the earlier scheme', async (t) => {
  const dataDirectory = await createTempDir(t, 'matt-codex-theme-');
  const session = createMcpSession({ dataDirectory, codexPlugin: true, enableUi: true, env: {} });
  t.after(() => session.dispose());
  const client = createMockMcpAppClient(session, { hostContext: { theme: 'light', styles: { variables: { '--color-text-primary': '#112233' } } } });
  const adapter = createMcpAppHostAdapter({ app: client.app });
  t.after(() => adapter.dispose());
  await adapter.transport.getSession();
  assert.equal(adapter.preferences.getHostTheme().styles['--color-text-primary'], '#112233');
  const changes = [];
  t.after(adapter.preferences.subscribeHostTheme((theme) => changes.push(theme)));
  client.emitHostContextChanged({ theme: 'dark' });
  assert.deepEqual(changes.at(-1), { theme: 'dark', styles: {} });
  client.emitHostContextChanged({ styles: { variables: { '--color-text-primary': '#eeeeee' } } });
  assert.deepEqual(changes.at(-1), { theme: 'dark', styles: { '--color-text-primary': '#eeeeee' } });
});

test('MCP App adapter saves project order via app-only panel_save_project_order carrying instanceId and surfaces tool errors for rollback', async (t) => {
  const wsA = await createSampleWorkspace(t, 'save-alpha');
  const wsB = await createSampleWorkspace(t, 'save-beta');
  const dataDir = await createTempDir(t, 'matt-save-adapter-data-');
  const session = createMcpSession({ root: wsA, dataDirectory: dataDir, enableUi: true, env: {} });
  t.after(() => session.dispose());
  const client = createMockMcpAppClient(session);
  const adapter = createMcpAppHostAdapter({ app: client.app });
  t.after(() => adapter.dispose());
  const host = createHostSession(adapter);
  const lowered = (list) => list.map((root) => root.toLowerCase());

  const initial = await host.transport.getSession();
  assert.deepEqual(lowered(initial.projectOrder), [wsA.toLowerCase()]);
  const selectedB = await host.transport.selectRoot(wsB);
  assert.deepEqual(lowered(selectedB.projectOrder), [wsB.toLowerCase(), wsA.toLowerCase()]);

  const saved = await host.transport.saveProjectOrder([wsA, wsB]);
  assert.deepEqual(lowered(saved.projectOrder), [wsA.toLowerCase(), wsB.toLowerCase()]);
  assert.deepEqual(lowered(saved.recentWorkspaces), [wsB.toLowerCase(), wsA.toLowerCase()], 'MCP App 保存结果透传最新最近历史');
  const saveCall = [...client.callLog].reverse().find((entry) => entry.name === 'panel_save_project_order');
  assert.ok(saveCall, 'MCP App 适配器调用 panel_save_project_order');
  assert.deepEqual(saveCall.arguments, {
    instanceId: adapter.instanceId,
    projectOrder: [wsA, wsB],
  });
  const diskOrder = JSON.parse(await readFile(path.join(dataDir, 'project-order.json'), 'utf8'));
  assert.deepEqual(lowered(diskOrder), [wsA.toLowerCase(), wsB.toLowerCase()]);
  const sessionAfter = await host.transport.getSession();
  assert.equal(sessionAfter.root.toLowerCase(), wsB.toLowerCase(), '保存顺序不切换当前项目');
  assert.deepEqual(lowered(sessionAfter.projectOrder), [wsA.toLowerCase(), wsB.toLowerCase()]);

  // 结构错误（非字符串数组/空字符串）以工具错误回传，适配器抛出且磁盘不变。
  const beforeInvalid = await readFile(path.join(dataDir, 'project-order.json'), 'utf8');
  await assert.rejects(
    () => host.transport.saveProjectOrder('not-an-array'),
    /字符串数组/,
  );
  await assert.rejects(
    () => host.transport.saveProjectOrder([wsA, '   ']),
    /不能包含空/,
  );
  const invalidCall = [...client.callLog].reverse().find((entry) => entry.name === 'panel_save_project_order');
  assert.equal(invalidCall.arguments.instanceId, adapter.instanceId);
  assert.equal(await readFile(path.join(dataDir, 'project-order.json'), 'utf8'), beforeInvalid);

  // 真实写盘失败也经工具错误向上抛出，供客户端回滚到原顺序。
  await rm(path.join(dataDir, 'project-order.json'));
  await mkdir(path.join(dataDir, 'project-order.json'));
  await assert.rejects(
    () => host.transport.saveProjectOrder([wsB, wsA]),
    /保存项目标签顺序失败/,
  );
});

test('MCP App adapter opens Markdown in aux_pane via toggle-aux-pane and falls back cleanly on global, -32601, or errors', async (t) => {
  const ws = await createSampleWorkspace(t, 'file-open', {
    extraTickets: [{
      fileName: '02-中文 预览.md',
      content: '# 02: 中文预览测试\n\nType: task\nStatus: ready-for-agent\n\n测试正文。\n',
    }],
  });
  const dataDir = await createTempDir(t, 'matt-file-open-data-');
  let currentTime = 1_000;
  const session = createMcpSession({
    root: ws,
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

  // 1) aux_pane success path + automatic instance recovery before resolving file URI.
  const auxClient = createMockMcpAppClient(session, {
    onRequest: async () => ({}),
  });
  const auxAdapter = createMcpAppHostAdapter({ app: auxClient.app });
  t.after(() => auxAdapter.dispose());
  const auxHost = createHostSession(auxAdapter);

  const snap = await auxHost.transport.selectRoot(ws);
  const zhTicket = snap.tickets.find((item) => item.ticketNumber === '02');
  assert.ok(zhTicket);

  const openedAux = await auxHost.openMarkdownFile(zhTicket);
  assert.equal(openedAux.openedIn, 'aux_pane');
  assert.equal(openedAux.requested, true);
  assert.match(openedAux.message, /右侧辅助栏/);
  assert.equal(auxClient.requestLog.length, 1);
  assert.equal(auxClient.requestLog[0].request.method, TOGGLE_AUX_PANE_METHOD);
  assert.equal(auxClient.requestLog[0].request.params.tabType, 'fileView');
  assert.ok(auxClient.requestLog[0].request.params.uri.startsWith('file:///'));
  assert.equal(decodeURIComponent(auxClient.requestLog[0].request.params.uri).endsWith('/02-中文 预览.md'), true);

  // Expire instance and call openMarkdownFile again -> auto-recovers instance cleanly.
  currentTime += 10_000;
  const recoveredOpen = await auxHost.openMarkdownFile(zhTicket);
  assert.equal(recoveredOpen.openedIn, 'aux_pane');
  assert.equal(auxClient.requestLog.length, 2);

  // 2) global view (no side pane): host returns { isError: true } -> preview fallback + clear guidance.
  const globalClient = createMockMcpAppClient(session, {
    onRequest: async () => ({ isError: true }),
  });
  const globalAdapter = createMcpAppHostAdapter({ app: globalClient.app });
  t.after(() => globalAdapter.dispose());
  const globalHost = createHostSession(globalAdapter);
  await globalHost.transport.selectRoot(ws);

  const globalResult = await globalHost.openMarkdownFile(zhTicket);
  assert.equal(globalResult.openedIn, 'preview-fallback');
  assert.equal(globalResult.fallback, 'preview');
  assert.equal(globalResult.reason, 'no-aux-pane');
  assert.equal(globalResult.requested, false);
  assert.match(globalResult.message, /无侧边栏.*内置 Markdown 预览/);

  // 3) Host responds with JSON-RPC -32601 (method not found) -> preview fallback + clear guidance.
  const unsupportedClient = createMockMcpAppClient(session, {
    onRequest: async () => {
      const err = new Error('MCP error -32601: Method not found');
      err.code = -32601;
      throw err;
    },
  });
  const unsupportedAdapter = createMcpAppHostAdapter({ app: unsupportedClient.app });
  t.after(() => unsupportedAdapter.dispose());
  const unsupportedHost = createHostSession(unsupportedAdapter);
  await unsupportedHost.transport.selectRoot(ws);

  const unsupportedResult = await unsupportedHost.openMarkdownFile(zhTicket);
  assert.equal(unsupportedResult.openedIn, 'preview-fallback');
  assert.equal(unsupportedResult.fallback, 'preview');
  assert.equal(unsupportedResult.reason, 'method-not-supported');
  assert.equal(unsupportedResult.requested, false);
  assert.match(unsupportedResult.message, /-32601.*内置 Markdown 预览/);

  // 4) Host client without app.request method -> graceful preview fallback without throwing silently.
  const noRequestClient = createMockMcpAppClient(session, { onRequest: null });
  const noRequestAdapter = createMcpAppHostAdapter({ app: noRequestClient.app });
  t.after(() => noRequestAdapter.dispose());
  const noRequestHost = createHostSession(noRequestAdapter);
  await noRequestHost.transport.selectRoot(ws);

  const noRequestResult = await noRequestHost.openMarkdownFile(zhTicket);
  assert.equal(noRequestResult.fallback, 'preview');
  assert.equal(noRequestResult.reason, 'method-not-supported');

  // 5) Unexpected host RPC failure -> throws explicit error with fallback guidance.
  const errorClient = createMockMcpAppClient(session, {
    onRequest: async () => {
      const err = new Error('Transport disconnected');
      err.code = -32603;
      throw err;
    },
  });
  const errorAdapter = createMcpAppHostAdapter({ app: errorClient.app });
  t.after(() => errorAdapter.dispose());
  const errorHost = createHostSession(errorAdapter);
  await errorHost.transport.selectRoot(ws);

  await assert.rejects(
    () => errorHost.openMarkdownFile(zhTicket),
    /无法在侧边栏打开 Markdown 文件：Transport disconnected.*内置 Markdown 预览/,
  );
});

test('MCP App preferences persist to plugin data dir across view restarts and sync host theme & CSS vars live in system mode', async (t) => {
  const plainCwd = await createTempDir(t, 'matt-pref-cwd-');
  const dataDir = await createTempDir(t, 'matt-pref-data-');

  const createDomRecorder = () => {
    const fontSizes = {};
    const cssVars = new Map();
    let selectedTheme = null;
    let effectiveTheme = null;
    let error = '';
    return {
      fontSizes,
      cssVars,
      getSelectedTheme: () => selectedTheme,
      getEffectiveTheme: () => effectiveTheme,
      getError: () => error,
      hooks: {
        getSystemTheme: () => 'dark',
        applyFontSizeValue: (spec, value) => { fontSizes[spec.id] = value; },
        applyThemeSelection: (selected, effective) => {
          selectedTheme = selected;
          effectiveTheme = effective;
        },
        setHostCssVariable: (key, value) => { cssVars.set(key, value); },
        removeHostCssVariable: (key) => { cssVars.delete(key); },
        setError: (message) => { error = message; },
        getError: () => error,
      },
    };
  };

  // Session 1: user adjusts font sizes and switches theme to dark -> eagerly persisted to dataDir.
  const session1 = createMcpSession({
    root: plainCwd,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => session1.dispose());

  const client1 = createMockMcpAppClient(session1, {
    hostContext: {
      theme: 'light',
      styles: {
        variables: {
          '--color-background-primary': '#ffffff',
          '--color-text-primary': '#111111',
          '--font-sans': 'Inter, sans-serif',
        },
      },
    },
  });
  const adapter1 = createMcpAppHostAdapter({ app: client1.app });
  t.after(() => adapter1.dispose());
  const dom1 = createDomRecorder();
  const coord1 = createPreferenceCoordinator(createHostSession(adapter1), dom1.hooks);

  const restore1 = coord1.restore();
  const unbind1 = coord1.bindHostTheme();
  await restore1;
  assert.equal(dom1.getSelectedTheme(), 'system');
  assert.equal(dom1.getEffectiveTheme(), 'light');
  assert.equal(dom1.cssVars.get('--color-background-primary'), '#ffffff');
  assert.equal(dom1.cssVars.get('--font-sans'), 'Inter, sans-serif');

  await coord1.saveFontSize('baseFontSize', 18);
  await coord1.saveFontSize('cardTitleFontSize', 16);
  await coord1.saveFontSize('cardLabelFontSize', 13);
  await coord1.saveTheme('dark');
  assert.equal(dom1.getSelectedTheme(), 'dark');
  assert.equal(dom1.getEffectiveTheme(), 'dark');
  assert.equal(dom1.cssVars.size, 0, '手动选择暗色时必须清除宿主样式变量覆盖');
  unbind1();

  // Session 2 (simulates closing pane / restarting Antigravity / upgrading plugin): restores saved preferences from disk.
  const session2 = createMcpSession({
    root: plainCwd,
    dataDirectory: dataDir,
    enableUi: true,
    env: {},
  });
  t.after(() => session2.dispose());

  const client2 = createMockMcpAppClient(session2, {
    hostContext: {
      theme: 'dark',
      styles: {
        variables: {
          '--color-background-primary': '#181818',
          '--color-border-primary': '#333333',
        },
      },
    },
  });
  const adapter2 = createMcpAppHostAdapter({ app: client2.app });
  t.after(() => adapter2.dispose());
  const dom2 = createDomRecorder();
  const coord2 = createPreferenceCoordinator(createHostSession(adapter2), dom2.hooks);

  const restore2 = coord2.restore();
  const unbind2 = coord2.bindHostTheme();
  await restore2;

  assert.equal(dom2.fontSizes.baseFontSize, 18);
  assert.equal(dom2.fontSizes.cardTitleFontSize, 16);
  assert.equal(dom2.fontSizes.cardLabelFontSize, 13);
  assert.equal(dom2.getSelectedTheme(), 'dark');
  assert.equal(dom2.getEffectiveTheme(), 'dark');
  assert.equal(dom2.cssVars.size, 0, '恢复的手动暗色覆盖不受宿主上下文变量干扰');

  // Switch back to system ("跟随宿主") -> immediately syncs initial hostContext & subsequent hostContextChanged.
  await coord2.saveTheme('system');
  assert.equal(dom2.getSelectedTheme(), 'system');
  assert.equal(dom2.getEffectiveTheme(), 'dark');
  assert.equal(dom2.cssVars.get('--color-background-primary'), '#181818');
  assert.equal(dom2.cssVars.get('--color-border-primary'), '#333333');

  // Host switches from dark to light with a fresh variable set (omitting --color-border-primary) -> stale var is cleaned.
  client2.emitHostContextChanged({
    theme: 'light',
    styles: {
      variables: {
        '--color-background-primary': '#fafafa',
        '--color-text-primary': '#202020',
      },
    },
  });
  assert.equal(dom2.getEffectiveTheme(), 'light');
  assert.equal(dom2.cssVars.get('--color-background-primary'), '#fafafa');
  assert.equal(dom2.cssVars.get('--color-text-primary'), '#202020');
  assert.equal(dom2.cssVars.has('--color-border-primary'), false, '宿主切换主题后应清理上一主题遗留的 CSS 变量');
  client2.emitHostContextChanged({ theme: null, styles: { variables: null } });
  assert.equal(dom2.getEffectiveTheme(), 'dark');
  assert.equal(dom2.cssVars.size, 0, '宿主撤回样式信号后应清除旧变量');
  client2.emitHostContextChanged({ theme: 'light' });
  assert.equal(dom2.getEffectiveTheme(), 'light', '恢复宿主主题信号后跟随模式应重新采用宿主主题');

  // Reset persists defaults to disk so a subsequent session recovers defaults.
  await coord2.reset();
  assert.equal(dom2.fontSizes.baseFontSize, 14);
  assert.equal(dom2.fontSizes.cardTitleFontSize, 13);
  assert.equal(dom2.fontSizes.cardLabelFontSize, 10);
  assert.equal(dom2.getSelectedTheme(), 'system');
  assert.equal(dom2.getEffectiveTheme(), 'light');
  unbind2();

  const persisted = JSON.parse(await readFile(path.join(dataDir, 'ui-preferences.json'), 'utf8'));
  assert.deepEqual(persisted, {
    theme: 'system',
    baseFontSize: 14,
    cardTitleFontSize: 13,
    cardLabelFontSize: 10,
  });
});

test('MCP App adapter openDoc 经 panel_resolve_doc 在辅助栏打开项目文档，未发现的路径被拒绝，缺少 openDoc 的适配器优雅降级', async (t) => {
  const ws = await createSampleWorkspace(t, 'doc-open');
  await writeFile(path.join(ws, 'AGENTS.md'), '# Agents\n', 'utf8');
  const dataDir = await createTempDir(t, 'matt-doc-open-data-');
  const session = createMcpSession({ root: ws, dataDirectory: dataDir, enableUi: true, env: {} });
  t.after(() => session.dispose());

  const client = createMockMcpAppClient(session, { onRequest: async () => ({}) });
  const adapter = createMcpAppHostAdapter({ app: client.app });
  t.after(() => adapter.dispose());
  const host = createHostSession(adapter);
  await host.transport.selectRoot(ws);

  const opened = await host.openDocFile({ path: 'AGENTS.md', name: 'AGENTS.md' });
  assert.equal(opened.openedIn, 'aux_pane');
  assert.equal(client.requestLog.length, 1);
  assert.equal(client.requestLog[0].request.method, TOGGLE_AUX_PANE_METHOD);
  assert.ok(client.requestLog[0].request.params.uri.startsWith('file:///'));
  assert.ok(decodeURIComponent(client.requestLog[0].request.params.uri).endsWith('/AGENTS.md'));

  await assert.rejects(() => host.openDocFile({ path: '../outside.md' }));
  await assert.rejects(() => host.openDocFile({ path: '.scratch/doc-open/spec.md' }));
  await assert.rejects(() => host.openDocFile({ name: 'no-path' }), /项目文档路径/);
  assert.equal(client.requestLog.length, 1, '被拒绝的路径不得请求宿主打开');
});

test('MCP App adapter resets project order via app-only panel_reset_project_order carrying instanceId and surfaces tool errors', async (t) => {
  const wsA = await createSampleWorkspace(t, 'reset-alpha');
  const wsB = await createSampleWorkspace(t, 'reset-beta');
  const dataDir = await createTempDir(t, 'matt-reset-adapter-data-');
  const session = createMcpSession({ root: wsA, dataDirectory: dataDir, enableUi: true, env: {} });
  t.after(() => session.dispose());
  const client = createMockMcpAppClient(session);
  const adapter = createMcpAppHostAdapter({ app: client.app });
  t.after(() => adapter.dispose());
  const host = createHostSession(adapter);
  const lowered = (list) => list.map((root) => root.toLowerCase());

  const initial = await host.transport.getSession();
  assert.deepEqual(lowered(initial.projectOrder), [wsA.toLowerCase()]);
  const selectedB = await host.transport.selectRoot(wsB);
  assert.deepEqual(lowered(selectedB.projectOrder), [wsB.toLowerCase(), wsA.toLowerCase()]);
  const saved = await host.transport.saveProjectOrder([wsA, wsB]);
  assert.deepEqual(lowered(saved.projectOrder), [wsA.toLowerCase(), wsB.toLowerCase()]);

  const reset = await host.transport.resetProjectOrder();
  assert.deepEqual(lowered(reset.projectOrder), [wsB.toLowerCase(), wsA.toLowerCase()]);
  assert.deepEqual(lowered(reset.recentWorkspaces), [wsB.toLowerCase(), wsA.toLowerCase()], 'MCP App 恢复默认结果透传最新最近历史');
  const resetCall = [...client.callLog].reverse().find((entry) => entry.name === 'panel_reset_project_order');
  assert.ok(resetCall, 'MCP App 适配器调用 panel_reset_project_order');
  assert.deepEqual(resetCall.arguments, { instanceId: adapter.instanceId });
  const diskOrder = JSON.parse(await readFile(path.join(dataDir, 'project-order.json'), 'utf8'));
  assert.deepEqual(lowered(diskOrder), [wsB.toLowerCase(), wsA.toLowerCase()]);
  const sessionAfter = await host.transport.getSession();
  assert.equal(sessionAfter.root.toLowerCase(), wsB.toLowerCase(), '恢复默认顺序不切换当前项目');
  assert.deepEqual(lowered(sessionAfter.projectOrder), [wsB.toLowerCase(), wsA.toLowerCase()]);

  // 真实写盘失败经工具错误向上抛出，供客户端保持原确认顺序并报错。
  await rm(path.join(dataDir, 'project-order.json'));
  await mkdir(path.join(dataDir, 'project-order.json'));
  await assert.rejects(
    () => host.transport.resetProjectOrder(),
    /保存项目标签顺序失败/,
  );
});

test('MCP App adapter enables canOpenGitFile and routes getGitDiff to app-only panel_git_diff', async (t) => {
  const ws = await createSampleWorkspace(t, 'git-diff-mcp-adapter');
  const dataDir = await createTempDir(t, 'matt-git-diff-adapter-data-');
  const session = createMcpSession({ root: ws, dataDirectory: dataDir, enableUi: true, env: {} });
  t.after(() => session.dispose());
  const client = createMockMcpAppClient(session);
  const adapter = createMcpAppHostAdapter({ app: client.app });
  t.after(() => adapter.dispose());
  const host = createHostSession(adapter);

  assert.equal(host.canOpenGitFile, true, 'MCP Apps 宿主应启用 canOpenGitFile');
  assert.equal(typeof host.openGitFile, 'function');

  await host.transport.getSession();
  await assert.rejects(
    () => host.transport.getGitDiff({ scope: 'unstaged', path: 'README.md' }),
    /Git|仓库/,
  );
  const diffCall = [...client.callLog].reverse().find((entry) => entry.name === 'panel_git_diff');
  assert.ok(diffCall, 'MCP App 适配器应调用 panel_git_diff');
  assert.deepEqual(diffCall.arguments, {
    instanceId: adapter.instanceId,
    scope: 'unstaged',
    path: 'README.md',
  });

  // getGitStatus must omit worktreeId when null or undefined, matching the other 4 Git methods
  await host.transport.getGitStatus({ worktreeId: null });
  const nullStatusCall = [...client.callLog].reverse().find((entry) => entry.name === 'panel_git_status');
  assert.ok(nullStatusCall, 'MCP App 适配器应调用 panel_git_status');
  assert.deepEqual(nullStatusCall.arguments, { instanceId: adapter.instanceId });
  assert.equal(Object.hasOwn(nullStatusCall.arguments, 'worktreeId'), false);

  await host.transport.getGitStatus({ worktreeId: 'wt_0123456789abcdef' });
  const withWtCall = [...client.callLog].reverse().find((entry) => entry.name === 'panel_git_status');
  assert.deepEqual(withWtCall.arguments, {
    instanceId: adapter.instanceId,
    worktreeId: 'wt_0123456789abcdef',
  });
});

async function createDirtyGitRepo(t) {
  const repo = await createTempDir(t, 'matt-git-open-adapter-repo-');
  await runGit(repo, 'init', '-b', 'main');
  await runGit(repo, 'config', 'user.name', 'Test Author');
  await runGit(repo, 'config', 'user.email', 'test@example.com');
  await runGit(repo, 'config', 'core.autocrlf', 'false');
  await mkdir(path.join(repo, 'src'), { recursive: true });
  await writeFile(path.join(repo, 'README.md'), '# Repo\n', 'utf8');
  await writeFile(path.join(repo, 'src', 'app.js'), 'export const value = 1;\n', 'utf8');
  await runGit(repo, 'add', '.');
  await runGit(repo, 'commit', '-m', 'Initial commit');
  await writeFile(path.join(repo, 'src', 'app.js'), 'export const value = 2;\n', 'utf8');
  await writeFile(path.join(repo, '说明 文件.txt'), 'hello\n', 'utf8');
  return repo;
}

test('MCP App adapter opens whitelisted uncommitted Git files via panel_resolve_git_file in Antigravity and Codex hosts', async (t) => {
  const repo = await createDirtyGitRepo(t);
  const dataDir = await createTempDir(t, 'matt-git-open-adapter-data-');

  // Antigravity-style MCP App host: resolve the file through the app-only tool, then request the aux-pane file view.
  const antigravitySession = createMcpSession({ root: repo, dataDirectory: dataDir, enableUi: true, env: {} });
  t.after(() => antigravitySession.dispose());
  const antigravityClient = createMockMcpAppClient(antigravitySession, { onRequest: async () => ({}) });
  const antigravityAdapter = createMcpAppHostAdapter({ app: antigravityClient.app });
  t.after(() => antigravityAdapter.dispose());
  const antigravityHost = createHostSession(antigravityAdapter);
  await antigravityHost.transport.selectRoot(repo);

  assert.equal(antigravityHost.canOpenGitFile, true);
  const tracked = await antigravityHost.openGitFile({ path: 'src/app.js' });
  assert.equal(tracked.openedIn, 'aux_pane');
  assert.equal(tracked.requested, true);
  assert.match(tracked.message, /原文件/);
  const trackedResolveCall = [...antigravityClient.callLog].reverse().find((entry) => entry.name === 'panel_resolve_git_file');
  assert.ok(trackedResolveCall, 'Antigravity 宿主应经 panel_resolve_git_file 解析原文件');
  assert.deepEqual(trackedResolveCall.arguments, { instanceId: antigravityAdapter.instanceId, path: 'src/app.js' });
  assert.equal(antigravityClient.requestLog.length, 1);
  assert.equal(antigravityClient.requestLog[0].request.method, TOGGLE_AUX_PANE_METHOD);
  assert.equal(antigravityClient.requestLog[0].request.params.tabType, 'fileView');
  assert.ok(antigravityClient.requestLog[0].request.params.uri.startsWith('file:///'));
  assert.ok(decodeURIComponent(antigravityClient.requestLog[0].request.params.uri).endsWith('/src/app.js'));

  // Untracked files with non-ASCII and spaces are also valid uncommitted originals; URI must be properly encoded.
  const untracked = await antigravityHost.openGitFile({ path: '说明 文件.txt' });
  assert.equal(untracked.openedIn, 'aux_pane');
  assert.equal(antigravityClient.requestLog.length, 2);
  const untrackedUri = antigravityClient.requestLog[1].request.params.uri;
  assert.equal(untrackedUri.includes(' '), false);
  assert.ok(decodeURIComponent(untrackedUri).endsWith('/说明 文件.txt'));

  // An observed linked worktree resolves the original file inside that worktree when worktreeId is forwarded.
  const linkedDir = path.join(await createTempDir(t, 'matt-git-open-linked-parent-'), 'linked');
  await runGit(repo, 'worktree', 'add', '-b', 'linked-open', linkedDir);
  await writeFile(path.join(linkedDir, 'src', 'app.js'), 'export const value = 3;\n', 'utf8');
  const linkedStatus = await antigravityHost.transport.getGitStatus({});
  const linkedWorktree = linkedStatus.worktrees.find((item) => !item.isMain);
  assert.ok(linkedWorktree, '应发现关联工作树');
  const linkedOpened = await antigravityHost.openGitFile({ worktreeId: linkedWorktree.id, path: 'src/app.js' });
  assert.equal(linkedOpened.openedIn, 'aux_pane');
  const linkedResolveCall = [...antigravityClient.callLog].reverse().find((entry) => entry.name === 'panel_resolve_git_file');
  assert.deepEqual(linkedResolveCall.arguments, {
    instanceId: antigravityAdapter.instanceId,
    worktreeId: linkedWorktree.id,
    path: 'src/app.js',
  });
  assert.equal(antigravityClient.requestLog.length, 3);
  assert.ok(decodeURIComponent(antigravityClient.requestLog[2].request.params.uri).replaceAll('\\', '/').endsWith('/linked/src/app.js'));

  // Clean tracked files, path traversal, and malformed params are rejected before any host open request.
  await assert.rejects(() => antigravityHost.openGitFile({ path: 'README.md' }), /仅允许打开当前未提交变更清单中的文件/);
  await assert.rejects(() => antigravityHost.openGitFile({ path: '../outside.txt' }), /不安全|拒绝|路径/);
  await assert.rejects(() => antigravityHost.openGitFile({}), /路径/);
  assert.equal(antigravityClient.requestLog.length, 3, '被拒绝的原文件不得请求宿主打开');

  // Codex desktop plugin: resolve the file and request the host's native file-open method with the absolute path.
  const codexSession = createMcpSession({ root: repo, dataDirectory: dataDir, codexPlugin: true, enableUi: true, env: {} });
  t.after(() => codexSession.dispose());
  const codexClient = createMockMcpAppClient(codexSession, { onRequest: async () => ({}) });
  codexClient.app.getHostCapabilities = () => ({ experimental: { 'openai/files': true } });
  const codexAdapter = createMcpAppHostAdapter({ app: codexClient.app });
  t.after(() => codexAdapter.dispose());
  const codexHost = createHostSession(codexAdapter);
  await codexHost.transport.getSession();
  await codexHost.transport.selectRoot(repo);

  assert.equal(codexHost.canOpenGitFile, true);
  const codexOpened = await codexHost.openGitFile({ path: 'src/app.js' });
  assert.equal(codexOpened.openedIn, 'file');
  assert.equal(codexOpened.requested, true);
  assert.match(codexOpened.message, /已向 Codex 请求打开原文件/);
  const codexResolveCall = [...codexClient.callLog].reverse().find((entry) => entry.name === 'panel_resolve_git_file');
  assert.ok(codexResolveCall, 'Codex 宿主应经 panel_resolve_git_file 解析原文件');
  assert.deepEqual(codexResolveCall.arguments, { instanceId: codexAdapter.instanceId, path: 'src/app.js' });
  assert.equal(codexClient.requestLog.length, 1);
  assert.equal(codexClient.requestLog[0].request.method, 'openai/files/open');
  assert.equal(path.basename(codexClient.requestLog[0].request.params.path), 'app.js');

  // Codex without the file-open host capability degrades to a clear preview/copy-path message without claiming success.
  codexClient.app.getHostCapabilities = () => ({ experimental: {} });
  const fallback = await codexHost.openGitFile({ path: 'src/app.js' });
  assert.equal(fallback.openedIn, 'preview-fallback');
  assert.equal(fallback.fallback, 'preview');
  assert.equal(fallback.requested, false);
  assert.match(fallback.message, /无法打开原文件/);
  assert.match(fallback.message, /复制路径/);
  assert.equal(codexClient.requestLog.length, 1, '宿主不支持时不得发出文件打开请求');
});

test('MCP App host adapter forwards symmetric link queries with instanceId and optional worktreeId', async () => {
  assert.ok(REQUIRED_TRANSPORT_METHODS.includes('getGitCommitLinks'));
  assert.ok(REQUIRED_TRANSPORT_METHODS.includes('getGitTicketLinks'));
  const calls = [];
  const adapter = createMcpAppHostAdapter({
    instanceId: 'links-view',
    navigator: {},
    app: {
      getHostContext: () => null,
      addEventListener() {},
      removeEventListener() {},
      callServerTool: async ({ name, arguments: args }) => {
        calls.push({ name, args });
        return {
          structuredContent: { name },
          content: [{ type: 'text', text: JSON.stringify({ name }) }],
          isError: false,
        };
      },
    },
  });

  assert.deepEqual(await adapter.transport.getGitCommitLinks({ hash: 'abc1234' }), { name: 'panel_git_commit_links' });
  await adapter.transport.getGitCommitLinks({ hash: 'abc1234', worktreeId: 'wt_0123456789abcdef' });
  await adapter.transport.getGitTicketLinks({ id: 'ticket:.scratch/a/issues/01-a.md' });
  await adapter.transport.getGitTicketLinks({ id: 'ticket:.scratch/a/issues/01-a.md', worktreeId: 'wt_0123456789abcdef' });
  assert.deepEqual(calls, [
    { name: 'panel_git_commit_links', args: { instanceId: 'links-view', hash: 'abc1234' } },
    { name: 'panel_git_commit_links', args: { instanceId: 'links-view', worktreeId: 'wt_0123456789abcdef', hash: 'abc1234' } },
    { name: 'panel_git_ticket_links', args: { instanceId: 'links-view', id: 'ticket:.scratch/a/issues/01-a.md' } },
    { name: 'panel_git_ticket_links', args: { instanceId: 'links-view', worktreeId: 'wt_0123456789abcdef', id: 'ticket:.scratch/a/issues/01-a.md' } },
  ]);
});
