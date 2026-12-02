import { spawn } from 'node:child_process';
import process from 'node:process';

export const MAX_CLIPBOARD_BYTES = 1024 * 1024;
export const DEFAULT_CLIPBOARD_TIMEOUT_MS = 10_000;
const MAX_STDERR_BYTES = 4096;

// 固定常量脚本：所有文本严格从原始 UTF-8 stdin 字节流读取，绝不向命令行或脚本拼接用户输入。
export const WINDOWS_SET_CLIPBOARD_SCRIPT = [
  '$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)',
  'try { $text = $reader.ReadToEnd() } finally { $reader.Dispose() }',
  'if ($text.Length -eq 0) { Set-Clipboard -Value $null } else { Set-Clipboard -Value $text }',
].join('; ');

const POSIX_PLATFORMS = new Set(['linux', 'freebsd', 'openbsd', 'sunos', 'aix']);

export function resolveSystemClipboardCommands(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    return [
      {
        command: 'powershell.exe',
        args: ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SET_CLIPBOARD_SCRIPT],
        options: { shell: false, windowsHide: true },
      },
      {
        command: 'pwsh',
        args: ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SET_CLIPBOARD_SCRIPT],
        options: { shell: false, windowsHide: true },
      },
    ];
  }

  if (platform === 'darwin') {
    const safeEnv = env && typeof env === 'object' ? { ...env } : {};
    return [
      {
        command: 'pbcopy',
        args: [],
        options: {
          shell: false,
          env: {
            ...safeEnv,
            LANG: typeof safeEnv.LANG === 'string' && safeEnv.LANG.trim() ? safeEnv.LANG : 'en_US.UTF-8',
            LC_CTYPE: 'UTF-8',
          },
        },
      },
    ];
  }

  if (POSIX_PLATFORMS.has(platform)) {
    const wayland = { command: 'wl-copy', args: [], options: { shell: false } };
    const xclip = { command: 'xclip', args: ['-selection', 'clipboard'], options: { shell: false } };
    const xsel = { command: 'xsel', args: ['--clipboard', '--input'], options: { shell: false } };
    const hasWayland = Boolean(env && typeof env === 'object' && typeof env.WAYLAND_DISPLAY === 'string' && env.WAYLAND_DISPLAY.trim());
    return hasWayland ? [wayland, xclip, xsel] : [xclip, xsel, wayland];
  }

  return [];
}

function runClipboardCandidate(candidate, payloadBuffer, { spawnImpl, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnImpl(candidate.command, candidate.args, {
        ...(candidate.options || {}),
        shell: false,
        stdio: ['pipe', 'ignore', 'pipe'],
      });
    } catch (error) {
      reject(error);
      return;
    }

    let settled = false;
    let stderrBytes = 0;
    const stderrChunks = [];

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(() => {
      try {
        child.kill?.();
      } catch {
        // 忽略超时终止子进程时的次生错误。
      }
      finish(reject, new Error(`写入系统剪贴板超时（${candidate.command}，超过 ${timeoutMs} ms）。`));
    }, timeoutMs);
    timer.unref?.();

    child.stderr?.on?.('data', (chunk) => {
      if (stderrBytes >= MAX_STDERR_BYTES) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      const remaining = MAX_STDERR_BYTES - stderrBytes;
      const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
      stderrChunks.push(slice);
      stderrBytes += slice.length;
    });

    child.stdin?.on?.('error', (error) => {
      // 子进程提前退出可能触发 EPIPE；交给 error/close 事件报告真实退出原因。
      if (error?.code !== 'EPIPE') {
        finish(reject, new Error(`向系统剪贴板写入数据失败（${candidate.command}）：${error.message}`));
      }
    });

    child.once('error', (error) => {
      finish(reject, error);
    });

    child.once('close', (code, signal) => {
      if (code === 0) {
        finish(resolve, { command: candidate.command });
        return;
      }
      const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();
      const reason = signal ? `信号 ${signal}` : `退出码 ${code}`;
      const detail = stderrText ? `：${stderrText}` : '';
      finish(reject, new Error(`系统剪贴板命令 ${candidate.command} 执行失败（${reason}）${detail}`));
    });

    if (child.stdin && typeof child.stdin.end === 'function') {
      child.stdin.end(payloadBuffer);
    } else {
      finish(reject, new Error(`系统剪贴板命令 ${candidate.command} 未提供可写 stdin。`));
    }
  });
}

export async function writeSystemClipboard(text, {
  platform = process.platform,
  env = process.env,
  spawnImpl = spawn,
  timeoutMs = DEFAULT_CLIPBOARD_TIMEOUT_MS,
  maxBytes = MAX_CLIPBOARD_BYTES,
} = {}) {
  if (typeof text !== 'string') {
    throw new TypeError('剪贴板写入内容必须是字符串。');
  }
  const payloadBuffer = Buffer.from(text, 'utf8');
  if (payloadBuffer.length > maxBytes) {
    throw new RangeError(`剪贴板内容超过 ${maxBytes} 字节上限，已拒绝写入。`);
  }
  if (typeof spawnImpl !== 'function') {
    throw new TypeError('spawnImpl 必须是函数。');
  }
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('timeoutMs 必须是正数。');
  }

  const candidates = resolveSystemClipboardCommands(platform, env);
  if (candidates.length === 0) {
    throw new Error(`当前平台（${platform}）不支持本地系统剪贴板写入。`);
  }

  const missingCommands = [];
  for (const candidate of candidates) {
    try {
      const result = await runClipboardCandidate(candidate, payloadBuffer, { spawnImpl, timeoutMs });
      return {
        copied: true,
        bytes: payloadBuffer.length,
        command: result.command,
      };
    } catch (error) {
      if (error && typeof error === 'object' && error.code === 'ENOENT') {
        missingCommands.push(candidate.command);
        continue;
      }
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  throw new Error(`未找到可用的系统剪贴板命令（已尝试：${missingCommands.join('、')}）。`);
}
