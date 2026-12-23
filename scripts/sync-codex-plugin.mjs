import fs from 'node:fs/promises';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parse as parseToml } from 'smol-toml';
import { assignCodexPluginVersion } from './codex-plugin-version.mjs';
import { buildCodexPlugin, DEFAULT_CODEX_PLUGIN_OUTPUT_DIR, verifyCodexPluginDirectory } from './build-codex-plugin.mjs';

export const DEFAULT_CODEX_PLUGIN_TARGET = path.join(process.env.USERPROFILE || os.homedir(), '.codex', 'plugins', 'matt-panel');
const DEFAULT_MARKETPLACE = path.join(process.env.USERPROFILE || os.homedir(), '.agents', 'plugins', 'marketplace.json');
const configPath = (profileDir) => path.join(process.env.CODEX_HOME || path.join(profileDir, '.codex'), 'config.toml');
export async function checkGlobalMcpConflict(configFile) {
  configFile ||= configPath(process.env.USERPROFILE || os.homedir());
  let text;
  try { text = await fs.readFile(configFile, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  let parsed; try { parsed = parseToml(text); } catch (error) { throw new Error(`Cannot parse Codex config TOML: ${error.message}`); }
  if (parsed.mcp_servers?.matt && parsed.mcp_servers.matt.enabled !== false) throw new Error('Global mcp_servers.matt is active; disable it and retry.');
}

function validateMarketplace(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.name !== 'string' || !value.name.trim() || !Array.isArray(value.plugins)) throw new Error('Marketplace must have a non-empty name and plugins array.');
  for (const plugin of value.plugins) if (!plugin || typeof plugin.name !== 'string' || !plugin.source || typeof plugin.source !== 'object') throw new Error('Every marketplace plugin must have a name and source object.');
}

async function loadMarketplace(file) {
  try { const value = JSON.parse(await fs.readFile(file, 'utf8')); validateMarketplace(value); return value; }
  catch (error) { if (error.code === 'ENOENT') return { name: 'matt-panel', plugins: [] }; if (error instanceof SyntaxError) throw new Error(`Cannot read marketplace JSON: ${error.message}`); throw error; }
}

async function readOptionalText(file) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return '';
  }
}

function parseCodexConfig(text) {
  try {
    return parseToml(text);
  } catch (error) {
    throw new Error('Cannot parse Codex config TOML: ' + error.message, { cause: error });
  }
}

function prepareMarketplaceRegistration(original, profileDir, marketName) {
  const config = parseCodexConfig(original);
  const desiredSource = path.resolve(profileDir);
  const existing = config.marketplaces?.[marketName];
  if (existing !== undefined) {
    if (existing.source_type === 'local' && typeof existing.source === 'string'
      && path.relative(desiredSource, existing.source) === '') return original;
    throw new Error('Marketplace ' + marketName + ' is already registered with a different source; resolve it in Codex config and retry.');
  }
  if (Object.values(config.marketplaces ?? {}).some((entry) =>
    entry?.source_type === 'local' && typeof entry.source === 'string'
    && path.relative(desiredSource, entry.source) === '')) return original;

  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const addition = [
    '',
    '[marketplaces.' + JSON.stringify(marketName) + ']',
    'source_type = "local"',
    'source = ' + JSON.stringify(desiredSource),
    '',
  ].join(eol);
  const next = original + (original && !original.endsWith('\n') ? eol : '') + addition;
  try {
    parseCodexConfig(next);
  } catch (error) {
    throw new Error('Cannot add the personal marketplace to the existing Codex config. Use a marketplaces table and retry.', { cause: error });
  }
  return next;
}

async function writeTextAtomically(file, contents) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = file + '.tmp-' + randomUUID();
  try {
    await fs.writeFile(temporary, contents, { encoding: 'utf8', flag: 'wx' });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

async function mirror(source, target) {
  await fs.mkdir(target, { recursive: true });
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name); const to = path.join(target, entry.name);
    if (entry.isDirectory()) await mirror(from, to);
    else if (entry.isFile()) await fs.copyFile(from, to);
  }
}

export async function syncCodexPlugin({
  homeDir = process.env.HOME,
  userProfileDir = process.env.USERPROFILE || os.homedir(),
  targetDir = path.join(userProfileDir, '.codex', 'plugins', 'matt-panel'),
  marketplaceFile = path.join(userProfileDir, '.agents', 'plugins', 'marketplace.json'),
  configFile = configPath(userProfileDir),
  outDir = DEFAULT_CODEX_PLUGIN_OUTPUT_DIR,
  extensionSourceDir,
  pluginSourceDir,
  build = buildCodexPlugin,
  checkGlobalMcp = checkGlobalMcpConflict,
} = {}) {
  if (!userProfileDir) throw new Error('USERPROFILE must be set.');
  await checkGlobalMcp(configFile);
  const marketplace = await loadMarketplace(marketplaceFile);
  const originalConfig = await readOptionalText(configFile);
  const nextConfig = prepareMarketplaceRegistration(originalConfig, userProfileDir, marketplace.name);
  const entry = { name: 'matt-panel', source: { source: 'local', path: './.codex/plugins/matt-panel' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Developer Tools' };
  const index = marketplace.plugins.findIndex((item) => item?.name === 'matt-panel');
  if (index < 0) marketplace.plugins.push(entry); else marketplace.plugins[index] = { ...marketplace.plugins[index], ...entry };
  const builtDir = await build({ outputDir: outDir, extensionSourceDir, pluginSourceDir });
  const verified = await verifyCodexPluginDirectory(builtDir);
  const transactionId = randomUUID();
  const stage = `${targetDir}.staging-${transactionId}`;
  const backup = `${targetDir}.backup-${transactionId}`;
  try {
    await mirror(builtDir, stage);
    await assignCodexPluginVersion(stage, targetDir);
    await verifyCodexPluginDirectory(stage);
    if (await readOptionalText(configFile) !== originalConfig) throw new Error('Codex config changed during sync; retry.');
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true });
    throw error;
  }
  let hadTarget = false;
  try { await fs.rename(targetDir, backup); hadTarget = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await fs.rename(stage, targetDir); } catch (error) { if (hadTarget) await fs.rename(backup, targetDir); throw error; }
  if (hadTarget) await fs.rm(backup, { recursive: true, force: true });
  const synced = await verifyCodexPluginDirectory(targetDir);

  const registered = nextConfig !== originalConfig;
  await writeTextAtomically(marketplaceFile, `${JSON.stringify(marketplace, null, 2)}\n`);
  if (registered) await writeTextAtomically(configFile, nextConfig);
  return { targetDir, marketplaceFile, manifest: synced.manifest, homeDir, userProfileDir, sourceManifest: verified.manifest, registered, hostLoaded: 'unverified' };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const home = process.env.HOME;
    const profile = process.env.USERPROFILE;
    if (!profile) throw new Error('USERPROFILE is not set.');
    const result = await syncCodexPlugin({ homeDir: home, userProfileDir: profile });
    process.stdout.write(`Verified personal source: Matt Panel ${result.manifest.version} at ${result.targetDir}.\n`);
    process.stdout.write('Codex host load: pending verification. For a first install, search for Matt Panel in the personal plugin marketplace. For an update, fully quit and reopen Codex. Verify the active MCP version, initialization instructions, issue-operations skill and installation cache.\n');
  } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; }
}
