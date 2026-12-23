import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { buildCodexPlugin, verifyCodexPluginDirectory } from '../../../../scripts/build-codex-plugin.mjs';

test('Codex package builds portably and its actual stdio server round-trips ticket tools', async (t) => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'matt codex ticket07 '));
  t.after(() => rm(base, { recursive: true, force: true }));
  const plugin = path.join(base, 'cache with spaces', 'matt-panel');
  await buildCodexPlugin({ outputDir: plugin });
  await verifyCodexPluginDirectory(plugin);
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
    assert.deepEqual(modelTools.map((tool) => tool.name).sort(), ['issue_create', 'issue_get', 'issue_list', 'issue_patch']);
    const resources = await request('resources/list');
    assert.equal(resources.result.resources[0].mimeType, 'text/html;profile=mcp-app');
    const html = await request('resources/read', { uri: resources.result.resources[0].uri });
    assert.match(html.result.contents[0].text, /copy|复制/i, 'the packaged UI includes its manual copy fallback');
    const appTools = listed.result.tools.filter((tool) => tool._meta?.ui?.visibility?.includes('app'));
    for (const name of ['panel_get_session', 'panel_get_ui_preferences', 'panel_list_skills']) assert.ok(appTools.some((tool) => tool.name === name));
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
