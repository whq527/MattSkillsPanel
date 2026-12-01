import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveTicketParentKind, parseMattMarkdown, parseTicketNumber, normalized, isCompletedStatus, isProgressCompleteStatus, unownedReasonFor } from './markdown.mjs';
import { MAX_MARKDOWN_BYTES, RequestError, findLatestHandoffDocument, hashMarkdown, isWithin, listLocalDirectories, readSafeMarkdown, toRelativePath, unique, validateWorkspaceRoot } from './workspace.mjs';
import {
  PROMPT_CONFIGURATION_FILENAME, listPromptTemplates, loadPromptConfiguration,
  previewPromptTemplate, savePromptTemplate, validatePromptTemplate,
} from './prompt-templates.mjs';
import { loadSkillCatalog, loadSkillBody } from './skills.mjs';
import { countBodyHits, hasSearchTerms, searchableMarkdownText, splitSearchTerms } from './card-search.mjs';
import { loadRecentWorkspaces, recordRecentWorkspace, removeRecentWorkspace } from './recent-workspaces.mjs';

const extensionDirectory = path.dirname(fileURLToPath(import.meta.url));
const MAX_TOTAL_SCAN_BYTES = 32 * 1024 * 1024;
const MAX_REQUEST_BYTES = 16 * 1024;
const MAX_FEATURES = 500;
const MAX_TICKETS = 5000;
// 对象的更新时间（毫秒）：票面 `Updated` 优先，没有或不可用时回退到文件自身的修改时间。
// 目录时间不作数——目录条目变化不代表内容变化。用毫秒而不是秒，避免票面时间与文件时间
// 落在同一秒时无法分辨先后。
function resolveUpdatedAt(record, fileMtimeMs) {
  return typeof record.fieldUpdatedAt === 'number' ? record.fieldUpdatedAt : Math.round(fileMtimeMs);
}

// 父级时间 = max(父级自身时间, 归属子票的 `updatedAt`)。
// 父级自身时间按「票面 Updated → 文件自身修改时间」定（票面存在时文件时间不参与，否则票面被
// 人工改小就没有意义）；子票更新不一定回写到父票（写回见票 35），因此父级要能被子票带动。
// 全部缺失时保持 null，让排序按并列处理而不是编造时间。
function parentUpdatedAt(parent, children) {
  const candidates = [
    resolveUpdatedAt(parent, parent.fileMtimeMs),
    ...children.map(({ updatedAt }) => updatedAt),
  ];
  let newest = null;
  for (const value of candidates) {
    if (typeof value !== 'number') continue;
    if (newest === null || value > newest) newest = value;
  }
  return newest;
}

function publicObject(record) {
  const keys = [
    'id', 'relativePath', 'featureName', 'ticketNumber', 'kind', 'typeLabel', 'ticketType', 'ticketTypeSource', 'category', 'title', 'description',
    'status', 'statusSource', 'assignee', 'blockedBy', 'blocked', 'labels', 'parentKind', 'parentId',
    'ownershipConfirmed', 'recognition', 'findings', 'childIds', 'childrenKnown', 'progress', 'readError', 'virtual', 'virtualReason', 'contentHash',
    'updatedAt',
  ];
  return Object.fromEntries(keys.filter((key) => key in record).map((key) => [key, record[key]]));
}

function unreadableObject({ id, relativePath, kind, ticketNumber, parentKind, parentId, parentConflict, reason }) {
  const typeLabel = kind === 'spec' ? '规格'
    : kind === 'map' ? '探索地图'
      : '候选票据';
  return {
    id,
    relativePath,
    ...(ticketNumber ? { ticketNumber } : {}),
    kind,
    typeLabel,
    ticketType: null,
    title: ticketNumber ? `#${ticketNumber}` : relativePath.split('/').at(-1),
    description: '文件存在，但正文读取失败；未以缓存内容代替当前文件。',
    status: '未读取',
    statusSource: '',
    assignee: '未读取',
    blockedBy: [],
    labels: [],
    parentKind,
    parentId,
    ownershipConfirmed: kind === 'ticket' && !!parentKind && !!parentId && !parentConflict,
    recognition: '部分识别',
    findings: [reason],
    readError: reason,
    contentHash: null,
    updatedAt: null,
  };
}

function finalizeTicketRecord(parsed, context) {
  const record = { ...parsed, ...context };
  const findings = [
    ...record.findings,
    ...(context.parentIsVirtual && context.virtualReason ? [context.virtualReason] : []),
    ...(context.validTicketFileName ? [] : ['文件名不符合 NN-slug.md 票号约定。']),
  ];
  record.findings = unique(findings);
  if (!context.validTicketFileName && record.recognition === '已识别') {
    record.recognition = '部分识别';
  }
  return record;
}

async function readCandidate(root, scratchRoot, absolutePath, remainingBudget = MAX_TOTAL_SCAN_BYTES) {
  const info = await fs.lstat(absolutePath);
  if (info.size > MAX_MARKDOWN_BYTES) throw new Error('文件超过 1 MiB 读取上限，未读取正文。');
  if (info.size > remainingBudget) throw new Error('本轮扫描已达到 32 MiB 读取上限；此文件未读取。');
  const relativePath = toRelativePath(root, absolutePath);
  const raw = await readSafeMarkdown(root, scratchRoot, relativePath);
  const bytes = Buffer.byteLength(raw, 'utf8');
  if (bytes > remainingBudget) throw new Error('本轮扫描已达到 32 MiB 读取上限；此文件未读取。');
  return { relativePath, raw, bytes, mtimeMs: info.mtimeMs };
}

function hiddenErrorPath(featureName, name) {
  return `.scratch/${featureName}/${name}`;
}

