import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { RequestError, isWithin } from './workspace.mjs';

export const GIT_DEFAULT_TIMEOUT_MS = 10_000;
export const GIT_LIST_MAX_BYTES = 4 * 1024 * 1024;
export const GIT_STATUS_MAX_ENTRIES = 2000;
export const GIT_MAX_CONCURRENCY = 2;

export const GIT_FIXED_PREFIX_ARGS = Object.freeze([
  '--no-optional-locks',
  '-c', 'core.quotepath=false',
  '-c', 'i18n.logOutputEncoding=utf-8',
  '-c', 'color.ui=never',
]);

// 供 #06 / #08 diff 与 show 复用，统一禁止外挂 diff/textconv 与 fsmonitor。
export const GIT_DIFF_SAFETY_ARGS = Object.freeze([
  '--no-ext-diff',
  '--no-textconv',
  '-c', 'diff.external=',
  '-c', 'core.fsmonitor=false',
  '-M',
  '-c', 'diff.renameLimit=1000',
]);

export const WORKTREE_ID_PATTERN = /^wt_[0-9a-f]{16}$/;
const MAX_STDERR_BYTES = 64 * 1024;

export class GitExecutionError extends Error {
  constructor(gitCode, message, { cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'GitExecutionError';
    this.gitCode = gitCode;
  }
}

export function buildGitEnv(baseEnv = process.env) {
  return {
    ...baseEnv,
    // 刻意保留用户/系统 gitconfig（不设 GIT_CONFIG_GLOBAL/GIT_CONFIG_NOSYSTEM），
    // 以兼容 Windows 的 core.longpaths 与 safe.directory；仅禁用交互与可选锁。
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_PAGER: 'cat',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
  };
}

export function normalizeLineEndings(text) {
  return String(text ?? '').replace(/\r\n/g, '\n');
}

export function normalizeDisplayPath(rawPath) {
  return String(rawPath ?? '').replace(/\\/g, '/');
}

export function validateGitRelativePath(rawPath) {
  if (typeof rawPath !== 'string') {
    throw new RequestError(400, '文件路径无效。');
  }
  if (!rawPath || !rawPath.trim()) {
    throw new RequestError(400, '文件路径不能为空。');
  }
  if (rawPath.includes('\0')) {
    throw new RequestError(400, '文件路径包含非法空字符。');
  }
  if (rawPath.includes('\\') || rawPath.startsWith('/') || /^[a-zA-Z]:/.test(rawPath)) {
    throw new RequestError(400, '仅接受以 / 分隔的仓库相对路径，拒绝绝对路径。');
  }
  const segments = rawPath.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new RequestError(400, '拒绝包含 .、.. 或空段的不安全路径。');
  }
  return rawPath;
}

export function validateWorktreeId(rawWorktreeId) {
  if (rawWorktreeId === undefined || rawWorktreeId === null || rawWorktreeId === '') {
    return null;
  }
  if (typeof rawWorktreeId !== 'string' || !WORKTREE_ID_PATTERN.test(rawWorktreeId)) {
    throw new RequestError(400, '观测工作树标识（worktreeId）无效。');
  }
  return rawWorktreeId;
}

