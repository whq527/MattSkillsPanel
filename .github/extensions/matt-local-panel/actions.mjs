import {
  CONTAINER_TEMPLATES, EXTRA_SHARED, OTHER_TEMPLATES, SHORTCUT_TEMPLATES, TICKET_TEMPLATES,
} from './action-templates.mjs';
import { hasRecordedValue, isCompletedStatus, normalized } from './markdown.mjs';
import { SHARED_SECTIONS, expandShared } from './prompts.mjs';
import { promptSharedSections, promptTemplateText } from './prompt-overrides.mjs';

// 公共小节：默认值来自 action-templates.mjs，措辞最初取自参考项目；按需直接改默认值。
// 改默认值时要升的版本常量与原因见 action-templates.mjs 文件头。
const SHARED = Object.freeze({
  ...SHARED_SECTIONS,
  ...EXTRA_SHARED,
});

export const ACTION_LABELS = Object.freeze({
  diagnose: '诊断',
  takeover: '接手',
  supplement: '补充',
  fix: '修复',
  discuss: '讨论',
  research: '研究',
  prototype: '原型',
  execute: '执行',
  implement: '实施',
});

export const CONTAINER_LABELS = Object.freeze({
  specSplit: '拆票',
  specExecute: '执行',
  specComplete: '完成',
  mapInspect: '检查',
  mapExecute: '执行',
  complete: '完成',
});

export const SHORTCUT_LABELS = Object.freeze({
  handoff1: '交接（写交接文档）',
  handoff2: '交接（读交接文档）',
  fixate: '沉淀',
});

const PLACEHOLDER = /\{([a-zA-Z][a-zA-Z0-9]*)\}/g;

function hasLabel(labels, name) {
  return (labels || []).some((label) => normalized(label) === normalized(name));
}

function hasRecordedStatus(item) {
  return hasRecordedValue(item.status);
}

function isUnreadable(item) {
  return item.status === '未读取' || !!item.readError;
}

// 阶梯取自参考项目 row-actions.ts 的 rowActionKind，但分流状态的判据改用 Status 行
// （见 docs/adr/0003-status-single-source.md：triage 标签只是 Status 的影射，不作独立事实）。
// 未记录 Status 时：决策票按其 Type 继续走 wayfinder 动作，其余视为尚未分流，走诊断。
const DECISION_ACTIONS = Object.freeze({
  grilling: 'discuss', research: 'research', prototype: 'prototype',
});

function decisionActionKind(item) {
  const fromType = DECISION_ACTIONS[normalized(item.ticketType)];
  if (fromType) return fromType;
  for (const [type, kind] of Object.entries(DECISION_ACTIONS)) {
    if (hasLabel(item.labels, `wayfinder:${type}`)) return kind;
  }
  return null;
}

function ticketActionKind(item) {
  const status = normalized(item.status);
  if (status === 'needs-triage') return 'diagnose';
  if (status === 'ready-for-human') return 'takeover';
  if (status === 'needs-info') return 'supplement';
  const decision = decisionActionKind(item);
  if (!hasRecordedStatus(item)) return decision || 'diagnose';
  if (normalized(item.category) === 'bug' || hasLabel(item.labels, 'bug')) return 'fix';
  if (decision) return decision;
  if (hasLabel(item.labels, 'wayfinder:task')) return 'execute';
  if (status === 'ready-for-agent') return 'implement';
  return 'execute';
}

const REFUSING_RECOGNITION = new Set(['格式冲突']);

// 部分识别只有在「身份或类型不确定」时才拒绝生成提示词；仅仅缺 Status 不算（那本来就由阶梯兜底）。
function refusesAction(item) {
  if (REFUSING_RECOGNITION.has(item.recognition)) {
    return `该对象是格式冲突：身份或目标字段不确定，不能生成指向它的提示词。`;
  }
  if (item.recognition === '部分识别' && !item.ownershipConfirmed && item.kind === 'ticket') {
    return '该票据是部分识别且归属未确认：不能确定它属于哪个父级，未生成提示词。';
  }
  return null;
}

function containerActionKind(item) {
  if (item.virtual) {
    return { unavailableReason: '这是面板合成的「未知父级」分组，没有对应文件，不能生成提示词。' };
  }
  if (item.childrenKnown === false || !item.progress) {
    return { unavailableReason: '无法确定该父级的子票集合，进度未记录，不能判断该用哪个父级动作。' };
  }
  const { done, total } = item.progress;
  if (item.kind === 'spec') {
    if (total === 0) return { kind: 'specSplit' };
    return done >= total ? { kind: 'specComplete' } : { kind: 'specExecute' };
  }
  if (item.kind === 'map') {
    if (total === 0) return { kind: 'mapInspect' };
    return done >= total ? { kind: 'complete' } : { kind: 'mapExecute' };
  }
  return { unavailableReason: `未识别的父级类型「${item.kind || '未知'}」，不能判断该用哪个父级动作。` };
}

