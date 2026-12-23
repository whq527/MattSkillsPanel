import assert from 'node:assert/strict';
import test from 'node:test';
import { directoryControlState, workspaceLabel } from '../directory-control.mjs';

test('labels a workspace by its folder name', () => {
  assert.equal(workspaceLabel('E:\\ai\\MattSkillsPanel'), 'MattSkillsPanel');
  assert.equal(workspaceLabel('E:\\ai\\MattSkillsPanel\\'), 'MattSkillsPanel');
  assert.equal(workspaceLabel('E:/ai/MattSkillsPanel'), 'MattSkillsPanel');
  assert.equal(workspaceLabel('/home/dev/repo'), 'repo');
});

test('falls back to the "未选择项目" label when there is no workspace', () => {
  assert.equal(workspaceLabel(null), '未选择项目');
  assert.equal(workspaceLabel(undefined), '未选择项目');
  assert.equal(workspaceLabel(''), '未选择项目');
  assert.equal(workspaceLabel('   '), '未选择项目');
});

test('before a workspace is chosen the first-menu open item is unavailable and explains why', () => {
  const state = directoryControlState(null);
  assert.equal(state.projectLabel, '未选择项目');
  assert.equal(state.openAvailable, false);
  assert.match(state.openTitle, /尚未选择项目目录/);
  assert.match(state.openAriaLabel, /不可用/);
  assert.match(state.openAriaLabel, /尚未选择项目目录/);
  // 旧的「项目名 + ▾ 历史下拉」状态不再由本模块提供。
  assert.equal('switchTitle' in state, false);
  assert.equal('switchAriaLabel' in state, false);
});

test('after a workspace is chosen the open item becomes available for that exact path', () => {
  const root = 'E:\\ai\\MattSkillsPanel';
  const state = directoryControlState(root);
  assert.equal(state.projectLabel, 'MattSkillsPanel');
  assert.equal(state.openAvailable, true);
  assert.equal(state.openTitle, `在文件资源管理器中打开项目目录：${root}`);
  assert.equal(state.openAriaLabel, '在文件资源管理器中打开项目目录：MattSkillsPanel');
});

test('treats a blank path as no workspace instead of advertising a folder that cannot open', () => {
  for (const root of ['', '   ', null, undefined]) {
    assert.equal(directoryControlState(root).openAvailable, false, `openAvailable for ${JSON.stringify(root)}`);
  }
});
