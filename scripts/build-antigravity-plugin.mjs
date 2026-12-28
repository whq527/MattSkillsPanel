import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  EXTENSION_SOURCE_DIR,
  MAX_APP_HTML_BYTES,
  REPO_ROOT,
  assertSelfContainedAppHtml,
  buildSingleFileHtml,
} from './build-mcp-app.mjs';

export { EXTENSION_SOURCE_DIR, MAX_APP_HTML_BYTES, REPO_ROOT };

export const DEFAULT_PLUGIN_SOURCE_DIR = path.join(REPO_ROOT, 'antigravity-plugin');
export const DEFAULT_PLUGIN_OUTPUT_DIR = path.join(REPO_ROOT, 'dist', 'antigravity-plugin');

const ALLOWED_PLUGIN_MANIFEST_KEYS = new Set([
  'name',
  'displayName',
  'version',
  'description',
  'logo',
  'suggestedPrompts',
  'author',
  'homepage',
  'repository',
  'disabled',
]);

const ALLOWED_LOGO_EXTENSIONS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp']);
const PLUGIN_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const EXPECTED_SKILL_COUNT = 27;
const SKILL_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SKILL_INVOCATION_VALUES = new Set(['manual', 'auto']);
const STATIC_IMPORT_SPECIFIER_RE = /(?:^|[\s;])(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm;

export const FORBIDDEN_PLUGIN_FILES = Object.freeze([
  'extension.json',
  'extension.mjs',
  'launch-server.cmd',
  'launch-server.mjs',
  'server.mjs',
  'http-entry.mjs',
  'http-host-adapter.mjs',
  'mcp-app-entry.mjs',
  'mcp-app-host-adapter.mjs',
  'panel-host.mjs',
  'module-preflight.mjs',
  'git-view-state.mjs',
  'git-link-view-state.mjs',
  'client.js',
  'index.html',
  'styles.css',
  'SKILL.md',
]);

const FORBIDDEN_FILE_SET = new Set(FORBIDDEN_PLUGIN_FILES);

const PLUGIN_STATIC_FILES = Object.freeze([
  'plugin.json',
  'mcp_config.json',
  'README.md',
  path.join('assets', 'logo.svg'),
  path.join('rules', 'AGENTS.md'),
]);

export function isWithin(parentDir, targetPath) {
  const relative = path.relative(path.resolve(parentDir), path.resolve(targetPath));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function isPlainRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizePosix(relativePath) {
  return relativePath.split(path.sep).join('/');
}

async function listRelativeFiles(rootDir, currentDir = rootDir, entries = []) {
  const items = await fs.readdir(currentDir, { withFileTypes: true });
  for (const item of items) {
    const fullPath = path.join(currentDir, item.name);
    const relativePath = path.relative(rootDir, fullPath);
    if (item.isDirectory()) {
      entries.push({ path: relativePath, posixPath: normalizePosix(relativePath), type: 'dir', name: item.name });
      await listRelativeFiles(rootDir, fullPath, entries);
    } else if (item.isFile()) {
      entries.push({ path: relativePath, posixPath: normalizePosix(relativePath), type: 'file', name: item.name });
    } else {
      entries.push({ path: relativePath, posixPath: normalizePosix(relativePath), type: 'other', name: item.name });
    }
  }
  return entries;
}

export async function collectRuntimeModules(extensionSourceDir = EXTENSION_SOURCE_DIR, entryFile = 'mcp-server.mjs') {
  const resolvedRoot = path.resolve(extensionSourceDir);
  const visited = new Set();

  async function walk(relativeFile) {
    const normalized = normalizePosix(relativeFile);
    if (visited.has(normalized)) return;

    const baseName = path.posix.basename(normalized);
    if (FORBIDDEN_FILE_SET.has(baseName)) {
      throw new Error(`运行时模块依赖了禁止打入 Antigravity 插件的文件：${normalized}`);
    }

    const absolutePath = path.resolve(resolvedRoot, normalized);
    if (!isWithin(resolvedRoot, absolutePath)) {
      throw new Error(`运行时模块越出扩展源码目录：${normalized}`);
    }

    const source = await fs.readFile(absolutePath, 'utf8');
    visited.add(normalized);

    STATIC_IMPORT_SPECIFIER_RE.lastIndex = 0;
    let match;
    while ((match = STATIC_IMPORT_SPECIFIER_RE.exec(source)) !== null) {
      const specifier = match[1];
      if (specifier.startsWith('node:')) continue;
      if (!specifier.startsWith('./')) {
        throw new Error(`纯 Node 运行时模块 ${normalized} 包含非内置/外部依赖导入：${specifier}`);
      }
      const nextRelative = path.posix.normalize(path.posix.join(path.posix.dirname(normalized), specifier));
      if (nextRelative.startsWith('../') || nextRelative === '..') {
        throw new Error(`运行时模块 ${normalized} 越出源码根目录导入：${specifier}`);
      }
      await walk(nextRelative);
    }
  }

  await walk(entryFile);
  return [...visited].sort();
}

function assertSquareSvg(svgText, logoPath) {
  const svgTagMatch = /<svg\b[^>]*>/i.exec(svgText);
  if (!svgTagMatch) {
    throw new Error(`插件图标 ${logoPath} 缺少有效的 <svg> 根元素。`);
  }
  const svgTag = svgTagMatch[0];
  const viewBoxMatch = /\bviewBox\s*=\s*["']\s*([+-]?\d*\.?\d+)[,\s]+([+-]?\d*\.?\d+)[,\s]+([+-]?\d*\.?\d+)[,\s]+([+-]?\d*\.?\d+)\s*["']/i.exec(svgTag);
  if (!viewBoxMatch) {
    throw new Error(`插件 SVG 图标 ${logoPath} 必须声明 1:1 viewBox。`);
  }
  const width = Number(viewBoxMatch[3]);
  const height = Number(viewBoxMatch[4]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || width !== height) {
    throw new Error(`插件 SVG 图标 ${logoPath} 的 viewBox 不是 1:1 正方形（${width}x${height}）。`);
  }
}

export async function verifyBuiltPluginDirectory(pluginDir) {
  const resolvedRoot = path.resolve(pluginDir);

  // 1. Validate plugin.json
  const manifestPath = path.join(resolvedRoot, 'plugin.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (!isPlainRecord(manifest)) {
    throw new Error('plugin.json 必须是 JSON 对象。');
  }
  const unknownKeys = Object.keys(manifest).filter((key) => !ALLOWED_PLUGIN_MANIFEST_KEYS.has(key));
  if (unknownKeys.length > 0) {
    throw new Error(`plugin.json 包含未受支持的顶层字段：${unknownKeys.join(', ')}`);
  }
  if (typeof manifest.name !== 'string' || !PLUGIN_NAME_PATTERN.test(manifest.name)) {
    throw new Error(`plugin.json 的 name 无效：${manifest.name}`);
  }
  if (typeof manifest.displayName !== 'string' || !manifest.displayName.trim()) {
    throw new Error('plugin.json 缺少有效的 displayName。');
  }
  if (typeof manifest.version !== 'string' || !SEMVER_PATTERN.test(manifest.version)) {
    throw new Error(`plugin.json 的 version 不是合法语义化版本号：${manifest.version}`);
  }
  if (typeof manifest.description !== 'string' || !manifest.description.trim()) {
    throw new Error('plugin.json 缺少有效的 description。');
  }
  if (typeof manifest.logo !== 'string' || !manifest.logo.trim()) {
    throw new Error('plugin.json 缺少本地 logo 相对路径。');
  }
  if (/^[a-z]+:\/\//i.test(manifest.logo) || path.isAbsolute(manifest.logo) || manifest.logo.includes('..')) {
    throw new Error(`plugin.json 的 logo 必须是插件目录内的相对路径：${manifest.logo}`);
  }
  const logoExt = path.extname(manifest.logo).toLowerCase();
  if (!ALLOWED_LOGO_EXTENSIONS.has(logoExt)) {
    throw new Error(`plugin.json 的 logo 扩展名不受支持：${logoExt}`);
  }
  const logoFullPath = path.resolve(resolvedRoot, manifest.logo);
  if (!isWithin(resolvedRoot, logoFullPath)) {
    throw new Error(`plugin.json 的 logo 路径越界：${manifest.logo}`);
  }
  const logoRaw = await fs.readFile(logoFullPath, 'utf8');
  if (logoExt === '.svg') {
    assertSquareSvg(logoRaw, manifest.logo);
  }
  if (!Array.isArray(manifest.suggestedPrompts)
    || manifest.suggestedPrompts.length === 0
    || manifest.suggestedPrompts.length > 3
    || manifest.suggestedPrompts.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new Error('plugin.json 的 suggestedPrompts 必须是 1~3 条非空字符串。');
  }

  // 2. Validate mcp_config.json
  const mcpConfigPath = path.join(resolvedRoot, 'mcp_config.json');
  const mcpConfig = JSON.parse(await fs.readFile(mcpConfigPath, 'utf8'));
  if (!isPlainRecord(mcpConfig) || !isPlainRecord(mcpConfig.mcpServers)) {
    throw new Error('mcp_config.json 缺少有效的 mcpServers 对象。');
  }
  const mattServer = mcpConfig.mcpServers.matt;
  if (!isPlainRecord(mattServer) || mattServer.command !== 'node' || !Array.isArray(mattServer.args)) {
    throw new Error('mcp_config.json 必须声明使用 node 启动的 mcpServers.matt。');
  }
  if (!mattServer.args.some((arg) => arg === '--plugin-ui' || arg === '--ui')) {
    throw new Error('mcp_config.json 的 matt 启动参数缺少 --plugin-ui 标志。');
  }
  if (!mattServer.args.some((arg) => typeof arg === 'string' && arg.includes('${PLUGIN_DATA}'))) {
    throw new Error('mcp_config.json 的 matt 启动参数缺少 ${PLUGIN_DATA} 持久化目录配置。');
  }
  let hasPluginRootArg = false;
  for (const arg of mattServer.args) {
    if (typeof arg !== 'string' || !arg.includes('${PLUGIN_ROOT}')) continue;
    hasPluginRootArg = true;
    const expanded = arg.replaceAll('${PLUGIN_ROOT}', resolvedRoot);
    const resolvedArgPath = path.resolve(expanded);
    if (!isWithin(resolvedRoot, resolvedArgPath)) {
      throw new Error(`mcp_config.json 中的 \${PLUGIN_ROOT} 路径越界：${arg}`);
    }
    const info = await fs.stat(resolvedArgPath);
    if (!info.isFile()) {
      throw new Error(`mcp_config.json 引用的文件不存在：${arg}`);
    }
  }
  if (!hasPluginRootArg) {
    throw new Error('mcp_config.json 的 matt 启动参数缺少 ${PLUGIN_ROOT} 入口路径。');
  }

  // 3. Validate rules/AGENTS.md, README.md, app.html, static server assets
  for (const requiredFile of [
    path.join('rules', 'AGENTS.md'),
    'README.md',
    'app.html',
    path.join('server', 'mcp-server.mjs'),
    path.join('server', 'git-readonly.mjs'),
    path.join('server', 'git-prompt-model.mjs'),
    path.join('server', 'commit-ticket-links.mjs'),
    path.join('server', 'prompt-templates.mjs'),
    path.join('server', 'prompt-templates.defaults.json'),
    path.join('server', 'skills', 'index.json'),
  ]) {
    const fullPath = path.join(resolvedRoot, requiredFile);
    const info = await fs.stat(fullPath);
    if (!info.isFile() || info.size === 0) {
      throw new Error(`插件产物缺少必需的非空文件：${requiredFile}`);
    }
  }

  const appHtml = await fs.readFile(path.join(resolvedRoot, 'app.html'), 'utf8');
  const appHtmlBytes = assertSelfContainedAppHtml(appHtml);

  // 4. Scan tree for forbidden files / directories (no node_modules, no top-level skills/, no Copilot files)
  const entries = await listRelativeFiles(resolvedRoot);
  for (const entry of entries) {
    const segments = entry.posixPath.split('/');
    if (segments.includes('node_modules')) {
      throw new Error(`插件产物包含禁止的 node_modules 目录：${entry.posixPath}`);
    }
    if (segments.includes('tests')) {
      throw new Error(`插件产物包含禁止的测试目录：${entry.posixPath}`);
    }
    if (segments[0] === 'skills') {
      throw new Error(`插件产物根目录包含禁止的工作流 skills/ 目录：${entry.posixPath}`);
    }
    if (entry.type === 'file' && FORBIDDEN_FILE_SET.has(entry.name)) {
      throw new Error(`插件产物包含禁止的 Copilot/非运行时文件：${entry.posixPath}`);
    }
  }

  return {
    manifest,
    mcpConfig,
    appHtmlBytes,
    fileCount: entries.filter((entry) => entry.type === 'file').length,
  };
}

function assertSafeOutputDirectory(outDir, { ancestorProtected = [], treeProtected = [] }) {
  const resolved = path.resolve(outDir);
  if (path.dirname(resolved) === resolved) {
    throw new Error(`拒绝写入文件系统根目录：${resolved}`);
  }
  for (const protectedDir of ancestorProtected) {
    const resolvedProtected = path.resolve(protectedDir);
    if (resolved === resolvedProtected || isWithin(resolved, resolvedProtected)) {
      throw new Error(`构建输出目录不能与受保护目录重叠：${resolved}（受保护：${resolvedProtected}）`);
    }
  }
  for (const protectedDir of treeProtected) {
    const resolvedProtected = path.resolve(protectedDir);
    if (
      resolved === resolvedProtected
      || isWithin(resolved, resolvedProtected)
      || isWithin(resolvedProtected, resolved)
    ) {
      throw new Error(`构建输出目录不能与源码目录重叠或嵌套：${resolved}（受保护：${resolvedProtected}）`);
    }
  }
  return resolved;
}

const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

async function renameWithRetry(fromPath, toPath, retries = 5) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(fromPath, toPath);
      return;
    } catch (error) {
      if (!TRANSIENT_RENAME_CODES.has(error?.code) || attempt >= retries) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
    }
  }
}

