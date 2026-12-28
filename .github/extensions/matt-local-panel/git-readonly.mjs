import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { RequestError, isWithin } from './workspace.mjs';

export const GIT_DEFAULT_TIMEOUT_MS = 10_000;
export const GIT_HISTORY_SEARCH_TIMEOUT_MS = 15_000;
export const GIT_HISTORY_DEFAULT_LIMIT = 50;
export const GIT_HISTORY_MAX_LIMIT = 100;
export const GIT_HISTORY_SEARCH_MAX_SCAN = 5000;
export const GIT_COMMIT_MAX_FILES = 500;
export const GIT_LIST_MAX_BYTES = 4 * 1024 * 1024;
export const GIT_DIFF_RAW_MAX_BYTES = 512 * 1024;
export const GIT_PREVIEW_MAX_BYTES = 256 * 1024;
export const GIT_PREVIEW_MAX_LINES = 2000;
export const GIT_BINARY_SNIFF_BYTES = 8 * 1024;
export const GIT_STATUS_MAX_ENTRIES = 2000;
export const GIT_MAX_CONCURRENCY = 2;
export const GIT_EMPTY_TREE_HASH = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
export const GIT_DIFF_SCOPES = Object.freeze(['staged', 'unstaged', 'untracked', 'conflict']);
export const COMMIT_HASH_PATTERN = /^[0-9a-fA-F]{7,40}$/;

export const GIT_FIXED_PREFIX_ARGS = Object.freeze([
  '--no-optional-locks',
  '--literal-pathspecs',
  '-c', 'core.quotepath=false',
  '-c', 'i18n.logOutputEncoding=utf-8',
  '-c', 'color.ui=never',
  '-c', 'core.fsmonitor=false',
]);

// 供 #06 / #08 diff 与 show 复用：-c 配置项必须置于子命令（diff/show）之前，子命令选项置于其后。
export const GIT_DIFF_CONFIG_ARGS = Object.freeze([
  '-c', 'diff.external=',
  '-c', 'diff.renameLimit=1000',
]);

export const GIT_DIFF_COMMAND_ARGS = Object.freeze([
  '--no-ext-diff',
  '--no-textconv',
  '-M',
]);

