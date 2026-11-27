export const SESSION_PROBE_TEXT = 'MattSkills 会话探测测试文本（仅用于确认消息可达；无需执行任何操作）。';

export function createUnsupportedSessionProbeReport() {
  return {
    capability: 'unsupported',
    probeText: SESSION_PROBE_TEXT,
    stages: [
      { name: '创建一次性会话', status: '不支持' },
      { name: '投递探测文本', status: '未执行' },
    ],
    conclusion: '宿主不支持会话探测；本次不会新建一次性实验会话，也不会投递探测文本。',
  };
}
