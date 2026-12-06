import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const MAX_MARKDOWN_BYTES = 1024 * 1024;

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function isWithin(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

export function toRelativePath(root, absolute) {
  return path.relative(root, absolute).split(path.sep).join('/');
}

export function unique(values) {
  return [...new Set(values)];
}

export function hashMarkdown(markdown) {
  return createHash('sha256').update(markdown, 'utf8').digest('hex');
}

export async function validateWorkspaceRoot(input) {
  const entered = typeof input === 'string' ? input.trim() : '';
  if (!entered || entered.length > 4096) {
    throw new RequestError(400, '请输入有效的绝对工作区路径。');
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(entered)
    || entered.startsWith('\\\\')
    || entered.startsWith('//')
    || entered.startsWith('~')) {
    throw new RequestError(400, '远程 URI、UNC / 设备路径和波浪号路径不接受；请手动输入本地绝对目录。');
  }
  if (!path.isAbsolute(entered)) {
    throw new RequestError(400, '路径必须是当前设备上的绝对目录；相对路径不接受。');
  }

  const absolute = path.resolve(entered);
  let info;
  try {
    info = await fs.lstat(absolute);
  } catch (error) {
    throw new RequestError(400, `目录不可访问：${error.message}`);
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new RequestError(400, '工作区根必须是可访问的本地目录，不能是符号链接。');
  }

  let realPath;
  try {
    realPath = await fs.realpath(absolute);
    await fs.access(realPath, fsConstants.R_OK | fsConstants.X_OK);
  } catch (error) {
    throw new RequestError(400, `目录不可访问：${error.message}`);
  }
  return realPath;
}

// 交接文档由会话写入 .scratch/handoff/，文件名固定为 <YYYYMMDD-HHMMSS-mmm>-<短标题>.md。
// 面板只按文件名里的时间戳前缀取最新一份，不读正文、不推测路径。
const HANDOFF_FILE_PATTERN = /^(\d{8}-\d{6}-\d{3})-[^\\/]+\.md$/i;

export async function findLatestHandoffDocument(root) {
  const scratchRoot = path.join(root, '.scratch');
  const handoffRoot = path.join(scratchRoot, 'handoff');
  let entries;
  try {
    entries = await fs.readdir(handoffRoot, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { file: null, path: null };
    throw new Error(`无法列出 .scratch/handoff：${error.message}`);
  }
  const candidates = entries.filter((entry) => entry.isFile() && HANDOFF_FILE_PATTERN.test(entry.name));
  if (!candidates.length) return { file: null, path: null };
  const names = [];
  for (const entry of candidates.sort((a, b) => HANDOFF_FILE_PATTERN.exec(a.name)[1].localeCompare(HANDOFF_FILE_PATTERN.exec(b.name)[1]))) {
    const relativePath = toRelativePath(root, path.join(handoffRoot, entry.name));
    try {
      await readSafeMarkdown(root, scratchRoot, relativePath);
      names.push(entry.name);
    } catch {
      // 不可安全读取的交接文档不参与「最新」判定，也不冒充可用路径。
    }
  }
  if (!names.length) return { file: null, path: null };
  const file = names.at(-1);
  return { file, path: path.join(root, '.scratch', 'handoff', file) };
}

export async function readSafeMarkdown(root, scratchRoot, relativePath) {
  const parts = String(relativePath).split('/');
  if (!parts.length || parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('拒绝不安全的相对路径。');
  }

  let current = root;
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    if (!isWithin(root, current) || !isWithin(scratchRoot, current)) {
      throw new Error('目标路径越出已确认工作区的 .scratch 子树。');
    }

    const info = await fs.lstat(current);
    if (info.isSymbolicLink()) throw new Error('路径包含符号链接；为避免越界读取已拒绝。');
    const isLast = index === parts.length - 1;
    if (isLast) {
      if (!info.isFile()) throw new Error('目标不再是普通 Markdown 文件。');
      if (info.size > MAX_MARKDOWN_BYTES) throw new Error('文件超过 1 MiB 读取上限，未读取正文。');
    } else if (!info.isDirectory()) {
      throw new Error('路径中的目录已不可用。');
    }
  }

  const realPath = await fs.realpath(current);
  if (!isWithin(root, realPath) || !isWithin(scratchRoot, realPath)) {
    throw new Error('真实文件路径越出已确认工作区的 .scratch 子树。');
  }
  return fs.readFile(realPath, 'utf8');
}


// 项目文档只读：边界是整个工作区根（不限 .scratch），其余纪律与 readSafeMarkdown 相同。
export async function readSafeProjectFile(root, relativePath) {
  const parts = String(relativePath).split('/');
  if (!parts.length || parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\'))) {
    throw new Error('拒绝不安全的相对路径。');
  }

  let current = root;
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    if (!isWithin(root, current)) throw new Error('目标路径越出已确认的工作区根。');
    const info = await fs.lstat(current);
    if (info.isSymbolicLink()) throw new Error('路径包含符号链接；为避免越界读取已拒绝。');
    if (index === parts.length - 1) {
      if (!info.isFile()) throw new Error('目标不再是普通文件。');
      if (info.size > MAX_MARKDOWN_BYTES) throw new Error('文件超过 1 MiB 读取上限，未读取正文。');
    } else if (!info.isDirectory()) {
      throw new Error('路径中的目录已不可用。');
    }
  }

  const realPath = await fs.realpath(current);
  if (!isWithin(root, realPath)) throw new Error('真实文件路径越出已确认的工作区根。');
  return fs.readFile(realPath, 'utf8');
}

