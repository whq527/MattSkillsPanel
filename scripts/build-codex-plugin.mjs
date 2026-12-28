import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import {
  assertSelfContainedAppHtml,
  buildSingleFileHtml,
  EXTENSION_SOURCE_DIR,
  REPO_ROOT,
} from './build-mcp-app.mjs';
import { collectRuntimeModules, replaceDirectorySafely } from './build-antigravity-plugin.mjs';

const SOURCE = path.join(REPO_ROOT, 'codex-plugin');
export const DEFAULT_CODEX_PLUGIN_OUTPUT_DIR = path.join(REPO_ROOT, 'dist', 'codex-plugin');

function inside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export async function verifyCodexPluginDirectory(pluginDir) {
  const root = path.resolve(pluginDir);
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'plugin.json'), 'utf8'));
  const config = JSON.parse(await fs.readFile(path.join(root, 'mcp.json'), 'utf8'));
  if (manifest.name !== 'matt-panel' || manifest.extensions?.['com.openai']?.interface?.displayName !== 'Matt Panel') throw new Error('Codex plugin identity is invalid.');
  if (!config.mcpServers?.matt || config.mcpServers.matt.command !== 'node') throw new Error('mcp.json must declare the matt Node server.');
  const args = config.mcpServers.matt.args;
  if (args.includes('--plugin-ui') || !args.includes('--codex-plugin') || !args.includes('--data-dir') || !args.includes('${PLUGIN_DATA}') || !args.includes('${PLUGIN_ROOT}/dist/mcp-server.mjs') || args.some((arg) => arg.includes('\\'))) throw new Error('matt launch arguments do not match the portable Codex contract.');
  const skillDirs = await fs.readdir(path.join(root, 'skills'));
  if (skillDirs.length !== 1 || skillDirs[0] !== 'issue-operations') throw new Error('Only issue-operations may be packaged as a callable skill.');
  for (const required of ['dist/mcp-server.mjs', 'dist/git-readonly.mjs', 'dist/git-prompt-model.mjs', 'dist/commit-ticket-links.mjs', 'dist/prompt-templates.mjs', 'dist/prompt-templates.defaults.json', 'app.html', 'assets/icon.svg', 'skills/issue-operations/SKILL.md', 'dist/skills/index.json']) {
    const stat = await fs.stat(path.join(root, required));
    if (!stat.isFile() || stat.size === 0) throw new Error(`Missing required package file: ${required}`);
  }
  const html = await fs.readFile(path.join(root, 'app.html'), 'utf8');
  assertSelfContainedAppHtml(html);
  return { manifest, config };
}

export async function buildCodexPlugin({ outputDir = DEFAULT_CODEX_PLUGIN_OUTPUT_DIR } = {}) {
  const output = path.resolve(outputDir);
  if (inside(EXTENSION_SOURCE_DIR, output) || inside(SOURCE, output) || inside(output, EXTENSION_SOURCE_DIR) || inside(output, SOURCE)) throw new Error('Codex plugin output must be outside source directories.');
  const stage = `${output}.staging-${process.pid}`;
  const isDefaultOutput = output === path.resolve(DEFAULT_CODEX_PLUGIN_OUTPUT_DIR);
  if (!isDefaultOutput) {
    try {
      const existing = await fs.readdir(output);
      if (existing.length) throw new Error(`Refusing to replace non-empty custom output directory: ${output}`);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  await fs.rm(stage, { recursive: true, force: true });
  await fs.mkdir(stage, { recursive: true });
  try {
    for (const file of ['plugin.json', 'mcp.json']) await fs.copyFile(path.join(SOURCE, file), path.join(stage, file));
    await fs.cp(path.join(SOURCE, 'skills'), path.join(stage, 'skills'), { recursive: true });
    await fs.mkdir(path.join(stage, 'assets'), { recursive: true });
    await fs.copyFile(path.join(REPO_ROOT, 'antigravity-plugin', 'assets', 'logo.svg'), path.join(stage, 'assets', 'icon.svg'));
    for (const relative of await collectRuntimeModules(EXTENSION_SOURCE_DIR)) {
      const target = path.join(stage, 'dist', ...relative.split('/'));
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(path.join(EXTENSION_SOURCE_DIR, ...relative.split('/')), target);
    }
    await fs.copyFile(path.join(EXTENSION_SOURCE_DIR, 'prompt-templates.defaults.json'), path.join(stage, 'dist', 'prompt-templates.defaults.json'));
    await buildSingleFileHtml({ sourceDir: EXTENSION_SOURCE_DIR, outFile: path.join(stage, 'app.html') });
    const readOnly = path.join(stage, 'dist', 'skills');
    await fs.mkdir(readOnly, { recursive: true });
    for (const name of ['index.json', 'en', 'zh']) await fs.cp(path.join(EXTENSION_SOURCE_DIR, 'skills', name), path.join(readOnly, name), { recursive: true });
    await verifyCodexPluginDirectory(stage);
    await fs.mkdir(path.dirname(output), { recursive: true });
    if (isDefaultOutput) await replaceDirectorySafely(stage, output);
    else await fs.rename(stage, output);
    return output;
  } catch (error) {
    await fs.rm(stage, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const outputArgument = process.argv.slice(2).find((arg) => arg !== '--verify');
    const output = outputArgument ? path.resolve(outputArgument) : DEFAULT_CODEX_PLUGIN_OUTPUT_DIR;
    if (process.argv.includes('--verify')) {
      await verifyCodexPluginDirectory(output);
      process.stdout.write(`Verified Codex plugin: ${output}\n`);
    } else {
      await buildCodexPlugin({ outputDir: output });
      process.stdout.write(`Built Codex plugin: ${output}\n`);
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
