import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { buildCodexPlugin, DEFAULT_CODEX_PLUGIN_OUTPUT_DIR, verifyCodexPluginDirectory } from './build-codex-plugin.mjs';

export const DEFAULT_CODEX_PLUGIN_TARGET = path.join(process.env.USERPROFILE || os.homedir(), '.codex', 'plugins', 'matt-panel');
const DEFAULT_MARKETPLACE = path.join(process.env.USERPROFILE || os.homedir(), '.agents', 'plugins', 'marketplace.json');
const DEFAULT_CONFIG = path.join(process.env.USERPROFILE || os.homedir(), '.codex', 'config.toml');

function parseTomlKey(value) {
  const parts = []; let current = ''; let quote = ''; let escape = false;
  for (const char of value.trim()) {
    if (quote) { current += char; if (escape) escape = false; else if (char === '\\' && quote === '"') escape = true; else if (char === quote) quote = ''; }
    else if (char === '"' || char === "'") { quote = char; current += char; }
    else if (char === '.') { if (!current.trim()) throw new Error('Invalid TOML dotted key.'); parts.push(unquote(current.trim())); current = ''; }
    else current += char;
  }
  if (quote) throw new Error('Invalid TOML quoted key.');
  if (current.trim()) parts.push(unquote(current.trim()));
  return parts;
}
function unquote(value) { return value.startsWith('"') || value.startsWith("'") ? value.slice(1, -1) : value; }
function uncomment(line) {
  let quote = ''; let escape = false;
  for (let i = 0; i < line.length; i += 1) { const c = line[i]; if (quote) { if (escape) escape = false; else if (c === '\\' && quote === '"') escape = true; else if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '#') return line.slice(0, i); }
  return line;
}
export async function checkGlobalMcpConflict(configFile = DEFAULT_CONFIG) {
  let text;
  try { text = await fs.readFile(configFile, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  let section = [];
  let matt = false; let enabled = true;
  for (const raw of text.split(/\r?\n/)) {
    const line = uncomment(raw).trim(); if (!line) continue;
    const header = line.match(/^\[\[?(.*?)\]\]?$/);
    if (header) { section = parseTomlKey(header[1]); matt = section[0] === 'mcp_servers' && section[1] === 'matt'; enabled = true; continue; }
    const assignment = line.match(/^((?:"(?:\\.|[^"])*"|'[^']*'|[^=])+?)\s*=\s*(.*)$/);
    if (!assignment) continue;
    const key = parseTomlKey(assignment[1]);
    if ((section.length === 0 && key[0] === 'mcp_servers' && key[1] === 'matt') || (section.length === 1 && section[0] === 'mcp_servers' && key[0] === 'matt')) matt = true;
    if (matt && key.at(-1) === 'enabled' && assignment[2].trim() === 'false') enabled = false;
    if (matt && assignment[2].trim().startsWith('{')) enabled = !/(?:^|[,\s])enabled\s*=\s*false(?:[,\s}]|$)/.test(assignment[2]);
    if (matt && enabled) throw new Error('Global mcp_servers.matt is active; disable it and retry.');
  }
}

function validateMarketplace(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.name !== 'string' || !value.name.trim() || !Array.isArray(value.plugins)) throw new Error('Marketplace must have a non-empty name and plugins array.');
  for (const plugin of value.plugins) if (!plugin || typeof plugin.name !== 'string' || !plugin.source || typeof plugin.source !== 'object') throw new Error('Every marketplace plugin must have a name and source object.');
}

async function loadMarketplace(file) {
  try { const value = JSON.parse(await fs.readFile(file, 'utf8')); validateMarketplace(value); return value; }
  catch (error) { if (error.code === 'ENOENT') return { name: 'matt-panel', plugins: [] }; if (error instanceof SyntaxError) throw new Error(`Cannot read marketplace JSON: ${error.message}`); throw error; }
}

async function registerMarketplace(configFile, profileDir, marketName) {
  let original = ''; try { original = await fs.readFile(configFile, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const safeName = JSON.stringify(marketName);
  const header = `[marketplaces.${safeName}]`;
  if (original.split(/\r?\n/).some((line) => line.trim() === header || line.trim() === `[marketplaces.${marketName}]`)) return false;
  const addition = `${original && !original.endsWith('\n') ? '\n' : ''}\n${header}\nsource_type = "local"\nsource = ${JSON.stringify(path.resolve(profileDir))}\n`;
  await fs.mkdir(path.dirname(configFile), { recursive: true });
  await fs.writeFile(configFile, `${original}${addition}`, 'utf8');
  return true;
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
  configFile = path.join(userProfileDir, '.codex', 'config.toml'),
  outDir = DEFAULT_CODEX_PLUGIN_OUTPUT_DIR,
  extensionSourceDir,
  pluginSourceDir,
  build = buildCodexPlugin,
  checkGlobalMcp = checkGlobalMcpConflict,
} = {}) {
  if (!userProfileDir) throw new Error('USERPROFILE must be set.');
  await checkGlobalMcp(configFile);
  const marketplace = await loadMarketplace(marketplaceFile);
  const marketName = marketplace.name;
  const entry = { name: 'matt-panel', source: { source: 'local', path: './.codex/plugins/matt-panel' }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Developer Tools' };
  const index = marketplace.plugins.findIndex((item) => item?.name === 'matt-panel');
  if (index < 0) marketplace.plugins.push(entry); else marketplace.plugins[index] = { ...marketplace.plugins[index], ...entry };
  const builtDir = await build({ outputDir: outDir, extensionSourceDir, pluginSourceDir });
  const verified = await verifyCodexPluginDirectory(builtDir);
  const stage = `${targetDir}.staging-${process.pid}`;
  const backup = `${targetDir}.backup-${process.pid}`;
  await fs.rm(stage, { recursive: true, force: true }); await mirror(builtDir, stage); await verifyCodexPluginDirectory(stage);
  let hadTarget = false;
  try { await fs.rename(targetDir, backup); hadTarget = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await fs.rename(stage, targetDir); } catch (error) { if (hadTarget) await fs.rename(backup, targetDir); throw error; }
  if (hadTarget) await fs.rm(backup, { recursive: true, force: true });
  const synced = await verifyCodexPluginDirectory(targetDir);

  await fs.mkdir(path.dirname(marketplaceFile), { recursive: true });
  const tempFile = `${marketplaceFile}.tmp-${process.pid}`;
  await fs.writeFile(tempFile, `${JSON.stringify(marketplace, null, 2)}\n`, 'utf8');
  await fs.rename(tempFile, marketplaceFile);
  const registered = await registerMarketplace(configFile, userProfileDir, marketName);
  return { targetDir, marketplaceFile, manifest: synced.manifest, homeDir, userProfileDir, sourceManifest: verified.manifest, registered };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const home = process.env.HOME;
    const profile = process.env.USERPROFILE;
    if (!profile) throw new Error('USERPROFILE is not set.');
    const result = await syncCodexPlugin({ homeDir: home, userProfileDir: profile });
    process.stdout.write(`Synced and verified Codex plugin ${result.manifest.name} to ${result.targetDir}. Search for Matt Panel in the plugin marketplace and install it manually. Sync success does not confirm host loading; fully restart Codex and verify the installed tools and skill.\n`);
  } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; }
}
