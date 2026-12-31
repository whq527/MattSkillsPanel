import {
  CONTAINER_TEMPLATES, OTHER_TEMPLATES, SHORTCUT_TEMPLATES, TICKET_TEMPLATES,
} from './action-templates.mjs';
import { hasRecordedValue, isCompletedStatus, normalized } from './markdown.mjs';
import { expandShared } from './prompts.mjs';
import { promptSharedSections, promptTemplateText } from './prompt-overrides.mjs';

export const ACTION_LABELS = Object.freeze({
  triage: '分诊',
  diagnose: '诊断',
  takeover: '接手',
  supplement: '补充',
  fix: '修复',
  grill: '盘问',
  research: '研究',
  prototype: '原型',
  implement: '实施',
  review: '评审',
  route: '路由',
});

// 命令是动作的稳定标识，也是卡片上唯一的可见线索：提示词不以命令开头时不发放执行按钮。
const ACTION_WITHOUT_COMMAND = '这个动作的提示词没有以命令开头，按钮上无法说明它会调用什么；已停止生成。';

export const CONTAINER_LABELS = Object.freeze({
  specSupplement: '补充规格并建票',
  specSplit: '拆票',
  specExecute: '执行',
  mapInspect: '检查',
  mapExecute: '推进/补充',
  complete: '收口',
  mapToSpec: '转规格',
});