export const GIT_DIFF_SAFETY_ARGS = Object.freeze([
  '-c', 'core.fsmonitor=false',
  ...GIT_DIFF_CONFIG_ARGS,
  ...GIT_DIFF_COMMAND_ARGS,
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
  if (segments.some((segment) => segment.toLowerCase() === '.git')) {
    throw new RequestError(400, '拒绝访问 .git 仓库元数据路径。');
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

// 统一只读流式执行入口：与 runGit 共用固定只读前缀、环境、超时、字节上限、stderr 上限
// 与子进程终止逻辑；供需要按记录早停或边读边解析的只读查询复用（不经过 shell，只接受只读命令）。
// onStdout 返回 'stop' 时立即终止子进程并把 stopped 置真，调用方保留其已消费的数据。
export async function streamGitOutput(args, {
  cwd,
  timeoutMs = GIT_DEFAULT_TIMEOUT_MS,
  maxBytes = GIT_LIST_MAX_BYTES,
  env = process.env,
  gitRunner,
  onStdout,
} = {}) {
  const emit = typeof onStdout === 'function' ? onStdout : () => {};
  if (typeof gitRunner === 'function') {
    let result;
    try {
      result = await runGit(args, {
        cwd,
        timeoutMs,
        maxBytes,
        allowTruncate: true,
        env,
        gitRunner,
      });
    } catch (error) {
      const gitCode = error instanceof GitExecutionError ? error.gitCode : 'EXEC_ERROR';
      return {
        stdoutBytes: gitCode === 'BYTE_LIMIT' ? maxBytes : 0,
        truncated: gitCode === 'BYTE_LIMIT',
        stopped: false,
        timedOut: gitCode === 'TIMEOUT',
        exitCode: null,
        stderr: error instanceof Error ? error.message : String(error),
        error: error instanceof GitExecutionError
          ? error
          : new GitExecutionError('EXEC_ERROR', error instanceof Error ? error.message : String(error), { cause: error }),
      };
    }
    let stopped = false;
    if (result.stdoutBuffer.length > 0) {
      try {
        stopped = emit(result.stdoutBuffer) === 'stop';
      } catch (error) {
        return {
          stdoutBytes: result.stdoutBuffer.length,
          truncated: Boolean(result.truncated),
          stopped: false,
          timedOut: false,
          exitCode: result.exitCode,
          stderr: result.stderr,
          error: new GitExecutionError('EXEC_ERROR', error instanceof Error ? error.message : String(error), { cause: error }),
        };
      }
    }
    return {
      stdoutBytes: result.stdoutBuffer.length,
      truncated: Boolean(result.truncated),
      stopped,
      timedOut: false,
      exitCode: result.exitCode,
      stderr: result.stderr,
      error: null,
    };
  }

  const fullArgs = [...GIT_FIXED_PREFIX_ARGS, ...args];
  const gitEnv = buildGitEnv(env);
  return new Promise((resolve) => {
    let settled = false;
    let timedOut = false;
    let truncated = false;
    let stopped = false;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    const stderrChunks = [];

    const finish = (exitCode, error = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        stdoutBytes,
        truncated,
        stopped,
        timedOut,
        exitCode,
        stderr: normalizeLineEndings(Buffer.concat(stderrChunks).toString('utf8')).trim(),
        error,
      });
    };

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
      resolve({
        stdoutBytes: 0,
        truncated: false,
        stopped: false,
        timedOut: false,
        exitCode: null,
        stderr: '',
        error: error?.code === 'ENOENT'
          ? new GitExecutionError('GIT_UNAVAILABLE', '未检测到可用的 git 可执行文件。', { cause: error })
          : new GitExecutionError('EXEC_ERROR', `无法启动 git：${error.message}`, { cause: error }),
      });
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      killChildProcess(child);
      finish(null);
    }, timeoutMs);
    timer.unref?.();

    child.once('error', (error) => {
      finish(null, error?.code === 'ENOENT'
        ? new GitExecutionError('GIT_UNAVAILABLE', '未检测到可用的 git 可执行文件。', { cause: error })
        : new GitExecutionError('EXEC_ERROR', `Git 执行失败：${error.message}`, { cause: error }));
    });

    child.stdout?.on('data', (chunk) => {
      if (settled || timedOut || truncated || stopped) return;
      let slice = chunk;
      let hitBytes = false;
      if (stdoutBytes + chunk.length > maxBytes) {
        const remaining = Math.max(0, maxBytes - stdoutBytes);
        slice = remaining > 0 ? chunk.subarray(0, remaining) : Buffer.alloc(0);
        stdoutBytes = maxBytes;
        hitBytes = true;
      } else {
        stdoutBytes += chunk.length;
      }
      if (slice.length > 0) {
        let stop = false;
        try {
          stop = emit(slice) === 'stop';
        } catch (error) {
          killChildProcess(child);
          finish(null, new GitExecutionError('EXEC_ERROR', error instanceof Error ? error.message : String(error), { cause: error }));
          return;
        }
        if (stop) {
          stopped = true;
          killChildProcess(child);
          finish(0);
          return;
        }
      }
      if (hitBytes) {
        truncated = true;
        killChildProcess(child);
        finish(0);
      }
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
      finish(code ?? 1);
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
    const resolvedHead = entry.head && !/^0+$/.test(entry.head) ? entry.head : null;
    const shortHead = resolvedHead ? resolvedHead.slice(0, 7) : null;

    resolved.push({
      id: computeWorktreeId(idTarget),
      path: displayPath,
      realPath,
      shortPath: shortWorktreeLabel(displayPath),
      branch: entry.branch,
      head: resolvedHead,
      shortHead,
      unborn: !resolvedHead,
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
    unborn: false,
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
  if (discovered === null) {
    try {
      const headProbe = await runGit(['rev-parse', '--verify', '-q', 'HEAD'], {
        cwd: toplevelRealPath,
        ...gitOptions,
      });
      if (headProbe.exitCode === 0) {
        const probedHead = headProbe.stdout.trim();
        if (COMMIT_HASH_PATTERN.test(probedHead) && !/^0+$/.test(probedHead)) {
          fallbackSelf.head = probedHead.toLowerCase();
          fallbackSelf.shortHead = fallbackSelf.head.slice(0, 7);
          fallbackSelf.unborn = false;
        }
      } else if (headProbe.exitCode === 1 && !headProbe.stderr.trim()) {
        fallbackSelf.unborn = true;
      }
    } catch {
      // 探测 HEAD 瞬态失败时保持 head=null 且 unborn=false，避免将正常仓库误判为未提交空仓。
    }
  }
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

function assertValidDiffScope(scope) {
  if (typeof scope !== 'string' || !GIT_DIFF_SCOPES.includes(scope)) {
    throw new RequestError(400, 'Diff 范围（scope）无效，仅支持 staged、unstaged、untracked、conflict。');
  }
  return scope;
}

function assertReadyTarget(target) {
  if (!target.ok) {
    const status = target.repoState === 'not-a-repo' ? 409 : 500;
    const error = new RequestError(status, target.message || '当前目录无法执行 Git 只读查询。');
    if (target.errorCode) error.code = target.errorCode;
    throw error;
  }
  if (target.subdirMissing) {
    const error = new RequestError(409, `该工作树中不存在子目录 \`${target.scopePrefix}\`，未放宽至全仓查看。`);
    error.code = 'SUBDIR_MISSING';
    throw error;
  }
}

function buildScopedRepoPath(target, relPath) {
  const repoPath = target.scopePrefix ? `${target.scopePrefix}/${relPath}` : relPath;
  const scopeBase = target.subdirRealPath || target.targetWorktree.realPath;
  const candidate = path.resolve(target.targetWorktree.realPath, repoPath);
  if (!isWithin(scopeBase, candidate)) {
    throw new RequestError(403, '文件路径超出当前工作区边界。');
  }
  return repoPath;
}

// 逐段 lstat 禁符号链接 + realpath 边界复核：用于未跟踪文件、冲突文件与打开原文件。
export async function resolveSafeWorktreeFileNoSymlink(target, relPath) {
  const scopeBase = target.subdirRealPath || target.targetWorktree.realPath;
  const segments = relPath.split('/');
  let current = scopeBase;

  for (let i = 0; i < segments.length; i += 1) {
    current = path.join(current, segments[i]);
    if (!isWithin(scopeBase, current)) {
      throw new RequestError(403, '文件路径超出当前工作区边界。');
    }
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
        return { exists: false, isFile: false, isDirectory: false, filePath: null, stat: null };
      }
      throw new RequestError(500, `无法读取文件元信息：${error.message}`);
    }
    if (stat.isSymbolicLink()) {
      throw new RequestError(403, '拒绝读取或打开符号链接路径。');
    }
    const isLast = i === segments.length - 1;
    if (!isLast && !stat.isDirectory()) {
      return { exists: false, isFile: false, isDirectory: false, filePath: null, stat: null };
    }
    if (isLast) {
      let realFile;
      try {
        realFile = await fs.realpath(current);
      } catch (error) {
        if (error?.code === 'ENOENT') {
          return { exists: false, isFile: false, isDirectory: false, filePath: null, stat: null };
        }
        throw new RequestError(500, `无法解析文件真实路径：${error.message}`);
      }
      if (!isWithin(scopeBase, realFile)) {
        throw new RequestError(403, '文件路径超出当前工作区边界。');
      }
      return {
        exists: true,
        isFile: stat.isFile(),
        isDirectory: stat.isDirectory(),
        filePath: realFile,
        stat,
      };
    }
  }

  return { exists: false, isFile: false, isDirectory: false, filePath: null, stat: null };
}

function sliceUtf8ToMaxBytes(text, maxBytes) {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return text;
  let end = maxBytes;
  // 退回到合法 UTF-8 字符边界，避免截断多字节字符。
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return buf.subarray(0, end).toString('utf8');
}

export function truncatePreviewText(rawText, {
  maxBytes = GIT_PREVIEW_MAX_BYTES,
  maxLines = GIT_PREVIEW_MAX_LINES,
  rawTruncated = false,
} = {}) {
  const normalized = normalizeLineEndings(rawText);
  if (!normalized) {
    return { content: '', shownLines: 0, truncated: Boolean(rawTruncated), truncatedReason: rawTruncated ? 'bytes' : null };
  }

  const hadTrailingNewline = normalized.endsWith('\n');
  const lines = normalized.split('\n');
  if (hadTrailingNewline) lines.pop();

  // 若上游按字节流式截断且未落在换行符上，丢弃末尾可能不完整的残行。
  if (rawTruncated && !hadTrailingNewline && lines.length > 1) {
    lines.pop();
  }

  const kept = [];
  let usedBytes = 0;
  let truncated = false;
  let truncatedReason = null;

  for (const line of lines) {
    if (kept.length >= maxLines) {
      truncated = true;
      truncatedReason = 'lines';
      break;
    }
    const lineBytes = Buffer.byteLength(line, 'utf8') + 1;
    if (usedBytes + lineBytes > maxBytes) {
      if (kept.length === 0) {
        const clipped = sliceUtf8ToMaxBytes(line, Math.max(0, maxBytes - 1));
        kept.push(clipped);
        usedBytes += Buffer.byteLength(clipped, 'utf8') + 1;
      }
      truncated = true;
      truncatedReason = 'bytes';
      break;
    }
    kept.push(line);
    usedBytes += lineBytes;
  }

  if (!truncated && rawTruncated) {
    truncated = true;
    truncatedReason = 'bytes';
  }

  const content = kept.length > 0 ? `${kept.join('\n')}\n` : '';
  return {
    content,
    shownLines: kept.length,
    truncated,
    truncatedReason,
  };
}

// 按上限分块流式只读文件（绝不 readFile 整文件）：首批最多 8 KiB 含 NUL 即判二进制不下发正文。
export async function readFilePreviewStream(filePath, {
  maxBytes = GIT_PREVIEW_MAX_BYTES,
  maxLines = GIT_PREVIEW_MAX_LINES,
  sniffBytes = GIT_BINARY_SNIFF_BYTES,
} = {}) {
  const handle = await fs.open(filePath, 'r');
  try {
    const chunks = [];
    const readLimit = maxBytes + 1;
    let totalRead = 0;
    let sniffChecked = 0;

    while (totalRead < readLimit) {
      const toRead = Math.min(sniffBytes, readLimit - totalRead);
      const buffer = Buffer.allocUnsafe(toRead);
      const { bytesRead } = await handle.read(buffer, 0, toRead, totalRead);
      if (bytesRead <= 0) break;

      const slice = buffer.subarray(0, bytesRead);
      if (sniffChecked < sniffBytes) {
        const sniffWindow = slice.subarray(0, Math.min(bytesRead, sniffBytes - sniffChecked));
        if (sniffWindow.includes(0)) {
          return {
            isBinary: true,
            isEmpty: false,
            content: '',
            shownLines: 0,
            truncated: false,
            truncatedReason: null,
          };
        }
        sniffChecked += sniffWindow.length;
      }

      chunks.push(slice);
      totalRead += bytesRead;
    }

    if (totalRead === 0) {
      return {
        isBinary: false,
        isEmpty: true,
        content: '',
        shownLines: 0,
        truncated: false,
        truncatedReason: null,
      };
    }

    const rawTruncated = totalRead > maxBytes;
    const rawBuffer = Buffer.concat(chunks, totalRead);
    const cappedBuffer = rawTruncated ? rawBuffer.subarray(0, maxBytes) : rawBuffer;
    const truncatedResult = truncatePreviewText(cappedBuffer.toString('utf8'), {
      maxBytes,
      maxLines,
      rawTruncated,
    });
    return {
      isBinary: false,
      isEmpty: false,
      ...truncatedResult,
    };
  } finally {
    await handle.close();
  }
}

async function querySingleEntryStatus(target, repoPath, relPath, gitOptions) {
  const statusResult = await runGit(
    ['status', '--porcelain=v2', '-z', '--untracked-files=all', '--', repoPath],
    { cwd: target.targetWorktree.realPath, ...gitOptions },
  );
  if (statusResult.exitCode !== 0) return null;
  const parsed = parseStatusPorcelainV2(statusResult.stdoutBuffer, { scopePrefix: target.scopePrefix });
  const matches = [];
  for (const group of ['conflict', 'staged', 'unstaged', 'untracked']) {
    for (const entry of parsed.groups[group]) {
      if (entry.path === relPath) matches.push(entry);
    }
  }
  return matches;
}

function formatSubmoduleSummary({ oldCommit, newCommit, dirty, untracked, submoduleState }) {
  const commitChanged = Boolean(
    (oldCommit && newCommit && oldCommit !== newCommit)
    || (submoduleState && submoduleState[1] === 'C')
    || (oldCommit && !newCommit)
    || (!oldCommit && newCommit),
  );
  const hasDirty = Boolean(dirty || (submoduleState && submoduleState[2] === 'M'));
  const hasUntracked = Boolean(untracked || (submoduleState && submoduleState[3] === 'U'));
  const parts = [];
  if (oldCommit && newCommit && oldCommit !== newCommit) {
    parts.push(`提交指针变更：${oldCommit.slice(0, 7)} → ${newCommit.slice(0, 7)}`);
  } else if (newCommit && !oldCommit) {
    parts.push(`新增子模块提交：${newCommit.slice(0, 7)}`);
  } else if (oldCommit && !newCommit) {
    parts.push(`移除子模块提交：${oldCommit.slice(0, 7)}`);
  } else if (commitChanged) {
    parts.push('提交指针已变更');
  }
  if (hasDirty) parts.push('包含未提交修改');
  if (hasUntracked) parts.push('包含未跟踪文件');
  if (parts.length === 0) parts.push('子模块状态变更（不递归展开内部文件）');

  return {
    oldCommit: oldCommit || null,
    newCommit: newCommit || null,
    commitChanged,
    dirty: hasDirty,
    untracked: hasUntracked,
    submoduleState: submoduleState || null,
    summaryText: parts.join('；'),
  };
}

function emptyDiffPayload({ scope, path: relPath, oldPath = null, worktreeId = null, ...overrides }) {
  return {
    worktreeId,
    scope,
    path: relPath,
    oldPath,
    kind: 'empty',
    isBinary: false,
    content: '',
    truncated: false,
    truncatedReason: null,
    shownLines: 0,
    additions: 0,
    deletions: 0,
    ...overrides,
  };
}

export function parseGitDiffResult(rawStdout, {
  scope,
  path: relPath,
  oldPath: requestedOldPath = null,
  worktreeId = null,
  scopePrefix = '',
  rawTruncated = false,
  submoduleState = null,
  maxBytes = GIT_PREVIEW_MAX_BYTES,
  maxLines = GIT_PREVIEW_MAX_LINES,
} = {}) {
  const normalized = normalizeLineEndings(rawStdout);
  const lines = normalized ? normalized.split('\n') : [];

  let oldMode = null;
  let newMode = null;
  let detectedOldPath = requestedOldPath;
  let isRenameOrCopy = false;
  let isBinary = false;
  let isSubmodule = Boolean(submoduleState && submoduleState.startsWith('S'));
  let firstHunkIndex = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('@@ ')) {
      firstHunkIndex = i;
      break;
    }
    if (line.startsWith('old mode ')) {
      oldMode = line.slice('old mode '.length).trim();
    } else if (line.startsWith('new mode ')) {
      newMode = line.slice('new mode '.length).trim();
    } else if (line.startsWith('new file mode ')) {
      newMode = line.slice('new file mode '.length).trim();
    } else if (line.startsWith('deleted file mode ')) {
      oldMode = line.slice('deleted file mode '.length).trim();
    } else if (line.startsWith('index ')) {
      if (/\b160000\b/.test(line)) isSubmodule = true;
    } else if (line.startsWith('rename from ') || line.startsWith('copy from ')) {
      isRenameOrCopy = true;
      const rawFrom = line.slice(line.indexOf('from ') + 5).trim();
      const mapped = mapScopedPath(rawFrom, scopePrefix);
      if (mapped.inScope && mapped.relPath) detectedOldPath = mapped.relPath;
    } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      isBinary = true;
    }
  }

  if (oldMode === '160000' || newMode === '160000') {
    isSubmodule = true;
  }

  // 检测 hunk 内的 Subproject commit 行（如仅工作区 dirty 的子模块 diff）。
  let subOldCommit = null;
  let subNewCommit = null;
  let subDirty = false;
  if (firstHunkIndex >= 0) {
    for (let i = firstHunkIndex + 1; i < lines.length; i += 1) {
      const line = lines[i];
      const oldMatch = /^-Subproject commit ([0-9a-f]{7,40})(-dirty)?/.exec(line);
      if (oldMatch) {
        isSubmodule = true;
        subOldCommit = oldMatch[1];
        continue;
      }
      const newMatch = /^\+Subproject commit ([0-9a-f]{7,40})(-dirty)?/.exec(line);
      if (newMatch) {
        isSubmodule = true;
        subNewCommit = newMatch[1];
        if (newMatch[2]) subDirty = true;
      }
    }
  }

  if (isSubmodule) {
    return emptyDiffPayload({
      scope,
      path: relPath,
      oldPath: detectedOldPath,
      worktreeId,
      kind: 'submodule',
      submoduleSummary: formatSubmoduleSummary({
        oldCommit: subOldCommit,
        newCommit: subNewCommit,
        dirty: subDirty,
        untracked: false,
        submoduleState,
      }),
    });
  }

  if (isBinary) {
    return emptyDiffPayload({
      scope,
      path: relPath,
      oldPath: detectedOldPath,
      worktreeId,
      kind: 'binary',
      isBinary: true,
    });
  }

  if (firstHunkIndex >= 0) {
    const hunkLines = [];
    for (let i = firstHunkIndex; i < lines.length; i += 1) {
      const line = lines[i];
      if (i > firstHunkIndex && line.startsWith('diff --git ')) break;
      hunkLines.push(line);
    }
    const rawHunkText = hunkLines.join('\n');
    const preview = truncatePreviewText(rawHunkText, {
      maxBytes,
      maxLines,
      rawTruncated,
    });

    let additions = 0;
    let deletions = 0;
    if (preview.content) {
      let inHunk = false;
      for (const row of preview.content.split('\n')) {
        if (row.startsWith('@@ ')) {
          inHunk = true;
          continue;
        }
        if (row.startsWith('diff --git ')) {
          inHunk = false;
          continue;
        }
        if (!inHunk) continue;
        if (row.startsWith('+')) additions += 1;
        else if (row.startsWith('-')) deletions += 1;
      }
    }

    return emptyDiffPayload({
      scope,
      path: relPath,
      oldPath: detectedOldPath,
      worktreeId,
      kind: 'diff',
      isBinary: false,
      content: preview.content,
      truncated: preview.truncated,
      truncatedReason: preview.truncatedReason,
      shownLines: preview.shownLines,
      additions,
      deletions,
      ...(oldMode ? { oldMode } : {}),
      ...(newMode ? { newMode } : {}),
    });
  }

  if (isRenameOrCopy) {
    return emptyDiffPayload({
      scope,
      path: relPath,
      oldPath: detectedOldPath,
      worktreeId,
      kind: 'rename-only',
      ...(oldMode ? { oldMode } : {}),
      ...(newMode ? { newMode } : {}),
    });
  }

  if (oldMode && newMode && oldMode !== newMode) {
    return emptyDiffPayload({
      scope,
      path: relPath,
      oldPath: detectedOldPath,
      worktreeId,
      kind: 'mode-only',
      oldMode,
      newMode,
    });
  }

  return emptyDiffPayload({
    scope,
    path: relPath,
    oldPath: detectedOldPath,
    worktreeId,
    kind: 'empty',
    ...(oldMode ? { oldMode } : {}),
    ...(newMode ? { newMode } : {}),
  });
}

export async function getGitDiff(confirmedRoot, { worktreeId, scope: rawScope, path: rawPath, oldPath: rawOldPath } = {}, gitOptions = {}) {
  const scope = assertValidDiffScope(rawScope);
  const relPath = validateGitRelativePath(rawPath);
  const relOldPath = rawOldPath !== undefined && rawOldPath !== null && rawOldPath !== ''
    ? validateGitRelativePath(rawOldPath)
    : null;

  const target = await resolveGitTarget(confirmedRoot, { worktreeId, allowFallback: false }, gitOptions);
  assertReadyTarget(target);

  const repoPath = buildScopedRepoPath(target, relPath);
  const repoOldPath = relOldPath ? buildScopedRepoPath(target, relOldPath) : null;
  const resolvedWorktreeId = target.targetWorktree.id;

  if (scope === 'untracked') {
    const entries = await querySingleEntryStatus(target, repoPath, relPath, gitOptions);
    const untrackedEntry = entries?.find((entry) => entry.group === 'untracked') || null;
    if (!untrackedEntry) {
      throw new RequestError(403, '目标路径不是当前未跟踪文件，已拒绝读取。');
    }
    const fileInfo = await resolveSafeWorktreeFileNoSymlink(target, relPath);
    if (!fileInfo.exists) {
      return emptyDiffPayload({
        scope,
        path: relPath,
        worktreeId: resolvedWorktreeId,
        kind: 'empty',
        workingTreeDeleted: true,
        message: '该未跟踪文件在工作区中已不存在。',
      });
    }
    if (!fileInfo.isFile) {
      return emptyDiffPayload({
        scope,
        path: relPath,
        worktreeId: resolvedWorktreeId,
        kind: 'empty',
        message: '目标路径不是常规文本文件。',
      });
    }
    const preview = await readFilePreviewStream(fileInfo.filePath);
    if (preview.isBinary) {
      return emptyDiffPayload({
        scope,
        path: relPath,
        worktreeId: resolvedWorktreeId,
        kind: 'binary',
        isBinary: true,
        byteSize: fileInfo.stat.size,
      });
    }
    if (preview.isEmpty) {
      return emptyDiffPayload({
        scope,
        path: relPath,
        worktreeId: resolvedWorktreeId,
        kind: 'empty',
        byteSize: 0,
      });
    }
    return emptyDiffPayload({
      scope,
      path: relPath,
      worktreeId: resolvedWorktreeId,
      kind: 'text',
      isBinary: false,
      content: preview.content,
      truncated: preview.truncated,
      truncatedReason: preview.truncatedReason,
      shownLines: preview.shownLines,
      byteSize: fileInfo.stat.size,
    });
  }

  if (scope === 'conflict') {
    const entries = await querySingleEntryStatus(target, repoPath, relPath, gitOptions);
    const conflictEntry = entries?.find((entry) => entry.group === 'conflict') || null;
    if (!conflictEntry) {
      throw new RequestError(403, '目标路径不处于合并冲突状态，已拒绝读取。');
    }
    const conflictType = conflictEntry.conflictType || null;
    if (conflictEntry?.isSubmodule) {
      return emptyDiffPayload({
        scope,
        path: relPath,
        worktreeId: resolvedWorktreeId,
        kind: 'submodule',
        conflictType,
        submoduleSummary: formatSubmoduleSummary({ submoduleState: conflictEntry.submoduleState }),
      });
    }

    const fileInfo = await resolveSafeWorktreeFileNoSymlink(target, relPath);
    if (!fileInfo.exists) {
      return emptyDiffPayload({
        scope,
        path: relPath,
        worktreeId: resolvedWorktreeId,
        kind: 'empty',
        conflictType,
        workingTreeDeleted: true,
        message: '该合并冲突文件在工作区中已被删除，无可预览正文。',
      });
    }
    if (!fileInfo.isFile) {
      return emptyDiffPayload({
        scope,
        path: relPath,
        worktreeId: resolvedWorktreeId,
        kind: 'empty',
        conflictType,
        message: '该合并冲突条目不是常规文件。',
      });
    }
    const preview = await readFilePreviewStream(fileInfo.filePath);
    if (preview.isBinary) {
      return emptyDiffPayload({
        scope,
        path: relPath,
        worktreeId: resolvedWorktreeId,
        kind: 'binary',
        isBinary: true,
        conflictType,
        byteSize: fileInfo.stat.size,
      });
    }
    if (preview.isEmpty) {
      return emptyDiffPayload({
        scope,
        path: relPath,
        worktreeId: resolvedWorktreeId,
        kind: 'empty',
        conflictType,
        message: '该合并冲突文件当前为空。',
      });
    }
    return emptyDiffPayload({
      scope,
      path: relPath,
      worktreeId: resolvedWorktreeId,
      kind: 'conflict-text',
      isBinary: false,
      content: preview.content,
      truncated: preview.truncated,
      truncatedReason: preview.truncatedReason,
      shownLines: preview.shownLines,
      conflictType,
      byteSize: fileInfo.stat.size,
    });
  }

  // staged | unstaged
  const isUnborn = target.targetWorktree.unborn === true;
  const pathspecs = repoOldPath && repoOldPath !== repoPath ? [repoOldPath, repoPath] : [repoPath];
  const diffArgs = scope === 'staged'
    ? [
      ...GIT_DIFF_CONFIG_ARGS,
      'diff',
      ...GIT_DIFF_COMMAND_ARGS,
      '--cached',
      '--unified=3',
      ...(isUnborn ? [GIT_EMPTY_TREE_HASH] : []),
      '--',
      ...pathspecs,
    ]
    : [
      ...GIT_DIFF_CONFIG_ARGS,
      'diff',
      ...GIT_DIFF_COMMAND_ARGS,
      '--unified=3',
      '--',
      ...pathspecs,
    ];

  let diffResult;
  try {
    diffResult = await runGit(diffArgs, {
      cwd: target.targetWorktree.realPath,
      maxBytes: GIT_DIFF_RAW_MAX_BYTES,
      allowTruncate: true,
      ...gitOptions,
    });
  } catch (error) {
    throw new RequestError(500, error instanceof Error ? error.message : String(error));
  }

  if (diffResult.exitCode !== 0 && !diffResult.truncated) {
    const classified = classifyGitError(diffResult.stderr);
    const error = new RequestError(500, classified.message);
    if (classified.errorCode) error.code = classified.errorCode;
    throw error;
  }

  // 检查子模块状态（若 diff 已命中子模块或输出为空时，从 status 补齐脏/未跟踪标志，绝不递归子模块）。
  let submoduleState = null;
  if (!diffResult.stdout.trim() || /\b160000\b|Subproject commit/.test(diffResult.stdout)) {
    const entries = await querySingleEntryStatus(target, repoPath, relPath, gitOptions);
    const subEntry = entries?.find((entry) => entry.isSubmodule) || null;
    if (subEntry) submoduleState = subEntry.submoduleState;
  }

  return parseGitDiffResult(diffResult.stdout, {
    scope,
    path: relPath,
    oldPath: relOldPath,
    worktreeId: resolvedWorktreeId,
    scopePrefix: target.scopePrefix,
    rawTruncated: diffResult.truncated,
    submoduleState,
  });
}

// HTTP 专属「打开原文件」校验：白名单工作树 + 子目录边界 + 必须为当前未提交非删除常规文件 + 逐段 lstat 禁符号链接。
export async function resolveOpenableGitFile(confirmedRoot, { worktreeId, path: rawPath } = {}, gitOptions = {}) {
  const relPath = validateGitRelativePath(rawPath);
  const target = await resolveGitTarget(confirmedRoot, { worktreeId, allowFallback: false }, gitOptions);
  assertReadyTarget(target);

  const repoPath = buildScopedRepoPath(target, relPath);
  const fileInfo = await resolveSafeWorktreeFileNoSymlink(target, relPath);
  if (!fileInfo.exists) {
    const error = new RequestError(409, '该文件在工作区中已删除或不存在，无法打开原文件。');
    error.code = 'FILE_DELETED';
    throw error;
  }
  if (!fileInfo.isFile) {
    throw new RequestError(400, '目标路径不是可打开的常规文件。');
  }

  const matches = await querySingleEntryStatus(target, repoPath, relPath, gitOptions);
  if (!matches || matches.length === 0) {
    throw new RequestError(403, '仅允许打开当前未提交变更清单中的文件。');
  }

  return {
    worktreeId: target.targetWorktree.id,
    relativePath: relPath,
    filePath: fileInfo.filePath,
  };
}

const COMMIT_LOG_FORMAT = '%H%x00%P%x00%an%x00%ae%x00%at%x00%aI%x00%D%x00%s%x00%B';
const COMMIT_LOG_FIELD_COUNT = 9;

export function validateCommitHash(rawHash) {
  if (typeof rawHash !== 'string' || !COMMIT_HASH_PATTERN.test(rawHash)) {
    throw new RequestError(400, '提交哈希（hash）无效，必须是 7–40 位十六进制字符。');
  }
  return rawHash.toLowerCase();
}

export function validateHistoryQueryParams({ limit: rawLimit, skip: rawSkip, query: rawQuery } = {}) {
  let limit = GIT_HISTORY_DEFAULT_LIMIT;
  if (rawLimit !== undefined && rawLimit !== null) {
    if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > GIT_HISTORY_MAX_LIMIT) {
      throw new RequestError(400, `分页条数（limit）必须是 1–${GIT_HISTORY_MAX_LIMIT} 的整数。`);
    }
    limit = rawLimit;
  }

  let skip = 0;
  if (rawSkip !== undefined && rawSkip !== null) {
    if (typeof rawSkip !== 'number' || !Number.isInteger(rawSkip) || rawSkip < 0) {
      throw new RequestError(400, '分页偏移（skip）必须是大于等于 0 的整数。');
    }
    skip = rawSkip;
  }

  let query = '';
  if (rawQuery !== undefined && rawQuery !== null) {
    if (typeof rawQuery !== 'string') {
      throw new RequestError(400, '历史搜索词（query）必须是字符串。');
    }
    query = rawQuery.trim();
  }

  return { limit, skip, query };
}