export async function scanWorkspace(root) {
  const result = {
    root,
    scratchPresent: false,
    parents: [],
    tickets: [],
    unowned: [],
    errors: [],
  };
  const internals = new Map();
  const bodies = new Map();
  const errors = result.errors;
  const addError = (relativePath, reason) => errors.push({ relativePath, reason });

  const scratchPath = path.join(root, '.scratch');
  let scratchInfo;
  try {
    scratchInfo = await fs.lstat(scratchPath);
  } catch (error) {
    if (error.code === 'ENOENT') return { result, internals, bodies };
    addError('.scratch', `无法读取约定目录：${error.message}`);
    return { result, internals, bodies };
  }
  if (scratchInfo.isSymbolicLink()) {
    addError('.scratch', '约定目录是符号链接；为避免越界读取已拒绝。');
    return { result, internals, bodies };
  }
  if (!scratchInfo.isDirectory()) {
    addError('.scratch', '约定路径存在，但不是目录。');
    return { result, internals, bodies };
  }

  let scratchRoot;
  try {
    scratchRoot = await fs.realpath(scratchPath);
    if (!isWithin(root, scratchRoot)) {
      addError('.scratch', '约定目录的真实路径越出已确认工作区。');
      return { result, internals, bodies };
    }
    await fs.access(scratchRoot, fsConstants.R_OK | fsConstants.X_OK);
  } catch (error) {
    addError('.scratch', `无法读取约定目录：${error.message}`);
    return { result, internals, bodies };
  }
  result.scratchPresent = true;

  let features;
  try {
    features = await fs.readdir(scratchRoot, { withFileTypes: true });
  } catch (error) {
    addError('.scratch', `无法列出约定目录：${error.message}`);
    return { result, internals, bodies };
  }
  const featureDirs = features.filter((entry) => entry.isDirectory() || entry.isSymbolicLink());
  if (featureDirs.length > MAX_FEATURES) {
    addError('.scratch', `目录数量超过 ${MAX_FEATURES} 上限；扫描不完整。`);
    return { result, internals, bodies };
  }

  let ticketCount = 0;
  let scannedBytes = 0;
  for (const featureEntry of featureDirs) {
    const featurePath = path.join(scratchRoot, featureEntry.name);
    if (featureEntry.isSymbolicLink()) {
      addError(`.scratch/${featureEntry.name}`, '对象目录是符号链接；为避免越界读取已拒绝。');
      continue;
    }
    const candidateParents = [];
    const parentsByKind = new Map();
    const parentCheckErrors = new Map();
    for (const kind of ['spec', 'map']) {
      const fileName = `${kind}.md`;
      const absolutePath = path.join(featurePath, fileName);
      let info;
      try {
        info = await fs.lstat(absolutePath);
      } catch (error) {
        if (error.code !== 'ENOENT') {
          parentCheckErrors.set(kind, error.message);
          addError(hiddenErrorPath(featureEntry.name, fileName), `无法检查文件：${error.message}`);
        }
        continue;
      }
      const relativePath = hiddenErrorPath(featureEntry.name, fileName);
      const id = `parent:${relativePath}`;
      const context = {
        id,
        relativePath,
        kind,
        featureName: featureEntry.name,
        parentKind: null,
        parentId: null,
        parentConflict: false,
      };

      try {
        if (info.isSymbolicLink()) throw new Error('文件是符号链接；为避免越界读取已拒绝。');
        if (!info.isFile()) throw new Error('路径存在，但不是普通文件。');
        const { raw, bytes, mtimeMs } = await readCandidate(root, scratchRoot, absolutePath, MAX_TOTAL_SCAN_BYTES - scannedBytes);
        scannedBytes += bytes;
        const parsed = parseMattMarkdown({ ...context, markdown: raw });
        const record = { ...parsed, ...context, contentHash: hashMarkdown(raw) };
        record.updatedAt = resolveUpdatedAt(parsed, mtimeMs);
        record.fileMtimeMs = mtimeMs;
        candidateParents.push(record);
        parentsByKind.set(kind, record);
        internals.set(id, { ...context, ticketNumbers: [] });
        bodies.set(id, { contentHash: record.contentHash, markdown: raw });
      } catch (error) {
        const record = unreadableObject({ ...context, reason: error.message });
        candidateParents.push(record);
        parentsByKind.set(kind, record);
        internals.set(id, { ...context, ticketNumbers: [] });
        addError(relativePath, error.message);
      }
    }

    result.parents.push(...candidateParents);
    const setChildrenKnown = (known) => {
      for (const parent of candidateParents) parent.childrenKnown = known;
    };
    setChildrenKnown(true);
    const issuesPath = path.join(featurePath, 'issues');
    let issuesInfo;
    try {
      issuesInfo = await fs.lstat(issuesPath);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        addError(hiddenErrorPath(featureEntry.name, 'issues'), `无法检查票据目录：${error.message}`);
        setChildrenKnown(false);
      }
      continue;
    }
    if (issuesInfo.isSymbolicLink()) {
      addError(hiddenErrorPath(featureEntry.name, 'issues'), '票据目录是符号链接；为避免越界读取已拒绝。');
      setChildrenKnown(false);
      continue;
    }
    if (!issuesInfo.isDirectory()) {
      addError(hiddenErrorPath(featureEntry.name, 'issues'), 'issues 路径存在，但不是目录。');
      setChildrenKnown(false);
      continue;
    }

    let issueEntries;
    try {
      issueEntries = await fs.readdir(issuesPath, { withFileTypes: true });
    } catch (error) {
      addError(hiddenErrorPath(featureEntry.name, 'issues'), `无法列出票据目录：${error.message}`);
      setChildrenKnown(false);
      continue;
    }
    const markdownEntries = issueEntries.filter((entry) => /\.md$/i.test(entry.name));
    ticketCount += markdownEntries.length;
    if (ticketCount > MAX_TICKETS) {
      addError('.scratch', `票据数量超过 ${MAX_TICKETS} 上限；扫描不完整。`);
      setChildrenKnown(false);
      break;
    }

    const numbered = markdownEntries.map((entry) => ({
      entry,
      number: parseTicketNumber(entry.name),
    }));
    const counts = new Map();
    for (const item of numbered) {
      if (item.number) counts.set(item.number, (counts.get(item.number) || 0) + 1);
    }
    const duplicateNumbers = new Set([...counts].filter(([, count]) => count > 1).map(([number]) => number));
    const knownNumbers = [
      ...[...counts.keys()],
      ...[...duplicateNumbers].map((number) => `duplicate:${number}`),
    ];

    let virtualParent = null;
    const virtualReasons = [];
    const ensureVirtualParent = (reason) => {
      if (!virtualParent) {
        virtualParent = {
          id: `virtual:${featureEntry.name}`,
          relativePath: `.scratch/${featureEntry.name}`,
          kind: 'virtual-parent',
          typeLabel: '未知父级',
          ticketType: null,
          title: '归属未确定',
          description: '此分组由面板合成，不对应磁盘文件。',
          status: '不适用',
          statusSource: '',
          assignee: '未记录',
          blockedBy: [],
          labels: [],
          parentKind: null,
          parentId: null,
          ownershipConfirmed: false,
          recognition: '部分识别',
          findings: [],
          childIds: [],
          childrenKnown: true,
          virtual: true,
          virtualReason: '',
          contentHash: null,
          // 合成父级只代表归属未定，时间口径与普通对象一致：跟随其归属子票。
          updatedAt: null,
        };
        result.parents.push(virtualParent);
      }
      if (!virtualReasons.includes(reason)) virtualReasons.push(reason);
      return virtualParent.id;
    };

    // 两阶段：第一阶段只读正文；读完整个目录、知道有哪些容器之后再统一算归属。
    const candidates = [];
    for (const { entry, number } of numbered.sort((a, b) => a.entry.name.localeCompare(b.entry.name))) {
      const absolutePath = path.join(issuesPath, entry.name);
      const relativePath = hiddenErrorPath(featureEntry.name, `issues/${entry.name}`);
      const id = `ticket:${relativePath}`;
      const ticketBaseContext = {
        id,
        relativePath,
        kind: 'ticket',
        featureName: featureEntry.name,
        ticketNumber: number,
        duplicateTicketNumber: !!number && duplicateNumbers.has(number),
        ticketNumbers: knownNumbers,
      };

      try {
        if (entry.isSymbolicLink()) throw new Error('票据文件是符号链接；为避免越界读取已拒绝。');
        if (!entry.isFile()) throw new Error('Markdown 路径存在，但不是普通文件。');
        const { raw, bytes, mtimeMs } = await readCandidate(root, scratchRoot, absolutePath, MAX_TOTAL_SCAN_BYTES - scannedBytes);
        scannedBytes += bytes;
        candidates.push({ ...ticketBaseContext, raw, mtimeMs });
      } catch (error) {
        const virtualReason = '无法读取票据正文，无法确定 Type 和归属父对象。';
        const ticketContext = {
          ...ticketBaseContext,
          parentKind: null,
          parentId: ensureVirtualParent(virtualReason),
          parentConflict: false,
          parentIsVirtual: true,
          virtualReason,
          validTicketFileName: !!number,
        };
        const record = finalizeTicketRecord(
          unreadableObject({ ...ticketContext, reason: error.message }),
          ticketContext,
        );
        result.tickets.push(record);
        internals.set(id, ticketContext);
        addError(relativePath, error.message);
      }
    }

    // 第二阶段：归属只来自目录（固定组合）。先看显式 Type 给出的目录，再看目录是否只剩一种容器；
    // 都不成立就落「未知父级」。带归属做唯一一次最终解析，Type / 父级 / ownershipConfirmed 由此一次定下。
    const availableParentKinds = [...parentsByKind.keys()];
    for (const candidate of candidates) {
      const { raw, mtimeMs, ...ticketBaseContext } = candidate;
      const targetParentKind = resolveTicketParentKind({ markdown: raw, kind: 'ticket', availableParentKinds });
      let parentKind = null;
      let parentId = null;
      let virtualReason = null;

      if (targetParentKind) {
        const parent = parentsByKind.get(targetParentKind);
        const fileName = `${targetParentKind}.md`;
        const ticketCategory = targetParentKind === 'spec' ? '实施票' : '决策票';
        if (parent && !parent.readError) {
          parentKind = targetParentKind;
          parentId = parent.id;
        } else if (parentCheckErrors.has(targetParentKind)) {
          virtualReason = `无法检查 ${fileName}；无法归属到${ticketCategory}父对象。`;
        } else if (parent?.readError) {
          virtualReason = `无法读取 ${fileName}；无法归属到${ticketCategory}父对象。`;
        } else {
          virtualReason = `目录缺少 ${fileName}；无法归属到${ticketCategory}父对象。`;
        }
      } else {
        // 归属定不下来时不再解析一遍去读 typeIssue：原因只取决于显式 Type 这一件事。
        virtualReason = unownedReasonFor(raw);
      }
      if (virtualReason) parentId = ensureVirtualParent(virtualReason);
      const ticketContext = {
        ...ticketBaseContext,
        parentKind,
        parentId,
        parentConflict: false,
        parentIsVirtual: !!virtualReason,
        virtualReason,
        validTicketFileName: !!ticketBaseContext.ticketNumber,
      };
      const parsed = parseMattMarkdown({ ...ticketContext, markdown: raw });
      const record = finalizeTicketRecord(parsed, ticketContext);
      record.updatedAt = resolveUpdatedAt(parsed, mtimeMs);
      record.contentHash = hashMarkdown(raw);
      result.tickets.push(record);
      internals.set(ticketContext.id, ticketContext);
      bodies.set(ticketContext.id, { contentHash: record.contentHash, markdown: raw });
    }
    if (virtualParent) virtualParent.virtualReason = virtualReasons.join('；');
  }

  for (const parent of result.parents) parent.childIds = [];
  const parentsById = new Map(result.parents.map((parent) => [parent.id, parent]));
  for (const ticket of result.tickets) {
    const parent = ticket.parentId ? parentsById.get(ticket.parentId) : null;
    if (parent) parent.childIds.push(ticket.id);
    else result.unowned.push(ticket);
  }

  const ticketsByFeature = new Map();
  const objectsByPath = new Map();
  for (const object of [...result.parents, ...result.tickets]) {
    objectsByPath.set(object.relativePath.toLowerCase(), object);
  }
  for (const ticket of result.tickets) {
    if (!ticket.featureName || !ticket.ticketNumber) continue;
    if (!ticketsByFeature.has(ticket.featureName)) ticketsByFeature.set(ticket.featureName, new Map());
    const siblings = ticketsByFeature.get(ticket.featureName);
    const group = siblings.get(ticket.ticketNumber);
    if (group) group.push(ticket);
    else siblings.set(ticket.ticketNumber, [ticket]);
  }
  const deriveBlocked = (record) => !!(record.blockedBy || []).some((reference) => {
    if (reference.includes('/')) {
      const relativePath = reference.startsWith('.scratch/') ? reference : `.scratch/${reference}`;
      if (relativePath.toLowerCase() === record.relativePath.toLowerCase()) return false;
      const dependency = objectsByPath.get(relativePath.toLowerCase());
      if (!dependency) return true;
      return !isCompletedStatus(dependency.status);
    }
    if (reference === record.ticketNumber) return false;
    const group = ticketsByFeature.get(record.featureName)?.get(reference);
    if (!group) return true;
    if (group.length > 1) return false;
    return !isCompletedStatus(group[0].status);
  });
  for (const record of [...result.parents, ...result.tickets]) record.blocked = deriveBlocked(record);

  const ticketsById = new Map(result.tickets.map((ticket) => [ticket.id, ticket]));
  for (const parent of result.parents) {
    const children = parent.childIds.map((id) => ticketsById.get(id)).filter(Boolean);
    parent.updatedAt = parentUpdatedAt(parent, children);
    if (parent.childrenKnown === false) {
      parent.progress = null;
      continue;
    }
    const total = children.length;
    const done = children.filter((child) => isProgressCompleteStatus(child.status)).length;
    parent.progress = { done, total, percent: total ? Math.round((done / total) * 100) : 0 };
  }

  return { result, internals, bodies };
}

