import assert from 'node:assert/strict';
import test from 'node:test';
import { NO_WORKSPACE_LABEL, workspaceLabel } from '../directory-control.mjs';
import {
  NO_PROJECT_LABEL,
  includesProjectRoot,
  moveProjectTabToIndex,
  moveProjectTabStep,
  projectDragInsertionIndex,
  projectTabLabelModels,
  projectCandidates,
  projectDefaultOrder,
  projectRootKey,
  sanitizeProjectOrder,
  shouldShowResetProjectOrder,
  visibleProjectTabs,
} from '../project-tabs.mjs';

test('project-tabs reuses the directory-control label instead of duplicating folder-name rules', async () => {
  assert.equal(NO_PROJECT_LABEL, NO_WORKSPACE_LABEL);
  assert.equal(workspaceLabel('E:\\ai\\MattSkillsPanel\\'), 'MattSkillsPanel');
  assert.equal(workspaceLabel('/home/dev/repo/'), 'repo');
  assert.equal(workspaceLabel('/'), '/');
  assert.equal(workspaceLabel('C:\\'), 'C:');
  assert.equal(workspaceLabel('   '), NO_PROJECT_LABEL);
  const module = await import('../project-tabs.mjs');
  assert.equal('projectFolderName' in module, false, '不再导出与 workspaceLabel 重复的 projectFolderName');
});

test('includesProjectRoot matches roots by path identity across platforms', () => {
  assert.equal(includesProjectRoot(['D:\\Work\\Alpha'], '  d:\\work\\alpha  ', 'win32'), true);
  assert.equal(includesProjectRoot(['/srv/App'], '/srv/app', 'linux'), false);
  assert.equal(includesProjectRoot(['/srv/App', '/srv/app'], '/srv/app', 'linux'), true);
  assert.equal(includesProjectRoot(['C:/Repos/App'], 'c:/repos/app', 'linux'), true);
  assert.equal(includesProjectRoot(['/srv/a'], '', 'linux'), false);
});

test('projectRootKey matches recent-history identity: Windows/drive-letter paths case-insensitive, other platforms case-sensitive', () => {
  assert.equal(projectRootKey('E:\\Work\\Alpha  ', 'win32'), 'e:\\work\\alpha');
  assert.equal(projectRootKey('c:/repos/App', 'linux'), 'c:/repos/app');
  assert.notEqual(projectRootKey('/srv/App', 'linux'), projectRootKey('/srv/app', 'linux'));
  assert.equal(projectRootKey('/srv/App', 'darwin'), '/srv/App');
  assert.equal(projectRootKey('  ', 'win32'), '');
  assert.equal(projectRootKey(42, 'win32'), '');
});

test('visibleProjectTabs renders the persisted order as-is, keeps the current project wherever it is, and flags aria-current source', () => {
  const tabs = visibleProjectTabs({
    order: ['D:\\Work\\Charlie', 'D:\\Work\\Bravo', 'D:\\Work\\Alpha'],
    recentWorkspaces: ['D:\\Work\\Charlie', 'D:\\Work\\Alpha', 'D:\\Work\\Bravo'],
    currentRoot: 'D:\\Work\\Alpha',
    platform: 'win32',
  });
  assert.deepEqual(tabs.map((tab) => tab.label), ['Charlie', 'Bravo', 'Alpha']);
  assert.deepEqual(tabs.map((tab) => tab.root), ['D:\\Work\\Charlie', 'D:\\Work\\Bravo', 'D:\\Work\\Alpha']);
  assert.deepEqual(tabs.map((tab) => tab.current), [false, false, true], '当前项目在第三位时仍只标记它');
});

