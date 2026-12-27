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

test('client derives completed candidates and counts only what is actually displayed', async () => {
  const client = await readPanelFile('client.js');
  const importBlock = sliceBetween(client.replace(/\r\n/g, '\n'), 'import {\n  anyParentExpanded', "} from './card-filter.mjs'");
  for (const name of ['anyParentExpanded', 'deriveCardFilterView', 'extraCompletedCardIds', 'filterCandidateIds', 'viewVisibleIds']) {
    assert.match(importBlock, new RegExp(`\\b${name}\\b`), `client 引入 ${name}`);
  }
  const renderListBody = sliceBetween(client, 'function renderList()', 'function renderSnapshot(');
  assert.match(renderListBody, /extraCompletedCardIds\(view,\s*\{/);
  assert.match(renderListBody, /expandedCompleted:\s*expandedCompletedParents/);
  assert.match(renderListBody, /isCollapsed:\s*\(key\) => collapsedParents\.has\(key\)/);
  assert.match(
    renderListBody,
    /\(extraCompletedCount > 0 \? ` · 额外展开 \$\{extraCompletedCount\} 张已完成` : ''\)/,
    '额外展开数只在大于零时出现在原统计之后',
  );
  assert.match(renderListBody, /appendObjectGroups\(\s*objectList,\s*view\.groups,\s*createMarkedCard,\s*\(key\) => collapsedParents\.has\(key\),\s*\(parentId\) => expandedCompletedParents\.has\(parentId\),\s*settledHits,?\s*\);/);
  assert.match(renderListBody, /syncChildrenMasterToggle\(view\)/);
});

test('client keeps completed expansion state across preview, refresh and grouping, and resets it on global status changes', async () => {
  const client = await readPanelFile('client.js');
  assert.match(client, /const expandedCompletedParents = new Set\(\);/);
  assert.match(client, /function resetListExpansion\(\) \{\s*collapsedParents\.clear\(\);\s*expandedCompletedParents\.clear\(\);\s*\}/);

  const filterClick = sliceBetween(client, "cardFilterControls.addEventListener('click'", 'function updateCopyCardHeading(');
  assert.match(
    filterClick,
    /if \(filterGroup === 'status'\) \{\s*if \(filterValue === cardFilters\.status\) \{\s*renderList\(\);\s*return;\s*\}\s*const scrollAnchor = captureListScrollAnchor\(filterValue\);\s*resetListExpansion\(\);\s*cardFilters\.status = filterValue;\s*renderListAtAnchor\(scrollAnchor\);\s*return;/,
    '切换全局状态时清掉折叠与已完成展开状态；点已选中的状态不误清',
  );

  const resetWorkspace = sliceBetween(client, 'function resetWorkspaceSelectionState()', 'async function applyExternalRoot(');
  assert.match(resetWorkspace, /resetListExpansion\(\)/);
  const renderSnapshotBody = sliceBetween(client, 'function renderSnapshot(');
  assert.match(renderSnapshotBody, /if \(!snapshot\?\.root\) \{\s*resetListExpansion\(\);/);

  const resetFilter = sliceBetween(client, "objectList.addEventListener('click'", 'cardSearchInput.addEventListener');
  assert.match(resetFilter, /const previousStatus = cardFilters\.status;/);
  assert.match(resetFilter, /if \(previousStatus !== 'all'\) resetListExpansion\(\);/);
  const switchAll = sliceBetween(client, 'bodySearchSwitchAll.addEventListener', 'cardSearchModes.addEventListener');
  assert.match(
    switchAll,
    /const previousStatus = cardFilters\.status;\s*const scrollAnchor = previousStatus !== 'all' \? captureListScrollAnchor\('all'\) : undefined;\s*cardFilters = switchToAllResults\(cardFilters\);\s*if \(cardFilters\.status !== previousStatus\) resetListExpansion\(\);/,
  );
});

test('collapsing a parent hides only rows: preview eligibility follows the filters, not the collapse state', async () => {
  const client = await readPanelFile('client.js');
  const syncBody = sliceBetween(client, 'function syncPreviewVisibility(', 'function appendObjectGroups(');
  assert.match(syncBody, /const visibleIds = filterCandidateIds\(view\);/);
  assert.doesNotMatch(syncBody, /renderedCardIds\(/, '折叠不应再把正在预览的子票详情清掉');
  assert.match(syncBody, /previewRetained\(\{ selectedId, visibleIds,/);
  const renderSnapshotBody = sliceBetween(client, 'function renderSnapshot(');
  assert.match(renderSnapshotBody, /filterCandidateIds\(listView\(\)\)\.includes\(selectedId\)/);

  const clickBlock = sliceBetween(client, "objectList.addEventListener('click'", 'cardSearchInput.addEventListener');
  assert.match(clickBlock, /const completedButton = event\.target\.closest\('\[data-completed-parent\]'\);/);
  assert.match(clickBlock, /if \(groupKey && collapsedParents\.has\(groupKey\)\) \{[\s\S]*?collapsedParents\.delete\(groupKey\);\s*expandedCompletedParents\.add\(parentId\);/);
  assert.match(clickBlock, /else if \(expandedCompletedParents\.has\(parentId\)\) \{\s*expandedCompletedParents\.delete\(parentId\);\s*\} else \{\s*expandedCompletedParents\.add\(parentId\);/);
  const collapseBlock = sliceBetween(clickBlock, "const collapseButton = event.target.closest", "const button = event.target.closest('[data-object-id]')");
  assert.doesNotMatch(collapseBlock, /expandedCompletedParents/, '收起分组只隐藏子票，不清父票自己的已完成展开设置');
  assert.match(clickBlock, /let focusedButton|const focusedButton/);
});

test('the single master button switches between collapse all and expand all using the current view', async () => {
  const client = await readPanelFile('client.js');
  const syncBody = sliceBetween(client, 'function syncChildrenMasterToggle(', 'function renderList(');
  assert.match(syncBody, /anyParentExpanded\(view,\s*\{/);
  assert.match(syncBody, /isCollapsed:\s*\(key\) => collapsedParents\.has\(key\)/);
  assert.match(syncBody, /expandedCompleted:\s*expandedCompletedParents/);
  assert.match(syncBody, /const label = expanded \? '折叠所有子票' : '展开所有子票';/);
  assert.match(syncBody, /childrenMasterToggle\.title = label;/);
  assert.match(syncBody, /childrenMasterToggle\.setAttribute\('aria-label', label\);/);
  assert.match(syncBody, /makeIcon\(expanded \? 'collapseAll' : 'expandAll'\)/);
  assert.match(syncBody, /childrenMasterToggle\.disabled = !expandable;/);
  assert.match(syncBody, /group\.children\.length > 0\s*\|\| group\.completedSections\.some/);

  const masterClick = sliceBetween(client, "childrenMasterToggle.addEventListener('click'", 'function updateCopyCardHeading(');
  assert.match(masterClick, /const view = listView\(\);/);
  assert.match(masterClick, /if \(anyParentExpanded\(view,/);
  assert.match(masterClick, /collapsedParents\.add\(group\.key\)/);
  assert.match(masterClick, /collapsedParents\.delete\(group\.key\)/);
  assert.match(masterClick, /renderList\(\);/);
});