export const SHORTCUT_LABELS = Object.freeze({
  handoff1: '交接（写交接文档）',
  handoff2: '交接（读交接文档）',
  fixate: '沉淀',
  suggestionReview: '建议盘点',
  plainReply: '大白话解释',
  explainAndRecord: '大白话解释并记录到票面',
  recordReplies: '记录对话到票面',
  checkup: '体检',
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
// grilling 的产出是一个决定，人手参与的方式是被盘问并拍板，所以它自己的动作是 grill。
const DECISION_ACTIONS = Object.freeze({
  grilling: 'grill', research: 'research', prototype: 'prototype',
});

function decisionActionKind(item) {
  return DECISION_ACTIONS[normalized(item.ticketType)] || null;
}

function ticketActionKind(item) {
  const status = normalized(item.status);
  const decision = decisionActionKind(item);
  // 决策票（grilling / research / prototype）按自身类型直达对应技能，不进入 bug 式分诊、评审或 wayfinder 包装。
  // research 属 AFK，遇 ready-for-human 转入接手；grilling / prototype 为 HITL，保持自身动作。
  if (decision) {
    if (status === 'ready-for-human' && decision === 'research') return 'takeover';
    return decision;
  }
  // 实施票（task）绝不返回 /wayfinder：wayfinder:task 仅用于双父目录归属 map.md。
  if (status === 'needs-triage' || !hasRecordedStatus(item)) return 'diagnose';
  if (status === 'needs-info') return 'supplement';
  if (status === 'ready-for-human') return 'takeover';
  if (status === 'review') return 'review';
  if (normalized(item.category) === 'bug' || hasLabel(item.labels, 'bug')) return 'fix';
  if (status === 'ready-for-agent' || status === 'open' || status === 'in-progress') return 'implement';
  return 'route';
}

const REFUSING_RECOGNITION = new Set(['格式冲突']);

// 格式冲突时身份与目标字段都不确定，连指向它的提示词都不能生成；归属未确认不同——那正好由分诊补齐。
function refusesAction(item) {
  if (REFUSING_RECOGNITION.has(item.recognition)) {
    return `该对象是格式冲突：身份或目标字段不确定，不能生成指向它的提示词。`;
  }
  return null;
}

// 归属未确认 = 落在合成的「未知父级」下：Type 与父文件都没定，状态不能替它分流。
function ownershipUnconfirmed(item) {
  return item.kind === 'ticket' && (item.ownershipConfirmed === false || item.parentKind === null);
}

// 终态与 wontfix 的提示语按对象类型换称呼：票、规格、探索地图各自叫得准，不把父级说成「票」。
function objectNoun(item) {
  if (item.kind === 'spec') return '这张规格';
  if (item.kind === 'map') return '这张探索地图';
  return '这张票';
}

// 提示词里的票链接用绝对路径（正斜杠）；拿不到工作区根时退回相对路径。
function absoluteUrl(item, root) {
  const relative = item.relativePath || '';
  if (!relative || typeof root !== 'string' || !root.trim()) return relative;
  return `${root.trim().replace(/\\/g, '/').replace(/\/+$/, '')}/${relative}`;
}

function triageValues(item, root) {
  const findings = (item.findings || []).filter((finding) => typeof finding === 'string' && finding.trim());
  return {
    url: absoluteUrl(item, root),
    findings: findings.length ? findings.map((finding) => `- ${finding}`).join('\n') : '- （解析器没有给出额外线索）',
  };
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
    return done >= total ? { kind: 'complete' } : { kind: 'specExecute' };
  }
  if (item.kind === 'map') {
    if (total === 0) return { kind: 'mapInspect' };
    return done >= total ? { kind: 'complete' } : { kind: 'mapExecute' };
  }
  return { unavailableReason: `未识别的父级类型「${item.kind || '未知'}」，不能判断该用哪个父级动作。` };
}

// mapInspect 的模板明确要求编号、标题与关联方式，属「模板明确要求时才提供的其他参数」。
function containerValues(item, kind, root) {
  const total = item.progress?.total ?? 0;
  const done = item.progress?.done ?? 0;
  const values = {
    url: absoluteUrl(item, root),
    total: String(total),
    closed: String(done),
  };
  if (kind === 'mapInspect') {
    const parts = String(item.relativePath || '').split('/');
    values.n = parts.at(-2) || '未记录';
    values.title = item.title || '未命名探索地图';
    values.subIssue = '同目录 `issues/NN-slug.md` 中，`Type: research`、`Type: prototype`、`Type: grilling` 归 `map.md`。`Type: task` 归唯一父级，`map.md` 与 `spec.md` 并存时仅带 `wayfinder:task` 的任务票归地图，其余归规格。';
  }
  return values;
}

function render(values, configuration, id) {
  const source = promptTemplateText(configuration, id);
  const expanded = expandShared(source, promptSharedSections(configuration));
  const transformed = configuration.transformPromptText?.(expanded) ?? expanded;
  const missing = [];
  const text = transformed.replace(PLACEHOLDER, (marker, name) => {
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
  return { actionKind: null, label: null, command: null, text: undefined, unavailableReason: reason };
}

// 首行内容（含时间戳与路径）就是命令：模板改了名字按钮也跟着走。
function commandOf(source) {
  return String(source).split('\n', 1)[0].trim();
}

function commandOfTemplate(templateId, configuration) {
  return commandOf(expandShared(promptTemplateText(configuration, templateId), promptSharedSections(configuration)));
}

function describeAction(kind, label, templateId, values, configuration, options = {}) {
  return describeActionText(kind, label, templateId, templateId, values, configuration, options);
}

function describeActionText(kind, label, commandId, textId, values, configuration, { requireCommand = true } = {}) {
  const firstLine = commandOfTemplate(commandId, configuration);
  const command = firstLine.startsWith('/') ? firstLine : null;
  if (requireCommand && !command) return unavailable(ACTION_WITHOUT_COMMAND);
  return {
    actionKind: kind,
    label,
    command,
    text: render(values, configuration, textId),
    unavailableReason: null,
  };
}

function progressionRefusal(item) {
  if (!item || typeof item !== 'object') throw new TypeError('需要一个已解析的本地 Markdown 对象。');
  if (isUnreadable(item)) {
    return unavailable('这个文件当前无法读取；没有以缓存内容生成提示词。修复读取原因后再试。');
  }
  const refusal = refusesAction(item);
  if (refusal) return unavailable(refusal);
  // 终态先于一切动作：票、规格与地图收口之后都不该再有推进动作。父级原先漏了这一步，
  // 已 done / resolved / wontfix 的规格还会发「拆票」「执行」，地图还会发「推进」。
  // 唯一例外是 spec 的「补充规格并建票」——它是随卡片常驻的第二动作，由
  // buildSpecSupplementPrompt 单独判定，不经过这里（规格已完成、后续要调整或扩展时点它）。
  if (normalized(item.status) === 'wontfix') {
    return unavailable(`${objectNoun(item)}已标记为 wontfix，不会继续处理，因此没有可执行的提示词动作。`);
  }
  if (isCompletedStatus(item.status)) {
    return unavailable(`${objectNoun(item)}已处于完成态（Status：${item.status}），没有可执行的后续动作。`);
  }
  return null;
}

// 拆票只依赖规格自身，已有票的覆盖范围由 /to-tickets 重新读取核对。
export function buildSpecSplitPrompt(item, configuration, root = '') {
  const refusal = progressionRefusal(item);
  if (refusal) return refusal;
  if (item.kind !== 'spec' || item.virtual) return unavailable('「拆票」只对已确认的规格可用。');
  return describeAction(
    'specSplit',
    CONTAINER_LABELS.specSplit,
    CONTAINER_TEMPLATES.specSplit.template,
    containerValues(item, 'specSplit', root),
    configuration,
  );
}

export function buildActionPrompt(item, configuration, root = '') {
  const refusal = progressionRefusal(item);
  if (refusal) return refusal;
  if (ownershipUnconfirmed(item)) {
    // 未知父级的票可能是决策票，但 Type 本身没定；分诊模板不依赖 ticketType。
    return describeActionText(
      'triage',
      ACTION_LABELS.triage,
      TICKET_TEMPLATES.triage.template,
      TICKET_TEMPLATES.triage.template,
      triageValues(item, root),
      configuration,
    );
  }
  if (item.kind === 'ticket' && !item.ticketType) {
    return unavailable('无法确认这张票的类型（Type 缺失或无法识别），不能判断该用哪个动作。');
  }
  if (item.kind !== 'ticket') {
    const container = containerActionKind(item);
    if (container.unavailableReason) return unavailable(container.unavailableReason);
    const template = CONTAINER_TEMPLATES[container.kind];
    return describeActionText(
      container.kind,
      CONTAINER_LABELS[container.kind],
      template.template,
      template.template,
      containerValues(item, container.kind, root),
      configuration,
      { requireCommand: template.requireCommand !== false },
    );
  }
  const kind = ticketActionKind(item);
  const template = TICKET_TEMPLATES[kind];
  return describeAction(
    kind,
    ACTION_LABELS[kind],
    template.template,
    { url: absoluteUrl(item, root) },
    configuration,
  );
}

// 未拆票规格（0/0）的直接实施入口：小规格无需先 /to-tickets，直接复用 tpl.implement（只消费 {url}）。
// 已有子票（total > 0）时主按钮已切为「执行 /implement-spec」，不再并排出现两个实施按钮。
export function buildSpecImplementPrompt(item, configuration, root = '') {
  if (!item || typeof item !== 'object') throw new TypeError('需要一个已解析的本地 Markdown 对象。');
  if (isUnreadable(item)) {
    return unavailable('这个文件当前无法读取；没有以缓存内容生成提示词。修复读取原因后再试。');
  }
  const refusal = refusesAction(item);
  if (refusal) return unavailable(refusal);
  if (item.kind !== 'spec' || item.virtual) {
    return unavailable('「直接实施」只对已确认的规格可用。');
  }
  if (normalized(item.status) === 'wontfix') {
    return unavailable(`${objectNoun(item)}已标记为 wontfix，不会继续处理，因此没有可执行的实施动作。`);
  }
  if (isCompletedStatus(item.status)) {
    return unavailable(`${objectNoun(item)}已处于完成态（Status：${item.status}），不需要再次实施。`);
  }
  if (item.childrenKnown === false || !item.progress) {
    return unavailable('无法确定该规格的子票集合，进度未记录，请刷新后再试。');
  }
  if (item.progress.total > 0) {
    return unavailable('该规格已拆出子票，请通过「执行 /implement-spec」按子票推进。');
  }
  const template = TICKET_TEMPLATES.implement;
  return describeAction(
    'specImplement',
    ACTION_LABELS.implement,
    template.template,
    { url: absoluteUrl(item, root) },
    configuration,
  );
}

// 规格卡片上的常驻第二动作：与按子票进度派生的主按钮并列，不替换它。
// 增量建票必须能确认已有子票，否则无法判断哪些内容已经拆过票。
// 它是 buildActionPrompt 终态拦截的显式例外：规格已 done / resolved 后仍保留本动作，
// 因为「规格收口之后要调整或扩展」正是这张卡片唯一还该提供的入口；主按钮此时已不可用。
export function buildSpecSupplementPrompt(item, configuration, root = '') {
  if (!item || typeof item !== 'object') throw new TypeError('需要一个已解析的本地 Markdown 对象。');
  if (isUnreadable(item)) {
    return unavailable('这个文件当前无法读取；没有以缓存内容生成提示词。修复读取原因后再试。');
  }
  const refusal = refusesAction(item);
  if (refusal) return unavailable(refusal);
  if (item.kind !== 'spec' || item.virtual) {
    return unavailable('「补充规格并建票」只对已确认的规格可用。');
  }
  if (item.childrenKnown === false || !item.progress) {
    return unavailable('无法确定该规格的子票集合，不能判断哪些实施票已经存在；请刷新后再试。');
  }
  const template = CONTAINER_TEMPLATES.specSupplement;
  return describeAction(
    'specSupplement',
    CONTAINER_LABELS.specSupplement,
    template.template,
    containerValues(item, 'specSupplement', root),
    configuration,
  );
}

// 规格与探索地图的收口动作：不卡 100% 子票进度，支持正常完成后收口，也支持中途终止时提前收口并由用户补充说明。
// 已进入终态（done / resolved / closed / wontfix）的父级不再提供收口动作。
export function buildParentClosePrompt(item, configuration, root = '') {
  if (!item || typeof item !== 'object') throw new TypeError('需要一个已解析的本地 Markdown 对象。');
  if (isUnreadable(item)) {
    return unavailable('这个文件当前无法读取；没有以缓存内容生成提示词。修复读取原因后再试。');
  }
  const refusal = refusesAction(item);
  if (refusal) return unavailable(refusal);
  if ((item.kind !== 'spec' && item.kind !== 'map') || item.virtual) {
    return unavailable('「收口」只对已确认的规格或探索地图可用。');
  }
  if (normalized(item.status) === 'wontfix') {
    return unavailable(`${objectNoun(item)}已标记为 wontfix，不会继续处理，因此没有可执行的收口动作。`);
  }
  if (isCompletedStatus(item.status)) {
    return unavailable(`${objectNoun(item)}已处于完成态（Status：${item.status}），不需要再次收口。`);
  }
  if (item.childrenKnown === false || !item.progress) {
    return unavailable('无法确定该父级的子票集合，进度未记录，请刷新后再试。');
  }
  const template = CONTAINER_TEMPLATES.complete;
  return describeAction(
    'complete',
    CONTAINER_LABELS.complete,
    template.template,
    containerValues(item, 'complete', root),
    configuration,
    { requireCommand: template.requireCommand !== false },
  );
}

// 探索地图卡片上的常驻推进/补充入口：进度达 100% 或地图已收口后仍保留，方便继续往地图补充新需求或毕业雾区。
// wontfix 表示明确放弃，不再提供推进/补充动作。
export function buildMapAdvancePrompt(item, configuration, root = '') {
  if (!item || typeof item !== 'object') throw new TypeError('需要一个已解析的本地 Markdown 对象。');
  if (isUnreadable(item)) {
    return unavailable('这个文件当前无法读取；没有以缓存内容生成提示词。修复读取原因后再试。');
  }
  const refusal = refusesAction(item);
  if (refusal) return unavailable(refusal);
  if (item.kind !== 'map' || item.virtual) {
    return unavailable('「推进/补充」只对已确认的探索地图可用。');
  }
  if (normalized(item.status) === 'wontfix') {
    return unavailable(`${objectNoun(item)}已标记为 wontfix，不会继续处理，因此没有可执行的推进动作。`);
  }
  if (item.childrenKnown === false || !item.progress) {
    return unavailable('无法确定该探索地图的子票集合，进度未记录，请刷新后再试。');
  }
  const template = CONTAINER_TEMPLATES.mapExecute;
  return describeAction(
    'mapExecute',
    CONTAINER_LABELS.mapExecute,
    template.template,
    containerValues(item, 'mapExecute', root),
    configuration,
  );
}

// 探索地图卡片上的常驻转规格入口：只对真实、可读、非 wontfix、无格式冲突的探索地图开放，
// 不看状态、进度、子票数量或非致命的「部分识别」告警。模板只消费地图的 {url}。
export function buildMapToSpecPrompt(item, configuration, root = '') {
  if (!item || typeof item !== 'object') throw new TypeError('需要一个已解析的本地 Markdown 对象。');
  if (isUnreadable(item)) {
    return unavailable('这个文件当前无法读取；没有以缓存内容生成提示词。修复读取原因后再试。');
  }
  const refusal = refusesAction(item);
  if (refusal) return unavailable(refusal);
  if (item.kind !== 'map' || item.virtual) {
    return unavailable('「转规格」只对已确认的探索地图可用。');
  }
  if (normalized(item.status) === 'wontfix') {
    return unavailable(`${objectNoun(item)}已标记为 wontfix，不会继续处理，因此没有可执行的转规格动作。`);
  }
  const template = CONTAINER_TEMPLATES.mapToSpec;
  return describeAction(
    'mapToSpec',
    CONTAINER_LABELS.mapToSpec,
    template.template,
    { url: absoluteUrl(item, root) },
    configuration,
    { requireCommand: template.requireCommand !== false },
  );
}

export function handoffTimestamp(date = new Date()) {
  const pad = (value, width = 2) => String(value).padStart(width, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
    + `-${pad(date.getMilliseconds(), 3)}`;
}

// handoff1 需要时间戳，handoff2 需要上一次会话产出的交接文档路径：两者面板都无法凭空生成。
export function buildShortcutPrompt(kind, options = {}, configuration) {
  if (Object.hasOwn(OTHER_TEMPLATES, kind)) {
    const template = OTHER_TEMPLATES[kind];
    return describeAction(kind, SHORTCUT_LABELS[kind], template.template, {}, configuration, template);
  }
  if (kind !== 'handoff' && kind !== 'handoff1' && kind !== 'handoff2') {
    return unavailable(`未知的独立动作「${kind}」，没有复制任何内容。`);
  }
  if (kind === 'handoff1') {
    if (!options.timestamp) {
      return unavailable('交接第一击需要一个交接文档时间戳，由会话生成交接文档时才产生；面板无法凭空生成，暂不可用。');
    }
    const template = SHORTCUT_TEMPLATES.handoff1;
    return describeAction(
      'handoff1',
      SHORTCUT_LABELS.handoff1,
      template.template,
      { ts: options.timestamp },
      configuration,
    );
  }
  if (kind === 'handoff2') {
    if (!options.path) {
      return unavailable('交接第二击要读上一会话生成的交接文档，路径由那次会话产出；面板无法凭空生成，暂不可用。');
    }
    const template = SHORTCUT_TEMPLATES.handoff2;
    return describeAction(
      'handoff2',
      SHORTCUT_LABELS.handoff2,
      template.template,
      { path: options.path },
      configuration,
    );
  }
  if (kind === 'handoff') {
    // 有交接文档就读它，没有就给出写入第一击（时间戳由此刻生成，不猜已有文件）。
    return options.path
      ? buildShortcutPrompt('handoff2', options, configuration)
      : buildShortcutPrompt('handoff1', { timestamp: options.timestamp || handoffTimestamp() }, configuration);
  }
  return unavailable(`未知的独立动作「${kind}」，没有复制任何内容。`);
}