test('visibleProjectTabs only trusts the normalized project order: candidates outside it are not invented and stale order entries are hidden', () => {
  const order = ['/srv/b', '/srv/current', '/srv/gone', '/srv/a'];
  const tabs = visibleProjectTabs({
    order,
    recentWorkspaces: ['/srv/a', '/srv/b'],
    currentRoot: '/srv/current',
    platform: 'linux',
  });
  assert.deepEqual(tabs.map((tab) => tab.root), ['/srv/b', '/srv/current', '/srv/a']);
  assert.deepEqual(tabs.map((tab) => tab.current), [false, true, false]);
  assert.equal(tabs.some((tab) => tab.root === '/srv/current' && tab.label === 'current'), true, '当前不在历史里也仍是候选');
});

test('visibleProjectTabs treats a discovered current project outside recent as a tab without inventing missing order entries', () => {
  const tabs = visibleProjectTabs({
    order: ['/srv/current'],
    recentWorkspaces: [],
    currentRoot: '/srv/current',
    platform: 'linux',
  });
  assert.deepEqual(tabs, [{
    root: '/srv/current',
    key: '/srv/current',
    label: 'current',
    parent: '',
    display: 'current',
    current: true,
    inHistory: false,
  }]);

  // 最近历史有、顺序里没有：渲染只信规范化顺序，不在客户端自行补造标签。
  const notYetOrdered = visibleProjectTabs({
    order: ['/srv/current'],
    recentWorkspaces: ['/srv/other'],
    currentRoot: '/srv/current',
    platform: 'linux',
  });
  assert.deepEqual(notYetOrdered.map((tab) => tab.root), ['/srv/current']);
});

test('visibleProjectTabs uses case-insensitive identity on Windows/drive paths and case-sensitive identity on POSIX', () => {
  const windowsTabs = visibleProjectTabs({
    order: ['D:\\Work\\Alpha', 'd:\\work\\Beta'],
    recentWorkspaces: ['d:\\work\\alpha', 'D:\\WORK\\BETA'],
    currentRoot: 'D:\\Work\\Beta',
    platform: 'win32',
  });
  assert.deepEqual(windowsTabs.map((tab) => tab.root), ['D:\\Work\\Alpha', 'd:\\work\\Beta'], '显示顺序文件里的写法');
  assert.deepEqual(windowsTabs.map((tab) => tab.current), [false, true]);

  const posixTabs = visibleProjectTabs({
    order: ['/srv/App', '/srv/app'],
    recentWorkspaces: ['/srv/app'],
    currentRoot: '/srv/app',
    platform: 'linux',
  });
  assert.deepEqual(posixTabs.map((tab) => tab.root), ['/srv/app']);
  assert.equal(posixTabs[0].current, true);
});

test('visibleProjectTabs handles empty candidates, empty order, duplicates and whitespace', () => {
  assert.deepEqual(visibleProjectTabs({ order: [], recentWorkspaces: [], currentRoot: null, platform: 'linux' }), []);
  assert.deepEqual(visibleProjectTabs({ order: ['/srv/a'], recentWorkspaces: [], currentRoot: null, platform: 'linux' }), []);
  assert.deepEqual(
    visibleProjectTabs({
      order: [' /srv/a ', '/srv/a', 42, '', '/srv/b'],
      recentWorkspaces: ['/srv/a', '/srv/b', '   '],
      currentRoot: null,
      platform: 'linux',
    }).map((tab) => tab.root),
    ['/srv/a', '/srv/b'],
  );
  assert.deepEqual(visibleProjectTabs({ order: null, recentWorkspaces: null, currentRoot: '', platform: 'linux' }), []);
});

test('candidate set is recent history union current project, deduped by identity', () => {
  assert.deepEqual(
    projectCandidates(['D:\\B', 'D:\\A'], 'd:\\b', 'win32'),
    ['D:\\B', 'D:\\A'],
  );
  assert.deepEqual(projectCandidates(['/srv/a'], '/srv/Current', 'linux'), ['/srv/a', '/srv/Current']);
  assert.deepEqual(projectCandidates(undefined, null, 'linux'), []);
  assert.deepEqual(sanitizeProjectOrder([17, null, '  ', '/srv/a'], 'linux'), ['/srv/a']);
});

