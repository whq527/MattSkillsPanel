import fs from 'node:fs/promises';
import path from 'node:path';

// 读取 docs/agents/workspace.yaml 里可选的 projectDocs 段（只读，不改写文件，因此不影响 backendId/layout 等字段）。
// 只支持受限格式的最小解析，任何异常都返回空配置，由调用方退回默认发现：
//   projectDocs:
//     - group: domain        # 可选
//       paths:
//         - docs/design
//         - docs/x.md
//     - docs/other.md        # 简写：默认分组

const MAX_CONFIG_BYTES = 256 * 1024;
const MAX_ENTRIES = 200;
const CONFIG_PATH = ['docs', 'agents', 'workspace.yaml'];

function unquote(value) {
  const text = value.replace(/\s+#.*$/, '').trim();
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    return text.slice(1, -1);
  }
  return text;
}

export function parseProjectDocsConfig(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  const start = lines.findIndex((line) => /^projectDocs\s*:\s*(#.*)?$/.test(line));
  if (start < 0) return [];
  const entries = [];
  let current = null;
  let pathsIndent = -1;

  const startItem = () => {
    current = { group: undefined, paths: [] };
    entries.push(current);
    pathsIndent = -1;
  };
  const applyKey = (key, value, indent) => {
    if (!current) return;
    if (key === 'group') current.group = unquote(value);
    else if (key === 'paths') {
      pathsIndent = indent;
      if (value.trim() && !value.trim().startsWith('#')) {
        const inline = value.trim().match(/^\[(.*)\]$/);
        if (inline) current.paths.push(...inline[1].split(',').map(unquote).filter(Boolean));
      }
    }
  };

  for (let index = start + 1; index < lines.length; index += 1) {
    const raw = lines[index];
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    if (indent === 0) break; // 下一个顶层键
    const trimmed = raw.trim();
    if (trimmed.startsWith('- ') || trimmed === '-') {
      const content = trimmed.slice(1).trim();
      if (current && pathsIndent >= 0 && indent > pathsIndent) {
        const value = unquote(content);
        if (value) current.paths.push(value);
        continue;
      }
      startItem();
      const keyed = content.match(/^(group|paths)\s*:(.*)$/);
      if (keyed) applyKey(keyed[1], keyed[2], indent + 2);
      else if (content) current.paths.push(unquote(content));
      continue;
    }
    const keyed = trimmed.match(/^(group|paths)\s*:(.*)$/);
    if (keyed) applyKey(keyed[1], keyed[2], indent);
  }
  return entries.filter((entry) => entry.paths.length > 0).slice(0, MAX_ENTRIES);
}

// 规范化并拒绝越界写法；合法返回工作区内相对 posix 路径，否则返回 null。
export function normalizeConfiguredPath(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > 1024 || text.includes('\0') || text.includes('\\')) return null;
  if (path.posix.isAbsolute(text) || /^[A-Za-z]:/.test(text)) return null;
  const parts = text.split('/').filter((part) => part && part !== '.');
  if (!parts.length || parts.includes('..')) return null;
  return parts.join('/');
}

export async function readProjectDocsConfig(root) {
  const absolute = path.join(root, ...CONFIG_PATH);
  try {
    let current = root;
    for (const part of CONFIG_PATH) {
      current = path.join(current, part);
      if ((await fs.lstat(current)).isSymbolicLink()) return [];
    }
    const info = await fs.lstat(absolute);
    if (!info.isFile() || info.size > MAX_CONFIG_BYTES) return [];
    return parseProjectDocsConfig(await fs.readFile(absolute, 'utf8'));
  } catch {
    return [];
  }
}
