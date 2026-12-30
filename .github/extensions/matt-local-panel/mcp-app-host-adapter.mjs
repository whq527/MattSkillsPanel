import { CLIPBOARD_CHANNELS, DEFAULT_UI_PREFERENCES, MANUAL_CLIPBOARD_COPY_REQUIRED } from './panel-host.mjs';
import {
  createTabInstanceId,
  isInstanceExpiredResponse,
} from './tab-instance.mjs';

export const DEFAULT_MAX_CONCURRENT_TOOL_CALLS = 4;
export const TOGGLE_AUX_PANE_METHOD = 'com.google.antigravity/toggle-aux-pane';
const DEFAULT_INITIAL_TOOL_RESULT_TIMEOUT_MS = 1500;

// 零依赖结果校验器：与 @modelcontextprotocol/sdk Protocol.request 的 safeParse(schema, data) 契约兼容。
const FILE_OPEN_RESULT_SCHEMA = Object.freeze({
  safeParse(data) {
    if (data === undefined || data === null) {
      return { success: true, data: {} };
    }
    if (isRecord(data)) {
      return { success: true, data };
    }
    return { success: false, error: new TypeError('宿主打开文件时返回了无效响应。') };
  },
});

function isMethodNotFoundError(error) {
  if (!error || typeof error !== 'object') return false;
  if (error.code === -32601 || error.code === '-32601') return true;
  const message = typeof error.message === 'string' ? error.message : '';
  return /(?:^|[^\d])-32601(?:$|[^\d])/.test(message) || /method not found/i.test(message);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function firstTextContent(result) {
  if (!result || !Array.isArray(result.content)) return '';
  for (const item of result.content) {
    if (item && item.type === 'text' && typeof item.text === 'string' && item.text.trim()) {
      return item.text.trim();
    }
  }
  return '';
}

function parseToolPayload(result) {
  if (isRecord(result?.structuredContent)) {
    return result.structuredContent;
  }
  const text = firstTextContent(result);
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeRootKey(root) {
  return typeof root === 'string' ? root.trim().toLowerCase() : '';
}

function createListenerHub() {
  const listeners = new Set();
  return {
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(payload) {
      for (const listener of [...listeners]) {
        try {
          listener(payload);
        } catch {
          // 单个监听器异常不阻断后续订阅者。
        }
      }
    },
    clear() {
      listeners.clear();
    },
  };
}

function extractRawStyleVariables(context) {
  if (!isRecord(context)) return { present: false, variables: null };
  if (isRecord(context.styles) && Object.hasOwn(context.styles, 'variables')) {
    return {
      present: true,
      variables: isRecord(context.styles.variables) ? context.styles.variables : {},
    };
  }
  if (isRecord(context.styles)) {
    const directVars = {};
    let hasVar = false;
    for (const [key, value] of Object.entries(context.styles)) {
      if (key.startsWith('--')) {
        directVars[key] = value;
        hasVar = true;
      }
    }
    if (hasVar) return { present: true, variables: directVars };
  }
  return { present: false, variables: null };
}

function extractHostTheme(context) {
  if (!isRecord(context)) return null;
  const theme = context.theme === 'light' || context.theme === 'dark' ? context.theme : null;
  const { present, variables } = extractRawStyleVariables(context);
  const styles = {};
  if (present && variables) {
    for (const [key, value] of Object.entries(variables)) {
      if (typeof value === 'string' && value.trim()) styles[key] = value;
    }
  }
  if (!theme && Object.keys(styles).length === 0) return null;
  return { theme, styles };
}

function mergeHostTheme(previous, patch, clearStylesOnThemeChange = false) {
  if (!isRecord(patch)) return previous;
  const explicitlyClearsTheme = Object.hasOwn(patch, 'theme') && patch.theme === null;
  const hasThemePatch = patch.theme === 'light' || patch.theme === 'dark';
  const { present: hasStylesPatch, variables } = extractRawStyleVariables(patch);
  if (!hasThemePatch && !hasStylesPatch && !explicitlyClearsTheme) return previous;

  const nextTheme = explicitlyClearsTheme ? null : (hasThemePatch ? patch.theme : (previous?.theme ?? null));
  const themeChanged = Boolean(hasThemePatch && previous?.theme && patch.theme !== previous.theme);
  const nextStyles = explicitlyClearsTheme || (themeChanged && (hasStylesPatch || clearStylesOnThemeChange))
    ? {}
    : { ...(previous?.styles || {}) };
  if (hasStylesPatch && variables) {
    for (const [key, value] of Object.entries(variables)) {
      if (typeof value === 'string' && value.trim()) {
        nextStyles[key] = value;
      } else if (value === undefined || value === null || value === '') {
        delete nextStyles[key];
      }
    }
  }
  if (!nextTheme && Object.keys(nextStyles).length === 0) return null;
  return { theme: nextTheme, styles: nextStyles };
}

function createConcurrencyLimiter(limit) {
  let active = 0;
  const queue = [];

  const next = () => {
    while (active < limit && queue.length > 0) {
      const task = queue.shift();
      active += 1;
      Promise.resolve()
        .then(task.fn)
        .then(task.resolve, task.reject)
        .finally(() => {
          active -= 1;
          next();
        });
    }
  };

  return (fn) => new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject });
    next();
  });
}

