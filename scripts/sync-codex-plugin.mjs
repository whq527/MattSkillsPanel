import fs from 'node:fs/promises';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parse as parseToml } from 'smol-toml';
import { assignCodexPluginVersion } from './codex-plugin-version.mjs';
import { buildCodexPlugin, DEFAULT_CODEX_PLUGIN_OUTPUT_DIR, verifyCodexPluginDirectory } from './build-codex-plugin.mjs';

export const DEFAULT_CODEX_PLUGIN_TARGET = path.join(process.env.USERPROFILE || os.homedir(), '.codex', 'plugins', 'matt-panel');
const DEFAULT_MARKETPLACE = path.join(process.env.USERPROFILE || os.homedir(), '.agents', 'plugins', 'marketplace.json');
const configPath = (profileDir) => path.join(process.env.CODEX_HOME || path.join(profileDir, '.codex'), 'config.toml');
export async function checkGlobalMcpConflict(configFile = configPath(process.env.USERPROFILE || os.homedir())) {
  assertNoGlobalMcp(parseCodexConfig(await readOptionalText(configFile)));
}

function assertNoGlobalMcp(config) {
  if (config.mcp_servers?.matt && config.mcp_servers.matt.enabled !== false) {
    throw new Error('Global mcp_servers.matt is active; disable it and retry.');
  }
}

function validateMarketplace(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.name !== 'string' || !value.name.trim() || !Array.isArray(value.plugins)) throw new Error('Marketplace must have a non-empty name and plugins array.');
  for (const plugin of value.plugins) if (!plugin || typeof plugin.name !== 'string' || !plugin.source || typeof plugin.source !== 'object') throw new Error('Every marketplace plugin must have a name and source object.');
}

function readMarketplace(text) {
  if (!text) return { name: 'matt-panel', plugins: [] };
  let value;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error('Cannot read marketplace JSON: ' + error.message, { cause: error });
  }
  validateMarketplace(value);
  return value;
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
  assertNoGlobalMcp(config);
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
    return next;
  } catch (error) {
    const inline = insertInlineMarketplace(original, config, marketName, desiredSource);
    if (inline !== null) return inline;
    throw new Error('Cannot add the personal marketplace without changing existing Codex configuration.', { cause: error });
  }
}

function insertInlineMarketplace(original, config, marketName, source) {
  const expected = { source_type: 'local', source };
  for (const assignment of original.matchAll(/^[ \t]*(?:marketplaces|"marketplaces"|'marketplaces')[ \t]*=[ \t]*\{/gm)) {
    const start = assignment.index + assignment[0].length;
    // Accept an insertion only if TOML parsing proves all earlier entries kept their values.
    for (let end = original.indexOf('}', start); end !== -1; end = original.indexOf('}', end + 1)) {
      const before = original.slice(start, end).trimEnd();
      const separator = !before || before.endsWith(',') ? '' : ', ';
      const entry = JSON.stringify(marketName) + ' = { source_type = "local", source = ' + JSON.stringify(source) + ' }';
      const candidate = original.slice(0, end) + separator + entry + original.slice(end);
      try {
        const parsed = parseToml(candidate);
        if (!isDeepStrictEqual({ ...parsed.marketplaces?.[marketName] }, expected)) continue;
        delete parsed.marketplaces[marketName];
        if (isDeepStrictEqual(parsed, config)) return candidate;
      } catch {
        // This brace may belong to a nested table or a quoted value.
      }
    }
  }
  return null;
}

async function planRegistration(configFile, marketplaceFile, userProfileDir) {
  const [originalConfig, marketText] = await Promise.all([
    readOptionalText(configFile),
    readOptionalText(marketplaceFile),
  ]);
  const marketplace = readMarketplace(marketText);
  const nextConfig = prepareMarketplaceRegistration(originalConfig, userProfileDir, marketplace.name);
  const entry = {
    name: 'matt-panel',
    source: { source: 'local', path: './.codex/plugins/matt-panel' },
    policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
    category: 'Developer Tools',
  };
  const index = marketplace.plugins.findIndex((plugin) => plugin.name === entry.name);
  if (index < 0) marketplace.plugins.push(entry);
  else marketplace.plugins[index] = { ...marketplace.plugins[index], ...entry };
  return { originalConfig, nextConfig, marketText, marketplace };
}

async function writeTextAtomically(file, contents, expected) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = file + '.tmp-' + randomUUID();
  try {
    await fs.writeFile(temporary, contents, { encoding: 'utf8', flag: 'wx' });
    if (await readOptionalText(file) !== expected) {
      throw new Error('Configuration changed during sync: ' + file + '. Retry to merge the latest changes.');
    }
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
  if (!userProfileDir || !path.isAbsolute(userProfileDir)) throw new Error('USERPROFILE must be an absolute path.');
  await checkGlobalMcp(configFile);
  await planRegistration(configFile, marketplaceFile, userProfileDir);
  const builtDir = await build({ outputDir: outDir, extensionSourceDir, pluginSourceDir });
  const verified = await verifyCodexPluginDirectory(builtDir);
  const transactionId = randomUUID();
  const stage = `${targetDir}.staging-${transactionId}`;
  const backup = `${targetDir}.backup-${transactionId}`;
  let registration;
  try {
    await mirror(builtDir, stage);
    await assignCodexPluginVersion(stage, targetDir);
    await verifyCodexPluginDirectory(stage);
    registration = await planRegistration(configFile, marketplaceFile, userProfileDir);
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true });
    throw error;
  }
  let hadTarget = false;
  try { await fs.rename(targetDir, backup); hadTarget = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await fs.rename(stage, targetDir); } catch (error) { if (hadTarget) await fs.rename(backup, targetDir); throw error; }
  if (hadTarget) await fs.rm(backup, { recursive: true, force: true });
  const synced = await verifyCodexPluginDirectory(targetDir);

  const { originalConfig, nextConfig, marketText, marketplace } = registration;
  const registered = nextConfig !== originalConfig;
  try {
    if (registered) await writeTextAtomically(configFile, nextConfig, originalConfig);
    else if (await readOptionalText(configFile) !== originalConfig) throw new Error('Codex config changed during sync; retry.');
    const nextMarket = JSON.stringify(marketplace, null, 2) + '\n';
    if (nextMarket !== marketText) await writeTextAtomically(marketplaceFile, nextMarket, marketText);
  } catch (error) {
    throw new Error('Personal source is ready at ' + targetDir + ', but marketplace registration is incomplete: ' + error.message, { cause: error });
  }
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
