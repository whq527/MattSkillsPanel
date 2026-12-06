import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const extensionDirectory = path.dirname(fileURLToPath(import.meta.url));

export const DATA_DIRECTORY_ENV_VAR = 'MATT_PANEL_DATA_DIR';

function normalizeOptionalDirectory(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`${label} 必须是非空路径字符串。`);
  }
  return value.trim();
}

/**
 * 解析面板可写持久化数据目录：
 * 1. 显式环境变量 MATT_PANEL_DATA_DIR（便于 Antigravity 用户覆写默认插件数据目录并与 VS Code 共享配置）
 * 2. 调用方显式传入的 dataDirectory（例如插件启动参数 --data-dir / ${PLUGIN_DATA}）
 * 3. 回退到扩展自身目录（完全遵守 ADR 0004，Copilot Canvas 与独立浏览器行为零变化）
 */
export function resolvePanelDataDirectory({
  dataDirectory,
  env = process.env,
  fallbackDirectory = extensionDirectory,
} = {}) {
  const fallback = normalizeOptionalDirectory(fallbackDirectory, 'fallbackDirectory');
  if (!fallback) throw new TypeError('fallbackDirectory 必须是非空路径字符串。');

  const explicit = normalizeOptionalDirectory(dataDirectory, 'dataDirectory');
  const rawEnv = env && typeof env === 'object' ? env[DATA_DIRECTORY_ENV_VAR] : undefined;
  const fromEnv = typeof rawEnv === 'string' && rawEnv.trim() ? rawEnv.trim() : null;

  return path.resolve(fromEnv ?? explicit ?? fallback);
}
