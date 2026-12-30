import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { recordSections, BLOCKED_BY_FIELD_PATTERN, STATUS_FIELD_PATTERN, TICKET_TYPE_VALUES, TYPE_FIELD_PATTERN, UPDATED_FIELD_PATTERN, blockedValues, fieldListBlock, formatUpdatedValue, normalized, parentKindForType, parseFieldLine, parseMattMarkdown, parseTicketNumber, parseUpdatedValue, resolveTicketParentKind, unownedReasonFor, valueOfFieldLine, withoutFencedCode } from './markdown.mjs';
import { ensureBlankSeparator, appendComment, atomicWrite, locateLine, readDocument, replaceHeaderField, replaceHeading, replaceMetadataField, replaceVisibleField, splitHeaderAndBody, writeDocument } from './document.mjs';
import { ensureDirectoryWithin, isWithin, MAX_MARKDOWN_BYTES, validateWorkspaceRoot } from './workspace.mjs';
import { scanWorkspace } from './panel-service.mjs';

const KINDS = new Set(['spec', 'map', 'ticket']);
const TICKET_TYPES = new Set(['research', 'prototype', 'grilling', 'task']);
const TRIAGE = ['needs-triage', 'needs-info', 'ready-for-agent', 'ready-for-human', 'wontfix'];
const FEATURE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const WRITE_FIELDS = ['type', 'title', 'status', 'assignee', 'labels', 'blockedBy', 'body', 'edits', 'comment', 'humanNotes'];
const BLOCKED_BY_SCHEMA = {
  type: 'array',
  description: '票据可用同目录正整数票号；规格和实施票可用指向 .scratch 内 spec.md 或具体任务票的相对路径。',
  items: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'string', minLength: 1 }] },
};
// ponytail: dependency mutations serialize per workspace; use graph-component locks if contention matters.
const directoryLocks = new Map();