export function normalizePathKey(targetPath, platform = process.platform) {
  const resolved = path.resolve(targetPath);
  let normalized = resolved.replace(/\\/g, '/');
  if (platform === 'win32') normalized = normalized.toLowerCase();
  if (normalized.length > 1 && normalized.endsWith('/') && !/^[a-z]:\/$/i.test(normalized)) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

export function computeWorktreeId(targetPath, platform = process.platform) {
  const key = normalizePathKey(targetPath, platform);
  const digest = createHash('sha256').update(key, 'utf8').digest('hex');
  return `wt_${digest.slice(0, 16)}`;
}

function shortWorktreeLabel(displayPath) {
  const trimmed = displayPath.replace(/\/+$/, '');
  const parts = trimmed.split('/').filter(Boolean);
  if (parts.length <= 2) return trimmed;
  return `${parts.at(-2)}/${parts.at(-1)}`;
}

function killChildProcess(child) {
  try {
    child.kill('SIGKILL');
  } catch {
    try {
      child.kill();
    } catch {
      // 进程已退出时忽略。
    }
  }
}

export async function runGit(args, {
  cwd,
  timeoutMs = GIT_DEFAULT_TIMEOUT_MS,
  maxBytes = GIT_LIST_MAX_BYTES,
  env = process.env,
  gitRunner,
  allowTruncate = false,
} = {}) {
  const fullArgs = [...GIT_FIXED_PREFIX_ARGS, ...args];
  const gitEnv = buildGitEnv(env);

  if (typeof gitRunner === 'function') {
    try {
      const result = await gitRunner({
        command: 'git',
        args: fullArgs,
        cwd,
        env: gitEnv,
        timeoutMs,
        maxBytes,
        allowTruncate,
      });
      const stdoutBuffer = Buffer.isBuffer(result?.stdoutBuffer)
        ? result.stdoutBuffer
        : Buffer.from(String(result?.stdout ?? ''), 'utf8');
      return {
        exitCode: typeof result?.exitCode === 'number' ? result.exitCode : 0,
        stdout: normalizeLineEndings(result?.stdout ?? stdoutBuffer.toString('utf8')),
        stdoutBuffer,
        stderr: normalizeLineEndings(result?.stderr ?? ''),
        truncated: Boolean(result?.truncated),
      };
    } catch (error) {
      if (error instanceof GitExecutionError) throw error;
      if (error?.code === 'ENOENT' || error?.gitCode === 'GIT_UNAVAILABLE') {
        throw new GitExecutionError('GIT_UNAVAILABLE', '未检测到可用的 git 可执行文件。', { cause: error });
      }
      if (error?.gitCode === 'TIMEOUT') {
        throw new GitExecutionError('TIMEOUT', error.message || `Git 查询超时（超过 ${Math.round(timeoutMs / 1000)} 秒）。`, { cause: error });
      }
      if (error?.gitCode === 'BYTE_LIMIT') {
        throw new GitExecutionError('BYTE_LIMIT', error.message || 'Git 输出超过安全上限，已中止读取。', { cause: error });
      }
      throw new GitExecutionError('EXEC_ERROR', error instanceof Error ? error.message : String(error), { cause: error });
    }
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let byteExceeded = false;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const stdoutChunks = [];
    const stderrChunks = [];

    let child;
    try {
      child = spawn('git', fullArgs, {
        shell: false,
        windowsHide: true,
        cwd,
        env: gitEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      if (error?.code === 'ENOENT') {
        reject(new GitExecutionError('GIT_UNAVAILABLE', '未检测到可用的 git 可执行文件。', { cause: error }));
      } else {
        reject(new GitExecutionError('EXEC_ERROR', `无法启动 git：${error.message}`, { cause: error }));
      }
      return;
    }

    const finishReject = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };

    const finishResolve = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killChildProcess(child);
      finishReject(new GitExecutionError('TIMEOUT', `Git 查询超时（超过 ${Math.round(timeoutMs / 1000)} 秒），已终止子进程。`));
    }, timeoutMs);
    timer.unref?.();

    child.once('error', (error) => {
      if (error?.code === 'ENOENT') {
        finishReject(new GitExecutionError('GIT_UNAVAILABLE', '未检测到可用的 git 可执行文件。', { cause: error }));
      } else {
        finishReject(new GitExecutionError('EXEC_ERROR', `Git 执行失败：${error.message}`, { cause: error }));
      }
    });

    child.stdout?.on('data', (chunk) => {
      if (settled || byteExceeded) return;
      if (stdoutBytes + chunk.length > maxBytes) {
        byteExceeded = true;
        if (allowTruncate) {
          const remaining = Math.max(0, maxBytes - stdoutBytes);
          if (remaining > 0) stdoutChunks.push(chunk.subarray(0, remaining));
          stdoutBytes = maxBytes;
          killChildProcess(child);
        } else {
          killChildProcess(child);
          finishReject(new GitExecutionError('BYTE_LIMIT', `Git 输出超过安全上限（${Math.round(maxBytes / (1024 * 1024))} MiB），已中止读取。`));
        }
        return;
      }
      stdoutBytes += chunk.length;
      stdoutChunks.push(chunk);
    });

    child.stderr?.on('data', (chunk) => {
      if (settled || stderrBytes >= MAX_STDERR_BYTES) return;
      const remaining = MAX_STDERR_BYTES - stderrBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stderrBytes += slice.length;
      stderrChunks.push(slice);
    });

    child.once('close', (code) => {
      if (settled) return;
      if (timedOut) {
        finishReject(new GitExecutionError('TIMEOUT', `Git 查询超时（超过 ${Math.round(timeoutMs / 1000)} 秒），已终止子进程。`));
        return;
      }
      if (byteExceeded && !allowTruncate) {
        finishReject(new GitExecutionError('BYTE_LIMIT', `Git 输出超过安全上限（${Math.round(maxBytes / (1024 * 1024))} MiB），已中止读取。`));
        return;
      }
      const stdoutBuffer = Buffer.concat(stdoutChunks);
      const stderr = normalizeLineEndings(Buffer.concat(stderrChunks).toString('utf8')).trim();
      finishResolve({
        exitCode: code ?? (byteExceeded ? 0 : 1),
        stdout: normalizeLineEndings(stdoutBuffer.toString('utf8')),
        stdoutBuffer,
        stderr,
        truncated: byteExceeded,
      });
    });
  });
}

