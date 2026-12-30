import { typeVisualOf } from './type-visual.mjs';

const TRIAGE_LABELS = new Set([
  'needs-triage',
  'needs-info',
  'ready-for-agent',
  'ready-for-human',
  'wontfix',
]);
const TICKET_TYPES = new Set(['research', 'prototype', 'grilling', 'task']);
// 固定组合：父对象类型决定票据 Type，目录决定归属，归属再决定 Type。反向表用于「Type 与目录是否一致」。
const PARENT_TICKET_TYPE = new Map([['spec', 'task'], ['map', 'grilling']]);
const MARKER_KINDS = new Set([
  'map', 'spec', 'ticket', 'research', 'prototype', 'grilling', 'task', 'bug', 'issue',
]);
const KNOWN_STATUSES = new Set([
  ...TRIAGE_LABELS, 'claimed', 'resolved', 'open', 'closed', 'done', 'in-progress', 'review',
]);
const CATEGORIES = new Set(['bug', 'enhancement']);
// Matt 本地 Markdown 的模板状态键有两种写法：`/to-spec` 与 `/to-tickets` 用中文 `状态`，
// 手写票多用 `Status`；加粗、半角或全角冒号都算同一个字段。解析与写入都从这里取，避免两处各写一份。
export const STATUS_FIELD_PATTERN = '(?:Status|状态)';
// Type 键同样有两种写法，写入侧用它找行、改写或插入，与读取侧的 `(?:Type|类型)` 保持同一张表。
export const TYPE_FIELD_PATTERN = '(?:Type|类型)';
// 更新时间键同样两种写法；写回固定用 `Updated`，`更新时间` 只是读取兼容。
export const UPDATED_FIELD_PATTERN = '(?:Updated|更新时间)';
export const BLOCKED_BY_FIELD_PATTERN = 'Blocked[ \\t]+by';
// 全部头部可见字段键表只从上面的字段常量派生，解析与写入共用这一张表。
export const HEADER_FIELD_PATTERN = `(?:${TYPE_FIELD_PATTERN}|Category|${STATUS_FIELD_PATTERN}|Labels?|Assignees?|${BLOCKED_BY_FIELD_PATTERN}|${UPDATED_FIELD_PATTERN}|Resolved|Close[ \\t]+reason)`;
export const TICKET_TYPE_VALUES = Object.freeze([...TICKET_TYPES]);

const SPACE_TIME = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/i;

// 只认两种输入：本地时间 `2026-11-29 12:05:00`（按运行环境时区）与 ISO 8601。其余一律视为无法解析。
export function parseUpdatedValue(value) {
  const text = String(value ?? '').trim();
  const space = SPACE_TIME.exec(text);
  if (space) {
    const [, year, month, day, hour, minute, second] = space.map(Number);
    const local = new Date(year, month - 1, day, hour, minute, second);
    const exact = local.getFullYear() === year && local.getMonth() === month - 1
      && local.getDate() === day && local.getHours() === hour
      && local.getMinutes() === minute && local.getSeconds() === second;
    return exact ? local.getTime() : null;
  }
  if (ISO_TIME.test(text)) {
    const time = Date.parse(text);
    return Number.isFinite(time) ? time : null;
  }
  return null;
}