export function parseCommitRefs(rawDecoration) {
  const text = String(rawDecoration ?? '').trim();
  if (!text) return [];
  const refs = [];
  for (const part of text.split(',')) {
    const item = part.trim();
    if (!item) continue;
    if (item.startsWith('HEAD -> ')) {
      const target = item.slice('HEAD -> '.length).trim();
      const name = target.startsWith('refs/heads/') ? target.slice('refs/heads/'.length) : target;
      if (name) refs.push({ name, kind: 'head' });
    } else if (item === 'HEAD') {
      refs.push({ name: 'HEAD', kind: 'head' });
    } else if (item.startsWith('tag: ')) {
      const target = item.slice('tag: '.length).trim();
      const name = target.startsWith('refs/tags/') ? target.slice('refs/tags/'.length) : target;
      if (name) refs.push({ name, kind: 'tag' });
    } else if (item.startsWith('refs/heads/')) {
      refs.push({ name: item.slice('refs/heads/'.length), kind: 'branch' });
    } else if (item.startsWith('refs/remotes/')) {
      const remoteName = item.slice('refs/remotes/'.length);
      if (!remoteName.endsWith('/HEAD')) {
        refs.push({ name: remoteName, kind: 'remote' });
      }
    } else if (item.startsWith('refs/tags/')) {
      refs.push({ name: item.slice('refs/tags/'.length), kind: 'tag' });
    } else {
      refs.push({ name: item, kind: 'branch' });
    }
  }
  return refs;
}

