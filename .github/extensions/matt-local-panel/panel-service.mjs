import { spawn } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  resolveTicketParentKind, parseMattMarkdown, parseTicketNumber,
  isCompletedStatus, isProgressCompleteStatus, parentKindForType, unownedReasonFor,
} from './markdown.mjs';
import {
  MAX_MARKDOWN_BYTES, RequestError, findLatestHandoffDocument, hashMarkdown,
  isWithin, listLocalDirectories, readSafeMarkdown, toRelativePath, unique, validateWorkspaceRoot,
} from './workspace.mjs';
import {
  PROMPT_CONFIGURATION_FILENAME, listPromptTemplates, loadPromptConfiguration,
  previewPromptTemplate as renderPromptPreview, savePromptTemplate as persistPromptTemplate,
  validatePromptTemplate,
} from './prompt-templates.mjs';
import { loadSkillCatalog, loadSkillBody, probeSkillEnvironment, resolveInstalledSkillReference } from './skills.mjs';
import { countFeatureResearchDocs, discoverProjectDocs, readProjectDoc, resolveProjectDocFile } from './project-docs.mjs';
import { countBodyHits, hasSearchTerms, searchableMarkdownText, splitSearchTerms } from './card-search.mjs';
import { loadRecentWorkspaces, recordRecentWorkspace, removeRecentWorkspace as deleteRecentWorkspace } from './recent-workspaces.mjs';
import {
  resetProjectOrder as persistResetProjectOrder,
  resolveProjectOrder,
  saveProjectOrder as persistProjectOrder,
  validateProjectOrderSubmission,
} from './project-order.mjs';
import { projectCandidates, projectRootKey } from './project-tabs.mjs';
import { resolvePanelDataDirectory } from './data-directory.mjs';
import { loadUiPreferences, saveUiPreferences as persistUiPreferences } from './ui-preferences.mjs';
import { writeSystemClipboard } from './system-clipboard.mjs';
import {
  GIT_MAX_CONCURRENCY,
  getGitCommitDetail as queryGitCommitDetail,
  getGitCommitFileDiff as queryGitCommitFileDiff,
  getGitDiff as queryGitDiff,
  countProjectChanges, getGitStatus as queryGitStatus,
  listGitCommits as queryGitCommits,
  resolveOpenableGitFile,
} from './git-readonly.mjs';
import {
  getCommitLinks as queryGitCommitLinks,
  getTicketLinks as queryGitTicketLinks,
} from './commit-ticket-links.mjs';
import {
  availableRefs as availableTodoRefs,
  createTodo as createTodoFile,
  deletePanelTodo,
  patchTodo as patchTodoFile,
  readTodos as readTodoFile,
} from './todo-store.mjs';

const extensionDirectory = path.dirname(fileURLToPath(import.meta.url));
const MAX_TOTAL_SCAN_BYTES = 32 * 1024 * 1024;
const MAX_FEATURES = 500;
const MAX_TICKETS = 5000;

export const DEFAULT_MAX_TAB_INSTANCES = 20;
export const DEFAULT_IDLE_INSTANCE_TTL_MS = 30 * 60 * 1000;
export const INSTANCE_ID_PATTERN = /^[a-zA-Z0-9._-]{1,128}$/;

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

function recomputeSnapshotRelations(snapshot) {
  const ticketsByFeature = new Map();
  const objectsByPath = new Map();
  for (const object of [...snapshot.parents, ...snapshot.tickets]) {
    objectsByPath.set(object.relativePath.toLowerCase(), object);
  }
  for (const ticket of snapshot.tickets) {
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
  for (const record of [...snapshot.parents, ...snapshot.tickets]) record.blocked = deriveBlocked(record);

  const ticketsById = new Map(snapshot.tickets.map((ticket) => [ticket.id, ticket]));
  for (const parent of snapshot.parents) {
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
}

function publicObject(record) {
  const keys = [
    'id', 'relativePath', 'featureName', 'ticketNumber', 'kind', 'ticketType', 'ticketTypeSource', 'category', 'title', 'description',
    'status', 'statusSource', 'assignee', 'blockedBy', 'blocked', 'labels', 'parentKind', 'parentId',
    'ownershipConfirmed', 'recognition', 'findings', 'childIds', 'childrenKnown', 'progress', 'readError', 'virtual', 'virtualReason', 'contentHash',
    'researchDocCount', 'updatedAt',
  ];
  return Object.fromEntries(keys.filter((key) => key in record).map((key) => [key, record[key]]));
}

function unreadableObject({ id, relativePath, kind, ticketNumber, parentKind, parentId, parentConflict, reason }) {
  return {
    id,
    relativePath,
    ...(ticketNumber ? { ticketNumber } : {}),
    kind,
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

export function countProjectTasks({ parents, tickets, errors }) {
  if (errors.length || parents.some(item => item.readError) || tickets.some(item => item.readError)) return null;
  return {
    parents: parents.filter(item => !item.virtual && !isCompletedStatus(item.status)).length,
    tickets: tickets.filter(item => parentKindForType(item.ticketType) && !isCompletedStatus(item.status)).length,
  };
}

export async function scanWorkspace(root, { countsOnly = false } = {}) {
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
        const record = { ...parsed, ...context, contentHash: countsOnly ? null : hashMarkdown(raw) };
        record.updatedAt = resolveUpdatedAt(parsed, mtimeMs);
        record.fileMtimeMs = mtimeMs;
        candidateParents.push(record);
        parentsByKind.set(kind, record);
        internals.set(id, { ...context, ticketNumbers: [] });
        if (!countsOnly) bodies.set(id, { contentHash: record.contentHash, markdown: raw });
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
      result.tickets.push(record);
      if (countsOnly) continue;
      record.contentHash = hashMarkdown(raw);
      internals.set(ticketContext.id, ticketContext);
      bodies.set(ticketContext.id, { contentHash: record.contentHash, markdown: raw });
    }
    if (virtualParent) virtualParent.virtualReason = virtualReasons.join('；');
  }

  // 标签统计只需要类型和状态，跳过关系计算和项目调研文档扫描。
  if (countsOnly) return { result, internals, bodies };
  for (const parent of result.parents) parent.childIds = [];
  const parentsById = new Map(result.parents.map((parent) => [parent.id, parent]));
  for (const ticket of result.tickets) {
    const parent = ticket.parentId ? parentsById.get(ticket.parentId) : null;
    if (parent) parent.childIds.push(ticket.id);
    else result.unowned.push(ticket);
  }

  recomputeSnapshotRelations(result);

  // 特性级调研文档只做轻关联：数量挂在规格/探索地图上，调研文档本身不进卡片列表。
  const researchCounts = new Map();
  for (const parent of result.parents) {
    if (parent.virtual || !parent.featureName) continue;
    if (!researchCounts.has(parent.featureName)) {
      researchCounts.set(parent.featureName, await countFeatureResearchDocs(root, parent.featureName));
    }
    const count = researchCounts.get(parent.featureName);
    if (count > 0) parent.researchDocCount = count;
  }

  return { result, internals, bodies };
}

export function openWorkspaceDirectory(root, { spawnProcess = spawn, platform = process.platform } = {}) {
  if (platform !== 'win32') {
    throw new Error('当前面板宿主不是 Windows，无法通过受支持的文件管理器打开目录。');
  }

  const trimmedRoot = String(root ?? '').trim();
  if (!trimmedRoot) {
    throw new Error('目录路径不能为空，无法打开 Windows 文件资源管理器。');
  }
  const normalizedRoot = path.win32.normalize(trimmedRoot);

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnProcess('explorer.exe', [normalizedRoot], {
        shell: false,
        windowsHide: false,
        detached: true,
        stdio: 'ignore',
      });
    } catch (error) {
      reject(new Error(`无法启动 Windows 文件资源管理器：${error.message}`));
      return;
    }
    child.once('error', (error) => {
      reject(new Error(`无法启动 Windows 文件资源管理器：${error.message}`));
    });
    child.once('spawn', () => {
      if (typeof child.unref === 'function') child.unref();
      resolve();
    });
  });
}

