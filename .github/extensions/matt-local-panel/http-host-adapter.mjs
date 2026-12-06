import {
  DEFAULT_UI_PREFERENCES,
  FONT_SIZE_SPECS,
} from './panel-host.mjs';
import {
  INSTANCE_HEADER_NAME,
  buildRootUrl,
  createTabInstanceId,
  isInstanceExpiredResponse,
  readUrlRootParam,
} from './tab-instance.mjs';

export const HTTP_PREFERENCE_STORAGE_KEYS = Object.freeze({
  theme: 'matt-local-panel.theme',
  baseFontSize: 'matt-local-panel.font-size',
  cardTitleFontSize: 'matt-local-panel.card-title-font-size',
  cardLabelFontSize: 'matt-local-panel.card-label-font-size',
});

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function createHttpHostAdapter(options = {}) {
  const fetchFn = options.fetch ?? ((...args) => globalThis.fetch(...args));
  const hasExplicitStorage = Object.hasOwn(options, 'storage');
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

  function resolveStorage() {
    return hasExplicitStorage ? options.storage : globalThis.localStorage;
  }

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

  async function postJson(endpoint, value, { allowRecovery = true } = {}) {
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
    });
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error('本地面板返回了无法识别的响应。');
    }
    if (!response.ok) {
      if (allowRecovery && endpoint !== '/api/select-root' && isInstanceExpiredResponse(response.status, result)) {
        const recoveryRoot = knownRecoveryRoot();
        if (recoveryRoot) {
          try {
            await remountWorkspace(recoveryRoot);
          } catch (remountError) {
            throw new Error(`工作区目录已不可用，无法自动恢复：${errorMessage(remountError)}`);
          }
          return postJson(endpoint, value, { allowRecovery: false });
        }
      }
      throw new Error(result.error || `本地面板请求失败（${response.status}）。`);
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
  }

  function loadPreferences() {
    const values = {};
    const errors = [];
    let storage;
    try {
      storage = resolveStorage();
    } catch (error) {
      errors.push(`无法读取界面偏好：${errorMessage(error)}`);
      return { values, errors };
    }
    if (!storage || typeof storage.getItem !== 'function') {
      errors.push('无法读取界面偏好：浏览器本地存储不可用。');
      return { values, errors };
    }

    for (const spec of FONT_SIZE_SPECS) {
      const storageKey = HTTP_PREFERENCE_STORAGE_KEYS[spec.id];
      try {
        values[spec.id] = storage.getItem(storageKey);
      } catch (error) {
        values[spec.id] = null;
        errors.push(`无法读取${spec.label}字号：${errorMessage(error)}`);
      }
    }

    try {
      values.theme = storage.getItem(HTTP_PREFERENCE_STORAGE_KEYS.theme);
    } catch (error) {
      values.theme = null;
      errors.push(`无法读取外观风格：${errorMessage(error)}`);
    }

    return { values, errors };
  }

  function savePreferences(patch) {
    const storage = resolveStorage();
    if (!storage || typeof storage.setItem !== 'function') {
      throw new Error('浏览器本地存储不可用。');
    }
    if (!patch || typeof patch !== 'object') return;
    for (const [key, value] of Object.entries(patch)) {
      const storageKey = HTTP_PREFERENCE_STORAGE_KEYS[key];
      if (!storageKey || value === undefined) continue;
      storage.setItem(storageKey, String(value));
    }
  }

  function resetPreferences() {
    const errors = [];
    let storage;
    try {
      storage = resolveStorage();
    } catch (error) {
      errors.push(`无法保存默认界面偏好：${errorMessage(error)}`);
      return { errors };
    }
    if (!storage || typeof storage.setItem !== 'function') {
      errors.push('无法保存默认界面偏好：浏览器本地存储不可用。');
      return { errors };
    }
    try {
      storage.setItem(HTTP_PREFERENCE_STORAGE_KEYS.theme, DEFAULT_UI_PREFERENCES.theme);
    } catch (error) {
      errors.push(`无法保存默认外观风格：${errorMessage(error)}`);
    }
    for (const spec of FONT_SIZE_SPECS) {
      try {
        storage.setItem(HTTP_PREFERENCE_STORAGE_KEYS[spec.id], String(spec.defaultValue));
      } catch (error) {
        errors.push(`无法保存${spec.label}默认字号：${errorMessage(error)}`);
      }
    }
    return { errors };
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
      listRecentWorkspaces: () => getJson('/api/recent-workspaces'),
      removeRecentWorkspace: (root) => postJson('/api/recent-workspaces/remove', { root }),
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
