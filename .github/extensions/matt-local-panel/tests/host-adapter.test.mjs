import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import {
  CLIPBOARD_CHANNELS,
  DEFAULT_UI_PREFERENCES,
  REQUIRED_TRANSPORT_METHODS,
  createHostSession,
  createPreferenceCoordinator,
} from '../panel-host.mjs';
import { createHttpHostAdapter } from '../http-host-adapter.mjs';
import { createPanelServer } from '../server.mjs';
import { INSTANCE_EXPIRED_CODE, INSTANCE_HEADER_NAME } from '../tab-instance.mjs';

const extensionDirectory = path.resolve(import.meta.dirname, '..');

// 测试数据目录固定在系统临时目录（os.tmpdir() 读取 TEMP）下，
// 套件结束即删除，绝不写进扩展安装目录。
const suiteDataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-suite-data-'));
after(() => rm(suiteDataDirectory, { recursive: true, force: true }));

function createMockAdapter(overrides = {}) {
  const calls = [];
  const transport = {};
  for (const method of REQUIRED_TRANSPORT_METHODS) {
    transport[method] = async (...args) => {
      calls.push({ group: 'transport', method, args });
      return { ok: true, method, args };
    };
  }
  let recoveryProvider = null;
  const recoveryListeners = new Set();
  transport.setRecoveryRootProvider = (provider) => {
    recoveryProvider = provider;
  };
  transport.onInstanceRecovered = (listener) => {
    recoveryListeners.add(listener);
    return () => recoveryListeners.delete(listener);
  };

  let unloadHandler = null;
  let externalRootHandler = null;
  let hostThemeListener = null;

  const adapter = {
    instanceId: 'mock-instance-1',
    transport: { ...transport, ...(overrides.transport || {}) },
    clipboard: {
      writeText: async (text) => {
        calls.push({ group: 'clipboard', method: 'writeText', args: [text] });
      },
      ...(overrides.clipboard || {}),
    },
    files: {
      openMarkdown: async (item) => {
        calls.push({ group: 'files', method: 'openMarkdown', args: [item] });
        return { message: `opened ${item.id}` };
      },
      ...(overrides.files || {}),
    },
    preferences: {
      load: () => ({ values: {}, errors: [] }),
      save: (patch) => {
        calls.push({ group: 'preferences', method: 'save', args: [patch] });
      },
      reset: () => {
        calls.push({ group: 'preferences', method: 'reset', args: [] });
        return { errors: [] };
      },
      getHostTheme: () => null,
      subscribeHostTheme: (listener) => {
        hostThemeListener = listener;
        return () => {
          if (hostThemeListener === listener) hostThemeListener = null;
        };
      },
      ...(overrides.preferences || {}),
    },
    lifecycle: {
      readInitialRoot: () => ({ present: false, value: '' }),
      syncUrlRoot: (root) => {
        calls.push({ group: 'lifecycle', method: 'syncUrlRoot', args: [root] });
      },
      releaseInstance: () => {
        calls.push({ group: 'lifecycle', method: 'releaseInstance', args: [] });
      },
      subscribeUnload: (handler) => {
        unloadHandler = handler;
        return () => {
          if (unloadHandler === handler) unloadHandler = null;
        };
      },
      onExternalRootChange: (handler) => {
        externalRootHandler = handler;
        return () => {
          if (externalRootHandler === handler) externalRootHandler = null;
        };
      },
      ...(overrides.lifecycle || {}),
    },
  };

  return {
    adapter,
    calls,
    getRecoveryProvider: () => recoveryProvider,
    emitRecovered: (payload) => {
      for (const listener of recoveryListeners) listener(payload);
    },
    triggerUnload: () => unloadHandler?.(),
    emitExternalRoot: (root) => externalRootHandler?.(root),
    emitHostTheme: (theme) => hostThemeListener?.(theme),
  };
}

function createFakeDomHooks() {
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
      applyFontSizeValue: (spec, value) => {
        fontSizes[spec.id] = value;
      },
      applyThemeSelection: (selected, effective) => {
        selectedTheme = selected;
        effectiveTheme = effective;
      },
      setHostCssVariable: (name, value) => {
        cssVars.set(name, value);
      },
      removeHostCssVariable: (name) => {
        cssVars.delete(name);
      },
      setError: (message) => {
        error = message;
      },
      getError: () => error,
    },
  };
}

async function createSampleWorkspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'matt-host-adapter-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, '.scratch', 'demo', 'issues'), { recursive: true });
  await writeFile(path.join(root, '.scratch', 'demo', 'spec.md'), '# Demo Spec\n\nStatus: open\n\nSpec keyword alpha.\n', 'utf8');
  await writeFile(
    path.join(root, '.scratch', 'demo', 'issues', '01-task.md'),
    '# 1: Demo Task\n\nType: task\nStatus: ready-for-agent\n\nTask body needle.\n',
    'utf8',
  );
  await mkdir(path.join(root, '.scratch', 'handoff'), { recursive: true });
  await writeFile(path.join(root, '.scratch', 'handoff', '20261202-120000-001-demo.md'), '# Handoff\n', 'utf8');
  return root;
}

