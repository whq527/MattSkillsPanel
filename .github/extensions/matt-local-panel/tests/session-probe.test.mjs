import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createUnsupportedSessionProbeReport,
  runSessionProbe,
  SESSION_PROBE_INITIAL_TASK_TEXT,
  SESSION_PROBE_TEXT,
} from '../session-probe.mjs';

function fakeCapability(overrides = {}) {
  const calls = { configure: [], create: [], message: [] };
  const capability = () => ({
    configure: async (policy) => { calls.configure.push(policy); },
    createSession: async (prompt) => { calls.create.push(prompt); return { sessionId: 'session-1' }; },
    messageSession: async (targetSessionId, message) => {
      calls.message.push({ targetSessionId, message });
      return { accepted: true };
    },
    ...overrides,
  });
  return { calls, capability };
}

test('missing capability is classified as unsupported, not as a failure', async () => {
  for (const capability of [undefined, null, 'nope', () => { throw new Error('no host'); }]) {
    const report = await runSessionProbe(capability);
    assert.equal(report.capability, 'unsupported');
    assert.deepEqual(report.stages.map(({ status }) => status), ['不支持', '未执行']);
    assert.equal(report.failedStage, undefined);
  }
  assert.deepEqual(createUnsupportedSessionProbeReport(), await runSessionProbe(undefined));
});

test('success reports the new session id and message delivery wording', async () => {
  const { calls, capability } = fakeCapability();
  const report = await runSessionProbe(capability);

  assert.equal(report.newSessionId, 'session-1');
  assert.deepEqual(report.stages.map(({ status }) => status), ['已创建会话', '已作为消息投递']);
  assert.equal(report.failedStage, undefined);
  assert.equal(calls.create[0], SESSION_PROBE_INITIAL_TASK_TEXT);
  assert.deepEqual(calls.message, [{ targetSessionId: 'session-1', message: SESSION_PROBE_TEXT }]);
  assert.deepEqual(calls.configure[0], {
    enabled: true,
    scope: 'in-process',
    tools: { create: true, message: true },
  });
  assert.doesNotMatch(JSON.stringify(report), /已预填|已填入|已插入输入框|已发送/);
});

test('create failure stops before delivery and marks stage two as not run', async () => {
  const { calls, capability } = fakeCapability({
    createSession: async () => { throw new Error('sessionManagement.create missing'); },
  });
  const report = await runSessionProbe(capability);

  assert.equal(report.failedStage, 'create');
  assert.deepEqual(report.stages.map(({ status }) => status), ['失败', '未执行']);
  assert.equal(report.newSessionId, undefined);
  assert.match(report.stages[0].errorSummary, /sessionManagement\.create missing/);
  assert.equal(calls.message.length, 0);
  assert.match(report.conclusion, /未向任何会话投递/);
});

test('a created session without an id is a create failure', async () => {
  const { calls, capability } = fakeCapability({ createSession: async () => ({}) });
  const report = await runSessionProbe(capability);

  assert.equal(report.failedStage, 'create');
  assert.match(report.stages[0].errorSummary, /未返回新会话标识/);
  assert.equal(calls.message.length, 0);
});

test('delivery rejection keeps the session id and uses "投递失败" wording', async () => {
  const rejected = await runSessionProbe(fakeCapability({
    messageSession: async () => ({ accepted: false }),
  }).capability);
  assert.equal(rejected.failedStage, 'delivery');
  assert.equal(rejected.newSessionId, 'session-1');
  assert.deepEqual(rejected.stages.map(({ status }) => status), ['已创建会话', '失败']);
  assert.match(rejected.stages[1].errorSummary, /未接受探测文本/);
  assert.match(rejected.conclusion, /自行关闭/);
  assert.doesNotMatch(JSON.stringify(rejected), /已预填|已填入|已插入输入框|已发送/);

  const thrown = await runSessionProbe(fakeCapability({
    messageSession: async () => { throw new Error('目标会话不在同一进程内'); },
  }).capability);
  assert.equal(thrown.failedStage, 'delivery');
  assert.match(thrown.stages[1].errorSummary, /同一进程/);
});

test('policy enablement failure never claims the create stage failed', async () => {
  const { calls, capability } = fakeCapability({
    configure: async () => { throw new Error('management 未启用'); },
  });
  const report = await runSessionProbe(capability);

  assert.equal(report.failedStage, 'policy');
  assert.deepEqual(report.stages.map(({ status }) => status), ['未执行', '未执行']);
  assert.equal(calls.create.length, 0);
  assert.match(report.conclusion, /没有发起会话创建/);
});