test('visibleProjectTabs flags inHistory only for roots that are really in recent history (current or not, by identity)', () => {
  const tabs = visibleProjectTabs({
    order: ['D:\\Work\\Alpha', 'D:\\Work\\Beta', 'D:\\Work\\Gamma'],
    recentWorkspaces: ['d:\\work\\alpha', 'D:\\Work\\Gamma'],
    currentRoot: 'D:\\Work\\Beta',
    platform: 'win32',
  });
  assert.deepEqual(tabs.map((tab) => [tab.label, tab.inHistory]), [['Alpha', true], ['Beta', false], ['Gamma', true]]);
  assert.deepEqual(tabs.map((tab) => tab.current), [false, true, false]);

  const posix = visibleProjectTabs({
    order: ['/srv/App', '/srv/app'],
    recentWorkspaces: ['/srv/app'],
    currentRoot: '/srv/app',
    platform: 'linux',
  });
  assert.deepEqual(posix.map((tab) => [tab.root, tab.current, tab.inHistory]), [['/srv/app', true, true]]);
});

test('moveProjectTabStep moves one visible position without mutating input, returns null at boundaries/unknown/unsupported delta', () => {
  const order = ['D:\\Work\\Alpha', 'D:\\Work\\Beta', 'D:\\Work\\Gamma'];
  const right = moveProjectTabStep(order, 'D:\\Work\\Alpha', 1, 'win32');
  assert.deepEqual(right, {
    order: ['D:\\Work\\Beta', 'D:\\Work\\Alpha', 'D:\\Work\\Gamma'],
    previousIndex: 0,
    index: 1,
  });
  assert.deepEqual(order, ['D:\\Work\\Alpha', 'D:\\Work\\Beta', 'D:\\Work\\Gamma'], '输入顺序不被原地修改');

  const left = moveProjectTabStep(order, 'D:\\Work\\Gamma', -1, 'win32');
  assert.deepEqual(left, {
    order: ['D:\\Work\\Alpha', 'D:\\Work\\Gamma', 'D:\\Work\\Beta'],
    previousIndex: 2,
    index: 1,
  });

  // 大小写身份：Windows 下用不同写法请求仍定位同一标签，移动后的条目保留已存写法。
  assert.deepEqual(
    moveProjectTabStep(order, 'd:\\work\\beta', -1, 'win32'),
    {
      order: ['D:\\Work\\Beta', 'D:\\Work\\Alpha', 'D:\\Work\\Gamma'],
      previousIndex: 1,
      index: 0,
    },
  );
  // POSIX 大小写敏感：不同大小写视作未知标签。
  assert.equal(moveProjectTabStep(['/srv/App', '/srv/app'], '/srv/APP', 1, 'linux'), null);
  assert.deepEqual(
    moveProjectTabStep(['/srv/App', '/srv/app'], '/srv/App', 1, 'linux').order,
    ['/srv/app', '/srv/App'],
  );

  // 边界：最左按左、最右按右、单标签、未知根、非法步长都返回 null（无操作）。
  assert.equal(moveProjectTabStep(order, 'D:\\Work\\Alpha', -1, 'win32'), null);
  assert.equal(moveProjectTabStep(order, 'D:\\Work\\Gamma', 1, 'win32'), null);
  assert.equal(moveProjectTabStep(['/srv/only'], '/srv/only', 1, 'linux'), null);
  assert.equal(moveProjectTabStep(order, 'D:\\Work\\Missing', 1, 'win32'), null);
  assert.equal(moveProjectTabStep(order, 'D:\\Work\\Alpha', 0, 'win32'), null);
  assert.equal(moveProjectTabStep(order, 'D:\\Work\\Alpha', 2, 'win32'), null);
  assert.equal(moveProjectTabStep(order, 'D:\\Work\\Alpha', -2, 'win32'), null);
  assert.deepEqual(moveProjectTabStep([], '/srv/a', 1, 'linux'), null);
  assert.equal(moveProjectTabStep(null, '/srv/a', 1, 'linux'), null);
});

