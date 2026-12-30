export const THEME_OPTIONS = Object.freeze(['system', 'light', 'dark']);

export const FONT_SIZE_SPECS = Object.freeze([
  Object.freeze({
    id: 'baseFontSize',
    property: '--base-font-size',
    defaultValue: 14,
    min: 12,
    max: 20,
    label: '整体文字',
  }),
  Object.freeze({
    id: 'cardTitleFontSize',
    property: '--card-title-font-size',
    defaultValue: 13,
    min: 11,
    max: 20,
    label: '卡片标题',
  }),
  Object.freeze({
    id: 'cardLabelFontSize',
    property: '--card-label-font-size',
    defaultValue: 10,
    min: 9,
    max: 16,
    label: '卡片标签',
  }),
]);

export const MANUAL_CLIPBOARD_COPY_REQUIRED = 'MANUAL_CLIPBOARD_COPY_REQUIRED';

// 真实复制结果必须携带实际生效的通道；不得把未报告的宿主或回退通道伪称为浏览器剪贴板。
export const CLIPBOARD_CHANNELS = Object.freeze({
  browser: Object.freeze({ channel: 'browser', label: '浏览器剪贴板（navigator.clipboard.writeText）' }),
  codex: Object.freeze({ channel: 'codex', label: 'Codex 桌面端通道（panel_write_clipboard）' }),
  system: Object.freeze({ channel: 'system', label: '本地系统剪贴板（panel_write_clipboard）' }),
  unknown: Object.freeze({ channel: 'unknown', label: '宿主未报告复制通道' }),
});

export function normalizeClipboardResult(result) {
  if (result && typeof result === 'object'
    && typeof result.channel === 'string' && result.channel.trim()) {
    const channel = result.channel.trim();
    const known = CLIPBOARD_CHANNELS[channel];
    const label = typeof result.label === 'string' && result.label.trim()
      ? result.label.trim()
      : (known?.label || channel);
    return Object.freeze({ channel, label });
  }
  return CLIPBOARD_CHANNELS.unknown;
}

export const DEFAULT_UI_PREFERENCES = Object.freeze({
  theme: 'system',
  baseFontSize: 14,
  cardTitleFontSize: 13,
  cardLabelFontSize: 10,
});

export const REQUIRED_TRANSPORT_METHODS = Object.freeze([
  'getSession',
  'selectRoot',
  'refresh',
  'readObject',
  'search',
  'listDirectories',
  'openWorkspace',
  'getHandoff',
  'listDocs',
  'readDoc',
  'listTodos',
  'createTodo',
  'patchTodo',
  'deleteTodo',
  'getProjectBadges',
  'getGitStatus',
  'getGitDiff',
  'listGitCommits',
  'getGitCommitDetail',
  'getGitCommitFileDiff',
  'getGitCommitLinks',
  'getGitTicketLinks',
  'listRecentWorkspaces',
  'removeRecentWorkspace',
  'saveProjectOrder',
  'resetProjectOrder',
  'getPromptTemplateConfig',
  'getPromptTemplates',
  'previewPromptTemplate',
  'savePromptTemplate',
  'listSkills',
  'getSkillDetail',
]);

