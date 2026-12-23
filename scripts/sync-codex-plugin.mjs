import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { buildCodexPlugin, DEFAULT_CODEX_PLUGIN_OUTPUT_DIR, verifyCodexPluginDirectory } from './build-codex-plugin.mjs';

export const DEFAULT_CODEX_PLUGIN_TARGET = path.join(process.env.USERPROFILE || os.homedir(), '.codex', 'plugins', 'matt-panel');
const DEFAULT_MARKETPLACE = path.join(process.env.USERPROFILE || os.homedir(), '.agents', 'plugins', 'marketplace.json');
const DEFAULT_CONFIG = path.join(process.env.USERPROFILE || os.homedir(), '.codex', 'config.toml');

export async function checkGlobalMcpConflict(configFile = DEFAULT_CONFIG) {
  let text;
  try { text = await fs.readFile(configFile, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  let section = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    const header = line.match(/^\[\[?([^\]]+)\]\]?$/);
    if (header) { section = header[1].trim(); if (/^mcp_servers\.matt(?:\.|$)/.test(section)) throw new Error('Global mcp_servers.matt is active; disable it and retry.'); continue; }
    if (section === 'mcp_servers' && /^['"]?matt['"]?\s*=/.test(line)) throw new Error('Global mcp_servers.matt is active; disable it and retry.');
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
  homeDir = process.env.HOME || os.homedir(),
  userProfileDir = process.env.USERPROFILE || os.homedir(),
  targetDir = path.join(userProfileDir, '.codex', 'plugins', 'matt-panel'),
  marketplaceFile = path.join(userProfileDir, '.agents', 'plugins', 'marketplace.json'),
  configFile = path.join(userProfileDir, '.codex', 'config.toml'),
  outDir = DEFAULT_CODEX_PLUGIN_OUTPUT_DIR,
  extensionSourceDir,
  pluginSourceDir,
  build = buildCodexPlugin,
  checkGlobalMcp = checkGlobalMcpConflict,
} = {}) {
  if (!homeDir || !userProfileDir) throw new Error('HOME and USERPROFILE must both be set.');
  if (path.resolve(homeDir) === path.resolve(userProfileDir)) throw new Error('HOME and USERPROFILE must be different for isolated Windows Codex sync.');
  await checkGlobalMcp(configFile);
  const builtDir = await build({ outputDir: outDir, extensionSourceDir, pluginSourceDir });
  const verified = await verifyCodexPluginDirectory(builtDir);
  await fs.mkdir(path.dirname(targetDir), { recursive: true });
  await mirror(builtDir, targetDir);
  const synced = await verifyCodexPluginDirectory(targetDir);

  await fs.mkdir(path.dirname(marketplaceFile), { recursive: true });
  let marketplace;
  try { marketplace = JSON.parse(await fs.readFile(marketplaceFile, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') marketplace = { name: 'matt-panel', plugins: [] }; else throw new Error(`Cannot read marketplace JSON: ${error.message}`); }
  if (!Array.isArray(marketplace.plugins)) throw new Error('Marketplace must contain a plugins array.');
  const entry = { name: 'matt-panel', source: { source: 'local', path: './.codex/plugins/matt-panel' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Developer Tools' };
  const index = marketplace.plugins.findIndex((item) => item?.name === 'matt-panel');
  if (index < 0) marketplace.plugins.push(entry); else marketplace.plugins[index] = { ...marketplace.plugins[index], ...entry };
  const tempFile = `${marketplaceFile}.tmp-${process.pid}`;
  await fs.writeFile(tempFile, `${JSON.stringify(marketplace, null, 2)}\n`, 'utf8');
  await fs.rename(tempFile, marketplaceFile);
  return { targetDir, marketplaceFile, manifest: synced.manifest, homeDir, userProfileDir, sourceManifest: verified.manifest };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const home = process.env.HOME;
    const profile = process.env.USERPROFILE;
    if (!home || !profile) throw new Error('Set both HOME and USERPROFILE before syncing.');
    if (path.resolve(home) === path.resolve(profile)) throw new Error('HOME and USERPROFILE resolve to the same path; refusing ambiguous Windows sync.');
    const result = await syncCodexPlugin({ homeDir: home, userProfileDir: profile });
    process.stdout.write(`Synced and verified Codex plugin ${result.manifest.name} to ${result.targetDir}. Search for Matt Panel in the plugin marketplace and install it manually. Sync success does not confirm host loading; fully restart Codex and verify the installed tools and skill.\n`);
  } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; }
}
