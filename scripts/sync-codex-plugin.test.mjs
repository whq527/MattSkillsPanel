import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkGlobalMcpConflict, syncCodexPlugin } from './sync-codex-plugin.mjs';
import { buildCodexPlugin } from './build-codex-plugin.mjs';

test('sync merges plugin and marketplace entry idempotently, preserving unrelated items', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matt codex sync '));
  try {
    const home = path.join(root, 'home');
    const profile = path.join(root, 'profile');
    await fs.mkdir(path.join(profile, '.agents', 'plugins'), { recursive: true });
    await fs.mkdir(path.join(profile, '.codex'), { recursive: true });
    await fs.writeFile(path.join(profile, '.agents', 'plugins', 'marketplace.json'), JSON.stringify({ name: 'mine', plugins: [{ name: 'other', source: { source: 'local', path: './elsewhere' } }] }));
    const configFile = path.join(profile, '.codex', 'config.toml');
    const originalConfig = '# preserved byte for byte\n[ui]\ncolor = "blue"\n';
    await fs.writeFile(configFile, `${originalConfig}[marketplaces."mine"]\nsource_type = "local"\nsource = ${JSON.stringify(profile)}\n`);
    const withRegistration = await fs.readFile(configFile, 'utf8');
    await fs.writeFile(configFile, originalConfig);
    const outDir = path.join(root, 'built');
    let built = false;
    const build = async (options) => { if (!built) { built = true; return buildCodexPlugin(options); } return outDir; };
    const options = { homeDir: home, userProfileDir: profile, configFile, outDir, pluginSourceDir: path.resolve('codex-plugin'), extensionSourceDir: path.resolve('.github/extensions/matt-local-panel'), build };
    const result = await syncCodexPlugin(options);
    assert.equal(result.targetDir, path.join(profile, '.codex', 'plugins', 'matt-panel'));
    const marketplacePath = path.join(profile, '.agents', 'plugins', 'marketplace.json');
    const first = JSON.parse(await fs.readFile(marketplacePath, 'utf8'));
    assert.deepEqual(first.plugins.map(({ name }) => name), ['other', 'matt-panel']);
    assert.equal(first.plugins[1].source.path, './.codex/plugins/matt-panel');
    const registeredConfig = await fs.readFile(configFile, 'utf8');
    assert.ok(registeredConfig.startsWith(originalConfig));
    assert.match(registeredConfig, /\[marketplaces\."mine"\]/);
    assert.match(registeredConfig, /source_type = "local"/);
    assert.notEqual(registeredConfig, originalConfig);
    assert.equal(registeredConfig.trim().replace(/\n\n/g, '\n'), withRegistration.trim());
    await syncCodexPlugin(options);
    const second = JSON.parse(await fs.readFile(marketplacePath, 'utf8'));
    assert.equal(second.plugins.length, 2);
    assert.deepEqual(second.plugins[0], first.plugins[0]);
    assert.equal((await fs.readFile(configFile, 'utf8')), registeredConfig);
    await syncCodexPlugin({ ...options, homeDir: profile });
    await syncCodexPlugin({ ...options, homeDir: undefined });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('disabled quoted and dotted global matt keys do not block; active ones do', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matt config parse '));
  try {
    const file = path.join(root, 'config.toml');
    await fs.writeFile(file, '["mcp_servers"."matt"]\nenabled = false # off\n');
    await checkGlobalMcpConflict(file);
    await fs.writeFile(file, 'mcp_servers."matt".enabled = false\n');
    await checkGlobalMcpConflict(file);
    await fs.writeFile(file, '[mcp_servers.matt]\ncommand = "node"\nenabled = false\n');
    await checkGlobalMcpConflict(file);
    await fs.writeFile(file, 'mcp_servers = {\n  matt = { command = "node", enabled = true }\n}\n');
    await assert.rejects(checkGlobalMcpConflict(file), /disable it and retry/);
    await fs.writeFile(file, '[mcp_servers]\n"matt" = { enabled = true, command = "node" }\n');
    await assert.rejects(checkGlobalMcpConflict(file), /disable it and retry/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('same marketplace registration in another TOML style is preserved; wrong source blocks', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matt market config '));
  try {
    const profile = path.join(root, 'profile');
    const configFile = path.join(root, 'config.toml');
    await fs.writeFile(path.join(root, 'market.json'), '{"name":"mine","plugins":[]}');
    await fs.writeFile(configFile, `[  marketplaces . 'mine'  ]\nsource_type = "local"\nsource = ${JSON.stringify(profile)}\n`);
    await assert.rejects(syncCodexPlugin({ userProfileDir: profile, configFile, marketplaceFile: path.join(root, 'market.json'), build: async () => { throw new Error('build must not start'); } }), /build must not start/);
    await fs.writeFile(configFile, `[marketplaces.'mine']\nsource_type = "local"\nsource = ${JSON.stringify(path.join(root, 'wrong'))}\n`);
    await assert.rejects(syncCodexPlugin({ userProfileDir: profile, configFile, marketplaceFile: path.join(root, 'market.json'), build: async () => { throw new Error('build must not start'); } }), /different source/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('global matt conflict stops before build and writes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matt codex conflict '));
  try {
    let built = false;
    await assert.rejects(syncCodexPlugin({ homeDir: path.join(root, 'home'), userProfileDir: path.join(root, 'profile'), outDir: path.join(root, 'built'), build: async () => { built = true; }, checkGlobalMcp: async () => { throw new Error('Global mcp_servers.matt is active; disable it and retry.'); } }), /disable it and retry/);
    assert.equal(built, false);
    await assert.rejects(fs.stat(path.join(root, 'profile')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
