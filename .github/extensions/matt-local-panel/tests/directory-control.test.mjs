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

test('before a workspace is chosen the project name still opens the recent list but the folder button stays unavailable', () => {
  const state = directoryControlState(null);
  assert.equal(state.projectLabel, '未选择项目');
  assert.equal(state.openAvailable, false);
  assert.equal(state.openTitle, '尚未选择项目目录');
  assert.equal(state.openAriaLabel, '尚未选择项目目录');
  assert.match(state.switchTitle, /切换历史项目/);
  assert.match(state.switchTitle, /手动选择项目目录/);
});

test('after a workspace is chosen the folder button becomes available for that exact path', () => {
  const root = 'E:\\ai\\MattSkillsPanel';
  const state = directoryControlState(root);
  assert.equal(state.projectLabel, 'MattSkillsPanel');
  assert.equal(state.openAvailable, true);
  assert.equal(state.openTitle, `在文件资源管理器中打开项目目录：${root}`);
  assert.equal(state.openAriaLabel, '在文件资源管理器中打开项目目录：MattSkillsPanel');
  assert.equal(state.switchTitle, `切换历史项目（当前：${root}）`);
});

test('treats a blank path as no workspace instead of advertising a folder that cannot open', () => {
  for (const root of ['', '   ', null, undefined]) {
    assert.equal(directoryControlState(root).openAvailable, false, `openAvailable for ${JSON.stringify(root)}`);
  }
});