function classifyGitError(stderr) {
  const text = normalizeLineEndings(stderr || '').trim();
  if (/dubious ownership/i.test(text)) {
    return {
      repoState: 'git-error',
      errorCode: 'DUBIOUS_OWNERSHIP',
      message: text,
    };
  }
  if (/not a git repository/i.test(text)) {
    return {
      repoState: 'not-a-repo',
      errorCode: null,
      message: '当前目录不是 Git 仓库。',
    };
  }
  return {
    repoState: 'git-error',
    errorCode: 'GIT_ERROR',
    message: text || 'Git 命令执行失败。',
  };
}

function classifyExecutionError(error) {
  if (error instanceof GitExecutionError) {
    if (error.gitCode === 'GIT_UNAVAILABLE') {
      return {
        repoState: 'git-unavailable',
        errorCode: 'GIT_UNAVAILABLE',
        message: error.message,
      };
    }
    return {
      repoState: 'git-error',
      errorCode: error.gitCode,
      message: error.message,
    };
  }
  return {
    repoState: 'git-error',
    errorCode: 'GIT_ERROR',
    message: error instanceof Error ? error.message : String(error),
  };
}

export function parseWorktreePorcelain(stdout) {
  const normalized = normalizeLineEndings(stdout);
  const blocks = normalized.split(/\n\n+/).map((block) => block.trim()).filter(Boolean);
  const entries = [];

  for (const block of blocks) {
    const lines = block.split('\n');
    const record = {
      rawPath: '',
      head: null,
      branch: null,
      detached: false,
      bare: false,
      locked: false,
      lockedReason: null,
      prunable: false,
      prunableReason: null,
    };
    for (const line of lines) {
      if (line.startsWith('worktree ')) {
        record.rawPath = line.slice('worktree '.length);
      } else if (line.startsWith('HEAD ')) {
        record.head = line.slice('HEAD '.length).trim() || null;
      } else if (line.startsWith('branch ')) {
        const ref = line.slice('branch '.length).trim();
        record.branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
      } else if (line === 'detached') {
        record.detached = true;
      } else if (line === 'bare') {
        record.bare = true;
      } else if (line === 'locked' || line.startsWith('locked ')) {
        record.locked = true;
        record.lockedReason = line.length > 'locked'.length ? line.slice('locked '.length).trim() || null : null;
      } else if (line === 'prunable' || line.startsWith('prunable ')) {
        record.prunable = true;
        record.prunableReason = line.length > 'prunable'.length ? line.slice('prunable '.length).trim() || null : null;
      }
    }
    if (record.rawPath) entries.push(record);
  }
  return entries;
}

async function canonicalizeMaybeMissingPath(rawPath) {
  try {
    return await fs.realpath(rawPath);
  } catch {
    const parent = path.dirname(rawPath);
    const base = path.basename(rawPath);
    if (parent && parent !== rawPath) {
      try {
        const realParent = await fs.realpath(parent);
        return path.join(realParent, base);
      } catch {
        // 父目录同样不可访问时退回原路径。
      }
    }
    return rawPath;
  }
}

async function resolveWorktreeList(toplevelRealPath, gitOptions) {
  let result;
  try {
    result = await runGit(['worktree', 'list', '--porcelain'], {
      cwd: toplevelRealPath,
      ...gitOptions,
    });
  } catch {
    return null;
  }
  if (result.exitCode !== 0) return null;

  const rawEntries = parseWorktreePorcelain(result.stdout);
  const currentKey = normalizePathKey(toplevelRealPath);
  const resolved = [];
  const bareIds = new Set();

  for (let rawIndex = 0; rawIndex < rawEntries.length; rawIndex += 1) {
    const entry = rawEntries[rawIndex];
    if (entry.bare) {
      bareIds.add(computeWorktreeId(entry.rawPath));
      try {
        bareIds.add(computeWorktreeId(await fs.realpath(entry.rawPath)));
      } catch {
        // 忽略无法 realpath 的 bare 路径。
      }
      continue;
    }

    let realPath = null;
    let accessible = false;
    if (!entry.prunable) {
      try {
        const resolvedCandidate = await fs.realpath(entry.rawPath);
        const stat = await fs.stat(resolvedCandidate);
        if (stat.isDirectory()) {
          await fs.access(resolvedCandidate, fsConstants.R_OK | fsConstants.X_OK);
          realPath = resolvedCandidate;
          accessible = true;
        }
      } catch {
        accessible = false;
      }
    }
    const idTarget = realPath || await canonicalizeMaybeMissingPath(entry.rawPath);
    const displayPath = normalizeDisplayPath(realPath || idTarget);
    const isCurrent = normalizePathKey(idTarget) === currentKey;
    const isPrunable = Boolean(entry.prunable || !accessible);
    const shortHead = entry.head && !/^0+$/.test(entry.head) ? entry.head.slice(0, 7) : null;

    resolved.push({
      id: computeWorktreeId(idTarget),
      path: displayPath,
      realPath,
      shortPath: shortWorktreeLabel(displayPath),
      branch: entry.branch,
      head: entry.head && !/^0+$/.test(entry.head) ? entry.head : null,
      shortHead,
      detached: Boolean(entry.detached),
      isMain: rawIndex === 0,
      isCurrent,
      locked: Boolean(entry.locked),
      lockedReason: entry.lockedReason,
      prunable: isPrunable,
      rawPrunable: Boolean(entry.prunable),
      prunableReason: entry.prunableReason || (!accessible && !entry.prunable ? '目录不可访问' : null),
      accessible,
      available: Boolean(accessible && !isPrunable),
    });
  }

  return { worktrees: resolved, bareIds };
}