function subscribeAppEvent(app, eventName, handler) {
  if (typeof app.addEventListener === 'function') {
    app.addEventListener(eventName, handler);
    return () => {
      app.removeEventListener?.(eventName, handler);
    };
  }
  const prop = `on${eventName}`;
  const previous = typeof app[prop] === 'function' ? app[prop] : null;
  const wrapped = (...args) => {
    previous?.(...args);
    handler(...args);
  };
  app[prop] = wrapped;
  return () => {
    if (app[prop] === wrapped) {
      app[prop] = previous ?? undefined;
    }
  };
}

export function createMcpAppHostAdapter(options = {}) {
  const { app } = options;
  if (!app || typeof app.callServerTool !== 'function') {
    throw new TypeError('MCP App 宿主适配器必须提供包含 callServerTool 方法的 app 客户端实例。');
  }

  const maxConcurrentCalls = options.maxConcurrentCalls ?? DEFAULT_MAX_CONCURRENT_TOOL_CALLS;
  if (!Number.isInteger(maxConcurrentCalls) || maxConcurrentCalls < 1) {
    throw new TypeError('maxConcurrentCalls 必须是大于等于 1 的整数。');
  }

  const initialToolResultTimeoutMs = options.initialToolResultTimeoutMs ?? DEFAULT_INITIAL_TOOL_RESULT_TIMEOUT_MS;
  const hasExplicitClipboard = Object.hasOwn(options, 'clipboard');
  const navigatorObj = Object.hasOwn(options, 'navigator') ? options.navigator : globalThis.navigator;
  const instanceId = options.instanceId || createTabInstanceId(options.crypto);
  const scheduleCall = createConcurrencyLimiter(maxConcurrentCalls);

  let recoveryRootProvider = typeof options.getRecoveryRoot === 'function' ? options.getRecoveryRoot : null;
  const recoveryHub = createListenerHub();
  if (typeof options.onInstanceRecovered === 'function') {
    recoveryHub.subscribe(options.onInstanceRecovered);
  }
  const externalRootHub = createListenerHub();
  const hostThemeHub = createListenerHub();

  let lastKnownRoot = null;
  let codexPluginMode = false;
  let cachedPromptTemplates = null;
  let recoveryPromise = null;
  let initialPhase = 'waiting'; // 'waiting' | 'loading' | 'settled'
  let pendingToolInput = false;
  let bufferedInitialToolResult = null;
  let deferredToolResults = [];
  let initialToolResultWaiter = null;

  let currentHostTheme = extractHostTheme(app.getHostContext?.());
  let memoryPreferences = { ...DEFAULT_UI_PREFERENCES };

  function resolveInitialWaiter(result) {
    if (!initialToolResultWaiter) return;
    const waiter = initialToolResultWaiter;
    initialToolResultWaiter = null;
    waiter.resolve(result);
  }

  function handlePostInitToolResult(result) {
    const payload = parseToolPayload(result);
    if (!payload || result?.isError) return;
    if (payload.hostMode === 'codex-plugin') codexPluginMode = true;
    const nextRoot = typeof payload.root === 'string' && payload.root.trim() ? payload.root.trim() : null;
    if (!nextRoot) return;

    const isExplicit = payload.workspaceSource === 'explicit';
    if (isExplicit || (!codexPluginMode && normalizeRootKey(nextRoot) !== normalizeRootKey(lastKnownRoot))) {
      externalRootHub.emit(nextRoot);
    }
  }

  function flushDeferredToolResults() {
    if (deferredToolResults.length === 0) return;
    const pending = deferredToolResults;
    deferredToolResults = [];
    for (const result of pending) {
      handlePostInitToolResult(result);
    }
  }

  function waitForInitialToolResult() {
    if (bufferedInitialToolResult) {
      return Promise.resolve(bufferedInitialToolResult);
    }
    if (!pendingToolInput) {
      return Promise.resolve(null);
    }
    if (!initialToolResultWaiter) {
      let resolveFn;
      const promise = new Promise((resolve) => {
        resolveFn = resolve;
      });
      const timer = setTimeout(() => {
        if (initialToolResultWaiter?.promise === promise) {
          initialToolResultWaiter = null;
          resolveFn(null);
        }
      }, initialToolResultTimeoutMs);
      timer.unref?.();
      initialToolResultWaiter = {
        promise,
        resolve(value) {
          clearTimeout(timer);
          resolveFn(value);
        },
      };
    }
    return initialToolResultWaiter.promise;
  }

  const unbindToolInput = subscribeAppEvent(app, 'toolinput', () => {
    if (initialPhase === 'waiting') {
      pendingToolInput = true;
    }
  });

  const unbindToolResult = subscribeAppEvent(app, 'toolresult', (result) => {
    pendingToolInput = false;
    if (initialPhase === 'waiting') {
      bufferedInitialToolResult = result;
      resolveInitialWaiter(result);
      return;
    }
    if (initialPhase === 'loading') {
      // 初始 panel_get_session 在途期间到达的新 toolresult 暂存，待初始快照落稳后立即重放。
      deferredToolResults.push(result);
      return;
    }
    handlePostInitToolResult(result);
  });

  const unbindHostContext = subscribeAppEvent(app, 'hostcontextchanged', (patch) => {
    const nextTheme = mergeHostTheme(currentHostTheme, patch, codexPluginMode);
    currentHostTheme = nextTheme;
    hostThemeHub.emit(nextTheme);
  });

  function knownRecoveryRoot() {
    const provided = recoveryRootProvider?.();
    if (typeof provided === 'string' && provided.trim()) return provided.trim();
    return typeof lastKnownRoot === 'string' && lastKnownRoot.trim() ? lastKnownRoot.trim() : '';
  }

  function captureSnapshotSideEffects(payload) {
    if (!isRecord(payload)) return;
    if (payload.hostMode === 'codex-plugin') codexPluginMode = true;
    if (Object.hasOwn(payload, 'root') && Array.isArray(payload.parents)) {
      lastKnownRoot = typeof payload.root === 'string' && payload.root.trim() ? payload.root.trim() : null;
    }
    if (isRecord(payload.promptTemplates)) {
      cachedPromptTemplates = payload.promptTemplates;
    } else if (isRecord(payload.config) && isRecord(payload.config.templates)) {
      cachedPromptTemplates = payload.config;
    }
  }

  async function recoverInstance() {
    if (!recoveryPromise) {
      const recoveryRoot = knownRecoveryRoot();
      recoveryPromise = (recoveryRoot
        ? callTool('panel_select_root', { instanceId, root: recoveryRoot }, { allowRecovery: false })
        : callTool('panel_get_session', { instanceId }, { allowRecovery: false }))
        .then((snapshot) => {
          const restoredRoot = snapshot?.root ?? (recoveryRoot || null);
          recoveryHub.emit({ instanceId, root: restoredRoot, snapshot });
          return snapshot;
        })
        .finally(() => {
          recoveryPromise = null;
        });
    }
    return recoveryPromise;
  }

  async function callTool(name, args, { allowRecovery = true } = {}) {
    const rawResult = await scheduleCall(() => app.callServerTool({ name, arguments: args }));
    const payload = parseToolPayload(rawResult);

    if (rawResult?.isError) {
      const status = typeof payload?.status === 'number' ? payload.status : 500;
      const code = typeof payload?.code === 'string' ? payload.code : undefined;
      if (
        allowRecovery
        && name !== 'panel_select_root'
        && name !== 'panel_get_session'
        && isInstanceExpiredResponse(status, payload)
      ) {
        try {
          await recoverInstance();
        } catch (remountError) {
          throw new Error(`工作区目录已不可用，无法自动恢复：${errorMessage(remountError)}`);
        }
        return callTool(name, args, { allowRecovery: false });
      }
      const message = (typeof payload?.error === 'string' && payload.error.trim())
        || firstTextContent(rawResult)
        || `MCP 工具调用失败（${name}）。`;
      const error = new Error(message);
      error.status = status;
      if (code) error.code = code;
      throw error;
    }

    if (!payload) {
      throw new Error(`MCP 工具返回了无法识别的响应（${name}）。`);
    }
    captureSnapshotSideEffects(payload);
    return payload;
  }

  async function getSession() {
    const initialResult = initialPhase === 'waiting' ? await waitForInitialToolResult() : null;
    bufferedInitialToolResult = null;
    if (initialPhase === 'waiting') {
      initialPhase = 'loading';
    }

    try {
      if (initialResult) {
        const initialPayload = parseToolPayload(initialResult);
        if (initialPayload?.hostMode === 'codex-plugin') codexPluginMode = true;
        if (initialResult.isError || initialPayload?.status === 'error') {
          lastKnownRoot = null;
          const message = (typeof initialPayload?.workspaceMessage === 'string' && initialPayload.workspaceMessage.trim())
            || (typeof initialPayload?.error === 'string' && initialPayload.error.trim())
            || firstTextContent(initialResult)
            || '无法打开指定工作区；请手动选择项目目录。';
          // 显式无效 root 时不回退调用 panel_get_session，避免静默挂载历史工作区。
          return {
            root: null,
            refreshAvailable: false,
            workspaceSource: initialPayload?.workspaceSource || 'invalid-explicit-root',
            workspaceMessage: message,
            scratchPresent: false,
            parents: [],
            tickets: [],
            unowned: [],
            errors: [],
            promptTemplates: cachedPromptTemplates,
            promptTemplateNotice: null,
            instanceId,
            needsWorkspaceSelection: true,
          };
        }

        if (initialPayload?.workspaceSource === 'explicit' && typeof initialPayload.root === 'string' && initialPayload.root.trim()) {
          return await callTool(
            'panel_get_session',
            { instanceId, root: initialPayload.root.trim() },
            { allowRecovery: false },
          );
        }
      }

      return await callTool('panel_get_session', { instanceId }, { allowRecovery: false });
    } finally {
      initialPhase = 'settled';
      flushDeferredToolResults();
    }
  }

  // 三段剪贴板降级链路：① 浏览器剪贴板 → ② 本地 app-only 系统剪贴板兜底 → ③ 明确抛错绝不虚报成功。
  async function writeClipboard(text) {
    if (typeof text !== 'string') {
      throw new TypeError('剪贴板写入内容必须是字符串。');
    }
    if (codexPluginMode) {
      try {
        await callTool('panel_write_clipboard', { text }, { allowRecovery: false });
        return CLIPBOARD_CHANNELS.codex;
      } catch (error) {
        const failure = new Error(`复制失败，请在对话框内手动复制：${errorMessage(error)}`, { cause: error });
        failure.code = MANUAL_CLIPBOARD_COPY_REQUIRED;
        throw failure;
      }
    }
    const clipboard = hasExplicitClipboard ? options.clipboard : navigatorObj?.clipboard;
    let browserError = null;
    if (clipboard && typeof clipboard.writeText === 'function') {
      try {
        await clipboard.writeText(text);
        return CLIPBOARD_CHANNELS.browser;
      } catch (error) {
        browserError = error;
      }
    } else {
      browserError = new Error('当前 MCP App 沙箱未提供浏览器剪贴板接口');
    }

    try {
      await callTool('panel_write_clipboard', { text }, { allowRecovery: false });
      return CLIPBOARD_CHANNELS.system;
    } catch (fallbackError) {
      throw new Error(
        `浏览器剪贴板写入失败（${errorMessage(browserError)}），本地系统剪贴板兜底也失败（${errorMessage(fallbackError)}）`,
      );
    }
  }

  async function openMarkdown(item) {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id.trim()) {
      throw new Error('缺少可打开的 Markdown 对象标识。');
    }

    const resolved = await callTool('panel_resolve_file', { instanceId, id: item.id });
    return openResolvedFile(resolved);
  }

  async function openDoc(doc) {
    if (!isRecord(doc) || typeof doc.path !== 'string' || !doc.path.trim()) {
      throw new Error('缺少可打开的项目文档路径。');
    }
    const resolved = await callTool('panel_resolve_doc', { instanceId, path: doc.path });
    return openResolvedFile(resolved);
  }

  async function openGitFile(params) {
    if (!isRecord(params) || typeof params.path !== 'string' || !params.path.trim()) {
      throw new Error('缺少可打开的 Git 原文件路径。');
    }
    const args = { instanceId, path: params.path };
    if (params.worktreeId !== undefined && params.worktreeId !== null && params.worktreeId !== '') {
      args.worktreeId = params.worktreeId;
    }
    const resolved = await callTool('panel_resolve_git_file', args);
    return openResolvedFile(resolved, 'git');
  }

  async function openResolvedFile(resolved, mode = 'markdown') {
    const { relativePath, filePath, uri } = resolved;
    const copy = mode === 'git' ? {
      invalidPath: '无法解析本地绝对路径。请继续使用面板 Diff 预览或「复制路径」。',
      genericFallback: '当前宿主无法打开原文件；可继续使用面板 Diff 预览或点击「复制路径」在外部打开。',
      codexSuccess: '已向 Codex 请求打开原文件。',
      invalidUri: '未能解析有效的本地文件 file:// URI，请使用面板内置 Diff 预览或「复制路径」。',
      noRequest: '当前宿主不支持侧边栏文件预览，已切换至面板内置 Diff 预览；也可点击「复制路径」在外部打开。',
      noAux: '当前视图无侧边栏（如全页入口）或宿主未能打开该文件，已切换至面板内置 Diff 预览；也可点击「复制路径」在外部打开。',
      auxSuccess: '已在 Antigravity 右侧辅助栏打开原文件。',
      methodNotFound: '当前宿主不支持侧边栏文件预览（-32601），已切换至面板内置 Diff 预览；也可点击「复制路径」在外部打开。',
      errorPrefix: '无法在侧边栏打开原文件：',
      errorSuffix: '；请使用面板内置 Diff 预览或「复制路径」。',
    } : {
      invalidPath: '无法解析本地绝对路径。请继续使用 Markdown 预览。',
      genericFallback: '当前宿主无法打开文件；可继续使用面板预览或复制路径。',
      codexSuccess: '已向 Codex 请求打开 Markdown。',
      invalidUri: '未能解析有效的本地文件 file:// URI，请使用面板内置 Markdown 预览或复制文件路径。',
      noRequest: '当前宿主不支持侧边栏文件预览，已切换至面板内置 Markdown 预览；也可点击复制路径在外部打开。',
      noAux: '当前视图无侧边栏（如全页入口）或宿主未能打开该文件，已切换至面板内置 Markdown 预览；也可点击复制路径在外部打开。',
      auxSuccess: '已在 Antigravity 右侧辅助栏打开 Markdown 文件预览。',
      methodNotFound: '当前宿主不支持侧边栏文件预览（-32601），已切换至面板内置 Markdown 预览；也可点击复制路径在外部打开。',
      errorPrefix: '无法在侧边栏打开 Markdown 文件：',
      errorSuffix: '；请使用面板内置 Markdown 预览或复制文件路径。',
    };
    if (codexPluginMode) {
      if (typeof filePath !== 'string' || !/^(?:[a-z]:[\\/]|\/[^/])/i.test(filePath)) {
        throw new Error(copy.invalidPath);
      }
      const fallback = (reason, requested = false, message = copy.genericFallback) => ({
        relativePath, filePath, uri, openedIn: 'preview-fallback', fallback: 'preview', reason, requested, message,
      });
      if (!app.getHostCapabilities?.()?.experimental?.['openai/files'] || typeof app.request !== 'function') {
        return fallback('method-not-supported', false);
      }
      try {
        const result = await app.request({ method: 'openai/files/open', params: { path: filePath } }, FILE_OPEN_RESULT_SCHEMA);
        if (result?.isError) return fallback('open-failed', true);
        return { relativePath, filePath, uri, openedIn: 'file', requested: true, message: copy.codexSuccess };
      } catch (error) {
        return fallback(isMethodNotFoundError(error) ? 'method-not-supported' : 'open-failed', true);
      }
    }

    if (typeof uri !== 'string' || !uri.startsWith('file://')) {
      throw new Error(copy.invalidUri);
    }

    if (typeof app.request !== 'function') {
      return {
        relativePath,
        filePath,
        uri,
        openedIn: 'preview-fallback',
        fallback: 'preview',
        reason: 'method-not-supported',
        requested: false,
        message: copy.noRequest,
      };
    }

    try {
      const response = await app.request(
        {
          method: TOGGLE_AUX_PANE_METHOD,
          params: {
            tabType: 'fileView',
            uri,
          },
        },
        FILE_OPEN_RESULT_SCHEMA,
      );
      if (response?.isError) {
        return {
          relativePath,
          filePath,
          uri,
          openedIn: 'preview-fallback',
          fallback: 'preview',
          reason: 'no-aux-pane',
          requested: false,
          message: copy.noAux,
        };
      }
      return {
        relativePath,
        filePath,
        uri,
        openedIn: 'aux_pane',
        requested: true,
        message: copy.auxSuccess,
      };
    } catch (error) {
      if (isMethodNotFoundError(error)) {
        return {
          relativePath,
          filePath,
          uri,
          openedIn: 'preview-fallback',
          fallback: 'preview',
          reason: 'method-not-supported',
          requested: false,
          message: copy.methodNotFound,
        };
      }
      throw new Error(`${copy.errorPrefix}${errorMessage(error)}${copy.errorSuffix}`);
    }
  }

  async function loadPreferences() {
    const loaded = await callTool('panel_get_ui_preferences', {}, { allowRecovery: false });
    memoryPreferences = { ...DEFAULT_UI_PREFERENCES, ...loaded };
    return { values: { ...memoryPreferences }, errors: [] };
  }

  async function savePreferences(patch) {
    if (!isRecord(patch)) return { ...memoryPreferences };
    const saved = await callTool('panel_save_ui_preferences', patch, { allowRecovery: false });
    memoryPreferences = { ...DEFAULT_UI_PREFERENCES, ...saved };
    return { ...memoryPreferences };
  }

  async function resetPreferences() {
    const saved = await callTool(
      'panel_save_ui_preferences',
      { ...DEFAULT_UI_PREFERENCES },
      { allowRecovery: false },
    );
    memoryPreferences = { ...DEFAULT_UI_PREFERENCES, ...saved };
    return { errors: [] };
  }

  function getHostTheme() {
    currentHostTheme = mergeHostTheme(currentHostTheme, app.getHostContext?.(), codexPluginMode);
    return currentHostTheme;
  }

  return Object.freeze({
    instanceId,
    transport: Object.freeze({
      getSession,
      selectRoot: (root, requestOptions) => callTool(
        'panel_select_root',
        { instanceId, root },
        { allowRecovery: requestOptions?.allowRecovery ?? false },
      ),
      refresh: () => callTool('panel_refresh', { instanceId }),
      readObject: (id) => callTool('panel_read_object', { instanceId, id }),
      search: (text, ids) => callTool(
        'panel_search',
        ids === undefined ? { instanceId, text } : { instanceId, text, ids },
      ),
      listDirectories: (targetPath) => callTool(
        'panel_list_directories',
        targetPath ? { instanceId, path: targetPath } : { instanceId },
        { allowRecovery: false },
      ),
      openWorkspace: () => callTool('panel_open_workspace', { instanceId }),
      getHandoff: () => callTool('panel_get_handoff', { instanceId }),
      listDocs: () => callTool('panel_list_docs', { instanceId }),
      readDoc: (docPath) => callTool('panel_read_doc', { instanceId, path: docPath }),
      listTodos: () => callTool('panel_list_todos', { instanceId }),
      createTodo: (args = {}) => callTool(
        'panel_create_todo',
        { ...(args && typeof args === 'object' ? args : {}), instanceId },
      ),
      patchTodo: (args = {}) => callTool(
        'panel_patch_todo',
        { ...(args && typeof args === 'object' ? args : {}), instanceId },
      ),
      deleteTodo: (args = {}) => callTool(
        'panel_delete_todo',
        { ...(args && typeof args === 'object' ? args : {}), instanceId },
      ),
      getProjectBadges: (root) => callTool('panel_project_badges', { instanceId, root }, { allowRecovery: false }),
      getGitStatus: (params = {}) => callTool(
        'panel_git_status',
        params?.worktreeId !== undefined && params.worktreeId !== null
          ? { instanceId, worktreeId: params.worktreeId }
          : { instanceId },
      ),
      getGitDiff: (params = {}) => callTool(
        'panel_git_diff',
        {
          instanceId,
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          scope: params?.scope,
          path: params?.path,
          ...(params?.oldPath !== undefined && params.oldPath !== null ? { oldPath: params.oldPath } : {}),
        },
      ),
      listGitCommits: (params = {}) => callTool(
        'panel_git_commits',
        {
          instanceId,
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          ...(params?.limit !== undefined && params.limit !== null ? { limit: params.limit } : {}),
          ...(params?.skip !== undefined && params.skip !== null ? { skip: params.skip } : {}),
          ...(params?.query !== undefined && params.query !== null ? { query: params.query } : {}),
        },
      ),
      getGitCommitDetail: (params = {}) => callTool(
        'panel_git_commit',
        {
          instanceId,
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          hash: params?.hash,
        },
      ),
      getGitCommitFileDiff: (params = {}) => callTool(
        'panel_git_commit_diff',
        {
          instanceId,
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          hash: params?.hash,
          path: params?.path,
          ...(params?.oldPath !== undefined && params.oldPath !== null ? { oldPath: params.oldPath } : {}),
        },
      ),
      getGitCommitLinks: (params = {}) => callTool(
        'panel_git_commit_links',
        {
          instanceId,
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          hash: params?.hash,
        },
      ),
      getGitTicketLinks: (params = {}) => callTool(
        'panel_git_ticket_links',
        {
          instanceId,
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          id: params?.id,
        },
      ),
      listRecentWorkspaces: () => callTool('panel_list_recent_workspaces', {}, { allowRecovery: false }),
      removeRecentWorkspace: (root) => callTool('panel_remove_recent_workspace', { root, instanceId }, { allowRecovery: false }),
      saveProjectOrder: (projectOrder) => callTool(
        'panel_save_project_order',
        { instanceId, projectOrder },
        { allowRecovery: false },
      ),
      resetProjectOrder: () => callTool(
        'panel_reset_project_order',
        { instanceId },
        { allowRecovery: false },
      ),
      getPromptTemplateConfig: () => callTool('panel_get_prompt_template_config', {}, { allowRecovery: false }),
      getPromptTemplates: () => callTool('panel_get_prompt_templates', {}, { allowRecovery: false }),
      previewPromptTemplate: (id, text) => callTool(
        'panel_preview_prompt_template',
        { id, text },
        { allowRecovery: false },
      ),
      savePromptTemplate: (id, text) => callTool(
        'panel_save_prompt_template',
        { id, text },
        { allowRecovery: false },
      ),
      listSkills: () => callTool('panel_list_skills', {}, { allowRecovery: false }),
      getSkillDetail: (name, lang) => callTool(
        'panel_get_skill_detail',
        { name, lang },
        { allowRecovery: false },
      ),
      get getSkillReference() {
        return codexPluginMode
          ? (name) => callTool('panel_get_skill_reference', { name }, { allowRecovery: false })
          : undefined;
      },
      setRecoveryRootProvider(provider) {
        recoveryRootProvider = typeof provider === 'function' ? provider : null;
      },
      onInstanceRecovered(listener) {
        return recoveryHub.subscribe(listener);
      },
    }),
    clipboard: Object.freeze({
      writeText: writeClipboard,
    }),
    files: Object.freeze({
      openMarkdown,
      openDoc,
      openGitFile,
      openActionLabel: (item) => `打开「${item?.title || '当前对象'}」Markdown 文件`,
      openActionTitle: () => '打开 Markdown 文件',
    }),
    preferences: Object.freeze({
      load: loadPreferences,
      save: savePreferences,
      reset: resetPreferences,
      getHostTheme,
      subscribeHostTheme(listener) {
        return hostThemeHub.subscribe(listener);
      },
    }),
    lifecycle: Object.freeze({
      readInitialRoot: () => ({ present: false, value: '' }),
      syncUrlRoot: () => {},
      releaseInstance: () => {},
      subscribeUnload: () => () => {},
      onExternalRootChange(listener) {
        return externalRootHub.subscribe(listener);
      },
    }),
    dispose() {
      resolveInitialWaiter(null);
      deferredToolResults = [];
      unbindToolInput();
      unbindToolResult();
      unbindHostContext();
      recoveryHub.clear();
      externalRootHub.clear();
      hostThemeHub.clear();
    },
  });
}
