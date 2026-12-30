import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createProjectBadgeQueue, projectBadgeLabels } from '../project-tabs.mjs';
import { countProjectTasks } from '../panel-service.mjs';
import { createPanelServer } from '../server.mjs';
import { makeTempDir, makeWorkspace, postApi, recentOnDisk } from './panel-http-harness.mjs';

test('父子独立计数，忽略虚拟父级、未知类型和终态', () => {
  const data = {
    errors: [],
    parents: [{ status: 'open' }, { status: 'closed' }, { virtual: true }],
    tickets: [
      { ticketType: 'task', status: 'in-progress', parentId: 'closed' },
      { ticketType: 'prototype', status: 'needs-info' },
      { ticketType: 'research', status: 'resolved' },
      { ticketType: 'grilling', status: 'needs-triage' },
      { ticketType: 'task', status: 'wontfix' },
      { ticketType: 'task', status: 'done' },
      { ticketType: null, status: 'open' },
    ],
  };
  assert.deepEqual(countProjectTasks(data), { parents: 1, tickets: 3 });
  assert.equal(countProjectTasks({ ...data, errors: ['incomplete'] }), null);
});

test('徽标独立隐藏、分别省略，悬停保留完整数量', () => {
  const labels = (parents, tickets, git) => projectBadgeLabels({ tasks: { parents, tickets }, git });
  assert.deepEqual(labels(0, 0, 0), []);
  assert.deepEqual(projectBadgeLabels(null), []);
  assert.deepEqual(labels(0, 5, null).map(b => b.text), ['0[5]']);
  assert.deepEqual(labels(2, 0, 1).map(b => b.text), ['2[0]', '1']);
  assert.deepEqual(labels(99, 100, 101).map(b => b.text), ['99[...]', '...']);
  assert.match(labels(102, 103, 104)[0].title, /102.*103/);
  assert.deepEqual(projectBadgeLabels({ tasks: null, git: 3 }).map(b => b.text), ['3']);
});

test('后台读取最多并发两个，切换时作废旧结果，移除与暂停不发新请求', async () => {
  const tabs = ['a', 'b', 'c'].map(root => ({ key: root, root, current: root === 'c' }));
  const calls = [];
  const published = [];
  const queue = createProjectBadgeQueue(
    root => new Promise(resolve => calls.push({ root, resolve })),
    (root, labels) => published.push([root, labels[0]?.text]),
  );
  queue.sync(tabs);
  await nextTurn();
  assert.deepEqual(calls.map(c => c.root), ['c', 'a']);
  queue.pause(true);
  queue.sync(tabs.slice(1), 'current');
  calls[0].resolve({ git: 1 });
  calls[1].resolve({ git: 2 });
  await nextTurn();
  assert.deepEqual(published, []);
  assert.equal(calls.length, 2);
  queue.pause(false);
  queue.sync(tabs.slice(1), 'all');
  await nextTurn();
  assert.deepEqual(calls.slice(2).map(c => c.root), ['c', 'b']);
  calls[2].resolve({ git: 3 });
  calls[3].resolve(null);
  await nextTurn();
  assert.deepEqual(published, [['c', '3']]);
  queue.dispose();
});

test('HTTP 统计仅限当前和最近项目，读取不切换项目或改写历史', async t => {
  const dataDirectory = await makeTempDir(t, 'matt-badges-');
  const a = await makeWorkspace(t, 'matt-badge-a-');
  const b = await makeWorkspace(t, 'matt-badge-b-');
  const panel = await createPanelServer({ dataDirectory });
  t.after(() => panel.close());
  const post = (route, root) => postApi(panel.url, route, { root }, 'badge-view');
  await post('/api/select-root', a);
  assert.equal((await post('/api/project-badges', b)).status, 403);
  await post('/api/select-root', b);
  const response = await post('/api/project-badges', a);
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { tasks: { parents: 1, tickets: 1 }, git: null });
  assert.deepEqual(await recentOnDisk(dataDirectory), [b, a]);
  assert.equal((await post('/api/refresh')).json.root, b);
});