// Ensure each directory component beneath the confirmed .scratch tree is a real directory.
export async function ensureDirectoryWithin(root, absoluteDirectory) {
  const absoluteRoot = path.resolve(root);
  const scratchRoot = path.join(absoluteRoot, '.scratch');
  const target = path.resolve(absoluteDirectory);
  if (!path.isAbsolute(absoluteDirectory)
    || !isWithin(absoluteRoot, target)
    || !isWithin(scratchRoot, target)) {
    throw new Error('目标目录必须位于已确认工作区的 .scratch 子树内。');
  }

  const relative = path.relative(absoluteRoot, target);
  const parts = relative.split(path.sep).filter(Boolean);
  let current = absoluteRoot;
  for (const part of parts) {
    current = path.join(current, part);
    if (!isWithin(absoluteRoot, current) || !isWithin(scratchRoot, current)) {
      throw new Error('目标目录越出已确认工作区的 .scratch 子树。');
    }
    try {
      await fs.mkdir(current, { recursive: true });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    const info = await fs.lstat(current);
    if (info.isSymbolicLink()) throw new Error('目录路径包含符号链接；为避免越界写入已拒绝。');
    if (!info.isDirectory()) throw new Error('目标路径中的目录已不可用。');
  }

  const real = await fs.realpath(target);
  if (!isWithin(absoluteRoot, real) || !isWithin(scratchRoot, real)) {
    throw new Error('目标目录的真实路径越出已确认工作区的 .scratch 子树。');
  }
  return real;
}

const MAX_BROWSE_ENTRIES = 500;

async function detectLocalRoots() {
  if (process.platform !== 'win32') return ['/'];
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const checks = await Promise.all(letters.map(async (letter) => {
    const drive = `${letter}:\\`;
    try {
      await fs.access(drive, fsConstants.R_OK | fsConstants.X_OK);
      return drive;
    } catch {
      return null;
    }
  }));
  return checks.filter(Boolean);
}

async function hasScratchDirectory(directory) {
  try {
    const info = await fs.lstat(path.join(directory, '.scratch'));
    return !info.isSymbolicLink() && info.isDirectory();
  } catch {
    return false;
  }
}

export async function listLocalDirectories(inputPath, fallbackPaths = []) {
  const roots = await detectLocalRoots();
  let current = null;
  if (typeof inputPath === 'string' && inputPath.trim()) {
    current = await validateWorkspaceRoot(inputPath);
  } else {
    for (const candidate of [...fallbackPaths, os.homedir(), ...roots]) {
      if (typeof candidate !== 'string' || !candidate.trim()) continue;
      try {
        current = await validateWorkspaceRoot(candidate);
        break;
      } catch {
        // 候选默认目录不可用时继续尝试下一个。
      }
    }
    if (!current) throw new RequestError(400, '无法定位可访问的本地起始目录，请手动输入绝对路径。');
  }

  let rawEntries;
  try {
    rawEntries = await fs.readdir(current, { withFileTypes: true });
  } catch (error) {
    throw new RequestError(400, `无法列出目录内容：${error.message}`);
  }

  const dirs = rawEntries
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .sort((left, right) => {
      const leftDot = left.name.startsWith('.');
      const rightDot = right.name.startsWith('.');
      if (leftDot !== rightDot) return leftDot ? 1 : -1;
      return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
    });

  const truncated = dirs.length > MAX_BROWSE_ENTRIES;
  const visible = dirs.slice(0, MAX_BROWSE_ENTRIES);
  const [hasScratch, entries] = await Promise.all([
    hasScratchDirectory(current),
    Promise.all(visible.map(async (entry) => {
      const fullPath = path.join(current, entry.name);
      return {
        name: entry.name,
        path: fullPath,
        hasScratch: await hasScratchDirectory(fullPath),
      };
    })),
  ]);

  const parent = path.dirname(current);
  return {
    path: current,
    parent: parent === current ? null : parent,
    roots,
    hasScratch,
    entries,
    truncated,
  };
}