export async function verifyWorktreeSubdir(worktreeRealPath, scopePrefix) {
  if (!scopePrefix) return { exists: true, subdirRealPath: worktreeRealPath };
  const segments = scopePrefix.split('/').filter(Boolean);
  let current = worktreeRealPath;
  for (const segment of segments) {
    current = path.join(current, segment);
    if (!isWithin(worktreeRealPath, current)) {
      return { exists: false, reason: 'unsafe' };
    }
    let info;
    try {
      info = await fs.lstat(current);
    } catch {
      return { exists: false, reason: 'missing' };
    }
    if (info.isSymbolicLink() || !info.isDirectory()) {
      return { exists: false, reason: 'unsafe' };
    }
  }
  try {
    const realTarget = await fs.realpath(current);
    if (!isWithin(worktreeRealPath, realTarget)) {
      return { exists: false, reason: 'unsafe' };
    }
    await fs.access(realTarget, fsConstants.R_OK | fsConstants.X_OK);
    return { exists: true, subdirRealPath: realTarget };
  } catch {
    return { exists: false, reason: 'missing' };
  }
}

export async function detectInProgressOperation(gitDir) {
  if (!gitDir) return null;
  const checks = [
    ['rebase-merge', 'REBASE'],
    ['rebase-apply', 'REBASE'],
    ['MERGE_HEAD', 'MERGE'],
    ['CHERRY_PICK_HEAD', 'CHERRY-PICK'],
    ['REVERT_HEAD', 'REVERT'],
    ['BISECT_LOG', 'BISECT'],
  ];
  for (const [sentinel, op] of checks) {
    try {
      await fs.lstat(path.join(gitDir, sentinel));
      return op;
    } catch {
      // 不存在时继续检查下一个哨兵。
    }
  }
  return null;
}

function publicWorktree(entry) {
  return {
    id: entry.id,
    path: entry.path,
    shortPath: entry.shortPath,
    branch: entry.branch,
    head: entry.head,
    shortHead: entry.shortHead,
    detached: entry.detached,
    isMain: entry.isMain,
    isCurrent: entry.isCurrent,
    locked: entry.locked,
    lockedReason: entry.lockedReason,
    prunable: entry.prunable,
    prunableReason: entry.prunableReason,
    available: Boolean(entry.available ?? (entry.accessible && !entry.prunable)),
  };
}