test('projectTabLabelModels appends the shortest distinguishing parent chain only for colliding folder names', () => {
  const models = projectTabLabelModels([
    'E:\\work\\panel',
    'D:\\archive\\panel',
    'E:\\ai\\MattSkillsPanel',
  ], 'win32');
  assert.deepEqual(models, [
    { root: 'E:\\work\\panel', key: 'e:\\work\\panel', name: 'panel', parent: 'work', display: 'panel · work' },
    { root: 'D:\\archive\\panel', key: 'd:\\archive\\panel', name: 'panel', parent: 'archive', display: 'panel · archive' },
    { root: 'E:\\ai\\MattSkillsPanel', key: 'e:\\ai\\mattskillspanel', name: 'MattSkillsPanel', parent: '', display: 'MattSkillsPanel' },
  ]);
});

test('projectTabLabelModels walks up until the drive letter when parent folders are also identical', () => {
  const models = projectTabLabelModels([
    'E:\\work\\same-parent\\shared',
    'D:\\work\\same-parent\\shared',
  ], 'win32');
  assert.deepEqual(models.map((model) => model.parent), ['E:\\work\\same-parent', 'D:\\work\\same-parent']);
  assert.deepEqual(models.map((model) => model.display), [
    'shared · E:\\work\\same-parent',
    'shared · D:\\work\\same-parent',
  ]);

  const deeper = projectTabLabelModels([
    'C:\\company\\team\\alpha\\docs',
    'D:\\company\\team\\alpha\\docs',
  ], 'win32');
  assert.deepEqual(deeper.map((model) => model.parent), [
    'C:\\company\\team\\alpha',
    'D:\\company\\team\\alpha',
  ]);
});

test('projectTabLabelModels picks the shortest chain per member in a group of three or more', () => {
  const models = projectTabLabelModels([
    'E:\\a\\panel',
    'E:\\b\\panel',
    'E:\\b\\x\\panel',
    'E:\\unique\\other',
  ], 'win32');
  assert.deepEqual(models.map((model) => model.parent), ['a', 'b', 'x', '']);
  assert.deepEqual(models.map((model) => model.display), ['panel · a', 'panel · b', 'panel · x', 'other']);
});

test('projectTabLabelModels handles trailing separators, roots and Windows/POSIX separator styles', () => {
  const models = projectTabLabelModels([
    'E:\\work\\panel\\',
    'D:\\archive\\panel\\',
    '/srv/team/panel/',
    'E:\\',
    'C:\\',
  ], 'linux');
  assert.deepEqual(models.map((model) => [model.name, model.parent]), [
    ['panel', 'work'],
    ['panel', 'archive'],
    ['panel', 'team'],
    ['E:', ''],
    ['C:', ''],
  ]);
  assert.deepEqual(models.slice(0, 3).map((model) => model.display), [
    'panel · work',
    'panel · archive',
    'panel · team',
  ]);

  const driveRoots = projectTabLabelModels(['/srv/panel', 'E:\\panel'], 'linux');
  assert.deepEqual(driveRoots.map((model) => model.parent), ['srv', 'E:']);
});

