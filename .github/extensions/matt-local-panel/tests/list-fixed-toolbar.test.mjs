import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const readPanelFile = (name) => readFile(new URL(`../${name}`, import.meta.url), 'utf8');

test('the list heading row, search row, and fixed status toolbar precede the only scrolling list', async () => {
  const html = await readPanelFile('index.html');
  const start = html.indexOf('<section class="list-panel" aria-labelledby="list-heading">');
  const end = html.indexOf('<div id="child-nav-controls"', start);
  const panel = html.slice(start, end);
  assert.ok(start >= 0 && end > start, '任务列表面板存在');

  assert.match(
    panel,
    /<div class="list-heading-row">\s*<h2 id="list-heading">本地对象<\/h2>\s*<p id="list-summary"><\/p>/,
    '「本地对象」和当前显示数/总数在同一行',
  );
  const headingRow = panel.indexOf('<div class="list-heading-row">');
  const searchRow = panel.indexOf('<form id="card-search"');
  const statusToolbar = panel.indexOf('<div id="card-filter-controls"');
  const listScroll = panel.indexOf('<div class="list-scroll" tabindex="-1">');
  const objectList = panel.indexOf('<div id="object-list"');
  assert.ok(headingRow >= 0 && headingRow < searchRow, '标题统计行在检索行上方');
  assert.ok(searchRow < statusToolbar, '检索行在状态工具栏上方');
  assert.ok(statusToolbar < listScroll, '状态工具栏位于滚动容器之外的前方');
  assert.ok(listScroll < objectList, '票据列表在滚动容器内');
  const scrollStart = panel.indexOf('<div class="list-scroll"', listScroll);
  const scrollBlock = panel.slice(scrollStart, panel.indexOf('<div id="child-nav-controls"', scrollStart));
  assert.ok(!scrollBlock.includes('id="card-filter-controls"'), '筛选控件不再被滚走');
  assert.ok(!scrollBlock.includes('id="card-search-input"'), '检索输入不再被滚走');
  assert.ok(!scrollBlock.includes('id="list-summary"'), '统计不再被滚走');
});

test('wide layout keeps heading and status toolbar fixed while only the ticket list scrolls', async () => {
  const styles = await readPanelFile('styles.css');
  const headingRow = /\.list-heading-row \{[^}]*\}/.exec(styles)?.[0] ?? '';
  assert.match(headingRow, /display: flex;/);
  assert.match(headingRow, /align-items: baseline;/);
  assert.match(headingRow, /justify-content: space-between;/);
  assert.match(styles, /\.panel-heading \.list-heading-row p \{ margin: 0; \}/);

  const wide = styles.slice(styles.indexOf('@media (min-width: 801px) {'));
  assert.match(wide, /\.list-panel > \.panel-heading \{[^}]*flex: none;/s);
  assert.match(wide, /\.list-panel > \.card-filter-controls \{[^}]*flex: none;/s);
  assert.match(wide, /\.list-scroll \{[^}]*flex: 1;[^}]*min-height: 0;[^}]*overflow: auto;/s);

  const extra = /\.card-filter-extra \{[^}]*\}/.exec(styles)?.[0] ?? '';
  assert.match(extra, /position: fixed;/, '更多筛选浮层脱离面板裁切');
  assert.match(extra, /overflow-y: auto;/, '更多筛选在矮视口内可滚动');
  assert.match(extra, /max-height/, '更多筛选高度由视口约束');
  assert.match(styles, /\.card-filter-extra\[hidden\], \.card-sort-controls\[hidden\] \{ display: none; \}/);
});