const CSS_CUSTOM_PROPERTY_PATTERN = /^--[a-zA-Z0-9_-]+$/;
const UNSAFE_CSS_VALUE_PATTERN = /(?:url\s*\(|image-set\s*\(|expression\s*\(|@import|[;{}\x00-\x1f\x7f])/i;
const RESERVED_PANEL_CSS_VARS = new Set([
  '--base-font-size',
  '--card-title-font-size',
  '--card-label-font-size',
  '--scrollbar-rail-size',
]);

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function isPromiseLike(value) {
  return Boolean(value && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function');
}

export function findFontSizeSpec(specOrId) {
  if (typeof specOrId === 'string') {
    return FONT_SIZE_SPECS.find((spec) => spec.id === specOrId) || null;
  }
  if (specOrId && typeof specOrId === 'object' && typeof specOrId.id === 'string') {
    return FONT_SIZE_SPECS.find((spec) => spec.id === specOrId.id) || null;
  }
  return null;
}

export function validateThemePreference(theme) {
  if (typeof theme !== 'string' || !THEME_OPTIONS.includes(theme)) {
    throw new RangeError('外观风格只支持跟随系统、亮色或暗色。');
  }
  return theme;
}

export function validateFontSizePreference(specOrId, value) {
  const spec = findFontSizeSpec(specOrId);
  if (!spec) {
    throw new TypeError(`未知的字号偏好项：${String(specOrId)}`);
  }
  if (typeof value === 'boolean' || (typeof value === 'string' && !value.trim())) {
    throw new RangeError(`${spec.label}字号必须是 ${spec.min}–${spec.max} px 的整数。`);
  }
  const fontSize = Number(value);
  if (!Number.isInteger(fontSize) || fontSize < spec.min || fontSize > spec.max) {
    throw new RangeError(`${spec.label}字号必须是 ${spec.min}–${spec.max} px 的整数。`);
  }
  return fontSize;
}

export function normalizeHostTheme(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const theme = raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : null;
  const styles = {};
  if (raw.styles && typeof raw.styles === 'object' && !Array.isArray(raw.styles)) {
    for (const [key, value] of Object.entries(raw.styles)) {
      if (!CSS_CUSTOM_PROPERTY_PATTERN.test(key) || RESERVED_PANEL_CSS_VARS.has(key)) continue;
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed && !UNSAFE_CSS_VALUE_PATTERN.test(trimmed)) {
          styles[key] = trimmed;
        }
      }
    }
  }
  if (!theme && Object.keys(styles).length === 0) return null;
  return { theme, styles };
}

function assertFunction(fn, label) {
  if (typeof fn !== 'function') {
    throw new TypeError(`宿主适配器缺少必需方法：${label}`);
  }
}

export function createHostSession(adapter) {
  if (!adapter || typeof adapter !== 'object') {
    throw new TypeError('必须提供有效的面板宿主适配器对象。');
  }
  if (typeof adapter.instanceId !== 'string' || !adapter.instanceId.trim()) {
    throw new TypeError('宿主适配器必须提供非空的 instanceId。');
  }
  if (!adapter.transport || typeof adapter.transport !== 'object') {
    throw new TypeError('宿主适配器缺少 transport 接口。');
  }
  const transport = {};
  for (const method of REQUIRED_TRANSPORT_METHODS) {
    assertFunction(adapter.transport[method], `transport.${method}`);
    transport[method] = (...args) => adapter.transport[method](...args);
  }
  // Codex 模式在首次会话响应后才确定，按需读取可选能力。
  Object.defineProperty(transport, 'getSkillReference', {
    get: () => adapter.transport.getSkillReference,
  });
  Object.freeze(transport);

  if (!adapter.clipboard || typeof adapter.clipboard !== 'object') {
    throw new TypeError('宿主适配器缺少 clipboard 接口。');
  }
  assertFunction(adapter.clipboard.writeText, 'clipboard.writeText');

  if (!adapter.files || typeof adapter.files !== 'object') {
    throw new TypeError('宿主适配器缺少 files 接口。');
  }
  assertFunction(adapter.files.openMarkdown, 'files.openMarkdown');

  if (!adapter.preferences || typeof adapter.preferences !== 'object') {
    throw new TypeError('宿主适配器缺少 preferences 接口。');
  }
  assertFunction(adapter.preferences.load, 'preferences.load');
  assertFunction(adapter.preferences.save, 'preferences.save');

  if (!adapter.lifecycle || typeof adapter.lifecycle !== 'object') {
    throw new TypeError('宿主适配器缺少 lifecycle 接口。');
  }
  assertFunction(adapter.lifecycle.readInitialRoot, 'lifecycle.readInitialRoot');
  assertFunction(adapter.lifecycle.syncUrlRoot, 'lifecycle.syncUrlRoot');
  assertFunction(adapter.lifecycle.releaseInstance, 'lifecycle.releaseInstance');
  assertFunction(adapter.lifecycle.subscribeUnload, 'lifecycle.subscribeUnload');

  const preferences = Object.freeze({
    load: () => adapter.preferences.load(),
    save: (patch) => adapter.preferences.save(patch),
    reset: typeof adapter.preferences.reset === 'function'
      ? () => adapter.preferences.reset()
      : null,
    getHostTheme: typeof adapter.preferences.getHostTheme === 'function'
      ? () => adapter.preferences.getHostTheme()
      : () => null,
    subscribeHostTheme: typeof adapter.preferences.subscribeHostTheme === 'function'
      ? (listener) => {
        const unsubscribe = adapter.preferences.subscribeHostTheme(listener);
        return typeof unsubscribe === 'function' ? unsubscribe : () => {};
      }
      : () => () => {},
  });

  return Object.freeze({
    instanceId: adapter.instanceId,
    transport,
    preferences,
    async writeClipboard(text) {
      if (typeof text !== 'string') {
        throw new TypeError('剪贴板写入内容必须是字符串。');
      }
      return normalizeClipboardResult(await adapter.clipboard.writeText(text));
    },
    async openMarkdownFile(item) {
      return adapter.files.openMarkdown(item);
    },
    // 「文档」视图的打开原文件：宿主适配器未提供时优雅降级为「不支持」，由调用方提示并保留面板内预览。
    async openDocFile(doc) {
      if (typeof adapter.files.openDoc !== 'function') {
        return {
          requested: false,
          fallback: 'preview',
          reason: 'method-not-supported',
          message: '当前宿主不支持直接打开原文件，已保留面板内预览；可点击「复制路径」在外部打开。',
        };
      }
      return adapter.files.openDoc(doc);
    },
    // 仅独立浏览器宿主提供「在新标签页打开」.html；其他宿主为 false，界面不显示该动作。
    canOpenDocInBrowser: typeof adapter.files.openDocInBrowser === 'function',
    async openDocInBrowser(doc) {
      if (typeof adapter.files.openDocInBrowser !== 'function') {
        throw new Error('当前宿主不支持在新标签页打开 HTML 文档。');
      }
      return adapter.files.openDocInBrowser(doc);
    },
    // 仅 HTTP / VS Code 宿主启用未提交非删除文件的「打开原文件」；MCP Apps 宿主固定为 false。
    canOpenGitFile: typeof adapter.files.openGitFile === 'function',
    async openGitFile(params) {
      if (typeof adapter.files.openGitFile !== 'function') {
        throw new Error('当前宿主不支持直接打开工作树文件，请改用「复制相对路径」。');
      }
      return adapter.files.openGitFile(params);
    },
    openFileActionLabel(item) {
      if (typeof adapter.files.openActionLabel === 'function') {
        return adapter.files.openActionLabel(item);
      }
      return `在 VS Code 中打开「${item?.title || '当前对象'}」Markdown 文件`;
    },
    openFileActionTitle(item) {
      if (typeof adapter.files.openActionTitle === 'function') {
        return adapter.files.openActionTitle(item);
      }
      return '在 VS Code 中打开 Markdown 文件';
    },
    readInitialRoot() {
      const result = adapter.lifecycle.readInitialRoot();
      if (!result || typeof result !== 'object') return { present: false, value: '' };
      return {
        present: Boolean(result.present),
        value: typeof result.value === 'string' ? result.value : '',
      };
    },
    syncUrlRoot(root) {
      adapter.lifecycle.syncUrlRoot(root);
    },
    releaseInstance() {
      adapter.lifecycle.releaseInstance();
    },
    subscribeUnload(handler) {
      const unsubscribe = adapter.lifecycle.subscribeUnload(handler);
      return typeof unsubscribe === 'function' ? unsubscribe : () => {};
    },
    subscribeExternalRootChange(handler) {
      if (typeof adapter.lifecycle.onExternalRootChange !== 'function') return () => {};
      const unsubscribe = adapter.lifecycle.onExternalRootChange(handler);
      return typeof unsubscribe === 'function' ? unsubscribe : () => {};
    },
    setRecoveryRootProvider(provider) {
      if (typeof adapter.transport.setRecoveryRootProvider === 'function') {
        adapter.transport.setRecoveryRootProvider(provider);
      } else if (typeof adapter.setRecoveryRootProvider === 'function') {
        adapter.setRecoveryRootProvider(provider);
      }
    },
    onInstanceRecovered(listener) {
      if (typeof adapter.transport.onInstanceRecovered === 'function') {
        const unsubscribe = adapter.transport.onInstanceRecovered(listener);
        return typeof unsubscribe === 'function' ? unsubscribe : () => {};
      }
      if (typeof adapter.onInstanceRecovered === 'function') {
        const unsubscribe = adapter.onInstanceRecovered(listener);
        return typeof unsubscribe === 'function' ? unsubscribe : () => {};
      }
      return () => {};
    },
  });
}

function unwrapLoadedPreferences(loaded) {
  if (!loaded || typeof loaded !== 'object') {
    return { values: {}, errors: [] };
  }
  if (loaded.values && typeof loaded.values === 'object' && !Array.isArray(loaded.values)) {
    return {
      values: loaded.values,
      errors: Array.isArray(loaded.errors) ? loaded.errors.filter((item) => typeof item === 'string' && item) : [],
    };
  }
  return { values: loaded, errors: [] };
}

export function createPreferenceCoordinator(host, domHooks) {
  let selectedTheme = DEFAULT_UI_PREFERENCES.theme;
  let currentHostTheme = null;
  const appliedHostCssVars = new Set();
  const touchedFields = new Set();
  const fieldSaveSeq = new Map();
  let mutationSeq = 0;

  function syncHostCssVariables(styles) {
    const nextEntries = styles && typeof styles === 'object' ? Object.entries(styles) : [];
    const nextKeys = new Set(nextEntries.map(([key]) => key));
    for (const key of appliedHostCssVars) {
      if (!nextKeys.has(key)) {
        domHooks.removeHostCssVariable?.(key);
        appliedHostCssVars.delete(key);
      }
    }
    for (const [key, value] of nextEntries) {
      domHooks.setHostCssVariable?.(key, value);
      appliedHostCssVars.add(key);
    }
  }

  function renderTheme() {
    if (selectedTheme === 'system') {
      const effectiveTheme = currentHostTheme?.theme ?? domHooks.getSystemTheme?.() ?? null;
      domHooks.applyThemeSelection('system', effectiveTheme);
      syncHostCssVariables(currentHostTheme?.styles || null);
      return;
    }
    domHooks.applyThemeSelection(selectedTheme, selectedTheme);
    syncHostCssVariables(null);
  }

  function applyDefaultPreferences() {
    for (const spec of FONT_SIZE_SPECS) {
      domHooks.applyFontSizeValue(spec, spec.defaultValue);
    }
    selectedTheme = DEFAULT_UI_PREFERENCES.theme;
    renderTheme();
  }

  function applyLoadedPreferences(rawLoaded, { respectTouched = false } = {}) {
    const { values, errors: initialErrors } = unwrapLoadedPreferences(rawLoaded);
    const errors = [...initialErrors];

    for (const spec of FONT_SIZE_SPECS) {
      if (respectTouched && touchedFields.has(spec.id)) continue;
      const stored = values[spec.id];
      if (stored === null || stored === undefined) {
        domHooks.applyFontSizeValue(spec, spec.defaultValue);
        continue;
      }
      try {
        const fontSize = validateFontSizePreference(spec, stored);
        domHooks.applyFontSizeValue(spec, fontSize);
      } catch (error) {
        domHooks.applyFontSizeValue(spec, spec.defaultValue);
        errors.push(`已忽略无效的${spec.label}字号：${errorMessage(error)}`);
      }
    }

    if (!(respectTouched && touchedFields.has('theme'))) {
      const storedTheme = values.theme;
      if (storedTheme === null || storedTheme === undefined) {
        selectedTheme = DEFAULT_UI_PREFERENCES.theme;
        renderTheme();
      } else {
        try {
          selectedTheme = validateThemePreference(storedTheme);
          renderTheme();
        } catch (error) {
          selectedTheme = DEFAULT_UI_PREFERENCES.theme;
          renderTheme();
          errors.push(`已忽略无效的外观风格：${errorMessage(error)}`);
        }
      }
    }

    if (!respectTouched || errors.length > 0) {
      domHooks.setError(errors.join(' '));
    }
  }

  function restore() {
    let loaded;
    try {
      loaded = host.preferences.load();
    } catch (error) {
      applyDefaultPreferences();
      domHooks.setError(`无法读取界面偏好：${errorMessage(error)}`);
      return null;
    }

    if (isPromiseLike(loaded)) {
      applyDefaultPreferences();
      return loaded.then(
        (resolved) => {
          applyLoadedPreferences(resolved, { respectTouched: true });
        },
        // 读取失败必须让用户看到：默认值已生效，但静默失败会让人误以为偏好丢失。
        (error) => {
          domHooks.setError(`无法读取界面偏好：${errorMessage(error)}`);
        },
      );
    }

    applyLoadedPreferences(loaded, { respectTouched: false });
    return null;
  }

  // 拖动滑块的即时反馈：只更新界面并把字段标记为「用户已改动」，落盘交给调用方防抖后的 saveFontSize，
  // 这样迟到的异步读取不会覆盖正在拖动的值，也不会为每次 input 触发一次磁盘写。
  function previewFontSize(specOrId, value) {
    const spec = findFontSizeSpec(specOrId);
    if (!spec) return null;
    let fontSize;
    try {
      fontSize = validateFontSizePreference(spec, value);
    } catch {
      return null;
    }
    domHooks.applyFontSizeValue(spec, fontSize);
    domHooks.setError('');
    touchedFields.add(spec.id);
    return fontSize;
  }

  function saveFontSize(specOrId, value) {
    const spec = findFontSizeSpec(specOrId);
    if (!spec) {
      domHooks.setError(`未知的字号偏好项：${String(specOrId)}`);
      return null;
    }
    let fontSize;
    try {
      fontSize = validateFontSizePreference(spec, value);
      domHooks.applyFontSizeValue(spec, fontSize);
      domHooks.setError('');
    } catch (error) {
      domHooks.setError(errorMessage(error));
      return null;
    }

    touchedFields.add(spec.id);
    mutationSeq += 1;
    const seq = (fieldSaveSeq.get(spec.id) || 0) + 1;
    fieldSaveSeq.set(spec.id, seq);

    try {
      const result = host.preferences.save({ [spec.id]: fontSize });
      if (isPromiseLike(result)) {
        return result.catch((error) => {
          if (fieldSaveSeq.get(spec.id) === seq) {
            domHooks.setError(`${spec.label}字号已调整，但无法保存设置：${errorMessage(error)}`);
          }
        });
      }
    } catch (error) {
      domHooks.setError(`${spec.label}字号已调整，但无法保存设置：${errorMessage(error)}`);
    }
    return null;
  }

  function saveTheme(theme) {
    try {
      selectedTheme = validateThemePreference(theme);
      renderTheme();
      domHooks.setError('');
    } catch (error) {
      domHooks.setError(errorMessage(error));
      return null;
    }

    touchedFields.add('theme');
    mutationSeq += 1;
    const seq = (fieldSaveSeq.get('theme') || 0) + 1;
    fieldSaveSeq.set('theme', seq);

    try {
      const result = host.preferences.save({ theme: selectedTheme });
      if (isPromiseLike(result)) {
        return result.catch((error) => {
          if (fieldSaveSeq.get('theme') === seq) {
            domHooks.setError(`外观风格已切换，但无法保存设置：${errorMessage(error)}`);
          }
        });
      }
    } catch (error) {
      domHooks.setError(`外观风格已切换，但无法保存设置：${errorMessage(error)}`);
    }
    return null;
  }

  function applyResetErrors(result, seq) {
    if (mutationSeq !== seq) return;
    if (result && typeof result === 'object' && Array.isArray(result.errors) && result.errors.length) {
      domHooks.setError(result.errors.join(' '));
    }
  }

  function reset() {
    mutationSeq += 1;
    const seq = mutationSeq;
    touchedFields.add('theme');
    fieldSaveSeq.set('theme', (fieldSaveSeq.get('theme') || 0) + 1);
    for (const spec of FONT_SIZE_SPECS) {
      touchedFields.add(spec.id);
      fieldSaveSeq.set(spec.id, (fieldSaveSeq.get(spec.id) || 0) + 1);
    }

    applyDefaultPreferences();
    domHooks.setError('');

    try {
      const result = host.preferences.reset
        ? host.preferences.reset()
        : host.preferences.save({ ...DEFAULT_UI_PREFERENCES });
      if (isPromiseLike(result)) {
        return result.then(
          (resolved) => applyResetErrors(resolved, seq),
          (error) => {
            if (mutationSeq === seq) {
              domHooks.setError(`无法保存默认界面偏好：${errorMessage(error)}`);
            }
          },
        );
      }
      applyResetErrors(result, seq);
    } catch (error) {
      domHooks.setError(`无法保存默认界面偏好：${errorMessage(error)}`);
    }
    return null;
  }

  function applyHostTheme(rawHostTheme) {
    currentHostTheme = normalizeHostTheme(rawHostTheme);
    renderTheme();
  }

  function bindHostTheme() {
    const initial = host.preferences.getHostTheme?.();
    if (initial) {
      applyHostTheme(initial);
    }
    const unbindHost = host.preferences.subscribeHostTheme((nextHostTheme) => {
      applyHostTheme(nextHostTheme);
    });
    const unbindSystem = domHooks.subscribeSystemTheme?.(() => renderTheme());
    return () => {
      unbindHost?.();
      unbindSystem?.();
    };
  }

  return Object.freeze({
    restore,
    previewFontSize,
    saveFontSize,
    saveTheme,
    reset,
    bindHostTheme,
    applyHostTheme,
    getSelectedTheme: () => selectedTheme,
  });
}