test('projectTabLabelModels uses POSIX slash chains and case-sensitive names on POSIX, case-insensitive identity on Windows/drive paths', () => {
  const posix = projectTabLabelModels([
    '/srv/a/x/panel',
    '/srv/b/x/panel',
    '/srv/team/unique',
  ], 'linux');
  assert.deepEqual(posix.map((model) => model.parent), ['a/x', 'b/x', '']);
  assert.equal(posix[0].display, 'panel · a/x');

  const caseSensitive = projectTabLabelModels(['/srv/App', '/srv/app'], 'linux');
  assert.deepEqual(caseSensitive.map((model) => model.name), ['App', 'app']);
  assert.deepEqual(caseSensitive.map((model) => model.parent), ['', '']);
  assert.deepEqual(caseSensitive.map((model) => model.display), ['App', 'app']);

  const windows = projectTabLabelModels(['E:\\Work\\App', 'D:\\archive\\app'], 'win32');
  assert.deepEqual(windows.map((model) => model.name), ['App', 'app'], '窗口显示保留各自写法');
  assert.deepEqual(windows.map((model) => model.parent), ['Work', 'archive']);
  assert.deepEqual(windows.map((model) => model.display), ['App · Work', 'app · archive']);

  const driveIdentity = projectTabLabelModels(['C:\\Work\\App', 'c:\\other\\app'], 'linux');
  assert.deepEqual(driveIdentity.map((model) => model.parent), ['Work', 'other'], '带盘符路径沿用大小写不敏感身份');
});

test('projectTabLabelModels recomputes when the conflict set changes and drops the hint once the name is unique again', () => {
  assert.deepEqual(
    projectTabLabelModels(['E:\\work\\panel', 'E:\\ai\\tools'], 'win32').map((model) => [model.name, model.parent, model.display]),
    [['panel', '', 'panel'], ['tools', '', 'tools']],
  );
  const colliding = projectTabLabelModels(['E:\\work\\panel', 'E:\\ai\\tools', 'D:\\archive\\panel'], 'win32');
  assert.deepEqual(colliding.map((model) => model.parent), ['work', '', 'archive']);
  assert.deepEqual(
    projectTabLabelModels(['E:\\ai\\tools', 'D:\\archive\\panel'], 'win32').map((model) => [model.name, model.parent, model.display]),
    [['tools', '', 'tools'], ['panel', '', 'panel']],
  );
});

test('projectTabLabelModels sanitizes roots, dedupes by identity and handles empty input without mutating', () => {
  assert.deepEqual(projectTabLabelModels([], 'linux'), []);
  assert.deepEqual(projectTabLabelModels(null, 'linux'), []);
  const raw = ['  E:\\work\\panel  ', 'e:\\work\\panel', 42, '', 'D:\\archive\\panel'];
  const before = [...raw];
  const models = projectTabLabelModels(raw, 'win32');
  assert.deepEqual(models.map((model) => model.root), ['E:\\work\\panel', 'D:\\archive\\panel']);
  assert.deepEqual(models.map((model) => model.parent), ['work', 'archive']);
  assert.deepEqual(raw, before);
});

test('visibleProjectTabs attaches parent hints, removes them when a colliding tab leaves the candidates, and keeps title/root untouched', () => {
  const order = ['E:\\work\\panel', 'E:\\other\\panel', 'E:\\ai\\tools'];
  const both = visibleProjectTabs({
    order,
    recentWorkspaces: ['E:\\work\\panel', 'E:\\other\\panel', 'E:\\ai\\tools'],
    currentRoot: 'E:\\other\\panel',
    platform: 'win32',
  });
  assert.deepEqual(both.map((tab) => [tab.root, tab.label, tab.parent, tab.display, tab.current]), [
    ['E:\\work\\panel', 'panel', 'work', 'panel · work', false],
    ['E:\\other\\panel', 'panel', 'other', 'panel · other', true],
    ['E:\\ai\\tools', 'tools', '', 'tools', false],
  ]);

  const afterRemove = visibleProjectTabs({
    order,
    recentWorkspaces: ['E:\\work\\panel', 'E:\\ai\\tools'],
    currentRoot: null,
    platform: 'win32',
  });
  assert.deepEqual(afterRemove.map((tab) => [tab.root, tab.label, tab.parent, tab.display]), [
    ['E:\\work\\panel', 'panel', '', 'panel'],
    ['E:\\ai\\tools', 'tools', '', 'tools'],
  ]);

  // 当前项目仍保住冲突组：即使另一个同名项不在最近历史里，只要它是当前项目就仍显示父提示。
  const currentKeepsCollision = visibleProjectTabs({
    order,
    recentWorkspaces: ['E:\\work\\panel'],
    currentRoot: 'E:\\other\\panel',
    platform: 'win32',
  });
  assert.deepEqual(currentKeepsCollision.map((tab) => tab.root), ['E:\\work\\panel', 'E:\\other\\panel']);
  assert.deepEqual(currentKeepsCollision.map((tab) => tab.parent), ['work', 'other']);
  assert.equal(currentKeepsCollision[0].root, 'E:\\work\\panel', '完整根路径仍是标签标题来源，不被父提示替换');
});

