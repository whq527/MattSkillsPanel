import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeConfiguredPath, readProjectDocsConfig } from './project-docs-config.mjs';
import { MAX_MARKDOWN_BYTES, RequestError, isWithin, readSafeProjectFile } from './workspace.mjs';

// 「文档」视图的只读发现：按 Matt 工程约定把工作区里实际存在的 .md / .yaml 文档归入 5 个默认分组。
// 不做通用文件浏览器：只枚举下面声明的约定位置；空分组不返回；不硬编码具体文件名。

export const DOC_GROUPS = Object.freeze([
  { id: 'agents', label: '规范与代理配置' },
  { id: 'domain', label: '领域与决策' },
  { id: 'research', label: '调研与架构' },
  { id: 'boundary', label: '边界与交接' },
  { id: 'learning', label: '学习材料' },
]);

const DOC_EXTENSIONS = new Set(['.md', '.yaml', '.html']);
const HTML_TITLE_SCAN_BYTES = 64 * 1024;
const HTML_TITLE_MAX_CHARS = 200;
const MAX_DOCS = 2000;
const MAX_DEPTH = 8;
const MAX_GLOSSARY_MAP_BYTES = 256 * 1024;
const SKIPPED_DIRECTORIES = new Set(['node_modules']);

function extensionOf(name) {
  return path.extname(name).toLowerCase();
}

export function docKindOf(name) {
  const extension = extensionOf(name);
  if (extension === '.yaml') return 'yaml';
  if (extension === '.html') return 'html';
  return 'markdown';
}

const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// 只取 <title> 的纯文本：不执行、不渲染，实体只做最小解码，结果仅作 textContent 展示。
export function extractHtmlTitle(source) {
  const match = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(String(source));
  if (!match) return '';
  const text = match[1]
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
      if (entity[0] === '#') {
        const code = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
        return Number.isInteger(code) && code > 31 && code < 0x110000 && !(code >= 0xd800 && code <= 0xdfff)
          ? String.fromCodePoint(code)
          : '';
      }
      return HTML_ENTITIES[entity.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > HTML_TITLE_MAX_CHARS ? `${text.slice(0, HTML_TITLE_MAX_CHARS)}…` : text;
}

async function readHtmlTitle(absolute) {
  let handle;
  try {
    handle = await fs.open(absolute, 'r');
    const buffer = Buffer.alloc(HTML_TITLE_SCAN_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HTML_TITLE_SCAN_BYTES, 0);
    return extractHtmlTitle(buffer.subarray(0, bytesRead).toString('utf8'));
  } catch {
    return '';
  } finally {
    await handle?.close().catch(() => {});
  }
}

function joinRelative(...parts) {
  return parts.filter(Boolean).join('/');
}

async function realDirectoryOrNull(root, relativeDirectory) {
  // 逐段 lstat：任何一段是符号链接或不是目录都视为不存在，避免经链接越出工作区根。
  let current = root;
  for (const part of relativeDirectory.split('/').filter(Boolean)) {
    current = path.join(current, part);
    let info;
    try {
      info = await fs.lstat(current);
    } catch {
      return null;
    }
    if (info.isSymbolicLink() || !info.isDirectory()) return null;
  }
  return current;
}

async function listDirectory(absoluteDirectory) {
  try {
    return await fs.readdir(absoluteDirectory, { withFileTypes: true });
  } catch {
    return [];
  }
}

// 枚举 relativeDirectory 下的文档；recursive 时向下递归（跳过隐藏目录、node_modules 与符号链接）。
async function collectFiles(root, relativeDirectory, { recursive = false, depth = 0 } = {}) {
  const absoluteDirectory = depth === 0
    ? await realDirectoryOrNull(root, relativeDirectory)
    : path.join(root, ...relativeDirectory.split('/'));
  if (!absoluteDirectory) return [];
  const found = [];
  const entries = (await listDirectory(absoluteDirectory))
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: 'base' }));
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const relativePath = joinRelative(relativeDirectory, entry.name);
    if (entry.isFile()) {
      if (DOC_EXTENSIONS.has(extensionOf(entry.name))) found.push(relativePath);
    } else if (entry.isDirectory() && recursive && depth < MAX_DEPTH
      && !entry.name.startsWith('.') && !SKIPPED_DIRECTORIES.has(entry.name)) {
      found.push(...await collectFiles(root, relativePath, { recursive, depth: depth + 1 }));
    }
  }
  return found;
}

async function collectRootFile(root, relativePath) {
  const directory = path.posix.dirname(relativePath);
  const name = path.posix.basename(relativePath);
  const files = await collectFiles(root, directory === '.' ? '' : directory);
  return files.filter((file) => path.posix.basename(file) === name);
}

