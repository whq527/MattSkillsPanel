import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const extensionDirectory = path.dirname(fileURLToPath(import.meta.url));

// 默认回退到扩展目录下的 .data，而不是扩展目录本身：让安装目录只保留受版本控制的静态文件，
// 运行时写出的提示词覆盖、最近工作区与界面偏好统统落在带自带忽略规则的子目录里。
const defaultDataDirectory = path.join(extensionDirectory, '.data');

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
 * 3. 回退到扩展目录下的 .data
 *
 * 回退点从扩展目录本身下沉到 .data，是因为 HTTP 侧默认使用随机端口、实例化频繁，
 * 三份运行时 JSON 若直接写在安装目录里会污染仓库（还需在根 .gitignore 里逐个开洞）；
 * 独立子目录可以自带 `*` 忽略规则，Antigravity 侧显式传 ${PLUGIN_DATA}，行为不变。
 */
export function resolvePanelDataDirectory({
  dataDirectory,
  env = process.env,
  fallbackDirectory = defaultDataDirectory,
  requireExplicit = false,
} = {}) {
  const fallback = normalizeOptionalDirectory(fallbackDirectory, 'fallbackDirectory');
  if (!fallback) throw new TypeError('fallbackDirectory 必须是非空路径字符串。');

  const explicit = normalizeOptionalDirectory(dataDirectory, 'dataDirectory');
  const rawEnv = env && typeof env === 'object' ? env[DATA_DIRECTORY_ENV_VAR] : undefined;
  const fromEnv = typeof rawEnv === 'string' && rawEnv.trim() ? rawEnv.trim() : null;

  if (requireExplicit) {
    const selected = fromEnv ?? explicit;
    if (!selected) throw new TypeError('Codex 插件必须通过 MATT_PANEL_DATA_DIR 或 --data-dir 指定面板数据目录。');
    const volumeRooted = process.platform !== 'win32' || /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(selected);
    if (!path.isAbsolute(selected) || !volumeRooted) throw new TypeError('Codex 面板数据目录必须是绝对路径。');
    return path.resolve(selected);
  }

  return path.resolve(fromEnv ?? explicit ?? fallback);
}