export function openMarkdownInVSCode(absolutePath) {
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

function createWorkspaceState(timestamp) {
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
    activeOperations: 0,
    gitActive: 0,
    gitQueue: [],
    lastAccessedAt: timestamp,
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

function normalizeInstanceId(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new RequestError(400, '标签页实例标识无效。');
  const value = raw.trim();
  if (!value) return null;
  if (!INSTANCE_ID_PATTERN.test(value)) {
    throw new RequestError(400, '标签页实例标识无效。');
  }
  return value;
}

function assertNonEmptyDirectory(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`${label} 必须是非空路径字符串。`);
  }
}

export async function createPanelService({
  sessionWorkingDirectory,
  openDirectory = openWorkspaceDirectory,
  openFile = openMarkdownInVSCode,
  writeClipboard = writeSystemClipboard,
  gitRunner,
  gitOptions,
  dataDirectory,
  codexInstallDirectory,
  env = process.env,
  promptConfigDirectory,
  promptDefaultsDirectory,
  recentWorkspacesDirectory,
  uiPreferencesDirectory,
  skillDirectory = extensionDirectory,
  skillProbeDirectory,
  pluginUi = false,
  maxTabInstances = DEFAULT_MAX_TAB_INSTANCES,
  idleInstanceTtlMs = DEFAULT_IDLE_INSTANCE_TTL_MS,
  idleSweepIntervalMs,
  now = () => Date.now(),
  todoNow = () => new Date(),
} = {}) {
  if (typeof openDirectory !== 'function') throw new TypeError('openDirectory 必须是函数。');
  if (typeof openFile !== 'function') throw new TypeError('openFile 必须是函数。');
  if (typeof writeClipboard !== 'function') throw new TypeError('writeClipboard 必须是函数。');
  if (gitRunner !== undefined && typeof gitRunner !== 'function') throw new TypeError('gitRunner 必须是函数。');
  if (gitOptions !== undefined && (!gitOptions || typeof gitOptions !== 'object' || Array.isArray(gitOptions))) {
    throw new TypeError('gitOptions 必须是对象。');
  }
  const sharedGitOptions = { ...(gitOptions || {}), gitRunner, env };
  if (typeof now !== 'function') throw new TypeError('now 必须是函数。');
  if (typeof todoNow !== 'function') throw new TypeError('todoNow 必须是函数。');
  if (!Number.isInteger(maxTabInstances) || maxTabInstances < 1) {
    throw new TypeError('maxTabInstances 必须是大于等于 1 的整数。');
  }
  if (idleInstanceTtlMs !== null && idleInstanceTtlMs !== Infinity) {
    if (typeof idleInstanceTtlMs !== 'number' || !Number.isFinite(idleInstanceTtlMs) || idleInstanceTtlMs <= 0) {
      throw new TypeError('idleInstanceTtlMs 必须是正数、Infinity 或 null。');
    }
  }
  if (idleSweepIntervalMs !== undefined) {
    if (typeof idleSweepIntervalMs !== 'number' || !Number.isFinite(idleSweepIntervalMs) || idleSweepIntervalMs < 0) {
      throw new TypeError('idleSweepIntervalMs 必须是非负数字。');
    }
  }

  let resolvedDataDirectory = resolvePanelDataDirectory({
    dataDirectory,
    env,
    requireExplicit: Boolean(codexInstallDirectory),
  });

  if (codexInstallDirectory) {
    const install = await fs.realpath(codexInstallDirectory);
    const managedCache = path.resolve(install, '..', '..', '..');
    const cache = path.basename(managedCache).toLowerCase() === 'cache'
      && path.basename(path.dirname(managedCache)).toLowerCase() === 'plugins' ? managedCache : install;
    let ancestor = resolvedDataDirectory;
    const suffix = [];
    while (true) {
      try { ancestor = await fs.realpath(ancestor); break; }
      catch (error) {
        if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
        const parent = path.dirname(ancestor);
        if (parent === ancestor) throw error;
        suffix.unshift(path.basename(ancestor));
        ancestor = parent;
      }
    }
    const canonicalCandidate = path.resolve(ancestor, ...suffix);
    if (isWithin(cache, canonicalCandidate)) throw new Error('Codex 面板数据目录必须独立于安装目录。');
    await fs.mkdir(resolvedDataDirectory, { recursive: true });
    const actualDirectory = await fs.realpath(resolvedDataDirectory);
    if (isWithin(cache, actualDirectory)) throw new Error('Codex 面板数据目录不能指向安装目录。');
    await fs.access(actualDirectory, fsConstants.R_OK | fsConstants.W_OK);
    resolvedDataDirectory = actualDirectory;
  }

  const validatePanelWorkspaceRoot = async (candidate) => {
    const workspace = await validateWorkspaceRoot(candidate);
    if (codexInstallDirectory && isWithin(workspace, resolvedDataDirectory)) {
      throw new RequestError(400, 'Codex 面板数据目录必须独立于当前项目。');
    }
    return workspace;
  };

  if (promptConfigDirectory !== undefined) assertNonEmptyDirectory(promptConfigDirectory, 'promptConfigDirectory');
  if (promptDefaultsDirectory !== undefined) assertNonEmptyDirectory(promptDefaultsDirectory, 'promptDefaultsDirectory');
  if (recentWorkspacesDirectory !== undefined) assertNonEmptyDirectory(recentWorkspacesDirectory, 'recentWorkspacesDirectory');
  if (uiPreferencesDirectory !== undefined) assertNonEmptyDirectory(uiPreferencesDirectory, 'uiPreferencesDirectory');
  assertNonEmptyDirectory(skillDirectory, 'skillDirectory');
  if (skillProbeDirectory !== undefined && skillProbeDirectory !== null
    && (typeof skillProbeDirectory !== 'string' || !skillProbeDirectory.trim())) {
    throw new TypeError('skillProbeDirectory 必须是非空路径字符串。');
  }

  // 兼容既有用法：若调用方直接传入 promptConfigDirectory 且未单独指定 defaults 目录，
  // 沿用原语义从该目录读取默认提示词 JSON；统一 dataDirectory 模式则始终从安装目录只读加载默认值。
  const effectivePromptConfigDir = promptConfigDirectory ?? resolvedDataDirectory;
  const effectivePromptDefaultsDir = promptDefaultsDirectory
    ?? (promptConfigDirectory !== undefined ? promptConfigDirectory : extensionDirectory);
  const effectiveRecentWorkspacesDir = recentWorkspacesDirectory ?? resolvedDataDirectory;
  const effectiveUiPreferencesDir = uiPreferencesDirectory ?? resolvedDataDirectory;
  // 项目标签顺序独立保存在面板数据目录的 project-order.json，和最近历史是两份数据。
  const effectiveProjectOrderDir = resolvedDataDirectory;

  const promptConfiguration = await loadPromptConfiguration(effectivePromptConfigDir, {
    defaultsDirectory: effectivePromptDefaultsDir,
  });
  const promptState = {
    promptConfigDirectory: effectivePromptConfigDir,
    promptDefaultsDirectory: effectivePromptDefaultsDir,
    promptTemplateConfig: promptConfiguration.config,
    promptTemplateNotice: promptConfiguration.notice,
  };

  let defaultWorkingDirectory = sessionWorkingDirectory;
  const defaultInstance = createWorkspaceState(now());
  const tabInstances = new Map();

  const pruneIdleInstances = (referenceNow = now()) => {
    if (idleInstanceTtlMs === null || idleInstanceTtlMs === Infinity) return 0;
    let evicted = 0;
    for (const [id, instance] of tabInstances.entries()) {
      if (instance.activeOperations > 0) continue;
      if (referenceNow - instance.lastAccessedAt >= idleInstanceTtlMs) {
        tabInstances.delete(id);
        evicted += 1;
      }
    }
    return evicted;
  };

  let sweepTimer = null;
  const effectiveSweepMs = idleSweepIntervalMs !== undefined
    ? idleSweepIntervalMs
    : (idleInstanceTtlMs === null || idleInstanceTtlMs === Infinity
      ? 0
      : Math.min(Math.max(Math.floor(idleInstanceTtlMs / 2), 60_000), 5 * 60 * 1000));
  if (effectiveSweepMs > 0) {
    sweepTimer = setInterval(() => { pruneIdleInstances(); }, effectiveSweepMs);
    sweepTimer.unref?.();
  }

  const enqueueOn = (instance, operation) => {
    instance.activeOperations += 1;
    instance.lastAccessedAt = now();
    const run = async () => {
      try {
        return await operation();
      } finally {
        instance.activeOperations = Math.max(0, instance.activeOperations - 1);
        instance.lastAccessedAt = now();
      }
    };
    const result = instance.queue.then(run, run);
    instance.queue = result.then(() => undefined, () => undefined);
    return result;
  };

  // Git 只读查询独立并发限流（每视图实例上限 2），不进入主服务串行队列，避免慢 git 阻塞任务/文档与切项目。
  const runGitOn = (instance, operation) => new Promise((resolve, reject) => {
    instance.activeOperations += 1;
    instance.lastAccessedAt = now();

    const execute = async () => {
      try {
        const expectedRoot = await resolveConfirmedRoot(
          instance,
          '当前目录真实路径已变化；为避免读取其他目录，已拒绝本次操作。',
        );
        const result = await operation(expectedRoot);
        if (instance.root !== expectedRoot) {
          const error = new RequestError(409, '当前工作区已切换，本次 Git 查询结果已作废。');
          error.code = 'ROOT_CHANGED';
          throw error;
        }
        resolve(result);
      } catch (error) {
        reject(error);
      } finally {
        instance.gitActive = Math.max(0, instance.gitActive - 1);
        instance.activeOperations = Math.max(0, instance.activeOperations - 1);
        instance.lastAccessedAt = now();
        if (instance.gitQueue.length > 0 && instance.gitActive < GIT_MAX_CONCURRENCY) {
          const nextTask = instance.gitQueue.shift();
          instance.gitActive += 1;
          void nextTask();
        }
      }
    };

    if (instance.gitActive < GIT_MAX_CONCURRENCY) {
      instance.gitActive += 1;
      void execute();
    } else {
      instance.gitQueue.push(execute);
    }
  });

  const touchTabInstance = (id) => {
    pruneIdleInstances();
    const existing = tabInstances.get(id);
    if (!existing) return null;
    existing.lastAccessedAt = now();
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
    const created = createWorkspaceState(now());
    tabInstances.set(id, created);
    return { instance: created, created: true };
  };

  const resolveExistingInstance = (rawInstanceId) => {
    const id = normalizeInstanceId(rawInstanceId);
    if (!id) return defaultInstance;
    const existing = touchTabInstance(id);
    if (!existing) {
      const error = new RequestError(409, '当前标签页会话已过期或服务已重启，请刷新页面或重新选择工作区目录。');
      error.code = 'INSTANCE_EXPIRED';
      throw error;
    }
    return existing;
  };

  // 移除/保存/恢复默认必须带发起视图实例：缺失或语法非法是 400，语法合法但已过期/未知是 409。
  const resolveRequiredInstance = (rawInstanceId) => {
    const id = normalizeInstanceId(rawInstanceId);
    if (!id) throw new RequestError(400, '缺少发起操作的标签页实例标识。');
    return resolveExistingInstance(id);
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
      const loaded = await loadPromptConfiguration(promptState.promptConfigDirectory, {
        defaultsDirectory: promptState.promptDefaultsDirectory,
      });
      promptState.promptTemplateConfig = loaded.config;
      promptState.promptTemplateNotice = loaded.notice;
      return loaded;
    } catch (error) {
      throw new RequestError(500, `提示词模板配置加载失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const applySessionWorkspace = (instance, workingDirectory) => enqueueOn(instance, async () => {
    const priorKeys = await priorCandidateKeys(instance.root);
    const finish = async () => ({
      ...renderSnapshot(instance),
      ...(await orderFieldsForInstance(instance, priorKeys)),
    });
    resetWorkspaceState(instance);

    if (typeof workingDirectory !== 'string' || !workingDirectory.trim()) {
      instance.workspaceMessage = 'SDK 未提供当前会话工作目录（session.workingDirectory）；可手动选择并确认目录，包括空项目。';
      return finish();
    }

    let root;
    try {
      root = await validatePanelWorkspaceRoot(workingDirectory);
    } catch (error) {
      instance.workspaceMessage = `当前会话工作目录不可用：${error.message} 可手动选择并确认目录，包括空项目。`;
      return finish();
    }

    instance.refreshRoot = root;
    let scanned;
    try {
      scanned = await scanWorkspace(root);
    } catch (error) {
      instance.workspaceMessage = `无法安全读取当前会话工作目录下的 .scratch：${error.message} 可手动选择并确认目录，包括空项目。`;
      return finish();
    }

    const scratchError = scanned.result.errors.find((item) => item.relativePath === '.scratch');
    if (!scanned.result.scratchPresent) {
      instance.workspaceMessage = scratchError
        ? `无法安全使用当前会话工作目录下的 .scratch：${scratchError.reason} 可手动选择并确认目录，包括空项目。`
        : '当前会话工作目录下不存在 .scratch；可手动选择并确认目录，包括空项目。';
      return finish();
    }

    instance.root = root;
    instance.snapshot = scanned.result;
    instance.internals = scanned.internals;
    instance.bodies = scanned.bodies;
    instance.workspaceSource = 'automatic';
    await recordAutoDiscoveredRootSafely(root);
    return finish();
  });

  const applyScannedWorkspace = (instance, root, scanned, workspaceSource) => {
    instance.root = root;
    instance.refreshRoot = root;
    instance.snapshot = scanned.result;
    instance.internals = scanned.internals;
    instance.bodies = scanned.bodies;
    instance.workspaceSource = workspaceSource;
    instance.workspaceMessage = null;
  };

  const recordRecentWorkspaceSafely = async (root) => {
    try {
      return await recordRecentWorkspace(effectiveRecentWorkspacesDir, root);
    } catch {
      return loadRecentWorkspaces(effectiveRecentWorkspacesDir);
    }
  };

  // 主操作改变候选集之前的候选身份键集合：用于把再次进入候选集的根目录当作新加入排最前，
  // 而不是沿用可能因写盘失败而仍留在 project-order.json 里的旧位置。
  const priorCandidateKeys = async (priorCurrentRoot = null) => {
    const recent = await loadRecentWorkspaces(effectiveRecentWorkspacesDir);
    return new Set(projectCandidates(recent, priorCurrentRoot).map((root) => projectRootKey(root)));
  };

  // 顺序写回失败后，本次新进入候选集（因陈旧残留而按新加入处理）的根目录仍须在后续响应里
  // 保持「按新加入排最前」；已从有效投影剔除但磁盘仍残留的旧条目记入 pendingStaleKeys，
  // 它们再进入时按新加入处理。两组状态都保留到某次成功写盘把内存投影落到磁盘。
  let pendingEnteredKeys = new Set();
  let pendingStaleKeys = new Set();
  let orderResolutionQueue = Promise.resolve();
  const serializeOrderResolution = (task) => {
    const run = orderResolutionQueue.catch(() => {}).then(task);
    orderResolutionQueue = run.catch(() => {});
    return run;
  };
  const resolveOrderProjection = ({ recentWorkspaces, currentRoot, enteredRoots = [] }) => (
    serializeOrderResolution(async () => {
      const candidateKeys = new Set(
        projectCandidates(recentWorkspaces, currentRoot).map((root) => projectRootKey(root)),
      );
      const enteredKeys = [
        ...pendingEnteredKeys,
        ...pendingStaleKeys,
        ...enteredRoots.map((root) => projectRootKey(root)).filter(Boolean),
      ];
      const resolved = await resolveProjectOrder(effectiveProjectOrderDir, {
        recent: recentWorkspaces,
        currentRoot,
        enteredRoots: enteredKeys,
      });
      if (resolved.projectOrderError) {
        pendingEnteredKeys = new Set(enteredKeys.filter((key) => candidateKeys.has(key)));
        pendingStaleKeys = new Set(
          (resolved.staleStoredRoots ?? []).map((root) => projectRootKey(root)),
        );
      } else {
        pendingEnteredKeys = new Set();
        pendingStaleKeys = new Set();
      }
      return resolved;
    })
  );
  const clearPendingEnteredAfterConfirmedWrite = () => serializeOrderResolution(async () => {
    pendingEnteredKeys = new Set();
    pendingStaleKeys = new Set();
  });

  // 每次会话读取/视图初始化/成功选择都重新读盘并按本次视图上下文规范化顺序；
  // 顺序写盘失败只回传非阻塞 projectOrderError，响应里的 projectOrder 仍是本次可显示的规范投影。
  const orderFieldsForRoot = async (currentRoot, priorCandidateKeySet = null) => {
    const recentWorkspaces = await loadRecentWorkspaces(effectiveRecentWorkspacesDir);
    const enteredRoots = priorCandidateKeySet
      ? projectCandidates(recentWorkspaces, currentRoot)
        .filter((root) => {
          const key = projectRootKey(root);
          // 仅当它确实因离开候选集而被剔除（写盘失败留下陈旧条目）时才按新加入处理；
          // 仍有有效已存位置的项目（例如移除当前历史后仍在顺序里的当前项目）不得被误判为新进入。
          return !priorCandidateKeySet.has(key) && (pendingStaleKeys.has(key) || pendingEnteredKeys.has(key));
        })
      : [];
    const { order, projectOrderError } = await resolveOrderProjection({
      recentWorkspaces,
      currentRoot,
      enteredRoots,
    });
    return {
      recentWorkspaces,
      projectOrder: order,
      ...(projectOrderError ? { projectOrderError } : {}),
    };
  };
  const orderFieldsForInstance = (instance, priorCandidateKeySet = null) => (
    orderFieldsForRoot(instance.root, priorCandidateKeySet)
  );

  // 自动发现并确认的当前项目（如会话 cwd）也要落盘进最近历史，否则切走后无法再切回；
  // 已在历史里的不动：自动发现不是一次点击，不改写最近历史已有的先后。
  const recordAutoDiscoveredRootSafely = async (root) => {
    const key = projectRootKey(root);
    if (!key) return;
    const recent = await loadRecentWorkspaces(effectiveRecentWorkspacesDir);
    if (recent.some((item) => projectRootKey(item) === key)) return;
    await recordRecentWorkspaceSafely(root);
  };

  const setSessionWorkspace = (workingDirectory) => {
    defaultWorkingDirectory = workingDirectory;
    return applySessionWorkspace(defaultInstance, workingDirectory);
  };

  const resolveStartupWorkspace = async ({
    root: requestedRoot,
    hasExplicitRoot = false,
    recordExplicit = false,
    priorCurrentRoot = defaultInstance.root,
    priorKeys = null,
  } = {}) => {
    const priorCandidateKeySet = priorKeys ?? await priorCandidateKeys(priorCurrentRoot);
    if (hasExplicitRoot) {
      const root = await validatePanelWorkspaceRoot(requestedRoot);
      const scanned = await scanWorkspace(root);
      if (recordExplicit) await recordRecentWorkspaceSafely(root);
      const orderFields = await orderFieldsForRoot(root, priorCandidateKeySet);
      return {
        root,
        scanned,
        workspaceSource: 'explicit',
        workspaceMessage: null,
        ...(recordExplicit ? orderFields : {}),
      };
    }

    if (typeof defaultWorkingDirectory === 'string' && defaultWorkingDirectory.trim()) {
      try {
        const cwdRoot = await validatePanelWorkspaceRoot(defaultWorkingDirectory);
        const scanned = await scanWorkspace(cwdRoot);
        if (scanned.result.scratchPresent) {
          await recordAutoDiscoveredRootSafely(cwdRoot);
          return {
            root: cwdRoot,
            scanned,
            workspaceSource: 'cwd',
            workspaceMessage: null,
            ...(await orderFieldsForRoot(cwdRoot, priorCandidateKeySet)),
          };
        }
      } catch {
        // 当前工作目录不可用时继续走最近工作区回退。
      }
    }

    const recentList = await loadRecentWorkspaces(effectiveRecentWorkspacesDir);
    for (const candidate of recentList) {
      try {
        const recentRoot = await validatePanelWorkspaceRoot(candidate);
        const scanned = await scanWorkspace(recentRoot);
        return {
          root: recentRoot,
          scanned,
          workspaceSource: 'recent',
          workspaceMessage: null,
          ...(await orderFieldsForRoot(recentRoot, priorCandidateKeySet)),
        };
      } catch {
        // 不可访问的历史工作区自动跳过。
      }
    }

    return {
      root: null,
      scanned: null,
      workspaceSource: 'empty',
      workspaceMessage: '未检测到可用默认工作区；请从最近工作区、目录浏览器或路径输入框选择一个本地项目目录。',
    };
  };

  const openViewSession = async ({ instanceId: rawInstanceId, root: requestedRoot, hasExplicitRoot = false } = {}) => {
    const instanceId = normalizeInstanceId(rawInstanceId);
    if (!instanceId) {
      throw new RequestError(400, '视图实例标识（instanceId）不能为空。');
    }

    pruneIdleInstances();
    if (hasExplicitRoot && !tabInstances.has(instanceId)) {
      // 新视图传入非法目录时先校验，避免在满额时挤掉健康视图的 LRU 槽位。
      await validatePanelWorkspaceRoot(requestedRoot);
    }

    const { instance, created } = getOrCreateTabInstance(instanceId);
    if (!created && !hasExplicitRoot) {
      return enqueueOn(instance, async () => ({
        ...renderSnapshot(instance),
        ...(await orderFieldsForInstance(instance)),
        instanceId,
        needsWorkspaceSelection: !instance.root,
      }));
    }

    return enqueueOn(instance, async () => {
      const priorKeys = await priorCandidateKeys(instance.root);
      const resolved = await resolveStartupWorkspace({
        root: requestedRoot,
        hasExplicitRoot,
        recordExplicit: hasExplicitRoot,
        priorKeys,
      });
      resetWorkspaceState(instance);
      if (resolved.root && resolved.scanned) {
        applyScannedWorkspace(instance, resolved.root, resolved.scanned, resolved.workspaceSource);
      } else {
        instance.workspaceSource = 'empty';
        instance.workspaceMessage = resolved.workspaceMessage;
      }
      if (instance.root) await recordAutoDiscoveredRootSafely(instance.root);
      return {
        ...renderSnapshot(instance),
        ...(await orderFieldsForInstance(instance, priorKeys)),
        instanceId,
        needsWorkspaceSelection: !instance.root,
      };
    });
  };

  const resolveConfirmedRoot = async (instance, mismatchMessage) => {
    if (!instance.root) throw new RequestError(409, '请先选择或自动识别当前工作区目录。');
    const recordedRoot = instance.root;
    const root = await validatePanelWorkspaceRoot(recordedRoot);
    if (root !== recordedRoot) throw new RequestError(409, mismatchMessage);
    return root;
  };

  const requireRealObjectContext = (instance, id) => {
    if (!instance.root || !instance.snapshot) throw new RequestError(409, '请先自动加载或手动选择工作区目录。');
    if (typeof id !== 'string') throw new RequestError(400, 'Markdown 对象标识无效。');
    const current = [...instance.snapshot.parents, ...instance.snapshot.tickets]
      .find((record) => record.id === id);
    if (!current) throw new RequestError(404, '对象不在当前工作区扫描结果中；请刷新或重新选择目录。');
    if (current.virtual) throw new RequestError(409, '该分组由面板合成，没有可打开的 Markdown 文件。');
    const context = instance.internals.get(id);
    if (!context) throw new RequestError(404, '对象不在当前工作区扫描结果中；请刷新或重新选择目录。');
    return context;
  };

  const resolveContextFilePath = async (instance, context) => {
    const root = await resolveConfirmedRoot(instance, '当前目录真实路径已变化；为避免打开其他目录，已拒绝本次操作。');
    const scratchRoot = path.join(root, '.scratch');
    const realScratch = await fs.realpath(scratchRoot);
    await readSafeMarkdown(root, realScratch, context.relativePath);
    const filePath = await fs.realpath(path.join(root, ...context.relativePath.split('/')));
    if (!isWithin(root, filePath) || !isWithin(realScratch, filePath)) {
      throw new RequestError(409, 'Markdown 文件真实路径已越出当前工作区的 .scratch 子树。');
    }
    return { relativePath: context.relativePath, filePath };
  };

  // 面板待办复用会话/工作区的确认根目录与 #05 的共享读写内核；来源固定为 manual。
  const TODO_ID_PATTERN = /^[a-f0-9]{12}$/;
  const TODO_DIGEST_PATTERN = /^[a-f0-9]{64}$/;
  const resolveConfirmedTodoRoot = (instance) => resolveConfirmedRoot(
    instance,
    '当前目录真实路径已变化；为避免读写其他目录，已拒绝本次操作。',
  );
  const todoPayload = (args, allowed) => {
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      throw new RequestError(400, '待办请求必须是对象。');
    }
    for (const key of Object.keys(args)) {
      if (!allowed.includes(key)) throw new RequestError(400, `不接受参数：${key}`);
    }
    return args;
  };
  const requireTodoId = (value) => {
    if (typeof value !== 'string' || !TODO_ID_PATTERN.test(value)) {
      throw new RequestError(400, '无效的待办 ID。');
    }
    return value;
  };
  const requireTodoDigest = (value, allowAbsent = false) => {
    if (typeof value !== 'string' || (value !== 'absent' && !TODO_DIGEST_PATTERN.test(value))
      || (!allowAbsent && value === 'absent')) {
      throw new RequestError(400, allowAbsent ? 'expectedDigest 须为 absent 或整份清单的 SHA-256。' : 'expectedDigest 须为整份清单的 SHA-256。');
    }
    return value;
  };

  await setSessionWorkspace(sessionWorkingDirectory);

  return {
    dataDirectory: resolvedDataDirectory,
    setSessionWorkspace,
    getDefaultRoot: async () => {
      if (!defaultInstance.root) return null;
      try {
        const root = await validatePanelWorkspaceRoot(defaultInstance.root);
        return root === defaultInstance.root ? root : null;
      } catch {
        return null;
      }
    },
    getSession: async (rawInstanceId) => {
      const instanceId = normalizeInstanceId(rawInstanceId);
      if (!instanceId) {
        return enqueueOn(defaultInstance, async () => ({
          ...renderSnapshot(defaultInstance),
          ...(await orderFieldsForInstance(defaultInstance)),
        }));
      }
      const { instance, created } = getOrCreateTabInstance(instanceId);
      return created
        ? applySessionWorkspace(instance, defaultWorkingDirectory)
        : enqueueOn(instance, async () => ({
          ...renderSnapshot(instance),
          ...(await orderFieldsForInstance(instance)),
        }));
    },
    resolveStartupWorkspace,
    openViewSession,
    selectRoot: async (requestedRoot, rawInstanceId) => {
      const instanceId = normalizeInstanceId(rawInstanceId);
      pruneIdleInstances();
      if (instanceId && !tabInstances.has(instanceId)) {
        // 新标签页传入非法目录时先校验，避免在满额时挤掉健康标签页的 LRU 槽位。
        await validatePanelWorkspaceRoot(requestedRoot);
      }
      const instance = instanceId ? getOrCreateTabInstance(instanceId).instance : defaultInstance;
      return enqueueOn(instance, async () => {
        const priorKeys = await priorCandidateKeys(instance.root);
        resetWorkspaceState(instance);
        const root = await validatePanelWorkspaceRoot(requestedRoot);
        instance.refreshRoot = root;
        const scanned = await scanWorkspace(root);
        applyScannedWorkspace(instance, root, scanned, 'manual');
        await recordRecentWorkspaceSafely(root);
        return { ...renderSnapshot(instance), ...(await orderFieldsForInstance(instance, priorKeys)) };
      });
    },
    refresh: async (rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        const recordedRoot = instance.root || instance.refreshRoot;
        if (!recordedRoot) throw new RequestError(409, '请先选择或自动识别当前工作区目录。');
        try {
          const root = await validatePanelWorkspaceRoot(recordedRoot);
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
            return renderSnapshot(instance);
          }
          instance.root = root;
          instance.snapshot = result;
          instance.internals = internals;
          instance.bodies = bodies;
          instance.workspaceMessage = null;
          if (!instance.workspaceSource) instance.workspaceSource = 'automatic';
          return renderSnapshot(instance);
        } catch (error) {
          instance.snapshot = null;
          instance.internals.clear();
          instance.bodies.clear();
          const detail = error instanceof Error ? error.message : String(error);
          instance.snapshotError = {
            relativePath: '.scratch',
            reason: `刷新失败；当前扫描结果不可用：${detail}`,
          };
          throw new RequestError(500, `刷新失败；当前扫描结果不可用：${detail}`);
        }
      });
    },
    readObject: async (id, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        if (!instance.root || !instance.snapshot) throw new RequestError(409, '请先自动加载或手动选择工作区目录。');
        if (typeof id !== 'string') throw new RequestError(400, '预览对象标识无效。');
        const context = instance.internals.get(id);
        const current = [...instance.snapshot.parents, ...instance.snapshot.tickets]
          .find((record) => record.id === id);
        if (!current) throw new RequestError(404, '对象不在当前工作区扫描结果中；请刷新或重新选择目录。');
        if (current.virtual) {
          return {
            object: publicObject(current),
            unavailable: true,
            message: `该父级由面板合成，无对应文件。${current.virtualReason || ''}`,
          };
        }
        if (!context) throw new RequestError(404, '对象不在当前工作区扫描结果中；请刷新或重新选择目录。');

        const scratchRoot = path.join(instance.root, '.scratch');
        try {
          const realScratch = await fs.realpath(scratchRoot);
          const markdown = await readSafeMarkdown(instance.root, realScratch, context.relativePath);
          const parsed = parseMattMarkdown({ ...context, markdown });
          const structuralFacts = Object.fromEntries(
            ['childIds', 'childrenKnown', 'researchDocCount', 'virtual', 'virtualReason', 'fileMtimeMs']
              .filter((key) => key in current)
              .map((key) => [key, current[key]]),
          );
          const record = context.kind === 'ticket'
            ? { ...finalizeTicketRecord(parsed, context), ...structuralFacts }
            : {
              ...parsed,
              id: context.id,
              relativePath: context.relativePath,
              parentId: context.parentId,
              ...structuralFacts,
            };
          const contentHash = hashMarkdown(markdown);
          record.contentHash = contentHash;
          record.updatedAt = typeof parsed.fieldUpdatedAt === 'number' ? parsed.fieldUpdatedAt : current.updatedAt;
          const previousDerived = new Map(
            [...instance.snapshot.parents, ...instance.snapshot.tickets].map((item) => [
              item.id,
              {
                blocked: item.blocked,
                progress: item.progress ? `${item.progress.done}/${item.progress.total}` : null,
                updatedAt: item.updatedAt ?? null,
              },
            ]),
          );
          delete current.readError;
          Object.assign(current, record);
          recomputeSnapshotRelations(instance.snapshot);
          const updates = [];
          for (const parent of instance.snapshot.parents) {
            if (parent.id === current.id) continue;
            const before = previousDerived.get(parent.id);
            const nextProgress = parent.progress ? `${parent.progress.done}/${parent.progress.total}` : null;
            if (!before || before.blocked !== parent.blocked || before.progress !== nextProgress || before.updatedAt !== (parent.updatedAt ?? null)) {
              updates.push({
                id: parent.id,
                blocked: parent.blocked,
                progress: parent.progress,
                updatedAt: parent.updatedAt,
              });
            }
          }
          for (const ticket of instance.snapshot.tickets) {
            if (ticket.id === current.id) continue;
            const before = previousDerived.get(ticket.id);
            if (!before || before.blocked !== ticket.blocked) {
              updates.push({ id: ticket.id, blocked: ticket.blocked });
            }
          }
          // 对照搜索缓存：失败后即使原样恢复，也需要客户端重新检索。
          const bodyChanged = instance.bodies.get(current.id)?.contentHash !== contentHash;
          instance.bodies.set(current.id, { contentHash, markdown });
          return {
            object: publicObject(current),
            markdown,
            contentHash,
            bodyChanged,
            ...(updates.length ? { updates } : {}),
          };
        } catch (error) {
          // 真实文件读取失败后，搜索通过缺失的缓存条目统计不可读对象。
          instance.bodies.delete(current.id);
          return {
            object: publicObject(current),
            unavailable: true,
            message: `当前文件不可读取：${error.message}`,
          };
        }
      });
    },
    search: async (text, ids, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        if (!instance.root || !instance.snapshot) throw new RequestError(409, '请先自动加载或手动选择工作区目录。');
        if (typeof text !== 'string') throw new RequestError(400, '检索文本无效。');
        if (ids !== undefined && (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string'))) {
          throw new RequestError(400, '目标 id 集合必须是字符串数组。');
        }
        const terms = splitSearchTerms(text);
        const hits = {};
        let totalHits = 0;
        let unreadable = 0;
        const targets = ids === undefined ? null : new Set(ids);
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
        return { hits, totalHits, unreadable };
      });
    },
    listDirectories: async (requestedPath, rawInstanceId) => {
      const instanceId = normalizeInstanceId(rawInstanceId);
      const instance = instanceId ? (touchTabInstance(instanceId) ?? defaultInstance) : defaultInstance;
      const requested = typeof requestedPath === 'string' ? requestedPath : '';
      return listLocalDirectories(requested, [instance.root, instance.refreshRoot]);
    },
    // 项目文档只读发现与读取：不进入票据快照 / 正文缓存，因此不会混入任务卡片与正文搜索。
    listDocs: async (rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        const root = await resolveConfirmedRoot(instance, '当前目录真实路径已变化；为避免读取其他目录，已拒绝本次操作。');
        try {
          return { root, ...await discoverProjectDocs(root) };
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new RequestError(500, `项目文档发现失败：${detail}`);
        }
      });
    },
    readDoc: async (docPath, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        const root = await resolveConfirmedRoot(instance, '当前目录真实路径已变化；为避免读取其他目录，已拒绝本次操作。');
        return readProjectDoc(root, docPath);
      });
    },
    listTodos: async (rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        const root = await resolveConfirmedTodoRoot(instance);
        try {
          const read = await readTodoFile(root);
          const allRefs = [...new Set(read.items.flatMap((item) => item.refs))];
          const available = await availableTodoRefs(root, allRefs);
          return {
            root,
            ...read,
            items: read.items.map((item) => ({
              ...item,
              refs: item.refs.map((ref) => ({ path: ref, available: available.has(ref) })),
            })),
          };
        } catch (error) {
          if (error instanceof RequestError) throw error;
          throw new RequestError(500, error instanceof Error ? error.message : String(error));
        }
      });
    },
    createTodo: async (args, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const input = todoPayload(args, ['title', 'notes', 'expectedDigest']);
      if (typeof input.title !== 'string') throw new RequestError(400, 'title 必须是字符串。');
      if (input.notes !== undefined && typeof input.notes !== 'string') {
        throw new RequestError(400, 'notes 必须是字符串。');
      }
      requireTodoDigest(input.expectedDigest, true);
      return enqueueOn(instance, async () => {
        const root = await resolveConfirmedTodoRoot(instance);
        return createTodoFile(root, {
          title: input.title,
          notes: input.notes ?? '',
          expectedDigest: input.expectedDigest,
        }, 'manual', todoNow);
      });
    },
    patchTodo: async (args, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const input = todoPayload(args, ['id', 'expectedDigest', 'title', 'notes']);
      requireTodoId(input.id);
      requireTodoDigest(input.expectedDigest);
      if (input.title === undefined && input.notes === undefined) {
        throw new RequestError(400, '至少提供 title 或 notes 中的一项修改。');
      }
      if (input.title !== undefined && typeof input.title !== 'string') {
        throw new RequestError(400, 'title 必须是字符串。');
      }
      if (input.notes !== undefined && typeof input.notes !== 'string') {
        throw new RequestError(400, 'notes 必须是字符串。');
      }
      return enqueueOn(instance, async () => {
        const root = await resolveConfirmedTodoRoot(instance);
        return patchTodoFile(root, {
          id: input.id,
          expectedDigest: input.expectedDigest,
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        }, todoNow);
      });
    },
    deleteTodo: async (args, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const input = todoPayload(args, ['id', 'expectedDigest']);
      requireTodoId(input.id);
      requireTodoDigest(input.expectedDigest);
      return enqueueOn(instance, async () => {
        const root = await resolveConfirmedTodoRoot(instance);
        return deletePanelTodo(root, { id: input.id, expectedDigest: input.expectedDigest });
      });
    },
    resolveDocFilePath: async (docPath, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        const root = await resolveConfirmedRoot(instance, '当前目录真实路径已变化；为避免打开其他目录，已拒绝本次操作。');
        return resolveProjectDocFile(root, docPath);
      });
    },
    openDoc: async (docPath, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        const root = await resolveConfirmedRoot(instance, '当前目录真实路径已变化；为避免打开其他目录，已拒绝本次操作。');
        const { relativePath, filePath } = await resolveProjectDocFile(root, docPath);
        try {
          await openFile(filePath);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new RequestError(500, `无法在 VS Code 中打开项目文档：${detail}`);
        }
        return { relativePath, requested: true, message: '已请求在 VS Code 中打开项目文档。' };
      });
    },
    getProjectBadges: async (requestedRoot, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const recent = await loadRecentWorkspaces(effectiveRecentWorkspacesDir);
      const key = projectRootKey(requestedRoot);
      const candidate = projectCandidates(recent, instance.root).find(root => projectRootKey(root) === key);
      if (!candidate) throw new RequestError(403, '只能读取项目标签中的目录。');
      const root = await validatePanelWorkspaceRoot(candidate);
      if (root !== candidate) throw new RequestError(409, '项目实际路径已改变。');
      // 独立读取，不切换实例、写入历史或替换前台扫描快照。
      const [tasks, git] = await Promise.all([
        scanWorkspace(root, { countsOnly: true }).then(({ result }) => countProjectTasks(result)).catch(() => null),
        countProjectChanges(root, sharedGitOptions).catch(() => null),
      ]);
      return { tasks, git };
    },
    // Git 只读状态、Diff 与提交历史：经独立每实例并发限流执行，不阻塞任务/文档与切项目。
    getGitStatus: async (params, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const worktreeId = params && typeof params === 'object' ? params.worktreeId : undefined;
      return runGitOn(instance, (root) => queryGitStatus(root, { worktreeId, ...sharedGitOptions }));
    },
    getGitDiff: async (params, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const { worktreeId, scope, path: filePath, oldPath } = params && typeof params === 'object' ? params : {};
      return runGitOn(instance, (root) => queryGitDiff(
        root,
        { worktreeId, scope, path: filePath, oldPath },
        sharedGitOptions,
      ));
    },
    listGitCommits: async (params, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const { worktreeId, limit, skip, query } = params && typeof params === 'object' ? params : {};
      return runGitOn(instance, (root) => queryGitCommits(
        root,
        { worktreeId, limit, skip, query },
        sharedGitOptions,
      ));
    },
    getGitCommitDetail: async (params, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const { worktreeId, hash } = params && typeof params === 'object' ? params : {};
      return runGitOn(instance, (root) => queryGitCommitDetail(
        root,
        { worktreeId, hash },
        sharedGitOptions,
      ));
    },
    getGitCommitFileDiff: async (params, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const { worktreeId, hash, path: filePath, oldPath } = params && typeof params === 'object' ? params : {};
      return runGitOn(instance, (root) => queryGitCommitFileDiff(
        root,
        { worktreeId, hash, path: filePath, oldPath },
        sharedGitOptions,
      ));
    },
    getCommitLinks: async (params, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const { worktreeId, hash } = params && typeof params === 'object' ? params : {};
      return runGitOn(instance, (root) => {
        const snapshot = instance.snapshot;
        if (!snapshot) throw new RequestError(409, '请先自动加载或手动选择工作区目录。');
        return queryGitCommitLinks(
          root,
          { snapshot, bodies: instance.bodies, worktreeId, hash },
          sharedGitOptions,
        );
      });
    },
    getTicketLinks: async (params, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const { worktreeId, id } = params && typeof params === 'object' ? params : {};
      return runGitOn(instance, (root) => {
        const snapshot = instance.snapshot;
        if (!snapshot) throw new RequestError(409, '请先自动加载或手动选择工作区目录。');
        return queryGitTicketLinks(
          root,
          { snapshot, bodies: instance.bodies, worktreeId, id },
          sharedGitOptions,
        );
      });
    },
    resolveGitFilePath: async (params, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const { worktreeId, path: relPath } = params && typeof params === 'object' ? params : {};
      return runGitOn(instance, (root) => resolveOpenableGitFile(
        root,
        { worktreeId, path: relPath },
        sharedGitOptions,
      ));
    },
    openGitFile: async (params, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      const { worktreeId, path: relPath } = params && typeof params === 'object' ? params : {};
      return runGitOn(instance, async (root) => {
        const resolved = await resolveOpenableGitFile(
          root,
          { worktreeId, path: relPath },
          sharedGitOptions,
        );
        try {
          await openFile(resolved.filePath);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new RequestError(500, `无法在编辑器中打开原文件：${detail}`);
        }
        return {
          worktreeId: resolved.worktreeId,
          relativePath: resolved.relativePath,
          requested: true,
          message: '已请求打开原文件。',
        };
      });
    },
    getHandoff: async (rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        let root;
        try {
          root = await resolveConfirmedRoot(instance, '当前目录真实路径已变化；为避免读取其他目录，已拒绝本次操作。');
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new RequestError(
            error.status || 409,
            error.status === 409 ? detail : `当前已选目录不可用：${detail}`,
          );
        }
        try {
          return await findLatestHandoffDocument(root);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new RequestError(500, detail);
        }
      });
    },
    openWorkspace: async (rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        let root;
        try {
          root = await resolveConfirmedRoot(instance, '当前目录真实路径已变化；为避免打开其他目录，已拒绝本次操作。');
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new RequestError(
            error.status || 409,
            error.status === 409 ? detail : `当前已选目录不可用，未尝试打开其他路径：${detail}`,
          );
        }
        try {
          await openDirectory(root);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new RequestError(500, `无法打开当前已选目录：${detail}`);
        }
        return {
          root,
          requested: true,
          message: '已向 Windows 文件资源管理器发送打开请求。',
        };
      });
    },
    resolveSafeFilePath: async (id, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, () => resolveContextFilePath(instance, requireRealObjectContext(instance, id)));
    },
    openFile: async (id, rawInstanceId) => {
      const instance = resolveExistingInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        const context = requireRealObjectContext(instance, id);
        try {
          const { relativePath, filePath } = await resolveContextFilePath(instance, context);
          await openFile(filePath);
          return {
            relativePath,
            requested: true,
            message: '已请求在 VS Code 中打开 Markdown 文件。',
          };
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new RequestError(error.status || 500, `无法在 VS Code 中打开 Markdown 文件：${detail}`);
        }
      });
    },
    listSkills: async () => {
      try {
        const skills = await loadSkillCatalog(skillDirectory);
        // 环境事实每次请求现算：只列举目录名，不读正文、不落盘、不缓存。
        const environment = await probeSkillEnvironment({
          env,
          explicitDirectory: skillProbeDirectory,
          pluginHost: pluginUi,
          names: skills.map((skill) => skill.name),
        });
        return { skills, environment };
      } catch (error) {
        throw new RequestError(500, error instanceof Error ? error.message : String(error));
      }
    },
    getSkillReference: async (name) => resolveInstalledSkillReference(name, { env }),
    getSkillDetail: async (name, lang) => {
      try {
        return await loadSkillBody(skillDirectory, name, lang);
      } catch (error) {
        throw new RequestError(404, error instanceof Error ? error.message : String(error));
      }
    },
    getPromptTemplateConfig: async () => {
      await reloadPromptConfiguration();
      return {
        config: promptState.promptTemplateConfig,
        notice: promptState.promptTemplateNotice,
      };
    },
    getPromptTemplates: async () => {
      await reloadPromptConfiguration();
      return {
        templateSetVersion: promptState.promptTemplateConfig.templateSetVersion,
        config: promptState.promptTemplateConfig,
        items: listPromptTemplates(promptState.promptTemplateConfig),
        notice: promptState.promptTemplateNotice,
        fileName: PROMPT_CONFIGURATION_FILENAME,
        filePath: path.resolve(promptState.promptConfigDirectory, PROMPT_CONFIGURATION_FILENAME),
      };
    },
    previewPromptTemplate: async (id, text) => {
      if (typeof id !== 'string' || typeof text !== 'string') {
        throw new RequestError(400, '预览请求必须包含模板标识和正文。');
      }
      const latest = await reloadPromptConfiguration();
      if (latest.notice) {
        throw new RequestError(409, `模板集版本已更新并重置；请重新打开编辑器后再预览。${latest.notice}`);
      }
      try {
        return { text: renderPromptPreview(id, text, promptState.promptTemplateConfig) };
      } catch (error) {
        throw new RequestError(400, error instanceof Error ? error.message : String(error));
      }
    },
    savePromptTemplate: async (id, text) => {
      if (typeof id !== 'string' || typeof text !== 'string') {
        throw new RequestError(400, '保存请求必须包含模板标识和正文。');
      }
      const latest = await reloadPromptConfiguration();
      if (latest.notice) {
        throw new RequestError(409, `模板集版本已更新并重置；请重新打开编辑器后再保存。${latest.notice}`);
      }
      try {
        validatePromptTemplate(id, text, promptState.promptTemplateConfig);
      } catch (error) {
        throw new RequestError(400, error instanceof Error ? error.message : String(error));
      }
      try {
        promptState.promptTemplateConfig = await persistPromptTemplate(
          promptState.promptConfigDirectory,
          id,
          text,
          { defaultsDirectory: promptState.promptDefaultsDirectory },
        );
        promptState.promptTemplateNotice = null;
        return {
          config: promptState.promptTemplateConfig,
          items: listPromptTemplates(promptState.promptTemplateConfig),
        };
      } catch (error) {
        throw new RequestError(500, `保存失败；上一次有效配置保持不变：${error instanceof Error ? error.message : String(error)}`);
      }
    },
    listRecentWorkspaces: async () => ({
      workspaces: await loadRecentWorkspaces(effectiveRecentWorkspacesDir),
    }),
    removeRecentWorkspace: async (root, rawInstanceId) => {
      if (typeof root !== 'string' || !root.trim()) {
        throw new RequestError(400, '工作区目录路径无效。');
      }
      const instance = resolveRequiredInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        const workspaces = await deleteRecentWorkspace(effectiveRecentWorkspacesDir, root);
        // 按发起实例的当前项目重新规范顺序：被删项若是当前项目，仍因当前身份留在候选与原位；
        // 否则离开候选并尽量写回。顺序清理失败只给非阻塞 projectOrderError，不撤销已成功的移除。
        const { order, projectOrderError } = await resolveOrderProjection({
          recentWorkspaces: workspaces,
          currentRoot: instance.root,
        });
        return {
          workspaces,
          projectOrder: order,
          ...(projectOrderError ? { projectOrderError } : {}),
        };
      });
    },
    saveProjectOrder: async (projectOrder, rawInstanceId) => {
      const instance = resolveRequiredInstance(rawInstanceId);
      try {
        validateProjectOrderSubmission(projectOrder);
      } catch (error) {
        if (error instanceof TypeError) throw new RequestError(400, error.message);
        throw error;
      }
      return enqueueOn(instance, async () => {
        const recent = await loadRecentWorkspaces(effectiveRecentWorkspacesDir);
        try {
          // 显式保存以磁盘最新最近历史 + 发起视图的当前项目确定候选集，
          // 规范化完整提交列表后整体覆盖写回；写盘失败必须是请求失败，不改当前/历史/扫描快照。
          const normalized = await persistProjectOrder(effectiveProjectOrderDir, projectOrder, {
            recent,
            currentRoot: instance.root,
          });
          await clearPendingEnteredAfterConfirmedWrite();
          return { projectOrder: normalized, recentWorkspaces: recent };
        } catch (error) {
          if (error instanceof TypeError) throw new RequestError(400, error.message);
          throw new RequestError(500, error instanceof Error ? error.message : String(error));
        }
      });
    },
    resetProjectOrder: async (rawInstanceId) => {
      const instance = resolveRequiredInstance(rawInstanceId);
      return enqueueOn(instance, async () => {
        // 恢复默认在请求处理时从磁盘重新读取最近历史，按发起实例的当前项目派生默认列表，
        // 再整表覆盖写回 project-order.json；不改当前项目、扫描快照、最近历史或其他偏好。
        const recent = await loadRecentWorkspaces(effectiveRecentWorkspacesDir);
        try {
          const order = await persistResetProjectOrder(effectiveProjectOrderDir, {
            recent,
            currentRoot: instance.root,
          });
          await clearPendingEnteredAfterConfirmedWrite();
          return { projectOrder: order, recentWorkspaces: recent };
        } catch (error) {
          // 显式恢复写盘失败是请求错误，绝不回传看似已确认的新顺序。
          throw new RequestError(500, error instanceof Error ? error.message : String(error));
        }
      });
    },
    getUiPreferences: async () => loadUiPreferences(effectiveUiPreferencesDir),
    saveUiPreferences: async (patch) => {
      try {
        return await persistUiPreferences(effectiveUiPreferencesDir, patch);
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError) {
          throw new RequestError(400, error.message);
        }
        throw new RequestError(500, error instanceof Error ? error.message : String(error));
      }
    },
    writeClipboard: async (text) => {
      if (typeof text !== 'string') {
        throw new RequestError(400, '剪贴板写入内容必须是字符串。');
      }
      try {
        await writeClipboard(text);
        return {
          copied: true,
          bytes: Buffer.byteLength(text, 'utf8'),
        };
      } catch (error) {
        if (error instanceof RequestError) throw error;
        if (error instanceof TypeError || error instanceof RangeError) {
          throw new RequestError(400, error.message);
        }
        throw new RequestError(500, error instanceof Error ? error.message : String(error));
      }
    },
    releaseInstance: (rawInstanceId) => {
      const targetId = normalizeInstanceId(rawInstanceId);
      const released = targetId ? tabInstances.delete(targetId) : false;
      return { released };
    },
    pruneIdleInstances,
    dispose: () => {
      if (sweepTimer) {
        clearInterval(sweepTimer);
        sweepTimer = null;
      }
    },
  };
}
