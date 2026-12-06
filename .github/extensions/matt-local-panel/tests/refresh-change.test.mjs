import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyRefreshChange } from '../refresh-change.mjs';

test('classifies a missing object independently of available fingerprints', () => {
  const result = classifyRefreshChange('before', null, false);
  assert.equal(result.status, 'missing');
  assert.equal(result.message, '所选对象已不存在。');
});

test('reports changed content when both fingerprints are available and differ', () => {
  const result = classifyRefreshChange('before', 'after', true);
  assert.equal(result.status, 'changed');
  assert.equal(result.message, '所选对象内容已变化。');
});

test('reports unchanged content when both fingerprints are available and equal', () => {
  const result = classifyRefreshChange('same', 'same', true);
  assert.equal(result.status, 'unchanged');
  assert.equal(result.message, '所选对象内容未变化。');
});

test('does not infer a content change when either fingerprint is unavailable', () => {
  for (const [before, after] of [[null, 'after'], ['before', null], [undefined, 'after'], ['before', undefined]]) {
    const result = classifyRefreshChange(before, after, true);
    assert.equal(result.status, 'unavailable');
    assert.equal(result.message, '无法确认所选对象内容是否变化。');
  }
});

test('uses four distinct user-facing messages', () => {
  const messages = [
    classifyRefreshChange('before', null, false).message,
    classifyRefreshChange('before', 'after', true).message,
    classifyRefreshChange('same', 'same', true).message,
    classifyRefreshChange(null, 'after', true).message,
  ];
  assert.equal(new Set(messages).size, 4);
});
