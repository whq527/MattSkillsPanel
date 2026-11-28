import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countBodyHits,
  countHeaderHits,
  isTicketNumberTerm,
  normalizeSearchText,
  searchableMarkdownText,
  splitSearchTerms,
} from '../card-search.mjs';

test('normalization folds width, case and runs of whitespace', () => {
  assert.equal(normalizeSearchText('  Ｔａｓｋ\t\n  更新  '), 'task 更新');
  assert.deepEqual(splitSearchTerms('1, 2  01，三'), ['1', '2', '01', '三']);
  assert.deepEqual(splitSearchTerms('   ,  , '), []);
});

test('ticket number terms are integer-equivalent and never match titles', () => {
  const card = { ticketNumber: 1, title: '1 号票据：写 10 与 100' };
  assert.equal(isTicketNumberTerm('01'), true);
  assert.equal(countHeaderHits(card, splitSearchTerms('1')), 1);
  assert.equal(countHeaderHits(card, splitSearchTerms('01')), 1);
  assert.equal(countHeaderHits(card, splitSearchTerms('10')), 0);
  assert.equal(countHeaderHits({ ticketNumber: 10, title: '十号' }, splitSearchTerms('1')), 0);
  assert.equal(countHeaderHits({ ticketNumber: 100, title: '百号' }, splitSearchTerms('1')), 0);
});

test('number terms are a union and non-number terms match the title exactly as substrings', () => {
  const card = { ticketNumber: 3, title: '检索 Term 与中文关键字' };
  assert.equal(countHeaderHits(card, splitSearchTerms('1, 3, 99')), 1);
  assert.equal(countHeaderHits(card, splitSearchTerms('term')), 1);
  assert.equal(countHeaderHits(card, splitSearchTerms('中文关键')), 1);
  assert.equal(countHeaderHits(card, splitSearchTerms('task-3')), 0);
});

test('cards without a ticket number never match a number term', () => {
  const spec = { ticketNumber: null, title: '3 号规格' };
  const map = { title: '第 3 号探索地图' };
  assert.equal(countHeaderHits(spec, splitSearchTerms('3')), 0);
  assert.equal(countHeaderHits(map, splitSearchTerms('3')), 0);
  assert.equal(countHeaderHits(spec, splitSearchTerms('规格')), 1);
});

test('body scope excludes structured header fields and HTML comments but keeps readable blocks', () => {
  const markdown = [
    '<!-- DSH-ISSUE-KIND: ticket -->',
    'Type: task',
    'Status: ready-for-agent',
    'Blocked by: 1',
    '# 可见标题命中',
    '段落里也命中。',
    '- 列表项命中',
    '> 引用命中',
    '| 表格命中 | 其他 |',
    '| --- | --- |',
    '```',
    'const 代码块命中 = 1;',
    '```',
    '[链接文字命中](https://example.com/命中-在-href)',
  ].join('\n');
  const text = searchableMarkdownText(markdown);
  assert.equal(countBodyHits(text, splitSearchTerms('命中')), 7);
  assert.equal(countBodyHits(text, splitSearchTerms('dsh-issue-kind')), 0);
  assert.equal(countBodyHits(text, splitSearchTerms('ready-for-agent')), 0);
  assert.equal(countBodyHits(text, splitSearchTerms('href')), 0);
  assert.equal(countBodyHits(text, splitSearchTerms('example.com')), 0);
});

test('body hits count occurrences and sum across terms', () => {
  const text = normalizeSearchText('命中 命中 另一次\u00A0    命中');
  assert.equal(countBodyHits(text, splitSearchTerms('命中')), 3);
  assert.equal(countBodyHits(text, splitSearchTerms('命中 另一次')), 4);
});

test('empty, whitespace-only and separator-only input is equivalent to no search', () => {
  for (const value of ['', '   ', ',，', ' ,  , ']) {
    assert.deepEqual(splitSearchTerms(value), []);
    assert.equal(countBodyHits('任意正文', splitSearchTerms(value)), 0);
    assert.equal(countHeaderHits({ ticketNumber: 1, title: '任意标题' }, splitSearchTerms(value)), 0);
  }
});

test('the same card re-counts when its body changes', () => {
  const before = searchableMarkdownText('命中的一段正文');
  const after = searchableMarkdownText('命中的一段正文\n\n命中的另一段正文');
  const terms = splitSearchTerms('命中');
  assert.equal(countBodyHits(before, terms), 1);
  assert.equal(countBodyHits(after, terms), 2);
});