function jsonResponse(response, status, value, origin) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  });
  response.end(body);
}

function sendFile(response, body, contentType) {
  response.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  });
  response.end(body);
}

async function readJsonBody(request) {
  const contentType = String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') throw new RequestError(415, '只接受 application/json 请求。');
  const declaredLength = Number(request.headers['content-length'] || 0);
  if (declaredLength > MAX_REQUEST_BYTES) {
    request.resume();
    throw new RequestError(413, '请求内容过大。');
  }

  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_REQUEST_BYTES) throw new RequestError(413, '请求内容过大。');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('请求必须是 JSON 对象。');
    }
    return value;
  } catch (error) {
    throw new RequestError(400, `请求 JSON 无效：${error.message}`);
  }
}

function openWorkspaceDirectory(root) {
  if (process.platform !== 'win32') {
    throw new Error('当前面板宿主不是 Windows，无法通过受支持的文件管理器打开目录。');
  }

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn('explorer.exe', [root], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch (error) {
      reject(new Error(`无法启动 Windows 文件资源管理器：${error.message}`));
      return;
    }
    child.once('error', (error) => {
      reject(new Error(`无法启动 Windows 文件资源管理器：${error.message}`));
    });
    child.once('spawn', () => resolve());
  });
}

function openMarkdownInVSCode(absolutePath) {
  if (process.platform !== 'win32') {
    throw new Error('当前面板宿主不是 Windows，无法通过受支持的方式在 VS Code 中打开文件。');
  }
  const target = `vscode://file${pathToFileURL(absolutePath).pathname}`;
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn('explorer.exe', [target], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch (error) {
      reject(new Error(`无法启动 VS Code 文件 URI：${error.message}`));
      return;
    }
    child.once('error', (error) => reject(new Error(`无法启动 VS Code 文件 URI：${error.message}`)));
    child.once('spawn', resolve);
  });
}

