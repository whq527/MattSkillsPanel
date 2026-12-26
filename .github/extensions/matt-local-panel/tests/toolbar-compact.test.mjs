import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  NOTICE_SUCCESS_MS,
  noticeDismissPolicy,
  noticeKindFor,
} from '../notice-state.mjs';

const readPanelFile = (name) => readFile(new URL(`../${name}`, import.meta.url), 'utf8');

test('notice kinds derive success/loading from the message and keep explicit warning/error kinds', () => {
  assert.equal(NOTICE_SUCCESS_MS, 3000);
  assert.equal(noticeKindFor('已复制「沉淀」提示词。'), 'success');
  assert.equal(noticeKindFor('正在重新扫描当前选中目录；这不是后台实时监控。'), 'loading');
  assert.equal(noticeKindFor('  正在读取技能目录…'), 'loading');
  assert.equal(noticeKindFor('正在读取技能目录…', true), 'error');
  assert.equal(noticeKindFor('目录已刷新，但扫描存在读取错误；请查看错误列表。', false, 'warning'), 'warning');
  assert.equal(noticeKindFor('目录已重新扫描。', false, 'success'), 'success');
  assert.equal(noticeKindFor('未知显式类型回退到文本分类', false, 'unknown'), 'success');
});

test('only success auto-dismisses after 3 seconds; loading waits and error/warning stay dismissible', () => {
  assert.deepEqual(noticeDismissPolicy('success'), { durationMs: 3000, dismissible: false });
  assert.deepEqual(noticeDismissPolicy('loading'), { durationMs: null, dismissible: false });
  assert.deepEqual(noticeDismissPolicy('error'), { durationMs: null, dismissible: true });
  assert.deepEqual(noticeDismissPolicy('warning'), { durationMs: null, dismissible: true });
});

test('floating feedback is a fixed overlay with a manual close control and a persistent live announcer', async () => {
  const html = await readPanelFile('index.html');
  const styles = await readPanelFile('styles.css');

  assert.match(
    html,
    /<div id="notice-region" class="notice-region">\s*<p id="notice" class="notice"><\/p>\s*<button type="button" id="notice-dismiss" class="notice-dismiss" aria-label="关闭提示" title="关闭提示" hidden>×<\/button>\s*<\/div>/,
  );
  assert.match(html, /<p id="notice-announcer" class="sr-only" role="status" aria-live="polite" aria-atomic="true"><\/p>/);
  assert.match(html, /<p id="reorder-announcer" class="sr-only" aria-live="polite" aria-atomic="true"><\/p>/);

  const noticeStyles = styles.slice(styles.indexOf('.notice-region {'), styles.indexOf('.notice-dismiss {'));
  assert.match(noticeStyles, /position: fixed;/, '提示不占文档流');
  assert.match(noticeStyles, /bottom: 18px;/);
  assert.match(noticeStyles, /opacity: 0;/);
  assert.match(noticeStyles, /visibility: hidden;/);
  assert.match(noticeStyles, /pointer-events: none;/);
  assert.match(noticeStyles, /\.notice-region\.is-visible \{[^}]*opacity: 1;[^}]*visibility: visible;[^}]*pointer-events: auto;/s);
  assert.match(noticeStyles, /\.notice-region\[data-kind="loading"\] \{ border-left-color: var\(--info\); \}/);
  assert.match(noticeStyles, /\.notice-region\[data-kind="warning"\] \{ border-left-color: var\(--warning\); \}/);
  assert.match(noticeStyles, /\.notice-region\[data-kind="error"\] \{ border-left-color: var\(--danger\); \}/);
  assert.match(noticeStyles, /\.notice\.loading \{ color: var\(--info\); \}/);
  assert.match(noticeStyles, /\.notice\.warning \{ color: var\(--warning\); \}/);
  assert.match(noticeStyles, /\.notice\.error \{ color: var\(--danger\); \}/);
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.notice-region \{ transition: none; \}/);
});

test('client applies the shared notice policy, announces text, and wires manual dismissal', async () => {
  const client = await readPanelFile('client.js');

  assert.match(client, /import \{ noticeDismissPolicy, noticeKindFor \} from '\.\/notice-state\.mjs';/);
  assert.match(client, /const noticeAnnouncer = document\.getElementById\('notice-announcer'\);/);
  assert.match(client, /noticeDismiss\.addEventListener\('click', clearNotice\);/);
  assert.match(client, /const policy = noticeDismissPolicy\(kind\);/);
  assert.match(client, /noticeDismiss\.hidden = !policy\.dismissible;/);
  assert.match(client, /if \(policy\.durationMs !== null\) noticeTimer = window\.setTimeout\(clearNotice, policy\.durationMs\);/);
  assert.match(client, /noticeRegion\.dataset\.kind = kind;/);
  assert.match(client, /noticeAnnouncer\.textContent = text;/);
  assert.match(client, /noticeAnnouncer\.textContent = '';/);
  assert.match(client, /setNotice\(restored\.workspaceMessage \|\| '请手动选择并确认目录，包括空项目。', false, 'warning'\);/);
  assert.match(client, /result\.errors\.length \? 'warning' : 'success'/);
});