test('createHostSession validates contract and routes all five capability groups through the injected adapter', async () => {
  assert.throws(() => createHostSession(null), TypeError);
  assert.throws(() => createHostSession({ instanceId: '' }), TypeError);

  const mock = createMockAdapter();
  const host = createHostSession(mock.adapter);
  assert.equal(host.instanceId, 'mock-instance-1');

  for (const method of REQUIRED_TRANSPORT_METHODS) {
    const result = await host.transport[method]('arg1', 'arg2');
    assert.equal(result.method, method);
  }

  const clipboardResult = await host.writeClipboard('/implement');
  assert.deepEqual(clipboardResult, CLIPBOARD_CHANNELS.unknown,
    '适配器未报告通道时不得伪称浏览器或系统剪贴板成功');
  assert.deepEqual(mock.calls.at(-1), {
    group: 'clipboard',
    method: 'writeText',
    args: ['/implement'],
  });
  await assert.rejects(() => host.writeClipboard(123), TypeError);

  const reportedClipboardHost = createHostSession(createMockAdapter({
    clipboard: { writeText: async () => ({ channel: 'browser', label: '自定义浏览器剪贴板' }) },
  }).adapter);
  assert.deepEqual(await reportedClipboardHost.writeClipboard('text'), {
    channel: 'browser',
    label: '自定义浏览器剪贴板',
  });

  const opened = await host.openMarkdownFile({ id: 'obj-1', title: 'Demo' });
  assert.equal(opened.message, 'opened obj-1');

  // 适配器没有 openDoc：「打开原文件」优雅降级，不抛错也不声称已打开。
  const degraded = await host.openDocFile({ path: 'AGENTS.md' });
  assert.equal(degraded.requested, false);
  assert.equal(degraded.fallback, 'preview');
  assert.match(degraded.message, /不支持/);
  assert.match(host.openFileActionLabel({ title: 'Demo' }), /在 VS Code 中打开「Demo」Markdown 文件/);
  assert.equal(host.openFileActionTitle({ title: 'Demo' }), '在 VS Code 中打开 Markdown 文件');

  const customLabelHost = createHostSession(createMockAdapter({
    files: {
      openMarkdown: async () => ({ message: 'opened in aux pane' }),
      openActionLabel: (item) => `在侧边栏打开「${item.title}」`,
      openActionTitle: () => '在侧边栏打开 Markdown 文件',
    },
  }).adapter);
  assert.equal(customLabelHost.openFileActionLabel({ title: 'Demo' }), '在侧边栏打开「Demo」');
  assert.equal(customLabelHost.openFileActionTitle({ title: 'Demo' }), '在侧边栏打开 Markdown 文件');

  host.syncUrlRoot('D:\\work\\repo');
  const unbindUnload = host.subscribeUnload(() => host.releaseInstance());
  mock.triggerUnload();
  unbindUnload();
  assert.ok(mock.calls.some((call) => call.group === 'lifecycle' && call.method === 'syncUrlRoot'));
  assert.ok(mock.calls.some((call) => call.group === 'lifecycle' && call.method === 'releaseInstance'));

  const seenExternal = [];
  const unbindExternal = host.subscribeExternalRootChange((root) => seenExternal.push(root));
  mock.emitExternalRoot('D:\\work\\other');
  unbindExternal();
  mock.emitExternalRoot('D:\\work\\ignored');
  assert.deepEqual(seenExternal, ['D:\\work\\other']);

  const recovered = [];
  const unbindRecovered = host.onInstanceRecovered((event) => recovered.push(event));
  host.setRecoveryRootProvider(() => 'D:\\work\\repo');
  assert.equal(mock.getRecoveryProvider()(), 'D:\\work\\repo');
  mock.emitRecovered({ root: 'D:\\work\\repo' });
  unbindRecovered();
  assert.deepEqual(recovered, [{ root: 'D:\\work\\repo' }]);
});

test('clipboard contract strictly propagates failures without reporting success', async () => {
  const failing = createMockAdapter({
    clipboard: {
      writeText: async () => {
        throw new Error('沙箱禁止剪贴板写入');
      },
    },
  });
  const host = createHostSession(failing.adapter);
  await assert.rejects(() => host.writeClipboard('prompt text'), /沙箱禁止剪贴板写入/);
});

test('preference coordinator preserves synchronous HTTP init and supports async persistence with race protection', async () => {
  // 1. Synchronous load (HTTP mode): applies immediately without returning a Promise.
  const syncDom = createFakeDomHooks();
  const syncMock = createMockAdapter({
    preferences: {
      load: () => ({
        values: {
          theme: 'dark',
          baseFontSize: '16',
          cardTitleFontSize: '99', // invalid -> fallback to default + error
          cardLabelFontSize: '12',
        },
        errors: [],
      }),
      save: () => {},
    },
  });
  const syncCoordinator = createPreferenceCoordinator(createHostSession(syncMock.adapter), syncDom.hooks);
  const syncReturn = syncCoordinator.restore();
  assert.equal(syncReturn, null, 'HTTP 同步偏好读取不返回 Promise');
  assert.equal(syncDom.getSelectedTheme(), 'dark');
  assert.equal(syncDom.getEffectiveTheme(), 'dark');
  assert.equal(syncDom.fontSizes.baseFontSize, 16);
  assert.equal(syncDom.fontSizes.cardTitleFontSize, 13);
  assert.equal(syncDom.fontSizes.cardLabelFontSize, 12);
  assert.match(syncDom.getError(), /已忽略无效的卡片标题字号/);

  // 2. Asynchronous load (MCP App mode): applies defaults synchronously, hydrates untouched fields on resolve.
  let resolveLoad;
  const loadPromise = new Promise((resolve) => { resolveLoad = resolve; });
  const savedPatches = [];
  let rejectFirstSave;
  let saveCallCount = 0;

  const asyncDom = createFakeDomHooks();
  const asyncMock = createMockAdapter({
    preferences: {
      load: () => loadPromise,
      save: (patch) => {
        savedPatches.push(patch);
        saveCallCount += 1;
        if (saveCallCount === 1) {
          return new Promise((_, reject) => { rejectFirstSave = reject; });
        }
        return Promise.resolve();
      },
    },
  });
  const asyncCoordinator = createPreferenceCoordinator(createHostSession(asyncMock.adapter), asyncDom.hooks);
  const pendingRestore = asyncCoordinator.restore();
  assert.ok(pendingRestore && typeof pendingRestore.then === 'function');
  // Defaults applied immediately before async load completes.
  assert.equal(asyncDom.getSelectedTheme(), DEFAULT_UI_PREFERENCES.theme);
  assert.equal(asyncDom.fontSizes.baseFontSize, DEFAULT_UI_PREFERENCES.baseFontSize);

  // User changes baseFontSize while async load is still in flight.
  const firstSave = asyncCoordinator.saveFontSize('baseFontSize', 18);
  assert.equal(asyncDom.fontSizes.baseFontSize, 18);

  // Async load resolves with older baseFontSize=15 and theme='dark': must NOT clobber user's 18, MUST apply theme='dark'.
  resolveLoad({ theme: 'dark', baseFontSize: 15, cardTitleFontSize: 15, cardLabelFontSize: 11 });
  await pendingRestore;
  assert.equal(asyncDom.fontSizes.baseFontSize, 18, '用户交互期间改动过的字号不被迟到的异步读取覆盖');
  assert.equal(asyncDom.fontSizes.cardTitleFontSize, 15);
  assert.equal(asyncDom.fontSizes.cardLabelFontSize, 11);
  assert.equal(asyncDom.getSelectedTheme(), 'dark');

  // Newer save succeeds before older save rejects -> stale rejection must not overwrite cleared error.
  const secondSave = asyncCoordinator.saveFontSize('baseFontSize', 19);
  await secondSave;
  rejectFirstSave(new Error('network timeout'));
  await firstSave;
  assert.equal(asyncDom.getError(), '');

  // Explicit async failure on latest save reports clear message.
  const failingAsyncDom = createFakeDomHooks();
  const failingAsyncMock = createMockAdapter({
    preferences: {
      load: () => Promise.resolve({}),
      save: () => Promise.reject(new Error('disk full')),
    },
  });
  const failingCoordinator = createPreferenceCoordinator(createHostSession(failingAsyncMock.adapter), failingAsyncDom.hooks);
  await failingCoordinator.saveTheme('light');
  assert.match(failingAsyncDom.getError(), /外观风格已切换，但无法保存设置：disk full/);

  // Stale async reset rejection must not overwrite error cleared by a subsequent save.
  let rejectReset;
  const resetRaceDom = createFakeDomHooks();
  const resetRaceMock = createMockAdapter({
    preferences: {
      load: () => ({ values: {}, errors: [] }),
      reset: () => new Promise((_, reject) => { rejectReset = reject; }),
      save: () => Promise.resolve(),
    },
  });
  const resetRaceCoordinator = createPreferenceCoordinator(createHostSession(resetRaceMock.adapter), resetRaceDom.hooks);
  const pendingReset = resetRaceCoordinator.reset();
  await resetRaceCoordinator.saveTheme('dark');
  rejectReset(new Error('stale reset timeout'));
  await pendingReset;
  assert.equal(resetRaceDom.getError(), '', '晚于后续保存结束的旧 reset 拒绝不得覆盖最新状态');
});