export async function replaceDirectorySafely(stagingDir, targetDir) {
  let backupDir = null;
  try {
    await fs.access(targetDir);
    backupDir = path.join(
      path.dirname(targetDir),
      `.${path.basename(targetDir)}.backup-${process.pid}-${randomUUID()}`,
    );
    await renameWithRetry(targetDir, backupDir);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }

  try {
    await renameWithRetry(stagingDir, targetDir);
  } catch (error) {
    if (backupDir) {
      await renameWithRetry(backupDir, targetDir).catch(() => {});
    }
    throw error;
  }

  if (backupDir) {
    await fs.rm(backupDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function copyReadOnlySkillCatalog(sourceSkillDir, targetSkillDir) {
  await fs.mkdir(targetSkillDir, { recursive: true });
  await fs.copyFile(path.join(sourceSkillDir, 'index.json'), path.join(targetSkillDir, 'index.json'));

  for (const lang of ['zh', 'en']) {
    const srcLangDir = path.join(sourceSkillDir, lang);
    const dstLangDir = path.join(targetSkillDir, lang);
    await fs.mkdir(dstLangDir, { recursive: true });
    const entries = await fs.readdir(srcLangDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      if (entry.name.toUpperCase() === 'SKILL.MD') {
        throw new Error(`只读技能快照中不允许出现工作流定义文件：${entry.name}`);
      }
      await fs.copyFile(path.join(srcLangDir, entry.name), path.join(dstLangDir, entry.name));
    }
  }
}

// 发布链路不依赖运行时加载器：这里只按目录清单的字段契约独立校验，校验通过后仍按字节拷贝。
async function assertValidSkillCatalogSource(sourceSkillDir) {
  const catalogPath = path.join(sourceSkillDir, 'index.json');
  let raw;
  try {
    raw = await fs.readFile(catalogPath, 'utf8');
  } catch (error) {
    throw new Error(`发布构建：技能目录清单 ${catalogPath} 读取失败：${error.message}`, { cause: error });
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`发布构建：技能目录清单 ${catalogPath} 不是有效 JSON：${error.message}`, { cause: error });
  }
  if (!isPlainRecord(parsed) || !Array.isArray(parsed.skills)) {
    throw new Error(`发布构建：技能目录清单 ${catalogPath} 格式无效：缺少 skills 数组。`);
  }

  const skills = parsed.skills;
  if (skills.length !== EXPECTED_SKILL_COUNT) {
    throw new Error(
      `发布构建：技能目录清单必须恰好包含 ${EXPECTED_SKILL_COUNT} 项技能，实际为 ${skills.length} 项（${catalogPath}）。`,
    );
  }

  const seen = new Set();
  skills.forEach((entry, index) => {
    const label = `第 ${index + 1} 项`;
    if (!isPlainRecord(entry)) {
      throw new Error(`发布构建：技能目录清单${label}不是对象（${catalogPath}）。`);
    }
    const name = entry.name;
    if (typeof name !== 'string' || !SKILL_NAME_PATTERN.test(name)) {
      throw new Error(
        `发布构建：技能目录清单${label}的名称无效：${JSON.stringify(name)}；`
        + `名称须符合 ${SKILL_NAME_PATTERN}（${catalogPath}）。`,
      );
    }
    if (seen.has(name)) {
      throw new Error(`发布构建：技能目录清单存在重复技能名：${name}（${label}，${catalogPath}）。`);
    }
    seen.add(name);
    if (typeof entry.summary !== 'string' || !entry.summary.trim()) {
      throw new Error(`发布构建：技能目录清单中技能 ${name} 的 summary 必须是非空字符串（${catalogPath}）。`);
    }
    if (!SKILL_INVOCATION_VALUES.has(entry.invocation)) {
      const value = JSON.stringify(entry.invocation) ?? 'undefined';
      throw new Error(
        `发布构建：技能目录清单中技能 ${name} 的 invocation 无效：${value}；只能是 manual 或 auto（${catalogPath}）。`,
      );
    }
  });
}

export async function buildAntigravityPlugin({
  extensionSourceDir = EXTENSION_SOURCE_DIR,
  pluginSourceDir = DEFAULT_PLUGIN_SOURCE_DIR,
  outDir = DEFAULT_PLUGIN_OUTPUT_DIR,
  minify = true,
} = {}) {
  const resolvedExtensionSource = path.resolve(extensionSourceDir);
  const resolvedPluginSource = path.resolve(pluginSourceDir);
  const resolvedOut = assertSafeOutputDirectory(outDir, {
    ancestorProtected: [REPO_ROOT],
    treeProtected: [resolvedExtensionSource, resolvedPluginSource],
  });
  const resolvedSkillCatalogDir = path.join(resolvedExtensionSource, 'skills');
  await assertValidSkillCatalogSource(resolvedSkillCatalogDir);

  await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
  const stagingDir = path.join(
    path.dirname(resolvedOut),
    `.${path.basename(resolvedOut)}.staging-${process.pid}-${randomUUID()}`,
  );

  try {
    await fs.mkdir(stagingDir, { recursive: true });

    // 1. Copy Antigravity plugin static metadata, icon, rules, and README
    for (const relativeFile of PLUGIN_STATIC_FILES) {
      const sourcePath = path.join(resolvedPluginSource, relativeFile);
      const targetPath = path.join(stagingDir, relativeFile);
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.copyFile(sourcePath, targetPath);
    }

    // 2. Build self-contained single-file MCP App HTML
    const htmlResult = await buildSingleFileHtml({
      sourceDir: resolvedExtensionSource,
      outFile: path.join(stagingDir, 'app.html'),
      minify,
    });

    // 3. Collect pure Node runtime modules and copy into server/
    const runtimeModules = await collectRuntimeModules(resolvedExtensionSource, 'mcp-server.mjs');
    const serverDir = path.join(stagingDir, 'server');
    await fs.mkdir(serverDir, { recursive: true });
    for (const relativeModule of runtimeModules) {
      const sourcePath = path.join(resolvedExtensionSource, relativeModule);
      const targetPath = path.join(serverDir, relativeModule);
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.copyFile(sourcePath, targetPath);
    }

    // 4. Copy read-only default prompt templates and read-only bilingual skill catalog snapshot
    await fs.copyFile(
      path.join(resolvedExtensionSource, 'prompt-templates.defaults.json'),
      path.join(serverDir, 'prompt-templates.defaults.json'),
    );
    await copyReadOnlySkillCatalog(
      resolvedSkillCatalogDir,
      path.join(serverDir, 'skills'),
    );

    // 5. Verify staged plugin bundle strictly before replacing output directory
    const verified = await verifyBuiltPluginDirectory(stagingDir);

    // 6. Replace output directory cleanly with rollback backup on transient Windows locks
    await replaceDirectorySafely(stagingDir, resolvedOut);

    return {
      outDir: resolvedOut,
      appHtmlBytes: htmlResult.bytes,
      runtimeModules,
      fileCount: verified.fileCount,
      manifest: verified.manifest,
    };
  } catch (error) {
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function parseCliArgs(argv) {
  let outDir = DEFAULT_PLUGIN_OUTPUT_DIR;
  let minify = true;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--no-minify') {
      minify = false;
      continue;
    }
    if (arg === '--out') {
      const next = argv[index + 1];
      if (!next || !next.trim()) throw new Error('--out 后面必须提供输出目录路径。');
      outDir = next.trim();
      index += 1;
      continue;
    }
    if (arg.startsWith('--out=')) {
      const value = arg.slice('--out='.length).trim();
      if (!value) throw new Error('--out= 后面必须提供输出目录路径。');
      outDir = value;
      continue;
    }
    throw new Error(`未知参数：${arg}`);
  }
  return { outDir, minify };
}

export function entryUrl(argv) {
  if (!argv) return null;
  try {
    return pathToFileURL(realpathSync(argv)).href;
  } catch {
    return pathToFileURL(path.resolve(argv)).href;
  }
}

const currentEntry = entryUrl(process.argv[1]);
if (currentEntry && import.meta.url === currentEntry) {
  const options = parseCliArgs(process.argv.slice(2));
  const result = await buildAntigravityPlugin(options);
  const kib = (result.appHtmlBytes / 1024).toFixed(1);
  process.stdout.write(
    `Built Antigravity plugin "${result.manifest.name}" (${result.fileCount} files, app.html ${kib} KiB) -> ${result.outDir}\n`,
  );
}