function buildCommitRecordFromFields(fields) {
  const hash = (fields[0] || '').trim().toLowerCase();
  if (!hash) return null;
  const parentsRaw = (fields[1] || '').trim();
  const parents = parentsRaw ? parentsRaw.split(/\s+/).filter(Boolean).map((p) => p.toLowerCase()) : [];
  const authorName = fields[2] || '';
  const authorEmail = fields[3] || '';
  const authoredSec = Number(fields[4]);
  const authoredAt = Number.isFinite(authoredSec) ? authoredSec * 1000 : null;
  const authoredIso = (fields[5] || '').trim() || null;
  const refs = parseCommitRefs(fields[6]);
  const subject = normalizeLineEndings(fields[7] || '').trimEnd();
  const body = normalizeLineEndings(fields[8] || '').replace(/\n+$/, '');

  return {
    summary: {
      hash,
      shortHash: hash.slice(0, 7),
      parents,
      isMerge: parents.length > 1,
      authorName,
      authorEmail,
      authoredAt,
      authoredIso,
      refs,
      subject,
    },
    body,
  };
}

function parseNulDelimitedCommits(stdoutBuffer) {
  const records = [];
  let fields = [];
  let offset = 0;

  while (offset < stdoutBuffer.length) {
    const nulIndex = stdoutBuffer.indexOf(0, offset);
    if (nulIndex < 0) break;
    fields.push(stdoutBuffer.subarray(offset, nulIndex).toString('utf8'));
    offset = nulIndex + 1;
    if (fields.length === COMMIT_LOG_FIELD_COUNT) {
      const parsed = buildCommitRecordFromFields(fields);
      if (parsed) records.push(parsed);
      fields = [];
    }
  }
  return records;
}

