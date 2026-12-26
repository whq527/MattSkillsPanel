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

test('client measures the ticket list against its own scroll viewport and ignores hidden entries', async () => {
  const client = await readPanelFile('client.js');
  assert.match(
    client,
    /import \{\s*captureListAnchor,\s*resolveListScrollAnchor,\s*\} from '\.\/list-scroll-anchor\.mjs';/,
  );
  const helpers = sliceBetween(client, 'function collectListAnchorCards(', 'function renderListAtAnchor(');
  assert.match(helpers, /objectList\.querySelectorAll\('\.object-entry'\)/);
  assert.match(helpers, /const rect = entry\.getBoundingClientRect\(\);/);
  assert.match(helpers, /if \(rect\.width <= 0 \|\| rect\.height <= 0\) continue;/);
  assert.match(helpers, /parentId: findObject\(id\)\?\.parentId \|\| null/);
  assert.match(helpers, /viewportTop: listScroll\.getBoundingClientRect\(\)\.top/);
  const capture = sliceBetween(helpers, 'function captureListScrollAnchor(toStatus)', 'function restoreListScrollAnchor(');
  assert.match(capture, /viewportHeight: listScroll\.clientHeight/);
  assert.match(capture, /fromStatus: cardFilters\.status,\s*toStatus,\s*selectedId,/);
  assert.match(helpers, /currentScrollTop: listScroll\.scrollTop/);
  assert.match(helpers, /scrollHeight: listScroll\.scrollHeight/);
  assert.match(helpers, /clientHeight: listScroll\.clientHeight/);
  assert.match(helpers, /setListScrollTop\(resolved\.scrollTop\)/);
});

test('renderList applies a pending anchor before refreshing geometry-dependent overlays', async () => {
  const client = await readPanelFile('client.js');
  const renderListBody = sliceBetween(client, 'function renderList()', 'function renderSnapshot(');
  assert.match(renderListBody, /if \(pendingListScrollAnchor !== undefined\) restoreListScrollAnchor\(pendingListScrollAnchor\);/);
  const anchorRestore = renderListBody.indexOf('if (pendingListScrollAnchor !== undefined) restoreListScrollAnchor(pendingListScrollAnchor);');
  const ticks = renderListBody.indexOf('refreshTickRails();');
  const parentNav = renderListBody.indexOf('refreshBackToParent();');
  assert.ok(anchorRestore >= 0 && anchorRestore < ticks && anchorRestore < parentNav, '先恢复阅读位置，再刷新刻度与回到父票浮层');

  const wrapper = sliceBetween(client, 'function renderListAtAnchor(', 'function renderList()');
  assert.match(wrapper, /pendingListScrollAnchor = scrollAnchor;/);
  assert.match(wrapper, /try \{\s*renderList\(\);\s*\} finally \{\s*pendingListScrollAnchor = undefined;/);
});

test('every global status switch captures the anchor before resetting expansion and renders through it', async () => {
  const client = await readPanelFile('client.js');

  const filterClick = sliceBetween(client, "cardFilterControls.addEventListener('click'", 'function updateCopyCardHeading(');
  assert.match(
    filterClick,
    /if \(filterValue === cardFilters\.status\) \{\s*renderList\(\);\s*return;\s*\}\s*const scrollAnchor = captureListScrollAnchor\(filterValue\);\s*resetListExpansion\(\);\s*cardFilters\.status = filterValue;\s*renderListAtAnchor\(scrollAnchor\);/,
    '切换状态先按切换方向记录阅读锚点，再清局部展开并恢复位置；点已选中的状态不误清',
  );

  const listClick = sliceBetween(client, "objectList.addEventListener('click'", 'cardSearchInput.addEventListener');
  assert.match(
    listClick,
    /const previousStatus = cardFilters\.status;\s*const scrollAnchor = previousStatus !== 'all' \? captureListScrollAnchor\('all'\) : undefined;\s*cardFilters = \{ status: 'all', types: \[\], labels: \[\] \};\s*if \(previousStatus !== 'all'\) resetListExpansion\(\);\s*renderListAtAnchor\(scrollAnchor\);/,
    '空结果的「清除筛选」切到全部时同样保留阅读位置',
  );

  const switchAll = sliceBetween(client, 'bodySearchSwitchAll.addEventListener', 'cardSearchModes.addEventListener');
  assert.match(
    switchAll,
    /const previousStatus = cardFilters\.status;\s*const scrollAnchor = previousStatus !== 'all' \? captureListScrollAnchor\('all'\) : undefined;\s*cardFilters = switchToAllResults\(cardFilters\);\s*if \(cardFilters\.status !== previousStatus\) resetListExpansion\(\);/,
    '正文搜索的「切换到全部」改状态前先记录锚点',
  );
  assert.match(switchAll, /renderListAtAnchor\(scrollAnchor\);/);
});