// 多上下文布局：GLOSSARY-MAP.md 里引用的 `…/GLOSSARY.md` 路径各自代表一个上下文，
// 该上下文目录下的 GLOSSARY.md 与 docs/adr/*.md 一并纳入「领域与决策」。
async function discoverGlossaryMapContexts(root) {
  const mapFiles = await collectRootFile(root, 'GLOSSARY-MAP.md');
  if (!mapFiles.length) return [];
  let text;
  try {
    const absolute = path.join(root, 'GLOSSARY-MAP.md');
    const info = await fs.lstat(absolute);
    if (!info.isFile() || info.size > MAX_GLOSSARY_MAP_BYTES) return [];
    text = await fs.readFile(absolute, 'utf8');
  } catch {
    return [];
  }
  const contexts = new Set();
  for (const match of text.matchAll(/[A-Za-z0-9_.@\u4e00-\u9fa5\-/\\]*GLOSSARY\.md/g)) {
    const normalized = path.posix.normalize(match[0].replaceAll('\\', '/').replace(/^\.?\//, ''));
    if (!normalized || path.posix.isAbsolute(normalized) || normalized.split('/').includes('..')) continue;
    if (path.posix.basename(normalized) !== 'GLOSSARY.md') continue;
    const directory = path.posix.dirname(normalized);
    if (directory === '.') continue;
    contexts.add(directory);
  }
  return [...contexts].sort();
}

async function addDocument(documents, seen, root, relativePath, group, extra = {}) {
  if (seen.has(relativePath) || documents.length >= MAX_DOCS) return;
  const absolute = path.join(root, ...relativePath.split('/'));
  let info;
  try {
    info = await fs.lstat(absolute);
  } catch {
    return;
  }
  if (info.isSymbolicLink() || !info.isFile()) return;
  seen.add(relativePath);
  documents.push({
    id: relativePath,
    path: relativePath,
    name: path.posix.basename(relativePath),
    kind: docKindOf(relativePath),
    group,
    size: info.size,
    mtimeMs: Math.round(info.mtimeMs),
    ...(info.size > MAX_MARKDOWN_BYTES && docKindOf(relativePath) !== 'html' ? { oversize: true } : {}),
    ...extra,
  });
}

// 配置路径：父目录逐段 lstat（拒绝符号链接），目标是目录则递归收集，是文件则仅限 .md/.yaml。
async function collectConfiguredPath(root, relativePath) {
  const parent = path.posix.dirname(relativePath);
  if (parent !== '.' && !await realDirectoryOrNull(root, parent)) return [];
  let info;
  try {
    info = await fs.lstat(path.join(root, ...relativePath.split('/')));
  } catch {
    return [];
  }
  if (info.isSymbolicLink()) return [];
  if (info.isDirectory()) return collectFiles(root, relativePath, { recursive: true });
  return info.isFile() && DOC_EXTENSIONS.has(extensionOf(relativePath)) ? [relativePath] : [];
}

// 特性调研文档数量：与 discoverProjectDocs 的「特性目录」规则一致（.scratch/<feature>/research/** 的 .md/.yaml）。
export async function countFeatureResearchDocs(root, feature) {
  if (typeof feature !== 'string' || !feature || feature.startsWith('.') || /[\\/]/.test(feature)
    || feature === 'research' || feature === 'handoff') return 0;
  return (await collectFiles(root, `.scratch/${feature}/research`, { recursive: true })).length;
}

export async function discoverProjectDocs(root) {
  const documents = [];
  const seen = new Set();
  const add = async (files, group, extra) => {
    for (const file of files) await addDocument(documents, seen, root, file, group, extra);
  };

  // 1. 规范与代理配置
  await add(await collectRootFile(root, 'AGENTS.md'), 'agents');
  await add(await collectRootFile(root, 'CLAUDE.md'), 'agents');
  await add(await collectFiles(root, 'docs/agents'), 'agents');

  // 2. 领域与决策
  await add(await collectRootFile(root, 'GLOSSARY.md'), 'domain');
  await add(await collectRootFile(root, 'GLOSSARY-MAP.md'), 'domain');
  await add(await collectFiles(root, 'docs/adr'), 'domain');
  for (const context of await discoverGlossaryMapContexts(root)) {
    await add(await collectRootFile(root, `${context}/GLOSSARY.md`), 'domain');
    await add(await collectFiles(root, `${context}/docs/adr`), 'domain');
  }

  // 4. 边界与交接（先于 3 登记，保证 .scratch/handoff 不被「特性目录」规则误收）
  await add(await collectFiles(root, '.out-of-scope'), 'boundary');
  await add(await collectFiles(root, '.scratch/handoff'), 'boundary');

  // 3. 调研与架构
  await add(await collectFiles(root, 'docs/architecture', { recursive: true }), 'research');
  await add(await collectFiles(root, 'docs/research', { recursive: true }), 'research');
  await add(await collectFiles(root, '.scratch/research', { recursive: true }), 'research');
  await add(await collectFiles(root, 'research', { recursive: true }), 'research');
  const scratchRoot = await realDirectoryOrNull(root, '.scratch');
  if (scratchRoot) {
    const features = (await listDirectory(scratchRoot))
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink() && !entry.name.startsWith('.')
        && entry.name !== 'research' && entry.name !== 'handoff')
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }));
    for (const feature of features) {
      await add(
        await collectFiles(root, `.scratch/${feature}/research`, { recursive: true }),
        'research',
        { feature },
      );
    }
  }
  await add(await collectFiles(root, 'docs'), 'research');
  await add(await collectFiles(root, '.scratch'), 'research');

  // 5. 学习材料
  await add(await collectFiles(root, 'teach', { recursive: true }), 'learning');

  // 6. docs/agents/workspace.yaml 的 projectDocs 扩展：只补充，已被默认规则收录的路径由 seen 去重。
  const groupIds = new Set(DOC_GROUPS.map((group) => group.id));
  for (const entry of await readProjectDocsConfig(root)) {
    const group = groupIds.has(entry.group) ? entry.group : 'research';
    for (const configured of entry.paths) {
      const relativePath = normalizeConfiguredPath(configured);
      if (relativePath) await add(await collectConfiguredPath(root, relativePath), group, { configured: true });
    }
  }

  const groups = DOC_GROUPS
    .map((group) => ({
      id: group.id,
      label: group.label,
      docs: documents.filter((doc) => doc.group === group.id),
    }))
    .filter((group) => group.docs.length > 0);
  return { groups, truncated: documents.length >= MAX_DOCS };
}

