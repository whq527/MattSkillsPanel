import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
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