function matchesCommitQuery(record, queryLower) {
  if (!queryLower) return true;
  if (record.body.toLowerCase().includes(queryLower)) return true;
  if (record.summary.authorName.toLowerCase().includes(queryLower)) return true;
  if (record.summary.authorEmail.toLowerCase().includes(queryLower)) return true;
  if (record.summary.hash.startsWith(queryLower)) return true;
  return false;
}

function isUnbornLogStderr(stderr) {
  return /does not have any commits yet|bad default revision|your current branch .* does not have any commits/i.test(stderr || '');
}

function isMissingCommitStderr(stderr) {
  return /bad object|unknown revision|ambiguous argument|not a valid object name|invalid object name/i.test(stderr || '');
}

async function streamGitLogSearch(args, {
  cwd,
  query,
  limit,
  skip,
  timeoutMs = GIT_HISTORY_SEARCH_TIMEOUT_MS,
  maxBytes = GIT_LIST_MAX_BYTES,
  maxScan = GIT_HISTORY_SEARCH_MAX_SCAN,
  env = process.env,
  gitRunner,
}) {
  const queryLower = query.toLowerCase();
  const neededMatches = skip + limit + 1;

  if (typeof gitRunner === 'function') {
    let result;
    try {
      result = await runGit(args, {
        cwd,
        timeoutMs,
        maxBytes,
        allowTruncate: true,
        env,
        gitRunner,
      });
    } catch (error) {
      if (error instanceof GitExecutionError && (error.gitCode === 'TIMEOUT' || error.gitCode === 'BYTE_LIMIT')) {
        return { commits: [], hasMore: false, searchTruncated: true, scannedCount: 0 };
      }
      throw error;
    }

    if (result.exitCode !== 0 && !result.truncated) {
      if (isUnbornLogStderr(result.stderr)) {
        return { commits: [], hasMore: false, searchTruncated: false, scannedCount: 0 };
      }
      const classified = classifyGitError(result.stderr);
      const err = new RequestError(500, classified.message);
      if (classified.errorCode) err.code = classified.errorCode;
      throw err;
    }

    const records = parseNulDelimitedCommits(result.stdoutBuffer);
    const matched = [];
    let scannedCount = 0;
    let searchTruncated = Boolean(result.truncated);

    for (const record of records) {
      if (scannedCount >= maxScan) {
        searchTruncated = true;
        break;
      }
      scannedCount += 1;
      if (matchesCommitQuery(record, queryLower)) {
        matched.push(record.summary);
        if (matched.length >= neededMatches) {
          searchTruncated = false;
          break;
        }
      }
    }

    return {
      commits: matched.slice(skip, skip + limit),
      hasMore: matched.length > skip + limit,
      searchTruncated,
      scannedCount,
    };
  }

  const fullArgs = [...GIT_FIXED_PREFIX_ARGS, ...args];
  const gitEnv = buildGitEnv(env);

  return new Promise((resolve, reject) => {
    let settled = false;
    let earlyStopped = false;
    let searchTruncated = false;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let scannedCount = 0;
    let pending = Buffer.alloc(0);
    let fields = [];
    const matched = [];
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

    const finishResolve = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        commits: matched.slice(skip, skip + limit),
        hasMore: matched.length > skip + limit,
        searchTruncated,
        scannedCount,
      });
    };

    const finishReject = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      searchTruncated = true;
      killChildProcess(child);
      finishResolve();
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
      if (settled || earlyStopped || searchTruncated) return;

      let slice = chunk;
      let hitBytes = false;
      if (stdoutBytes + chunk.length > maxBytes) {
        const remaining = Math.max(0, maxBytes - stdoutBytes);
        slice = remaining > 0 ? chunk.subarray(0, remaining) : Buffer.alloc(0);
        stdoutBytes = maxBytes;
        hitBytes = true;
      } else {
        stdoutBytes += chunk.length;
      }

      if (slice.length > 0) {
        pending = pending.length > 0 ? Buffer.concat([pending, slice]) : slice;
        let offset = 0;
        while (offset < pending.length) {
          const nulIndex = pending.indexOf(0, offset);
          if (nulIndex < 0) break;
          fields.push(pending.subarray(offset, nulIndex).toString('utf8'));
          offset = nulIndex + 1;
          if (fields.length === COMMIT_LOG_FIELD_COUNT) {
            const record = buildCommitRecordFromFields(fields);
            fields = [];
            if (record) {
              if (scannedCount >= maxScan) {
                searchTruncated = true;
                killChildProcess(child);
                pending = Buffer.alloc(0);
                return;
              }
              scannedCount += 1;
              if (matchesCommitQuery(record, queryLower)) {
                matched.push(record.summary);
                if (matched.length >= neededMatches) {
                  earlyStopped = true;
                  killChildProcess(child);
                  pending = Buffer.alloc(0);
                  return;
                }
              }
            }
          }
        }
        pending = offset > 0 ? pending.subarray(offset) : pending;
      }

      if (hitBytes && !earlyStopped) {
        searchTruncated = true;
        killChildProcess(child);
      }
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
      if (earlyStopped || searchTruncated) {
        finishResolve();
        return;
      }
      if (code !== 0) {
        const stderr = normalizeLineEndings(Buffer.concat(stderrChunks).toString('utf8')).trim();
        if (isUnbornLogStderr(stderr)) {
          finishResolve();
          return;
        }
        const classified = classifyGitError(stderr);
        const err = new RequestError(500, classified.message);
        if (classified.errorCode) err.code = classified.errorCode;
        finishReject(err);
        return;
      }
      finishResolve();
    });
  });
}