test('projectDefaultOrder follows recent history, prepends a current root missing from history, and is empty without candidates', () => {
  assert.deepEqual(projectDefaultOrder([], null, 'linux'), []);
  assert.deepEqual(projectDefaultOrder(['/srv/b', '/srv/a'], '/srv/b', 'linux'), ['/srv/b', '/srv/a']);
  assert.deepEqual(projectDefaultOrder(['/srv/b', '/srv/a'], '/srv/current', 'linux'), ['/srv/current', '/srv/b', '/srv/a']);
  assert.deepEqual(
    projectDefaultOrder(['  E:\\work\\A  ', 'e:\\work\\a', 'E:/work/B'], null, 'win32'),
    ['E:\\work\\A', 'E:/work/B'],
  );
  assert.deepEqual(projectDefaultOrder(['/srv/App', '/srv/app'], null, 'linux'), ['/srv/App', '/srv/app']);
});

test('reset menu entry is visible only when candidates exist and the confirmed visible order differs from the derived default', () => {
  const show = (input) => shouldShowResetProjectOrder({ platform: 'linux', ...input });
  assert.equal(show({ order: [], recentWorkspaces: [], currentRoot: null }), false, 'empty state hides reset');
  assert.equal(show({ order: ['/srv/a'], recentWorkspaces: ['/srv/a'], currentRoot: '/srv/a' }), false, 'equal order hides reset');
  assert.equal(
    show({ order: ['/srv/a', '/srv/b'], recentWorkspaces: ['/srv/b', '/srv/a'], currentRoot: '/srv/b' }),
    true,
    'explicitly reordered tabs differ from the default built from recent history',
  );
  assert.equal(
    show({ order: ['/srv/c', '/srv/a', '/srv/b'], recentWorkspaces: ['/srv/b', '/srv/c', '/srv/a'], currentRoot: '/srv/c' }),
    true,
    'clicking an existing tab can change recent history and make reset relevant again',
  );
  assert.equal(
    show({ order: ['/srv/b', '/srv/a'], recentWorkspaces: ['/srv/b'], currentRoot: '/srv/a' }),
    true,
    'a current root missing from history would be prepended by the default',
  );
  assert.equal(
    show({ order: ['/srv/x', '/srv/a', '/srv/b'], recentWorkspaces: ['/srv/a', '/srv/b'], currentRoot: '/srv/a' }),
    false,
    'stored entries outside the candidate set are ignored when comparing the visible order',
  );
  assert.equal(
    show({ order: ['/srv/a'], recentWorkspaces: ['/srv/b', '/srv/a'], currentRoot: '/srv/a' }),
    true,
    'a stale confirmed order missing a candidate differs from the default',
  );
  assert.equal(
    shouldShowResetProjectOrder({
      order: ['e:\\work\\b', 'e:\\work\\a'],
      recentWorkspaces: ['E:\\Work\\B', 'E:\\Work\\A'],
      currentRoot: 'E:\\Work\\B',
      platform: 'win32',
    }),
    false,
    'Windows path identity ignores case when the order matches',
  );
  assert.equal(
    shouldShowResetProjectOrder({
      order: ['e:\\work\\a', 'e:\\work\\b'],
      recentWorkspaces: ['E:\\Work\\B', 'E:\\Work\\A'],
      currentRoot: 'E:\\Work\\B',
      platform: 'win32',
    }),
    true,
  );
  assert.equal(
    shouldShowResetProjectOrder({
      order: ['/srv/App'],
      recentWorkspaces: ['/srv/app'],
      currentRoot: '/srv/app',
      platform: 'linux',
    }),
    true,
    'POSIX paths stay case sensitive',
  );
});

