import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import {
  DEFAULT_PLUGIN_OUTPUT_DIR,
  DEFAULT_PLUGIN_SOURCE_DIR,
  EXTENSION_SOURCE_DIR,
  REPO_ROOT,
  buildAntigravityPlugin,
  entryUrl,
  isWithin,
  verifyBuiltPluginDirectory,
} from './build-antigravity-plugin.mjs';

export const DEFAULT_SYNC_TARGET_DIR = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'plugins',
  'matt-panel',
);

function assertSafeSyncTarget(targetDir, {
  extensionSourceDir = EXTENSION_SOURCE_DIR,
  pluginSourceDir = DEFAULT_PLUGIN_SOURCE_DIR,
  outDir = DEFAULT_PLUGIN_OUTPUT_DIR,
} = {}) {
  if (typeof targetDir !== 'string' || !targetDir.trim()) {
    throw new Error('同步目标目录不能为空。');
  }
  const resolvedTarget = path.resolve(targetDir);
  if (path.dirname(resolvedTarget) === resolvedTarget) {
    throw new Error(`拒绝同步到文件系统根目录：${resolvedTarget}`);
  }

  const homeDir = path.resolve(os.homedir());
  const protectedAncestors = [
    homeDir,
    path.join(homeDir, '.gemini'),
    path.join(homeDir, '.gemini', 'config'),
    path.join(homeDir, '.gemini', 'config', 'plugins'),
    path.join(homeDir, '.gemini', 'config', 'plugin_data'),
    path.join(homeDir, '.gemini', 'antigravity', 'plugin_data'),
  ];

  for (const guarded of protectedAncestors) {
    if (resolvedTarget === guarded) {
      throw new Error(`拒绝同步到受保护目录：${resolvedTarget}`);
    }
    if (isWithin(resolvedTarget, guarded)) {
      throw new Error(`同步目标不能包含受保护目录：${resolvedTarget}（受保护：${guarded}）`);
    }
  }

  const protectedTrees = [
    path.resolve(REPO_ROOT),
    path.resolve(extensionSourceDir),
    path.resolve(pluginSourceDir),
    path.resolve(outDir),
  ];

  for (const guarded of protectedTrees) {
    if (
      resolvedTarget === guarded
      || isWithin(resolvedTarget, guarded)
      || isWithin(guarded, resolvedTarget)
    ) {
      throw new Error(`拒绝同步到受保护目录或其子目录：${resolvedTarget}（受保护：${guarded}）`);
    }
  }

  const pluginDataRoots = [
    path.join(homeDir, '.gemini', 'config', 'plugin_data'),
    path.join(homeDir, '.gemini', 'antigravity', 'plugin_data'),
  ];
  for (const pluginDataRoot of pluginDataRoots) {
    if (isWithin(pluginDataRoot, resolvedTarget)) {
      throw new Error(`同步目标不能位于插件持久化数据目录内：${resolvedTarget}`);
    }
  }

  return resolvedTarget;
}

async function mirrorDirectory(sourceDir, targetDir, stats = { writtenFiles: 0, removedEntries: 0 }) {
  await fs.mkdir(targetDir, { recursive: true });

  const [sourceEntries, targetEntries] = await Promise.all([
    fs.readdir(sourceDir, { withFileTypes: true }),
    fs.readdir(targetDir, { withFileTypes: true }),
  ]);

  const sourceNames = new Set(sourceEntries.map((entry) => entry.name));

  // Remove stale files and directories no longer present in the built plugin bundle
  for (const targetEntry of targetEntries) {
    if (!sourceNames.has(targetEntry.name)) {
      await fs.rm(path.join(targetDir, targetEntry.name), { recursive: true, force: true });
      stats.removedEntries += 1;
    }
  }

  // Copy/update all directories and files from sourceDir to targetDir
  for (const sourceEntry of sourceEntries) {
    const srcPath = path.join(sourceDir, sourceEntry.name);
    const dstPath = path.join(targetDir, sourceEntry.name);

    const existingTarget = targetEntries.find((entry) => entry.name === sourceEntry.name);
    if (sourceEntry.isDirectory()) {
      if (existingTarget && !existingTarget.isDirectory()) {
        await fs.rm(dstPath, { recursive: true, force: true });
        stats.removedEntries += 1;
      }
      await mirrorDirectory(srcPath, dstPath, stats);
    } else if (sourceEntry.isFile()) {
      if (existingTarget && existingTarget.isDirectory()) {
        await fs.rm(dstPath, { recursive: true, force: true });
        stats.removedEntries += 1;
      }
      await fs.copyFile(srcPath, dstPath);
      stats.writtenFiles += 1;
    }
  }

  return stats;
}

