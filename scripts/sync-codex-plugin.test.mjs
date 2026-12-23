import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { syncCodexPlugin } from './sync-codex-plugin.mjs';
import { buildCodexPlugin } from './build-codex-plugin.mjs';

test('sync merges plugin and marketplace entry idempotently, preserving unrelated items', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'matt codex sync '));
  try {
    const home = path.join(root, 'home');
    const profile = path.join(root, 'profile');
    await fs.mkdir(path.join(profile, '.agents', 'plugins'), { recursive: true });
    await fs.mkdir(path.join(profile, '.codex'), { recursive: true });
    await fs.writeFile(path.join(profile, '.agents', 'plugins', 'marketplace.json'), JSON.stringify({ name: 'mine', plugins: [{ name: 'other', source: { source: 'local', path: './elsewhere' } }] }));
    await fs.writeFile(path.join(profile, '.codex', 'config.toml'), '# preserved\n');
    const outDir = path.join(root, 'built');
    let built = false;
    const build = async (options) => { if (!built) { built = true; return buildCodexPlugin(options); } return outDir; };
    const options = { homeDir: home, userProfileDir: profile, outDir, pluginSourceDir: path.resolve('codex-plugin'), extensionSourceDir: path.resolve('.github/extensions/matt-local-panel'), checkGlobalMcp: async () => {}, build };
    const result = await syncCodexPlugin(options);
    assert.equal(result.targetDir, path.join(profile, '.codex', 'plugins', 'matt-panel'));
    const marketplacePath = path.join(profile, '.agents', 'plugins', 'marketplace.json');
    const first = JSON.parse(await fs.readFile(marketplacePath, 'utf8'));
    assert.deepEqual(first.plugins.map(({ name }) => name), ['other', 'matt-panel']);
    assert.equal(first.plugins[1].source.path, './.codex/plugins/matt-panel');
    assert.equal((await fs.readFile(path.join(profile, '.codex', 'config.toml'), 'utf8')), '# preserved\n');
    await syncCodexPlugin(options);
    const second = JSON.parse(await fs.readFile(marketplacePath, 'utf8'));
    assert.equal(second.plugins.length, 2);
    assert.deepEqual(second.plugins[0], first.plugins[0]);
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