test('projectDragInsertionIndex picks the first remaining midpoint the pointer has not crossed yet, otherwise the end', () => {
  const rects = [
    { left: 10, width: 40 },
    { left: 60, width: 40 },
    { left: 110, width: 40 },
  ];
  assert.equal(projectDragInsertionIndex(rects, 29.9), 0, 'before the first midpoint inserts at the front');
  assert.equal(projectDragInsertionIndex(rects, 30), 1, 'reaching the first midpoint crosses it');
  assert.equal(projectDragInsertionIndex(rects, 79.9), 1, 'before the second midpoint stays after the first tab');
  assert.equal(projectDragInsertionIndex(rects, 80), 2, 'reaching the second midpoint crosses it');
  assert.equal(projectDragInsertionIndex(rects, 129.9), 2, 'before the third midpoint stays after the second tab');
  assert.equal(projectDragInsertionIndex(rects, 130), 3, 'reaching the third midpoint inserts at the end');
  assert.equal(projectDragInsertionIndex(rects, 999), 3, 'far right inserts at the end');
  assert.equal(projectDragInsertionIndex([], 42), 0, 'no remaining tabs means the end');
});

test('moveProjectTabToIndex moves the dragged root among the remaining tabs, preserving their relative order and identity rules', () => {
  const order = ['/srv/a', '/srv/b', '/srv/c', '/srv/d'];
  assert.deepEqual(moveProjectTabToIndex(order, '/srv/a', 2), {
    order: ['/srv/b', '/srv/c', '/srv/a', '/srv/d'], fromIndex: 0, index: 2, changed: true,
  });
  assert.deepEqual(moveProjectTabToIndex(order, '/srv/c', 0), {
    order: ['/srv/c', '/srv/a', '/srv/b', '/srv/d'], fromIndex: 2, index: 0, changed: true,
  });
  assert.deepEqual(moveProjectTabToIndex(order, '/srv/d', 99), {
    order: ['/srv/a', '/srv/b', '/srv/c', '/srv/d'], fromIndex: 3, index: 3, changed: false,
  }, 'clamps past the end and reports an in-place drop as unchanged');
  assert.deepEqual(moveProjectTabToIndex(order, '/srv/b', 1), {
    order: ['/srv/a', '/srv/b', '/srv/c', '/srv/d'], fromIndex: 1, index: 1, changed: false,
  }, 'same-order drop is unchanged');
  assert.equal(moveProjectTabToIndex(order, '/srv/missing', 1), null, 'unknown root never produces an order');
  assert.equal(moveProjectTabToIndex(order, '', 1), null);
  assert.equal(moveProjectTabToIndex(order, '/srv/a', Number.NaN), null);
  assert.deepEqual(moveProjectTabToIndex(order, '/srv/a', -3), {
    order: ['/srv/a', '/srv/b', '/srv/c', '/srv/d'], fromIndex: 0, index: 0, changed: false,
  }, 'clamps below zero');
  const winOrder = ['E:\\Work\\A', 'E:\\Work\\B', 'E:\\Work\\C'];
  assert.deepEqual(
    moveProjectTabToIndex(winOrder, 'e:\\work\\b', 2, 'win32'),
    { order: ['E:\\Work\\A', 'E:\\Work\\C', 'E:\\Work\\B'], fromIndex: 1, index: 2, changed: true },
    'Windows identity matches case-insensitively while keeping the stored forms',
  );
  assert.deepEqual(order, ['/srv/a', '/srv/b', '/srv/c', '/srv/d'], 'input order is not mutated');
});
