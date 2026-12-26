// 顶部浮动反馈的停留规则：普通成功自动消失，加载等操作完成，错误与警告留待手动关闭。
export const NOTICE_SUCCESS_MS = 3000;
export const NOTICE_KINDS = Object.freeze(['success', 'loading', 'warning', 'error']);

export function noticeKindFor(message, isError = false, explicitKind = '') {
  if (NOTICE_KINDS.includes(explicitKind)) return explicitKind;
  if (isError) return 'error';
  return /^\s*正在/.test(String(message ?? '')) ? 'loading' : 'success';
}

export function noticeDismissPolicy(kind) {
  return {
    durationMs: kind === 'success' ? NOTICE_SUCCESS_MS : null,
    dismissible: kind === 'error' || kind === 'warning',
  };
}