// 共享的观测工作树与子目录边界解析接缝：供 #05 getGitStatus 以及 #06/#07/#08 明细接口共同复用。
export async function resolveGitTarget(confirmedRoot, { worktreeId: rawWorktreeId, allowFallback = false } = {}, gitOptions = {}) {
  const requestedWorktreeId = validateWorktreeId(rawWorktreeId);

  let revParse;
  try {
    revParse = await runGit(
      ['rev-parse', '--show-toplevel', '--show-prefix', '--git-dir', '--is-shallow-repository'],
      { cwd: confirmedRoot, ...gitOptions },
    );
  } catch (error) {
    return { ok: false, ...classifyExecutionError(error) };
  }

  if (revParse.exitCode !== 0) {
    return { ok: false, ...classifyGitError(revParse.stderr) };
  }

  const lines = revParse.stdout.split('\n');
  const rawToplevel = (lines[0] || '').trim();
  const rawGitDir = (lines[2] || '').trim();
  const isShallow = (lines[3] || '').trim() === 'true';

  if (!rawToplevel) {
    return { ok: false, repoState: 'not-a-repo', errorCode: null, message: '当前目录不是 Git 仓库。' };
  }

  let toplevelRealPath;
  let confirmedRealPath;
  try {
    toplevelRealPath = await fs.realpath(rawToplevel);
    confirmedRealPath = await fs.realpath(confirmedRoot);
  } catch (error) {
    return {
      ok: false,
      repoState: 'git-error',
      errorCode: 'GIT_ERROR',
      message: `无法解析仓库根目录真实路径：${error.message}`,
    };
  }

  if (!isWithin(toplevelRealPath, confirmedRealPath)) {
    return {
      ok: false,
      repoState: 'git-error',
      errorCode: 'GIT_ERROR',
      message: '当前目录真实路径不在仓库根目录边界内。',
    };
  }

  const relativeToTop = path.relative(toplevelRealPath, confirmedRealPath);
  const scopePrefix = relativeToTop ? relativeToTop.split(path.sep).join('/') : '';

  let currentGitDir = null;
  if (rawGitDir) {
    const candidateGitDir = path.isAbsolute(rawGitDir) ? rawGitDir : path.resolve(confirmedRealPath, rawGitDir);
    try {
      currentGitDir = await fs.realpath(candidateGitDir);
    } catch {
      currentGitDir = candidateGitDir;
    }
  }

  const discovered = await resolveWorktreeList(toplevelRealPath, gitOptions);
  const currentId = computeWorktreeId(toplevelRealPath);
  const fallbackSelf = {
    id: currentId,
    path: normalizeDisplayPath(toplevelRealPath),
    realPath: toplevelRealPath,
    shortPath: shortWorktreeLabel(normalizeDisplayPath(toplevelRealPath)),
    branch: null,
    head: null,
    shortHead: null,
    detached: false,
    isMain: true,
    isCurrent: true,
    locked: false,
    lockedReason: null,
    prunable: false,
    rawPrunable: false,
    prunableReason: null,
    accessible: true,
    available: true,
  };
  const worktrees = discovered && discovered.worktrees.length > 0 ? discovered.worktrees : [fallbackSelf];
  const bareIds = discovered?.bareIds ?? new Set();
  const currentWorktree = worktrees.find((item) => item.isCurrent) || worktrees[0];

  if (requestedWorktreeId && bareIds.has(requestedWorktreeId)) {
    throw new RequestError(400, '观测工作树标识指向 bare 仓库，已拒绝访问。');
  }

  let targetWorktree = currentWorktree;
  let worktreeFallback = null;

  if (requestedWorktreeId && requestedWorktreeId !== currentWorktree.id) {
    const matched = worktrees.find((item) => item.id === requestedWorktreeId);
    if (!matched || matched.prunable || !matched.accessible || !matched.realPath) {
      const reason = !matched
        ? 'not-found'
        : (matched.rawPrunable ? 'prunable' : 'inaccessible');
      const message = '原观测工作树已失效或不可访问，已自动回退到当前项目工作树。';
      if (!allowFallback) {
        const error = new RequestError(409, message);
        error.code = 'WORKTREE_UNAVAILABLE';
        throw error;
      }
      worktreeFallback = {
        reason,
        previousWorktreeId: requestedWorktreeId,
        message,
      };
      targetWorktree = currentWorktree;
    } else {
      targetWorktree = matched;
    }
  }

  let targetGitDir = currentGitDir;
  let targetIsShallow = isShallow;
  if (targetWorktree.id !== currentWorktree.id) {
    try {
      const targetRev = await runGit(
        ['rev-parse', '--git-dir', '--is-shallow-repository'],
        { cwd: targetWorktree.realPath, ...gitOptions },
      );
      if (targetRev.exitCode === 0) {
        const targetLines = targetRev.stdout.split('\n');
        const targetRawGitDir = (targetLines[0] || '').trim();
        targetIsShallow = (targetLines[1] || '').trim() === 'true';
        if (targetRawGitDir) {
          const absGitDir = path.isAbsolute(targetRawGitDir)
            ? targetRawGitDir
            : path.resolve(targetWorktree.realPath, targetRawGitDir);
          try {
            targetGitDir = await fs.realpath(absGitDir);
          } catch {
            targetGitDir = absGitDir;
          }
        }
      }
    } catch {
      targetGitDir = null;
    }
  }

  const subdirCheck = await verifyWorktreeSubdir(targetWorktree.realPath, scopePrefix);
  return {
    ok: true,
    scopePrefix,
    toplevel: targetWorktree.path,
    targetWorktree,
    currentWorktree,
    worktrees,
    gitDir: targetGitDir,
    isShallow: targetIsShallow,
    subdirMissing: !subdirCheck.exists,
    subdirMissingReason: subdirCheck.exists ? null : (subdirCheck.reason || 'missing'),
    subdirRealPath: subdirCheck.subdirRealPath || null,
    worktreeFallback,
  };
}