// mapInspect 的模板明确要求编号、标题与关联方式，属「模板明确要求时才提供的其他参数」。
function containerValues(item, kind) {
  const total = item.progress?.total ?? 0;
  const done = item.progress?.done ?? 0;
  const values = {
    url: item.relativePath || '',
    total: String(total),
    closed: String(done),
  };
  if (kind === 'mapInspect') {
    const parts = String(item.relativePath || '').split('/');
    values.n = parts.at(-2) || '未记录';
    values.title = item.title || '未命名探索地图';
    values.subIssue = '同目录 `issues/NN-slug.md` 正文写 `Type: research` / `Type: prototype` / `Type: grilling` / `Type: task`，面板据此把它挂到 map.md 下';
  }
  return values;
}

function render(template, values, configuration, id) {
  const source = promptTemplateText(configuration, id, template);
  const expanded = expandShared(source, promptSharedSections(configuration, SHARED));
  const missing = [];
  const text = expanded.replace(PLACEHOLDER, (marker, name) => {
    if (!Object.prototype.hasOwnProperty.call(values, name)) {
      missing.push(name);
      return marker;
    }
    return String(values[name]);
  });
  if (missing.length) throw new Error(`提示词缺少必需参数：${[...new Set(missing)].join(', ')}`);
  return text;
}

function unavailable(reason) {
  return { actionKind: null, label: null, text: undefined, unavailableReason: reason };
}

export function buildActionPrompt(item, configuration) {
  if (!item || typeof item !== 'object') throw new TypeError('需要一个已解析的本地 Markdown 对象。');
  if (isUnreadable(item)) {
    return unavailable('这个文件当前无法读取；没有以缓存内容生成提示词。修复读取原因后再试。');
  }
  const refusal = refusesAction(item);
  if (refusal) return unavailable(refusal);
  if (item.kind === 'ticket' && !item.ticketType) {
    return unavailable('无法确认这张票的类型（Type 缺失或无法识别），不能判断该用哪个动作。');
  }
  if (item.kind !== 'ticket') {
    const container = containerActionKind(item);
    if (container.unavailableReason) return unavailable(container.unavailableReason);
    const template = CONTAINER_TEMPLATES[container.kind];
    return {
      actionKind: container.kind,
      label: CONTAINER_LABELS[container.kind],
      text: render(template.text, containerValues(item, container.kind), configuration, template.template),
      unavailableReason: null,
    };
  }
  if (normalized(item.status) === 'wontfix') {
    return unavailable('这张票已标记为 wontfix，不会继续处理，因此没有可执行的提示词动作。');
  }
  if (isCompletedStatus(item.ticketType, item.status)) {
    return unavailable(`这张票已处于完成态（Status：${item.status}），没有可执行的后续动作。`);
  }
  const kind = ticketActionKind(item);
  const template = TICKET_TEMPLATES[kind];
  return {
    actionKind: kind,
    label: ACTION_LABELS[kind],
    text: render(template.text, { url: item.relativePath || '' }, configuration, template.template),
    unavailableReason: null,
  };
}

export function handoffTimestamp(date = new Date()) {
  const pad = (value, width = 2) => String(value).padStart(width, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
    + `-${pad(date.getMilliseconds(), 3)}`;
}

// handoff1 需要时间戳，handoff2 需要上一次会话产出的交接文档路径：两者面板都无法凭空生成。
export function buildShortcutPrompt(kind, options = {}, configuration) {
  if (kind === 'fixate') {
    const template = OTHER_TEMPLATES.fixate;
    return {
      actionKind: 'fixate',
      label: SHORTCUT_LABELS.fixate,
      text: render(template.text, {}, configuration, template.template),
      unavailableReason: null,
    };
  }
  if (kind === 'handoff1') {
    if (!options.timestamp) {
      return unavailable('交接第一击需要一个交接文档时间戳，由会话生成交接文档时才产生；面板无法凭空生成，暂不可用。');
    }
    const template = SHORTCUT_TEMPLATES.handoff1;
    return {
      actionKind: 'handoff1',
      label: SHORTCUT_LABELS.handoff1,
      text: render(template.text, { ts: options.timestamp }, configuration, template.template),
      unavailableReason: null,
    };
  }
  if (kind === 'handoff2') {
    if (!options.path) {
      return unavailable('交接第二击要读上一会话生成的交接文档，路径由那次会话产出；面板无法凭空生成，暂不可用。');
    }
    const template = SHORTCUT_TEMPLATES.handoff2;
    return {
      actionKind: 'handoff2',
      label: SHORTCUT_LABELS.handoff2,
      text: render(template.text, { path: options.path }, configuration, template.template),
      unavailableReason: null,
    };
  }
  if (kind === 'handoff') {
    // 有交接文档就读它，没有就给出写入第一击（时间戳由此刻生成，不猜已有文件）。
    return options.path
      ? buildShortcutPrompt('handoff2', options, configuration)
      : buildShortcutPrompt('handoff1', { timestamp: options.timestamp || handoffTimestamp() }, configuration);
  }
  return unavailable(`未知的独立动作「${kind}」，没有复制任何内容。`);
}