test('preference coordinator tracks host theme and safe CSS variables only in system mode', () => {
  const dom = createFakeDomHooks();
  const mock = createMockAdapter({
    preferences: {
      load: () => ({ values: { theme: 'system' }, errors: [] }),
      save: () => {},
      getHostTheme: () => ({
        theme: 'dark',
        styles: {
          '--page': '#111111',
          '--surface': 'url(https://evil.example/a.png)',     // unsafe url() -> must be rejected
          '--ink': 'image-set(url(a.png) 1x)',                // unsafe image-set() -> must be rejected
          '--accent': '#15803D; background: red',             // unsafe semicolon -> must be rejected
          '--muted': '#666\u0000',                            // control char -> must be rejected
          '--base-font-size': '99px',                         // reserved: must be ignored
          'background-color': 'red',                          // non custom property: must be ignored
        },
      }),
    },
  });

  const coordinator = createPreferenceCoordinator(createHostSession(mock.adapter), dom.hooks);
  coordinator.restore();
  const unbind = coordinator.bindHostTheme();

  assert.equal(dom.getSelectedTheme(), 'system');
  assert.equal(dom.getEffectiveTheme(), 'dark');
  assert.equal(dom.cssVars.get('--page'), '#111111');
  assert.equal(dom.cssVars.has('--surface'), false);
  assert.equal(dom.cssVars.has('--ink'), false);
  assert.equal(dom.cssVars.has('--accent'), false);
  assert.equal(dom.cssVars.has('--muted'), false);
  assert.equal(dom.cssVars.has('--base-font-size'), false);
  assert.equal(dom.cssVars.has('background-color'), false);

  // Host switches theme to light and swaps CSS variables.
  mock.emitHostTheme({ theme: 'light', styles: { '--surface': '#ffffff' } });
  assert.equal(dom.getEffectiveTheme(), 'light');
  assert.equal(dom.cssVars.has('--page'), false, '宿主移除的旧变量应被清理');
  assert.equal(dom.cssVars.get('--surface'), '#ffffff');

  // User explicitly picks dark: overrides host theme and clears host CSS variables.
  coordinator.saveTheme('dark');
  assert.equal(dom.getSelectedTheme(), 'dark');
  assert.equal(dom.getEffectiveTheme(), 'dark');
  assert.equal(dom.cssVars.size, 0);

  // Host changes while user has explicit dark: must stay dark without injecting host vars.
  mock.emitHostTheme({ theme: 'light', styles: { '--page': '#eeeeee' } });
  assert.equal(dom.getEffectiveTheme(), 'dark');
  assert.equal(dom.cssVars.size, 0);

  // Switching back to system immediately applies latest host theme and variables.
  coordinator.saveTheme('system');
  assert.equal(dom.getEffectiveTheme(), 'light');
  assert.equal(dom.cssVars.get('--page'), '#eeeeee');

  unbind();
});

test('system theme follows OS when the host has no theme and manual choices take precedence', async () => {
  const mock = createMockAdapter();
  const dom = createFakeDomHooks();
  let systemTheme = 'light';
  let systemListener;
  dom.hooks.getSystemTheme = () => systemTheme;
  dom.hooks.subscribeSystemTheme = (listener) => {
    systemListener = listener;
    return () => { systemListener = null; };
  };
  const coordinator = createPreferenceCoordinator(createHostSession(mock.adapter), dom.hooks);
  await coordinator.restore();
  const unbind = coordinator.bindHostTheme();
  assert.equal(dom.getEffectiveTheme(), 'light');
  systemTheme = 'dark';
  systemListener();
  assert.equal(dom.getEffectiveTheme(), 'dark');
  await coordinator.saveTheme('light');
  systemListener();
  assert.equal(dom.getEffectiveTheme(), 'light');
  await coordinator.saveTheme('system');
  assert.equal(dom.getEffectiveTheme(), 'dark');
  systemTheme = null;
  systemListener();
  assert.equal(dom.getEffectiveTheme(), null);
  unbind();
  assert.equal(systemListener, null);
});

test('host theme withdrawal returns system mode to OS and a restored host signal takes precedence again', async () => {
  const mock = createMockAdapter();
  const dom = createFakeDomHooks();
  dom.hooks.getSystemTheme = () => 'light';
  const coordinator = createPreferenceCoordinator(createHostSession(mock.adapter), dom.hooks);
  await coordinator.restore();
  coordinator.bindHostTheme();
  mock.emitHostTheme({ theme: 'dark', styles: { '--host-surface': '#222' } });
  assert.equal(dom.getEffectiveTheme(), 'dark');
  mock.emitHostTheme(null);
  assert.equal(dom.getEffectiveTheme(), 'light');
  assert.equal(dom.cssVars.has('--host-surface'), false);
  mock.emitHostTheme({ theme: 'dark' });
  assert.equal(dom.getEffectiveTheme(), 'dark');
  await coordinator.saveTheme('light');
  mock.emitHostTheme(null);
  assert.equal(dom.getEffectiveTheme(), 'light', '手动主题不受宿主信号撤回影响');
});

