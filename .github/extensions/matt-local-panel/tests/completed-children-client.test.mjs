import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readPanelFile = (name) => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const sliceBetween = (source, start, end) => {
  const from = source.indexOf(start);
  const to = end === undefined ? source.length : source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `找不到片段：${start} … ${end}`);
  return source.slice(from, to);
};

test('the heading row hosts a master children toggle to the right of the filter statistics', async () => {
  const html = await readPanelFile('index.html');
  const heading = sliceBetween(html, '<div class="list-heading-row">', '<form id="card-search"');
  assert.match(heading, /<h2 id="list-heading">本地对象<\/h2>\s*<p id="list-summary"><\/p>/);
  assert.match(
    heading,
    /<button[^>]*id="toggle-all-children"[^>]*class="children-master-toggle"[^>]*aria-label="展开所有子票"[^>]*title="展开所有子票"/,
    '统计右侧的图标按钮有可访问名称与悬停提示',
  );
  assert.ok(heading.indexOf('id="list-summary"') < heading.indexOf('id="toggle-all-children"'), '按钮在统计右侧');
  const styles = await readPanelFile('styles.css');
  for (const className of ['.children-master-toggle', '.completed-children-toggle', '.completed-section-toggle', '.completed-child-list']) {
    assert.ok(styles.includes(className), `styles.css 定义 ${className}`);
  }
});
