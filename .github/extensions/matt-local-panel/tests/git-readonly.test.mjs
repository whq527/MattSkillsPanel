import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  GIT_FIXED_PREFIX_ARGS,
  GitExecutionError,
  runGit,
  streamGitOutput,
} from '../git-readonly.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

test('runGit 通过 gitRunner 转发固定只读前缀、环境与上限并规范化输出', async () => {
  let observed;
  const result = await runGit(['status', '--porcelain'], {
    cwd: 'E:/repo',
    timeoutMs: 1234,
    maxBytes: 5678,
    env: { EXISTING: '1' },
    gitRunner: async (request) => {
      observed = request;
      return { exitCode: 0, stdout: 'a\r\nb\r\n', stderr: 'warn\r\n', truncated: false };
    },
  });
  assert.deepEqual(observed.args, [...GIT_FIXED_PREFIX_ARGS, 'status', '--porcelain']);
  assert.equal(observed.command, 'git');
  assert.equal(observed.cwd, 'E:/repo');
  assert.equal(observed.timeoutMs, 1234);
  assert.equal(observed.maxBytes, 5678);
  assert.equal(observed.allowTruncate, false);
  assert.equal(observed.env.EXISTING, '1');
  assert.equal(observed.env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(observed.env.GIT_OPTIONAL_LOCKS, '0');
  assert.equal(result.stdout, 'a\nb\n');
  assert.equal(result.stdoutBuffer.toString('utf8'), 'a\r\nb\r\n');
  assert.equal(result.stderr, 'warn\n');
  assert.equal(result.exitCode, 0);
});

test('runGit 将 gitRunner 失败分类为稳定的 GitExecutionError', async () => {
  const cases = [
    [{ code: 'ENOENT' }, 'GIT_UNAVAILABLE'],
    [{ gitCode: 'TIMEOUT', message: 'slow' }, 'TIMEOUT'],
    [{ gitCode: 'BYTE_LIMIT', message: 'big' }, 'BYTE_LIMIT'],
    [new Error('boom'), 'EXEC_ERROR'],
  ];
  for (const [failure, expectedCode] of cases) {
    await assert.rejects(
      () => runGit(['version'], {
        gitRunner: async () => { throw failure; },
      }),
      (error) => {
        assert.ok(error instanceof GitExecutionError);
        assert.equal(error.gitCode, expectedCode);
        return true;
      },
    );
  }
});

test('streamGitOutput 通过 gitRunner 复用 runGit 的截断/错误标志并保留早停回调异常', async () => {
  let observed;
  const stopped = await streamGitOutput(['rev-list', '--all'], {
    maxBytes: 32,
    onStdout: () => 'stop',
    gitRunner: async (request) => {
      observed = request;
      return { exitCode: 0, stdout: 'abcdef', stderr: '', truncated: false };
    },
  });
  assert.equal(observed.allowTruncate, true);
  assert.equal(stopped.stdoutBytes, 6);
  assert.equal(stopped.stopped, true);
  assert.equal(stopped.truncated, false);
  assert.equal(stopped.timedOut, false);
  assert.equal(stopped.exitCode, 0);
  assert.equal(stopped.error, null);

  const thrown = await streamGitOutput(['rev-list', '--all'], {
    onStdout: () => { throw new Error('consumer failed'); },
    gitRunner: async () => ({ exitCode: 0, stdout: 'abcdef', stderr: '', truncated: false }),
  });
  assert.equal(thrown.stopped, false);
  assert.equal(thrown.stdoutBytes, 6);
  assert.equal(thrown.error?.gitCode, 'EXEC_ERROR');
  assert.match(thrown.error.message, /consumer failed/);

  for (const [failure, expected] of [
    [{ gitCode: 'TIMEOUT', message: 'slow' }, { timedOut: true, truncated: false, code: 'TIMEOUT' }],
    [{ code: 'ENOENT' }, { timedOut: false, truncated: false, code: 'GIT_UNAVAILABLE' }],
    [{ gitCode: 'BYTE_LIMIT', message: 'big' }, { timedOut: false, truncated: true, code: 'BYTE_LIMIT' }],
  ]) {
    const result = await streamGitOutput(['rev-list', '--all'], {
      maxBytes: 16,
      gitRunner: async () => { throw failure; },
    });
    assert.equal(result.timedOut, expected.timedOut);
    assert.equal(result.truncated, expected.truncated);
    assert.equal(result.error?.gitCode, expected.code);
    assert.equal(result.stopped, false);
    assert.equal(result.exitCode, null);
  }
});

test('真实 git 进程：streamGitOutput 支持按记录早停并立即返回 exitCode 0', async () => {
  let chunks = 0;
  const result = await streamGitOutput(['rev-list', '--all'], {
    cwd: repoRoot,
    onStdout: () => {
      chunks += 1;
      return 'stop';
    },
  });
  assert.equal(result.error, null);
  assert.equal(result.stopped, true);
  assert.equal(result.timedOut, false);
  assert.equal(result.truncated, false);
  assert.equal(result.exitCode, 0);
  assert.equal(chunks >= 1, true);
  assert.equal(result.stdoutBytes > 0, true);
});

test('真实 git 进程：streamGitOutput 字节上限立即截断返回部分字节，runGit 则抛出 BYTE_LIMIT', async () => {
  const streamed = await streamGitOutput(['rev-list', '--all'], {
    cwd: repoRoot,
    maxBytes: 16,
  });
  assert.equal(streamed.error, null);
  assert.equal(streamed.truncated, true);
  assert.equal(streamed.stopped, false);
  assert.equal(streamed.exitCode, 0);
  assert.equal(streamed.stdoutBytes, 16);

  await assert.rejects(
    () => runGit(['rev-list', '--all'], { cwd: repoRoot, maxBytes: 16 }),
    (error) => {
      assert.ok(error instanceof GitExecutionError);
      assert.equal(error.gitCode, 'BYTE_LIMIT');
      return true;
    },
  );
});

test('真实 git 进程：超时分别映射为 runGit 的 TIMEOUT 异常与 streamGitOutput 的 timedOut 标志', async () => {
  const streamed = await streamGitOutput(['version'], { cwd: repoRoot, timeoutMs: 1 });
  assert.equal(streamed.timedOut, true);
  assert.equal(streamed.error, null);
  assert.equal(streamed.exitCode, null);
  assert.equal(streamed.stopped, false);

  await assert.rejects(
    () => runGit(['version'], { cwd: repoRoot, timeoutMs: 1 }),
    (error) => {
      assert.ok(error instanceof GitExecutionError);
      assert.equal(error.gitCode, 'TIMEOUT');
      return true;
    },
  );
});

test('真实 git 进程：runGit 正常读取只读命令输出', async () => {
  const result = await runGit(['version'], { cwd: repoRoot });
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /^git version /);
  assert.equal(result.truncated, false);
});
