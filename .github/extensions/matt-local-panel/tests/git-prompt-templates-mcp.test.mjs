import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMcpSession } from '../mcp-server.mjs';
import { PROMPT_CONFIGURATION_FILENAME } from '../prompt-templates.mjs';

async function createTempDir(t, prefix) {
  const directory = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

function createSession(t, { root, dataDirectory }) {
  const session = createMcpSession({
    root,
    dataDirectory,
    enableUi: true,
    env: {},
  });
  t.after(() => session.dispose());
  let rpcId = 1;
  const callTool = async (name, args = {}) => {
    const response = await session.dispatchMessage({
      jsonrpc: '2.0',
      id: rpcId++,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    assert.equal(response.error, undefined, `${name} must not return a JSON-RPC error`);
    return response.result;
  };
  const callOk = async (name, args = {}) => {
    const result = await callTool(name, args);
    assert.equal(result.isError, false, `${name} failed: ${JSON.stringify(result.structuredContent)}`);
    return result.structuredContent;
  };
  return { session, callTool, callOk };
}

test('MCP exposes the four Git templates and previews their complete appended context without writing a config file', async (t) => {
  const dataDirectory = await createTempDir(t, 'matt-git-mcp-data-');
  const workspaceDirectory = await createTempDir(t, 'matt-git-mcp-workspace-');
  const { callOk } = createSession(t, { root: workspaceDirectory, dataDirectory });
  const configPath = path.join(dataDirectory, PROMPT_CONFIGURATION_FILENAME);
  const workspaceConfigPath = path.join(workspaceDirectory, PROMPT_CONFIGURATION_FILENAME);

  const catalog = await callOk('panel_get_prompt_templates');
  assert.equal(catalog.templateSetVersion, 16);
  assert.equal(catalog.filePath, path.resolve(configPath));
  const templates = new Map(catalog.items.map((item) => [item.id, item]));
  for (const [id, label, text] of [
    ['git.review', '审查当前改动', '请审查下面的改动，按严重程度列出有依据的问题、影响及文件位置。没有发现问题时说明剩余风险。'],
    ['git.summary', '总结当前改动', '请按目的总结下面的改动，列出用户可见的变化、涉及的模块和待确认事项。'],
    ['git.commit', '提交', '请提交下面范围内的改动。如果包含多个独立主题，可以分成多批提交。'],
    ['git.reviewCommit', '审查指定提交', '请审查下面指定提交在项目内的全部变更，按严重程度列出问题、证据和文件位置。不要混入工作区改动。'],
  ]) {
    assert.deepEqual(templates.get(id), { id, label, group: 'Git 动作', text });
    assert.doesNotMatch(text, /\{\{shared:|\bskill\b/i);
  }
  await assert.rejects(readFile(configPath), { code: 'ENOENT' });
  await assert.rejects(readFile(workspaceConfigPath), { code: 'ENOENT' });

  const sampleLines = [
    '当前项目（票据归属）：C:/example/project',
    '观测工作树：D:/worktrees/example',
    '执行目录：D:/worktrees/example',
  ];
  const previews = [
    {
      id: 'git.review',
      draft: 'MCP 审查任务。',
      text: [
        'MCP 审查任务。',
        '',
        ...sampleLines,
        '范围：仅限下列文件的合并冲突部分',
        '相对路径：src/conflict.js',
        '原路径：src/legacy/conflict.js',
        '存在合并冲突，请重点关注冲突内容。',
        '执行时只读取上述范围的实际内容。若目标失效或范围为空，请说明并停止，不得扩大范围。只读，不修改文件、不提交、不推送、不建票。',
      ].join('\n'),
    },
    {
      id: 'git.summary',
      draft: 'MCP 总结任务。',
      text: [
        'MCP 总结任务。',
        '',
        ...sampleLines,
        '范围：全部未提交改动（含已暂存、未暂存、未跟踪和合并冲突）',
        '存在合并冲突，请重点关注冲突内容。',
        '执行时只读取上述范围的实际内容。若目标失效或范围为空，请说明并停止，不得扩大范围。只读，不修改文件、不提交、不推送、不建票。',
      ].join('\n'),
    },
    {
      id: 'git.commit',
      draft: 'MCP 提交任务。',
      text: [
        'MCP 提交任务。',
        '',
        ...sampleLines,
        '范围：全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）',
        '执行时只处理上述范围内的改动。若目标失效或范围为空，请说明并停止，不得扩大范围。不推送、不改动范围外内容、不建票。',
      ].join('\n'),
    },
    {
      id: 'git.reviewCommit',
      draft: 'MCP 提交审查任务。',
      text: [
        'MCP 提交审查任务。',
        '',
        ...sampleLines,
        '范围：仅限指定提交在本目录内的全部变更（排除工作区改动和其他提交）',
        '完整 SHA：0123456789abcdef0123456789abcdef01234567',
        '执行时只读取上述范围的实际内容。若目标失效或范围为空，请说明并停止，不得扩大范围。只读，不修改文件、不提交、不推送、不建票。',
      ].join('\n'),
    },
  ];
  for (const preview of previews) {
    const result = await callOk('panel_preview_prompt_template', { id: preview.id, text: preview.draft });
    assert.equal(result.text, preview.text, preview.id);
  }
  await assert.rejects(readFile(configPath), { code: 'ENOENT' });
  await assert.rejects(readFile(workspaceConfigPath), { code: 'ENOENT' });
});

test('MCP rejects invalid Git templates and persists valid overrides under the panel data directory across reload', async (t) => {
  const dataDirectory = await createTempDir(t, 'matt-git-mcp-save-data-');
  const workspaceDirectory = await createTempDir(t, 'matt-git-mcp-save-workspace-');
  const configPath = path.join(dataDirectory, PROMPT_CONFIGURATION_FILENAME);
  const workspaceConfigPath = path.join(workspaceDirectory, PROMPT_CONFIGURATION_FILENAME);
  const first = createSession(t, { root: workspaceDirectory, dataDirectory });

  for (const [invalid, pattern] of [
    [{ id: 'git.review', text: '' }, /提示词正文不能为空/],
    [{ id: 'git.commit', text: '提交。\n{repo}' }, /当前提示词入口无法提供.*\{repo\}/],
    [{ id: 'git.unknown', text: '任务。' }, /未知提示词模板：git\.unknown/],
  ]) {
    for (const name of ['panel_preview_prompt_template', 'panel_save_prompt_template']) {
      const result = await first.callTool(name, invalid);
      assert.equal(result.isError, true, `${name} should reject ${invalid.id}`);
      assert.equal(result.structuredContent.status, 400);
      assert.match(result.structuredContent.error, pattern);
    }
  }
  await assert.rejects(readFile(configPath), { code: 'ENOENT' });

  const sharedDraft = 'MCP 共享原则。';
  const sharedSaved = await first.callOk('panel_save_prompt_template', {
    id: 'shared.firstPrinciples',
    text: sharedDraft,
  });
  assert.equal(sharedSaved.config.overrides['shared.firstPrinciples'], sharedDraft);

  const commitDraft = '保存后的 MCP 提交任务。\n{{shared:firstPrinciples}}';
  const saved = await first.callOk('panel_save_prompt_template', { id: 'git.commit', text: commitDraft });
  assert.equal(saved.config.overrides['git.commit'], commitDraft);
  assert.equal(saved.config.overrides['shared.firstPrinciples'], sharedDraft);
  const savedFile = JSON.parse(await readFile(configPath, 'utf8'));
  assert.equal(savedFile.templateSetVersion, 16);
  assert.equal(savedFile.overrides['git.commit'], commitDraft);
  assert.equal(savedFile.overrides['shared.firstPrinciples'], sharedDraft);
  await assert.rejects(readFile(workspaceConfigPath), { code: 'ENOENT' });

  const beforeRejected = await readFile(configPath, 'utf8');
  const rejectedSave = await first.callTool('panel_save_prompt_template', {
    id: 'git.reviewCommit',
    text: '未知占位符 {missing}',
  });
  assert.equal(rejectedSave.isError, true);
  assert.equal(rejectedSave.structuredContent.status, 400);
  assert.match(rejectedSave.structuredContent.error, /未知占位符.*missing/);
  assert.equal(await readFile(configPath, 'utf8'), beforeRejected);

  await first.session.dispose();
  const reloaded = createSession(t, { root: workspaceDirectory, dataDirectory });
  const config = await reloaded.callOk('panel_get_prompt_template_config');
  assert.equal(config.config.overrides['git.commit'], commitDraft);
  assert.equal(config.config.overrides['shared.firstPrinciples'], sharedDraft);
  const catalog = await reloaded.callOk('panel_get_prompt_templates');
  assert.equal(catalog.items.find(({ id }) => id === 'git.commit').text, commitDraft);
  const preview = await reloaded.callOk('panel_preview_prompt_template', {
    id: 'git.commit',
    text: commitDraft,
  });
  assert.equal(preview.text, [
    '保存后的 MCP 提交任务。',
    'MCP 共享原则。',
    '',
    '当前项目（票据归属）：C:/example/project',
    '观测工作树：D:/worktrees/example',
    '执行目录：D:/worktrees/example',
    '范围：全部未提交改动（含已暂存、未暂存和未跟踪，不含未解决冲突）',
    '执行时只处理上述范围内的改动。若目标失效或范围为空，请说明并停止，不得扩大范围。不推送、不改动范围外内容、不建票。',
  ].join('\n'));
  await assert.rejects(readFile(workspaceConfigPath), { code: 'ENOENT' });
});
