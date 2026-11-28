import assert from 'node:assert/strict';
import test from 'node:test';
import { splitTextByTerms } from '../markdown-highlight.mjs';

const hits = (text, terms) => splitTextByTerms(text, terms)
  .filter((segment) => segment.hit)
  .map((segment) => segment.text);

test('hits are original slices and the rest stays untouched', () => {
  assert.deepEqual(splitTextByTerms('段落里有关键词与别的', ['关键词']), [
    { text: '段落里有', hit: false },
    { text: '关键词', hit: true },
    { text: '与别的', hit: false },
  ]);
});

test('matching folds width, case and spacing but marks the original characters', () => {
  assert.deepEqual(hits('Task 与 ＴＡＳＫ 与 task', ['task']), ['Task', 'ＴＡＳＫ', 'task']);
  assert.deepEqual(hits('连续   空白', ['连续']), ['连续']);
  assert.deepEqual(hits(' 引用关键词 ', ['关键词']), ['关键词']);
});

test('adjacent and partly overlapping hits merge into one mark', () => {
  assert.deepEqual(splitTextByTerms('关键词检索', ['检索', '关键词']), [{ text: '关键词检索', hit: true }]);
  assert.deepEqual(hits('关键词', ['关键词', '关键']), ['关键词']);
});

test('text with no hit, no terms or nothing at all comes back whole', () => {
  assert.deepEqual(splitTextByTerms('没有命中', ['词条']), [{ text: '没有命中', hit: false }]);
  assert.deepEqual(splitTextByTerms('有词条', []), [{ text: '有词条', hit: false }]);
  assert.deepEqual(splitTextByTerms('', ['词条']), []);
});

test('a link keeps its brackets and target, and only the visible text is claimed', () => {
  assert.deepEqual(splitTextByTerms('[关键词链接](关键词)', ['关键词']), [
    { text: '[', hit: false },
    { text: '关键词', hit: true },
    { text: '链接](', hit: false },
    { text: '关键词', hit: true },
    { text: ')', hit: false },
  ]);
});