test('default HTTP host adapter preserves all HTTP endpoints, payloads, instance headers, preferences endpoints, URL sync, clipboard and unload', async (t) => {
  const root = await createSampleWorkspace(t);
  const openedDirs = [];
  const openedFiles = [];
  const skillProbeDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-http-skill-probe-'));
  t.after(() => rm(skillProbeDirectory, { recursive: true, force: true }));
  await mkdir(path.join(skillProbeDirectory, 'to-tickets'), { recursive: true });
  const panel = await createPanelServer({
    dataDirectory: suiteDataDirectory,
    sessionWorkingDirectory: root,
    env: {},
    skillProbeDirectory,
    openDirectory: async (dir) => { openedDirs.push(dir); },
    openFile: async (filePath) => { openedFiles.push(filePath); },
  });
  t.after(() => panel.close());

  const origin = new URL(panel.url).origin;
  const recordedRequests = [];
  const clipboardWrites = [];
  const historyCalls = [];
  const beacons = [];
  const pagehideListeners = [];

  const locationObj = {
    href: `${origin}/?root=${encodeURIComponent(root)}`,
    pathname: '/',
    search: `?root=${encodeURIComponent(root)}`,
  };
  const historyObj = {
    replaceState(_state, _title, nextUrl) {
      historyCalls.push(nextUrl);
      const parsed = new URL(nextUrl, origin);
      locationObj.href = parsed.href;
      locationObj.pathname = parsed.pathname;
      locationObj.search = parsed.search;
    },
  };
  const navigatorObj = {
    clipboard: {
      writeText: async (text) => { clipboardWrites.push(text); },
    },
    sendBeacon: (endpoint, body) => {
      beacons.push({ endpoint, body });
      return true;
    },
  };
  const windowObj = {
    addEventListener(event, handler) {
      if (event === 'pagehide') pagehideListeners.push(handler);
    },
    removeEventListener(event, handler) {
      const idx = pagehideListeners.indexOf(handler);
      if (idx >= 0) pagehideListeners.splice(idx, 1);
    },
  };

  const adapter = createHttpHostAdapter({
    instanceId: 'http-tab-test',
    fetch: (endpoint, init) => {
      recordedRequests.push({ endpoint, method: init.method, headers: init.headers, body: init.body });
      return fetch(new URL(endpoint, origin), {
        ...init,
        headers: {
          ...init.headers,
          Origin: origin,
          'Sec-Fetch-Site': 'same-origin',
        },
      });
    },
    location: locationObj,
    history: historyObj,
    navigator: navigatorObj,
    window: windowObj,
  });

  const host = createHostSession(adapter);

  // Initial URL root & sync
  assert.deepEqual(host.readInitialRoot(), { present: true, value: root });
  host.syncUrlRoot(null);
  assert.deepEqual(historyCalls, ['/']);

  // Core HTTP transport endpoints
  const session = await host.transport.getSession();
  assert.equal(session.root, root);
  assert.deepEqual(session.projectOrder, [root], 'HTTP 会话读取不丢 projectOrder');
  assert.deepEqual(session.recentWorkspaces, [root], 'HTTP 会话读取不丢 recentWorkspaces');

  const selected = await host.transport.selectRoot(root);
  assert.equal(selected.root, root);
  assert.equal(selected.tickets.length, 1);
  assert.deepEqual(selected.projectOrder, [root], 'HTTP 选择根目录响应不丢 projectOrder');
  assert.deepEqual(selected.recentWorkspaces, [root]);

  const refreshed = await host.transport.refresh();
  assert.equal(refreshed.root, root);

  const read = await host.transport.readObject(selected.tickets[0].id);
  assert.match(read.markdown, /Task body needle/);

  const searched = await host.transport.search('needle');
  assert.equal(searched.totalHits, 1);

  const dirs = await host.transport.listDirectories(root);
  assert.equal(dirs.path, root);

  const openedWs = await host.transport.openWorkspace();
  assert.equal(openedWs.root, root);
  assert.deepEqual(openedDirs, [root]);

  const openedFile = await host.openMarkdownFile(selected.tickets[0]);
  assert.ok(openedFile.message);
  assert.equal(openedFiles.length, 1);

  const handoff = await host.transport.getHandoff();
  assert.equal(handoff.file, '20261202-120000-001-demo.md');

  const recents = await host.transport.listRecentWorkspaces();
  assert.ok(Array.isArray(recents.workspaces));

  const templateCfg = await host.transport.getPromptTemplateConfig();
  assert.ok(templateCfg.config);

  const templates = await host.transport.getPromptTemplates();
  assert.ok(Array.isArray(templates.items) && templates.items.length > 0);

  const previewed = await host.transport.previewPromptTemplate(templates.items[0].id, templates.items[0].text);
  assert.equal(typeof previewed.text, 'string');

  const skills = await host.transport.listSkills();
  assert.ok(skills.skills.length > 0);
  assert.equal(skills.environment.provenance, 'explicit', 'HTTP host adapter 原样透传环境信封');
  assert.equal(
    path.resolve(skills.environment.skillsDirectory),
    path.resolve(skillProbeDirectory),
    'HTTP host adapter 透传已解析的探测目录',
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
  assert.deepEqual(
    skills,
    await (await fetch(`${origin}/api/skills`)).json(),
    'host adapter 返回的环境信封与直接请求 HTTP 端点完全一致',
  );

  const skillDetail = await host.transport.getSkillDetail('implement', 'zh');
  assert.equal(skillDetail.lang, 'zh');

  // All requests carried the exact X-Panel-Instance header.
  assert.ok(recordedRequests.length >= 14);
  for (const req of recordedRequests) {
    assert.equal(req.headers[INSTANCE_HEADER_NAME], 'http-tab-test', `${req.method} ${req.endpoint}`);
  }

  // Clipboard success & unavailable error
  const httpClipboardResult = await host.writeClipboard('/implement');
  assert.deepEqual(httpClipboardResult, CLIPBOARD_CHANNELS.browser);
  assert.deepEqual(clipboardWrites, ['/implement']);

  const noClipboardHost = createHostSession(createHttpHostAdapter({
    instanceId: 'no-clip',
    navigator: {},
  }));
  await assert.rejects(() => noClipboardHost.writeClipboard('abc'), /未提供剪贴板写入能力/);

  // Preferences read and write the server-side disk source, not browser storage.
  const loadedPrefs = await host.preferences.load();
  assert.deepEqual(loadedPrefs, DEFAULT_UI_PREFERENCES);

  const savedPrefs = await host.preferences.save({ theme: 'dark', cardLabelFontSize: 12 });
  const expectedPrefs = { ...DEFAULT_UI_PREFERENCES, theme: 'dark', cardLabelFontSize: 12 };
  assert.deepEqual(savedPrefs, expectedPrefs, 'save 透传服务端返回的完整偏好');
  assert.deepEqual(await (await fetch(`${origin}/api/preferences`)).json(), expectedPrefs);

  const resetResult = await host.preferences.reset();
  assert.deepEqual(resetResult, DEFAULT_UI_PREFERENCES, 'reset 提交并透传全量默认偏好');
  assert.deepEqual(await (await fetch(`${origin}/api/preferences`)).json(), DEFAULT_UI_PREFERENCES);

  const prefsRequests = recordedRequests.filter((req) => req.endpoint === '/api/preferences');
  assert.deepEqual(prefsRequests.map((req) => req.method), ['GET', 'POST', 'POST']);
  assert.deepEqual(JSON.parse(prefsRequests[1].body), { theme: 'dark', cardLabelFontSize: 12 });
  assert.deepEqual(JSON.parse(prefsRequests[2].body), { ...DEFAULT_UI_PREFERENCES });

  // system 主题仍由宿主明暗驱动，不经过偏好端点。
  assert.equal(adapter.preferences.getHostTheme(), null);
  assert.equal(typeof adapter.preferences.subscribeHostTheme(() => {}), 'function');

  // Unload lifecycle releases instance via sendBeacon
  const unbindUnload = host.subscribeUnload(() => host.releaseInstance());
  assert.equal(pagehideListeners.length, 1);
  pagehideListeners[0]();
  assert.equal(beacons.length, 1);
  assert.equal(beacons[0].endpoint, '/api/instance/release');
  const beaconText = await beacons[0].body.text();
  assert.deepEqual(JSON.parse(beaconText), { instanceId: 'http-tab-test' });
  unbindUnload();
  assert.equal(pagehideListeners.length, 0);
});

test('HTTP host adapter deduplicates INSTANCE_EXPIRED recovery, notifies listeners, and surfaces remount failures', async () => {
  let selectRootCalls = 0;
  let refreshExpiredOnce = true;
  let searchExpiredOnce = true;

  const mockFetch = async (endpoint, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    if (endpoint === '/api/select-root') {
      selectRootCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (body.root === 'D:\\broken') {
        return { ok: false, status: 400, json: async () => ({ error: '目录不存在' }) };
      }
      return { ok: true, status: 200, json: async () => ({ root: body.root, parents: [], tickets: [], errors: [] }) };
    }
    if (endpoint === '/api/refresh' && refreshExpiredOnce) {
      refreshExpiredOnce = false;
      return { ok: false, status: 409, json: async () => ({ code: INSTANCE_EXPIRED_CODE, error: 'expired' }) };
    }
    if (endpoint === '/api/search' && searchExpiredOnce) {
      searchExpiredOnce = false;
      return { ok: false, status: 409, json: async () => ({ code: INSTANCE_EXPIRED_CODE, error: 'expired' }) };
    }
    return { ok: true, status: 200, json: async () => ({ endpoint, ok: true }) };
  };

  let currentRoot = 'D:\\valid-project';
  const recoveredEvents = [];
  const host = createHostSession(createHttpHostAdapter({
    instanceId: 'recover-tab',
    fetch: mockFetch,
    location: { href: 'http://127.0.0.1/', pathname: '/', search: '' },
    history: { replaceState() {} },
    navigator: {},
    window: {},
  }));
  host.setRecoveryRootProvider(() => currentRoot);
  host.onInstanceRecovered(() => {
    throw new Error('observer error must not fail recovery');
  });
  host.onInstanceRecovered((event) => recoveredEvents.push(event));

  // Two concurrent expired requests trigger only ONE deduplicated select-root remount, then both succeed.
  const [refreshRes, searchRes] = await Promise.all([
    host.transport.refresh(),
    host.transport.search('hello'),
  ]);
  assert.equal(selectRootCalls, 1, '并发实例过期只触发一次去重重挂');
  assert.equal(refreshRes.endpoint, '/api/refresh');
  assert.equal(searchRes.endpoint, '/api/search');
  assert.equal(recoveredEvents.length, 1);
  assert.equal(recoveredEvents[0].root, 'D:\\valid-project');

  // When remount fails, throws explicit recovery failure message without infinite retry.
  currentRoot = 'D:\\broken';
  refreshExpiredOnce = true;
  await assert.rejects(
    () => host.transport.refresh(),
    /工作区目录已不可用，无法自动恢复：目录不存在/,
  );
  assert.equal(selectRootCalls, 2);
});

test('HTTP host adapter sends remove with the view instance header and returns workspaces/projectOrder', async (t) => {
  const root = await createSampleWorkspace(t);
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-http-remove-data-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const panel = await createPanelServer({ dataDirectory, sessionWorkingDirectory: root, env: {} });
  t.after(() => panel.close());
  const origin = new URL(panel.url).origin;
  const recordedRequests = [];
  const adapter = createHttpHostAdapter({
    instanceId: 'http-remove-tab',
    fetch: (endpoint, init) => {
      recordedRequests.push({ endpoint, method: init.method, headers: init.headers, body: init.body });
      return fetch(new URL(endpoint, origin), {
        ...init,
        headers: { ...init.headers, Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      });
    },
    location: { href: `${origin}/`, pathname: '/', search: '' },
    history: { replaceState() {} },
    navigator: {},
    window: {},
  });
  const host = createHostSession(adapter);
  const session = await host.transport.getSession();
  assert.equal(session.root, root);

  const removed = await host.transport.removeRecentWorkspace(root);
  assert.deepEqual(removed.workspaces, []);
  assert.deepEqual(removed.projectOrder, [session.root], '当前项目被移除后仍留在该实例的候选与原位');
  const removeRequest = recordedRequests.find((req) => req.endpoint === '/api/recent-workspaces/remove');
  assert.ok(removeRequest, 'HTTP 适配器经 /api/recent-workspaces/remove 移除');
  assert.equal(removeRequest.method, 'POST');
  assert.equal(removeRequest.headers[INSTANCE_HEADER_NAME], 'http-remove-tab');
  assert.deepEqual(JSON.parse(removeRequest.body), { root });
});

test('HTTP host adapter saves complete project order through /api/project-order with the instance header, adopts the response and propagates failures', async (t) => {
  assert.ok(REQUIRED_TRANSPORT_METHODS.includes('saveProjectOrder'), '宿主传输契约要求 saveProjectOrder');
  const rootA = await createSampleWorkspace(t);
  const rootB = await createSampleWorkspace(t);
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-http-order-data-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const panel = await createPanelServer({ dataDirectory, env: {} });
  t.after(() => panel.close());
  const origin = new URL(panel.url).origin;
  const recordedRequests = [];
  const adapter = createHttpHostAdapter({
    instanceId: 'http-order-tab',
    fetch: (endpoint, init) => {
      recordedRequests.push({ endpoint, method: init.method, headers: init.headers, body: init.body });
      return fetch(new URL(endpoint, origin), {
        ...init,
        headers: { ...init.headers, Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      });
    },
    location: { href: `${origin}/`, pathname: '/', search: '' },
    history: { replaceState() {} },
    navigator: {},
    window: {},
  });
  const host = createHostSession(adapter);

  const selectedA = await host.transport.selectRoot(rootA);
  assert.equal(selectedA.root, rootA);
  const selectedB = await host.transport.selectRoot(rootB);
  assert.deepEqual(selectedB.projectOrder, [rootB, rootA]);

  const saved = await host.transport.saveProjectOrder([rootA, rootB]);
  assert.deepEqual(saved.projectOrder, [rootA, rootB]);
  assert.deepEqual(saved.recentWorkspaces, [rootB, rootA], '保存响应带回最新最近历史供可能陈旧的界面采用');
  const saveRequest = [...recordedRequests].reverse().find((req) => req.endpoint === '/api/project-order');
  assert.ok(saveRequest, 'HTTP 适配器经 /api/project-order 保存顺序');
  assert.equal(saveRequest.method, 'POST');
  assert.equal(saveRequest.headers[INSTANCE_HEADER_NAME], 'http-order-tab');
  assert.deepEqual(JSON.parse(saveRequest.body), { projectOrder: [rootA, rootB] });
  assert.deepEqual(JSON.parse(await readFile(path.join(dataDirectory, 'project-order.json'), 'utf8')), [rootA, rootB]);

  // 写盘失败必须作为适配器错误向上抛出，供客户端回滚。
  await rm(path.join(dataDirectory, 'project-order.json'));
  await mkdir(path.join(dataDirectory, 'project-order.json'));
  await assert.rejects(
    () => host.transport.saveProjectOrder([rootB, rootA]),
    /保存项目标签顺序失败/,
  );
  const saveAttempts = recordedRequests.filter((req) => req.endpoint === '/api/project-order');
  assert.equal(saveAttempts.length, 2, '成功保存与失败保存各发一次完整的 /api/project-order 请求');
  assert.equal(saveAttempts[1].headers[INSTANCE_HEADER_NAME], 'http-order-tab');
  assert.deepEqual(JSON.parse(saveAttempts[1].body), { projectOrder: [rootB, rootA] });
});

test('HTTP host adapter preference failures surface readable errors instead of falling back to defaults', async () => {
  const mockFetch = async (endpoint) => ({
    ok: false,
    status: endpoint === '/api/preferences' ? 500 : 404,
    json: async () => ({ error: `保存失败：磁盘只读（${endpoint}）` }),
  });
  const adapter = createHttpHostAdapter({
    instanceId: 'prefs-error',
    fetch: mockFetch,
    navigator: {},
    window: {},
  });

  await assert.rejects(() => adapter.preferences.load(), /保存失败：磁盘只读/);
  await assert.rejects(() => adapter.preferences.save({ theme: 'dark' }), /保存失败：磁盘只读/);
  await assert.rejects(() => adapter.preferences.reset(), /保存失败：磁盘只读/);

  const garbage = createHttpHostAdapter({
    instanceId: 'prefs-garbage',
    fetch: async () => ({ ok: true, status: 200, json: async () => { throw new Error('not json'); } }),
    navigator: {},
    window: {},
  });
  await assert.rejects(() => garbage.preferences.load(), /无法识别的响应/);
});

test('preference coordinator surfaces a rejected async load while keeping defaults applied', async () => {
  const dom = createFakeDomHooks();
  const mock = createMockAdapter({
    preferences: {
      load: () => Promise.reject(new Error('网络中断')),
      save: () => {},
    },
  });
  const coordinator = createPreferenceCoordinator(createHostSession(mock.adapter), dom.hooks);
  const pending = coordinator.restore();
  assert.ok(pending && typeof pending.then === 'function');

  // 默认值先同步生效，读取失败不得把界面留在「看起来正常」的状态。
  assert.equal(dom.getSelectedTheme(), DEFAULT_UI_PREFERENCES.theme);
  assert.equal(dom.fontSizes.baseFontSize, DEFAULT_UI_PREFERENCES.baseFontSize);

  await pending;
  assert.match(dom.getError(), /无法读取界面偏好：网络中断/);
  // 报错不应回退已生效的默认值。
  assert.equal(dom.fontSizes.baseFontSize, DEFAULT_UI_PREFERENCES.baseFontSize);
  assert.equal(dom.fontSizes.cardTitleFontSize, DEFAULT_UI_PREFERENCES.cardTitleFontSize);
  assert.equal(dom.getSelectedTheme(), DEFAULT_UI_PREFERENCES.theme);
});

test('preference coordinator keeps user-edited values on a rejected async load and still reports the error', async () => {
  let rejectLoad;
  const dom = createFakeDomHooks();
  const mock = createMockAdapter({
    preferences: {
      load: () => new Promise((_, reject) => { rejectLoad = reject; }),
      save: () => Promise.resolve(),
    },
  });
  const coordinator = createPreferenceCoordinator(createHostSession(mock.adapter), dom.hooks);
  const pending = coordinator.restore();

  // 用户在读取返回前改了值：错误仍要报出，但用户刚设置的值不能被默认值覆盖。
  await coordinator.saveFontSize('cardLabelFontSize', 13);
  assert.equal(dom.fontSizes.cardLabelFontSize, 13);

  rejectLoad(new Error('连接被拒绝'));
  await pending;
  assert.match(dom.getError(), /无法读取界面偏好：连接被拒绝/);
  assert.equal(dom.fontSizes.cardLabelFontSize, 13, '用户已改动的字段不被失败后的默认值回写');
  assert.equal(dom.fontSizes.baseFontSize, DEFAULT_UI_PREFERENCES.baseFontSize);
});

test('previewFontSize updates the DOM and marks the field touched without persisting', async () => {
  const dom = createFakeDomHooks();
  const savedPatches = [];
  let resolveLoad;
  const mock = createMockAdapter({
    preferences: {
      load: () => new Promise((resolve) => { resolveLoad = resolve; }),
      save: (patch) => { savedPatches.push(patch); },
      reset: () => ({ errors: [] }),
    },
  });
  const coordinator = createPreferenceCoordinator(createHostSession(mock.adapter), dom.hooks);
  const pending = coordinator.restore();

  // 拖动过程中的即时反馈：界面立刻变，但一次请求都不发。
  assert.equal(coordinator.previewFontSize('baseFontSize', 17), 17);
  assert.equal(dom.fontSizes.baseFontSize, 17);
  assert.deepEqual(savedPatches, []);

  // 越界输入不改界面，也不算用户改动。
  assert.equal(coordinator.previewFontSize('baseFontSize', 99), null);
  assert.equal(dom.fontSizes.baseFontSize, 17);

  // 迟到的异步读取不得覆盖正在拖动的字段。
  resolveLoad({ baseFontSize: 12, cardTitleFontSize: 18 });
  await pending;
  assert.equal(dom.fontSizes.baseFontSize, 17);
  assert.equal(dom.fontSizes.cardTitleFontSize, 18);

  // 防抖计时结束后才真正落盘，且只发一次。
  await coordinator.saveFontSize('baseFontSize', 17);
  assert.deepEqual(savedPatches, [{ baseFontSize: 17 }]);
});

test('client.js debounces font-size persistence and flushes it on change, pointerup and blur', async () => {
  const clientSource = await readFile(path.join(extensionDirectory, 'client.js'), 'utf8');
  assert.match(clientSource, /const FONT_SIZE_SAVE_DEBOUNCE_MS = 200;/, '字号落盘必须有约 200ms 的防抖窗口');
  assert.match(clientSource, /createDebounce\(FONT_SIZE_SAVE_DEBOUNCE_MS/, '防抖应复用 card-search-debounce 的计时器');
  for (const eventName of ['change', 'pointerup', 'blur']) {
    assert.match(clientSource, new RegExp(`'${eventName}'`), `${eventName} 必须立即落盘，保证最后一次取值不丢失`);
  }
  assert.match(clientSource, /debounce\.flush\(\)/, '收尾事件应调用 flush 而不是重新排期');
});

test('client.js core controller contains no direct browser network, storage, clipboard, URL or unload calls', async () => {
  const clientSource = await readFile(path.join(extensionDirectory, 'client.js'), 'utf8');
  assert.doesNotMatch(clientSource, /\bfetch\s*\(/, 'client.js 不得直接调用 fetch');
  assert.doesNotMatch(clientSource, /\blocalStorage\b/, 'client.js 不得直接访问 localStorage');
  assert.doesNotMatch(clientSource, /navigator\.clipboard/, 'client.js 不得直接调用 navigator.clipboard');
  assert.doesNotMatch(clientSource, /history\.replaceState/, 'client.js 不得直接修改地址栏 history');
  assert.doesNotMatch(clientSource, /window\.location/, 'client.js 不得直接读取 window.location');
  assert.doesNotMatch(clientSource, /sendBeacon/, 'client.js 不得直接调用 sendBeacon');
  assert.doesNotMatch(clientSource, /'pagehide'|"pagehide"/, 'client.js 不得直接绑定 pagehide 释放逻辑');
  assert.doesNotMatch(clientSource, /\/api\//, 'client.js 不得硬编码 HTTP /api/ 路径');
  assert.doesNotMatch(clientSource, /matt-local-panel\.(?:theme|font-size|card-)/, 'client.js 不得残留旧存储键字面量');
});

test('http-host-adapter.mjs routes theme and font-size preferences through /api/preferences without browser storage', async () => {
  const adapterSource = await readFile(path.join(extensionDirectory, 'http-host-adapter.mjs'), 'utf8');
  assert.doesNotMatch(adapterSource, /\blocalStorage\b/, 'HTTP 适配器不得访问 localStorage');
  assert.doesNotMatch(adapterSource, /getItem|setItem/, 'HTTP 适配器不得使用存储读写');
  assert.doesNotMatch(adapterSource, /HTTP_PREFERENCE_STORAGE_KEYS/, '存储键定义应已删除');
  assert.doesNotMatch(adapterSource, /matt-local-panel\.(?:theme|font-size|card-)/, '不得残留旧存储键字面量');
  assert.doesNotMatch(adapterSource, /\bresolveStorage\b/, '存储解析逻辑应已删除');
  assert.match(adapterSource, /\/api\/preferences/, 'HTTP 适配器必须调用偏好端点');
  assert.match(adapterSource, /getHostTheme/, 'system 主题宿主跟随能力必须保留');
  assert.match(adapterSource, /subscribeHostTheme/, 'system 主题宿主跟随能力必须保留');

  // 字号偏好规格里已无 storageKey：偏好统一走数据目录，旧 localStorage 键名不得复活。
  const hostSource = await readFile(path.join(extensionDirectory, 'panel-host.mjs'), 'utf8');
  assert.doesNotMatch(hostSource, /\bstorageKey\b/, 'FONT_SIZE_SPECS 不应再有无人读取的 storageKey 字段');
  assert.doesNotMatch(hostSource, /matt-local-panel\.(?:theme|font-size|card-)/, 'panel-host.mjs 不得残留旧存储键字面量');
});

test('HTTP host adapter resets project order through /api/project-order/reset with the instance header, adopts the server default and propagates failures', async (t) => {
  assert.ok(REQUIRED_TRANSPORT_METHODS.includes('resetProjectOrder'), '宿主传输契约要求 resetProjectOrder');
  const rootA = await createSampleWorkspace(t);
  const rootB = await createSampleWorkspace(t);
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), 'matt-http-reset-data-'));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const panel = await createPanelServer({ dataDirectory, env: {} });
  t.after(() => panel.close());
  const origin = new URL(panel.url).origin;
  const recordedRequests = [];
  const adapter = createHttpHostAdapter({
    instanceId: 'http-reset-tab',
    fetch: (endpoint, init) => {
      recordedRequests.push({ endpoint, method: init.method, headers: init.headers, body: init.body });
      return fetch(new URL(endpoint, origin), {
        ...init,
        headers: { ...init.headers, Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      });
    },
    location: { href: `${origin}/`, pathname: '/', search: '' },
    history: { replaceState() {} },
    navigator: {},
    window: {},
  });
  const host = createHostSession(adapter);

  await host.transport.selectRoot(rootA);
  await host.transport.selectRoot(rootB);
  const saved = await host.transport.saveProjectOrder([rootA, rootB]);
  assert.deepEqual(saved.projectOrder, [rootA, rootB]);

  const reset = await host.transport.resetProjectOrder();
  assert.deepEqual(reset.projectOrder, [rootB, rootA], 'the adapter returns the default derived from latest recent history');
  assert.deepEqual(reset.recentWorkspaces, [rootB, rootA], '恢复默认响应也带回最新最近历史');
  const resetRequest = [...recordedRequests].reverse().find((req) => req.endpoint === '/api/project-order/reset');
  assert.ok(resetRequest, 'HTTP 适配器经 /api/project-order/reset 恢复默认顺序');
  assert.equal(resetRequest.method, 'POST');
  assert.equal(resetRequest.headers[INSTANCE_HEADER_NAME], 'http-reset-tab');
  assert.deepEqual(JSON.parse(resetRequest.body), {});
  assert.deepEqual(JSON.parse(await readFile(path.join(dataDirectory, 'project-order.json'), 'utf8')), [rootB, rootA]);

  // 写盘失败必须作为适配器错误向上抛出，供客户端保持原顺序并报错。
  await rm(path.join(dataDirectory, 'project-order.json'));
  await mkdir(path.join(dataDirectory, 'project-order.json'));
  await assert.rejects(
    () => host.transport.resetProjectOrder(),
    /保存项目标签顺序失败/,
  );
});

test('HTTP host adapter getGitStatus preserves error.status and error.code, omits null worktreeId, and forwards AbortController signal', async () => {
  assert.ok(REQUIRED_TRANSPORT_METHODS.includes('getGitStatus'), '宿主传输契约要求 getGitStatus');
  let capturedSignal = null;
  const capturedBodies = [];
  const controller = new AbortController();
  const adapter = createHttpHostAdapter({
    instanceId: 'http-git-tab',
    fetch: async (endpoint, init) => {
      capturedSignal = init.signal;
      const parsedBody = JSON.parse(init.body);
      capturedBodies.push({ endpoint, body: parsedBody });
      if (endpoint === '/api/git/status' && parsedBody.worktreeId === 'wt_0123456789abcdef') {
        return new Response(
          JSON.stringify({ error: '原观测工作树已失效', code: 'WORKTREE_UNAVAILABLE' }),
          { status: 409, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ repoState: 'ready', isClean: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
    location: { href: 'http://127.0.0.1:4321/', pathname: '/', search: '' },
    history: { replaceState() {} },
    navigator: {},
    window: {},
  });
  const host = createHostSession(adapter);

  const ok = await host.transport.getGitStatus({}, { signal: controller.signal });
  assert.equal(ok.repoState, 'ready');
  assert.equal(capturedSignal, controller.signal);
  assert.deepEqual(capturedBodies[0].body, {});

  const nullWt = await host.transport.getGitStatus({ worktreeId: null });
  assert.equal(nullWt.repoState, 'ready');
  assert.deepEqual(capturedBodies[1].body, {}, 'getGitStatus 不得将 worktreeId: null 透传到请求体');
  assert.equal(Object.hasOwn(capturedBodies[1].body, 'worktreeId'), false);

  await assert.rejects(
    () => host.transport.getGitStatus({ worktreeId: 'wt_0123456789abcdef' }),
    (error) => error.status === 409 && error.code === 'WORKTREE_UNAVAILABLE',
  );
});

test('HTTP host adapter wires getGitDiff with signal and enables canOpenGitFile / openGitFile', async () => {
  assert.ok(REQUIRED_TRANSPORT_METHODS.includes('getGitDiff'), '宿主传输契约要求 getGitDiff');
  const calls = [];
  const controller = new AbortController();
  const adapter = createHttpHostAdapter({
    instanceId: 'http-git-diff-tab',
    fetch: async (endpoint, init) => {
      calls.push({ endpoint, body: JSON.parse(init.body), signal: init.signal });
      if (endpoint === '/api/git/diff') {
        return new Response(JSON.stringify({ kind: 'diff', content: '@@ -1 +1 @@\n-a\n+b\n', additions: 1, deletions: 1 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (endpoint === '/api/git/open-file') {
        return new Response(JSON.stringify({ requested: true, relativePath: 'src/a.js' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 404, headers: { 'content-type': 'application/json' } });
    },
    location: { href: 'http://127.0.0.1:4321/', pathname: '/', search: '' },
    history: { replaceState() {} },
    navigator: {},
    window: {},
  });
  const host = createHostSession(adapter);
  assert.equal(host.canOpenGitFile, true);

  const diff = await host.transport.getGitDiff(
    { worktreeId: 'wt_0123456789abcdef', scope: 'staged', path: 'src/a.js', oldPath: 'src/old.js' },
    { signal: controller.signal },
  );
  assert.equal(diff.kind, 'diff');
  assert.equal(calls[0].endpoint, '/api/git/diff');
  assert.deepEqual(calls[0].body, {
    worktreeId: 'wt_0123456789abcdef',
    scope: 'staged',
    path: 'src/a.js',
    oldPath: 'src/old.js',
  });
  assert.equal(calls[0].signal, controller.signal);

  const opened = await host.openGitFile({ worktreeId: 'wt_0123456789abcdef', path: 'src/a.js' });
  assert.equal(opened.requested, true);
  assert.equal(calls[1].endpoint, '/api/git/open-file');
  assert.deepEqual(calls[1].body, { worktreeId: 'wt_0123456789abcdef', path: 'src/a.js' });
});

test('HTTP host adapter forwards symmetric link queries and omits worktreeId when absent', async () => {
  assert.ok(REQUIRED_TRANSPORT_METHODS.includes('getGitCommitLinks'));
  assert.ok(REQUIRED_TRANSPORT_METHODS.includes('getGitTicketLinks'));
  const calls = [];
  const host = createHostSession(createHttpHostAdapter({
    instanceId: 'links-host',
    fetch: async (endpoint, init) => {
      calls.push({ endpoint, body: init.body ? JSON.parse(init.body) : null });
      return { ok: true, status: 200, json: async () => ({ endpoint }) };
    },
    location: { href: 'http://127.0.0.1/', pathname: '/', search: '' },
    history: { replaceState() {} },
    navigator: {},
    window: {},
  }));

  assert.deepEqual(await host.transport.getGitCommitLinks({ hash: 'abc1234' }), { endpoint: '/api/git/commit-links' });
  await host.transport.getGitCommitLinks({ hash: 'abc1234', worktreeId: 'wt_0123456789abcdef' });
  await host.transport.getGitTicketLinks({ id: 'ticket:.scratch/a/issues/01-a.md' });
  await host.transport.getGitTicketLinks({ id: 'ticket:.scratch/a/issues/01-a.md', worktreeId: 'wt_0123456789abcdef' });
  assert.deepEqual(calls.map((call) => [call.endpoint, call.body]), [
    ['/api/git/commit-links', { hash: 'abc1234' }],
    ['/api/git/commit-links', { worktreeId: 'wt_0123456789abcdef', hash: 'abc1234' }],
    ['/api/git/ticket-links', { id: 'ticket:.scratch/a/issues/01-a.md' }],
    ['/api/git/ticket-links', { worktreeId: 'wt_0123456789abcdef', id: 'ticket:.scratch/a/issues/01-a.md' }],
  ]);
});