function receipt(status, message, data = {}) { return { status, message, data }; }
function errorMessage(error) { return error instanceof Error ? error.message : String(error); }
function digest(markdown) { return createHash('sha256').update(markdown, 'utf8').digest('hex'); }
function withDirectoryLock(directory, operation) {
  const previous = directoryLocks.get(directory) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  directoryLocks.set(directory, current);
  return current.finally(() => { if (directoryLocks.get(directory) === current) directoryLocks.delete(directory); });
}
function writeLockDirectory(root, args, targetDirectory) {
  return Object.hasOwn(args, 'blockedBy') ? path.join(root, '.scratch') : targetDirectory;
}
function assertKeys(args, allowed) {
  const unexpected = Object.keys(args).filter((key) => !allowed.includes(key));
  if (unexpected.length) throw new Error(`不接受参数：${unexpected.join('、')}。`);
}
function featureValue(value) {
  if (typeof value !== 'string' || !FEATURE_PATTERN.test(value) || value.includes('..')) {
    throw new Error('feature 必须是安全的目录标识，且不能包含连续点或路径分隔符。');
  }
  return value;
}
function isDecisionType(ticketType) {
  return ['research', 'prototype', 'grilling'].includes(ticketType);
}
function kindValue(value) {
  if (!KINDS.has(value)) throw new Error('kind 必须是 spec、map 或 ticket。');
  return value;
}
// 依赖边自身没有种类：`kind: ticket` 的票按票型分属 spec 体系（task）与 map 体系（决策票）。
// 两者允许的依赖写法相同，`map-ticket` 只用于把「探索体系里的票据」这件事说清楚。
function blockedByKind(kind, ticketType) {
  return kind === 'ticket' && isDecisionType(ticketType) ? 'map-ticket' : kind;
}
function requiredText(value, label) {
  if (typeof value !== 'string' || !value.trim() || /[\r\n]/.test(value)) throw new Error(`${label}必须是非空单行文本。`);
  return value.trim();
}
function statusChoices(kind, ticketType) {
  if (kind === 'spec' || kind === 'map') return [...TRIAGE, 'open', 'closed'];
  // 决策票的状态与仓库 triage 约定同一套（docs/agents/triage-labels.md）。`claimed` / `resolved`
  // 只有决策票会用，保留给它们，免得旧票改写时被拒。
  if (ticketType === 'task') return [...TRIAGE, 'open', 'done', 'in-progress', 'review'];
  return [...TRIAGE, 'open', 'claimed', 'resolved'];
}
function checkedStatus(value, kind, ticketType, defaultValue = null) {
  if (value === undefined && defaultValue !== null) return defaultValue;
  if (typeof value !== 'string') throw new Error('status 必须是有效的状态文本。');
  const candidate = normalized(value);
  const allowed = statusChoices(kind, ticketType);
  if (!allowed.includes(candidate)) throw new Error(`该对象不允许状态 ${value}；允许值为 ${allowed.join('、')}。`);
  return candidate;
}
// Type 只有四个值，且只属于票据：写错的 Type 会把票推进「未知父级」，所以在这里一次挡住。
function checkedTicketType(value, kind) {
  if (kind !== 'ticket') throw new Error('只有票据可以写 type；规格与探索地图没有 Type 字段。');
  if (typeof value !== 'string' || !TICKET_TYPE_VALUES.includes(value)) {
    throw new Error(`type 必须是 ${TICKET_TYPE_VALUES.join(' / ')} 之一。`);
  }
  return value;
}
function checkedLabels(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((label) => typeof label !== 'string' || /[\r\n]/.test(label))) throw new Error('labels 必须是单行字符串数组。');
  return [...new Set(value.map((label) => label.trim()).filter(Boolean))];
}
function labelsForStatus(labels, status) {
  const triage = new Set(TRIAGE.map(normalized));
  const retained = labels.filter((label) => !triage.has(normalized(label)));
  const statusLabel = normalized(status);
  return triage.has(statusLabel) ? [...retained, statusLabel] : retained;
}
function sameLabels(left, right) {
  return left.length === right.length && left.every((label, index) => label === right[index]);
}
function labelChangeSummary(before, after) {
  const beforeValues = new Set(before.map(normalized));
  const afterValues = new Set(after.map(normalized));
  return {
    added: after.filter((label) => !beforeValues.has(normalized(label))),
    removed: before.filter((label) => !afterValues.has(normalized(label))),
  };
}
function checkedBlockedBy(value, kind, ticketType) {
  if (value === undefined) return [];
  if (kind === 'map') throw new Error('探索地图本身不支持 blockedBy；它的子票可以。');
  const owner = blockedByKind(kind, ticketType);
  if (!Array.isArray(value)) throw new Error('blockedBy 必须是票号或 .scratch 相对路径数组。');
  const references = value.map((reference) => {
    if (Number.isSafeInteger(reference) && reference > 0) {
      if (kind === 'spec') throw new Error('规格的 blockedBy 必须使用 .scratch 相对路径。');
      return reference;
    }
    if (typeof reference === 'string') {
      const parsed = blockedValues(reference);
      if (parsed.invalid.length || parsed.values.length !== 1 || !parsed.values[0].includes('/')) {
        throw new Error('blockedBy 路径必须指向 .scratch 下的 spec.md 或具体票据文件。');
      }
      if (owner !== 'spec' && owner !== 'map-ticket' && owner !== 'ticket') {
        throw new Error('只有规格、实施票与决策票可以使用 blockedBy 路径。');
      }
      return parsed.values[0];
    }
    throw new Error('blockedBy 只能包含正整数票号或有效的 .scratch 相对路径。');
  });
  return [...new Set(references)].sort((left, right) => {
    if (typeof left === 'number' && typeof right === 'number') return left - right;
    if (typeof left === 'number') return -1;
    if (typeof right === 'number') return 1;
    return left.localeCompare(right);
  });
}
function featurePaths(root, feature) {
  const featureDirectory = path.join(root, '.scratch', feature);
  return { featureDirectory, issuesDirectory: path.join(featureDirectory, 'issues') };
}
async function inspectDirectoryWithin(root, absoluteDirectory) {
  const absoluteRoot = path.resolve(root);
  const scratchRoot = path.join(absoluteRoot, '.scratch');
  const target = path.resolve(absoluteDirectory);
  if (!isWithin(absoluteRoot, target) || !isWithin(scratchRoot, target)) throw new Error('目录必须位于已确认工作区的 .scratch 子树内。');
  const parts = path.relative(absoluteRoot, target).split(path.sep).filter(Boolean);
  let current = absoluteRoot;
  for (const part of parts) {
    current = path.join(current, part);
    const info = await fs.lstat(current);
    if (info.isSymbolicLink()) throw new Error('目录路径包含符号链接；为避免越界读取已拒绝。');
    if (!info.isDirectory()) throw new Error('路径中的对象不是目录。');
  }
  const real = await fs.realpath(target);
  if (!isWithin(absoluteRoot, real) || !isWithin(scratchRoot, real)) throw new Error('目录真实路径越出已确认工作区的 .scratch 子树。');
  return real;
}
async function readSafeBuffer(root, relativePath) {
  const parts = String(relativePath).split('/');
  if (!parts.length || parts.some((part) => !part || part === '.' || part === '..')) throw new Error('拒绝不安全的相对路径。');
  const scratchRoot = path.join(root, '.scratch');
  let current = root;
  for (let index = 0; index < parts.length; index += 1) {
    current = path.join(current, parts[index]);
    if (!isWithin(root, current) || !isWithin(scratchRoot, current)) throw new Error('目标路径越出已确认工作区的 .scratch 子树。');
    const info = await fs.lstat(current);
    if (info.isSymbolicLink()) throw new Error('路径包含符号链接；为避免越界读取已拒绝。');
    const last = index === parts.length - 1;
    if (last) {
      if (!info.isFile()) throw new Error('目标不再是普通 Markdown 文件。');
      if (info.size > MAX_MARKDOWN_BYTES) throw new Error('文件超过 1 MiB 读取上限，未读取正文。');
    } else if (!info.isDirectory()) throw new Error('路径中的目录已不可用。');
  }
  const real = await fs.realpath(current);
  if (!isWithin(root, real) || !isWithin(scratchRoot, real)) throw new Error('真实文件路径越出已确认工作区的 .scratch 子树。');
  const buffer = await fs.readFile(real);
  if (buffer.byteLength > MAX_MARKDOWN_BYTES) throw new Error('文件超过 1 MiB 读取上限，未读取正文。');
  return buffer;
}
function relativeFeaturePath(feature, suffix) { return `.scratch/${feature}/${suffix}`; }
async function issueEntries(root, feature) {
  const { issuesDirectory } = featurePaths(root, feature);
  let realDirectory;
  try { realDirectory = await inspectDirectoryWithin(root, issuesDirectory); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return fs.readdir(realDirectory, { withFileTypes: true });
}
function ticketNumberInfo(entries) {
  const numbered = entries.map((entry) => ({ entry, number: parseTicketNumber(entry.name) })).filter((item) => item.number);
  const counts = new Map();
  for (const item of numbered) counts.set(item.number, (counts.get(item.number) || 0) + 1);
  const duplicates = new Set([...counts].filter(([, count]) => count > 1).map(([number]) => number));
  const knownNumbers = [...counts.keys(), ...[...duplicates].map((number) => `duplicate:${number}`)];
  return { numbered, counts, duplicates, knownNumbers };
}
async function parentAvailability(root, feature, kind) {
  try { await readSafeBuffer(root, relativeFeaturePath(feature, `${kind}.md`)); return { parentKind: kind, virtualReason: null }; }
  catch (error) {
    if (error.code === 'ENOENT') return { parentKind: null, virtualReason: `目录缺少 ${kind}.md；无法归属到${kind === 'spec' ? '实施票' : '决策票'}父对象。` };
    return { parentKind: null, virtualReason: `无法读取 ${kind}.md；无法归属到${kind === 'spec' ? '实施票' : '决策票'}父对象。` };
  }
}
// 与扫描同一两阶段口径：归属只来自显式 Type、目录里唯一的容器，或调用方明确指定的父级；
// 定下归属后只做一次最终解析，Type → 父对象的映射只在 markdown.mjs 里。
async function availableParentKinds(root, feature) {
  const present = [];
  for (const kind of ['spec', 'map']) {
    try { await readSafeBuffer(root, relativeFeaturePath(feature, `${kind}.md`)); present.push(kind); }
    catch (error) { if (error.code !== 'ENOENT') present.push(kind); }
  }
  return present;
}
async function parseRecord(root, { feature, kind, relativePath, markdown, number = null, entries = [], parentKindHint = null }) {
  const base = { kind, relativePath, featureName: feature, ticketNumber: number, parentKind: null, parentConflict: false, duplicateTicketNumber: false, ticketNumbers: [] };
  if (kind !== 'ticket') return parseMattMarkdown({ ...base, markdown });
  const info = ticketNumberInfo(entries);
  base.duplicateTicketNumber = info.duplicates.has(number);
  base.ticketNumbers = info.knownNumbers;
  const targetParentKind = resolveTicketParentKind({
    markdown,
    kind: 'ticket',
    availableParentKinds: await availableParentKinds(root, feature),
    fallbackParentKind: parentKindHint,
  });
  let virtualReason = null;
  if (targetParentKind) {
    const parent = await parentAvailability(root, feature, targetParentKind);
    base.parentKind = parent.parentKind;
    virtualReason = parent.virtualReason;
  } else {
    virtualReason = unownedReasonFor(markdown);
  }
  const parsed = parseMattMarkdown({ ...base, markdown });
  const findings = [...parsed.findings];
  if (virtualReason && !findings.includes(virtualReason)) findings.push(virtualReason);
  if (!number) findings.push('文件名不符合 NN-slug.md 票号约定。');
  return { ...parsed, findings, recognition: parsed.recognition === '格式冲突' ? '格式冲突' : findings.length || !number ? '部分识别' : '已识别' };
}
function slugify(value) {
  const slug = [...String(value).toLowerCase().replace(/[^a-z0-9\u3400-\u4dbf\u4e00-\u9fff\u{20000}-\u{2ebef}]+/gu, '-')]
    .join('').replace(/^-+|-+$/g, '').slice(0, 60);
  return slug || 'ticket';
}
function normalizedNewlines(value, eol) { return String(value).replace(/\r\n|\r|\n/g, eol); }
function createMarkdown({ kind, number, title, ticketType, status, labels = [], blockedBy = [], assignee = '', body, updated }) {
  const lines = kind === 'ticket' ? [`# ${number}: ${title}`, '', `Type: ${ticketType}`, `Status: ${status}`] : [`# ${title}`, '', `Status: ${status}`];
  if (kind === 'ticket') {
    const normalizedLabels = labelsForStatus(labels, status);
    if (normalizedLabels.length) lines.push(`Label: ${normalizedLabels.join(', ')}`);
    lines.push(...blockedRows(blockedBy));
    if (assignee) lines.push(`Assignee: ${assignee}`);
  } else if (blockedBy.length) {
    lines.push(...blockedRows(blockedBy));
  }
  lines.push(`Updated: ${updated}`);
  lines.push('');
  let markdown = lines.join('\r\n');
  if (typeof body === 'string' && body.length) {
    const normalizedBody = normalizedNewlines(body, '\r\n');
    markdown += normalizedBody.startsWith('\r\n') ? normalizedBody : `\r\n${normalizedBody}`;
  }
  if (!markdown.endsWith('\r\n')) markdown += '\r\n';
  return markdown;
}
function normalizeBlocked(values) {
  return [...values].map((value) => typeof value === 'number' ? String(value).padStart(2, '0') : String(value).replace(/^\.scratch\//, ''))
    .sort((left, right) => {
      const leftNumber = /^\d+$/.test(left);
      const rightNumber = /^\d+$/.test(right);
      if (leftNumber && rightNumber) return Number(left) - Number(right);
      if (leftNumber) return -1;
      if (rightNumber) return 1;
      return left.localeCompare(right);
    });
}
function blockedRows(values) {
  const references = normalizeBlocked(values);
  if (!references.length) return ['Blocked by: —'];
  return references.some((reference) => reference.includes('/'))
    ? ['Blocked by:', ...references.map((reference) => `- \`${reference}\``)]
    : [`Blocked by: ${references.join(', ')}`];
}
function fieldFindings(field, parsed) {
  const patterns = {
    title: /标题|DSH-TITLE/i, status: /Status|DSH-STATUS|triage 标签/i,
    assignee: /Assignee|DSH-ASSIGNEES/i, labels: /Label|DSH-LABELS/i,
    blockedBy: /Blocked by|DSH-BLOCKED-BY/i,
  };
  if (!patterns[field]) return [];
  return parsed.findings.filter((finding) => {
    if (field === 'title' && /缺少可识别的(?:票据)?标题|缺少可识别的一级标题/.test(finding)) return false;
    if (field === 'status' && (
      finding === '未记录可识别的 Status。'
      || finding === 'Status 字段为空。'
      || finding.startsWith('无法识别的 Status 值：')
      || finding === 'Status 与 triage 标签冲突。'
    )) return false;
    return patterns[field].test(finding);
  });
}
// 注释也不能算字段：`<!-- DSH-STATUS: open -->` 里的冒号不是可见字段。
function visibleFieldExists(lines, namePattern) {
  return !!locateLine(lines, (line) => valueOfFieldLine(line, namePattern) !== null);
}
function metadataFieldExists(lines, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return !!locateLine(lines, (line) => new RegExp(`^[ \\t]*<!--[ \\t]*${escaped}[ \\t]*:`, 'i').exec(line), { withinHeaderOnly: true });
}
function patchFieldLocations(lines) {
  return {
    title: { visible: !!locateLine(lines, (line) => /^#[ \t]+.+$/.exec(line)), metadata: metadataFieldExists(lines, 'DSH-TITLE') },
    type: { visible: visibleFieldExists(lines, TYPE_FIELD_PATTERN), metadata: metadataFieldExists(lines, 'DSH-ISSUE-KIND') },
    status: { visible: visibleFieldExists(lines, STATUS_FIELD_PATTERN), metadata: metadataFieldExists(lines, 'DSH-STATUS') },
    assignee: { visible: visibleFieldExists(lines, 'Assignees?'), metadata: metadataFieldExists(lines, 'DSH-ASSIGNEES') },
    labels: { visible: visibleFieldExists(lines, 'Labels?'), metadata: metadataFieldExists(lines, 'DSH-LABELS') },
    blockedBy: { visible: visibleFieldExists(lines, BLOCKED_BY_FIELD_PATTERN), metadata: metadataFieldExists(lines, 'DSH-BLOCKED-BY') },
  };
}
function insertVisibleFields(lines, headerText, fields, eol, hadFinalNewline) {
  if (!fields.length) return;
  const headerLines = headerText ? headerText.split(/(?<=\n)/) : [];
  const visible = withoutFencedCode(lines.join('')).slice(0, lines.length);
  let lastAnchor = -1;
  let heading = -1;
  const limit = Math.min(lines.length, headerLines.length);
  for (let index = 0; index < limit; index += 1) {
    const line = visible[index] ?? '';
    if (valueOfFieldLine(line, UPDATED_FIELD_PATTERN) !== null) continue;
    const block = fieldListBlock(visible, index);
    if (block) {
      lastAnchor = block.endIndex;
      index = block.endIndex;
      continue;
    }
    if (/^[ \t]*<!--.*-->[ \t]*$/.test(line)) {
      lastAnchor = index;
      continue;
    }
    if (heading < 0 && /^#[ \t]+.+$/.test(line)) heading = index;
  }
  const insertionIndex = lastAnchor >= 0 ? lastAnchor + 1 : (heading >= 0 ? heading + 1 : 0);
  if (insertionIndex > 0 && !lines[insertionIndex - 1].endsWith('\n')) {
    lines[insertionIndex - 1] += eol;
  }
  const atEnd = insertionIndex === lines.length;
  const inserted = fields.map((field, index) => {
    const ending = atEnd && !hadFinalNewline && index === fields.length - 1 ? '' : eol;
    return `${field}${ending}`;
  });
  lines.splice(insertionIndex, 0, ...inserted);
}
function replaceBlockedField(lines, values, eol, hadFinalNewline) {
  let block = null;
  for (let cursor = 0; cursor < lines.length; cursor += 1) {
    block = fieldListBlock(lines, cursor, BLOCKED_BY_FIELD_PATTERN);
    if (block) break;
  }
  if (!block) return;
  const index = block.startIndex;
  const original = lines[index];
  const parsed = parseFieldLine(original, BLOCKED_BY_FIELD_PATTERN);
  const lineEnding = /\r\n$/.test(original) ? '\r\n' : (/\n$/.test(original) ? '\n' : eol);
  const end = block.endIndex;
  // 字段行本身的值跟着替换，原本夹在字段与列表之间的其它字段或注释行原样留在新列表之后。
  const keptGapLines = block.gapIndices.map((gapIndex) => lines[gapIndex]);
  const hadFinal = lines[end].endsWith('\n');
  const rows = blockedRows(values);
  if (rows.length > 1) {
    const listEnding = hadFinal || keptGapLines.length ? lineEnding : '';
    lines.splice(
      index, end - index + 1,
      `${parsed.labelPrefix}${lineEnding}`,
      ...rows.slice(1, -1).map((row) => `${row}${lineEnding}`),
      `${rows[rows.length - 1]}${listEnding}`,
      ...keptGapLines,
    );
  } else {
    const ending = hadFinal || keptGapLines.length ? lineEnding : '';
    lines.splice(index, end - index + 1, `${parsed.labelPrefix}${rows[0].slice('Blocked by:'.length)}${ending}`, ...keptGapLines);
  }
}
function checkedFieldString(value, field) {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) throw new Error(`${field} 必须是单行文本。`);
  if (field !== 'assignee' && !value.trim()) throw new Error(`${field} 不能为空。`);
  return value.trim();
}
function safeComment(comment) {
  if (!comment || typeof comment !== 'object' || Array.isArray(comment)) throw new Error('comment 必须包含 author 和 text。');
  const author = requiredText(comment.author, 'comment.author');
  if (typeof comment.text !== 'string' || !comment.text.trim()) throw new Error('comment.text 必须是非空文本。');
  return { author, text: comment.text };
}
function dependencyIndex(result) {
  const records = [...result.parents, ...result.tickets];
  const recordsByPath = new Map();
  const duplicates = new Set();
  for (const record of records) {
    const key = record.relativePath.toLowerCase();
    if (recordsByPath.has(key)) duplicates.add(key);
    recordsByPath.set(key, record);
  }
  const ticketsByFeature = new Map();
  for (const record of result.tickets) {
    if (!record.ticketNumber || !record.featureName) continue;
    const featureKey = record.featureName.toLowerCase();
    if (!ticketsByFeature.has(featureKey)) ticketsByFeature.set(featureKey, new Map());
    const numbers = ticketsByFeature.get(featureKey);
    const group = numbers.get(record.ticketNumber) || [];
    group.push(record);
    numbers.set(record.ticketNumber, group);
  }
  const referenceTickets = (featureKey, number) => ticketsByFeature.get(featureKey)?.get(number) || [];
  const resolve = (owner, reference, source = null) => {
    const number = typeof reference === 'number'
      ? String(reference).padStart(2, '0')
      : (/^\d+$/.test(String(reference)) ? String(reference).padStart(2, '0') : null);
    if (number) {
      // 结构化调用方必须显式给出 kind（patch 由票文件回退），否则票号无法确定归属目录。
      const ticketOwner = owner.kind === 'ticket' ? owner
        : (owner.kind === 'map-ticket' ? { ...owner, kind: 'ticket' } : null);
      return { number, path: null, records: ticketOwner ? referenceTickets(ticketOwner.featureName.toLowerCase(), number) : [] };
    }
    const normalizedPath = String(reference).replaceAll('\\', '/');
    const targetPath = (normalizedPath.startsWith('.scratch/') ? normalizedPath : `.scratch/${normalizedPath}`).toLowerCase();
    const target = targetPath === source?.relativePath.toLowerCase() ? source : recordsByPath.get(targetPath);
    return { number: null, path: targetPath, records: target ? [target] : [] };
  };
  return { recordsByPath, duplicates, resolve };
}

async function dependencyGraphError(root, relativePath, feature, kind, ticketNumber, references, graph) {
  if (!references.length) return null;
  const result = graph ?? (await scanWorkspace(root)).result;
  const { recordsByPath, resolve: lookup } = dependencyIndex(result);
  const sourcePath = relativePath.toLowerCase();
  const source = recordsByPath.get(sourcePath) || {
    relativePath, featureName: feature, kind: kind === 'map-ticket' ? 'ticket' : kind, ticketNumber, blockedBy: [],
  };
  const resolve = (owner, reference) => lookup(owner, reference, source);
  const display = (record) => record.kind === 'ticket' && record.featureName.toLowerCase() === feature.toLowerCase()
    ? record.ticketNumber ?? record.relativePath
    : record.relativePath;
  const resolutionFailure = (reference, resolution) => {
    if (resolution.number) {
      if (String(ticketNumber).padStart(2, '0') === resolution.number) {
        return { message: `Blocked by 不能引用自身票号 ${reference}。`, data: { number: reference } };
      }
      if (!resolution.records.length) {
        return { message: `Blocked by 引用的同目录票号 ${reference} 不存在。`, data: { number: reference } };
      }
      if (resolution.records.length > 1) {
        return { message: `Blocked by 引用的同目录票号 ${reference} 重复。`, data: { number: reference } };
      }
    } else {
      if (resolution.path === sourcePath) {
        return { message: `Blocked by 不能引用自身文件 ${reference}。`, data: { relativePath: relativePath } };
      }
      if (!resolution.records.length) {
        return { message: `Blocked by 引用的路径 ${reference} 不存在。`, data: { reference } };
      }
      const target = resolution.records[0];
      const targetAllowed = target.kind === 'spec' || target.kind === 'map' || isDecisionType(target.ticketType) || target.ticketType === 'task';
      if (!targetAllowed) {
        return { message: `Blocked by 路径必须指向规格、实施票、决策票或探索地图：${reference}。`, data: { reference } };
      }
    }
    const target = resolution.records[0];
    if (target.recognition !== '已识别') {
      return { message: `Blocked by 引用的对象无法完整识别：${reference}。`, data: { reference, findings: target.findings } };
    }
    return null;
  };

  const direct = [];
  for (const reference of references) {
    const resolution = resolve(source, reference);
    const failure = resolutionFailure(reference, resolution);
    if (failure) return failure;
    direct.push(resolution.records[0]);
  }

  const active = [sourcePath];
  const done = new Set();
  let uncertain = null;
  const visit = (record) => {
    const recordPath = record.relativePath.toLowerCase();
    if (active.includes(recordPath)) return [...active.slice(active.indexOf(recordPath)), recordPath];
    if (done.has(recordPath)) return null;
    if (record.recognition !== '已识别') {
      uncertain = record;
      return null;
    }
    active.push(recordPath);
    for (const reference of record.blockedBy || []) {
      const resolution = resolve(record, reference);
      if (resolution.records.length !== 1) {
        uncertain = record;
        return null;
      }
      const dependency = resolution.records[0];
      const cycle = visit(dependency);
      if (cycle) return cycle;
      if (uncertain) return null;
    }
    active.pop();
    done.add(recordPath);
    return null;
  };
  for (const dependency of direct) {
    const cycle = visit(dependency);
    if (cycle) {
      const cycleLabels = cycle.map((recordPath) => {
        if (recordPath === sourcePath) return ticketNumber ? String(ticketNumber).padStart(2, '0') : relativePath;
        return display(recordsByPath.get(recordPath));
      });
      return { message: `Blocked by 会形成依赖环：${cycleLabels.join(' → ')}。`, data: { cycle: cycleLabels } };
    }
    if (uncertain) {
      const label = display(uncertain);
      return {
        message: `依赖图中的对象 ${label} 无法完整识别，已拒绝猜测。`,
        data: { relativePath: uncertain.relativePath },
      };
    }
  }
  return null;
}
async function titleIsPresent(markdown) {
  const lines = String(markdown).split(/(?<=\n)/);
  const heading = locateLine(lines, (line) => /^#[ \t]+(.+)$/.exec(line));
  const metadata = metadataFieldExists(lines, 'DSH-TITLE');
  return !!heading || metadata;
}

function checkedCreate(args) {
  if (args.reuse && typeof args.reuse === 'object') assertKeys(args.reuse, ['relativePath', 'expectedDigest']);
  assertKeys(args, ['feature', 'kind', 'ticketType', 'title', 'slug', 'status', 'labels', 'assignee', 'blockedBy', 'body', 'requestId', 'reuse']);
  if (args.reuse !== undefined && (!args.reuse || typeof args.reuse !== 'object' || Array.isArray(args.reuse)
    || typeof args.reuse.relativePath !== 'string' || !args.reuse.relativePath
    || typeof args.reuse.expectedDigest !== 'string' || !/^[a-f0-9]{64}$/.test(args.reuse.expectedDigest))) {
    throw new Error('reuse 必须包含具体目标 relativePath 和最新 expectedDigest。');
  }
  if (args.requestId !== undefined && (typeof args.requestId !== 'string' || !args.requestId.trim())) throw new Error('requestId 必须是非空文本。');
  const feature = featureValue(args.feature);
  const kind = kindValue(args.kind);
  const title = requiredText(args.title, 'title');
  let ticketType = null;
  if (kind === 'ticket') {
    if (!TICKET_TYPES.has(args.ticketType)) throw new Error('kind 为 ticket 时必须提供有效的 ticketType。');
    ticketType = args.ticketType;
  } else if (args.ticketType !== undefined) throw new Error('spec 和 map 不能提供 ticketType。');
  const labels = checkedLabels(args.labels);
  // wayfinder 决策票与 wayfinder:task 探索子票本身是待决策项，不该一出生就落入分诊。
  const isWayfinderTicket = kind === 'ticket' && (
    ['grilling', 'research', 'prototype'].includes(ticketType)
    || (ticketType === 'task' && labels.some((label) => normalized(label) === 'wayfinder:task')));
  const defaultStatus = kind === 'ticket' && !isWayfinderTicket ? 'needs-triage' : 'open';
  const status = checkedStatus(args.status, kind, ticketType, defaultStatus);
  const blockedBy = checkedBlockedBy(args.blockedBy, kind, ticketType);
  const ownerKind = blockedByKind(kind, ticketType);
  const assignee = args.assignee === undefined ? '' : checkedFieldString(args.assignee, 'assignee');
  if (args.body !== undefined && typeof args.body !== 'string') throw new Error('body 必须是文本。');
  if (args.body && /\0/.test(args.body)) throw new Error('body 不能包含 NUL 字符。');
  const slug = slugify(args.slug === undefined ? title : requiredText(args.slug, 'slug'));
  return { feature, kind, title, ticketType, labels, status, blockedBy, ownerKind, assignee, slug };
}

async function createIssue(root, args, now = () => new Date()) {
  const { feature, kind, title, ticketType, labels, status, blockedBy, ownerKind, assignee, slug } = checkedCreate(args);
  const updated = formatUpdatedValue(now());
  const { featureDirectory, issuesDirectory } = featurePaths(root, feature);
  const targetDirectory = kind === 'ticket' ? issuesDirectory : featureDirectory;
  const lockDirectory = writeLockDirectory(root, args, targetDirectory);
  return withDirectoryLock(lockDirectory, async () => {
    let targetExisted = false;
    try {
      const info = await fs.lstat(targetDirectory);
      targetExisted = info.isDirectory() && !info.isSymbolicLink();
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const realDirectory = await ensureDirectoryWithin(root, targetDirectory);
    const writeTargetFile = async (absolutePath, relativePath, markdown, bom = false, expectedDigest = null) => {
      try {
        await atomicWrite(absolutePath, writeDocument({ text: markdown, bom }), {
          beforeRename: async () => {
            if (!expectedDigest) {
              try { await readSafeBuffer(root, relativePath); throw Object.assign(new Error('目标文件在创建前已出现。'), { code: 'MATT_DIGEST_CONFLICT' }); }
              catch (error) { if (error.code !== 'ENOENT') throw error; }
              return;
            }
            const latest = readDocument(await readSafeBuffer(root, relativePath));
            const latestDigest = digest(latest.text);
            if (latestDigest !== expectedDigest || latest.bom !== bom) throw Object.assign(new Error('临时文件写好后目标内容或 BOM 已变化，未替换原文件。'), { code: 'MATT_DIGEST_CONFLICT', actualDigest: latestDigest });
          },
        });
      return null;
      } catch (error) {
        const conflict = error.code === 'MATT_DIGEST_CONFLICT';
        const data = {
          directory: { status: targetExisted ? 'unchanged' : 'created', path: realDirectory },
          file: { status: 'failed', path: relativePath }, execution: conflict ? 'conflict' : 'failed',
          verification: conflict ? 'not_required' : 'pending', reason: errorMessage(error),
          blockedBy: conflict ? 'digest_changed' : 'atomic_replace',
        };
        return receipt(targetExisted ? 'rejected' : 'partial', targetExisted ? `文件写入失败：${errorMessage(error)}` : `目录已创建但文件写入失败：${errorMessage(error)}`, data);
      }
    };
    const reuseExisting = async ({ relativePath, absolutePath, existing, message, number = null, entries = [] }) => {
      if (!args.reuse || args.reuse.relativePath !== relativePath) return receipt('rejected', '发现同名目标；复用必须针对具体目标授权。', {
        requestId: args.requestId ?? null, feature, kind, ...(number === null ? {} : { number: Number(number) }),
        relativePath, operation: 'create', execution: 'conflict', verification: 'not_required', reason: 'reuse_not_authorized',
      });
      const existingDigest = digest(existing.text);
      if (existingDigest !== args.reuse.expectedDigest) return receipt('rejected', '复用目标指纹已变化，请重新读取确认。', {
        requestId: args.requestId ?? null, feature, kind, ...(number === null ? {} : { number: Number(number) }),
        relativePath, operation: 'create', digestBefore: args.reuse.expectedDigest, digestAfter: existingDigest,
        execution: 'conflict', verification: 'not_required', reason: 'digest_changed',
      });
      let parsedExisting;
      try {
        parsedExisting = await parseRecord(root, { feature, kind, relativePath, markdown: existing.text, number, entries });
      } catch (error) { return receipt('rejected', '无法核实复用目标格式。', { relativePath, execution: 'conflict', verification: 'not_required', reason: errorMessage(error) }); }
      if (parsedExisting.recognition === '格式冲突') return receipt('rejected', '复用目标存在格式冲突。', { relativePath, findings: parsedExisting.findings, execution: 'conflict', verification: 'not_required', reason: 'format_conflict' });
      const requested = [
        ['status', args.status, parsedExisting.status],
        ['assignee', args.assignee, parsedExisting.assignee],
        ['labels', args.labels === undefined ? undefined : labelsForStatus(checkedLabels(args.labels), parsedExisting.status), parsedExisting.labels],
        ['blockedBy', args.blockedBy, parsedExisting.blockedBy],
        ['body', args.body, splitHeaderAndBody(existing.text).bodyText],
      ];
      const differs = requested.some(([key, value, actual]) => Object.hasOwn(args, key) && (
        key === 'labels' ? !sameLabels(value, actual)
          : key === 'blockedBy' ? normalizeBlocked(checkedBlockedBy(value, kind, ticketType)).join('|') !== normalizeBlocked(actual).join('|')
            : key === 'body' ? normalizedNewlines(value, existing.eol) !== normalizedNewlines(actual, existing.eol)
              : String(value) !== String(actual ?? '')
      ));
      if (differs) return receipt('rejected', '复用目标不满足显式约束；请先核实后使用 issue_patch。', { relativePath, execution: 'conflict', verification: 'not_required', reason: 'reuse_constraints_mismatch' });
      if (kind === 'ticket' && parsedExisting.ticketType !== ticketType) return receipt('rejected', '复用目标票据类型不符。', { relativePath, execution: 'conflict', verification: 'not_required', reason: 'ticket_type_mismatch' });
      const lines = existing.text.split(/(?<=\n)/);
      replaceHeaderField(lines, UPDATED_FIELD_PATTERN, updated, existing.eol);
      const markdown = lines.join('');
      const writeFailure = await writeTargetFile(absolutePath, relativePath, markdown, existing.bom, existingDigest);
      if (writeFailure) return writeFailure;
      let written;
      try { written = readDocument(await readSafeBuffer(root, relativePath)); }
      catch (error) { return receipt('partial', `复用写入已替换但独立读回失败：${errorMessage(error)}`, {
        requestId: args.requestId ?? null, feature, kind, ...(kind === 'ticket' ? { number: Number(number) } : {}), relativePath,
        operation: 'create', digestBefore: existingDigest, digestAfter: null, changedCount: 1,
        execution: 'failed', verification: 'pending', reason: errorMessage(error), blockedBy: 'readback',
      }); }
      const actualDigest = digest(written.text);
      let reparsed;
      try { reparsed = await parseRecord(root, { feature, kind, relativePath, markdown: written.text, number, entries }); }
      catch (error) { return receipt('partial', `写入已替换但读回解析失败：${errorMessage(error)}`, {
        requestId: args.requestId ?? null, feature, kind, ...(kind === 'ticket' ? { number: Number(number) } : {}), relativePath,
        operation: 'create', digestBefore: existingDigest, digestAfter: actualDigest, changedCount: 1,
        execution: 'failed', verification: 'pending', reason: errorMessage(error), blockedBy: 'readback_parse',
      }); }
      const mismatches = [];
      if (written.text !== markdown || written.bom !== existing.bom) mismatches.push('markdown');
      if (parseUpdatedValue(updated) !== reparsed.fieldUpdatedAt) mismatches.push('updated');
      if (mismatches.length) {
        return receipt('partial', '文件已写入但读回核对不符。', {
          relativePath, digest: actualDigest, mismatches, findings: reparsed.findings,
        });
      }
      return receipt('saved', message, {
        requestId: args.requestId ?? null, feature, kind, number: number === null ? null : Number(number), relativePath, operation: 'create',
        digestBefore: existingDigest, digestAfter: actualDigest, changedCount: 1, execution: 'success', verification: 'pending',
        reused: true, digest: actualDigest, updatedAt: reparsed.fieldUpdatedAt,
        ...(reparsed.findings.length ? { findings: reparsed.findings } : {}),
      });
    };
    if (kind !== 'ticket') {
      const relativePath = relativeFeaturePath(feature, `${kind}.md`);
      if (args.reuse && args.reuse.relativePath !== relativePath) return receipt('rejected', '授权复用目标不是本次规格或地图路径。', { execution: 'conflict', verification: 'not_required', reason: 'reuse_target_mismatch' });
      const absolutePath = path.join(realDirectory, `${kind}.md`);
      try {
        const existing = readDocument(await readSafeBuffer(root, relativePath));
        const parsed = parseMattMarkdown({ markdown: existing.text, kind, relativePath, featureName: feature });
        if (parsed.recognition === '格式冲突') return receipt('rejected', '已有文件存在格式冲突，未复用或覆盖。', { relativePath, findings: parsed.findings, execution: 'conflict', verification: 'not_required', reason: 'format_conflict' });
        if (await titleIsPresent(existing.text) && normalized(parsed.title) === normalized(title)) {
          if (Object.hasOwn(args, 'blockedBy')
            && normalizeBlocked(parsed.blockedBy).join('|') !== normalizeBlocked(blockedBy).join('|')) {
            return receipt('rejected', '规格已存在；请使用 issue_patch 更新 Blocked by。', { relativePath });
          }
          return reuseExisting({ relativePath, absolutePath, existing, message: `${kind === 'spec' ? '规格' : '探索地图'}已存在，复用原文件。` });
        }
        return receipt('rejected', `${kind === 'spec' ? '规格' : '探索地图'}文件已存在且标题不同，未覆盖原文件。`, { relativePath });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        if (args.reuse) return receipt('rejected', '授权复用目标不存在，未退化为新建。', { relativePath, execution: 'conflict', verification: 'not_required', reason: 'reuse_target_missing' });
      }
      if (kind === 'spec') {
        const failure = await dependencyGraphError(root, relativePath, feature, ownerKind, null, blockedBy);
        if (failure) return receipt('rejected', failure.message, failure.data);
      }
      const markdown = createMarkdown({ kind, title, status, blockedBy, body: args.body, updated });
      const parsed = await parseRecord(root, { feature, kind, relativePath, markdown });
      if (parsed.recognition === '格式冲突') return receipt('rejected', '文件存在格式冲突，未执行写入。', { findings: parsed.findings });
      const writeFailure = await writeTargetFile(absolutePath, relativePath, markdown);
      if (writeFailure) return writeFailure;
      let written;
      try { written = readDocument(await readSafeBuffer(root, relativePath)); }
      catch (error) { return receipt('partial', `文件已创建但独立读回失败：${errorMessage(error)}`, {
        requestId: args.requestId ?? null, feature, kind, number: null, relativePath, operation: 'create', digestBefore: null,
        digestAfter: null, changedCount: 1, execution: 'failed', verification: 'pending', reason: errorMessage(error), blockedBy: 'readback',
      }); }
      if (written.text !== markdown || written.bom) return receipt('partial', '文件已写入但读回核对不符。', {
        requestId: args.requestId ?? null, feature, kind, number: null, relativePath, operation: 'create', digestBefore: null,
        digestAfter: digest(written.text), changedCount: 1, execution: 'failed', verification: 'pending',
        reason: 'markdown_or_bom_mismatch', blockedBy: 'readback_compare', expectedDigest: digest(markdown), actualDigest: digest(written.text),
      });
      let reparsed;
      try { reparsed = await parseRecord(root, { feature, kind, relativePath, markdown: written.text }); }
      catch (error) { return receipt('partial', `文件已创建但读回解析失败：${errorMessage(error)}`, {
        requestId: args.requestId ?? null, feature, kind, number: null, relativePath, operation: 'create', digestBefore: null,
        digestAfter: digest(written.text), changedCount: 1, execution: 'failed', verification: 'pending', reason: errorMessage(error), blockedBy: 'readback_parse',
      }); }
      return receipt('saved', `${kind === 'spec' ? '规格' : '探索地图'}已创建。`, {
        requestId: args.requestId ?? null, feature, kind, number: null, relativePath, operation: 'create', digestBefore: null,
        digestAfter: digest(written.text), changedCount: 1, execution: 'success', verification: 'pending',
        reused: false, digest: digest(written.text),
        ...(reparsed.findings.length ? { findings: reparsed.findings } : {}),
      });
    }

    const entries = await fs.readdir(realDirectory, { withFileTypes: true });
    if (args.reuse && !entries.some((entry) => relativeFeaturePath(feature, `issues/${entry.name}`) === args.reuse.relativePath)) {
      return receipt('rejected', '授权复用目标不存在，未退化为新建。', { relativePath: args.reuse.relativePath, execution: 'conflict', verification: 'not_required', reason: 'reuse_target_missing' });
    }
    const info = ticketNumberInfo(entries);
    const matches = [];
    for (const { entry, number } of info.numbered) {
      const relativePath = relativeFeaturePath(feature, `issues/${entry.name}`);
      try {
        const existing = readDocument(await readSafeBuffer(root, relativePath));
        const parsed = await parseRecord(root, { feature, kind: 'ticket', relativePath, markdown: existing.text, number, entries });
        if (normalized(parsed.title) !== normalized(title)) continue;
        if (parsed.recognition === '格式冲突') return receipt('rejected', '已有同名候选存在格式冲突，未复用或创建。', { relativePath, findings: parsed.findings, execution: 'conflict', verification: 'not_required', reason: 'format_conflict' });
        matches.push({ entry, number, relativePath, absolutePath: path.join(realDirectory, entry.name), existing, parsed });
      } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    }
    if (matches.length > 1) return receipt('rejected', '发现多个同名候选，需维护者消歧。', {
      relativePaths: matches.map((match) => match.relativePath), execution: 'conflict', verification: 'not_required', reason: 'multiple_candidates',
    });
    if (args.reuse) {
      const target = matches.find((match) => match.relativePath === args.reuse.relativePath);
      if (!target) return receipt('rejected', '授权目标标题或票据类型不符，未复用或新建。', { relativePath: args.reuse.relativePath, execution: 'conflict', verification: 'not_required', reason: 'reuse_target_mismatch' });
      if (target.parsed.ticketType !== ticketType) return receipt('rejected', '授权目标票据类型不符。', { relativePath: target.relativePath, execution: 'conflict', verification: 'not_required', reason: 'ticket_type_mismatch' });
      return reuseExisting({ ...target, message: '相同类型和标题的票据已存在，复用原文件。', entries });
    }
    if (matches.length) return receipt('rejected', '发现同名目标；复用必须针对具体目标授权。', {
      relativePaths: matches.map((match) => match.relativePath), execution: 'conflict', verification: 'not_required', reason: 'reuse_not_authorized',
    });
    const occupied = new Set(info.counts.keys());
    let allocated = 1;
    while (occupied.has(String(allocated).padStart(2, '0'))) allocated += 1;
    const number = String(allocated).padStart(2, '0');
    const fileName = `${number}-${slug}.md`;
    const relativePath = relativeFeaturePath(feature, `issues/${fileName}`);
    const blockedFailure = await dependencyGraphError(root, relativePath, feature, ownerKind, number, blockedBy);
    if (blockedFailure) return receipt('rejected', blockedFailure.message, blockedFailure.data);
    const absolutePath = path.join(realDirectory, fileName);
    const markdown = createMarkdown({ kind, number, title, ticketType, status, labels, blockedBy, assignee, body: args.body, updated });
    // 创建时声明的 ticketType 就是这张票的父级意图：缺 Type 的票在双容器目录里也能按它归属。
    const parsed = await parseRecord(root, {
      feature, kind: 'ticket', relativePath, markdown, number, entries, parentKindHint: parentKindForType(ticketType),
    });
    if (parsed.recognition === '格式冲突') return receipt('rejected', '文件存在格式冲突，未执行写入。', { findings: parsed.findings });
    if (parsed.parentKind === null && parsed.typeIssue) {
      return receipt('rejected', '票据类型无法写入父级，未创建文件。', { typeIssue: parsed.typeIssue, findings: parsed.findings });
    }
    const writeFailure = await writeTargetFile(absolutePath, relativePath, markdown);
    if (writeFailure) return writeFailure;
    let written;
    try { written = readDocument(await readSafeBuffer(root, relativePath)); }
    catch (error) { return receipt('partial', `票据已创建但独立读回失败：${errorMessage(error)}`, {
      requestId: args.requestId ?? null, feature, kind, number: allocated, relativePath, operation: 'create', digestBefore: null,
      digestAfter: null, changedCount: 1, execution: 'failed', verification: 'pending', reason: errorMessage(error), blockedBy: 'readback',
    }); }
    if (written.text !== markdown || written.bom) return receipt('partial', '文件已写入但读回核对不符。', {
      requestId: args.requestId ?? null, feature, kind, number: allocated, relativePath, operation: 'create', digestBefore: null,
      digestAfter: digest(written.text), changedCount: 1, execution: 'failed', verification: 'pending',
      reason: 'markdown_or_bom_mismatch', blockedBy: 'readback_compare', expectedDigest: digest(markdown), actualDigest: digest(written.text),
    });
    let reparsed;
    try { reparsed = await parseRecord(root, {
      feature, kind: 'ticket', relativePath, markdown: written.text, number, entries: [...entries, { name: fileName }],
      parentKindHint: parentKindForType(ticketType),
    }); } catch (error) { return receipt('partial', `票据已创建但读回解析失败：${errorMessage(error)}`, {
      requestId: args.requestId ?? null, feature, kind, number: allocated, relativePath, operation: 'create', digestBefore: null,
      digestAfter: digest(written.text), changedCount: 1, execution: 'failed', verification: 'pending', reason: errorMessage(error), blockedBy: 'readback_parse',
    }); }
    return receipt('saved', '票据已创建。', {
      requestId: args.requestId ?? null, feature, kind, number: allocated, relativePath, operation: 'create', digestBefore: null,
      digestAfter: digest(written.text), changedCount: 1, execution: 'success', verification: 'pending',
      reused: false, digest: digest(written.text),
      ...(reparsed.findings.length ? { findings: reparsed.findings } : {}),
    });
  });
}
const VIEW_SCHEMA = {
  type: 'string', enum: ['working', 'human', 'full', 'summary'],
  description: '正式区、含标记的附录、全文或执行摘要，仅返回一份 markdown。缺失或异常时按 reason 和 readView 补读。',
};

function selectView(markdown, view) {
  if (!VIEW_SCHEMA.enum.includes(view)) throw new Error('view 无效。');
  const sections = recordSections(markdown);
  if (sections.reason) return { view: 'full', markdown, reason: sections.reason };
  const reason = view === 'summary' ? sections.summaryReason : view === 'human' && !sections.human ? 'missing_human' : null;
  return { view, markdown: view === 'full' ? markdown : sections[view], ...(reason ? { reason, readView: 'working' } : {}) };
}

async function readIssue(root, args) {
  assertKeys(args, ['feature', 'kind', 'number', 'includeBody', 'view']);
  if (args.includeBody !== undefined && typeof args.includeBody !== 'boolean') throw new Error('includeBody 必须是布尔值。');
  const feature = featureValue(args.feature);
  const kind = kindValue(args.kind);
  if (kind === 'ticket' && (!Number.isSafeInteger(args.number) || args.number < 1)) throw new Error('读取票据时必须提供正整数 number。');
  let relativePath;
  let entries = [];
  let number = null;
  if (kind === 'ticket') {
    entries = await issueEntries(root, feature);
    number = String(args.number).padStart(2, '0');
    const matches = entries.filter((entry) => parseTicketNumber(entry.name) === number);
    if (!matches.length) return receipt('rejected', `未找到票号 ${args.number}。`);
    if (matches.length > 1) return receipt('rejected', `票号 ${args.number} 在目录中重复，无法唯一读取。`, { number: args.number });
    relativePath = relativeFeaturePath(feature, `issues/${matches[0].name}`);
  } else relativePath = relativeFeaturePath(feature, `${kind}.md`);
  const doc = readDocument(await readSafeBuffer(root, relativePath));
  if (kind !== 'ticket') entries = [];
  const parsed = await parseRecord(root, { feature, kind, relativePath, markdown: doc.text, number, entries });
  return receipt('saved', '已读取 Markdown 对象。', {
    relativePath, kind: parsed.kind, ticketType: parsed.ticketType ?? null, ticketTypeSource: parsed.ticketTypeSource, category: parsed.category, title: parsed.title,
    status: parsed.status, statusSource: parsed.statusSource, assignee: parsed.assignee, labels: parsed.labels, blockedBy: parsed.blockedBy,
    recognition: parsed.recognition, ownershipConfirmed: parsed.ownershipConfirmed, findings: parsed.findings,
    updatedAt: parsed.fieldUpdatedAt,
    digest: digest(doc.text),
    ...(args.view === undefined
      ? { markdown: doc.text, ...(args.includeBody === false ? {} : { body: splitHeaderAndBody(doc.text).bodyText }) }
      : selectView(doc.text, args.view)),
  });
}

const BATCH_LIMIT = 25;
const MIN_BATCH_CHARS = 1024;
const MAX_BATCH_CHARS = 256000;

function checkBudget(maxChars) {
  if (!Number.isSafeInteger(maxChars) || maxChars < MIN_BATCH_CHARS || maxChars > MAX_BATCH_CHARS) {
    throw new Error(`maxChars 必须是 ${MIN_BATCH_CHARS} 到 ${MAX_BATCH_CHARS} 的整数。`);
  }

}

// 预算已扣除外层回执。游标跨单读与批读通用，旧请求保留原游标格式。
function pageView(root, data, cursor, remaining, defer = false) {
  const { relativePath, digest: version, markdown, view } = data;
  const cursorAt = (offset) => offset + '.' + digest(JSON.stringify([root, relativePath, version, offset, ...(view ? [view] : [])]));
  const start = cursor === undefined ? 0 : Number(String(cursor).split('.', 1)[0]);
  if (cursor !== undefined && (!Number.isSafeInteger(start) || start <= 0 || start >= markdown.length || cursor !== cursorAt(start))) {
    throw new Error('续读位置无效、事项或视图不匹配或版本已变化，请丢弃旧片段并从头重读。');
  }
  const item = { ...data, markdown: markdown.slice(start), nextCursor: null };
  if (JSON.stringify(item).length <= remaining) return item;
  if (defer) return null;
  let low = start, high = Math.min(markdown.length - 1, start + remaining);
  while (low < high) {
    const end = Math.ceil((low + high) / 2);
    const part = { ...item, markdown: markdown.slice(start, end), nextCursor: cursorAt(end) };
    if (JSON.stringify(part).length <= remaining) low = end;
    else high = end - 1;
  }
  if (low > start && /[\uD800-\uDBFF]/.test(markdown[low - 1])) low--;
  if (low === start) throw new Error('预算不足以容纳此项及续读位置，请调高 maxChars。');
  return { ...item, markdown: markdown.slice(start, low), nextCursor: cursorAt(low) };
}

async function getIssue(root, args) {
  if (args.view === undefined) return readIssue(root, args);
  const { cursor, maxChars = 64000, ...identity } = args;
  checkBudget(maxChars);
  const response = await readIssue(root, identity);
  if (response.status !== 'saved') return response;
  const overhead = JSON.stringify({ ...response, data: null }).length - 4;
  response.data = pageView(root, response.data, cursor, maxChars - overhead);
  return response;
}

async function getManyIssues(root, args) {
  assertKeys(args, ['items', 'maxChars']);
  const { items, maxChars = 64000 } = args;
  if (!Array.isArray(items) || !items.length) throw new Error('items 必须是非空事项数组。');
  checkBudget(maxChars);
  const data = { items: [], nextIndex: 0 };
  const response = receipt('saved', '批读结果按请求下标返回，请核对失败项和续读位置。', data);
  for (let index = 0; index < Math.min(items.length, BATCH_LIMIT); index += 1) {
    const nextIndex = index + 1 < items.length ? index + 1 : null;
    // 预算计入整个回执、JSON 转义和分隔符。已有结果时将放不下的整项留给下一批。
    const remaining = maxChars - JSON.stringify({ ...response, data: { ...data, nextIndex } }).length - (index ? 1 : 0);
    let item;
    try {
      const { cursor, ...identity } = items[index];
      const read = await readIssue(root, { ...identity, includeBody: false });
      if (read.status !== 'saved') throw new Error(read.message);
      const { relativePath, digest, markdown, view, reason, readView } = read.data;
      item = pageView(root, { index, relativePath, digest, markdown, ...(view && { view }), ...(reason && { reason }), ...(readView && { readView }) }, cursor, remaining, index > 0);
      if (!item) break;
    } catch (error) {
      item = { index, reason: errorMessage(error) };
      if (JSON.stringify(item).length > remaining) {
        if (index) break;
        item.reason = '读取失败，错误详情超过预算，请单独重试并检查事项身份。';
      }
    }
    data.items.push(item);
    data.nextIndex = nextIndex;
    if (item.nextCursor) break;
  }
  return response;
}

function scanIdentity({ featureName, kind, ticketNumber, duplicateTicketNumber }) {
  const number = Number(ticketNumber);
  featureValue(featureName);
  if (kind === 'ticket') {
    if (duplicateTicketNumber) throw new Error('票号重复，无法唯一读取。');
    if (!Number.isSafeInteger(number) || number < 1 || String(number).padStart(2, '0') !== ticketNumber) {
      throw new Error('文件名缺少可直接读取的规范票号。');
    }
  }
  return { feature: featureName, kind, ...(kind === 'ticket' ? { number } : {}) };
}

async function issueContext(root, args) {
  assertKeys(args, ['feature', 'kind', 'number', 'maxChars']);
  const feature = featureValue(args.feature);
  const kind = kindValue(args.kind);
  const { number, maxChars = 64000 } = args;
  checkBudget(maxChars);
  if (kind === 'ticket' ? !Number.isSafeInteger(number) || number < 1 : number !== undefined) {
    throw new Error('仅票据必须提供正整数 number。');
  }
  const { result, bodies } = await scanWorkspace(root);
  const records = [...result.parents, ...result.tickets].filter(r => !r.virtual);
  const matches = records.filter(r => r.featureName === feature && r.kind === kind &&
    (kind !== 'ticket' || Number(r.ticketNumber) === number));
  if (matches.length !== 1 || !bodies.has(matches[0].id)) {
    return receipt('rejected', '目标缺失、不可读或不唯一，请用 issue_list 核对。',
      { reason: matches.length > 1 ? 'ambiguous' : 'unavailable', scanComplete: false });
  }
  const target = matches[0];
  scanIdentity(target);
  const errors = [...result.errors];
  const { resolve, duplicates, recordsByPath } = dependencyIndex(result);
  const identities = new Map();
  const sections = new Map();
  function sectionsOf(record) {
    if (!sections.has(record)) {
      const parts = recordSections(bodies.get(record.id).markdown);
      sections.set(record, parts);
      if (parts.reason) errors.push({ relativePath: record.relativePath, reason: parts.reason });
    }
    return sections.get(record);
  }
  for (const r of records) {
    if (!bodies.has(r.id)) continue;
    try {
      identities.set(r, scanIdentity(r));
    } catch (error) {
      errors.push({ relativePath: r.relativePath, reason: errorMessage(error) });
    }
    // 边界异常时旧解析器保留全文，不能把附录示例误报为接入方。
    const raw = bodies.get(r.id).markdown;
    if (raw.includes('matt:human-notes:')) sectionsOf(r);
    if (fieldFindings('blockedBy', r).length && !r.blockedBy.length) {
      errors.push({ relativePath: r.relativePath, reason: 'invalid_blocked_by' });
    }
  }

  const related = new Map();
  function include(record, relation) {
    if (!record) return;
    if (!related.has(record)) related.set(record, new Set());
    related.get(record).add(relation);
  }
  include(target, 'self');
  const parent = records.find(r => r.id === target.parentId);
  if (target.ownershipConfirmed && !sections.get(target)?.reason) include(parent, 'parent');
  else if (parent || target.typeIssue) errors.push({ relativePath: target.relativePath, reason: 'uncertain_parent' });

  const edges = new Map();
  for (const r of records) {
    const dependencies = new Set();
    edges.set(r, dependencies);
    if (sections.get(r)?.reason) continue;
    for (const ref of r.blockedBy) {
      const match = resolve(r, ref);
      const ambiguous = match.records.length > 1 || duplicates.has(match.path);
      const dependency = match.records[0];
      if (ambiguous || !dependency) {
        errors.push({ relativePath: r.relativePath, reference: ref, reason: ambiguous ? 'ambiguous' : 'missing' });
        continue;
      }
      dependencies.add(dependency);
      if (r === target) include(dependency, 'prerequisite');
      if (dependency === target) include(r, 'dependent');
    }
  }
  // 只沿索引边检查是否回到当前事项，不展开间接事项的正文。
  const reachable = new Set(edges.get(target));
  for (const r of reachable) {
    if (r === target) break;
    for (const next of edges.get(r) ?? []) reachable.add(next);
  }
  const cycle = reachable.has(target);
  // 只定位直接事项正式区中的显式链接。ADR 不打开，也不从链接文字推断决定。
  const decisions = [];
  const direct = [...related.keys()];
  for (const r of direct) {
    if (!identities.has(r)) continue;
    const parts = sectionsOf(r);
    if (parts.reason) continue;
    const source = r.relativePath;
    const seen = new Set();
    for (const line of withoutFencedCode(parts.working)) {
      for (const [, href] of line.matchAll(/\[[^\]\[]*\]\(([^\s()?#]+\.md)(?:#[^\s()]*)?\)/gi)) {
        if (/^(?:\/|[a-z]+:)|\\/i.test(href)) continue;
        const relativePath = path.posix.join(path.posix.dirname(source), href);
        if (seen.has(relativePath)) continue;
        seen.add(relativePath);
        const key = relativePath.toLowerCase();
        const linked = recordsByPath.get(key);
        if (/^docs\/adr\/[^/]+\.md$/i.test(relativePath)) {
          decisions.push({ source, relativePath });
        } else if (duplicates.has(key)) {
          errors.push({ relativePath: source, reference: href, reason: 'ambiguous' });
        } else if (linked && (linked.kind === 'map' || isDecisionType(linked.ticketType))) {
          decisions.push({ source, relativePath: linked.relativePath });
          include(linked, 'decision');
        } else if (!linked && /^\.scratch\/[^/]+\/(?:map|issues\/[^/]+)\.md$/i.test(relativePath)) {
          errors.push({ relativePath: source, reference: href, reason: 'missing' });
        }
      }
    }
  }
  const items = [];
  for (const [r, relations] of related) {
    if (!identities.has(r)) continue;
    const raw = bodies.get(r.id).markdown;
    const parts = sectionsOf(r);
    const reason = parts.reason || parts.summaryReason;
    items.push({ ...identities.get(r), relativePath: r.relativePath, relations: [...relations],
      ...(!parts.reason && { title: r.title, status: r.status }), digest: raw.startsWith('\uFEFF') ? digest(raw.slice(1)) : r.contentHash,
      ...(reason ? { reason, readView: parts.reason ? 'full' : 'working' } : { summary: parts.summary }) });
  }
  return contextReceipt({ items, cycle, errors, decisions }, maxChars);
}

function contextReceipt({ items, cycle, errors, decisions }, maxChars) {
  // 先保留关系和定位信息，再按剩余预算放入整段摘要。false 比 true 多占一个字符。
  const data = { items: [], cycle, scanComplete: !errors.length, errors: [], decisions: [], truncated: false };
  const response = receipt('saved', '仅列直接关系及已有记录。截断时增大预算或用 issue_list 和 issue_get_many 补读。', data);
  let remaining = maxChars - JSON.stringify(response).length;
  const pending = [];
  for (const [name, rows] of Object.entries({ items, errors, decisions })) {
    for (const row of rows) {
      const { summary, ...entry } = row;
      if (summary) entry.readView = 'summary';
      const size = JSON.stringify(entry).length + (data[name].length ? 1 : 0);
      if (size > remaining) {
        data.truncated = true;
        continue;
      }
      remaining -= size;
      data[name].push(entry);
      if (summary) pending.push({ entry, summary });
    }
  }
  for (const { entry, summary } of pending) {
    const extra = JSON.stringify({ summary }).length - JSON.stringify({ readView: 'summary' }).length;
    if (extra > remaining) {
      data.truncated = true;
      continue;
    }
    remaining -= extra;
    delete entry.readView;
    entry.summary = summary;
  }
  return response;
}

async function listIssues(root, args) {
  assertKeys(args, ['feature', 'kind', 'ticketType', 'status', 'blocked', 'compact', 'pageSize', 'cursor']);
  if (args.compact !== undefined && typeof args.compact !== 'boolean') throw new Error('compact 必须是布尔值。');
  if (args.pageSize !== undefined && (!Number.isSafeInteger(args.pageSize) || args.pageSize < 1 || args.pageSize > 500)) throw new Error('pageSize 必须是 1 到 500 的整数。');
  if (args.cursor !== undefined && typeof args.cursor !== 'string') throw new Error('cursor 必须是文本。');
  const feature = args.feature === undefined ? null : featureValue(args.feature);
  const kind = args.kind === undefined ? null : kindValue(args.kind);
  if (args.ticketType !== undefined && !TICKET_TYPES.has(args.ticketType)) throw new Error('ticketType 无效。');
  if (args.status !== undefined && typeof args.status !== 'string') throw new Error('status 必须是文本。');
  if (args.blocked !== undefined && typeof args.blocked !== 'boolean') throw new Error('blocked 必须是布尔值。');
  const { result, bodies } = await scanWorkspace(root);
  const candidates = [...result.parents, ...result.tickets].filter((record) => !record.virtual);
  const records = candidates.filter((record) => (!feature || record.relativePath.startsWith(`.scratch/${feature}/`))
      && (!kind || record.kind === kind)
      && (args.ticketType === undefined || record.ticketType === args.ticketType)
      && (args.status === undefined || normalized(record.status) === normalized(args.status)))
    .filter((record) => {
      if (args.blocked === undefined) return true;
      return args.blocked ? !!record.blocked : !record.blocked;
    });
  const compact = args.compact === true || args.pageSize !== undefined || args.cursor !== undefined;
  if (!compact) {
    const items = records.map((record) => ({
      number: record.ticketNumber ? Number(record.ticketNumber) : null, relativePath: record.relativePath,
      kind: record.kind, ticketType: record.ticketType ?? null, ticketTypeSource: record.ticketTypeSource, category: record.category, title: record.title, status: record.status,
      assignee: record.assignee, blockedBy: record.blockedBy, recognition: record.recognition,
    }));
    return receipt('saved', '已列出符合条件的 Markdown 对象。', { items });
  }
  const items = [];
  const errors = [...result.errors];
  const totals = { spec: 0, map: 0, ticket: 0, total: 0 };
  for (const record of records) {
    const { id, kind, relativePath, title, status } = record;
    const raw = bodies.get(id)?.markdown;
    if (raw === undefined) continue; // 读取失败已由 scanWorkspace 逐项记录。
    let identity;
    try {
      identity = scanIdentity(record);
    } catch (error) {
      errors.push({ relativePath, reason: errorMessage(error) });
      continue;
    }
    items.push({
      ...identity, relativePath, title, status,
      ticketType: record.ticketType ?? null, assignee: record.assignee, blockedBy: record.blockedBy,
      blocked: record.blocked, recognition: record.recognition,
      digest: raw.startsWith('\uFEFF') ? digest(raw.slice(1)) : record.contentHash,
    });
    totals[kind] += 1;
  }
  totals.total = items.length;
  const version = digest(JSON.stringify([root, feature, kind, args.ticketType, args.status, args.blocked, items, errors]));
  const cursorAt = (offset) => offset + '.' + digest(version + ':' + offset);
  const offset = args.cursor === undefined ? 0 : Number(args.cursor.split('.', 1)[0]);
  if (args.cursor !== undefined && (!Number.isSafeInteger(offset) || offset <= 0 || offset >= items.length || args.cursor !== cursorAt(offset))) {
    throw new Error('游标无效或扫描数据已变化；请从第一页重新列出。');
  }
  const end = offset + (args.pageSize ?? 100);
  return receipt('saved', '已列出符合条件的 Markdown 对象。', {
    items: items.slice(offset, end), totals, nextCursor: end < items.length ? cursorAt(end) : null,
    scanComplete: errors.length === 0, errors,
  });
}

function checkedPatch(args) {
  assertKeys(args, ['feature', 'kind', 'number', 'expectedDigest', 'requestId', 'type', 'title', 'status', 'assignee', 'labels', 'blockedBy', 'body', 'edits', 'bodyDigest', 'comment', 'humanNotes']);
  if (args.requestId !== undefined && (typeof args.requestId !== 'string' || !args.requestId.trim())) throw new Error('requestId 必须是非空文本。');
  const feature = featureValue(args.feature);
  const kind = kindValue(args.kind);
  const changedFields = WRITE_FIELDS.filter((field) => Object.hasOwn(args, field));
  if (!changedFields.length) throw new Error('patch 至少需要一个可写字段。');
  if (kind === 'ticket' && (!Number.isSafeInteger(args.number) || args.number < 1)) throw new Error('修改票据时必须提供正整数 number。');
  if (args.expectedDigest !== undefined && typeof args.expectedDigest !== 'string') throw new Error('expectedDigest 必须是文本。');
  if (Object.hasOwn(args, 'humanNotes') && typeof args.humanNotes !== 'string') throw new Error('humanNotes 必须是完整附录文本或空字符串。');
  if (Object.hasOwn(args, 'body') && typeof args.body !== 'string') throw new Error('body 必须是文本。');
  if (Object.hasOwn(args, 'edits') && Object.hasOwn(args, 'body')) throw new Error('edits 与整段 body 替换互斥。');
  if (Object.hasOwn(args, 'edits') && (!Array.isArray(args.edits) || !args.edits.length)) throw new Error('edits 必须是非空数组。');
  if (Object.hasOwn(args, 'edits')) {
    for (const [editIndex, edit] of args.edits.entries()) {
      if (!edit || typeof edit !== 'object' || Array.isArray(edit) || Object.keys(edit).some((key) => !['oldText', 'newText'].includes(key)) || typeof edit.oldText !== 'string' || edit.oldText === '' || typeof edit.newText !== 'string') {
        return receipt('rejected', '每个 edit 必须包含非空 oldText 与文本 newText。', { field: 'edits', editIndex, reason: 'invalid_edit', execution: 'not_executed', verification: 'not_required' });
      }
    }
  }
  return { feature, kind, changedFields };
}

async function patchIssue(root, args, now = () => new Date()) {
  const checked = checkedPatch(args);
  if (checked.status === 'rejected') return checked;
  const { feature, kind, changedFields } = checked;
  if ((Object.hasOwn(args, 'body') || Object.hasOwn(args, 'edits') || Object.hasOwn(args, 'humanNotes')) && args.bodyDigest !== args.expectedDigest) {
    return receipt('rejected', '替换正文必须提供与 expectedDigest 完全相同的 bodyDigest。', { expectedDigest: args.expectedDigest ?? null, bodyDigest: args.bodyDigest ?? null });
  }
  const { featureDirectory, issuesDirectory } = featurePaths(root, feature);
  const targetDirectory = kind === 'ticket' ? issuesDirectory : featureDirectory;
  const lockDirectory = writeLockDirectory(root, args, targetDirectory);
  return withDirectoryLock(lockDirectory, async () => {
    let relativePath;
    let entries = [];
    let number = null;
    if (kind === 'ticket') {
      entries = await issueEntries(root, feature);
      const wanted = String(args.number).padStart(2, '0');
      const matches = entries.filter((entry) => parseTicketNumber(entry.name) === wanted);
      if (!matches.length) return receipt('rejected', `未找到票号 ${args.number}。`, { number: args.number });
      if (matches.length > 1) return receipt('rejected', `票号 ${args.number} 在目录中重复，无法安全修改。`, { number: args.number });
      number = wanted;
      relativePath = relativeFeaturePath(feature, `issues/${matches[0].name}`);
    } else relativePath = relativeFeaturePath(feature, `${kind}.md`);
    const before = readDocument(await readSafeBuffer(root, relativePath));
    const actualDigest = digest(before.text);
    if (!args.expectedDigest || args.expectedDigest !== actualDigest) {
      return receipt('rejected', '文件指纹缺失或已变化，未写入任何内容。', { relativePath, expectedDigest: args.expectedDigest ?? null, actualDigest, digestAfter: actualDigest });
    }
    // 指纹与原子替换校验始终覆盖全文，字段定位和正文修改只在正式区进行。
    const sections = recordSections(before.text);
    if (sections.reason) return receipt('rejected', '记录边界异常，请核对全文后修复。', { reason: sections.reason });
    const working = sections.working;
    const parsed = await parseRecord(root, { feature, kind, relativePath, markdown: working, number, entries });
    if (parsed.recognition === '格式冲突') return receipt('rejected', '文件存在格式冲突，未执行写入。', { findings: parsed.findings });
    if (Object.hasOwn(args, 'status') && kind === 'ticket' && parsed.typeIssue) {
      return receipt('rejected', '票据 Type 无法确定，不能安全写入 Status。', { typeIssue: parsed.typeIssue, findings: parsed.findings });
    }
    if (Object.hasOwn(args, 'type') && parsed.typeIssue === 'conflict') {
      return receipt('rejected', '文件含有互相冲突的 Type 字段，无法确认该改写哪一行。', { typeIssue: parsed.typeIssue, findings: parsed.findings });
    }
    const expected = {};
    const effectiveType = Object.hasOwn(args, 'type') ? args.type : parsed.ticketType;
    if (Object.hasOwn(args, 'type')) expected.type = checkedTicketType(args.type, kind);
    if (Object.hasOwn(args, 'title')) expected.title = checkedFieldString(args.title, 'title');
    if (Object.hasOwn(args, 'status')) expected.status = checkedStatus(args.status, kind, effectiveType);
    if (Object.hasOwn(args, 'assignee')) expected.assignee = checkedFieldString(args.assignee, 'assignee');
    if (Object.hasOwn(args, 'labels')) expected.labels = checkedLabels(args.labels);
    if (Object.hasOwn(args, 'blockedBy')) expected.blockedBy = checkedBlockedBy(args.blockedBy, kind, effectiveType);
    if (Object.hasOwn(args, 'body')) {
      // 旧客户端可能回传完整 body。只接受原样带回的附录，仍从磁盘拼回原始字节。
      const body = recordSections(args.body);
      if (body.human && body.human !== sections.human) return receipt('rejected', '请通过 humanNotes 显式维护附录。', { reason: 'protected_human' });
      expected.body = body.working;
    }
    if (Object.hasOwn(args, 'edits')) expected.edits = args.edits;
    if (Object.hasOwn(args, 'comment')) expected.comment = safeComment(args.comment);
    const explicitLabels = Object.hasOwn(expected, 'labels');
    const requestedLabels = explicitLabels ? expected.labels : [];
    const effectiveStatus = Object.hasOwn(expected, 'status') ? expected.status : parsed.status;
    if (Object.hasOwn(expected, 'status') || explicitLabels) {
      const sourceLabels = explicitLabels ? expected.labels : parsed.labels;
      const normalizedLabels = labelsForStatus(sourceLabels, effectiveStatus);
      if (explicitLabels || !sameLabels(normalizedLabels, parsed.labels)) expected.labels = normalizedLabels;
    }
    const statusLabelChanges = Object.hasOwn(expected, 'status') && !Object.hasOwn(args, 'labels')
      && Object.hasOwn(expected, 'labels')
      ? labelChangeSummary(parsed.labels, expected.labels)
      : null;

    let lines = working.split(/(?<=\n)/);
    let fieldLocations = patchFieldLocations(lines);
    for (const field of ['title', 'status', 'assignee', 'labels', 'blockedBy']) {
      if (!Object.hasOwn(expected, field)) continue;
      const findings = fieldFindings(field, parsed);
      if (findings.length) return receipt('rejected', `${field} 对应的解析发现尚未消除，未执行写入。`, { field, findings });
    }
    // 时间行一律在字段替换前写入：已有就改写，没有就按锚点插到字段区末尾。
    const stamp = formatUpdatedValue(now());
    replaceHeaderField(lines, UPDATED_FIELD_PATTERN, stamp, before.eol);
    const { headerText } = splitHeaderAndBody(lines.join(''));
    if (explicitLabels) {
      const triageLabels = requestedLabels.filter((label) => TRIAGE.includes(normalized(label)));
      if (triageLabels.length > 1) {
        return receipt('rejected', '一次只能有一枚 triage 状态标签；收到：' + triageLabels.join('、') + '。未写入任何内容。', { field: 'labels', triageLabels });
      }
      if (triageLabels.length === 1 && normalized(triageLabels[0]) !== normalized(effectiveStatus)) {
        const [triageLabel] = triageLabels;
        return receipt('rejected', 'triage 标签 ' + triageLabel + ' 与生效状态 ' + effectiveStatus + ' 不一致；要改状态用 status 参数。未写入任何内容。', { field: 'labels', triageLabel, effectiveStatus });
      }
    }
    const insertionRows = [];
    const rowFormat = {
      type: () => `Type: ${expected.type}`,
      status: () => `Status: ${expected.status}`,
      labels: () => `Label: ${expected.labels.join(', ')}`,
      blockedBy: () => 'Blocked by: —',
      assignee: () => `Assignees: ${expected.assignee}`,
    };
    // Type 排在最前：插入位置按锚点顺序走，它因此紧跟在标题之后、其它字段之前。
    for (const field of ['type', 'status', 'labels', 'blockedBy', 'assignee']) {
      if (Object.hasOwn(expected, field) && !fieldLocations[field].visible && !fieldLocations[field].metadata) {
        insertionRows.push(rowFormat[field]());
      }
    }
    if (insertionRows.length) {
      insertVisibleFields(lines, headerText, insertionRows, before.eol, working.endsWith('\n'));
      fieldLocations = patchFieldLocations(lines);
    }
    if (Object.hasOwn(expected, 'blockedBy')) {
      // 依赖 owner 必须与 checkedBlockedBy 用同一个生效 Type：同一次调用里改了 type 就不能再按旧类型判。
      const failure = await dependencyGraphError(root, relativePath, feature, blockedByKind(kind, effectiveType), number, expected.blockedBy);
      if (failure) return receipt('rejected', failure.message, failure.data);
    }
    let updatedLines = lines;
    if (Object.hasOwn(expected, 'type')) {
      if (fieldLocations.type.visible) replaceVisibleField(updatedLines, TYPE_FIELD_PATTERN, expected.type);
      // DSH-ISSUE-KIND 也承载票据 Type；显式 Type 赢，但标记留着会继续报冲突，所以两处都改写。
      if (fieldLocations.type.metadata) replaceMetadataField(updatedLines, 'DSH-ISSUE-KIND', expected.type);
    }
    if (Object.hasOwn(expected, 'title')) {
      if (fieldLocations.title.visible) replaceHeading(updatedLines, expected.title);
      else if (!fieldLocations.title.metadata) updatedLines.splice(0, 0, `# ${expected.title}${before.eol}`, before.eol);
      if (fieldLocations.title.metadata) replaceMetadataField(updatedLines, 'DSH-TITLE', expected.title);
    }
    if (Object.hasOwn(expected, 'status')) {
      if (fieldLocations.status.visible) replaceVisibleField(updatedLines, STATUS_FIELD_PATTERN, expected.status);
      if (fieldLocations.status.metadata) replaceMetadataField(updatedLines, 'DSH-STATUS', expected.status);
    }
    if (Object.hasOwn(expected, 'assignee')) {
      if (fieldLocations.assignee.visible) replaceVisibleField(updatedLines, 'Assignees?', expected.assignee);
      if (fieldLocations.assignee.metadata) replaceMetadataField(updatedLines, 'DSH-ASSIGNEES', expected.assignee);
    }
    if (Object.hasOwn(expected, 'labels')) {
      const value = expected.labels.join(', ');
      if (fieldLocations.labels.visible) replaceVisibleField(updatedLines, 'Labels?', value);
      if (fieldLocations.labels.metadata) replaceMetadataField(updatedLines, 'DSH-LABELS', value);
    }
    if (Object.hasOwn(expected, 'blockedBy')) {
      const value = expected.blockedBy.length ? normalizeBlocked(expected.blockedBy).join(', ') : '—';
      if (fieldLocations.blockedBy.visible) replaceBlockedField(updatedLines, expected.blockedBy, before.eol, working.endsWith('\n'));
      if (fieldLocations.blockedBy.metadata) replaceMetadataField(updatedLines, 'DSH-BLOCKED-BY', value);
    }
    let updated = updatedLines.join('');
    const headerOnlyVersion = updated;
    let expectedBody = null;
    if (Object.hasOwn(expected, 'edits')) {
      const { headerText, bodyText } = splitHeaderAndBody(updated);
      const normalizedBody = bodyText.replace(/\r\n/g, '\n');
      const located = [];
      for (let index = 0; index < expected.edits.length; index += 1) {
        const edit = expected.edits[index];
        const needle = edit.oldText.replace(/\r\n/g, '\n');
        const hits = [];
        let at = 0;
        while ((at = normalizedBody.indexOf(needle, at)) !== -1) { hits.push(at); at += 1; }
        if (hits.length !== 1) return receipt('rejected', `edit ${index} 的 oldText ${hits.length ? '命中多处' : '未命中'}，未写入任何内容。`, { field: 'edits', editIndex: index, reason: hits.length ? 'ambiguous' : 'missing', matches: hits.length });
        located.push({ ...edit, index, start: hits[0], end: hits[0] + needle.length });
      }
      located.sort((a, b) => a.start - b.start);
      for (let index = 1; index < located.length; index += 1) if (located[index].start < located[index - 1].end) return receipt('rejected', `edit ${located[index].index} 与 edit ${located[index - 1].index} 的原文范围重叠，未写入任何内容。`, { field: 'edits', editIndex: located[index].index, reason: 'overlap', conflictsWith: located[index - 1].index });
      const offsets = [];
      let normalizedOffset = 0;
      for (let rawOffset = 0; rawOffset < bodyText.length; rawOffset += 1) {
        offsets[normalizedOffset] = rawOffset;
        if (bodyText[rawOffset] === '\r' && bodyText[rawOffset + 1] === '\n') rawOffset += 1;
        normalizedOffset += 1;
      }
      offsets[normalizedOffset] = bodyText.length;
      let result = bodyText;
      for (const edit of [...located].reverse()) {
        // Validate every anchor first, then preserve the original bytes of equivalent spans.
        if (edit.newText.replace(/\r\n/g, '\n') === normalizedBody.slice(edit.start, edit.end)) continue;
        const start = offsets[edit.start];
        const end = offsets[edit.end];
        result = result.slice(0, start) + edit.newText.replace(/\r\n|\r|\n/g, before.eol) + result.slice(end);
      }
      expectedBody = result;
      if (bodyText !== splitHeaderAndBody(working).bodyText) return receipt('rejected', '编辑前正文解析不稳定，未写入。', { field: 'edits', reason: 'body_parse_changed' });
      updated = `${headerText}${result}`;
    }
    if (Object.hasOwn(expected, 'body')) {
      const { headerText } = splitHeaderAndBody(updated);
      expectedBody = normalizedNewlines(expected.body, before.eol);
      if (sections.comments) {
        const replacement = recordSections(expectedBody);
        if (sections.comments !== 1 || replacement.comments !== 1 ||
            replacement.commentText !== normalizedNewlines(sections.commentText, before.eol)) {
          return receipt('rejected', '替换正文须原样保留唯一的 Comments 区，追加评论请使用 comment。', { field: 'body', reason: 'protected_comments' });
        }
        // 接受传输时的换行转换，写回时保留原评论中的混合换行。
        expectedBody = expectedBody.slice(0, -replacement.commentText.length) + sections.commentText;
      }
      const candidate = headerText + expectedBody;
      if (splitHeaderAndBody(candidate).bodyText !== expectedBody) {
        return receipt('rejected', '正文开头会被识别为文件头字段，无法按原样替换。', { field: 'body' });
      }
      updated = candidate;
    }
    let commentInfo = null;
    const editedBody = Object.hasOwn(expected, 'edits') ? expectedBody : null;
    if (Object.hasOwn(expected, 'body') || Object.hasOwn(expected, 'edits')) {
      let bodyCandidateParsed;
      let headerOnlyParsed;
      try {
        bodyCandidateParsed = await parseRecord(root, { feature, kind, relativePath, markdown: updated, number, entries });
        headerOnlyParsed = await parseRecord(root, { feature, kind, relativePath, markdown: headerOnlyVersion, number, entries });
      } catch (error) { return receipt('rejected', `无法核实正文修改不会更改受管字段：${errorMessage(error)}`, { field: 'body', reason: 'body_reparse_failed' }); }
      const protectedKeys = ['title', 'status', 'labels', 'assignee', 'blockedBy', 'ticketType'];
      const differs = bodyCandidateParsed.recognition === '格式冲突' || protectedKeys.some((key) => JSON.stringify(bodyCandidateParsed[key]) !== JSON.stringify(headerOnlyParsed[key]));
      if (differs) return receipt('rejected', '正文修改改变了受管字段解析或引入格式冲突，未写入。', { field: 'body', reason: 'managed_field_changed' });
      if (Object.hasOwn(expected, 'edits') && splitHeaderAndBody(updated).bodyText !== editedBody) return receipt('rejected', '编辑结果会改变文件头解析，未写入。', { field: 'edits', reason: 'header_parse_changed' });
    }
    const fieldsUnchanged = changedFields.every((field) => {
      if (field === 'edits') return true;
      if (field === 'type') return expected.type === parsed.ticketType;
      if (field === 'title') return expected.title === parsed.title;
      if (field === 'status') return normalized(expected.status) === normalized(parsed.status);
      if (field === 'assignee') return normalized(expected.assignee) === normalized(parsed.assignee);
      if (field === 'labels') return sameLabels(expected.labels, parsed.labels);
      if (field === 'blockedBy') return normalizeBlocked(expected.blockedBy).join('|') === normalizeBlocked(parsed.blockedBy).join('|');
      return false;
    });
    const editsOnlyNoop = Object.hasOwn(expected, 'edits') && editedBody === splitHeaderAndBody(working).bodyText && fieldsUnchanged;
    const noContentChange = editsOnlyNoop && !Object.hasOwn(expected, 'comment');
    if (noContentChange) return receipt('saved', '请求无需写入。', {
      requestId: args.requestId ?? null, feature, kind, ...(kind === 'ticket' ? { number: Number(number) } : {}), relativePath,
      operation: 'patch', digestBefore: actualDigest, digestAfter: actualDigest, changedCount: 0,
      execution: 'not_executed', verification: 'not_required', reason: 'no_change', digest: actualDigest,
    });
    if (Object.hasOwn(expected, 'comment')) {
      updatedLines = updated.split(/(?<=\n)/);
      commentInfo = appendComment(updatedLines, { ...expected.comment, now });
      updated = updatedLines.join('');
    }
    // 兜底：字段替换与评论追加都可能带走那一行（例如清空 Label 行时整行消失），结尾再确认一次。
    const hasStamp = () => locateLine(updated.split(/(?<=\n)/), (line) => valueOfFieldLine(line, UPDATED_FIELD_PATTERN) !== null);
    if (!hasStamp()) {
      updatedLines = updated.split(/(?<=\n)/);
      replaceHeaderField(updatedLines, UPDATED_FIELD_PATTERN, stamp, before.eol);
      updated = updatedLines.join('');
    }
    const human = args.humanNotes ?? sections.human;
    if (human) updated = ensureBlankSeparator(updated, before.eol) + human;
    const candidateSections = recordSections(updated);
    if (candidateSections.reason || candidateSections.human !== human) {
      return receipt('rejected', '附录必须完整，普通修改不得改变附录或破坏记录边界。', { reason: candidateSections.reason || 'protected_human' });
    }
    if (commentInfo && candidateSections.comments !== 1) {
      return receipt('rejected', '追加后无法唯一定位 Comments，请核对原文。', { reason: 'ambiguous_comments' });
    }
    const newBuffer = writeDocument({ text: updated, bom: before.bom });
    try {
      const targetPath = path.join(root, ...relativePath.split('/'));
      await atomicWrite(targetPath, newBuffer, { beforeRename: async () => {
        const latest = readDocument(await readSafeBuffer(root, relativePath));
        const latestDigest = digest(latest.text);
        if (latestDigest !== actualDigest || latest.bom !== before.bom) throw Object.assign(new Error('临时文件写好后目标内容或 BOM 已变化，未替换原文件。'), { code: 'MATT_DIGEST_CONFLICT', actualDigest: latestDigest });
      } });
    } catch (error) { const conflict = error.code === 'MATT_DIGEST_CONFLICT'; return receipt('rejected', `文件写入失败或替换前核对失败：${errorMessage(error)}`, {
      requestId: args.requestId ?? null, feature, kind, ...(kind === 'ticket' ? { number: Number(number) } : {}), relativePath,
      operation: 'patch', digestBefore: actualDigest, digestAfter: null, changedCount: 0,
      execution: conflict ? 'conflict' : 'failed', verification: conflict ? 'not_required' : 'pending', reason: errorMessage(error), blockedBy: conflict ? 'digest_changed' : 'atomic_replace',
    }); }

    let rawAfter;
    try { rawAfter = await readSafeBuffer(root, relativePath); }
    catch (error) { return receipt('partial', `写入已替换但独立读回失败：${errorMessage(error)}`, {
      requestId: args.requestId ?? null, feature, kind, ...(kind === 'ticket' ? { number: Number(number) } : {}), relativePath,
      operation: 'patch', digestBefore: actualDigest, digestAfter: null, changedCount: changedFields.length,
      execution: 'failed', verification: 'pending', reason: errorMessage(error), blockedBy: 'readback',
    }); }
    const after = readDocument(rawAfter);
    const afterDigest = digest(after.text);
    let reparsed;
    try { reparsed = await parseRecord(root, { feature, kind, relativePath, markdown: after.text, number, entries }); }
    catch (error) { return receipt('partial', `写入已替换但读回解析失败：${errorMessage(error)}`, {
      requestId: args.requestId ?? null, feature, kind, ...(kind === 'ticket' ? { number: Number(number) } : {}), relativePath,
      operation: 'patch', digestBefore: actualDigest, digestAfter: afterDigest, changedCount: changedFields.length,
      execution: 'failed', verification: 'pending', reason: errorMessage(error), blockedBy: 'readback_parse',
    }); }
    const mismatches = [];
    if (after.text !== updated || after.bom !== before.bom) mismatches.push('markdown');
    // Type 改了就必须重新看归属：父文件可能缺、也可能与新 Type 对不上，这属于真实的写入后果，不算读回不符。
    const ownershipAfterType = Object.hasOwn(expected, 'type')
      ? { parentKind: reparsed.parentKind, ownershipConfirmed: reparsed.ownershipConfirmed, findings: reparsed.findings }
      : null;
    if (Object.hasOwn(expected, 'title') && reparsed.title !== expected.title) mismatches.push('title');
    if (Object.hasOwn(expected, 'type') && reparsed.ticketType !== expected.type) mismatches.push('type');
    if (Object.hasOwn(expected, 'status') && normalized(reparsed.status) !== normalized(expected.status)) mismatches.push('status');
    if (Object.hasOwn(expected, 'assignee') && normalized(reparsed.assignee) !== normalized(expected.assignee || '未记录')) mismatches.push('assignee');
    if (Object.hasOwn(expected, 'labels') && reparsed.labels.map(normalized).sort().join('|') !== expected.labels.map(normalized).sort().join('|')) mismatches.push('labels');
    if (Object.hasOwn(expected, 'blockedBy') && normalizeBlocked(reparsed.blockedBy).join('|') !== normalizeBlocked(expected.blockedBy).join('|')) mismatches.push('blockedBy');
    const expectedReadbackBody = splitHeaderAndBody(updated).bodyText;
    if ((Object.hasOwn(expected, 'body') || Object.hasOwn(expected, 'edits')) && splitHeaderAndBody(after.text).bodyText !== expectedReadbackBody) mismatches.push('body');
    if (Object.hasOwn(expected, 'edits') && splitHeaderAndBody(after.text).headerText !== splitHeaderAndBody(updated).headerText) mismatches.push('header');
    // 写回的时间必须能被解析层按票面读到，且与写入值一致；否则排序会被悄悄回退到文件时间。
    if (parseUpdatedValue(stamp) !== reparsed.fieldUpdatedAt) mismatches.push('updated');
    if (mismatches.length) return receipt('partial', '文件已写入但读回核对不符。', { relativePath, digest: afterDigest, mismatches, findings: reparsed.findings });
    const data = {
      requestId: args.requestId ?? null, feature, kind, ...(kind === 'ticket' ? { number: Number(number) } : {}), relativePath,
      operation: 'patch', digestBefore: actualDigest, digestAfter: afterDigest, changedCount: changedFields.length,
      execution: 'success', verification: 'pending', digest: afterDigest, updatedAt: reparsed.fieldUpdatedAt,
      warning: '最后一次指纹检查与原子替换之间仍存在竞争窗口。',
      fields: {
        ...(Object.hasOwn(expected, 'type') ? { type: reparsed.ticketType } : {}),
        ...(Object.hasOwn(expected, 'title') ? { title: reparsed.title } : {}),
        ...(Object.hasOwn(expected, 'status') ? { status: reparsed.status } : {}),
        ...(Object.hasOwn(expected, 'assignee') ? { assignee: reparsed.assignee } : {}),
        ...(Object.hasOwn(expected, 'labels') ? { labels: reparsed.labels } : {}),
        ...(Object.hasOwn(expected, 'blockedBy') ? { blockedBy: reparsed.blockedBy } : {}),
        ...(Object.hasOwn(expected, 'comment') ? { comment: { ...expected.comment, timestamp: commentInfo.timestamp } } : {}),
      },
      ...(statusLabelChanges ? { labelChanges: statusLabelChanges } : {}),
      ...(ownershipAfterType ? { ownership: ownershipAfterType } : {}),
    };
    return receipt('saved', 'Markdown 对象已更新并完成读回核对。', data);
  });
}

function batchItem(item, index, operation) {
  return {
    index, requestId: item?.requestId ?? null, feature: item?.feature ?? null, kind: item?.kind ?? null,
    number: item?.number ?? null, relativePath: item?.reuse?.relativePath ?? null, operation,
    digestBefore: item?.expectedDigest ?? item?.reuse?.expectedDigest ?? null, digestAfter: null,
    changedCount: 0, execution: 'not_executed', verification: 'not_required',
  };
}

async function writeBatch(args, operation, preflight, write) {
  const { root, items } = args ?? {};
  if (!Array.isArray(items) || !items.length) return receipt('rejected', 'items 必须是非空数组。');
  const results = items.map((item, index) => batchItem(item, index, operation));
  let workspace;
  try {
    assertKeys(args, ['root', 'items']);
    if (!isAbsoluteWorkspaceRoot(root)) throw new Error('批量写入必须指定已确认的绝对工作区根。');
    workspace = await validateWorkspaceRoot(root);
    await preflight(workspace, items, results);
  } catch (error) {
    const reason = errorMessage(error);
    return receipt('rejected', reason, { items: results.map(item => ({ ...item, reason, blockedBy: 'preflight' })) });
  }
  const completed = new Map();
  let stop;
  for (const [index, item] of items.entries()) {
    const result = results[index];
    if (!stop) {
      try {
        if (await validateWorkspaceRoot(root) !== workspace) stop = 'workspace_changed';
      } catch { stop = 'workspace_unavailable'; }
    }
    if (stop) {
      Object.assign(result, { reason: stop, blockedBy: 'workspace' });
      continue;
    }
    let request = item;
    if (operation === 'create' && item.blockedBy) {
      const blockedBy = item.blockedBy.map(ref => {
        if (typeof ref !== 'object') return ref;
        const prior = completed.get(ref.requestId);
        if (prior?.execution !== 'success' || !prior.number) result.blockedBy ??= ref.requestId;
        return prior?.number;
      });
      if (result.blockedBy) {
        result.reason = 'dependency_failed';
        continue;
      }
      request = { ...item, blockedBy };
    }
    try {
      const { status, message, data } = await write({ ...request, root: workspace });
      if (!data?.execution || !data.verification) throw new Error('单项回执不完整，需独立读回。');
      for (const key of ['number', 'relativePath', 'digestBefore', 'digestAfter', 'changedCount', 'execution',
        'verification', 'reason', 'blockedBy', 'reused', 'findings', 'warning', 'warnings', 'editIndex', 'mismatches']) {
        if (data[key] != null) result[key] = data[key];
      }
      if (status !== 'saved') result.reason ??= message;
      if (status === 'partial' && data.digest) result.digestAfter = data.digest;
      if (data.execution === 'failed' && data.verification === 'pending' && data.changedCount == null) result.changedCount = null;
      if (data.reason === 'workspace_unavailable' || data.reason === 'root_required') stop = data.reason;
    } catch (error) {
      Object.assign(result, { execution: 'failed', verification: 'pending', changedCount: null, reason: errorMessage(error), blockedBy: 'missing_receipt' });
    }
    completed.set(item.requestId, result);
  }
  const success = results.every(item => item.execution === 'success' || item.reason === 'no_change');
  return receipt(success ? 'saved' : 'partial', '请按原请求逐项核对并独立读回。', { items: results });
}

async function preflightCreates(root, items) {
  const seen = new Map();
  for (const item of items) {
    const id = requiredText(item.requestId, 'requestId');
    if (id !== item.requestId || seen.has(id)) throw new Error('requestId 必须唯一且无首尾空白。');
    const refs = item.blockedBy;
    if (refs !== undefined && !Array.isArray(refs)) throw new Error('blockedBy 必须是数组。');
    const existing = refs?.filter(ref => {
      if (!ref || typeof ref !== 'object') return true;
      assertKeys(ref, ['requestId']);
      const source = seen.get(ref.requestId)?.item;
      if (!source || source.kind !== 'ticket' || item.kind !== 'ticket' || source.feature !== item.feature) {
        throw new Error(id + ' 只能引用同目录中前序票据的 requestId。');
      }
      if (item.reuse && source.reuse?.relativePath === item.reuse.relativePath) throw new Error(id + ' 不能依赖自身。');
      return false;
    });
    const { feature, kind, ownerKind, blockedBy } = checkedCreate(refs ? { ...item, blockedBy: existing } : item);
    // Graph-only identities have no ticket number or .md suffix. Request IDs are case-sensitive.
    const target = item.reuse?.relativePath ?? relativeFeaturePath(feature, kind === 'ticket' ? 'issues/@' + seen.size : kind + '.md');
    for (const ref of refs ?? []) {
      if (typeof ref === 'object') blockedBy.push(seen.get(ref.requestId).target);
    }
    seen.set(id, { item, target, feature, ownerKind, blockedBy });
  }
  if (![...seen.values()].some(entry => entry.blockedBy.length)) return;
  const { result } = await scanWorkspace(root);
  const records = new Map([...result.parents, ...result.tickets].map(record => [record.relativePath.toLowerCase(), record]));
  for (const { item, target, feature, blockedBy } of seen.values()) {
    if (item.reuse) {
      // Reuse only checks constraints. Preserve existing edges when checking the requested graph.
      const record = records.get(target.toLowerCase());
      if (record && blockedBy.length) record.blockedBy = [...(record.blockedBy ?? []), ...blockedBy];
    } else if (item.kind === 'ticket') {
      result.tickets.push({ relativePath: target, featureName: feature, kind: 'ticket',
        ticketType: item.ticketType, recognition: '已识别', blockedBy });
    }
  }
  for (const [id, { target, feature, ownerKind, blockedBy }] of seen) {
    const failure = await dependencyGraphError(root, target, feature, ownerKind, null, blockedBy, result);
    if (failure) throw new Error(id + ' ' + failure.message);
  }
}

async function preflightPatches(root, items, results) {
  const ids = new Set();
  const targets = new Set();
  const changes = [];
  for (const [index, item] of items.entries()) {
    const id = requiredText(item.requestId, 'requestId');
    if (id !== item.requestId || ids.has(id)) throw new Error('requestId 必须唯一且无首尾空白。');
    ids.add(id);
    const parsed = checkedPatch(item);
    if (parsed.status === 'rejected') throw new Error(id + ' ' + parsed.message);
    const { feature, kind } = parsed;
    if (!item.expectedDigest) throw new Error(id + ' 缺少 expectedDigest。');
    if (kind !== 'ticket' && Object.hasOwn(item, 'number')) throw new Error('只有票据可指定 number。');
    const key = [feature.toLowerCase(), kind, item.number].join('/');
    if (targets.has(key)) throw new Error('同一目标只能修改一次：' + key);
    targets.add(key);
    if ('type' in item) checkedTicketType(item.type, kind);
    if ('title' in item) checkedFieldString(item.title, 'title');
    if ('assignee' in item) checkedFieldString(item.assignee, 'assignee');
    if ('labels' in item) checkedLabels(item.labels);
    if ('status' in item) requiredText(item.status, 'status');
    if ('comment' in item) {
      safeComment(item.comment);
      assertKeys(item.comment, ['author', 'text']);
    }
    if (('body' in item || 'edits' in item || 'humanNotes' in item || 'bodyDigest' in item) && typeof item.bodyDigest !== 'string') throw new Error('bodyDigest 必须为文本。');
    let relativePath;
    if (kind === 'ticket') {
      const number = String(item.number).padStart(2, '0');
      const matches = (await issueEntries(root, feature)).filter(entry => parseTicketNumber(entry.name) === number);
      if (matches.length === 1) relativePath = relativeFeaturePath(feature, 'issues/' + matches[0].name);
    } else relativePath = relativeFeaturePath(feature, kind + '.md');
    results[index].relativePath = relativePath ?? null;
    if ('blockedBy' in item) {
      if (!relativePath) throw new Error(id + ' 无法确定依赖变更目标。');
      changes.push({ item, relativePath, refs: checkedBlockedBy(item.blockedBy, kind, item.type) });
    }
  }
  if (!changes.length) return;
  const { result } = await scanWorkspace(root);
  const records = new Map([...result.parents, ...result.tickets].map(record => [record.relativePath.toLowerCase(), record]));
  for (const { relativePath, refs } of changes) {
    const record = records.get(relativePath.toLowerCase());
    if (!record) throw new Error('无法核实依赖目标 ' + relativePath);
    record.blockedBy = refs;
  }
  for (const { item, relativePath, refs } of changes) {
    const failure = await dependencyGraphError(root, relativePath, item.feature, item.kind, item.number, refs, result);
    if (failure) throw new Error(item.requestId + ' ' + failure.message);
  }
}

function batchSchema(single, overrides = {}) {
  const { root, ...properties } = single.properties;
  return {
    type: 'object', additionalProperties: false, required: ['root', 'items'],
    properties: { root: { type: 'string', description: '用户确认的本地绝对工作区根路径。' },
      items: { type: 'array', minItems: 1, items: {
        ...single, properties: { ...properties, ...overrides }, required: [...single.required, 'requestId'],
      } },
    },
  };
}

const schemas = {
  create: {
    type: 'object', additionalProperties: false,
    properties: {
      root: { type: 'string', description: '工作区根的本地绝对路径；省略时使用 MCP server 进程的当前目录。' },
      feature: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$' },
      kind: { type: 'string', enum: ['spec', 'map', 'ticket'] },
      ticketType: { type: 'string', enum: ['research', 'prototype', 'grilling', 'task'] },
      title: { type: 'string', minLength: 1 }, slug: { type: 'string' }, status: { type: 'string' },
      labels: { type: 'array', items: { type: 'string' } }, assignee: { type: 'string' },
      blockedBy: BLOCKED_BY_SCHEMA,
      body: { type: 'string' }, requestId: { type: 'string' },
      reuse: {
        type: 'object', additionalProperties: false,
        properties: {
          relativePath: { type: 'string', minLength: 1 },
          expectedDigest: { type: 'string', pattern: '^[a-f0-9]{64}$' },
        },
        required: ['relativePath', 'expectedDigest'],
      },
    }, required: ['feature', 'kind', 'title'],
    allOf: [{ if: { properties: { kind: { const: 'ticket' } }, required: ['kind'] }, then: { required: ['ticketType'] } }],
  },
  get: {
    type: 'object', additionalProperties: false,
    properties: {
      root: { type: 'string', description: '工作区根的本地绝对路径；省略时使用 MCP server 进程的当前目录。' },
      feature: { type: 'string' }, kind: { type: 'string', enum: ['spec', 'map', 'ticket'] }, number: { type: 'integer', minimum: 1 },
      view: VIEW_SCHEMA,
      cursor: { type: 'string', description: '指定 view 时续读相同视图。' },
      maxChars: { type: 'integer', minimum: MIN_BATCH_CHARS, maximum: MAX_BATCH_CHARS, description: '指定 view 时 JSON 回执字符预算，默认 64000。' },
      includeBody: { type: 'boolean', default: true, description: 'false 时保留一份 markdown，但省略重复拆分的 body 字段。' },
    },
    required: ['feature', 'kind'],
  },
  context: {
    type: 'object', additionalProperties: false, required: ['root', 'feature', 'kind'],
    properties: {
      root: { type: 'string', description: '用户确认的本地绝对工作区根路径。' },
      feature: { type: 'string' }, kind: { type: 'string', enum: ['spec', 'map', 'ticket'] },
      number: { type: 'integer', minimum: 1, description: '仅票据必填。' },
      maxChars: { type: 'integer', minimum: MIN_BATCH_CHARS, maximum: MAX_BATCH_CHARS, description: 'JSON 回执字符预算，默认 64000。' },
    },
  },
  getMany: {
    type: 'object', additionalProperties: false, required: ['items'],
    properties: {
      root: { type: 'string', description: '用户确认的本地绝对工作区根路径。' },
      items: {
        type: 'array', minItems: 1, description: '按序处理最多 25 项。nextIndex 指首个未处理下标，null 表示无剩余项。每项 nextCursor 非空时单独续读。',
        items: {
          type: 'object', additionalProperties: false, required: ['feature', 'kind'],
          properties: {
            feature: { type: 'string' }, kind: { type: 'string', enum: ['spec', 'map', 'ticket'] },
            number: { type: 'integer', minimum: 1 }, view: VIEW_SCHEMA, cursor: { type: 'string', description: '同一事项上一段的 nextCursor。' },
          },
        },
      },
      maxChars: { type: 'integer', minimum: MIN_BATCH_CHARS, maximum: MAX_BATCH_CHARS, default: 64000, description: 'JSON 回执字符预算（UTF-16 代码单元）。' },
    },
  },
  list: {
    type: 'object', additionalProperties: false,
    properties: {
      root: { type: 'string', description: '工作区根的本地绝对路径；省略时使用 MCP server 进程的当前目录。' },
      feature: { type: 'string' }, kind: { type: 'string', enum: ['spec', 'map', 'ticket'] },
      ticketType: { type: 'string', enum: ['research', 'prototype', 'grilling', 'task'] },
      status: { type: 'string' }, blocked: { type: 'boolean' },
      compact: { type: 'boolean' }, pageSize: { type: 'integer', minimum: 1, maximum: 500 }, cursor: { type: 'string' },
    },
  },
  patch: {
    type: 'object', additionalProperties: false,
    properties: {
      root: { type: 'string', description: '工作区根的本地绝对路径；省略时使用 MCP server 进程的当前目录。' },
      feature: { type: 'string' }, kind: { type: 'string', enum: ['spec', 'map', 'ticket'] },
      number: { type: 'integer', minimum: 1 }, expectedDigest: { type: 'string', minLength: 1 }, requestId: { type: 'string' },
      type: { type: 'string', enum: [...TICKET_TYPE_VALUES] },
      title: { type: 'string' }, status: { type: 'string' }, assignee: { type: 'string' },
      labels: { type: 'array', items: { type: 'string' } },
      blockedBy: BLOCKED_BY_SCHEMA,
      body: { type: 'string', description: '替换正式区正文，须原样带回已有 Comments 区，追加用 comment。保留末尾附录。' },
      humanNotes: { type: 'string', description: '仅经明确授权传入含分隔线和标记的完整附录，空字符串删除。' },
      bodyDigest: { type: 'string', description: 'body、edits 或 humanNotes 必须与 expectedDigest 同传相同整票指纹。' },
      edits: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: false, required: ['oldText', 'newText'], properties: { oldText: { type: 'string', minLength: 1 }, newText: { type: 'string' } } } },
      comment: { type: 'object', additionalProperties: false, properties: { author: { type: 'string', minLength: 1 }, text: { type: 'string', minLength: 1 } }, required: ['author', 'text'] },
    }, required: ['feature', 'kind', 'expectedDigest'],
  },
};

function isAbsoluteWorkspaceRoot(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) return false;
  return process.platform !== 'win32' || /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/.test(root);
}

export function createIssueTools({ now = () => new Date(), requireRoot = false, pluginVersion } = {}) {
  const schema = (base) => requireRoot ? {
    ...base,
    properties: {
      ...base.properties,
      root: { type: 'string', description: '用户确认的本地绝对工作区根路径。' },
    },
    required: ['root', ...(base.required ?? [])],
  } : base;
  const wrap = (operation, writeKind = null) => async (args = {}) => {
    const { root: requestedRoot, ...rest } = args && typeof args === 'object' ? args : {};
    const writeIdentity = writeKind ? {
      requestId: rest.requestId ?? null, feature: rest.feature ?? null, kind: rest.kind ?? null,
      ...(rest.kind === 'ticket' && Number.isSafeInteger(rest.number) ? { number: rest.number } : {}),
      operation: writeKind, relativePath: null, digestBefore: rest.expectedDigest ?? null, digestAfter: null,
    } : {};
    if ((requireRoot || operation === issueContext) && !isAbsoluteWorkspaceRoot(requestedRoot)) {
      return receipt('rejected', '每次调用都必须提供用户确认的本地绝对工作区路径 root。', writeKind ? { ...writeIdentity, execution: 'not_executed', verification: 'not_required', reason: 'root_required', blockedBy: 'root' } : { reason: 'root_required' });
    }
    let root;
    try {
      const candidate = typeof requestedRoot === 'string' && requestedRoot.trim() ? requestedRoot : process.cwd();
      root = await validateWorkspaceRoot(candidate);
    } catch (error) {
      return receipt('rejected', `工作区根不可用：${errorMessage(error)}`, writeKind ? { ...writeIdentity, execution: 'not_executed', verification: 'not_required', reason: 'workspace_unavailable', blockedBy: 'workspace' } : { reason: 'workspace_unavailable' });
    }
    try {
      const result = await operation(root, rest, now);
      if (!writeKind) return result;
      return { ...result, data: { ...writeIdentity, ...result.data,
        execution: result.data?.execution ?? (result.status === 'saved' ? 'success' : result.status === 'rejected' ? 'conflict' : result.status === 'partial' ? 'failed' : 'not_executed'),
        verification: result.data?.verification ?? (result.status === 'saved' ? 'pending' : result.status === 'partial' ? 'pending' : 'not_required'),
      } };
    } catch (error) {
      return receipt('rejected', `请求未执行：${errorMessage(error)}`, writeKind ? { ...writeIdentity, execution: 'not_executed', verification: 'not_required', reason: errorMessage(error), blockedBy: 'validation' } : {});
    }
  };
  const create = wrap(createIssue, 'create');
  const patch = wrap(patchIssue, 'patch');
  return [
    { name: 'issue_context', annotations: { readOnlyHint: true }, title: '查询事项项目上下文',
      description: '只读，返回父级、前置、直接接入方、决策引用和已有摘要。核对 scanComplete、errors、truncated，按 readView 补读。',
      parameters: schemas.context, handler: wrap(issueContext) },
    { name: 'issue_create', title: '创建本地 Markdown 事项', description: '在指定工作区根的 .scratch 中创建 spec、map 或票据；时间字段 Updated 由工具时钟自动写入。', parameters: schema(schemas.create), handler: create },
    { name: 'issue_create_many', title: '按依赖顺序批量创建事项', description: '每项 requestId 唯一，blockedBy 可用 {requestId} 引用本批前序同目录票据。逐项核实真实票号。',
      parameters: batchSchema(schemas.create, { blockedBy: { type: 'array', items: { anyOf: [
        ...BLOCKED_BY_SCHEMA.items.anyOf, { type: 'object', additionalProperties: false, required: ['requestId'], properties: { requestId: { type: 'string', minLength: 1 } } },
      ] } } }), handler: args => writeBatch(args, 'create', preflightCreates, create) },
    { name: 'issue_get', annotations: { readOnlyHint: true }, title: '读取本地 Markdown 事项', description: '读取事项字段、正文和内容指纹。', parameters: schema(schemas.get), handler: wrap((root, args) => getIssue(root, args)) },
    { name: 'issue_get_many', annotations: { readOnlyHint: true }, title: '批量读取本地 Markdown 事项', description: '只读，按下标返回原文、路径、指纹及续读游标或失败原因。', parameters: schema(schemas.getMany), handler: wrap(getManyIssues) },
    { name: 'issue_list', annotations: { readOnlyHint: true }, title: '列出本地 Markdown 事项', description: '按对象字段筛选本地事项摘要。compact 分页返回指纹、分类总数、nextCursor、scanComplete 和 errors。', parameters: schema(schemas.list), handler: wrap(async (root, args) => {
      const result = await listIssues(root, args);
      if (pluginVersion && result.status === 'saved') result.data.pluginVersion = pluginVersion;
      return result;
    }) },
    { name: 'issue_patch', title: '更新本地 Markdown 事项', description: '根据内容指纹安全更新已有字段、正文或追加评论；写入后把 Updated 刷新为工具时钟的当前时间。', parameters: schema(schemas.patch), handler: patch },
    { name: 'issue_patch_many', title: '批量修改独立事项', description: '每项使用唯一 requestId 和最新指纹，同一目标仅提交一项。核实后另批同步来源。',
      parameters: batchSchema(schemas.patch), handler: args => writeBatch(args, 'patch', preflightPatches, patch) },
  ];
}