test('client positions the more menu and closes it without disturbing the list', async () => {
  const client = await readPanelFile('client.js');
  assert.match(client, /import \{ placeCardFilterMenu \} from '\.\/filter-menu-position\.mjs';/);
  assert.match(client, /function positionCardFilterMoreMenu\(\)/);
  assert.match(client, /placeCardFilterMenu\(\{/);
  assert.match(client, /maxHeight = `\$\{placed\.maxHeight\}px`/);
  const listBlock = client.slice(client.indexOf('function renderList()'), client.indexOf('function renderSnapshot('));
  assert.ok(
    listBlock.indexOf('appendObjectGroups(objectList,') < listBlock.indexOf('if (cardFilterSections.extra) positionCardFilterMoreMenu();'),
    '票据重新占满列表后再定位，窄版面滚动条出现不会让菜单偏离工具栏',
  );
  assert.match(client, /function closeCardFilterMoreMenu\(restoreFocus = false\)/);
  assert.match(client, /if \(cardFilterSections\.extra && !cardFilterControls\.contains\(target\)\) closeCardFilterMoreMenu\(false\);/);
  const escapeBranch = client.slice(client.indexOf("document.addEventListener('keydown'"), client.indexOf("if (!entryChooserOpen ||"));
  assert.match(escapeBranch, /else if \(cardFilterSections\.extra\) \{\s*event\.preventDefault\(\);\s*closeCardFilterMoreMenu\(true\);/);
  // 关闭浮层只收起/更新状态 toolbar，不重画票据列表，外部 pointerdown 后卡片仍能接住 click。
  const closeBlock = client.slice(
    client.indexOf('function closeCardFilterMoreMenu('),
    client.indexOf('function positionCardFilterMoreMenu()'),
  );
  assert.doesNotMatch(closeBlock, /renderList\(|objectList\./);
});

test('narrow task list locks the viewport and scrolls only the ticket list', async () => {
  const styles = await readPanelFile('styles.css');
  const narrow = styles.slice(
    styles.indexOf('@media (max-width: 800px) {'),
    styles.indexOf('@media (max-width: 520px) {'),
  );
  const scope = String.raw`body:has\(#workspace-view:not\(\[hidden\]\) \.columns:not\(\.preview-view\)\)`;
  assert.match(narrow, new RegExp(`${scope} \\{[^}]*height: 100vh;[^}]*overflow: hidden;`), '窄版面列表视图锁住整页高度');
  assert.match(narrow, new RegExp(`${scope} \\.shell \\{[^}]*display: flex;[^}]*flex-direction: column;[^}]*height: 100vh;[^}]*min-height: 0;`), '窄版面外壳成为受限高度的纵向弹性布局');
  assert.match(narrow, new RegExp(`${scope} #workspace-view \\{[^}]*display: flex;[^}]*flex: 1;[^}]*flex-direction: column;[^}]*min-height: 0;`), '任务区占满剩余高度');
  assert.match(narrow, new RegExp(`${scope} #workspace-view \\.columns \\{[^}]*flex: 1;[^}]*grid-template-rows: minmax\\(0, 1fr\\);[^}]*align-items: stretch;[^}]*min-height: 0;`), '列表面板获得受限行高');
  assert.match(narrow, new RegExp(`${scope} #workspace-view \\.list-panel \\{[^}]*display: flex;[^}]*flex-direction: column;[^}]*min-height: 0;`), '列表面板内部可收缩');
  assert.match(narrow, new RegExp(`${scope} \\.list-panel > \\.panel-heading \\{[^}]*flex: none;`), '标题与检索固定不滚动');
  assert.match(narrow, new RegExp(`${scope} \\.list-panel > \\.card-filter-controls \\{[^}]*flex: none;`), '状态工具栏固定不滚动');
  assert.match(narrow, new RegExp(`${scope} #workspace-view \\.list-scroll \\{[^}]*flex: 1;[^}]*min-height: 0;[^}]*overflow: auto;`), '票据列表是唯一滚动容器');
});

test('narrow task scrolling and parent navigation use the list container, not the window', async () => {
  const client = await readPanelFile('client.js');
  const backBlock = client.slice(
    client.indexOf('function refreshBackToParent()'),
    client.indexOf('async function scrollBackToParent('),
  );
  assert.match(backBlock, /const container = listScroll;/, '窄版面浮动按钮也按列表滚动可视区计算');
  assert.doesNotMatch(backBlock, /container = narrow \? listPanel : listScroll/);
  const toParent = client.slice(
    client.indexOf('async function scrollBackToParent('),
    client.indexOf('function scrollToLastChild('),
  );
  assert.match(toParent, /listScroll\.scrollTo\(/, '回到父票滚动列表容器');
  assert.doesNotMatch(toParent, /window\.scrollTo|isNarrowCanvas\(\)/, '回到父票不再滚动整页');
  const toLast = client.slice(
    client.indexOf('function scrollToLastChild('),
    client.indexOf('let noticeTimer = 0;'),
  );
  assert.match(toLast, /listScroll\.scrollTo\(/, '跳到末尾子票滚动列表容器');
  assert.doesNotMatch(toLast, /window\.scrollTo|isNarrowCanvas\(\)/, '跳到末尾子票不再滚动整页');
});