// 写回只用本地空格格式：秒级、不补时区，读回时按运行环境时区还原。
export function formatUpdatedValue(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function normalized(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-');
}

// 终态按状态值判定，不按票种：`done` / `resolved` / `wontfix` / `closed` 都表示这张票结束了，
// 不再阻塞后续的票。三类对象的状态取值本来就不同，按值统一后「谁当依赖」不再影响结论。
const COMPLETION_STATUSES = new Set(['done', 'resolved', 'wontfix', 'closed']);

// 归属未定时才需要状态线索。triage 五态（含 `wontfix`）与 `claimed` 在实施票和决策票里
// 都合法，不作推断；空状态同样不作推断。这里是全仓唯一一处状态推断口径。
const BASE_UNINFORMATIVE_STATUSES = new Set([...TRIAGE_LABELS, 'claimed']);

function inferTaskFromStatus(status) {
  const base = normalized(status);
  if (!base) return '';
  return BASE_UNINFORMATIVE_STATUSES.has(base) ? '' : 'task';
}

// 扫描层与解析层共用这一处判断：状态本身能否说明这是一张实施票。
// 返回值与 inferTaskFromStatus 完全同源，不另写状态集合。
export const inferredTaskType = inferTaskFromStatus;

// Type → 应属目录是固定组合的反向表，只从 PARENT_TICKET_TYPE 派生，不另写一份映射。
const TYPE_PARENT_KIND = new Map([...PARENT_TICKET_TYPE].map(([parentKind, ticketType]) => [ticketType, parentKind]));

// 不在固定组合里的 Type 没有「应属目录」，但仍然归属决策票容器；
// 只按固定组合查表会把 research / prototype 这类合法决策票丢掉。
export function parentKindForType(ticketType) {
  const type = normalized(ticketType);
  if (!TICKET_TYPES.has(type)) return null;
  return TYPE_PARENT_KIND.get(type) ?? 'map';
}

// `task` 既可归属 `spec.md`，也可归属 `map.md`（仅含单一父级或双父共存且带 `wayfinder:task`）；
// `research` / `prototype` / `grilling` 只归属 `map.md`。
export function isParentKindAllowedForType(ticketType, parentKind) {
  const type = normalized(ticketType);
  const parent = normalized(parentKind);
  if (!TICKET_TYPES.has(type) || (parent !== 'spec' && parent !== 'map')) return false;
  if (type === 'task') return true;
  return parent === 'map';
}

function hasLabelInMarkdown(markdown, targetLabel) {
  const outside = withoutFencedCode(markdown);
  const visibleLabelValues = visibleValues(outside, 'Labels?');
  const labels = visibleLabelValues.length
    ? splitList(visibleLabelValues[0] || '')
    : splitList(metadataValues(markdown, 'DSH-LABELS')[0] || '');
  const expected = normalized(targetLabel);
  return labels.some((label) => normalized(label) === expected);
}

// 归属定不下来时的原因只取决于显式 Type 有没有解析出问题，这里一次给出，调用方不必再解析一遍。
export function unownedReasonFor(raw) {
  const markdown = formalMarkdown(raw);
  const typeValues = visibleValues(withoutFencedCode(markdown), TYPE_FIELD_PATTERN);
  const dshKind = markerValues(markdown)[0] || '';
  // 与解析层同一顺序：冲突 → 缺失 → 无法识别（值不在固定组合里的就是「无法识别」）。
  if (unique(typeValues.map(normalized)).length > 1) return 'Type 字段互相冲突，无法确定归属父对象。';
  if (!normalized(typeValues[0] || '') && !TICKET_TYPES.has(dshKind)) return '缺少可识别的 Type，无法确定归属父对象。';
  return '无法识别 Type，无法确定归属父对象。';
}

// 两阶段解析的共用阶段：只有显式 Type / DSH-ISSUE-KIND / 「父级明确」能给出父对象，状态不参与。
// 第一阶段只调这个（parentKind 为空），第二阶段才带着已知归属做完整解析。
// 显式 Type 优先：`research` / `prototype` / `grilling` 固定归 `map`；
// `task` 在单父目录归该唯一父级，双父目录（或无父级）时带 `wayfinder:task` 归 `map`、其余归 `spec`；
// 缺显式 Type 或冲突时，单父目录回退到唯一父级，双父目录返回 `fallbackParentKind`。
export function resolveTicketParentKind({ markdown, kind, availableParentKinds = [], fallbackParentKind = null }) {
  if (kind !== 'ticket') return null;
  const raw = formalMarkdown(markdown);
  const typeValues = visibleValues(withoutFencedCode(raw), TYPE_FIELD_PATTERN);
  const fieldType = unique(typeValues.map(normalized)).length > 1 ? '' : normalized(typeValues[0] || '');
  const markedType = markerValues(raw)[0] || '';
  const explicitType = fieldType || (TICKET_TYPES.has(markedType) ? markedType : '');
  if (explicitType === 'task') {
    if (availableParentKinds.length === 1) return availableParentKinds[0];
    return hasLabelInMarkdown(raw, 'wayfinder:task') ? 'map' : 'spec';
  }
  const explicitKind = parentKindForType(explicitType);
  if (explicitKind) return explicitKind;
  if (availableParentKinds.length === 1) return availableParentKinds[0];
  return fallbackParentKind;
}

export function isCompletedStatus(status) {
  return COMPLETION_STATUSES.has(normalized(status));
}

// 进度分子与依赖判定共用同一组终态；保留单独的名字，因为两处的语义描述不同。
export function isProgressCompleteStatus(status) {
  return isCompletedStatus(status);
}

// 解析层用这几个字面量表示「这一格没有可用值」；其他模块引用它们，不要各自再抄一遍。
export const UNRECORDED_VALUES = Object.freeze(['未记录', '未读取', '不适用']);

export function hasRecordedValue(value) {
  return !!value && !UNRECORDED_VALUES.includes(String(value).trim());
}

export function unique(values) {
  return [...new Set(values.map((value) => String(value).trim()).filter(Boolean))];
}

function scanLines(markdown) {
  let fence = '';
  const visible = markdown.split(/\r?\n/).map((line) => {
    const run = /^ {0,3}([\x60]{3,}|~{3,})/.exec(line);
    if (!fence && !run) return line;
    if (!fence) fence = run[1];
    else if (run && run[1].startsWith(fence) && !line.slice(run[0].length).trim()) fence = '';
    return '';
  });
  return { visible, unclosed: !!fence };
}

export function withoutFencedCode(markdown) {
  return scanLines(String(markdown)).visible;
}

const NOTES_START = '<!-- matt:human-notes:start -->';
const NOTES_END = '<!-- matt:human-notes:end -->';

export function recordSections(markdown) {
  const { visible, unclosed } = scanLines(markdown);
  const lines = markdown.split(/(?<=\n)/);
  const starts = [], ends = [];
  visible.forEach((line, i) => {
    if (line === NOTES_START) starts.push(i);
    if (line === NOTES_END) ends.push(i);
  });
  const invalid = (reason) => ({ working: markdown, human: '', reason });
  if (unclosed) return invalid('unclosed_fence');
  let limit = visible.length;
  if (starts.length || ends.length) {
    if (starts.length !== 1 || ends.length !== 1) return invalid('missing_or_duplicate_marker');
    const [start] = starts, [end] = ends;
    if (start >= end) return invalid('marker_order');
    if (start < 2 || visible[start - 1] !== '---' || lines[start - 2].trim()) return invalid('missing_separator');
    if (lines.slice(end + 1).join('').trim()) return invalid('text_after_notes');
    limit = start - 1;
  }
  const working = lines.slice(0, limit).join('');
  const human = markdown.slice(working.length);
  const summaries = [];
  let comments = 0;
  let commentText = '';
  for (let i = 0; i < limit; i++) {
    const line = visible[i].trim();
    if (line.toLowerCase() === '## comments') {
      if (!comments) commentText = lines.slice(i, limit).join('');
      comments++;
    }
    if (!comments && line === '## 执行摘要') summaries.push(i);
  }
  let summary = '', summaryReason;
  if (!summaries.length) summaryReason = 'missing_summary';
  else if (summaries.length > 1) summaryReason = 'duplicate_summary';
  else {
    let first = summaries[0] + 1, last = first;
    while (last < limit && !/^#{1,6}(?:\s|$)/.test(visible[last].trimStart())) last++;
    last = Math.min(last, lines.length);
    while (first < last && !lines[first].trim()) first++;
    while (last > first && !lines[last - 1].trim()) last--;
    summary = lines.slice(first, last).join('').replace(/\r?\n$/, '');
    if (!summary) summaryReason = 'empty_summary';
  }
  return { working, human, summary, summaryReason, comments, commentText };
}

function formalMarkdown(value) {
  if (typeof value !== 'string') return '';
  return value.includes('matt:human-notes:') ? recordSections(value).working : value;
}

export function headerLines(markdown) {
  const lines = withoutFencedCode(markdown);
  const headingIndex = lines.findIndex((line) => /^#{1,6}[ \t]+/.test(line));
  return (headingIndex < 0 ? lines.slice(0, 16) : lines.slice(0, headingIndex));
}

export function metadataValues(markdown, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^[ \\t]*<!--[ \\t]*${escaped}[ \\t]*:[ \\t]*(.*?)-->(?:[ \\t]*)$`, 'i');
  return headerLines(markdown).flatMap((line) => {
    const match = pattern.exec(line);
    return match ? [match[1].trim()] : [];
  });
}

export function markerValues(markdown) {
  return headerLines(markdown).flatMap((line) => {
    const match = /^[ \t]*<!--[ \t]*DSH-ISSUE-KIND[ \t]*:[ \t]*([a-z]+)[ \t]*-->[ \t]*$/i.exec(line);
    return match ? [match[1].toLowerCase()] : [];
  });
}

const LIST_ITEM_PATTERN = /^[ \t]*[-*+][ \t]+(.+?)[ \t]*$/;
const HTML_COMMENT_PATTERN = /^[ \t]*<!--.*-->[ \t]*$/;

// 共用字段行解析：识别派生键表（或指定的键模式），返回前缀、去掉样式尾标后的字段值与行尾空白；不是字段行返回 null。
export function parseFieldLine(line, namePattern = HEADER_FIELD_PATTERN) {
  const text = String(line ?? '').replace(/(?:\r\n|\n|\r)$/, '');
  if (/[\r\n]/.test(text) || /^[ \t]*<!--/.test(text)) return null;
  const pattern = new RegExp(
    String.raw`^([ \t]*(?:\*\*)?(?:${namePattern})(?:\*\*)?[ \t]*[:：][ \t]*(?:\*\*)?[ \t]*)(.*?)(\s*)$`,
    'i',
  );
  const match = pattern.exec(text);
  if (!match) return null;
  const prefix = match[1];
  const rawValue = match[2];
  const trailing = match[3];
  const hasClosingBold = /[:：][ \t]*\*\*[ \t]*$/.test(prefix) && rawValue.endsWith('**');
  const value = rawValue.replace(/[ \t]*\*\*[ \t]*$/, '').trim();
  return {
    prefix,
    labelPrefix: prefix.replace(/[ \t]+$/, ''),
    value,
    rawValue,
    closingBold: hasClosingBold ? '**' : '',
    trailing,
  };
}

export function valueOfFieldLine(line, namePattern = HEADER_FIELD_PATTERN) {
  const parsed = parseFieldLine(line, namePattern);
  return parsed ? parsed.value : null;
}

// 某字段后面跟着的列表段判定：只有空值或占位符 `—` / `–` / `-` 才可能接续列表项；
// 行内写法（如 `Blocked by: 02`）后的列表属于正文；`Blocked by` 与列表首项之间夹着其它字段或注释时照常跨过，围栏代码块先剥离。
export function fieldListBlock(lines, startIndex, namePattern = HEADER_FIELD_PATTERN) {
  if (!Array.isArray(lines) || startIndex < 0 || startIndex >= lines.length) return null;
  const visible = withoutFencedCode(
    lines.map((line) => String(line ?? '').replace(/(?:\r\n|\n|\r)$/, '')).join('\n'),
  );
  const startLine = visible[startIndex] ?? '';
  const value = valueOfFieldLine(startLine, namePattern);
  if (value === null) return null;
  const inline = value !== '' && !/^(?:—|–|-)$/.test(value);
  const items = [];
  const gapIndices = [];
  let endIndex = startIndex;
  if (inline) return { value, inline, startIndex, endIndex, items, gapIndices };

  const canBridgeGap = valueOfFieldLine(startLine, BLOCKED_BY_FIELD_PATTERN) !== null;
  const pendingGapIndices = [];
  for (let cursor = startIndex + 1; cursor < visible.length; cursor += 1) {
    const line = visible[cursor] ?? '';
    const item = LIST_ITEM_PATTERN.exec(line);
    if (item) {
      if (pendingGapIndices.length) {
        gapIndices.push(...pendingGapIndices);
        pendingGapIndices.length = 0;
      }
      items.push(item[1].replace(/^`([^`]+)`$/, '$1').trim());
      endIndex = cursor;
      continue;
    }
    if (!items.length && canBridgeGap) {
      const isGapField = valueOfFieldLine(line) !== null
        && valueOfFieldLine(line, BLOCKED_BY_FIELD_PATTERN) === null;
      if (isGapField || HTML_COMMENT_PATTERN.test(line)) {
        pendingGapIndices.push(cursor);
        continue;
      }
    }
    break;
  }
  return { value, inline, startIndex, endIndex, items, gapIndices };
}

export function visibleValues(lines, namePattern) {
  return lines.flatMap((line) => {
    const value = valueOfFieldLine(line, namePattern);
    return value === null ? [] : [value];
  });
}

export function splitList(value) {
  return String(value ?? '').split(/[,\uFF0C\u3001]+/).map((part) => {
    let text = part.trim();
    while (text.length > 1 && ['`', '"', "'"].includes(text[0]) && text.at(-1) === text[0]) {
      text = text.slice(1, -1).trim();
    }
    return text;
  }).filter(Boolean);
}

export function firstHeading(markdown) {
  const match = /^#[ \t]+(.+)$/m.exec(withoutFencedCode(markdown).join('\n'));
  return match ? match[1].trim().replace(/^\d{1,3}:[ \t]*/, '') : '';
}

export function fallbackTitle(kind, featureName, ticketNumber, relativePath) {
  if (kind === 'spec') return featureName || '未命名规格';
  if (kind === 'map') return featureName || '未命名探索地图';
  return ticketNumber ? `#${ticketNumber}` : (relativePath.split('/').at(-1) || '未知 Markdown 文件');
}

// 描述只从第一段正文取：跳过标题与字段行，遇到空行/列表/代码块就结束；续行并入同一段。
export function descriptionFrom(outsideFence) {
  const withoutComments = outsideFence.join('\n').replace(/<!--[\s\S]*?-->/g, '');
  const allLines = withoutComments.split(/\r?\n/);
  // 标题之前的内容（比如 metadata 注释）不算正文；描述从标题之后的段落里取。
  const headingIndex = allLines.findIndex((line) => /^#{1,6}[ \t]+/.test(line.trim()));
  let paragraph = [];
  const flush = () => {
    const text = paragraph.join(' ').replace(/\s+/g, ' ').trim();
    paragraph = [];
    return text;
  };
  let done = false;
  allLines.forEach((line, index) => {
    if (index <= headingIndex || done) return;
    const text = line.trim();
    if (!text || /^#{1,6}[ \t]+/.test(text) || /^<!--[ \t]*DSH-[A-Z-]+[ \t]*:/.test(text) || /^(```|~~~)/.test(text)) {
      if (paragraph.length) done = true;
      return;
    }
    if (/^(?:[-*+]|\d+[.)])[ \t]+/.test(text)) {
      if (paragraph.length) done = true;
      return;
    }
    // 字段行只有命中头部字段键表的行才算；`**要构建什么：** 说明文字` 不在键表里，直接按正文段落取。
    if (valueOfFieldLine(text) !== null) {
      if (paragraph.length) done = true;
      return;
    }
    paragraph.push(text);
  });
  return flush();
}

export function blockedValues(rawValue) {
  const value = String(rawValue ?? '').trim();
  if (!value || /^(?:[-—–]|none|null|no)(?:\s*[（(][^）)]*[）)])?[.!]?$/i.test(value)) {
    return { values: [], invalid: [] };
  }

  const references = value.split(/[;,；，、]/).map((part) => part.trim()).map((part) => {
    const number = /^#?(\d+)$/.exec(part);
    if (number) return number[1].padStart(2, '0');
    const match = /^(?:\.scratch\/)?([A-Za-z0-9][A-Za-z0-9._-]{0,99}\/(?:spec\.md|issues\/\d{2,}-[A-Za-z0-9\u3400-\u4dbf\u4e00-\u9fff\u{20000}-\u{2ebef}._-]+\.md))$/iu.exec(part);
    return match ? match[1] : null;
  });
  if (references.length && references.every(Boolean)) {
    return { values: references, invalid: [] };
  }

  const plainNumbers = /^#?\d+(?:(?:\s*[,，、]\s*|\s+)#?\d+)*$/.test(value);
  const explainedNumbers = /^#?\d+\s*:\s*[^;；]+(?:[;；]\s*#?\d+\s*:\s*[^;；]+)*$/.test(value);
  if (!plainNumbers && !explainedNumbers) return { values: [], invalid: [value] };

  const parts = plainNumbers
    ? value.match(/#?\d+/g)
    : value.split(/[;；]/).map((part) => /^\s*#?(\d+)\s*:/.exec(part)?.[1]);
  return {
    values: parts.map((part) => part.replace(/^#/, '').padStart(2, '0')),
    invalid: [],
  };
}

export function blockedFieldValues(rawValues) {
  const parsed = rawValues.map(blockedValues);
  const signatures = new Set(parsed.map(({ values }) => values.slice().sort().join('|')));
  const conflict = signatures.size > 1;
  return {
    values: conflict || parsed.some(({ invalid }) => invalid.length) ? [] : (parsed[0]?.values ?? []),
    invalid: parsed.flatMap(({ invalid }) => invalid),
    conflict,
  };
}

function visibleBlockedFieldValues(lines) {
  const values = [];
  for (let index = 0; index < lines.length; index += 1) {
    const block = fieldListBlock(lines, index, BLOCKED_BY_FIELD_PATTERN);
    if (!block) continue;
    const items = block.items.length ? block.items : (block.value ? [block.value] : []);
    values.push(items.join(', '));
    index = block.endIndex;
  }
  return values;
}

export function sameBlockedValues(left, right) {
  const signature = ({ values, invalid }) => JSON.stringify([
    values.slice().sort(),
    invalid.slice().sort(),
  ]);
  return signature(left) === signature(right);
}

/**
 * Pure reader for the four Matt Markdown object shapes. It deliberately keeps the
 * original file untouched and returns anomalies rather than repairing uncertain data.
 */
export function parseMattMarkdown({
  markdown,
  kind,
  relativePath,
  featureName,
  ticketNumber = null,
  parentKind = null,
  parentConflict = false,
  duplicateTicketNumber = false,
  ticketNumbers = [],
}) {
  const raw = formalMarkdown(markdown);
  const outside = withoutFencedCode(raw);
  const findings = [];
  const conflicts = [];
  const addFinding = (message, conflict = false) => {
    if (!findings.includes(message)) findings.push(message);
    if (conflict && !conflicts.includes(message)) conflicts.push(message);
  };

  const dshKindValues = markerValues(raw);
  const dshKind = dshKindValues[0] || '';
  if (!dshKindValues.length && headerLines(raw).some((line) => /DSH-ISSUE-KIND/i.test(line))) {
    addFinding('文件头含有无法识别的 DSH-ISSUE-KIND 标记。');
  }
  if (dshKindValues.length > 1) addFinding('文件头含有重复的 DSH-ISSUE-KIND 标记。', true);
  if (dshKindValues.some((value) => !MARKER_KINDS.has(value))) {
    addFinding('文件头含有无法识别的 DSH-ISSUE-KIND 值。');
  }
  if (unique(dshKindValues).length > 1) addFinding('文件头的对象类型标记互相冲突。', true);

  const titleValues = metadataValues(raw, 'DSH-TITLE');
  const headingTitle = firstHeading(raw);
  const titleMetadata = titleValues[0] || '';
  if (titleValues.length > 1) addFinding('文件头含有重复的 DSH-TITLE 元数据。', true);
  if (headingTitle && titleMetadata && headingTitle !== titleMetadata) {
    addFinding('一级标题与 DSH-TITLE 元数据冲突。', true);
  }
  const title = headingTitle || titleMetadata || fallbackTitle(kind, featureName, ticketNumber, relativePath);
  if (kind === 'ticket' && !headingTitle && !titleMetadata) {
    addFinding('缺少可识别的票据标题；卡片标题暂用文件名。');
  }

  if (kind === 'spec' && dshKind && dshKind !== 'spec') {
    addFinding('spec.md 路径与 DSH-ISSUE-KIND 标记不一致。', true);
  }
  if (kind === 'map' && dshKind && dshKind !== 'map') {
    addFinding('map.md 路径与 DSH-ISSUE-KIND 标记不一致。', true);
  }
  if (kind === 'ticket' && ['spec', 'map', 'bug', 'issue'].includes(dshKind)) {
    addFinding('issues/ 票据路径与 DSH-ISSUE-KIND 标记不一致。', true);
  }

  const parentValues = [
    ...metadataValues(raw, 'parentKey'),
    ...metadataValues(raw, 'DSH-PARENT'),
  ];
  const explicitParentKind = (value) => {
    const candidate = normalized(value);
    return ['spec', 'map'].find((candidateKind) => [
      normalized(candidateKind),
      normalized(`${featureName}/${candidateKind}.md`),
    ].includes(candidate)) || null;
  };
  const typeValues = visibleValues(outside, TYPE_FIELD_PATTERN);
  if (typeValues.length > 1) addFinding('票据含有重复的 Type 字段。', true);
  const conflictingTypeValues = unique(typeValues.map(normalized)).length > 1;
  const fieldType = conflictingTypeValues ? '' : normalized(typeValues[0] || '');
  if (typeValues.length && !fieldType && !conflictingTypeValues) addFinding('Type 字段为空。');
  const markedTicketType = TICKET_TYPES.has(dshKind) ? dshKind : '';
  if (fieldType && markedTicketType && fieldType !== markedTicketType) {
    addFinding('Type 字段与 DSH-ISSUE-KIND 标记冲突。', true);
  }
  // 缺 Type 时只看可见 Status 行取状态线索（ADR 0003：可见 Status 行是状态的唯一权威来源）。
  const visibleStatusForType = visibleValues(outside, STATUS_FIELD_PATTERN)[0] || '';
  // 显式 Type 永远最高优先；缺 Type 时按归属定：spec → task，map → 决策票（PARENT_TICKET_TYPE）。
  // 状态只在这两者都缺时兜底，口径统一在 inferTaskFromStatus 里。
  const explicitType = conflictingTypeValues ? '' : (fieldType || markedTicketType);
  let ticketType = explicitType;
  let ticketTypeSource = fieldType ? 'visible' : markedTicketType ? 'metadata' : null;
  if (!explicitType && kind === 'ticket') {
    const directoryType = PARENT_TICKET_TYPE.get(parentKind);
    const statusType = directoryType ? '' : inferTaskFromStatus(visibleStatusForType);
    const inferredType = directoryType || statusType;
    ticketType = inferredType;
    ticketTypeSource = inferredType ? 'inferred' : null;
  }
  let typeIssue = null;
  let explicitParentTypeMismatch = false;
  if (kind === 'ticket') {
    if (conflictingTypeValues) {
      typeIssue = 'conflict';
    } else if (!ticketType) {
      typeIssue = 'missing';
      addFinding('缺少可识别的 Type（research / prototype / grilling / task）。');
    } else if (!TICKET_TYPES.has(ticketType)) {
      typeIssue = 'unrecognized';
      addFinding(`无法识别的 Type 值：${ticketType}。`);
      ticketType = '';
      ticketTypeSource = null;
    } else if (parentKind && !isParentKindAllowedForType(ticketType, parentKind)) {
      // `task` 同时合法归属 `spec.md` 与 `map.md`；其余决策票只归属 `map.md`。
      addFinding(`票据 Type 与所在目录（${parentKind}.md）不一致。`, true);
    }
    explicitParentTypeMismatch = !!ticketType && parentValues.some((value) => {
      const declaredKind = explicitParentKind(value);
      return declaredKind && !isParentKindAllowedForType(ticketType, declaredKind);
    });
    if (explicitParentTypeMismatch) {
      addFinding('显式父级元数据指向的父对象类型与票据 Type 不一致。', true);
    }
  } else if (typeValues.length) {
    addFinding('规格或探索地图文件中出现票据 Type 字段。', true);
  }

  const visibleStatusValues = visibleValues(outside, STATUS_FIELD_PATTERN);
  const metadataStatusValues = metadataValues(raw, 'DSH-STATUS');
  if (visibleStatusValues.length > 1) addFinding('文件含有重复的 Status 字段。', true);
  if (metadataStatusValues.length > 1) addFinding('文件头含有重复的 DSH-STATUS 元数据。', true);
  const visibleStatus = visibleStatusValues[0] || '';
  const metadataStatus = metadataStatusValues[0] || '';
  if (visibleStatusValues.length && !visibleStatus) addFinding('Status 字段为空。');
  if (metadataStatusValues.length && !metadataStatus) addFinding('DSH-STATUS 元数据为空。');
  if (visibleStatus && metadataStatus && normalized(visibleStatus) !== normalized(metadataStatus)) {
    addFinding('Status 字段与 DSH-STATUS 元数据冲突。', true);
  }

  const visibleLabelValues = visibleValues(outside, 'Labels?');
  const metadataLabelValues = metadataValues(raw, 'DSH-LABELS');
  if (visibleLabelValues.length > 1) addFinding('文件含有重复的 Label(s) 字段。', true);
  if (metadataLabelValues.length > 1) addFinding('文件头含有重复的 DSH-LABELS 元数据。', true);
  const visibleLabels = splitList(visibleLabelValues[0] || '');
  const metadataLabels = splitList(metadataLabelValues[0] || '');
  if (visibleLabelValues.length && metadataLabelValues.length
    && visibleLabels.map(normalized).sort().join('|') !== metadataLabels.map(normalized).sort().join('|')) {
    addFinding('Label(s) 字段与 DSH-LABELS 元数据冲突。', true);
  }
  const labels = unique(visibleLabelValues.length ? visibleLabels : metadataLabels);
  const firstSection = outside.findIndex((line) => /^##[ \t]+/.test(line));
  const categoryScope = firstSection < 0 ? outside : outside.slice(0, firstSection);
  const categoryValues = visibleValues(categoryScope, 'Category');
  if (categoryValues.length > 1) addFinding('文件含有重复的 Category 字段。', true);
  const declaredCategory = categoryValues.length === 1 ? categoryValues[0] : '';
  if (declaredCategory && !CATEGORIES.has(normalized(declaredCategory))) {
    addFinding(`无法识别的 Category 值：${declaredCategory}。`);
  }
  const labelCategories = unique(labels.map(normalized).filter((label) => CATEGORIES.has(label)));
  if (!declaredCategory && labelCategories.length > 1) {
    addFinding('Label 字段含有互相冲突的类别。', true);
  }
  const category = declaredCategory || (labelCategories.length === 1 ? labelCategories[0] : null);

  let status = visibleStatus || metadataStatus;
  let statusSource = visibleStatus ? 'Status 字段' : (metadataStatus ? 'DSH-STATUS 元数据' : '');
  if (!status) {
    const triage = unique(labels.map(normalized).filter((label) => TRIAGE_LABELS.has(label)));
    if (triage.length === 1) {
      status = triage[0];
      statusSource = '兼容 triage 标签';
    } else if (triage.length > 1) {
      addFinding('多个 triage 标签提供了互相冲突的状态。', true);
    }
  }
  if (!status) {
    status = '未记录';
    addFinding('未记录可识别的 Status。');
  } else if (!KNOWN_STATUSES.has(normalized(status))) {
    addFinding(`无法识别的 Status 值：${status}。`);
  }
  const triageStatus = unique(labels.map(normalized).filter((label) => TRIAGE_LABELS.has(label)));
  if ((visibleStatus || metadataStatus) && triageStatus.length === 1
    && normalized(status) !== triageStatus[0]) {
    addFinding('Status 与 triage 标签冲突。');
  }
  if (kind === 'ticket' && parentKind === 'map'
    && status !== '未记录' && !KNOWN_STATUSES.has(normalized(status))) {
    addFinding(`探索地图下的票据 Status 值无法识别：${status}。`);
  }

  const assigneeValues = visibleValues(outside, 'Assignees?');
  const metadataAssigneeValues = metadataValues(raw, 'DSH-ASSIGNEES');
  if (assigneeValues.length > 1) addFinding('文件含有重复的 Assignee(s) 字段。', true);
  if (metadataAssigneeValues.length > 1) addFinding('文件头含有重复的 DSH-ASSIGNEES 元数据。', true);
  const visibleAssignees = splitList(assigneeValues[0] || '');
  const metadataAssignees = splitList(metadataAssigneeValues[0] || '');
  if (assigneeValues.length && metadataAssigneeValues.length
    && visibleAssignees.map(normalized).sort().join('|')
      !== metadataAssignees.map(normalized).sort().join('|')) {
    addFinding('Assignee(s) 字段与 DSH-ASSIGNEES 元数据冲突。', true);
  }
  const assigneeList = unique(assigneeValues.length ? visibleAssignees : metadataAssignees);
  const assignee = assigneeList.length ? assigneeList.join(', ') : '未记录';

  // 票面时间只是候选值：重复即冲突（不取最后一个），无法解析就记 finding 走文件时间兜底。
  const updatedValues = visibleValues(outside, UPDATED_FIELD_PATTERN);
  let fieldUpdatedAt = null;
  if (updatedValues.length > 1) {
    addFinding('文件含有重复的 Updated 字段。', true);
  } else if (updatedValues.length === 1) {
    const rawUpdated = updatedValues[0];
    if (!rawUpdated) {
      addFinding('Updated 字段为空。');
    } else {
      fieldUpdatedAt = parseUpdatedValue(rawUpdated);
      if (fieldUpdatedAt === null) {
        addFinding(`无法解析 Updated 时间（应为 2026-11-29 12:05:00 或 ISO 8601）：${rawUpdated}。`);
      }
    }
  }

  const visibleBlockedValues = visibleBlockedFieldValues(outside);
  const metadataBlockedValues = metadataValues(raw, 'DSH-BLOCKED-BY');
  const visibleBlocked = blockedFieldValues(visibleBlockedValues);
  const metadataBlocked = blockedFieldValues(metadataBlockedValues);
  if (visibleBlocked.conflict) addFinding('文件含有互相矛盾的 Blocked by 字段。', true);
  if (metadataBlockedValues.length > 1) addFinding('文件头含有重复的 DSH-BLOCKED-BY 元数据。', true);
  if (visibleBlockedValues.length && metadataBlockedValues.length
    && !sameBlockedValues(visibleBlocked, metadataBlocked)) {
    addFinding('Blocked by 字段与 DSH-BLOCKED-BY 元数据冲突。', true);
  }
  const selectedBlocked = visibleBlockedValues.length ? visibleBlocked : metadataBlocked;
  const blockedSourceConflict = visibleBlocked.conflict || metadataBlocked.conflict
    || metadataBlockedValues.length > 1
    || (visibleBlockedValues.length && metadataBlockedValues.length
      && !sameBlockedValues(visibleBlocked, metadataBlocked));
  const blockedBy = blockedSourceConflict || selectedBlocked.invalid.length ? [] : selectedBlocked.values;
  if (selectedBlocked.invalid.length) {
    addFinding(`Blocked by 含有无法识别的票号：${selectedBlocked.invalid.join(', ')}。`, true);
  }
  if (kind === 'map' && blockedBy.length) {
    addFinding('探索地图文件含有票据 Blocked by 字段。', true);
  }
  if (kind === 'spec') {
    for (const reference of blockedBy) {
      if (!reference.includes('/')) {
        addFinding('规格的 Blocked by 必须引用 .scratch 相对规格或任务票路径。', true);
        continue;
      }
      const normalizedReference = reference.startsWith('.scratch/') ? reference : `.scratch/${reference}`;
      const normalizedCurrentPath = relativePath?.replaceAll('\\', '/');
      if (normalizedReference === normalizedCurrentPath) {
        addFinding(`Blocked by 引用了自身文件 ${reference}。`, true);
      }
    }
  }
  if (kind === 'map-ticket') {
    for (const reference of blockedBy) {
      if (!reference.includes('/')) {
        addFinding('地图子票的 Blocked by 必须引用 .scratch 相对规格、实施票或任务票路径。', true);
        continue;
      }
      const normalizedReference = reference.startsWith('.scratch/') ? reference : `.scratch/${reference}`;
      const normalizedCurrentPath = relativePath?.replaceAll('\\', '/');
      if (normalizedReference === normalizedCurrentPath) {
        addFinding(`Blocked by 引用了自身文件 ${reference}。`, true);
      }
    }
  }
  if (kind === 'ticket') {
    if (duplicateTicketNumber) addFinding(`票号 ${ticketNumber} 在同一目录中重复。`, true);
    const knownNumbers = new Set(ticketNumbers);
    for (const reference of blockedBy) {
      if (reference.includes('/')) {
        const normalizedReference = reference.startsWith('.scratch/') ? reference : `.scratch/${reference}`;
        const normalizedCurrentPath = relativePath?.replaceAll('\\', '/');
        if (normalizedReference === normalizedCurrentPath) {
          addFinding(`Blocked by 引用了自身文件 ${reference}。`, true);
        }
        continue;
      }
      const number = reference;
      if (number === ticketNumber) addFinding(`Blocked by 引用了自身票号 ${number}。`, true);
      else if (knownNumbers.has(`duplicate:${number}`)) addFinding(`Blocked by 引用了重复票号 ${number}。`, true);
      else if (!knownNumbers.has(number)) addFinding(`Blocked by 引用了不存在或无法确认的同目录票号 ${number}。`, true);
    }
  }

  let ownershipConfirmed = kind === 'ticket' && !!parentKind && !parentConflict;
  if (parentValues.length > 1) {
    const normalizeParent = (value) => /^\d+$/.test(value.trim())
      ? value.trim().padStart(2, '0')
      : normalized(value);
    const conflictingParents = unique(parentValues.map(normalizeParent)).length > 1;
    addFinding(conflictingParents
      ? '显式父级元数据重复且互相冲突。'
      : '文件含有重复的显式父级元数据。', conflictingParents);
    if (conflictingParents) ownershipConfirmed = false;
  }
  if (kind === 'ticket') {
    if (parentConflict) {
      addFinding('票据所在目录缺少唯一的 spec.md / map.md 父对象。', true);
      ownershipConfirmed = false;
    }
    const explicitParent = parentValues[0]?.trim() || '';
    if (explicitParent) {
      if (/^\d+$/.test(explicitParent)) {
        // The local adapter has no numeric identity for spec.md / map.md; keep this
        // tracker key opaque and let the unique directory path remain authoritative.
      } else {
        const normalizedParent = normalized(explicitParent);
        const matchesDirectoryParent = parentKind
          && [parentKind, featureName, `${featureName}/${parentKind}.md`]
            .some((value) => normalized(value) === normalizedParent);
        if (!matchesDirectoryParent) {
          if (!explicitParentTypeMismatch) {
            addFinding('显式父级元数据无法与当前目录归属安全对应。', true);
          }
          ownershipConfirmed = false;
        }
      }
    } else if (parentValues.length && parentKind) {
      addFinding('显式父级元数据为空，但票据路径位于父对象目录中。', true);
      ownershipConfirmed = false;
    }
  }

  const description = descriptionFrom(outside);

  return {
    kind,
    typeLabel: typeVisualOf({ kind, ticketType }).label,
    ticketType: ticketType || null,
    ticketTypeSource,
    typeIssue,
    category,
    title,
    description: description || '未提供简短描述。',
    status,
    statusSource,
    assignee,
    blockedBy,
    labels,
    fieldUpdatedAt,
    relativePath,
    parentKind,
    ownershipConfirmed,
    recognition: conflicts.length ? '格式冲突' : (findings.length ? '部分识别' : '已识别'),
    findings,
  };
}

export function parseTicketNumber(fileName) {
  const match = /^(\d{2,})-.+\.md$/i.exec(fileName);
  return match ? match[1].padStart(2, '0') : null;
}
