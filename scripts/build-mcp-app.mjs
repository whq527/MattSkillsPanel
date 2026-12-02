import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import {
  BUILT_APP_HTML_PATH,
  MAX_APP_HTML_BYTES,
} from '../.github/extensions/matt-local-panel/mcp-apps.mjs';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(scriptDirectory, '..');
export const EXTENSION_SOURCE_DIR = path.join(REPO_ROOT, '.github', 'extensions', 'matt-local-panel');
export const DEFAULT_OUTPUT_HTML_PATH = BUILT_APP_HTML_PATH;
export { MAX_APP_HTML_BYTES };

const STYLESHEET_LINK_RE = /<link\s+rel=["']stylesheet["']\s+href=["']\/styles\.css["']\s*\/?>/i;
const PREFLIGHT_SCRIPT_RE = /\s*<script\s+type=["']module["']\s+src=["']\/module-preflight\.mjs["']\s*><\/script>/i;
const HTTP_ENTRY_SCRIPT_RE = /\s*<script\s+type=["']module["']\s+src=["']\/http-entry\.mjs["']\s*><\/script>/i;
const BODY_CLOSE_RE = /<\/body>/i;

function escapeInlineScript(source) {
  return source
    .replace(/<\/(script)/gi, '<\\/$1')
    .replace(/<!--/g, '<\\!--');
}

function escapeInlineStyle(source) {
  return source.replace(/<\/(style)/gi, '<\\/$1');
}

export function assertSelfContainedAppHtml(html, { maxBytes = MAX_APP_HTML_BYTES } = {}) {
  if (typeof html !== 'string' || !html.trim()) {
    throw new Error('构建产物 HTML 内容为空。');
  }
  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes > maxBytes) {
    throw new Error(`构建产物 HTML 超过上限（${bytes} > ${maxBytes} 字节）。`);
  }
  if (!/<!doctype html>/i.test(html)) {
    throw new Error('构建产物缺少 <!doctype html> 声明。');
  }
  if (!/<style>[\s\S]+<\/style>/i.test(html)) {
    throw new Error('构建产物缺少内联 <style> 样式块。');
  }
  if (!/<script>[\s\S]+<\/script>/i.test(html)) {
    throw new Error('构建产物缺少内联 <script> 脚本块。');
  }
  if (/<script\b[^>]*\bsrc\s*=/i.test(html)) {
    throw new Error('构建产物包含外部 <script src>，违反 MCP App 默认 CSP。');
  }
  if (/<link\b[^>]*\brel\s*=\s*["']?stylesheet/i.test(html)) {
    throw new Error('构建产物包含外部 <link rel="stylesheet">，违反 MCP App 默认 CSP。');
  }
  if (/<(?:link|img|iframe|object|embed|source|audio|video)\b[^>]*\b(?:href|src)\s*=\s*["']?(?:https?:)?\/\//i.test(html)) {
    throw new Error('构建产物包含外链资源标签，违反 MCP App 默认 CSP。');
  }
  if (!/@media\s*\(max-width:\s*800px\)/i.test(html)) {
    throw new Error('构建产物缺少窄版面响应式布局样式（@media (max-width: 800px)）。');
  }
  return bytes;
}

export async function buildSingleFileHtml({
  sourceDir = EXTENSION_SOURCE_DIR,
  outFile = DEFAULT_OUTPUT_HTML_PATH,
  minify = true,
} = {}) {
  const indexHtmlPath = path.join(sourceDir, 'index.html');
  const stylesCssPath = path.join(sourceDir, 'styles.css');
  const entryPath = path.join(sourceDir, 'mcp-app-entry.mjs');

  const [templateHtml, rawCss, bundleResult] = await Promise.all([
    fs.readFile(indexHtmlPath, 'utf8'),
    fs.readFile(stylesCssPath, 'utf8'),
    esbuild.build({
      entryPoints: [entryPath],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: ['es2022'],
      minify,
      charset: 'utf8',
      legalComments: 'none',
    }),
  ]);

  if (!bundleResult.outputFiles || bundleResult.outputFiles.length !== 1) {
    throw new Error('esbuild 未产出预期的单个 JS 产物。');
  }

  let css = rawCss;
  if (minify) {
    const transformedCss = await esbuild.transform(rawCss, {
      loader: 'css',
      minify: true,
      charset: 'utf8',
    });
    css = transformedCss.code;
  }

  if (!STYLESHEET_LINK_RE.test(templateHtml)) {
    throw new Error('index.html 缺少预期的 /styles.css 外链占位，无法内联样式。');
  }
  if (!HTTP_ENTRY_SCRIPT_RE.test(templateHtml)) {
    throw new Error('index.html 缺少预期的 /http-entry.mjs 入口占位，无法替换为 MCP App 入口。');
  }
  if (!BODY_CLOSE_RE.test(templateHtml)) {
    throw new Error('index.html 缺少 </body> 结束标签。');
  }

  const inlineStyle = `<style>\n${escapeInlineStyle(css)}\n</style>`;
  const inlineScript = `<script>\n${escapeInlineScript(bundleResult.outputFiles[0].text)}\n</script>`;

  const html = templateHtml
    .replace(STYLESHEET_LINK_RE, () => inlineStyle)
    .replace(PREFLIGHT_SCRIPT_RE, '')
    .replace(HTTP_ENTRY_SCRIPT_RE, '')
    .replace(BODY_CLOSE_RE, () => `${inlineScript}\n</body>`);

  const bytes = assertSelfContainedAppHtml(html);

  if (outFile) {
    const resolvedOut = path.resolve(outFile);
    await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
    await fs.writeFile(resolvedOut, html, 'utf8');
    return { outFile: resolvedOut, bytes, html };
  }
  return { outFile: null, bytes, html };
}

function parseCliOutFile(argv) {
  let outFile = DEFAULT_OUTPUT_HTML_PATH;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--out') {
      const next = argv[index + 1];
      if (!next || !next.trim()) throw new Error('--out 后面必须提供输出文件路径。');
      outFile = next.trim();
      index += 1;
      continue;
    }
    if (arg.startsWith('--out=')) {
      const value = arg.slice('--out='.length).trim();
      if (!value) throw new Error('--out= 后面必须提供输出文件路径。');
      outFile = value;
      continue;
    }
    throw new Error(`未知参数：${arg}`);
  }
  return outFile;
}

function entryUrl(argv) {
  if (!argv) return null;
  try {
    return pathToFileURL(realpathSync(argv)).href;
  } catch {
    return pathToFileURL(path.resolve(argv)).href;
  }
}

const currentEntry = entryUrl(process.argv[1]);
if (currentEntry && import.meta.url === currentEntry) {
  const outFile = parseCliOutFile(process.argv.slice(2));
  const result = await buildSingleFileHtml({ outFile });
  const kib = (result.bytes / 1024).toFixed(1);
  process.stdout.write(`Built single-file MCP App HTML: ${result.outFile} (${kib} KiB)\n`);
}
