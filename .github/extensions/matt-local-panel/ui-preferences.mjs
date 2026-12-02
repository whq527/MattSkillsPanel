import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const UI_PREFERENCES_FILENAME = 'ui-preferences.json';

export const THEME_OPTIONS = Object.freeze(['system', 'light', 'dark']);

export const FONT_SIZE_BOUNDS = Object.freeze({
  baseFontSize: Object.freeze({ min: 12, max: 20, defaultValue: 14, label: '整体文字' }),
  cardTitleFontSize: Object.freeze({ min: 11, max: 20, defaultValue: 13, label: '卡片标题' }),
  cardLabelFontSize: Object.freeze({ min: 9, max: 16, defaultValue: 10, label: '卡片标签' }),
});

export const DEFAULT_UI_PREFERENCES = Object.freeze({
  theme: 'system',
  baseFontSize: FONT_SIZE_BOUNDS.baseFontSize.defaultValue,
  cardTitleFontSize: FONT_SIZE_BOUNDS.cardTitleFontSize.defaultValue,
  cardLabelFontSize: FONT_SIZE_BOUNDS.cardLabelFontSize.defaultValue,
});

const ALLOWED_KEYS = new Set(['theme', 'baseFontSize', 'cardTitleFontSize', 'cardLabelFontSize']);
const writeQueues = new Map();

function preferencesPath(directory) {
  return path.join(directory, UI_PREFERENCES_FILENAME);
}

function assertDirectory(directory) {
  if (typeof directory !== 'string' || !directory.trim()) {
    throw new TypeError('界面偏好目录必须是非空路径字符串。');
  }
}

function validateTheme(value) {
  if (typeof value !== 'string' || !THEME_OPTIONS.includes(value)) {
    throw new RangeError('外观风格只支持跟随系统（system）、亮色（light）或暗色（dark）。');
  }
  return value;
}

function validateFontSize(key, value) {
  const bounds = FONT_SIZE_BOUNDS[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < bounds.min || value > bounds.max) {
    throw new RangeError(`${bounds.label}字号必须是 ${bounds.min}–${bounds.max} px 的整数。`);
  }
  return value;
}

export function validateUiPreferencesPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new TypeError('界面偏好必须是对象。');
  }
  const unknown = Object.keys(patch).filter((key) => !ALLOWED_KEYS.has(key));
  if (unknown.length) {
    throw new RangeError(`包含不支持的界面偏好字段：${unknown.join('、')}`);
  }
  const normalized = {};
  if (Object.hasOwn(patch, 'theme') && patch.theme !== undefined) {
    normalized.theme = validateTheme(patch.theme);
  }
  for (const key of Object.keys(FONT_SIZE_BOUNDS)) {
    if (Object.hasOwn(patch, key) && patch[key] !== undefined) {
      normalized[key] = validateFontSize(key, patch[key]);
    }
  }
  return normalized;
}

function sanitizeStoredPreferences(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_UI_PREFERENCES };
  }
  const result = { ...DEFAULT_UI_PREFERENCES };
  if (typeof raw.theme === 'string' && THEME_OPTIONS.includes(raw.theme)) {
    result.theme = raw.theme;
  }
  for (const [key, bounds] of Object.entries(FONT_SIZE_BOUNDS)) {
    const candidate = raw[key];
    if (typeof candidate === 'number' && Number.isInteger(candidate)
      && candidate >= bounds.min && candidate <= bounds.max) {
      result[key] = candidate;
    }
  }
  return result;
}

function enqueueWrite(directory, task) {
  const key = path.resolve(directory);
  const previous = writeQueues.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(task);
  writeQueues.set(key, current);
  return current.finally(() => {
    if (writeQueues.get(key) === current) writeQueues.delete(key);
  });
}

async function writePreferences(directory, preferences) {
  await mkdir(directory, { recursive: true });
  const target = preferencesPath(directory);
  const temporary = path.join(directory, `.ui-preferences-${process.pid}-${randomUUID()}.tmp`);
  const contents = `${JSON.stringify(preferences, null, 2)}\n`;
  try {
    await writeFile(temporary, contents, { flag: 'wx' });
    await rename(temporary, target);
  } catch (error) {
    try {
      await rm(temporary, { force: true });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], `保存界面偏好失败，且无法清理临时文件：${temporary}`);
    }
    throw new Error(`保存界面偏好失败：${error.message}`, { cause: error });
  }
}

export async function loadUiPreferences(directory) {
  assertDirectory(directory);
  try {
    const raw = await readFile(preferencesPath(directory), 'utf8');
    return sanitizeStoredPreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_UI_PREFERENCES };
  }
}

export async function saveUiPreferences(directory, patch) {
  assertDirectory(directory);
  const validated = validateUiPreferencesPatch(patch);
  return enqueueWrite(directory, async () => {
    const existing = await loadUiPreferences(directory);
    const next = { ...existing, ...validated };
    await writePreferences(directory, next);
    return next;
  });
}