// 读取只认「当前发现结果」里的文档：路径不是约定位置发现出来的，一律拒绝。
export async function readProjectDoc(root, requestedPath) {
  if (typeof requestedPath !== 'string' || !requestedPath || requestedPath.length > 1024) {
    throw new RequestError(400, '项目文档路径无效。');
  }
  const { groups } = await discoverProjectDocs(root);
  const doc = groups.flatMap((group) => group.docs).find((item) => item.path === requestedPath);
  if (!doc) throw new RequestError(404, '该文档不在当前工作区的项目文档发现结果中；请刷新后重试。');
  const absolute = path.join(root, ...doc.path.split('/'));
  if (!isWithin(root, absolute)) throw new RequestError(400, '项目文档路径越出工作区根。');
  if (doc.kind === 'html') {
    // .html 只给元信息：绝不把正文下发给面板，也就不可能在主 DOM 内渲染或执行。
    let info;
    try {
      info = await fs.lstat(absolute);
      if (info.isSymbolicLink() || !info.isFile()) throw new Error('目标不是工作区内的普通文件。');
      if (!isWithin(root, await fs.realpath(absolute))) throw new Error('真实路径越出工作区根。');
    } catch (error) {
      return { doc, unavailable: true, message: `当前文件不可读取：${error.message}` };
    }
    return {
      doc: { ...doc, size: info.size, mtimeMs: Math.round(info.mtimeMs) },
      metaOnly: true,
      title: await readHtmlTitle(absolute) || doc.name,
    };
  }
  let content;
  try {
    content = await readSafeProjectFile(root, doc.path);
  } catch (error) {
    return { doc, unavailable: true, message: `当前文件不可读取：${error.message}` };
  }
  const info = await fs.stat(path.join(root, ...doc.path.split('/'))).catch(() => null);
  return {
    doc: info ? { ...doc, size: info.size, mtimeMs: Math.round(info.mtimeMs) } : doc,
    content,
  };
}

// 「打开原文件」：与读取同一套纪律——只认当前发现结果里的文档，并要求真实路径仍落在已确认工作区根内。
export async function resolveProjectDocFile(root, requestedPath) {
  if (typeof requestedPath !== 'string' || !requestedPath || requestedPath.length > 1024) {
    throw new RequestError(400, '项目文档路径无效。');
  }
  const { groups } = await discoverProjectDocs(root);
  const doc = groups.flatMap((group) => group.docs).find((item) => item.path === requestedPath);
  if (!doc) throw new RequestError(404, '该文档不在当前工作区的项目文档发现结果中；请刷新后重试。');
  const absolute = path.join(root, ...doc.path.split('/'));
  if (!isWithin(root, absolute)) throw new RequestError(400, '项目文档路径越出工作区根。');
  let filePath;
  try {
    const info = await fs.lstat(absolute);
    if (info.isSymbolicLink() || !info.isFile()) throw new Error('目标不是工作区内的普通文件。');
    filePath = await fs.realpath(absolute);
  } catch (error) {
    throw new RequestError(409, `当前文件不可打开：${error.message}`);
  }
  if (!isWithin(root, filePath)) throw new RequestError(409, '项目文档真实路径越出已确认的工作区根。');
  return { relativePath: doc.path, filePath };
}
