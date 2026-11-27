export const SESSION_PROBE_TEXT = 'MattSkills 会话探测测试文本（仅用于确认消息可达；无需执行任何操作）。';

export const SESSION_PROBE_INITIAL_TASK_TEXT = '这是一次性会话探测创建的实验会话；请勿执行任何工作，也无需回复。';

const CREATE_STAGE = '创建一次性会话';
const DELIVERY_STAGE = '投递探测文本';
const ERROR_SUMMARY_LIMIT = 240;
const CLOSING = '这是本次探测产生的一次性实验会话，可能需要你自行关闭。';

const BASE = {
  capability: 'available',
  probeText: SESSION_PROBE_TEXT,
  initialTaskText: SESSION_PROBE_INITIAL_TASK_TEXT,
};

function summarize(error) {
  const text = error instanceof Error ? error.message : String(error);
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized.length > ERROR_SUMMARY_LIMIT
    ? `${normalized.slice(0, ERROR_SUMMARY_LIMIT)}…`
    : normalized;
}

function report({ newSessionId, createStage, deliveryStage, failedStage, errorSummary, conclusion }) {
  return {
    ...BASE,
    ...(newSessionId ? { newSessionId } : {}),
    stages: [
      { name: CREATE_STAGE, ...createStage },
      { name: DELIVERY_STAGE, ...deliveryStage },
    ],
    ...(failedStage ? { failedStage } : {}),
    ...(errorSummary ? { errorSummary } : {}),
    conclusion,
  };
}

export function createUnsupportedSessionProbeReport() {
  return {
    capability: 'unsupported',
    probeText: SESSION_PROBE_TEXT,
    initialTaskText: SESSION_PROBE_INITIAL_TASK_TEXT,
    stages: [
      { name: CREATE_STAGE, status: '不支持' },
      { name: DELIVERY_STAGE, status: '未执行' },
    ],
    conclusion: '宿主不支持会话探测；本次不会新建一次性实验会话，也不会投递探测文本。',
  };
}

/**
 * Classifies both probe stages through an injected capability.
 * Stage decisions live here; transport and host calls stay in the caller's capability.
 */
export async function runSessionProbe(capability) {
  if (typeof capability !== 'function') return createUnsupportedSessionProbeReport();

  let calls;
  try {
    calls = capability();
  } catch {
    return createUnsupportedSessionProbeReport();
  }

  const notRun = { status: '未执行' };

  try {
    await calls.configure({
      enabled: true,
      scope: 'in-process',
      tools: { create: true, message: true },
    });
  } catch (error) {
    const errorSummary = summarize(error);
    return report({
      createStage: notRun,
      deliveryStage: notRun,
      failedStage: 'policy',
      errorSummary,
      conclusion: `无法启用宿主会话管理，因此没有发起会话创建：${errorSummary} 未创建会话，也未向任何会话投递探测文本。`,
    });
  }

  let newSessionId;
  try {
    const created = await calls.createSession(SESSION_PROBE_INITIAL_TASK_TEXT);
    newSessionId = created?.sessionId;
    if (typeof newSessionId !== 'string' || !newSessionId) throw new Error('宿主未返回新会话标识。');
  } catch (error) {
    const errorSummary = summarize(error);
    return report({
      createStage: { status: '失败', errorSummary },
      deliveryStage: notRun,
      failedStage: 'create',
      errorSummary,
      conclusion: '新建一次性实验会话失败，未向任何会话投递探测文本；可再次点击重试。',
    });
  }

  try {
    const delivered = await calls.messageSession(newSessionId, SESSION_PROBE_TEXT);
    if (delivered?.accepted !== true) throw new Error('目标会话未接受探测文本。');
  } catch (error) {
    const errorSummary = summarize(error);
    return report({
      newSessionId,
      createStage: { status: '已创建会话' },
      deliveryStage: { status: '失败', errorSummary },
      failedStage: 'delivery',
      errorSummary,
      conclusion: `已创建一次性实验会话，但探测文本投递失败；${CLOSING}`,
    });
  }

  return report({
    newSessionId,
    createStage: { status: '已创建会话' },
    deliveryStage: { status: '已作为消息投递' },
    conclusion: `已创建一次性实验会话，并已作为消息投递固定探测文本；${CLOSING}`,
  });
}