export async function listGitCommits(confirmedRoot, params = {}, gitOptions = {}) {
  const { limit, skip, query } = validateHistoryQueryParams(params);
  const worktreeId = params && typeof params === 'object' ? params.worktreeId : undefined;
  const target = await resolveGitTarget(confirmedRoot, { worktreeId, allowFallback: false }, gitOptions);
  assertReadyTarget(target);

  const resolvedWorktreeId = target.targetWorktree.id;
  if (target.targetWorktree.unborn === true) {
    return {
      worktreeId: resolvedWorktreeId,
      commits: [],
      hasMore: false,
      searchTruncated: false,
      scannedCount: 0,
      limit,
      skip,
      query,
    };
  }

  const scopeArgs = target.scopePrefix ? ['--', target.scopePrefix] : [];

  if (query) {
    const searchArgs = [
      'log',
      '--decorate=full',
      '-z',
      `--format=tformat:${COMMIT_LOG_FORMAT}`,
      ...scopeArgs,
    ];
    let searchResult;
    try {
      searchResult = await streamGitLogSearch(searchArgs, {
        cwd: target.targetWorktree.realPath,
        query,
        limit,
        skip,
        timeoutMs: gitOptions.historyTimeoutMs ?? GIT_HISTORY_SEARCH_TIMEOUT_MS,
        maxBytes: gitOptions.historyMaxBytes ?? GIT_LIST_MAX_BYTES,
        maxScan: gitOptions.historyMaxScan ?? GIT_HISTORY_SEARCH_MAX_SCAN,
        env: gitOptions.env,
        gitRunner: gitOptions.gitRunner,
      });
    } catch (error) {
      if (error instanceof RequestError) throw error;
      throw new RequestError(500, error instanceof Error ? error.message : String(error));
    }
    return {
      worktreeId: resolvedWorktreeId,
      ...searchResult,
      limit,
      skip,
      query,
    };
  }

  const logArgs = [
    'log',
    '--decorate=full',
    '-z',
    `--max-count=${limit + 1}`,
    `--skip=${skip}`,
    `--format=tformat:${COMMIT_LOG_FORMAT}`,
    ...scopeArgs,
  ];

  let logResult;
  try {
    logResult = await runGit(logArgs, {
      cwd: target.targetWorktree.realPath,
      maxBytes: gitOptions.historyMaxBytes ?? GIT_LIST_MAX_BYTES,
      ...gitOptions,
    });
  } catch (error) {
    throw new RequestError(500, error instanceof Error ? error.message : String(error));
  }

  if (logResult.exitCode !== 0) {
    if (isUnbornLogStderr(logResult.stderr)) {
      return {
        worktreeId: resolvedWorktreeId,
        commits: [],
        hasMore: false,
        searchTruncated: false,
        scannedCount: 0,
        limit,
        skip,
        query: '',
      };
    }
    const classified = classifyGitError(logResult.stderr);
    const error = new RequestError(500, classified.message);
    if (classified.errorCode) error.code = classified.errorCode;
    throw error;
  }

  const records = parseNulDelimitedCommits(logResult.stdoutBuffer);
  const hasMore = records.length > limit;
  const commits = records.slice(0, limit).map((record) => record.summary);

  return {
    worktreeId: resolvedWorktreeId,
    commits,
    hasMore,
    searchTruncated: false,
    scannedCount: commits.length,
    limit,
    skip,
    query: '',
  };
}