const DEFAULT_MAX_TAB_INSTANCES = 20;
const INSTANCE_ID_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/;

function createWorkspaceState() {
  return {
    root: null,
    refreshRoot: null,
    snapshot: null,
    snapshotError: null,
    internals: new Map(),
    bodies: new Map(),
    workspaceSource: null,
    workspaceMessage: null,
    queue: Promise.resolve(),
  };
}

function resetWorkspaceState(instance) {
  instance.root = null;
  instance.refreshRoot = null;
  instance.snapshot = null;
  instance.snapshotError = null;
  instance.internals.clear();
  instance.bodies.clear();
  instance.workspaceSource = null;
  instance.workspaceMessage = null;
}

function isAllowedQuery(request, url) {
  if (!url.search) return true;
  if (request.method !== 'GET' || url.pathname !== '/') return false;
  const keys = [...url.searchParams.keys()];
  return keys.length === 1 && keys[0] === 'root';
}

export async function createPanelServer({
  sessionWorkingDirectory,
  openDirectory = openWorkspaceDirectory,
  openFile = openMarkdownInVSCode,
  promptConfigDirectory = extensionDirectory,
  recentWorkspacesDirectory = extensionDirectory,
  skillDirectory = extensionDirectory,
  port = 0,
  maxTabInstances = DEFAULT_MAX_TAB_INSTANCES,
} = {}) {
  if (typeof openDirectory !== 'function') throw new TypeError('openDirectory 必须是函数。');
  if (typeof openFile !== 'function') throw new TypeError('openFile 必须是函数。');
  if (typeof recentWorkspacesDirectory !== 'string' || !recentWorkspacesDirectory.trim()) {
    throw new TypeError('recentWorkspacesDirectory 必须是非空路径字符串。');
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new TypeError('port 必须是 0 到 65535 之间的整数。');
  }
  if (!Number.isInteger(maxTabInstances) || maxTabInstances < 1) {
    throw new TypeError('maxTabInstances 必须是大于等于 1 的整数。');
  }
  const promptConfiguration = await loadPromptConfiguration(promptConfigDirectory);
  const promptState = {
    promptConfigDirectory,
    promptTemplateConfig: promptConfiguration.config,
    promptTemplateNotice: promptConfiguration.notice,
  };
  let defaultWorkingDirectory = sessionWorkingDirectory;
  const defaultInstance = createWorkspaceState();
  const tabInstances = new Map();
  const page = await fs.readFile(path.join(extensionDirectory, 'index.html'));
  const client = await fs.readFile(path.join(extensionDirectory, 'client.js'));
  const styles = await fs.readFile(path.join(extensionDirectory, 'styles.css'));
  const prompts = await fs.readFile(path.join(extensionDirectory, 'prompts.mjs'));
  const promptOverrides = await fs.readFile(path.join(extensionDirectory, 'prompt-overrides.mjs'));
  const actions = await fs.readFile(path.join(extensionDirectory, 'actions.mjs'));
  const actionTemplates = await fs.readFile(path.join(extensionDirectory, 'action-templates.mjs'));
  const markdown = await fs.readFile(path.join(extensionDirectory, 'markdown.mjs'));
  const refreshChange = await fs.readFile(path.join(extensionDirectory, 'refresh-change.mjs'));
  const cardFilter = await fs.readFile(path.join(extensionDirectory, 'card-filter.mjs'));
  const groupOrder = await fs.readFile(path.join(extensionDirectory, 'group-order.mjs'));
  // 浏览器端唯一一份检索规范化；漏挂它会令 card-filter.mjs 的依赖解析失败、整个 client.js 不执行。
  const cardSearch = await fs.readFile(path.join(extensionDirectory, 'card-search.mjs'));
  const cardSearchState = await fs.readFile(path.join(extensionDirectory, 'card-search-state.mjs'));
  // 防抖模块同样是 client.js 的静态依赖：漏挂它会让整份 client.js 不执行。
  const cardSearchDebounce = await fs.readFile(path.join(extensionDirectory, 'card-search-debounce.mjs'));
  // 预览高亮的切分规则也要挂：client.js 静态 import 它。
  const markdownHighlight = await fs.readFile(path.join(extensionDirectory, 'markdown-highlight.mjs'));
  // Enter 导航与预览退出的判定同属 client.js 的静态依赖，漏挂它同样会让整份 client.js 不执行。
  const cardSearchKeyboard = await fs.readFile(path.join(extensionDirectory, 'card-search-keyboard.mjs'));
  // 滚动条几何（#09/#10）同样是 client.js 的静态依赖，漏挂整份 client.js 不执行。
  const scrollbarMetrics = await fs.readFile(path.join(extensionDirectory, 'scrollbar-metrics.mjs'));
  // 轨道宽度只在这一处共享（#09 量、#10 画刻度），同样是 client.js 的静态依赖。
  const tickRailState = await fs.readFile(path.join(extensionDirectory, 'tick-rail-state.mjs'));
  // 单服务多标签页实例标识、?root= 同步与标题格式化；client.js 静态依赖。
  const tabInstance = await fs.readFile(path.join(extensionDirectory, 'tab-instance.mjs'));
  // 展开子票左侧「回到父票」浮动按钮的几何判定；client.js 静态依赖。
  const backToParent = await fs.readFile(path.join(extensionDirectory, 'back-to-parent.mjs'));
  // 诊断期模块自检；与 index.html 的引用同时移除。
  const modulePreflight = await fs.readFile(path.join(extensionDirectory, 'module-preflight.mjs'));

  let server;
  let origin;
  const enqueueOn = (instance, operation) => {
    const result = instance.queue.then(operation, operation);
    instance.queue = result.then(() => undefined, () => undefined);
    return result;
  };

  const readInstanceId = (request) => {
    const raw = request.headers['x-panel-instance'];
    if (raw === undefined) return null;
    if (Array.isArray(raw)) throw new RequestError(400, '标签页实例标识无效。');
    const value = String(raw).trim();
    if (!value) return null;
    if (!INSTANCE_ID_PATTERN.test(value)) {
      throw new RequestError(400, '标签页实例标识无效。');
    }
    return value;
  };

  const touchTabInstance = (id) => {
    const existing = tabInstances.get(id);
    if (!existing) return null;
    tabInstances.delete(id);
    tabInstances.set(id, existing);
    return existing;
  };

  const getOrCreateTabInstance = (id) => {
    const existing = touchTabInstance(id);
    if (existing) return { instance: existing, created: false };
    while (tabInstances.size >= maxTabInstances) {
      const oldestKey = tabInstances.keys().next().value;
      tabInstances.delete(oldestKey);
    }
    const created = createWorkspaceState();
    tabInstances.set(id, created);
    return { instance: created, created: true };
  };

  const resolveExistingInstance = (request) => {
    const id = readInstanceId(request);
    if (!id) return defaultInstance;
    const existing = touchTabInstance(id);
    if (!existing) {
      const error = new RequestError(409, '当前标签页会话已过期或服务已重启，请刷新页面或重新选择工作区目录。');
      error.code = 'INSTANCE_EXPIRED';
      throw error;
    }
    return existing;
  };

  const renderSnapshot = (instance = defaultInstance) => ({
    root: instance.root,
    refreshAvailable: !!(instance.root || instance.refreshRoot),
    workspaceSource: instance.workspaceSource,
    workspaceMessage: instance.workspaceMessage,
    scratchPresent: instance.snapshot?.scratchPresent ?? false,
    parents: (instance.snapshot?.parents ?? []).map(publicObject),
    tickets: (instance.snapshot?.tickets ?? []).map(publicObject),
    unowned: (instance.snapshot?.unowned ?? []).map(publicObject),
    errors: instance.snapshot?.errors ?? (instance.snapshotError ? [instance.snapshotError] : []),
    promptTemplates: promptState.promptTemplateConfig,
    promptTemplateNotice: promptState.promptTemplateNotice,
  });

  const reloadPromptConfiguration = async () => {
    try {
      const loaded = await loadPromptConfiguration(promptState.promptConfigDirectory);
      promptState.promptTemplateConfig = loaded.config;
      promptState.promptTemplateNotice = loaded.notice;
      return loaded;
    } catch (error) {
      throw new RequestError(500, `提示词模板配置加载失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const applySessionWorkspace = (instance, workingDirectory) => enqueueOn(instance, async () => {
    resetWorkspaceState(instance);

    if (typeof workingDirectory !== 'string' || !workingDirectory.trim()) {
      instance.workspaceMessage = 'SDK 未提供当前会话工作目录（session.workingDirectory）；可手动选择并确认目录，包括空项目。';
      return renderSnapshot(instance);
    }

    let root;
    try {
      root = await validateWorkspaceRoot(workingDirectory);
    } catch (error) {
      instance.workspaceMessage = `当前会话工作目录不可用：${error.message} 可手动选择并确认目录，包括空项目。`;
      return renderSnapshot(instance);
    }

    instance.refreshRoot = root;
    let scanned;
    try {
      scanned = await scanWorkspace(root);
    } catch (error) {
      instance.workspaceMessage = `无法安全读取当前会话工作目录下的 .scratch：${error.message} 可手动选择并确认目录，包括空项目。`;
      return renderSnapshot(instance);
    }

    const scratchError = scanned.result.errors.find((item) => item.relativePath === '.scratch');
    if (!scanned.result.scratchPresent) {
      instance.workspaceMessage = scratchError
        ? `无法安全使用当前会话工作目录下的 .scratch：${scratchError.reason} 可手动选择并确认目录，包括空项目。`
        : '当前会话工作目录下不存在 .scratch；可手动选择并确认目录，包括空项目。';
      return renderSnapshot(instance);
    }

    instance.root = root;
    instance.snapshot = scanned.result;
    instance.internals = scanned.internals;
    instance.bodies = scanned.bodies;
    instance.workspaceSource = 'automatic';
    return renderSnapshot(instance);
  });

  const setSessionWorkspace = (workingDirectory) => {
    defaultWorkingDirectory = workingDirectory;
    return applySessionWorkspace(defaultInstance, workingDirectory);
  };

  // 三条接口都要「把已记录根重新校验成真实路径，且必须与记录值一致」；这是同一件事，只写一遍。
  const resolveConfirmedRoot = async (instance, mismatchMessage) => {
    if (!instance.root) throw new RequestError(409, '请先选择或自动识别当前工作区目录。');
    const recordedRoot = instance.root;
    const root = await validateWorkspaceRoot(recordedRoot);
    if (root !== recordedRoot) throw new RequestError(409, mismatchMessage);
    return root;
  };

  const handle = async (request, response) => {
    const host = request.headers.host;
    const remote = request.socket.remoteAddress;
    if (host !== new URL(origin).host
      || !['127.0.0.1', '::ffff:127.0.0.1'].includes(remote)) {
      throw new RequestError(403, '拒绝非本地面板请求。');
    }

    let url;
    try {
      url = new URL(request.url, origin);
    } catch {
      throw new RequestError(400, '请求路径无效。');
    }
    if (url.origin !== origin || url.hash || !isAllowedQuery(request, url)) {
      throw new RequestError(400, '请求来源或路径无效。');
    }

    if (request.method === 'GET') {
      if (url.pathname === '/') return sendFile(response, page, 'text/html; charset=utf-8');
      if (url.pathname === '/client.js') return sendFile(response, client, 'text/javascript; charset=utf-8');
      if (url.pathname === '/styles.css') return sendFile(response, styles, 'text/css; charset=utf-8');
      if (url.pathname === '/prompts.mjs') return sendFile(response, prompts, 'text/javascript; charset=utf-8');
      if (url.pathname === '/prompt-overrides.mjs') return sendFile(response, promptOverrides, 'text/javascript; charset=utf-8');
      if (url.pathname === '/actions.mjs') return sendFile(response, actions, 'text/javascript; charset=utf-8');
      if (url.pathname === '/action-templates.mjs') return sendFile(response, actionTemplates, 'text/javascript; charset=utf-8');
      if (url.pathname === '/markdown.mjs') return sendFile(response, markdown, 'text/javascript; charset=utf-8');
      if (url.pathname === '/refresh-change.mjs') return sendFile(response, refreshChange, 'text/javascript; charset=utf-8');
      if (url.pathname === '/card-filter.mjs') return sendFile(response, cardFilter, 'text/javascript; charset=utf-8');
      // card-filter 的静态依赖；漏挂会让整份模块图不执行，卡片区一片空白。
      if (url.pathname === '/group-order.mjs') return sendFile(response, groupOrder, 'text/javascript; charset=utf-8');
      if (url.pathname === '/card-search.mjs') return sendFile(response, cardSearch, 'text/javascript; charset=utf-8');
      if (url.pathname === '/card-search-state.mjs') return sendFile(response, cardSearchState, 'text/javascript; charset=utf-8');
      if (url.pathname === '/card-search-debounce.mjs') return sendFile(response, cardSearchDebounce, 'text/javascript; charset=utf-8');
      if (url.pathname === '/markdown-highlight.mjs') return sendFile(response, markdownHighlight, 'text/javascript; charset=utf-8');
      if (url.pathname === '/card-search-keyboard.mjs') return sendFile(response, cardSearchKeyboard, 'text/javascript; charset=utf-8');
      if (url.pathname === '/scrollbar-metrics.mjs') return sendFile(response, scrollbarMetrics, 'text/javascript; charset=utf-8');
      if (url.pathname === '/tick-rail-state.mjs') return sendFile(response, tickRailState, 'text/javascript; charset=utf-8');
      if (url.pathname === '/tab-instance.mjs') return sendFile(response, tabInstance, 'text/javascript; charset=utf-8');
      if (url.pathname === '/back-to-parent.mjs') return sendFile(response, backToParent, 'text/javascript; charset=utf-8');
      // 诊断期模块自检：定位完成后连同 index.html 的引用一起删除。
      if (url.pathname === '/module-preflight.mjs') return sendFile(response, modulePreflight, 'text/javascript; charset=utf-8');
      if (url.pathname === '/api/skills') {
        try {
          return jsonResponse(response, 200, { skills: await loadSkillCatalog(skillDirectory) }, origin);
        } catch (error) {
          throw new RequestError(500, error instanceof Error ? error.message : String(error));
        }
      }
      const skillDetail = /^\/api\/skills\/([^/]+)\/([^/]+)$/.exec(url.pathname);
      if (skillDetail) {
        const [, rawName, rawLang] = skillDetail;
        try {
          return jsonResponse(
            response,
            200,
            await loadSkillBody(skillDirectory, decodeURIComponent(rawName), decodeURIComponent(rawLang)),
            origin,
          );
        } catch (error) {
          throw new RequestError(404, error instanceof Error ? error.message : String(error));
        }
      }
      if (url.pathname === '/api/session') {
        const instanceId = readInstanceId(request);
        if (!instanceId) {
          const snapshot = await enqueueOn(defaultInstance, () => renderSnapshot(defaultInstance));
          return jsonResponse(response, 200, snapshot, origin);
        }
        const { instance, created } = getOrCreateTabInstance(instanceId);
        const snapshot = created
          ? await applySessionWorkspace(instance, defaultWorkingDirectory)
          : await enqueueOn(instance, () => renderSnapshot(instance));
        return jsonResponse(response, 200, snapshot, origin);
      }
      if (url.pathname === '/api/prompt-template-config') {
        await reloadPromptConfiguration();
        return jsonResponse(response, 200, {
          config: promptState.promptTemplateConfig,
          notice: promptState.promptTemplateNotice,
        }, origin);
      }
      if (url.pathname === '/api/prompt-templates') {
        await reloadPromptConfiguration();
        return jsonResponse(response, 200, {
          templateSetVersion: promptState.promptTemplateConfig.templateSetVersion,
          config: promptState.promptTemplateConfig,
          items: listPromptTemplates(promptState.promptTemplateConfig),
          notice: promptState.promptTemplateNotice,
          fileName: PROMPT_CONFIGURATION_FILENAME,
          filePath: path.resolve(promptConfigDirectory, PROMPT_CONFIGURATION_FILENAME),
        }, origin);
      }
      if (url.pathname === '/api/recent-workspaces') {
        const workspaces = await loadRecentWorkspaces(recentWorkspacesDirectory);
        return jsonResponse(response, 200, { workspaces }, origin);
      }
      throw new RequestError(404, '请求资源不存在。');
    }

    if (request.method !== 'POST') throw new RequestError(405, '该请求方法不可用。');
    if (request.headers.origin !== origin) {
      throw new RequestError(403, '拒绝跨来源读取本地文件。');
    }
    const fetchSite = request.headers['sec-fetch-site'];
    if (fetchSite && fetchSite !== 'same-origin') {
      throw new RequestError(403, '拒绝非同源页面读取本地文件。');
    }
    const body = await readJsonBody(request);

    if (url.pathname === '/api/instance/release') {
      const headerId = readInstanceId(request);
      let bodyId = null;
      if (body.instanceId !== undefined) {
        const trimmed = typeof body.instanceId === 'string' ? body.instanceId.trim() : '';
        if (!trimmed || !INSTANCE_ID_PATTERN.test(trimmed)) {
          throw new RequestError(400, '标签页实例标识无效。');
        }
        bodyId = trimmed;
      }
      const targetId = bodyId || headerId;
      const released = targetId ? tabInstances.delete(targetId) : false;
      return jsonResponse(response, 200, { released }, origin);
    }

    if (url.pathname === '/api/prompt-templates/preview') {
      if (typeof body.id !== 'string' || typeof body.text !== 'string') {
        throw new RequestError(400, '预览请求必须包含模板标识和正文。');
      }
      const latest = await reloadPromptConfiguration();
      if (latest.notice) {
        throw new RequestError(409, `模板集版本已更新并重置；请重新打开编辑器后再预览。${latest.notice}`);
      }
      try {
        const text = previewPromptTemplate(body.id, body.text, promptState.promptTemplateConfig);
        return jsonResponse(response, 200, { text }, origin);
      } catch (error) {
        throw new RequestError(400, error instanceof Error ? error.message : String(error));
      }
    }

    if (url.pathname === '/api/prompt-templates/save') {
      if (typeof body.id !== 'string' || typeof body.text !== 'string') {
        throw new RequestError(400, '保存请求必须包含模板标识和正文。');
      }
      const latest = await reloadPromptConfiguration();
      if (latest.notice) {
        throw new RequestError(409, `模板集版本已更新并重置；请重新打开编辑器后再保存。${latest.notice}`);
      }
      try {
        validatePromptTemplate(body.id, body.text, promptState.promptTemplateConfig);
      } catch (error) {
        throw new RequestError(400, error instanceof Error ? error.message : String(error));
      }
      try {
        promptState.promptTemplateConfig = await savePromptTemplate(
          promptState.promptConfigDirectory,
          body.id,
          body.text,
        );
        promptState.promptTemplateNotice = null;
        return jsonResponse(response, 200, {
          config: promptState.promptTemplateConfig,
          items: listPromptTemplates(promptState.promptTemplateConfig),
        }, origin);
      } catch (error) {
        throw new RequestError(500, `保存失败；上一次有效配置保持不变：${error instanceof Error ? error.message : String(error)}`);
      }
    }

    if (url.pathname === '/api/refresh') {
      const instance = resolveExistingInstance(request);
      return enqueueOn(instance, async () => {
        const recordedRoot = instance.root || instance.refreshRoot;
        if (!recordedRoot) throw new RequestError(409, '请先选择或自动识别当前工作区目录。');
        try {
          const root = await validateWorkspaceRoot(recordedRoot);
          if (root !== recordedRoot) throw new Error('目录真实路径已变化；为避免刷新其他目录，已拒绝本次扫描。');
          const { result, internals, bodies } = await scanWorkspace(root);
          instance.refreshRoot = root;
          instance.snapshotError = null;
          if (!result.scratchPresent && !instance.root) {
            const scratchError = result.errors.find((item) => item.relativePath === '.scratch');
            instance.snapshot = null;
            instance.internals.clear();
            instance.bodies.clear();
            instance.workspaceMessage = scratchError
              ? `无法安全使用当前会话工作目录下的 .scratch：${scratchError.reason} 可修复后刷新重试。`
              : '当前会话工作目录下仍不存在 .scratch；初始化后可再次刷新。';
            return jsonResponse(response, 200, renderSnapshot(instance), origin);
          }
          instance.root = root;
          instance.snapshot = result;
          instance.internals = internals;
          instance.bodies = bodies;
          instance.workspaceMessage = null;
          if (!instance.workspaceSource) instance.workspaceSource = 'automatic';
          return jsonResponse(response, 200, renderSnapshot(instance), origin);
        } catch (error) {
          instance.snapshot = null;
          instance.internals.clear();
          instance.bodies.clear();
          const detail = error instanceof Error ? error.message : String(error);
          instance.snapshotError = {
            relativePath: '.scratch',
            reason: `刷新失败；当前扫描结果不可用：${detail}`,
          };
          return jsonResponse(response, 500, {
            error: `刷新失败；当前扫描结果不可用：${detail}`,
          }, origin);
        }
      });
    }

    if (url.pathname === '/api/open-workspace') {
      const instance = resolveExistingInstance(request);
      return enqueueOn(instance, async () => {
        let root;
        try {
          root = await resolveConfirmedRoot(instance, '当前目录真实路径已变化；为避免打开其他目录，已拒绝本次操作。');
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          return jsonResponse(response, error.status || 409, {
            error: error.status === 409 ? detail : `当前已选目录不可用，未尝试打开其他路径：${detail}`,
          }, origin);
        }
        try {
          await openDirectory(root);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          return jsonResponse(response, 500, {
            error: `无法打开当前已选目录：${detail}`,
          }, origin);
        }
        return jsonResponse(response, 200, {
          root,
          requested: true,
          message: '已向 Windows 文件资源管理器发送打开请求。',
        }, origin);
      });
    }

    if (url.pathname === '/api/open-file') {
      const instance = resolveExistingInstance(request);
      return enqueueOn(instance, async () => {
        if (!instance.root || !instance.snapshot) throw new RequestError(409, '请先自动加载或手动选择工作区目录。');
        if (typeof body.id !== 'string') throw new RequestError(400, 'Markdown 对象标识无效。');
        const current = [...instance.snapshot.parents, ...instance.snapshot.tickets]
          .find((record) => record.id === body.id);
        const context = instance.internals.get(body.id);
        if (!current || !context) throw new RequestError(404, '对象不在当前工作区扫描结果中；请刷新或重新选择目录。');
        if (current.virtual) throw new RequestError(409, '该分组由面板合成，没有可打开的 Markdown 文件。');

        try {
          const root = await resolveConfirmedRoot(instance, '当前目录真实路径已变化；为避免打开其他目录，已拒绝本次操作。');
          const scratchRoot = path.join(root, '.scratch');
          const realScratch = await fs.realpath(scratchRoot);
          await readSafeMarkdown(root, realScratch, context.relativePath);
          const filePath = await fs.realpath(path.join(root, ...context.relativePath.split('/')));
          if (!isWithin(root, filePath) || !isWithin(realScratch, filePath)) {
            throw new RequestError(409, 'Markdown 文件真实路径已越出当前工作区的 .scratch 子树。');
          }
          await openFile(filePath);
          return jsonResponse(response, 200, {
            relativePath: context.relativePath,
            requested: true,
            message: '已请求在 VS Code 中打开 Markdown 文件。',
          }, origin);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          return jsonResponse(response, error.status || 500, {
            error: `无法在 VS Code 中打开 Markdown 文件：${detail}`,
          }, origin);
        }
      });
    }

    if (url.pathname === '/api/handoff') {
      const instance = resolveExistingInstance(request);
      return enqueueOn(instance, async () => {
        let root;
        try {
          root = await resolveConfirmedRoot(instance, '当前目录真实路径已变化；为避免读取其他目录，已拒绝本次操作。');
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          return jsonResponse(response, error.status || 409, {
            error: error.status === 409 ? detail : `当前已选目录不可用：${detail}`,
          }, origin);
        }
        try {
          const found = await findLatestHandoffDocument(root);
          return jsonResponse(response, 200, found, origin);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          return jsonResponse(response, 500, { error: detail }, origin);
        }
      });
    }

    if (url.pathname === '/api/list-directories') {
      const instanceId = readInstanceId(request);
      const instance = instanceId ? (touchTabInstance(instanceId) ?? defaultInstance) : defaultInstance;
      const requested = typeof body.path === 'string' ? body.path : '';
      const listing = await listLocalDirectories(requested, [instance.root, instance.refreshRoot]);
      return jsonResponse(response, 200, listing, origin);
    }

    if (url.pathname === '/api/recent-workspaces/remove') {
      if (typeof body.root !== 'string' || !body.root.trim()) {
        throw new RequestError(400, '工作区目录路径无效。');
      }
      const workspaces = await removeRecentWorkspace(recentWorkspacesDirectory, body.root);
      return jsonResponse(response, 200, { workspaces }, origin);
    }

    if (url.pathname === '/api/select-root') {
      const instanceId = readInstanceId(request);
      if (instanceId && !tabInstances.has(instanceId)) {
        // 新标签页传入非法目录时先校验，避免在满额时挤掉健康标签页的 LRU 槽位。
        await validateWorkspaceRoot(body.root);
      }
      const instance = instanceId ? getOrCreateTabInstance(instanceId).instance : defaultInstance;
      return enqueueOn(instance, async () => {
        resetWorkspaceState(instance);
        const root = await validateWorkspaceRoot(body.root);
        instance.refreshRoot = root;
        const { result, internals, bodies } = await scanWorkspace(root);
        instance.root = root;
        instance.snapshot = result;
        instance.internals = internals;
        instance.bodies = bodies;
        instance.workspaceSource = 'manual';
        instance.workspaceMessage = null;
        let recentWorkspaces = [];
        try {
          recentWorkspaces = await recordRecentWorkspace(recentWorkspacesDirectory, root);
        } catch {
          recentWorkspaces = await loadRecentWorkspaces(recentWorkspacesDirectory);
        }
        return jsonResponse(response, 200, { ...renderSnapshot(instance), recentWorkspaces }, origin);
      });
    }

    if (url.pathname === '/api/read') {
      const instance = resolveExistingInstance(request);
      return enqueueOn(instance, async () => {
        if (!instance.root || !instance.snapshot) throw new RequestError(409, '请先自动加载或手动选择工作区目录。');
        if (typeof body.id !== 'string') throw new RequestError(400, '预览对象标识无效。');
        const context = instance.internals.get(body.id);
        const current = [...instance.snapshot.parents, ...instance.snapshot.tickets]
          .find((record) => record.id === body.id);
        if (!current) throw new RequestError(404, '对象不在当前工作区扫描结果中；请刷新或重新选择目录。');
        if (current.virtual) {
          return jsonResponse(response, 200, {
            object: publicObject(current),
            unavailable: true,
            message: `该父级由面板合成，无对应文件。${current.virtualReason || ''}`,
          }, origin);
        }
        if (!context) throw new RequestError(404, '对象不在当前工作区扫描结果中；请刷新或重新选择目录。');

        const scratchRoot = path.join(instance.root, '.scratch');
        try {
          const realScratch = await fs.realpath(scratchRoot);
          const markdown = await readSafeMarkdown(instance.root, realScratch, context.relativePath);
          const parsed = parseMattMarkdown({ ...context, markdown });
          const scanFacts = Object.fromEntries(
            ['childIds', 'childrenKnown', 'progress', 'blocked']
              .filter((key) => key in current)
              .map((key) => [key, current[key]]),
          );
          const record = context.kind === 'ticket'
            ? { ...finalizeTicketRecord(parsed, context), ...scanFacts }
            : {
              ...parsed,
              id: context.id,
              relativePath: context.relativePath,
              parentId: context.parentId,
              ...scanFacts,
            };
          const contentHash = hashMarkdown(markdown);
          record.contentHash = contentHash;
          instance.bodies.set(current.id, { contentHash, markdown });
          return jsonResponse(response, 200, { object: publicObject(record), markdown, contentHash }, origin);
        } catch (error) {
          return jsonResponse(response, 200, {
            object: publicObject(current),
            unavailable: true,
            message: `当前文件不可读取：${error.message}`,
          }, origin);
        }
      });
    }

    // 检索端点只回数值：不把正文、片段或偏移下发给浏览器。
    if (url.pathname === '/api/search') {
      const instance = resolveExistingInstance(request);
      return enqueueOn(instance, async () => {
        if (!instance.root || !instance.snapshot) throw new RequestError(409, '请先自动加载或手动选择工作区目录。');
        if (typeof body.text !== 'string') throw new RequestError(400, '检索文本无效。');
        if (body.ids !== undefined && (!Array.isArray(body.ids) || body.ids.some((id) => typeof id !== 'string'))) {
          throw new RequestError(400, '目标 id 集合必须是字符串数组。');
        }
        const terms = splitSearchTerms(body.text);
        const hits = {};
        let totalHits = 0;
        let unreadable = 0;
        const targets = body.ids === undefined ? null : new Set(body.ids);
        for (const item of [...instance.snapshot.parents, ...instance.snapshot.tickets]) {
          const cached = instance.bodies.get(item.id);
          if (!cached) {
            // 虚拟父级没有文件；可读对象的正文都在缓存里，缺条目即不可读。
            if (!item.virtual) unreadable += 1;
            continue;
          }
          if (!hasSearchTerms(terms)) continue;
          const count = countBodyHits(searchableMarkdownText(cached.markdown), terms);
          totalHits += count;
          if (count > 0 && (!targets || targets.has(item.id))) hits[item.id] = count;
        }
        return jsonResponse(response, 200, { hits, totalHits, unreadable }, origin);
      });
    }

    throw new RequestError(404, '请求接口不存在。');
  };

  server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const status = error instanceof RequestError ? error.status : 500;
      const payload = {
        error: error instanceof RequestError ? error.message : '面板请求失败；未将读取失败显示为空项目。',
      };
      if (error instanceof RequestError && error.code) payload.code = error.code;
      jsonResponse(response, status, payload, origin);
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    await new Promise((resolve) => server.close(resolve));
    throw new Error('无法取得本地面板监听地址。');
  }
  origin = `http://127.0.0.1:${address.port}`;

  try {
    await setSessionWorkspace(sessionWorkingDirectory);
  } catch (error) {
    await new Promise((resolve) => server.close(() => resolve()));
    throw error;
  }

  return {
    url: `${origin}/`,
    getRoot: async () => {
      if (!defaultInstance.root) return null;
      try {
        const root = await validateWorkspaceRoot(defaultInstance.root);
        return root === defaultInstance.root ? root : null;
      } catch {
        return null;
      }
    },
    setSessionWorkspace,
    close: async () => {
      if (!server.listening) return;
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    },
  };
}