function splitFirstNSpaces(text, count) {
  const fields = [];
  let start = 0;
  for (let i = 0; i < count; i += 1) {
    const spaceIndex = text.indexOf(' ', start);
    if (spaceIndex < 0) return null;
    fields.push(text.slice(start, spaceIndex));
    start = spaceIndex + 1;
  }
  fields.push(text.slice(start));
  return fields;
}

function normalizeStatusCode(ch) {
  if (ch === 'M' || ch === 'A' || ch === 'D' || ch === 'R' || ch === 'C' || ch === 'U') return ch;
  if (ch === 'T') return 'M';
  return 'M';
}

function mapScopedPath(rawPath, scopePrefix) {
  const normalized = normalizeDisplayPath(rawPath);
  if (!scopePrefix) return { inScope: true, relPath: normalized };
  const prefixSlash = `${scopePrefix}/`;
  if (!normalized.startsWith(prefixSlash)) return { inScope: false, relPath: null };
  return { inScope: true, relPath: normalized.slice(prefixSlash.length) };
}

export function parseStatusPorcelainV2(stdoutBuffer, { scopePrefix = '', maxEntries = GIT_STATUS_MAX_ENTRIES } = {}) {
  const rawTokens = [];
  let offset = 0;
  while (offset < stdoutBuffer.length) {
    const nulIndex = stdoutBuffer.indexOf(0, offset);
    if (nulIndex < 0) {
      const tail = stdoutBuffer.subarray(offset).toString('utf8');
      if (tail) rawTokens.push(tail);
      break;
    }
    rawTokens.push(stdoutBuffer.subarray(offset, nulIndex).toString('utf8'));
    offset = nulIndex + 1;
  }

  let branchOid = null;
  let branchHead = null;
  let upstream = null;
  let ahead = 0;
  let behind = 0;

  const rawGroups = {
    conflict: [],
    staged: [],
    unstaged: [],
    untracked: [],
  };

  for (let i = 0; i < rawTokens.length; i += 1) {
    const token = rawTokens[i];
    if (!token) continue;

    if (token.startsWith('# ')) {
      const header = normalizeLineEndings(token).trim();
      if (header.startsWith('# branch.oid ')) {
        branchOid = header.slice('# branch.oid '.length).trim();
      } else if (header.startsWith('# branch.head ')) {
        branchHead = header.slice('# branch.head '.length).trim();
      } else if (header.startsWith('# branch.upstream ')) {
        upstream = header.slice('# branch.upstream '.length).trim() || null;
      } else if (header.startsWith('# branch.ab ')) {
        const match = /^\+(\d+)\s+-(\d+)$/.exec(header.slice('# branch.ab '.length).trim());
        if (match) {
          ahead = Number(match[1]);
          behind = Number(match[2]);
        }
      }
      continue;
    }

    if (token.startsWith('? ')) {
      const rawPath = token.slice(2);
      const mapped = mapScopedPath(rawPath, scopePrefix);
      if (!mapped.inScope || !mapped.relPath) continue;
      rawGroups.untracked.push({
        group: 'untracked',
        code: '?',
        xy: '??',
        path: mapped.relPath,
        oldPath: null,
        hasBothSides: false,
        isSubmodule: false,
        submoduleState: null,
        conflictType: null,
      });
      continue;
    }

    if (token.startsWith('! ')) continue;

    if (token.startsWith('u ')) {
      // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
      const fields = splitFirstNSpaces(token, 10);
      if (!fields) continue;
      const xy = fields[1];
      const sub = fields[2];
      const mapped = mapScopedPath(fields[10], scopePrefix);
      if (!mapped.inScope || !mapped.relPath) continue;
      const isSubmodule = sub.startsWith('S');
      rawGroups.conflict.push({
        group: 'conflict',
        code: 'U',
        xy,
        path: mapped.relPath,
        oldPath: null,
        hasBothSides: false,
        isSubmodule,
        submoduleState: isSubmodule ? sub : null,
        conflictType: xy,
      });
      continue;
    }

    if (token.startsWith('1 ')) {
      // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      const fields = splitFirstNSpaces(token, 8);
      if (!fields) continue;
      const xy = fields[1];
      const sub = fields[2];
      const mapped = mapScopedPath(fields[8], scopePrefix);
      if (!mapped.inScope || !mapped.relPath) continue;
      const x = xy[0] || '.';
      const y = xy[1] || '.';
      const hasStaged = x !== '.' && x !== ' ';
      const hasUnstaged = y !== '.' && y !== ' ';
      const hasBothSides = hasStaged && hasUnstaged;
      const isSubmodule = sub.startsWith('S');
      const submoduleState = isSubmodule ? sub : null;

      if (hasStaged) {
        rawGroups.staged.push({
          group: 'staged',
          code: normalizeStatusCode(x),
          xy,
          path: mapped.relPath,
          oldPath: null,
          hasBothSides,
          isSubmodule,
          submoduleState,
          conflictType: null,
        });
      }
      if (hasUnstaged) {
        rawGroups.unstaged.push({
          group: 'unstaged',
          code: normalizeStatusCode(y),
          xy,
          path: mapped.relPath,
          oldPath: null,
          hasBothSides,
          isSubmodule,
          submoduleState,
          conflictType: null,
        });
      }
      continue;
    }

    if (token.startsWith('2 ')) {
      // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>\0
      const fields = splitFirstNSpaces(token, 9);
      const rawOrigPath = rawTokens[i + 1] ?? '';
      i += 1;
      if (!fields) continue;
      const xy = fields[1];
      const sub = fields[2];
      const rawNewPath = fields[9];
      const mappedNew = mapScopedPath(rawNewPath, scopePrefix);
      const mappedOrig = mapScopedPath(rawOrigPath, scopePrefix);
      const x = xy[0] || '.';
      const y = xy[1] || '.';
      const hasStaged = x !== '.' && x !== ' ';
      const hasUnstaged = y !== '.' && y !== ' ';
      const isSubmodule = sub.startsWith('S');
      const submoduleState = isSubmodule ? sub : null;

      if (mappedNew.inScope && mappedOrig.inScope) {
        const hasBothSides = hasStaged && hasUnstaged;
        if (hasStaged) {
          rawGroups.staged.push({
            group: 'staged',
            code: normalizeStatusCode(x),
            xy,
            path: mappedNew.relPath,
            oldPath: mappedOrig.relPath,
            hasBothSides,
            isSubmodule,
            submoduleState,
            conflictType: null,
          });
        }
        if (hasUnstaged) {
          rawGroups.unstaged.push({
            group: 'unstaged',
            code: normalizeStatusCode(y),
            xy,
            path: mappedNew.relPath,
            oldPath: null,
            hasBothSides,
            isSubmodule,
            submoduleState,
            conflictType: null,
          });
        }
      } else if (mappedNew.inScope && !mappedOrig.inScope) {
        // 跨子目录迁入：丢弃越界 oldPath，归一为 A。
        const hasBothSides = hasStaged && hasUnstaged;
        if (hasStaged) {
          rawGroups.staged.push({
            group: 'staged',
            code: 'A',
            xy,
            path: mappedNew.relPath,
            oldPath: null,
            hasBothSides,
            isSubmodule,
            submoduleState,
            conflictType: null,
          });
        }
        if (hasUnstaged) {
          rawGroups.unstaged.push({
            group: 'unstaged',
            code: normalizeStatusCode(y),
            xy,
            path: mappedNew.relPath,
            oldPath: null,
            hasBothSides,
            isSubmodule,
            submoduleState,
            conflictType: null,
          });
        }
      } else if (!mappedNew.inScope && mappedOrig.inScope) {
        // 跨子目录迁出：丢弃越界 newPath，归一为 D。
        if (hasStaged && x === 'R') {
          rawGroups.staged.push({
            group: 'staged',
            code: 'D',
            xy,
            path: mappedOrig.relPath,
            oldPath: null,
            hasBothSides: false,
            isSubmodule,
            submoduleState,
            conflictType: null,
          });
        }
      }
    }
  }

  const totalCounts = {
    conflict: rawGroups.conflict.length,
    staged: rawGroups.staged.length,
    unstaged: rawGroups.unstaged.length,
    untracked: rawGroups.untracked.length,
  };
  const total = totalCounts.conflict + totalCounts.staged + totalCounts.unstaged + totalCounts.untracked;

  // 按「合并冲突 → 已暂存 → 未暂存 → 未跟踪」优先级截断至 2000 条。
  let remaining = maxEntries;
  const groups = {
    conflict: [],
    staged: [],
    unstaged: [],
    untracked: [],
  };
  for (const key of ['conflict', 'staged', 'unstaged', 'untracked']) {
    if (remaining <= 0) break;
    const items = rawGroups[key];
    if (items.length <= remaining) {
      groups[key] = items;
      remaining -= items.length;
    } else {
      groups[key] = items.slice(0, remaining);
      remaining = 0;
    }
  }

  const shown = groups.conflict.length + groups.staged.length + groups.unstaged.length + groups.untracked.length;
  const isUnborn = branchOid === '(initial)';
  const detached = branchHead === '(detached)';
  const head = !isUnborn && branchOid && !branchOid.startsWith('(') ? branchOid : null;
  const shortHead = head ? head.slice(0, 7) : null;
  const branch = !detached && branchHead && !branchHead.startsWith('(') ? branchHead : null;

  return {
    isUnborn,
    branch,
    detached,
    head,
    shortHead,
    upstream,
    ahead,
    behind,
    groups,
    counts: {
      conflict: totalCounts.conflict,
      staged: totalCounts.staged,
      unstaged: totalCounts.unstaged,
      untracked: totalCounts.untracked,
      total,
      shown,
    },
    entriesTruncated: total > shown,
    isClean: total === 0,
  };
}