const RAW_LINE_RE = /^\n?:([0-7]{6}) ([0-7]{6}) ([0-9a-f]+) ([0-9a-f]+) ([ACDMRTUXB])(\d*)$/;
const NUMSTAT_LINE_RE = /^\n?(\d+|-)\t(\d+|-)\t(.*)$/;

function normalizeCommitFileStatus(code) {
  if (code === 'A' || code === 'M' || code === 'D' || code === 'R' || code === 'C' || code === 'T') {
    return code;
  }
  return 'M';
}

export function parseGitCommitDetailOutput(stdoutBuffer, {
  scopePrefix = '',
  maxFiles = GIT_COMMIT_MAX_FILES,
} = {}) {
  const tokens = [];
  let offset = 0;
  while (offset < stdoutBuffer.length) {
    const nulIndex = stdoutBuffer.indexOf(0, offset);
    if (nulIndex < 0) {
      const tail = stdoutBuffer.subarray(offset).toString('utf8');
      if (tail) tokens.push(tail);
      break;
    }
    tokens.push(stdoutBuffer.subarray(offset, nulIndex).toString('utf8'));
    offset = nulIndex + 1;
  }

  if (tokens.length < COMMIT_LOG_FIELD_COUNT) {
    return null;
  }

  const commitRecord = buildCommitRecordFromFields(tokens.slice(0, COMMIT_LOG_FIELD_COUNT));
  if (!commitRecord) return null;

  const rawFiles = [];
  const numstatByKey = new Map();
  const numstatOrder = [];

  for (let i = COMMIT_LOG_FIELD_COUNT; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token || token === '\n') continue;

    const rawMatch = RAW_LINE_RE.exec(token);
    if (rawMatch) {
      const oldMode = rawMatch[1];
      const newMode = rawMatch[2];
      const status = normalizeCommitFileStatus(rawMatch[5]);
      const isSubmodule = oldMode === '160000' || newMode === '160000';
      if (status === 'R' || status === 'C') {
        const rawOldPath = tokens[i + 1] ?? '';
        const rawNewPath = tokens[i + 2] ?? '';
        i += 2;
        rawFiles.push({
          status,
          rawPath: rawNewPath,
          rawOldPath,
          oldMode,
          newMode,
          isSubmodule,
        });
      } else {
        const rawPath = tokens[i + 1] ?? '';
        i += 1;
        rawFiles.push({
          status,
          rawPath,
          rawOldPath: null,
          oldMode,
          newMode,
          isSubmodule,
        });
      }
      continue;
    }

    const numMatch = NUMSTAT_LINE_RE.exec(token);
    if (numMatch) {
      const isBinary = numMatch[1] === '-' && numMatch[2] === '-';
      const additions = isBinary ? null : Number(numMatch[1]);
      const deletions = isBinary ? null : Number(numMatch[2]);
      let rawPath = numMatch[3];
      let rawOldPath = null;
      if (rawPath === '') {
        rawOldPath = tokens[i + 1] ?? '';
        rawPath = tokens[i + 2] ?? '';
        i += 2;
      }
      const stat = { additions, deletions, isBinary };
      const key = `${normalizeDisplayPath(rawPath)}\0${rawOldPath ? normalizeDisplayPath(rawOldPath) : ''}`;
      numstatByKey.set(key, stat);
      numstatOrder.push(stat);
    }
  }

  const scopedFiles = [];
  for (let idx = 0; idx < rawFiles.length; idx += 1) {
    const entry = rawFiles[idx];
    const key = `${normalizeDisplayPath(entry.rawPath)}\0${entry.rawOldPath ? normalizeDisplayPath(entry.rawOldPath) : ''}`;
    const stat = numstatByKey.get(key) || numstatOrder[idx] || { additions: 0, deletions: 0, isBinary: false };

    const mappedNew = mapScopedPath(entry.rawPath, scopePrefix);
    if (entry.rawOldPath) {
      const mappedOld = mapScopedPath(entry.rawOldPath, scopePrefix);
      if (mappedNew.inScope && mappedOld.inScope) {
        scopedFiles.push({
          status: entry.status,
          path: mappedNew.relPath,
          oldPath: mappedOld.relPath,
          additions: stat.additions,
          deletions: stat.deletions,
          isBinary: stat.isBinary,
          isSubmodule: entry.isSubmodule,
        });
      } else if (mappedNew.inScope && !mappedOld.inScope) {
        // 跨子目录迁入：丢弃越界 oldPath，归一为 A。
        scopedFiles.push({
          status: 'A',
          path: mappedNew.relPath,
          oldPath: null,
          additions: stat.additions,
          deletions: stat.deletions,
          isBinary: stat.isBinary,
          isSubmodule: entry.isSubmodule,
        });
      } else if (!mappedNew.inScope && mappedOld.inScope && entry.status === 'R') {
        // 跨子目录迁出：丢弃越界 newPath，归一为 D。
        scopedFiles.push({
          status: 'D',
          path: mappedOld.relPath,
          oldPath: null,
          additions: stat.additions,
          deletions: stat.deletions,
          isBinary: stat.isBinary,
          isSubmodule: entry.isSubmodule,
        });
      }
    } else if (mappedNew.inScope && mappedNew.relPath) {
      scopedFiles.push({
        status: entry.status,
        path: mappedNew.relPath,
        oldPath: null,
        additions: stat.additions,
        deletions: stat.deletions,
        isBinary: stat.isBinary,
        isSubmodule: entry.isSubmodule,
      });
    }
  }

  const totalFileCount = scopedFiles.length;
  const filesTruncated = totalFileCount > maxFiles;
  const files = filesTruncated ? scopedFiles.slice(0, maxFiles) : scopedFiles;

  return {
    ...commitRecord.summary,
    body: commitRecord.body,
    files,
    filesTruncated,
    totalFileCount,
  };
}

