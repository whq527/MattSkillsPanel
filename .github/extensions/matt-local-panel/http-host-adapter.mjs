import { CLIPBOARD_CHANNELS, DEFAULT_UI_PREFERENCES } from './panel-host.mjs';
import {
  INSTANCE_HEADER_NAME,
  buildRootUrl,
  createTabInstanceId,
  isInstanceExpiredResponse,
  readUrlRootParam,
} from './tab-instance.mjs';

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function createHttpHostAdapter(options = {}) {
  const fetchFn = options.fetch ?? ((...args) => globalThis.fetch(...args));
  const hasExplicitClipboard = Object.hasOwn(options, 'clipboard');
  const locationObj = Object.hasOwn(options, 'location') ? options.location : globalThis.location;
  const historyObj = Object.hasOwn(options, 'history') ? options.history : globalThis.history;
  const navigatorObj = Object.hasOwn(options, 'navigator') ? options.navigator : globalThis.navigator;
  const windowObj = Object.hasOwn(options, 'window') ? options.window : globalThis.window;
  const BlobCtor = Object.hasOwn(options, 'Blob') ? options.Blob : globalThis.Blob;
  const instanceId = options.instanceId || createTabInstanceId(options.crypto);

  let recoveryRootProvider = typeof options.getRecoveryRoot === 'function' ? options.getRecoveryRoot : null;
  const recoveryListeners = new Set();
  if (typeof options.onInstanceRecovered === 'function') {
    recoveryListeners.add(options.onInstanceRecovered);
  }
  let tabRecoveryPromise = null;

  function readInitialRoot() {
    return readUrlRootParam(locationObj?.search);
  }

  function knownRecoveryRoot() {
    const provided = recoveryRootProvider?.();
    if (typeof provided === 'string' && provided.trim()) return provided.trim();
    const urlRoot = readInitialRoot();
    return urlRoot.present && urlRoot.value.trim() ? urlRoot.value.trim() : '';
  }

  async function remountWorkspace(root) {
    if (!tabRecoveryPromise) {
      tabRecoveryPromise = postJson('/api/select-root', { root }, { allowRecovery: false })
        .then((snapshot) => {
          for (const listener of recoveryListeners) {
            try {
              listener({ instanceId, root, snapshot });
            } catch {
              // 监听器异常不中断或误报实例恢复失败。
            }
          }
          return snapshot;
        })
        .finally(() => {
          tabRecoveryPromise = null;
        });
    }
    return tabRecoveryPromise;
  }

  async function postJson(endpoint, value, { allowRecovery = true, signal } = {}) {
    const response = await fetchFn(endpoint, {
      method: 'POST',
      mode: 'same-origin',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        [INSTANCE_HEADER_NAME]: instanceId,
      },
      body: JSON.stringify(value),
      ...(signal ? { signal } : {}),
    });
    let result;
    try {
      result = await response.json();
    } catch {
      const error = new Error('本地面板返回了无法识别的响应。');
      error.status = response.status;
      throw error;
    }
    if (!response.ok) {
      if (
        allowRecovery
        && !signal?.aborted
        && endpoint !== '/api/select-root'
        && isInstanceExpiredResponse(response.status, result)
      ) {
        const recoveryRoot = knownRecoveryRoot();
        if (recoveryRoot) {
          try {
            await remountWorkspace(recoveryRoot);
          } catch (remountError) {
            throw new Error(`工作区目录已不可用，无法自动恢复：${errorMessage(remountError)}`);
          }
          return postJson(endpoint, value, { allowRecovery: false, signal });
        }
      }
      const error = new Error(result.error || `本地面板请求失败（${response.status}）。`);
      error.status = response.status;
      if (typeof result?.code === 'string') error.code = result.code;
      throw error;
    }
    return result;
  }

  async function getJson(endpoint) {
    const response = await fetchFn(endpoint, {
      method: 'GET',
      mode: 'same-origin',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        [INSTANCE_HEADER_NAME]: instanceId,
      },
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error('本地面板返回了无法识别的响应。');
    }
    if (!response.ok) throw new Error(result.error || `本地面板请求失败（${response.status}）。`);
    return result;
  }

  // 所有复制路径共用一处剪贴板能力检查；失败原因由调用方决定如何报告。
  async function writeClipboard(text) {
    const clipboard = hasExplicitClipboard ? options.clipboard : navigatorObj?.clipboard;
    if (!clipboard || typeof clipboard.writeText !== 'function') {
      throw new Error('此 Canvas 宿主未提供剪贴板写入能力');
    }
    await clipboard.writeText(text);
    return CLIPBOARD_CHANNELS.browser;
  }

  async function loadPreferences() {
    return getJson('/api/preferences');
  }

  async function savePreferences(patch) {
    if (!patch || typeof patch !== 'object') {
      throw new TypeError('界面偏好必须是对象。');
    }
    return postJson('/api/preferences', patch);
  }

  async function resetPreferences() {
    return postJson('/api/preferences', { ...DEFAULT_UI_PREFERENCES });
  }

  function syncUrlRoot(root) {
    if (typeof historyObj?.replaceState !== 'function') return;
    const nextUrl = buildRootUrl(locationObj?.href, root);
    if (`${locationObj?.pathname || ''}${locationObj?.search || ''}` !== nextUrl) {
      historyObj.replaceState(null, '', nextUrl);
    }
  }

  function releaseInstance() {
    if (typeof navigatorObj?.sendBeacon !== 'function') return;
    const payload = JSON.stringify({ instanceId });
    const body = typeof BlobCtor === 'function'
      ? new BlobCtor([payload], { type: 'application/json' })
      : payload;
    navigatorObj.sendBeacon('/api/instance/release', body);
  }

  function subscribeUnload(handler) {
    if (typeof windowObj?.addEventListener !== 'function') return () => {};
    windowObj.addEventListener('pagehide', handler);
    return () => {
      windowObj.removeEventListener?.('pagehide', handler);
    };
  }

  return Object.freeze({
    instanceId,
    transport: Object.freeze({
      getSession: () => getJson('/api/session'),
      selectRoot: (root, requestOptions) => postJson('/api/select-root', { root }, requestOptions),
      refresh: () => postJson('/api/refresh', {}),
      readObject: (id) => postJson('/api/read', { id }),
      search: (text, ids) => (ids === undefined
        ? postJson('/api/search', { text })
        : postJson('/api/search', { text, ids })),
      listDirectories: (targetPath) => postJson('/api/list-directories', { path: targetPath || '' }),
      openWorkspace: () => postJson('/api/open-workspace', {}),
      getHandoff: () => postJson('/api/handoff', {}),
      listDocs: () => postJson('/api/docs/list', {}),
      readDoc: (docPath) => postJson('/api/docs/read', { path: docPath }),
      listTodos: () => postJson('/api/todos/list', {}),
      createTodo: (args = {}) => postJson('/api/todos/create', args),
      patchTodo: (args = {}) => postJson('/api/todos/patch', args),
      deleteTodo: (args = {}) => postJson('/api/todos/delete', args),
      getProjectBadges: (root) => postJson('/api/project-badges', { root }, { allowRecovery: false }),
      getGitStatus: (params = {}, requestOptions = {}) => postJson(
        '/api/git/status',
        params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {},
        requestOptions,
      ),
      getGitDiff: (params = {}, requestOptions = {}) => postJson(
        '/api/git/diff',
        {
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          scope: params?.scope,
          path: params?.path,
          ...(params?.oldPath !== undefined && params.oldPath !== null ? { oldPath: params.oldPath } : {}),
        },
        requestOptions,
      ),
      listGitCommits: (params = {}, requestOptions = {}) => postJson(
        '/api/git/commits',
        {
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          ...(params?.limit !== undefined && params.limit !== null ? { limit: params.limit } : {}),
          ...(params?.skip !== undefined && params.skip !== null ? { skip: params.skip } : {}),
          ...(params?.query !== undefined && params.query !== null ? { query: params.query } : {}),
        },
        requestOptions,
      ),
      getGitCommitDetail: (params = {}, requestOptions = {}) => postJson(
        '/api/git/commit',
        {
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          hash: params?.hash,
        },
        requestOptions,
      ),
      getGitCommitFileDiff: (params = {}, requestOptions = {}) => postJson(
        '/api/git/commit-diff',
        {
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          hash: params?.hash,
          path: params?.path,
          ...(params?.oldPath !== undefined && params.oldPath !== null ? { oldPath: params.oldPath } : {}),
        },
        requestOptions,
      ),
      getGitCommitLinks: (params = {}, requestOptions = {}) => postJson(
        '/api/git/commit-links',
        {
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          hash: params?.hash,
        },
        requestOptions,
      ),
      getGitTicketLinks: (params = {}, requestOptions = {}) => postJson(
        '/api/git/ticket-links',
        {
          ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
          id: params?.id,
        },
        requestOptions,
      ),
      listRecentWorkspaces: () => getJson('/api/recent-workspaces'),
      removeRecentWorkspace: (root) => postJson('/api/recent-workspaces/remove', { root }),
      saveProjectOrder: (projectOrder) => postJson(
        '/api/project-order',
        { projectOrder },
        { allowRecovery: false },
      ),
      resetProjectOrder: () => postJson(
        '/api/project-order/reset',
        {},
        { allowRecovery: false },
      ),
      getPromptTemplateConfig: () => getJson('/api/prompt-template-config'),
      getPromptTemplates: () => getJson('/api/prompt-templates'),
      previewPromptTemplate: (id, text) => postJson('/api/prompt-templates/preview', { id, text }),
      savePromptTemplate: (id, text) => postJson('/api/prompt-templates/save', { id, text }),
      listSkills: () => getJson('/api/skills'),
      getSkillDetail: (name, lang) => getJson(`/api/skills/${encodeURIComponent(name)}/${encodeURIComponent(lang)}`),
      setRecoveryRootProvider(provider) {
        recoveryRootProvider = typeof provider === 'function' ? provider : null;
      },
      onInstanceRecovered(listener) {
        if (typeof listener !== 'function') return () => {};
        recoveryListeners.add(listener);
        return () => {
          recoveryListeners.delete(listener);
        };
      },
    }),
    clipboard: Object.freeze({
      writeText: writeClipboard,
    }),
    files: Object.freeze({
      openMarkdown: (item) => postJson('/api/open-file', { id: item.id }),
      openDoc: (doc) => postJson('/api/docs/open', { path: doc.path }),
      openGitFile: (params = {}) => postJson('/api/git/open-file', {
        ...(params?.worktreeId !== undefined && params.worktreeId !== null ? { worktreeId: params.worktreeId } : {}),
        path: params?.path,
      }),
      // 独立浏览器专属：在点击手势内同步开空白标签页（避免弹窗拦截），拿到独立源的链接后再跳转；
      // 失败时关闭空白页并抛错。opener 置空，页面无法反向操作面板窗口。
      openDocInBrowser: async (doc) => {
        if (typeof windowObj?.open !== 'function') {
          throw new Error('当前环境无法打开新标签页。');
        }
        const tab = windowObj.open('about:blank', '_blank');
        if (!tab) throw new Error('浏览器拦截了新标签页，请允许本页弹出窗口后重试。');
        try {
          const result = await postJson('/api/docs/open-html', { path: doc.path });
          if (typeof result?.url !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+\/d\//.test(result.url)) {
            throw new Error('本地服务返回了无效的文档链接。');
          }
          try { tab.opener = null; } catch { /* 跨源后不可写时忽略 */ }
          tab.location.href = result.url;
          return { relativePath: result.relativePath, requested: true, message: '已在新标签页打开 HTML 文档（独立源沙箱）。' };
        } catch (error) {
          try { tab.close(); } catch { /* 忽略 */ }
          throw error;
        }
      },
    }),
    preferences: Object.freeze({
      load: loadPreferences,
      save: savePreferences,
      reset: resetPreferences,
      getHostTheme: () => null,
      subscribeHostTheme: () => () => {},
    }),
    lifecycle: Object.freeze({
      readInitialRoot,
      syncUrlRoot,
      releaseInstance,
      subscribeUnload,
    }),
  });
}
