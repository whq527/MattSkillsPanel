import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parse as parseToml } from 'smol-toml';
import { checkGlobalMcpConflict, createCodexCli, syncAndInstallCodexPlugin, syncCodexPlugin } from './sync-codex-plugin.mjs';
import { buildCodexPlugin } from './build-codex-plugin.mjs';

test('falls back when a Codex executable cannot spawn and reuses the working executable', async () => {
  const alias = 'path-entry/codex.exe';
  const desktop = 'desktop/codex.exe';
  const attempted = [];
  const cli = createCodexCli({}, {
    candidates: () => [alias, desktop],
    run: async (executable, args) => {
      attempted.push(executable);
      if (executable === alias) throw Object.assign(new Error('spawn EPERM'), { code: 'EPERM' });
      if (args.includes('add')) throw Object.assign(new Error('exited'), { code: 1, stderr: 'marketplace is invalid' });
      return { stdout: '{"installed":[]}' };
    },
  });
  assert.deepEqual(await cli('list', '-m', 'matt-panel'), { installed: [] });
  await assert.rejects(cli('add', 'matt-panel@matt-panel'), /marketplace is invalid/);
  assert.deepEqual(attempted, [alias, desktop, desktop]);
});

test('installs an unlisted local plugin, skips an unchanged verified cache, and installs upgrades', async (t) => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'matt automatic install '));
  t.after(() => fs.rm(profile, { recursive: true, force: true }));
  const codexHome = path.join(profile, 'codex home');
  const targetDir = path.join(profile, '.codex', 'plugins', 'matt-panel');
  const outDir = await buildCodexPlugin({ outputDir: path.join(profile, 'build') });
  const skill = path.join(outDir, 'skills', 'issue-operations', 'SKILL.md');
  const pluginId = 'matt-panel@matt-panel';
  const install = { attempts: 0, entry: undefined, fail: false };
  const codex = async (command, ...args) => {
    if (command === 'list') {
      assert.deepEqual(args, ['-m', 'matt-panel']);
      return { available: [], installed: install.entry ? [install.entry] : [] };
    }
    assert.equal(command, 'add');
    assert.deepEqual(args, [pluginId]);
    install.attempts++;
    if (install.fail) throw new Error('install unavailable');
    const { version } = JSON.parse(await fs.readFile(path.join(targetDir, 'plugin.json'), 'utf8'));
    const installedPath = path.join(codexHome, 'plugins', 'cache', 'matt-panel', 'matt-panel', version);
    await fs.cp(targetDir, installedPath, { recursive: true });
    install.entry = { pluginId, version, enabled: true };
    return { pluginId, version, installedPath };
  };
  const sync = () => syncAndInstallCodexPlugin({
    userProfileDir: profile, configFile: path.join(codexHome, 'config.toml'), build: async () => outDir, codex,
  });
  const first = await sync();
  assert.equal(first.hostLoaded, 'unverified');
  assert.equal(install.attempts, 1);
  assert.equal((await sync()).installedPath, first.installedPath);
  assert.equal(install.attempts, 1);

  await fs.appendFile(skill, '\nUpdated distribution.\n');
  install.fail = true;
  await assert.rejects(sync(), /Personal source synced .+Codex installation could not be verified: install unavailable/);
  install.fail = false;
  const upgraded = await sync();
  assert.equal(install.attempts, 3);
  assert.notEqual(upgraded.installedPath, first.installedPath);
  assert.match(await fs.readFile(path.join(upgraded.installedPath, 'skills', 'issue-operations', 'SKILL.md'), 'utf8'), /Updated distribution/);
});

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
    await fs.access(path.join(result.targetDir, 'dist', 'git-prompt-model.mjs'));
    await fs.access(path.join(result.targetDir, 'dist', 'commit-ticket-links.mjs'));
    await assert.rejects(() => fs.access(path.join(result.targetDir, 'dist', 'git-link-view-state.mjs')), { code: 'ENOENT' });
    assert.equal(
      await fs.readFile(path.join(result.targetDir, 'app.html'), 'utf8'),
      await fs.readFile(path.join(outDir, 'app.html'), 'utf8'),
      'synced Codex app.html should match the single-source build',
    );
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
    const unchanged = await syncCodexPlugin({ ...options, homeDir: undefined });
    assert.equal(unchanged.manifest.version, result.manifest.version);
    assert.equal(unchanged.hostLoaded, 'unverified');

    const cache = path.join(root, 'isolated install cache');
    await fs.cp(result.targetDir, cache, { recursive: true });
    await fs.appendFile(path.join(outDir, 'skills', 'issue-operations', 'SKILL.md'), '\nUpdated distribution.\n');
    const updated = await syncCodexPlugin(options);
    const [major, minor, patch] = result.manifest.version.split('.').map(Number);
    assert.equal(updated.manifest.version, [major, minor, patch + 1].join('.'));
    assert.equal((await syncCodexPlugin(options)).manifest.version, updated.manifest.version);

    for (const [location, version] of [[cache, result.manifest.version], [updated.targetDir, updated.manifest.version]]) {
      const messages = [
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} },
        { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'issue_list', arguments: { root } } },
      ];
      const running = spawnSync(process.execPath, [path.join(location, 'dist', 'mcp-server.mjs'), '--codex-plugin'], {
        cwd: location,
        input: `${messages.map((message) => JSON.stringify(message)).join('\n')}\n`,
        encoding: 'utf8',
        timeout: 10_000,
      });
      assert.equal(running.status, 0, running.stderr);
      const [initialized, listed] = running.stdout.trim().split('\n').map((line) => JSON.parse(line));
      assert.equal(initialized.result.serverInfo.version, version);
      assert.match(initialized.result.instructions, /expectedDigest/);
      assert.equal(JSON.parse(listed.result.content[0].text).data.pluginVersion, version);
    }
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