export async function syncAntigravityPlugin({
  targetDir = DEFAULT_SYNC_TARGET_DIR,
  outDir = DEFAULT_PLUGIN_OUTPUT_DIR,
  extensionSourceDir = EXTENSION_SOURCE_DIR,
  pluginSourceDir = DEFAULT_PLUGIN_SOURCE_DIR,
  minify = true,
} = {}) {
  const resolvedTarget = assertSafeSyncTarget(targetDir, {
    extensionSourceDir,
    pluginSourceDir,
    outDir,
  });

  const buildResult = await buildAntigravityPlugin({
    extensionSourceDir,
    pluginSourceDir,
    outDir,
    minify,
  });

  const syncStats = await mirrorDirectory(buildResult.outDir, resolvedTarget);
  const verified = await verifyBuiltPluginDirectory(resolvedTarget);

  return {
    buildResult,
    targetDir: resolvedTarget,
    writtenFiles: syncStats.writtenFiles,
    removedEntries: syncStats.removedEntries,
    verified,
  };
}

function parseCliArgs(argv) {
  let targetDir = DEFAULT_SYNC_TARGET_DIR;
  let outDir = DEFAULT_PLUGIN_OUTPUT_DIR;
  let minify = true;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--quiet') {
      continue;
    }
    if (arg === '--no-minify') {
      minify = false;
      continue;
    }
    if (arg === '--target') {
      const next = argv[index + 1];
      if (!next || !next.trim()) throw new Error('--target 后面必须提供同步目标目录路径。');
      targetDir = next.trim();
      index += 1;
      continue;
    }
    if (arg.startsWith('--target=')) {
      const value = arg.slice('--target='.length).trim();
      if (!value) throw new Error('--target= 后面必须提供同步目标目录路径。');
      targetDir = value;
      continue;
    }
    if (arg === '--out') {
      const next = argv[index + 1];
      if (!next || !next.trim()) throw new Error('--out 后面必须提供构建输出目录路径。');
      outDir = next.trim();
      index += 1;
      continue;
    }
    if (arg.startsWith('--out=')) {
      const value = arg.slice('--out='.length).trim();
      if (!value) throw new Error('--out= 后面必须提供构建输出目录路径。');
      outDir = value;
      continue;
    }
    throw new Error(`未知参数：${arg}`);
  }

  return { targetDir, outDir, minify };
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

const currentEntry = entryUrl(process.argv[1]);
if (currentEntry && import.meta.url === currentEntry) {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    const result = await syncAntigravityPlugin(options);
    const kib = (result.buildResult.appHtmlBytes / 1024).toFixed(1);
    const { displayName, version } = result.verified.manifest;
    printSuccessBanner(`${displayName} 已安装/更新到 Antigravity（v${version}）`, [
      `插件位置：${result.targetDir}`,
      `规则文件：${path.join(result.targetDir, 'rules', 'AGENTS.md')}`,
      `构建产物：写入 ${result.writtenFiles} 个文件，清理 ${result.removedEntries} 个旧项，app.html ${kib} KiB`,
      '校验结果：安装文件与构建产物校验通过。',
      '下一步：刷新 Antigravity 插件或重开会话。',
    ]);
    process.stdout.write('OK: antigravity\n');
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
