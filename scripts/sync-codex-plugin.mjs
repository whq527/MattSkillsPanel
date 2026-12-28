import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import { parse as parseToml } from 'smol-toml';
import { assignCodexPluginVersion, sameCodexDistribution } from './codex-plugin-version.mjs';
import { buildCodexPlugin, DEFAULT_CODEX_PLUGIN_OUTPUT_DIR, verifyCodexPluginDirectory } from './build-codex-plugin.mjs';

export const DEFAULT_CODEX_PLUGIN_TARGET = path.join(process.env.USERPROFILE || os.homedir(), '.codex', 'plugins', 'matt-panel');
const runFile = promisify(execFile);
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
  return { targetDir, marketplaceFile, marketplaceName: marketplace.name, manifest: synced.manifest, homeDir, userProfileDir, sourceManifest: verified.manifest, registered, hostLoaded: 'unverified' };
}

async function* codexCliCandidates(env, run) {
  const executable = process.platform === 'win32' ? 'codex.exe' : 'codex';
  const pathValue = Object.entries(env).find(([name]) => name.toUpperCase() === 'PATH')?.[1] ?? '';
  for (const directory of pathValue.split(path.delimiter)) {
    const entry = directory.trim().replace(/^"(.*)"$/, '$1');
    if (path.isAbsolute(entry)) {
      const candidate = path.join(entry, executable);
      if ((await fs.stat(candidate).catch(() => null))?.isFile()) yield candidate;
    }
  }
  if (process.platform !== 'win32') return;

  const localAppData = env.LOCALAPPDATA || path.join(env.USERPROFILE, 'AppData', 'Local');
  const bin = path.join(localAppData, 'OpenAI', 'Codex', 'bin');
  const versions = await fs.readdir(bin, { withFileTypes: true }).catch(() => []);
  const candidates = await Promise.all(versions.filter((entry) => entry.isDirectory()).map(async (entry) => {
    const file = path.join(bin, entry.name, executable);
    const stat = await fs.stat(file).catch(() => null);
    return stat?.isFile() ? { file, modified: stat.mtimeMs } : null;
  }));
  for (const candidate of candidates.filter(Boolean).sort((a, b) => b.modified - a.modified)) yield candidate.file;

  const powershell = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await run(powershell, [
    '-NoProfile', '-NonInteractive', '-Command',
    '(Get-AppxPackage OpenAI.Codex -ErrorAction Stop | Select-Object -First 1).InstallLocation',
  ], { env, windowsHide: true });
  if (path.isAbsolute(stdout.trim())) {
    const candidate = path.join(stdout.trim(), 'app', 'resources', executable);
    if ((await fs.stat(candidate).catch(() => null))?.isFile()) yield candidate;
  }
}

export function createCodexCli(env, { run = runFile, candidates = codexCliCandidates } = {}) {
  const launchErrors = new Set(['EACCES', 'EPERM', 'ENOENT', 'ENOEXEC']);
  let preferred;
  return async (...args) => {
    const command = ['plugin', ...args, '--json'];
    const attempted = new Set();
    const failures = [];
    async function* locations() {
      if (preferred) yield preferred;
      yield* candidates(env, run);
    }
    const locationsIterator = locations();
    for (;;) {
      let location;
      try {
        location = await locationsIterator.next();
      } catch (error) {
        failures.push(`desktop installation lookup: ${error.stderr?.trim() || error.message}`);
        break;
      }
      if (location.done) break;
      const executable = location.value;
      const key = process.platform === 'win32' ? executable.toLowerCase() : executable;
      if (attempted.has(key)) continue;
      attempted.add(key);
      try {
        const { stdout } = await run(executable, command, { env, windowsHide: true });
        preferred = executable;
        return JSON.parse(stdout);
      } catch (error) {
        if (launchErrors.has(error.code)) {
          failures.push(`${executable}: ${error.code}`);
          continue;
        }
        const detail = error.stderr?.trim() || error.message;
        throw new Error(`codex ${command.join(' ')} failed (${executable}): ${detail}`, { cause: error });
      }
    }
    const detail = failures.length ? ` Tried ${failures.join(' | ')}.` : '';
    throw new Error(`No usable Codex CLI found.${detail} Install Codex desktop or put a working Codex CLI on PATH, then retry.`);
  };
}

export async function syncAndInstallCodexPlugin({
  userProfileDir = process.env.USERPROFILE || os.homedir(),
  configFile = configPath(userProfileDir),
  codex,
  ...options
} = {}) {
  if (path.basename(configFile) !== 'config.toml') throw new Error('Codex requires a config.toml file.');
  const cli = codex ?? createCodexCli({ ...process.env, USERPROFILE: userProfileDir, CODEX_HOME: path.dirname(configFile) });
  const synced = await syncCodexPlugin({ ...options, userProfileDir, configFile });
  const { manifest, marketplaceName, targetDir } = synced;
  const pluginId = `${manifest.name}@${marketplaceName}`;
  const findInstalled = async () => {
    const { installed } = await cli('list', '-m', marketplaceName);
    return installed.find((entry) => entry.pluginId === pluginId && entry.enabled && entry.version === manifest.version);
  };
  const verifyCache = async (directory) => {
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) return false;
    const { manifest: cached } = await verifyCodexPluginDirectory(directory);
    return cached.version === manifest.version && await sameCodexDistribution(directory, targetDir);
  };
  try {
    // Codex lists installed local plugins, but can omit discoverable local plugins from available.
    const installed = await findInstalled();
    if (installed && /^[a-z0-9_-]+$/i.test(marketplaceName)) {
      const cache = path.join(path.dirname(configFile), 'plugins', 'cache', marketplaceName, manifest.name, manifest.version);
      if (await verifyCache(cache).catch(() => false)) return { ...synced, installedPath: cache };
    }
    await checkGlobalMcpConflict(configFile);
    const result = await cli('add', pluginId);
    if (result.pluginId !== pluginId || result.version !== manifest.version
      || !await verifyCache(result.installedPath) || !await findInstalled()) {
      throw new Error(`Codex did not report an enabled ${pluginId} at version ${manifest.version} with a matching cache.`);
    }
    return { ...synced, installedPath: result.installedPath };
  } catch (error) {
    throw new Error(`Personal source synced at ${targetDir}, but Codex installation could not be verified: ${error.message}`, { cause: error });
  }
}

function printSuccessBanner(title, details) {
  const border = '='.repeat(64);
  const lines = [
    '',
    border,
    `[OK] ${title}`,
    ...details.map((line) => `  ${line}`),
    border,
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const home = process.env.HOME;
    const profile = process.env.USERPROFILE;
    if (!profile) throw new Error('USERPROFILE is not set.');
    const result = await syncAndInstallCodexPlugin({ homeDir: home, userProfileDir: profile });
    const displayName = result.manifest.extensions?.['com.openai']?.interface?.displayName || 'Matt Panel';
    printSuccessBanner(`${displayName} 已安装/更新到 Codex（v${result.manifest.version}）`, [
      `插件位置：${result.installedPath}`,
      `个人市场：${result.targetDir}`,
      `市场清单：${result.marketplaceFile}`,
      '校验结果：个人市场与插件缓存逐文件一致，插件已启用。',
      '下一步：完全退出并重开 Codex；已打开的会话不会自动生效。',
    ]);
    process.stdout.write('OK: codex\n');
  } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; }
}