export async function getGitCommitDetail(confirmedRoot, { worktreeId, hash: rawHash } = {}, gitOptions = {}) {
  const hash = validateCommitHash(rawHash);
  const target = await resolveGitTarget(confirmedRoot, { worktreeId, allowFallback: false }, gitOptions);
  assertReadyTarget(target);

  const showArgs = [
    ...GIT_DIFF_CONFIG_ARGS,
    'show',
    ...GIT_DIFF_COMMAND_ARGS,
    '--first-parent',
    '-m',
    '--raw',
    '--numstat',
    '-z',
    '--decorate=full',
    `--format=tformat:${COMMIT_LOG_FORMAT}`,
    hash,
    ...(target.scopePrefix ? ['--', target.scopePrefix] : []),
  ];

  let showResult;
  try {
    showResult = await runGit(showArgs, {
      cwd: target.targetWorktree.realPath,
      maxBytes: GIT_LIST_MAX_BYTES,
      ...gitOptions,
    });
  } catch (error) {
    throw new RequestError(500, error instanceof Error ? error.message : String(error));
  }

  if (showResult.exitCode !== 0) {
    if (isMissingCommitStderr(showResult.stderr)) {
      throw new RequestError(404, '未找到指定的提交记录。');
    }
    const classified = classifyGitError(showResult.stderr);
    const error = new RequestError(500, classified.message);
    if (classified.errorCode) error.code = classified.errorCode;
    throw error;
  }

  const parsed = parseGitCommitDetailOutput(showResult.stdoutBuffer, {
    scopePrefix: target.scopePrefix,
    maxFiles: gitOptions.commitMaxFiles ?? GIT_COMMIT_MAX_FILES,
  });
  if (!parsed) {
    throw new RequestError(404, '未找到指定的提交记录。');
  }

  return {
    worktreeId: target.targetWorktree.id,
    ...parsed,
  };
}

export async function getGitCommitFileDiff(confirmedRoot, {
  worktreeId,
  hash: rawHash,
  path: rawPath,
  oldPath: rawOldPath,
} = {}, gitOptions = {}) {
  const hash = validateCommitHash(rawHash);
  const relPath = validateGitRelativePath(rawPath);
  const relOldPath = rawOldPath !== undefined && rawOldPath !== null && rawOldPath !== ''
    ? validateGitRelativePath(rawOldPath)
    : null;

  const target = await resolveGitTarget(confirmedRoot, { worktreeId, allowFallback: false }, gitOptions);
  assertReadyTarget(target);

  const repoPath = buildScopedRepoPath(target, relPath);
  const repoOldPath = relOldPath ? buildScopedRepoPath(target, relOldPath) : null;
  const pathspecs = repoOldPath && repoOldPath !== repoPath ? [repoOldPath, repoPath] : [repoPath];

  const showArgs = [
    ...GIT_DIFF_CONFIG_ARGS,
    'show',
    ...GIT_DIFF_COMMAND_ARGS,
    '--first-parent',
    '-m',
    '--patch',
    '--format=',
    '--unified=3',
    hash,
    '--',
    ...pathspecs,
  ];

  let showResult;
  try {
    showResult = await runGit(showArgs, {
      cwd: target.targetWorktree.realPath,
      maxBytes: GIT_DIFF_RAW_MAX_BYTES,
      allowTruncate: true,
      ...gitOptions,
    });
  } catch (error) {
    throw new RequestError(500, error instanceof Error ? error.message : String(error));
  }

  if (showResult.exitCode !== 0 && !showResult.truncated) {
    if (isMissingCommitStderr(showResult.stderr)) {
      throw new RequestError(404, '未找到指定的提交记录。');
    }
    const classified = classifyGitError(showResult.stderr);
    const error = new RequestError(500, classified.message);
    if (classified.errorCode) error.code = classified.errorCode;
    throw error;
  }

  const parsed = parseGitDiffResult(showResult.stdout, {
    scope: 'commit',
    path: relPath,
    oldPath: relOldPath,
    worktreeId: target.targetWorktree.id,
    scopePrefix: target.scopePrefix,
    rawTruncated: showResult.truncated,
  });

  return {
    hash,
    ...parsed,
  };
}
