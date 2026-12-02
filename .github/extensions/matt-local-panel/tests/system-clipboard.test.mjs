import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  MAX_CLIPBOARD_BYTES,
  WINDOWS_SET_CLIPBOARD_SCRIPT,
  resolveSystemClipboardCommands,
  writeSystemClipboard,
} from '../system-clipboard.mjs';

function createFakeSpawn(handler) {
  const calls = [];
  const spawnImpl = (command, args, options) => {
    const child = new EventEmitter();
    const stdin = new PassThrough();
    const stderr = new PassThrough();
    const stdinChunks = [];
    stdin.on('data', (chunk) => {
      stdinChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    child.stdin = stdin;
    child.stderr = stderr;
    child.killed = false;
    child.kill = () => { child.killed = true; };

    const record = {
      command,
      args: [...args],
      options: { ...options },
      getStdinBuffer: () => Buffer.concat(stdinChunks),
    };
    calls.push(record);

    stdin.once('finish', () => {
      handler(record, child, stderr);
    });
    queueMicrotask(() => {
      handler(record, child, stderr, { phase: 'spawn' });
    });
    return child;
  };
  return { calls, spawnImpl };
}

test('resolveSystemClipboardCommands constructs safe cross-platform invocations with shell disabled', () => {
  const winCmds = resolveSystemClipboardCommands('win32', {});
  assert.deepEqual(winCmds.map((item) => item.command), ['powershell.exe', 'pwsh']);
  for (const item of winCmds) {
    assert.equal(item.options.shell, false);
    assert.equal(item.options.windowsHide, true);
    assert.deepEqual(item.args, [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      WINDOWS_SET_CLIPBOARD_SCRIPT,
    ]);
    assert.match(WINDOWS_SET_CLIPBOARD_SCRIPT, /Encoding\]::UTF8/);
    assert.match(WINDOWS_SET_CLIPBOARD_SCRIPT, /OpenStandardInput/);
  }

  const macCmds = resolveSystemClipboardCommands('darwin', { PATH: '/usr/bin' });
  assert.equal(macCmds.length, 1);
  assert.equal(macCmds[0].command, 'pbcopy');
  assert.deepEqual(macCmds[0].args, []);
  assert.equal(macCmds[0].options.shell, false);
  assert.equal(macCmds[0].options.env.LC_CTYPE, 'UTF-8');
  assert.equal(macCmds[0].options.env.LANG, 'en_US.UTF-8');

  const linuxX11 = resolveSystemClipboardCommands('linux', { DISPLAY: ':0' });
  assert.deepEqual(linuxX11.map((item) => item.command), ['xclip', 'xsel', 'wl-copy']);
  assert.deepEqual(linuxX11[0].args, ['-selection', 'clipboard']);
  assert.deepEqual(linuxX11[1].args, ['--clipboard', '--input']);
  assert.ok(linuxX11.every((item) => item.options.shell === false));

  const linuxWayland = resolveSystemClipboardCommands('linux', { WAYLAND_DISPLAY: 'wayland-0' });
  assert.deepEqual(linuxWayland.map((item) => item.command), ['wl-copy', 'xclip', 'xsel']);
  assert.deepEqual(resolveSystemClipboardCommands('plan9', {}), []);
});

test('writeSystemClipboard pipes Chinese, multiline Markdown, quotes, and injection payloads as raw UTF-8 stdin without shell interpolation', async () => {
  const payload = [
    '# 票据标题：中文与多行 Markdown 测试',
    '单引号 \'hello\' 与双引号 "world" 以及反引号 `rm -rf /`',
    'PowerShell 注入探测：$(whoami); calc.exe | Out-Null; $ENV:PATH',
    'Windows 换行测试\r\n第二行 🚀 & %TEMP% > NUL',
  ].join('\n');

  const fake = createFakeSpawn((_record, child, _stderr, meta) => {
    if (meta?.phase === 'spawn') return;
    child.emit('close', 0, null);
  });

  const result = await writeSystemClipboard(payload, {
    platform: 'win32',
    spawnImpl: fake.spawnImpl,
  });

  assert.equal(result.copied, true);
  assert.equal(result.command, 'powershell.exe');
  assert.equal(result.bytes, Buffer.byteLength(payload, 'utf8'));
  assert.equal(fake.calls.length, 1);

  const invocation = fake.calls[0];
  assert.equal(invocation.options.shell, false);
  assert.deepEqual(invocation.options.stdio, ['pipe', 'ignore', 'pipe']);
  assert.equal(invocation.args.join(' ').includes('中文'), false, '用户输入绝不得拼入命令行参数');
  assert.equal(invocation.args.join(' ').includes('whoami'), false, '命令行参数不得包含任何注入载荷');
  assert.equal(invocation.args.join(' ').includes('calc.exe'), false);
  assert.deepEqual(invocation.getStdinBuffer(), Buffer.from(payload, 'utf8'));
  assert.equal(invocation.getStdinBuffer().toString('utf8'), payload);

  // Empty string is also handled cleanly without error.
  const emptyResult = await writeSystemClipboard('', {
    platform: 'win32',
    spawnImpl: fake.spawnImpl,
  });
  assert.equal(emptyResult.copied, true);
  assert.equal(emptyResult.bytes, 0);
  assert.equal(fake.calls[1].getStdinBuffer().length, 0);
});

test('writeSystemClipboard falls back on ENOENT, reports non-zero exit codes, and rejects invalid inputs', async () => {
  // Fallback from missing xclip to available xsel on Linux.
  const fallbackFake = createFakeSpawn((record, child, _stderr, meta) => {
    if (record.command === 'xclip') {
      if (meta?.phase === 'spawn') {
        const err = new Error('spawn xclip ENOENT');
        err.code = 'ENOENT';
        child.emit('error', err);
      }
      return;
    }
    if (meta?.phase === 'spawn') return;
    child.emit('close', 0, null);
  });

  const ok = await writeSystemClipboard('多行\n测试', {
    platform: 'linux',
    env: {},
    spawnImpl: fallbackFake.spawnImpl,
  });
  assert.equal(ok.command, 'xsel');
  assert.deepEqual(fallbackFake.calls.map((call) => call.command), ['xclip', 'xsel']);

  // All candidates ENOENT -> explicit error listing attempted commands.
  const allMissingFake = createFakeSpawn((record, child, _stderr, meta) => {
    if (meta?.phase === 'spawn') {
      const err = new Error(`spawn ${record.command} ENOENT`);
      err.code = 'ENOENT';
      child.emit('error', err);
    }
  });
  await assert.rejects(
    () => writeSystemClipboard('hello', { platform: 'win32', spawnImpl: allMissingFake.spawnImpl }),
    /未找到可用的系统剪贴板命令.*powershell\.exe.*pwsh/,
  );

  // Non-zero exit code surfaces stderr detail.
  const failingFake = createFakeSpawn((_record, child, stderr, meta) => {
    if (meta?.phase === 'spawn') return;
    stderr.end('Access denied to desktop clipboard');
    child.emit('close', 1, null);
  });
  await assert.rejects(
    () => writeSystemClipboard('hello', { platform: 'win32', spawnImpl: failingFake.spawnImpl }),
    /退出码 1.*Access denied to desktop clipboard/,
  );

  // Input validation & unsupported platform.
  await assert.rejects(() => writeSystemClipboard(123), TypeError);
  await assert.rejects(
    () => writeSystemClipboard('a'.repeat(MAX_CLIPBOARD_BYTES + 1)),
    RangeError,
  );
  await assert.rejects(
    () => writeSystemClipboard('hello', { platform: 'plan9' }),
    /不支持本地系统剪贴板写入/,
  );
});
