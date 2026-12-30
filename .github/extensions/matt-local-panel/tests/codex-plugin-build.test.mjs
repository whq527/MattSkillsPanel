import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { buildCodexPlugin, verifyCodexPluginDirectory } from '../../../../scripts/build-codex-plugin.mjs';
import { buildSingleFileHtml, EXTENSION_SOURCE_DIR } from '../../../../scripts/build-mcp-app.mjs';

test('Codex package builds portably and its actual stdio server round-trips ticket tools', async (t) => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'matt codex ticket07 '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const plugin = path.join(base, 'cache with spaces', 'matt-panel');
  await buildCodexPlugin({ outputDir: plugin });
  await verifyCodexPluginDirectory(plugin);
  await access(path.join(plugin, 'dist', 'git-readonly.mjs'));
  for (const name of ['git-prompt-model.mjs', 'commit-ticket-links.mjs', 'prompt-templates.mjs']) {
    await access(path.join(plugin, 'dist', name));
  }
  await assert.rejects(
    () => access(path.join(plugin, 'dist', 'git-view-state.mjs')),
    { code: 'ENOENT' },
    'Codex 插件 dist/ 不得泄露纯前端模块 git-view-state.mjs',
  );
  await assert.rejects(
    () => access(path.join(plugin, 'dist', 'git-link-view-state.mjs')),
    { code: 'ENOENT' },
    'Codex 插件 dist/ 不得泄露纯前端模块 git-link-view-state.mjs',
  );
  assert.equal(
    await readFile(path.join(plugin, 'dist', 'prompt-templates.defaults.json'), 'utf8'),
    await readFile(path.join(EXTENSION_SOURCE_DIR, 'prompt-templates.defaults.json'), 'utf8'),
    'Codex 插件应逐字节打包当前默认提示词模板（含版本）',
  );
  const packagedDefaults = JSON.parse(await readFile(path.join(plugin, 'dist', 'prompt-templates.defaults.json'), 'utf8'));
  for (const templateId of ['git.review', 'git.summary', 'git.commit', 'git.reviewCommit']) {
    assert.ok(Object.hasOwn(packagedDefaults.templates, templateId), `默认模板应包含 ${templateId}`);
  }
  const { html: sourceAppHtml } = await buildSingleFileHtml({ outFile: null });
  assert.equal(
    await readFile(path.join(plugin, 'app.html'), 'utf8'),
    sourceAppHtml,
    'Codex app.html 应与单源码构建产物逐字一致',
  );
  const config = JSON.parse(await readFile(path.join(plugin, 'mcp.json'), 'utf8'));
  assert.deepEqual(config.mcpServers.matt.args, ['${PLUGIN_ROOT}/dist/mcp-server.mjs', '--codex-plugin', '--data-dir', '${PLUGIN_DATA}', '--app-html', '${PLUGIN_ROOT}/app.html']);
  const root = path.join(base, 'workspace with spaces');
  const data = path.join(base, 'plugin data with spaces');
  await mkdir(root, { recursive: true });
  const args = config.mcpServers.matt.args.map((arg) => arg.replace('${PLUGIN_ROOT}', plugin).replace('${PLUGIN_DATA}', data));
  const server = spawn(process.execPath, args, { cwd: plugin, stdio: ['pipe', 'pipe', 'pipe'] });
  const closed = new Promise((resolve) => server.once('close', resolve));
  const lines = [];
  let pending = '';
  server.stdout.setEncoding('utf8');
  server.stdout.on('data', (chunk) => { pending += chunk; const parts = pending.split('\n'); pending = parts.pop(); lines.push(...parts.filter(Boolean).map((line) => JSON.parse(line))); });
  let id = 1;
  const request = async (method, params = {}) => {
    const current = id++;
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: current, method, params })}\n`);
    for (let count = 0; count < 100; count += 1) {
      const response = lines.find((item) => item.id === current);
      if (response) return response;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Timed out waiting for ${method}`);
  };
  try {
    await request('initialize', { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html'] } } } });
    const incompatibleTools = await request('tools/list');
    assert.equal(incompatibleTools.result.tools.some((tool) => tool.name === 'panel_get_session'), false);
    const deniedResource = await request('resources/read', { uri: 'ui://matt-panel/app.html' });
    assert.equal(deniedResource.error?.code, -32601);
    const initialized = await request('initialize', { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } });
    assert.deepEqual(initialized.result.capabilities, { tools: {}, resources: {} });
    assert.match(initialized.result.instructions, /expectedDigest/);
    assert.match(initialized.result.instructions, /bodyDigest/);
    const listed = await request('tools/list');
    const modelTools = listed.result.tools.filter((tool) => !tool._meta?.ui?.visibility || tool._meta.ui.visibility.includes('model'));
    assert.deepEqual(modelTools.map((tool) => tool.name).sort(), ['issue_context', 'issue_create', 'issue_create_many', 'issue_get', 'issue_get_many', 'issue_list', 'issue_patch', 'issue_patch_many', 'todo_create', 'todo_get', 'todo_list', 'todo_patch']);
    assert.ok(modelTools.find(({ name }) => name === 'issue_list').inputSchema.properties.compact);
    assert.equal(modelTools.find(({ name }) => name === 'issue_get_many').annotations.readOnlyHint, true);
    assert.match(initialized.result.instructions, /issue_get_many/);
    const skill = await readFile(path.join(plugin, 'skills', 'issue-operations', 'SKILL.md'), 'utf8');
    for (const guidance of [initialized.result.instructions, skill]) {
      for (const tool of ['todo_list', 'todo_get', 'todo_create', 'todo_patch']) {
        assert.ok(guidance.includes(tool), tool);
      }
      assert.match(guidance, /confirmed,? absolute workspace .?root/i);
      assert.match(guidance, /future wish.*suggestion.*inferred ideas/i);
      assert.match(guidance, /never routinely scan for implementation, debugging or commits/i);
      assert.match(guidance, /all statuses.*one version.*user chooses/i);
      assert.match(guidance, /title.*summary digest.*ID.*original title/i);
      assert.match(guidance, /complete notes.*same version.*todo_get.*ref/i);
      assert.match(guidance, /explicit permission.*clear notes.*unlink.*existing/i);
      assert.match(guidance, /deletion.*panel only/i);
      assert.match(guidance, /independently verify.*tickets.*only.*cover/i);
      assert.match(guidance, /independent readback.*conflict.*reread.*pre-write baseline.*pause/i);
    }
    const resources = await request('resources/list');
    assert.equal(resources.result.resources[0].mimeType, 'text/html;profile=mcp-app');
    const html = await request('resources/read', { uri: resources.result.resources[0].uri });
    const appHtmlText = html.result.contents[0].text;
    assert.match(appHtmlText, /copy|复制/i, 'the packaged UI includes its manual copy fallback');
    assert.match(appHtmlText, /forced-colors:\s*active/, 'Codex app.html preserves forced-colors rules');
    assert.match(appHtmlText, /prefers-reduced-motion:\s*reduce/, 'Codex app.html preserves reduced-motion rules');
    assert.match(appHtmlText, /max-width:\s*800px/, 'Codex app.html preserves narrow-mode breakpoint');
    assert.match(appHtmlText, /gx-rowacts/, 'Codex app.html bundles narrow-mode selected-row actions');
    assert.match(appHtmlText, /窄栏仅展示未提交文件清单/, 'Codex app.html bundles git-view-state.mjs narrow hint');
    for (const marker of ['提交已暂存', '审查此文件', '总结此文件', '复制审查提示词', '提交关联票据', '票据关联提交', '关联票据浏览', '关联提交浏览']) {
      assert.ok(appHtmlText.includes(marker), `Codex app.html must bundle Git prompt/link feature text: ${marker}`);
    }
    assert.doesNotMatch(appHtmlText, /panel_git_open_file/, 'Codex app.html must not reference panel_git_open_file');
    const appTools = listed.result.tools.filter((tool) => tool._meta?.ui?.visibility?.includes('app'));
    for (const name of [
      'panel_get_session',
      'panel_get_ui_preferences',
      'panel_list_skills',
      'panel_git_status',
      'panel_git_diff',
      'panel_git_commits',
      'panel_git_commit',
      'panel_git_commit_diff',
    ]) {
      const matched = appTools.find((tool) => tool.name === name);
      assert.ok(matched, `Codex plugin must register app-only tool ${name}`);
      assert.deepEqual(matched._meta?.ui?.visibility, ['app']);
    }
    assert.equal(
      listed.result.tools.some((tool) => tool.name === 'panel_git_open_file'),
      false,
      'Codex plugin must not expose panel_git_open_file',
    );
    const appSession = await request('tools/call', { name: 'panel_get_session', arguments: { instanceId: 'artifact-ui' } });
    const sessionData = appSession.result.structuredContent;
    assert.equal(sessionData.hostMode, 'codex-plugin');
    assert.equal(sessionData.needsWorkspaceSelection, true);
    const preferences = await request('tools/call', { name: 'panel_get_ui_preferences', arguments: { instanceId: 'artifact-ui' } });
    assert.equal(preferences.result.isError, false, preferences.result.content?.[0]?.text);
    const skills = await request('tools/call', { name: 'panel_list_skills', arguments: { instanceId: 'artifact-ui' } });
    assert.equal(skills.result.isError, false, skills.result.content?.[0]?.text);
    for (const pathLike of ['C:workspace', 'C:', '\\workspace']) {
      const opened = await request('tools/call', { name: 'open_panel', arguments: { root: pathLike } });
      assert.equal(opened.result.isError, true);
      const initializedRoot = await request('tools/call', { name: 'panel_get_session', arguments: { instanceId: `bad-${pathLike}`, root: pathLike } });
      assert.equal(initializedRoot.result.isError, true);
      const selectedRoot = await request('tools/call', { name: 'panel_select_root', arguments: { instanceId: 'artifact-ui', root: pathLike } });
      assert.equal(selectedRoot.result.isError, true);
    }
    for (const tool of modelTools) assert.ok(tool.inputSchema.required.includes('root'));
    for (const args of [{}, { root: '.' }, { root: '\\workspace' }]) {
      const denied = await request('tools/call', { name: 'issue_list', arguments: args });
      assert.equal(denied.result.isError, true);
      assert.match(denied.result.content[0].text, /root/);
    }
    const create = await request('tools/call', { name: 'issue_create', arguments: { root, feature: 'smoke', kind: 'ticket', ticketType: 'task', title: 'Codex package smoke', body: 'Initial body' } });
    const receipt = JSON.parse(create.result.content[0].text);
    assert.equal(receipt.status, 'saved');
    const get = await request('tools/call', { name: 'issue_get', arguments: { root, feature: 'smoke', kind: 'ticket', number: 1 } });
    const issue = JSON.parse(get.result.content[0].text);
    assert.equal(issue.status, 'saved');
    const batch = await request('tools/call', { name: 'issue_get_many', arguments: { root, items: [{ feature: 'smoke', kind: 'ticket', number: 1 }] } });
    assert.equal(JSON.parse(batch.result.content[0].text).data.items[0].markdown, issue.data.markdown);
    const patch = await request('tools/call', { name: 'issue_patch', arguments: { root, feature: 'smoke', kind: 'ticket', number: 1, expectedDigest: issue.data.digest, bodyDigest: issue.data.digest, body: 'Verified body' } });
    assert.equal(JSON.parse(patch.result.content[0].text).status, 'saved', patch.result.content[0].text);
    const stale = await request('tools/call', { name: 'issue_patch', arguments: { root, feature: 'smoke', kind: 'ticket', number: 1, expectedDigest: issue.data.digest, bodyDigest: issue.data.digest, body: 'Overwritten body' } });
    assert.equal(stale.result.isError, true);
    const readback = await request('tools/call', { name: 'issue_get', arguments: { root, feature: 'smoke', kind: 'ticket', number: 1 } });
    assert.match(JSON.stringify(JSON.parse(readback.result.content[0].text)), /Verified body/);
    const enumeration = await request('tools/call', { name: 'issue_list', arguments: { root, feature: 'smoke' } });
    assert.equal(JSON.parse(enumeration.result.content[0].text).status, 'saved');
  } finally {
    server.stdin.end();
    await closed;
  }
});