function emptyStatusPayload(root, overrides = {}) {
  return {
    root,
    repoState: 'not-a-repo',
    message: null,
    errorCode: null,
    scopePrefix: '',
    toplevel: null,
    isShallow: false,
    branch: null,
    detached: false,
    head: null,
    shortHead: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    inProgressOp: null,
    worktrees: [],
    currentWorktreeId: null,
    observedWorktreeId: null,
    worktreeFallback: null,
    groups: {
      conflict: [],
      staged: [],
      unstaged: [],
      untracked: [],
    },
    counts: {
      conflict: 0,
      staged: 0,
      unstaged: 0,
      untracked: 0,
      total: 0,
      shown: 0,
    },
    entriesTruncated: false,
    isClean: true,
    ...overrides,
  };
}

export async function getGitStatus(confirmedRoot, { worktreeId, gitRunner, env } = {}) {
  const gitOptions = { gitRunner, env };
  const target = await resolveGitTarget(confirmedRoot, { worktreeId, allowFallback: true }, gitOptions);

  if (!target.ok) {
    return emptyStatusPayload(confirmedRoot, {
      repoState: target.repoState,
      errorCode: target.errorCode,
      message: target.message,
    });
  }

  const publicWorktrees = target.worktrees.map(publicWorktree);
  const base = {
    scopePrefix: target.scopePrefix,
    toplevel: target.toplevel,
    isShallow: target.isShallow,
    worktrees: publicWorktrees,
    currentWorktreeId: target.currentWorktree.id,
    observedWorktreeId: target.targetWorktree.id,
    worktreeFallback: target.worktreeFallback,
    branch: target.targetWorktree.branch,
    detached: target.targetWorktree.detached,
    head: target.targetWorktree.head,
    shortHead: target.targetWorktree.shortHead,
  };

  if (target.subdirMissing) {
    const message = target.subdirMissingReason === 'unsafe'
      ? `目标工作树中的子目录 \`${target.scopePrefix}\` 为符号链接或非有效目录，已拒绝读取且未放宽至全仓查看。`
      : `该工作树中不存在子目录 \`${target.scopePrefix}\`，未放宽至全仓查看。`;
    return emptyStatusPayload(confirmedRoot, {
      ...base,
      repoState: 'subdir-missing',
      message,
    });
  }

  const statusArgs = ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'];
  if (target.scopePrefix) {
    statusArgs.push('--', `${target.scopePrefix}/`);
  }

  let statusResult;
  try {
    statusResult = await runGit(statusArgs, {
      cwd: target.targetWorktree.realPath,
      ...gitOptions,
    });
  } catch (error) {
    return emptyStatusPayload(confirmedRoot, {
      ...base,
      ...classifyExecutionError(error),
    });
  }

  if (statusResult.exitCode !== 0) {
    return emptyStatusPayload(confirmedRoot, {
      ...base,
      ...classifyGitError(statusResult.stderr),
    });
  }

  const [parsed, inProgressOp] = await Promise.all([
    Promise.resolve(parseStatusPorcelainV2(statusResult.stdoutBuffer, { scopePrefix: target.scopePrefix })),
    detectInProgressOperation(target.gitDir),
  ]);

  return emptyStatusPayload(confirmedRoot, {
    ...base,
    repoState: parsed.isUnborn ? 'unborn' : 'ready',
    branch: parsed.branch,
    detached: parsed.detached,
    head: parsed.head,
    shortHead: parsed.shortHead,
    upstream: parsed.upstream,
    ahead: parsed.ahead,
    behind: parsed.behind,
    inProgressOp,
    groups: parsed.groups,
    counts: parsed.counts,
    entriesTruncated: parsed.entriesTruncated,
    isClean: parsed.isClean,
  });
}
