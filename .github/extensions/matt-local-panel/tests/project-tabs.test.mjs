import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NO_PROJECT_LABEL,
  projectCandidates,
  projectFolderName,
  projectRootKey,
  sanitizeProjectOrder,
  visibleProjectTabs,
} from '../project-tabs.mjs';

test('projectFolderName uses the last path segment across Windows/POSIX separators and trailing separators', () => {
  assert.equal(projectFolderName('E:\\ai\\MattSkillsPanel'), 'MattSkillsPanel');
  assert.equal(projectFolderName('E:\\ai\\MattSkillsPanel\\'), 'MattSkillsPanel');
  assert.equal(projectFolderName('E:/ai/MattSkillsPanel/'), 'MattSkillsPanel');
  assert.equal(projectFolderName('/home/dev/repo/'), 'repo');
  assert.equal(projectFolderName('  /home/dev/repo  '), 'repo');
  assert.equal(projectFolderName('/'), '/');
  assert.equal(projectFolderName('C:\\'), 'C:');
  assert.equal(projectFolderName('   '), NO_PROJECT_LABEL);
  assert.equal(projectFolderName(null), NO_PROJECT_LABEL);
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
  assert.deepEqual(tabs, [{ root: '/srv/current', key: '/srv/current', label: 'current', current: true, inHistory: false }]);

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