test('sync preserves additions made during the build and extends an inline marketplace table', async (t) => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'matt concurrent profile '));
  t.after(() => fs.rm(profile, { recursive: true, force: true }));
  const configFile = path.join(profile, 'config.toml');
  const marketplaceFile = path.join(profile, 'marketplace.json');
  const inline = 'marketplaces = { other = { source_type = "local", source = "elsewhere" } }\n';
  const other = { name: 'other-plugin', source: { source: 'local', path: './other' } };
  await fs.writeFile(configFile, inline);
  await fs.writeFile(marketplaceFile, '{"name":"mine","plugins":[]}');
  const synced = await syncCodexPlugin({
    userProfileDir: profile, configFile, marketplaceFile, outDir: path.join(profile, 'build'),
    build: async (options) => {
      const built = await buildCodexPlugin(options);
      await fs.appendFile(configFile, '# Added during build\n[ui]\ncolor = "blue"\n');
      await fs.writeFile(marketplaceFile, JSON.stringify({ name: 'mine', plugins: [other] }));
      return built;
    },
  });
  assert.equal(synced.registered, true);
  const contents = await fs.readFile(configFile, 'utf8');
  const parsed = parseToml(contents);
  assert.equal(parsed.marketplaces.other.source, 'elsewhere');
  assert.equal(parsed.marketplaces.mine.source, profile);
  assert.ok(contents.endsWith('# Added during build\n[ui]\ncolor = "blue"\n'));
  const market = JSON.parse(await fs.readFile(marketplaceFile, 'utf8'));
  assert.deepEqual(market.plugins[0], other);
  assert.equal(market.plugins[1].name, 'matt-panel');
});

test('a matt registration activated during build prevents publication', async (t) => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'matt late conflict profile '));
  t.after(() => fs.rm(profile, { recursive: true, force: true }));
  const configFile = path.join(profile, 'config.toml');
  const marketplaceFile = path.join(profile, 'marketplace.json');
  const targetDir = path.join(profile, 'personal source');
  const conflict = '[mcp_servers.matt]\ncommand = "node"\n';
  await assert.rejects(syncCodexPlugin({
    userProfileDir: profile, configFile, marketplaceFile, targetDir, outDir: path.join(profile, 'build'),
    build: async (options) => {
      const built = await buildCodexPlugin(options);
      await fs.writeFile(configFile, conflict);
      return built;
    },
  }), /disable it and retry/);
  assert.equal(await fs.readFile(configFile, 'utf8'), conflict);
  await assert.rejects(fs.stat(targetDir), { code: 'ENOENT' });
  await assert.rejects(fs.stat(marketplaceFile), { code: 'ENOENT' });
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
