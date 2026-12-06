const messages = {
  missing: '所选对象已不存在。',
  changed: '所选对象内容已变化。',
  unchanged: '所选对象内容未变化。',
  unavailable: '无法确认所选对象内容是否变化。',
};

export function classifyRefreshChange(previousHash, nextHash, exists) {
  if (!exists) return { status: 'missing', message: messages.missing };
  if (previousHash == null || nextHash == null) {
    return { status: 'unavailable', message: messages.unavailable };
  }
  if (previousHash === nextHash) {
    return { status: 'unchanged', message: messages.unchanged };
  }
  return { status: 'changed', message: messages.changed };
}
